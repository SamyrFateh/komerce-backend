/**
 * @komerce-arch
 * @role          canonical-operations-workspace-service
 * @domain        admin-dashboard
 * @layer         service
 * @criticality   high
 * @inputs        server_resolved_market, authenticated_actor, operation_reference
 * @outputs       market_scoped_operations_work_queue, delegated_domain_mutations
 * @depends       db, services/order-status-machine.js, services/auto-parcel.js, services/scan-engine.js, services/inventory-service.js, services/parcel-auto-create-service.js, services/operations-relay-projection.js
 * @used-by       routes/admin-operations-workspace.js
 * @db-read       orders, order_items, parcels, parcel_items, products, relais, users, inventory_items, order_incidents, hub_box_bags, e2e_test_accounts, cash_collections
 * @db-write      order_comments
 * @db-write-via:order-status-machine product_variants, order_status_history, products
 * @db-write-via:auto-parcel parcel_items, parcels
 * @db-write-via:scan-engine order_items, parcel_items, parcels, scan_events, incidents
 * @db-write-via:inventory-service inventory_items, parcel_items, orders
 * @db-write-via:parcel-auto-create-service orders, parcel_items, parcels, scan_events
 * @db-txn        delegated_to_domain_authority
 * @doctrine      workspace_acts_dashboard_observes, server_market_scope_is_authority, no_client_market_authority, reuse_domain_mutation_authorities, semantic_state_source_reuse
 * @impact-areas  admin-dashboard, logistics, inventory, orders, payments, market-authorization
 * @version       2026-09
 */

'use strict';

const db = require('../db');
const { transitionOrderStatus } = require('./order-status-machine');
const autoParcel = require('./auto-parcel');
const scanEngine = require('./scan-engine');
const { buildManualConfirmation } = require('./manual-scan-confirmation');
const inventory = require('./inventory-service');
const { confirmCashByReference } = require('./payment-cash-confirm');
const { countRelayParcels } = require('./operations-relay-projection');
const { simulationClause, isE2eTestAccount } = require('./simulation-visibility');
const { cacheCodeForReveal } = require('./pickup-secret-service');
const log = require('../utils/logger').child({ module: 'operations-workspace' });

class OperationsWorkspaceError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'OperationsWorkspaceError';
    this.code = code;
    this.status = status;
  }
}

function requireMarket(market) {
  if (!market || !market.id || !market.code) {
    throw new OperationsWorkspaceError(
      'workspace_market_required',
      'Le Workspace Opérations exige un marché serveur explicite',
      400
    );
  }
  return market;
}

function publicMarket(market) {
  const resolved = requireMarket(market);
  return Object.freeze({
    code: resolved.code,
    name: resolved.name || resolved.code,
    currency: resolved.currency || null,
  });
}

async function queryOrders(marketId, relaisId = null, includeSimulation = false) {
  const relayFilter = relaisId ? 'AND o.relais_id = $2' : '';
  const params = relaisId ? [marketId, relaisId] : [marketId];
  const { rows } = await db.query(
    `SELECT o.id, o.relais_id, o.reference, o.status, o.payment_mode, o.payment_status,
            o.total_kmf, o.created_at, o.updated_at,
            (o.payment_status = 'paid'
              AND o.status::text IN ('confirmed','ordered','preparation','shipped','in_transit','available')
              AND EXISTS (SELECT 1 FROM order_items local_oi WHERE local_oi.order_id = o.id AND local_oi.fulfillment_source = 'LOCAL_STOCK')
              AND NOT EXISTS (SELECT 1 FROM order_items unknown_oi WHERE unknown_oi.order_id = o.id
                AND (unknown_oi.fulfillment_source IS NULL OR unknown_oi.fulfillment_source NOT IN ('LOCAL_STOCK','IMPORT')))
              AND NOT EXISTS (SELECT 1 FROM parcel_items local_pi
                JOIN order_items linked_oi ON linked_oi.id = local_pi.order_item_id
                WHERE linked_oi.order_id = o.id AND linked_oi.fulfillment_source = 'LOCAL_STOCK')
            ) AS local_receipt_candidate,
            EXISTS (SELECT 1 FROM cash_collections cc WHERE cc.order_id = o.id) AS cash_confirmed,
            u.full_name AS client_name,
            r.name AS relais_name, r.island AS relais_island,
            (SELECT COUNT(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.market_id = $1
        ${relayFilter}
        AND ${simulationClause('o', includeSimulation)}
        AND o.status NOT IN ('cancelled', 'refunded', 'collected')
      ORDER BY o.created_at ASC`,
    params
  );
  return rows;
}

// Colis rattache a une expedition (import) : article IMPORT ou sac range dans une KOM-BOX. Sa reception = attestation d'expedition.
const PARCEL_SHIPMENT_ATTACHED_SQL = `(
  EXISTS (SELECT 1 FROM hub_box_bags hbb WHERE hbb.parcel_id = p.id)
  OR EXISTS (SELECT 1 FROM parcel_items pi2 JOIN order_items oi2 ON oi2.id = pi2.order_item_id
              WHERE pi2.parcel_id = p.id AND oi2.fulfillment_source = 'IMPORT')
)`;

async function queryParcels(marketId, includeSimulation = false, relaisId = null) {
  const relayFilter = relaisId ? 'AND p.relais_id = $2' : '';
  const params = relaisId ? [marketId, relaisId] : [marketId];
  const { rows } = await db.query(
    `SELECT p.reference, p.status, p.created_at, p.updated_at, p.shipped_at,
            p.recipient_name, p.destination_island,
            o.reference AS order_ref, o.total_kmf,
            r.name AS relais_name, r.island AS relais_island,
            COALESCE((SELECT COUNT(*)::int FROM parcel_items pi WHERE pi.parcel_id = p.id), 0) AS item_count,
            (p.status::text IN ('shipped', 'in_transit') AND NOT ${PARCEL_SHIPMENT_ATTACHED_SQL}) AS local_receivable
       FROM parcels p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN relais r ON r.id = p.relais_id
      WHERE o.market_id = $1
        AND (p.relais_id IS NULL OR r.market_id = $1)
        ${relayFilter}
        AND p.status NOT IN ('cancelled', 'collected')
        -- Même périmètre que countRelayParcels (compteur ⇔ file) : commandes réelles et vivantes uniquement.
        AND ${simulationClause('o', includeSimulation)}
        AND o.status::text NOT IN ('cancelled', 'refunded', 'collected')
      ORDER BY p.created_at ASC`,
    params
  );
  return rows;
}

async function queryDistribution(marketId) {
  const { rows: parcels } = await db.query(
    `SELECT p.reference, p.status,
            r.name AS relais_name, r.island AS relais_island,
            COALESCE(agg.orders_count, 0)::int AS orders_count,
            COALESCE(agg.items_count, 0)::int AS items_count,
            COALESCE(agg.total_kmf, 0)::int AS total_kmf
       FROM parcels p
       JOIN orders owner_order ON owner_order.id = p.order_id
       LEFT JOIN relais r ON r.id = p.relais_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS orders_count,
                COALESCE(SUM(per_order.items_count), 0)::int AS items_count,
                COALESCE(SUM(per_order.total_kmf), 0)::int AS total_kmf
           FROM (
             SELECT linked_order.id,
                    COUNT(pi.id)::int AS items_count,
                    MAX(linked_order.total_kmf)::int AS total_kmf
               FROM parcel_items pi
               JOIN order_items oi ON oi.id = pi.order_item_id
               JOIN orders linked_order ON linked_order.id = oi.order_id
              WHERE pi.parcel_id = p.id
                AND linked_order.market_id = $1
              GROUP BY linked_order.id
           ) per_order
       ) agg ON true
      WHERE owner_order.market_id = $1
        AND (p.relais_id IS NULL OR r.market_id = $1)
        AND p.status IN ('draft', 'preparation')
      ORDER BY p.created_at ASC`,
    [marketId]
  );

  const { rows: unassigned } = await db.query(
    `SELECT o.reference, o.status, o.total_kmf, o.created_at,
            u.full_name AS client_name,
            r.name AS relais_name, r.island AS relais_island,
            (SELECT COUNT(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.market_id = $1
        AND (o.relais_id IS NULL OR r.market_id = $1)
        AND o.status IN ('ordered', 'preparation', 'available')
        AND EXISTS (
          SELECT 1 FROM order_items oi
           WHERE oi.order_id = o.id
             AND NOT EXISTS (SELECT 1 FROM parcel_items pi JOIN parcels p ON p.id = pi.parcel_id AND p.status <> 'cancelled'
                              WHERE pi.order_item_id = oi.id)
        )
      ORDER BY o.created_at ASC`,
    [marketId]
  );

  return { parcels, unassigned };
}

async function queryInventory(marketId) {
  const { rows: items } = await db.query(
    `SELECT ii.id AS item_id, ii.status, ii.received_at, ii.proposed_at,
            ii.buffer_until, ii.buffer_reason,
            p.name AS product_name,
            o.reference AS order_ref,
            o.destination_island,
            proposed.reference AS proposed_parcel_ref,
            EXTRACT(EPOCH FROM (NOW() - ii.received_at)) / 60 AS wait_minutes
       FROM inventory_items ii
       JOIN orders o ON o.id = ii.order_id
       JOIN order_items oi ON oi.id = ii.order_item_id
       JOIN products p ON p.id = oi.product_id
       LEFT JOIN parcels proposed ON proposed.id = ii.proposed_parcel_id
      WHERE o.market_id = $1
        AND ii.status IN ('received', 'proposed', 'buffered')
      ORDER BY CASE ii.status WHEN 'buffered' THEN 0 WHEN 'received' THEN 1 ELSE 2 END,
               ii.received_at ASC`,
    [marketId]
  );

  const { rows: openParcels } = await db.query(
    `SELECT p.reference, p.status,
            o.destination_island,
            o.reference AS order_ref,
            COALESCE((SELECT COUNT(*)::int FROM parcel_items pi WHERE pi.parcel_id = p.id), 0) AS item_count
       FROM parcels p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN relais r ON r.id = p.relais_id
      WHERE o.market_id = $1
        AND (p.relais_id IS NULL OR r.market_id = $1)
        AND p.status IN ('draft', 'preparation')
      ORDER BY p.created_at DESC`,
    [marketId]
  );

  return { items, open_parcels: openParcels };
}

/**
 * Signaux réseau Hub/Relais — couche de pilotage additive au-dessus des
 * files d'exécution déjà existantes (buildQueues). Réutilise le même
 * seuil de 72h et le même filtre cash déjà établis et éprouvés dans
 * services/relay-dashboard-queries.js#getDashboardKPIs (colis en attente
 * depuis +72h, cash à encaisser), ici agrégés au niveau du marché entier
 * plutôt qu'un relais unique.
 *
 * Volontairement absent : aucun signal "stock sous le seuil d'alerte" par
 * hub/relais — cette notion (niveau de stock + seuil configuré) n'existe
 * dans aucune table du schéma aujourd'hui. L'inventer aurait affiché un
 * chiffre qui a l'air réel sans l'être.
 */
async function querySignals(marketId, relaisId = null, includeSimulation = false) {
  const orderRelayFilter = relaisId ? 'AND o.relais_id = $2' : '';
  const relayIdentityFilter = relaisId ? 'AND r.id = $2' : '';
  const params = relaisId ? [marketId, relaisId] : [marketId];
  const { rows: [totals] } = await db.query(
    `SELECT
        COUNT(*) FILTER (WHERE o.status = 'available'
          AND o.available_at < NOW() - INTERVAL '72 hours')::int AS collectes_en_retard,
        COUNT(*) FILTER (WHERE o.status = 'available'
          AND o.payment_mode = 'cash_relais'
          AND o.payment_status = 'pending')::int AS cash_a_securiser_count,
        COALESCE(SUM(o.total_kmf) FILTER (WHERE o.status = 'available'
          AND o.payment_mode = 'cash_relais'
          AND o.payment_status = 'pending'), 0)::bigint AS cash_a_securiser_kmf,
        COUNT(DISTINCT o.relais_id) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded', 'collected'))::int AS relais_actifs
       FROM orders o
      WHERE o.market_id = $1
        ${orderRelayFilter}
        AND ${simulationClause('o', includeSimulation)}`,
    params
  );

  const { rows: incidents } = await db.query(
    `SELECT oi.id, oi.type, oi.priority, oi.status, oi.created_at,
            r.name AS relais_name
       FROM order_incidents oi
       JOIN orders o ON o.id = oi.order_id
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.market_id = $1
        ${orderRelayFilter}
        AND ${simulationClause('o', includeSimulation)}
        AND oi.status IN ('open', 'in_progress')
      ORDER BY
        CASE oi.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
        oi.created_at ASC
      LIMIT 20`,
    params
  );

  const { rows: byRelais } = await db.query(
    `SELECT r.id, r.name, r.island,
            COUNT(*) FILTER (WHERE o.status = 'available')::int AS disponibles,
            COUNT(*) FILTER (WHERE o.status = 'available'
              AND o.available_at < NOW() - INTERVAL '72 hours')::int AS en_retard,
            COALESCE(SUM(o.total_kmf) FILTER (WHERE o.status = 'available'
              AND o.payment_mode = 'cash_relais'
              AND o.payment_status = 'pending'), 0)::bigint AS cash_pending_kmf,
            COUNT(*) FILTER (WHERE o.status = 'collected'
              AND o.collected_at >= NOW() - INTERVAL '7 days')::int AS collectes_7j
       FROM relais r
       JOIN orders o ON o.relais_id = r.id
      WHERE r.market_id = $1
        ${relayIdentityFilter}
        AND ${simulationClause('o', includeSimulation)}
        AND o.status NOT IN ('cancelled', 'refunded')
      GROUP BY r.id, r.name, r.island
     HAVING COUNT(*) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded')) > 0
      ORDER BY en_retard DESC, disponibles DESC
      LIMIT 20`,
    params
  );

  return Object.freeze({
    collectes_en_retard: totals.collectes_en_retard,
    cash_a_securiser: {
      count: totals.cash_a_securiser_count,
      total_kmf: Number(totals.cash_a_securiser_kmf),
    },
    relais_actifs: totals.relais_actifs,
    incidents_ouverts: incidents.length,
    incidents: incidents.map(row => ({
      id: row.id,
      type: row.type,
      priority: row.priority,
      relais_name: row.relais_name || null,
      created_at: row.created_at,
    })),
    par_relais: byRelais.map(row => ({
      id: row.id,
      name: row.name,
      island: row.island,
      disponibles: row.disponibles,
      en_retard: row.en_retard,
      cash_pending_kmf: Number(row.cash_pending_kmf),
      collectes_7j: row.collectes_7j,
    })),
  });
}

function buildQueues(orders, parcels, viewer = null) {
  return {
    hub: {
      to_ship: parcels.filter(row => row.status === 'preparation'),
    },
    relay: {
      cash_pending: orders.filter(row =>
        row.status === 'pending' &&
        ['cash_relais', 'cash_relay'].includes(row.payment_mode) &&
        row.payment_status !== 'paid' &&
        // Cash déjà encaissé (cash_collections) : jamais re-proposé à l'encaissement.
        row.cash_confirmed !== true
      ),
      // Projection d'attente, jamais une attestation physique. La mutation
      // conserve ses gardes serveur (paiement, allocations, rôle et relais).
      local_receipt_pending: orders.filter(row => row.local_receipt_candidate === true && viewer &&
        (['admin', 'market_operator'].includes(viewer.role) || (viewer.role === 'agent_relais' && viewer.relais_id &&
          String(viewer.relais_id) === String(row.relais_id)))),
      to_receive: parcels.filter(row => ['shipped', 'in_transit'].includes(row.status)),
      to_collect: parcels.filter(row => row.status === 'available'),
    },
  };
}

function buildSummary(queues, distribution, inventoryState) {
  return Object.freeze({
    hub_unassigned: distribution.unassigned.length,
    hub_to_ship: queues.hub.to_ship.length,
    relay_cash_pending: queues.relay.cash_pending.length,
    relay_to_receive: queues.relay.to_receive.length + queues.relay.local_receipt_pending.length,
    relay_local_receipt_pending: queues.relay.local_receipt_pending.length,
    relay_to_collect: queues.relay.to_collect.length,
    inventory_to_assign: inventoryState.items.length,
  });
}

async function buildWorkspace(options = {}) {
  const market = requireMarket(options.market);
  const viewer = options.viewer || null;
  const isRelayAgent = viewer && viewer.role === 'agent_relais';
  // Le rattachement est issu de la session relue en DB (middleware/auth),
  // jamais d'un market/relais_id demandé par le navigateur.
  const relaisId = isRelayAgent ? viewer.relais_id : null;
  if (isRelayAgent && (!relaisId || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(relaisId)))) {
    throw new OperationsWorkspaceError('relay_scope_required', 'Aucun relais valide affecté à cet agent', 403);
  }
  const includeSimulation = await isE2eTestAccount(viewer && viewer.id);
  const [orders, parcels, distribution, inventoryState, signals] = await Promise.all([
    queryOrders(market.id, relaisId, includeSimulation),
    queryParcels(market.id, includeSimulation, relaisId),
    isRelayAgent ? Promise.resolve({ parcels: [], unassigned: [] }) : queryDistribution(market.id),
    isRelayAgent ? Promise.resolve({ items: [], open_parcels: [] }) : queryInventory(market.id),
    querySignals(market.id, relaisId, includeSimulation),
  ]);
  const fullQueues = buildQueues(orders, parcels, viewer);
  // Ni données Hub, ni comptages d'autres relais dans le payload de l'agent.
  const queues = isRelayAgent ? { ...fullQueues, hub: { to_ship: [] } } : fullQueues;
  // LIVE-06 : même source de compteurs, avec portée relais en lecture agent.
  const relayCounts = await countRelayParcels({ marketIds: [market.id], ...(relaisId ? { relaisId } : {}) });
  const summary = Object.freeze({
    ...buildSummary(queues, distribution, inventoryState),
    relay_to_collect: relayCounts.available,
  });

  return Object.freeze({
    scope: publicMarket(market),
    summary,
    signals,
    queues,
    distribution,
    inventory: inventoryState,
    data_quality: Object.freeze({
      generated_at: new Date().toISOString(),
      scope_enforced: true,
      scope_mode: isRelayAgent ? 'relay' : 'market',
      action_context: 'single_market_only',
      source_tables: Object.freeze([
        'orders',
        'order_items',
        'parcels',
        'parcel_items',
        'inventory_items',
        'relais',
        'order_incidents',
      ]),
    }),
  });
}

async function resolveOrderInMarket(reference, marketId) {
  const { rows } = await db.query(
    `SELECT o.id, o.reference, o.status, o.payment_mode, o.payment_status,
            o.total_kmf, o.cash_ref_code, o.relais_id, r.market_id AS relais_market_id
       FROM orders o
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.reference = $1
        AND o.market_id = $2
      LIMIT 1`,
    [reference, marketId]
  );
  if (!rows.length) {
    throw new OperationsWorkspaceError(
      'workspace_order_not_found',
      'Commande introuvable dans ce marché',
      404
    );
  }
  const order = rows[0];
  if (order.relais_id && order.relais_market_id !== marketId) {
    throw new OperationsWorkspaceError(
      'relay_market_mismatch',
      'Le relais de la commande appartient à un autre marché',
      409
    );
  }
  return order;
}

async function resolveParcelInMarket(reference, marketId) {
  const { rows } = await db.query(
    `SELECT p.id, p.reference, p.status, p.order_id, p.relais_id,
            o.market_id AS order_market_id,
            r.market_id AS relais_market_id
       FROM parcels p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN relais r ON r.id = p.relais_id
      WHERE p.reference = $1
        AND o.market_id = $2
      LIMIT 1`,
    [reference, marketId]
  );
  if (!rows.length) {
    throw new OperationsWorkspaceError(
      'workspace_parcel_not_found',
      'Colis introuvable dans ce marché',
      404
    );
  }
  const parcel = rows[0];
  if (parcel.relais_id && parcel.relais_market_id !== marketId) {
    throw new OperationsWorkspaceError(
      'relay_market_mismatch',
      'Le relais du colis appartient à un autre marché',
      409
    );
  }
  return parcel;
}

async function runDistribution(market) {
  const resolvedMarket = requireMarket(market);
  const { rows } = await db.query(
    `SELECT o.id, o.reference, o.relais_id, r.market_id AS relais_market_id
       FROM orders o
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.market_id = $1
        AND o.status IN ('ordered', 'preparation', 'available')
        AND EXISTS (
          SELECT 1 FROM order_items oi
           WHERE oi.order_id = o.id
             AND oi.fulfillment_source = 'IMPORT'
             AND NOT EXISTS (
               SELECT 1 FROM parcel_items pi
               JOIN parcels p ON p.id = pi.parcel_id AND p.status <> 'cancelled'
               WHERE pi.order_item_id = oi.id
             )
        )
      ORDER BY o.created_at ASC`,
    [resolvedMarket.id]
  );

  const inconsistent = rows.find(row => row.relais_id && row.relais_market_id !== resolvedMarket.id);
  if (inconsistent) {
    throw new OperationsWorkspaceError(
      'relay_market_mismatch',
      `Répartition bloquée : ${inconsistent.reference} pointe vers un relais hors marché`,
      409
    );
  }

  const details = [];
  for (const row of rows) {
    try {
      const result = await autoParcel.distributeOrder(row.id);
      details.push({
        order_ref: row.reference,
        success: Boolean(result && result.success),
        queued: Boolean(result && result.queued),
        already_assigned: Boolean(result && result.already_assigned),
        nothing_eligible: Boolean(result && result.nothing_eligible),
        parcel_ref: result && result.parcel_ref ? result.parcel_ref : null,
        error: result && result.error ? result.error : null,
      });
    } catch (err) {
      details.push({
        order_ref: row.reference,
        success: false,
        queued: false,
        already_assigned: false,
        nothing_eligible: false,
        parcel_ref: null,
        error: err.message,
      });
    }
  }

  return Object.freeze({
    market: resolvedMarket.code,
    attempted: rows.length,
    distributed: details.filter(row => row.success && !row.queued && !row.already_assigned && !row.nothing_eligible).length,
    queued: details.filter(row => row.queued).length,
    already_assigned: details.filter(row => row.already_assigned).length,
    errors: details.filter(row => !row.success).length,
    details: Object.freeze(details),
  });
}

// Répartition d'UNE commande du marché : même writer canonique (autoParcel.distributeOrder) que « Répartir ce marché ».
async function distributeSingleOrder(reference, market) {
  const resolvedMarket = requireMarket(market);
  const order = await resolveOrderInMarket(reference, resolvedMarket.id);
  // A1 : 'available' = réception locale déjà attestée (commande mixte). Les étapes Hub de la ligne IMPORT
  // non répartie restent ouvertes ; distributeOrder refuse (already_assigned) une commande sans ligne à répartir.
  if (!['ordered', 'preparation', 'available'].includes(order.status)) {
    throw new OperationsWorkspaceError(
      'order_not_distributable',
      `Répartition impossible : la commande ${order.reference} est au statut ${order.status}`,
      409
    );
  }
  const result = await autoParcel.distributeOrder(order.id);
  if (result && result.error === 'Order not found') {
    throw new OperationsWorkspaceError('workspace_order_not_found', 'Commande introuvable dans ce marché', 404);
  }
  return Object.freeze({
    market: resolvedMarket.code,
    order_ref: order.reference,
    success: Boolean(result && result.success),
    queued: Boolean(result && result.queued),
    already_assigned: Boolean(result && result.already_assigned),
    nothing_eligible: Boolean(result && result.nothing_eligible),
    parcel_ref: result && result.parcel_ref ? result.parcel_ref : null,
    error: result && result.error ? result.error : null,
  });
}

const SCAN_ACTIONS = Object.freeze({
  ship: Object.freeze({ event_type: 'shipped', notes: 'Expédié depuis le Hub · Workspace Opérations' }),
  receive: Object.freeze({ event_type: 'relais_received', notes: 'Reçu au relais · Workspace Opérations' }),
  collect: Object.freeze({ event_type: 'customer_collected', notes: 'Remis au client · Workspace Opérations' }),
});

// scan_events.actor_role n'accepte que hub_agent / relay_agent / driver / system / admin : les rôles de
// compatibilité projetés par la délégation (agent_hub, agent_relais) sont traduits, sinon le rôle de la
// station qui exécute l'action est utilisé. Sans cette traduction, tout scan d'un acteur non-admin était
// refusé par la contrainte (500).
const SCAN_ACTOR_ROLE = Object.freeze({ admin: 'admin', agent_hub: 'hub_agent', agent_relais: 'relay_agent' });
const SCAN_STATION_ROLE = Object.freeze({ ship: 'hub_agent', receive: 'relay_agent', collect: 'relay_agent' });

async function scanParcel(reference, action, market, actor = {}, manualInput = null) {
  // P0 #3900: le code de retrait (ou l'autorisation exceptionnelle) est une preuve
  // d'identité, pas un scan logistique. Aucun mode dégradé ne peut le remplacer.
  // Le comptoir appelle désormais le writer canonique /api/scans/collect.
  if (action === 'collect') {
    throw new OperationsWorkspaceError(
      'PICKUP_CODE_REQUIRED',
      'Remise client : saisissez le code de retrait dans le comptoir, ou utilisez la procédure exceptionnelle autorisée.',
      409
    );
  }
  const resolvedMarket = requireMarket(market);
  const manual = buildManualConfirmation(manualInput);
  const scan = SCAN_ACTIONS[action];
  if (!scan) {
    throw new OperationsWorkspaceError('invalid_scan_action', 'Action colis inconnue', 400);
  }
  const parcel = await resolveParcelInMarket(reference, resolvedMarket.id);
  if (action === 'receive') {
    // Geste reserve au colis LOCAL expedie par le Hub : un colis rattache a une expedition se receptionne par attestation.
    const { rows: [att] } = await db.query(
      `SELECT ${PARCEL_SHIPMENT_ATTACHED_SQL} AS attached FROM parcels p WHERE p.id = $1`, [parcel.id]);
    if (att && att.attached) {
      throw new OperationsWorkspaceError(
        'RELAY_RECEIVE_REQUIRES_SHIPMENT_ATTESTATION',
        'Colis rattaché à une expédition : la réception se fait par l’attestation de l’expédition (relay-shipments/:ref/receive).',
        409
      );
    }
  }
  const result = await scanEngine.processScan({
    parcel_id: parcel.id,
    event_type: scan.event_type,
    scanned_by: actor.id || null,
    actor_name: actor.full_name || 'Workspace Opérations',
    actor_role: SCAN_ACTOR_ROLE[actor.role] || SCAN_STATION_ROLE[action],
    location: resolvedMarket.code,
    notes: `${scan.notes} · ${manual.notes}`,
    metadata: {
      source: 'canonical_operations_workspace',
      market_code: resolvedMarket.code,
      ...manual.metadata,
    },
  });
  if (!result.success) {
    const error = result.error || {};
    throw new OperationsWorkspaceError(
      error.code || 'scan_rejected',
      error.message || 'Scan refusé par le moteur logistique',
      409
    );
  }
  return Object.freeze({
    reference: parcel.reference,
    action,
    status: result.parcel && result.parcel.status ? result.parcel.status : null,
    catchup_events: Array.isArray(result.catchup_events) ? result.catchup_events.length : 0,
    incidents: Array.isArray(result.incidents) ? result.incidents.length : 0,
  });
}

async function confirmCash(reference, market, actor = {}) {
  const resolvedMarket = requireMarket(market);
  const order = await resolveOrderInMarket(reference, resolvedMarket.id);
  if (!order.cash_ref_code) {
    throw new OperationsWorkspaceError('cash_reference_missing',
      'Référence de paiement cash indisponible', 409);
  }
  if (!actor.id || !actor.role) {
    throw new OperationsWorkspaceError('cash_actor_missing',
      'Acteur authentifié requis pour confirmer le cash', 403);
  }

  // Single cash authority: cross-relais, 2-actor approval, stock,
  // cash_collections and payment state are committed together.
  const result = await confirmCashByReference({
    cashRefCode: order.cash_ref_code,
    actor: { id: actor.id, role: actor.role, taskLeaseToken:actor.taskLeaseToken,
      ...(actor.delegatedMarketId ? { delegatedMarketId: actor.delegatedMarketId } : {}) },
    triggerPurchasing: require('./purchasing-trigger-service').triggerPurchasing,
    db,
  });
  if (result.status === 202 && result.body.pending_second_approval) {
    return Object.freeze({
      reference: order.reference,
      payment_status: 'pending',
      pending_second_approval: true,
      cash_control: result.body,
    });
  }
  if (result.status !== 200) {
    throw new OperationsWorkspaceError(
      result.body.code || 'cash_confirmation_rejected',
      result.body.error || 'Confirmation cash refusée',
      result.status
    );
  }
  return Object.freeze({
    reference: order.reference,
    payment_status: 'paid',
    cash_control: result.body.cash_control,
  });
}

async function assignInventory(itemId, parcelReference, market) {
  const resolvedMarket = requireMarket(market);
  if (!itemId || !parcelReference) {
    throw new OperationsWorkspaceError(
      'inventory_assignment_invalid',
      'Article inventaire et colis requis',
      400
    );
  }

  const { rows } = await db.query(
    `SELECT ii.id, ii.status, ii.order_id, o.market_id
       FROM inventory_items ii
       JOIN orders o ON o.id = ii.order_id
      WHERE ii.id = $1
        AND o.market_id = $2
      LIMIT 1`,
    [itemId, resolvedMarket.id]
  );
  if (!rows.length) {
    throw new OperationsWorkspaceError(
      'workspace_inventory_item_not_found',
      'Article inventaire introuvable dans ce marché',
      404
    );
  }

  const parcel = await resolveParcelInMarket(parcelReference, resolvedMarket.id);
  if (!['draft', 'preparation'].includes(parcel.status)) {
    throw new OperationsWorkspaceError(
      'inventory_parcel_not_open',
      `Le colis ${parcel.reference} n'est plus ouvert à l'affectation inventaire`,
      409
    );
  }
  const result = await inventory.scanIntoParcel(rows[0].id, parcel.id);
  return Object.freeze({
    item_id: rows[0].id,
    parcel_ref: parcel.reference,
    assigned: Boolean(result && result.assigned),
    matched_proposal: Boolean(result && result.matched_proposal),
  });
}

module.exports = {
  OperationsWorkspaceError,
  publicMarket,
  buildQueues,
  buildSummary,
  buildWorkspace,
  resolveOrderInMarket,
  resolveParcelInMarket,
  runDistribution,
  distributeSingleOrder,
  scanParcel,
  confirmCash,
  assignInventory,
  SCAN_ACTIONS,
  countRelayParcels,
};
