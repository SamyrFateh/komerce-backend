/**
 * @komerce-arch
 * @role          dashboard-relay-dashboard-queries
 * @domain        dashboard
 * @layer         service
 * @criticality   high
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db, services/notifications/receipts.js, services/relay-collect-amount.js, services/order-reference-v2.js, services/market-delegation-service.js, utils/logger.js
 * @used-by       routes/relay-dashboard.js
 * @db-read       incidents, markets, order_comments, order_incidents, order_items, order_status_history, orders, products, recipients, relais, sms_log, users, parcels, parcel_items, order_reference_units
 * @db-write      none
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change, market_operator_scoping (GAP-2)
 * @impact-areas  dashboard, admin-dashboard, market
 * @version       2026-09
 */

'use strict';

/**
 * services/relay-dashboard-queries.js
 *
 * Extrait de routes/relay-dashboard.js — R9 (2026-06-14)
 *
 * Expose uniquement les fonctions READ (GET) :
 *   getDashboardKPIs(user, opts)       — GET /dashboard  (KPIs + alertes relais)
 *   getOrders(user, filters, opts)     — GET /orders  (liste filtrée + enrichissement urgence)
 *   getOrderDetail(user, id, opts)     — GET /orders/:id  (détail complet)
 *
 * Les mutations (POST/PATCH) restent dans la route — inserts simples sans
 * logique partageable :
 *   POST /orders/:id/incident    → assertOrderBelongsToRelais + INSERT order_incidents
 *   POST /orders/:id/comment     → assertOrderBelongsToRelais + INSERT order_comments
 *   POST /orders/:id/escalate    → incident + comment
 *   PATCH /orders/:id/client-absent → incident + comment
 *
 * Note sécurité : le scoping par relais_id (R1 FIX) est préservé à l'identique
 * pour agent_relais.
 *
 * GAP-2 (2026-09) — market_operator : 3ᵉ cas distinct, en plus de admin (tout)
 * et agent_relais (relais_id fixe). Chaque fonction accepte un 3ᵉ paramètre
 * optionnel `{ authorizedMarkets }` (un Set<uuid> de markets.id), consulté
 * uniquement si user.role === 'market_operator'. Le filtre porte sur
 * orders.market_id (même colonne que GAP-1/hub-dashboard-queries.js), pas
 * relais_id fixe comme agent_relais — un market_operator voit TOUS les
 * relais/commandes de son marché, jamais un relais unique.
 */

const { simulationClause } = require('./simulation-visibility');
const { orderProjection, projectUnit } = require('./order-reference-v2');
const { audit } = require('./market-delegation-service');
const db  = require('../db');
const { readyProof } = require('./notifications/receipts');
const { maskLast4 } = require('./pickup-secret-service');
const { countRelayParcels } = require('./operations-relay-projection');
const { resolveCollectAmount } = require('./relay-collect-amount');
const log = require('../utils/logger').child({ module: 'relay-dashboard-queries' });

// Projection de lecture uniquement : order_incidents = signalements du relais ;
// incidents = anomalies opérationnelles canoniques. Ne jamais recopier un dossier.
// Une incohérence order_id / order_item_id doit être invisible côté relais.
// Les incidents uniquement rattachés à une commande ou à un article restent visibles.
const incidentOrderIdSql = `CASE
  WHEN i.order_item_id IS NULL THEN i.order_id
  WHEN i.order_id IS NULL THEN (SELECT oi.order_id FROM order_items oi WHERE oi.id = i.order_item_id)
  ELSE (SELECT oi.order_id FROM order_items oi
        WHERE oi.id = i.order_item_id AND oi.order_id = i.order_id)
END`;
function relayIncidentCountSql(scope) {
  return `SELECT COUNT(*)::int AS c FROM (
    SELECT li.id::text AS id FROM order_incidents li
      JOIN orders o ON o.id = li.order_id
     WHERE li.status IN ('open','in_progress') AND o.simulation_scope IS NULL AND ${scope}
    UNION ALL
    SELECT i.id::text AS id FROM incidents i
      JOIN orders o ON o.id = ${incidentOrderIdSql}
     WHERE i.status IN ('open','investigating')
       AND i.client_impact IN ('delayed','partial_delivery','wrong_item','blocked')
       AND o.simulation_scope IS NULL AND ${scope}
  ) relay_incidents`;
}

/** Files de connaissance : toutes les commandes du relais, pas uniquement les colis expédiés. */
async function getRelayOperationalIncidents(user, { authorizedMarkets = null } = {}) {
  const params = [];
  let scope = '';
  if (user.role === 'agent_relais') {
    params.push(user.relais_id);
    scope = 'AND o.relais_id = $1';
  } else if (user.role === 'market_operator') {
    params.push(authorizedMarkets ? Array.from(authorizedMarkets) : []);
    scope = 'AND o.market_id = ANY($1::uuid[])';
  }
  // Signalements locaux et incidents canoniques : même file de travail,
  // mêmes frontières relais/marché. Les retours après remise restent visibles.
  const { rows } = await db.query(`
    SELECT x.id, x.order_id, x.order_reference, x.market_code,
           x.incident_type, x.severity, x.client_impact, x.title,
           x.status, x.created_at, x.resolver_domain, x.product_name, x.source
      FROM (
        SELECT i.id::text AS id, o.id AS order_id, o.reference AS order_reference, m.code::text AS market_code,
               i.incident_type::text AS incident_type, i.severity::text AS severity,
               i.client_impact::text AS client_impact, i.title::text AS title,
               i.status::text AS status, i.created_at,
               i.resolver_domain::text AS resolver_domain,
               pr.name::text AS product_name, 'canonical'::text AS source
          FROM incidents i
          JOIN orders o ON o.id = ${incidentOrderIdSql}
          LEFT JOIN markets m ON m.id = o.market_id
          LEFT JOIN order_items oi ON oi.id = i.order_item_id
          LEFT JOIN products pr ON pr.id = oi.product_id
         WHERE i.status IN ('open','investigating')
           AND i.client_impact IN ('delayed','partial_delivery','wrong_item','blocked')
           AND o.simulation_scope IS NULL
           AND o.status::text NOT IN ('cancelled','refunded','collected')
           AND o.relais_id IS NOT NULL
           ${scope}
        UNION ALL
        SELECT li.id::text AS id, o.id AS order_id, o.reference AS order_reference, m.code::text AS market_code,
               li.type::text AS incident_type,
               (CASE li.priority::text WHEN 'urgent' THEN 'critical'
                 WHEN 'high' THEN 'high' ELSE 'medium' END)::text AS severity,
               'blocked'::text AS client_impact,
               COALESCE(NULLIF(li.description::text,''),li.type::text) AS title,
               li.status::text AS status, li.created_at,
               NULL::text AS resolver_domain, NULL::text AS product_name,
               'relay_report'::text AS source
          FROM order_incidents li
          JOIN orders o ON o.id = li.order_id
          LEFT JOIN markets m ON m.id = o.market_id
         WHERE li.status IN ('open','in_progress')
           AND o.simulation_scope IS NULL
           AND o.relais_id IS NOT NULL
           ${scope}
      ) x
     ORDER BY CASE x.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
              x.created_at DESC
     LIMIT 40
  `, params);
  return { incidents: rows };
}

async function getDashboardKPIs(user, { authorizedMarkets = null } = {}) {
  const kpiParams = [];
  let kpiWhere = 'WHERE simulation_scope IS NULL';
  if (user.role === 'agent_relais') {
    kpiParams.push(user.relais_id);
    kpiWhere = 'WHERE simulation_scope IS NULL AND relais_id = $1';
  } else if (user.role === 'market_operator') {
    kpiParams.push(authorizedMarkets ? Array.from(authorizedMarkets) : []);
    kpiWhere = 'WHERE simulation_scope IS NULL AND market_id = ANY($1::uuid[])';
  }

  const { rows: [kpi] } = await db.query(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'available'
        AND payment_mode = 'cash_relais' AND payment_status = 'pending') AS cash_a_encaisser,
      COUNT(*) FILTER (WHERE status = 'collected'
        AND collected_at::date = CURRENT_DATE)        AS collectes_aujourd_hui,
      COUNT(*) FILTER (WHERE status = 'collected'
        AND collected_at >= NOW() - INTERVAL '7 days') AS collectes_7j,
      COUNT(*) FILTER (WHERE status = 'available'
        AND available_at < NOW() - INTERVAL '72 hours') AS en_attente_72h,
      COUNT(*) FILTER (WHERE status NOT IN ('collected','cancelled','refunded')) AS total_actives,
      COALESCE(SUM(total_kmf) FILTER (WHERE status = 'available'
        AND payment_mode = 'cash_relais' AND payment_status = 'pending'), 0) AS montant_cash_pending
    FROM orders
    ${kpiWhere}
  `, kpiParams);

  // « En transit » et « Disponibles » : projection colis unique du workspace Opérations (LIVE-06).
  const shared = await countRelayParcels({
    marketIds: user.role === 'market_operator' ? (authorizedMarkets ? Array.from(authorizedMarkets) : []) : null,
    relaisId: user.role === 'agent_relais' ? user.relais_id : null,
  });

  let incidents_ouverts = 0;
  try {
    let incQuery, incParams;
    if (user.role === 'agent_relais') {
      incQuery = relayIncidentCountSql('o.relais_id = $1');
      incParams = [user.relais_id];
    } else if (user.role === 'market_operator') {
      incQuery = relayIncidentCountSql('o.market_id = ANY($1::uuid[])');
      incParams = [authorizedMarkets ? Array.from(authorizedMarkets) : []];
    } else {
      incQuery = relayIncidentCountSql('TRUE');
      incParams = [];
    }
    const { rows: [inc] } = await db.query(incQuery, incParams);
    incidents_ouverts = inc.c;
  } catch(e) { log.error({ err: e }, '[RELAY-DASH] Incidents KPI error'); throw e; }

  // Cash à encaisser par devise du MARCHÉ (jamais une somme KMF mélangeant les pays).
  const { rows: cashRows } = await db.query(`
    SELECT total_kmf, display_total_amount, display_currency,
           (SELECT m.currency FROM markets m WHERE m.id = orders.market_id) AS market_currency
    FROM orders ${kpiWhere}
      AND status = 'available' AND payment_mode = 'cash_relais' AND payment_status = 'pending'
  `, kpiParams);
  const cashByCurrency = new Map();
  let cashSansMontantLocal = 0;
  for (const row of cashRows || []) {
    const a = resolveCollectAmount(row);
    if (!a.available) { cashSansMontantLocal += 1; continue; }
    cashByCurrency.set(a.currency, (cashByCurrency.get(a.currency) || 0) + a.amount);
  }
  const montantCashParDevise = Array.from(cashByCurrency, ([currency, amount]) => ({ currency, amount }));
  const cashLabel = montantCashParDevise.map(c => `${c.amount.toLocaleString('fr-FR')} ${c.currency}`).join(' + ')
    + (cashSansMontantLocal ? `${montantCashParDevise.length ? ' + ' : ''}${cashSansMontantLocal} sans montant local` : '');

  const alertes = [];
  if (Number(kpi.en_attente_72h) > 0)
    alertes.push({ type: 'warning', message: `${kpi.en_attente_72h} colis en attente depuis +72h` });
  if (Number(kpi.cash_a_encaisser) > 0)
    alertes.push({ type: 'info', message: `${kpi.cash_a_encaisser} paiements cash à encaisser (${cashLabel || '—'})` });
  if (incidents_ouverts > 0)
    alertes.push({ type: 'danger', message: `${incidents_ouverts} incident(s) non résolu(s)` });

  return {
    kpi: {
      en_transit: shared.in_transit,
      disponibles: shared.available,
      cash_a_encaisser: Number(kpi.cash_a_encaisser),
      // Pivot interne KMF — NE PAS afficher à un agent : utiliser montant_cash_par_devise.
      montant_cash_pending: Math.round(Number(kpi.montant_cash_pending)),
      montant_cash_par_devise: montantCashParDevise,
      cash_sans_montant_local: cashSansMontantLocal,
      collectes_aujourd_hui: Number(kpi.collectes_aujourd_hui),
      collectes_7j: Number(kpi.collectes_7j),
      en_attente_72h: Number(kpi.en_attente_72h),
      total_actives: Number(kpi.total_actives),
      incidents_ouverts,
    },
    alertes,
    // Heure serveur de la lecture (affichée par l'écran Live).
    generated_at: new Date().toISOString(),
  };
}

async function getOrders(user, { status, search, market, reference, limit = 50, offset = 0 }, { authorizedMarkets = null, includeSimulation = false, counter = false } = {}) {
  counter = counter === true && user.role === 'agent_relais';
  let where = `WHERE ${simulationClause('o', includeSimulation)}`;
  const params = [];
  let pi = 1;

  if (user.role === 'agent_relais') {
    where += ` AND o.relais_id = $${pi}`;
    params.push(user.relais_id);
    pi++;
  } else if (user.role === 'market_operator') {
    where += ` AND o.market_id = ANY($${pi}::uuid[])`;
    params.push(authorizedMarkets ? Array.from(authorizedMarkets) : []);
    pi++;
  }

  if (status) {
    const statuses = status.split(',').map(s => s.trim());
    where += ` AND o.status::text = ANY($${pi}::text[])`;
    params.push(statuses);
    pi++;
  } else if (!counter) {
    // « Tous les colis » inclut ceux en transit, comme la tuile du tableau de bord (LIVE-04).
    where += ` AND o.status IN ('shipped','in_transit','available','collected')`;
  }

  // Filtres V4 additifs : jamais de remplacement des restrictions acteur.
  if (market != null && market !== '') {
    where += ` AND o.market_id IN (SELECT m.id FROM markets m WHERE m.code = $${pi})`;
    params.push(String(market).toUpperCase());
    pi++;
  }
  if (reference) {
    where += ` AND strpos(upper(o.reference), upper($${pi})) > 0`;
    params.push(String(reference).slice(0,120));
    pi++;
  }

  if (search) {
    where += ` AND (o.reference ILIKE $${pi} OR rc.full_name ILIKE $${pi} OR rc.phone ILIKE $${pi})`;
    params.push(`%${search}%`);
    pi++;
  }

  params.push(Math.min(100, Number(limit) || 50));
  params.push(Math.max(0, Number(offset) || 0));

  const { rows } = await db.query(`
    SELECT
      o.id, o.reference, o.status, o.total_kmf, o.simulation_scope,
      o.display_total_amount, o.display_currency,
      (SELECT m.currency FROM markets m WHERE m.id = o.market_id) AS market_currency,
       (SELECT m.code FROM markets m WHERE m.id = o.market_id) AS market_code,
      o.payment_mode, o.payment_status, o.pickup_secret_last4,
      o.created_at, o.ordered_at, o.shipped_at, o.in_transit_at,
      o.available_at, o.collected_at, o.cancelled_at, o.updated_at,
      rc.full_name AS client_nom, rc.phone AS client_phone,
      u.email AS client_email, u.full_name AS user_name,
      r.name AS relais_nom, r.island AS ile,
      EXTRACT(EPOCH FROM (NOW() - COALESCE(o.available_at, o.updated_at))) / 3600 AS heures_attente,
      EXTRACT(EPOCH FROM (NOW() - o.created_at)) / 86400 AS age_jours,
      (SELECT COUNT(*) FROM order_items WHERE order_id = o.id)::int AS nb_items,
      -- Quantités physiques, et non nombre de lignes commerciales.
      (SELECT COALESCE(SUM(GREATEST(COALESCE(pi.qty_received,0)-COALESCE(pi.qty_collected,0),0)),0)::int
         FROM parcels pa JOIN parcel_items pi ON pi.parcel_id=pa.id
         JOIN order_items oi ON oi.id=pi.order_item_id
        WHERE pa.order_id=o.id AND oi.order_id=o.id AND pa.relais_id=o.relais_id
          AND pa.status='available' AND pa.cancelled_at IS NULL) AS relay_ready_units,
      (SELECT COALESCE(SUM(pi.qty_collected),0)::int
         FROM parcels pa JOIN parcel_items pi ON pi.parcel_id=pa.id
         JOIN order_items oi ON oi.id=pi.order_item_id
        WHERE pa.order_id=o.id AND oi.order_id=o.id AND pa.relais_id=o.relais_id
          AND pa.status='collected' AND pa.cancelled_at IS NULL) AS relay_handed_units,
      (SELECT p.name FROM order_items oi JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = o.id ORDER BY oi.created_at ASC LIMIT 1) AS premier_produit,
      ((SELECT COUNT(*)::int FROM order_incidents WHERE order_id = o.id AND status IN ('open','in_progress'))
       + (SELECT COUNT(*)::int FROM incidents i
            WHERE ${incidentOrderIdSql} = o.id
              AND i.status IN ('open','investigating')
              AND i.client_impact IN ('delayed','partial_delivery','wrong_item','blocked'))) AS incidents_ouverts,
      (SELECT COUNT(*)::int FROM order_comments WHERE order_id = o.id) AS nb_commentaires
    FROM orders o
    LEFT JOIN users u ON u.id = o.user_id
    LEFT JOIN recipients rc ON rc.id = o.recipient_id
    LEFT JOIN relais r ON r.id = o.relais_id
    ${where}
    ORDER BY
      CASE o.status
        WHEN 'available' THEN 1
        WHEN 'in_transit' THEN 2
        WHEN 'collected' THEN 3
        ELSE 4
      END,
      o.available_at ASC NULLS LAST,
      o.created_at DESC, o.id DESC
    LIMIT $${pi} OFFSET $${pi + 1}
  `, params);

  const orders = rows.map(o => {
    const heures = Math.round(Number(o.heures_attente) || 0);
    let urgence = 'normale';
    if (o.status === 'available') {
      if (heures > 120) urgence = 'critique';
      else if (heures > 72) urgence = 'haute';
      else if (heures > 24) urgence = 'moyenne';
    }
    return {
      ...o,
      pickup_code: maskLast4(o.pickup_secret_last4),
      total_kmf: Number(o.total_kmf),
      a_encaisser: resolveCollectAmount(o),
      heures_attente: heures,
      age_jours: Math.round(Number(o.age_jours)),
      urgence,
      cash_pending: o.payment_mode === 'cash_relais' && o.payment_status !== 'paid',
    };
  });

  return { total: orders.length, orders };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getOrderDetail(user, orderId, { authorizedMarkets = null } = {}) {
  const isUuid = UUID_RE.test(orderId);
  // Bind $1 prend le type uuid dans la première branche. Caster explicitement
  // la référence texte évite PostgreSQL 42883 (text = uuid) sur les deep-links.
  const whereClause = isUuid ? '(o.id = $1::uuid OR o.reference = $1::text)' : 'o.reference = $1::text';

  const { rows: [order] } = await db.query(`
    SELECT
      o.*,
      rc.full_name AS client_nom, rc.phone AS client_phone,
      u.email AS client_email, u.full_name AS user_name, u.phone AS user_phone,
      r.name AS relais_nom, r.island AS ile, r.address AS relais_adresse,
      r.phone AS relais_phone,
      (SELECT m.currency FROM markets m WHERE m.id = o.market_id) AS market_currency,
       (SELECT m.code FROM markets m WHERE m.id = o.market_id) AS market_code,
      EXTRACT(EPOCH FROM (NOW() - COALESCE(o.available_at, o.updated_at))) / 3600 AS heures_attente,
      EXTRACT(EPOCH FROM (NOW() - o.created_at)) / 86400 AS age_jours
    FROM orders o
    LEFT JOIN users u ON u.id = o.user_id
    LEFT JOIN recipients rc ON rc.id = o.recipient_id
    LEFT JOIN relais r ON r.id = o.relais_id
    WHERE ${whereClause}
  `, [orderId]);

  if (!order) return null;

  if (user.role === 'agent_relais' && String(order.relais_id) !== String(user.relais_id)) {
    log.warn(`[RELAY] IDOR bloqué — user ${user.id} (relais ${user.relais_id}) → order ${order.id} (relais ${order.relais_id})`);
    return { forbidden: true };
  }
  if (user.role === 'market_operator' && (!authorizedMarkets || !authorizedMarkets.has(order.market_id))) {
    log.warn(`[RELAY] Scope marché refusé — user ${user.id} → order ${order.id} (market ${order.market_id})`);
    return { forbidden: true };
  }

  const { rows: items } = await db.query(`
    SELECT oi.*, p.name AS produit_nom, p.image_url, p.category
    FROM order_items oi
    JOIN products p ON p.id = oi.product_id
    WHERE oi.order_id = $1
  `, [order.id]);

  const { rows: timeline } = await db.query(`
    SELECT osh.status, osh.note, osh.created_at,
      u.full_name AS changed_by_name, u.role AS changed_by_role
    FROM order_status_history osh
    LEFT JOIN users u ON u.id = osh.changed_by
    WHERE osh.order_id = $1
    ORDER BY osh.created_at ASC
  `, [order.id]);

  let incidents = [];
  try {
    const { rows } = await db.query(`
      SELECT li.id::text AS id, li.type::text AS type, li.priority::text AS priority, li.status::text AS status,
             li.description, li.created_at, u.full_name AS resolved_by_name,
             'relay'::text AS source, NULL::text AS client_impact, NULL::text AS product_name
        FROM order_incidents li
        LEFT JOIN users u ON u.id = li.resolved_by
       WHERE li.order_id = $1
      UNION ALL
      SELECT i.id::text AS id, i.incident_type AS type,
             CASE WHEN i.severity IN ('critical','high') THEN 'high' ELSE 'normal' END AS priority,
             i.status::text AS status, COALESCE(i.description,i.title) AS description,
             i.created_at, NULL::text AS resolved_by_name,
             'operations'::text AS source, i.client_impact,
             pr.name AS product_name
        FROM incidents i
        LEFT JOIN order_items oi ON oi.id = i.order_item_id
        LEFT JOIN products pr ON pr.id = oi.product_id
       WHERE ${incidentOrderIdSql} = $1
         AND i.client_impact IN ('delayed','partial_delivery','wrong_item','blocked')
      ORDER BY created_at DESC
    `, [order.id]);
    incidents = rows;
  } catch(e) {}

  let comments = [];
  try {
    const { rows } = await db.query(`SELECT * FROM order_comments WHERE order_id = $1 ORDER BY created_at DESC`, [order.id]);
    comments = rows;
  } catch(e) {}

  let sms_log = [];
  try {
    const { rows } = await db.query(`
      SELECT type AS event, status, sent_at, NULL::text AS message_preview
      FROM sms_log WHERE order_id = $1
      ORDER BY sent_at DESC NULLS LAST, created_at DESC, id DESC
    `, [order.id]);
    sms_log = rows;
  } catch(e) { log.warn({ err: e, order_id: order.id }, '[RELAY-DASH] SMS history read failed'); }

  let client_history = { total_orders: 0, total_spent_kmf: 0, problems: 0 };
  if (order.user_id) {
    const historyParams = [order.user_id];
    let historyMarketClause = '';
    if (user.role === 'market_operator') {
      // authorizedMarkets est non nul ici : un market_operator sans scope a déjà reçu `forbidden`.
      historyParams.push(Array.from(authorizedMarkets));
      historyMarketClause = ' AND market_id = ANY($2::uuid[])';
    }
    const { rows: [hist] } = await db.query(`
      SELECT
        COUNT(*)::int AS total_orders,
        COALESCE(SUM(total_kmf), 0) AS total_spent_kmf,
        COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
        MIN(created_at) AS first_order
      FROM orders WHERE user_id = $1${historyMarketClause}
    `, historyParams);
    client_history = {
      total_orders: hist.total_orders,
      total_spent_kmf: Math.round(Number(hist.total_spent_kmf)),
      cancelled: hist.cancelled,
      first_order: hist.first_order,
      is_recurring: hist.total_orders > 1,
    };
  }

  const paiement = {
    mode: order.payment_mode,
    status: order.payment_status,
    is_paid: order.payment_status === 'paid',
    cash_pending: order.payment_mode === 'cash_relais' && order.payment_status !== 'paid',
    total_kmf: Number(order.total_kmf),
    a_encaisser: resolveCollectAmount(order),
    total_eur: order.total_eur ? Number(order.total_eur) : null,
    wallet_applied: order.wallet_applied_kmf ? Number(order.wallet_applied_kmf) : 0,
    bloquant_pour_remise: order.payment_mode === 'cash_relais' && order.payment_status !== 'paid',
  };

  return {
    order: {
      id: order.id, reference: order.reference, status: order.status,
      market_code: order.market_code,
      pickup_code: maskLast4(order.pickup_secret_last4),
      created_at: order.created_at, updated_at: order.updated_at,
      age_jours: Math.round(Number(order.age_jours)),
      heures_attente: Math.round(Number(order.heures_attente) || 0),
    },
    client: {
      nom: order.client_nom || order.user_name || 'Client',
      phone: order.client_phone || order.user_phone || '',
      email: order.client_email || '',
      history: client_history,
    },
    relais: {
      nom: order.relais_nom, ile: order.ile,
      adresse: order.relais_adresse, phone: order.relais_phone,
    },
    paiement,
    items: items.map(i => ({
      produit: i.produit_nom, image: i.image_url, category: i.category,
      quantity: Number(i.quantity), prix_kmf: Number(i.price_kmf),
    })),
    timeline,
    incidents,
    comments,
    notifications_envoyees: sms_log,
  };
}


/** #5795 : projection dédiée au suivi du comptoir, sans jointure identité,
 *  sans secret de retrait, ni prix d'achat. Les quantités sont des preuves
 *  physiques par ligne, jamais une déduction du statut global de commande.
 *  L'agent ne peut fournir aucun relais cible. Pagination par commande mère. */
async function getRelayTracking(user, filters = {}, { includeSimulation = false } = {}) {
  if (user?.role !== 'agent_relais' || !UUID_RE.test(String(user.relais_id || ''))) {
    throw Object.assign(new Error('Relais non autorisé'), { status: 403, code: 'RELAY_TRACKING_SCOPE_REQUIRED' });
  }
  const { reference = '', status = '', limit = 30, offset = 0 } = filters;
  const n = Number(limit), start = Number(offset);
  if (typeof reference !== 'string' || reference.length > 120 || typeof status !== 'string' ||
      status.length > 120 || !Number.isSafeInteger(n) || n < 1 || n > 100 ||
      !Number.isSafeInteger(start) || start < 0 || start > 1000000) {
    throw Object.assign(new Error('Filtres de suivi invalides'), { status: 400, code: 'RELAY_TRACKING_FILTER_INVALID' });
  }
  const statuses = status ? status.split(',').map(s => s.trim()) : [];
  if (statuses.some(s => !/^[a-z_]{1,40}$/.test(s))) {
    throw Object.assign(new Error('Statut de suivi invalide'), { status: 400, code: 'RELAY_TRACKING_FILTER_INVALID' });
  }
  const { rows } = await db.query(`
    WITH page AS (
      SELECT o.id, o.reference, o.status::text AS status, o.payment_status::text AS payment_status,
             o.created_at, o.updated_at, o.relais_id,
             ((SELECT COUNT(*)::int FROM order_incidents WHERE order_id=o.id AND status IN ('open','in_progress'))
              + (SELECT COUNT(*)::int FROM incidents i WHERE ${incidentOrderIdSql}=o.id
                 AND i.status IN ('open','investigating') AND i.client_impact IN ('delayed','partial_delivery','wrong_item','blocked'))) AS incidents_open
        FROM orders o
       WHERE o.relais_id=$1 AND ${simulationClause('o', includeSimulation)}
         AND (cardinality($2::text[])=0 OR o.status::text=ANY($2::text[]))
         AND ($3::text='' OR strpos(upper(o.reference),upper($3))>0 OR EXISTS (
           SELECT 1 FROM order_reference_units u WHERE u.order_id=o.id
             AND strpos(upper(left(o.reference,length(o.reference)-2)||lpad(u.ordinal::text,2,'0')),upper($3))>0
         ))
       ORDER BY o.created_at DESC,o.id DESC LIMIT $4 OFFSET $5
    )
    SELECT page.id,page.reference,page.status,page.payment_status,page.created_at,page.updated_at,page.incidents_open,
           COALESCE(lines.items,'[]'::jsonb) AS items
      FROM page
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'id',oi.id,'product',p.name,'image_url',p.image_url,'quantity',oi.quantity,
          'variant',oi.variant_combo,'fulfillment_source',oi.fulfillment_source,
          'shipped',COALESCE(physical.shipped,0),'received',COALESCE(physical.received,0),
          'ready',COALESCE(physical.ready,0),'handed',COALESCE(physical.handed,0),
          'ordinals',COALESCE(refs.ordinals,'[]'::jsonb)
        ) ORDER BY oi.created_at,oi.id) AS items
          FROM order_items oi LEFT JOIN products p ON p.id=oi.product_id
          LEFT JOIN LATERAL (
            SELECT SUM(pi.qty_shipped)::int AS shipped,SUM(pi.qty_received)::int AS received,
                   SUM(CASE WHEN pa.status='available' THEN GREATEST(COALESCE(pi.qty_received,0)-COALESCE(pi.qty_collected,0),0) ELSE 0 END)::int AS ready,
                   SUM(pi.qty_collected)::int AS handed
              FROM parcel_items pi JOIN parcels pa ON pa.id=pi.parcel_id
             WHERE pi.order_item_id=oi.id AND pa.order_id=page.id AND pa.relais_id=page.relais_id AND pa.cancelled_at IS NULL
          ) physical ON true
          LEFT JOIN LATERAL (
            SELECT jsonb_agg(u.ordinal ORDER BY u.ordinal) AS ordinals
              FROM order_reference_units u WHERE u.order_id=page.id AND u.order_item_id=oi.id
          ) refs ON true
         WHERE oi.order_id=page.id
      ) lines ON true
     ORDER BY page.created_at DESC,page.id DESC
  `, [user.relais_id, statuses, reference.trim(), n + 1, start]);
  // Commande prête : ce qui prouve que le client le sait. Les autres statuts n'attendent rien de lui.
  const proofs = await readyProof(db, rows.slice(0,n).filter(row => row.status === 'available').map(row => row.id));
  const orders = rows.slice(0,n).map(row => ({
    ...(row.status === 'available' ? { ready_message: proofs.get(String(row.id)) || null } : {}),
    id: row.id, reference: row.reference, ...orderProjection(row.reference),
    status: row.status, payment_status: row.payment_status, created_at: row.created_at,
    updated_at: row.updated_at, incidents_open: row.incidents_open,
    items: row.items.map(item => ({
      id: item.id, product: item.product, image_url: item.image_url, variant: item.variant,
      quantity: item.quantity, fulfillment_source: item.fulfillment_source,
      shipped: item.shipped, received: item.received, ready: item.ready, handed: item.handed,
      article_references: orderProjection(row.reference).reference_version === 2
        ? item.ordinals.map(ordinal => projectUnit(row.reference, ordinal)) : [],
    })),
  }));
  return { orders, limit: n, offset: start, has_more: rows.length > n };
}


/** Explicit on-demand disclosure. The same relay and simulation boundary
 *  applies before reading identity, and audit must succeed before disclosure.
 *  Never return a user ID, email, secret, or full client dossier. */
async function revealRelayTrackingIdentity(user, orderId, { includeSimulation = false } = {}) {
  if (user?.role !== 'agent_relais' || !UUID_RE.test(String(user.relais_id || '')) || !UUID_RE.test(String(user.id || ''))) {
    throw Object.assign(new Error('Relais non autorisé'), {status:403,code:'RELAY_TRACKING_SCOPE_REQUIRED'});
  }
  if (!UUID_RE.test(String(orderId || ''))) return null;
  const { rows:[row] } = await db.query(`
    SELECT o.id,o.market_id,o.relais_id,COALESCE(rc.full_name,u.full_name) AS name,
           COALESCE(rc.phone,u.phone) AS phone
      FROM orders o
      LEFT JOIN recipients rc ON rc.id=o.recipient_id
      LEFT JOIN users u ON u.id=o.user_id
     WHERE o.id=$2 AND o.relais_id=$1 AND ${simulationClause('o',includeSimulation)}
  `,[user.relais_id,orderId]);
  if(!row)return null;
  await audit(db,{actorUserId:user.id,marketId:row.market_id,
    action:'RELAY_TRACKING_IDENTITY_REVEALED',after:{order_id:row.id,relais_id:row.relais_id}});
  return {name:row.name || null,phone:row.phone || null};
}

module.exports = { getDashboardKPIs, getOrders, getOrderDetail, getRelayOperationalIncidents, getRelayTracking, revealRelayTrackingIdentity };
