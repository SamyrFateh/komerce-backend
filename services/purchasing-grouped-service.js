/**
 * @komerce-arch
 * @role          purchasing-grouped-service
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        supplier id, procurement hub ref, purchase line ids, purchase order id, cancel reason, actor
 * @outputs       open-line groups, draft grouped purchase order, detach/discard/cancel results
 * @depends       db, services/purchase-line-snapshot.js, utils/logger.js
 * @used-by       routes/purchasing.js, services/purchasing-admin-service.js
 * @db-read       purchase_lines, purchase_orders, order_items, orders, markets, products, suppliers, v_purchase_line_market, v_purchase_line_progress, purchase_order_authorizations, relay_return_compensations, disputes, relay_product_return_receipts, manual_purchase_executions, supplier_offer_continuity_approvals
 * @db-write      purchase_lines, purchase_orders
 * @db-txn        owned
 * @doctrine      docs/doctrine/DOCTRINE_PROCUREMENT_FULFILLMENT.md
 * @impact-areas  purchasing, admin-dashboard
 * @version       2026-10
 */

'use strict';

/**
 * Forme regroupée des purchase_orders (PR 4/8, MISSION_PURCHASE_LINES), derrière KOMERCE_GROUPED_PURCHASING.
 *
 * Une ligne ouverte (purchase_lines sans PO) est regroupée par (fournisseur, hub, marché) dans une PO `draft` ; la PO
 * regroupée n'a pas de colonnes de ligne (order_id, qty, supplier_sku… NULL). Les gardes I2–I5 sont en base ;
 * ce service donne des erreurs lisibles et pose l'ordre de verrouillage commun : PO d'abord, lignes ensuite
 * (identifiants triés), pour qu'annulation de commande, détachement et abandon ne s'interbloquent pas.
 *
 * Soumission, confirmation par PO, règlement et reliquats : purchasing-engagement-service.js (PR 5).
 */

const db = require('../db');
const providerAuthority = require('./suppliers/provider-authority');
const log = require('../utils/logger').child({ module: 'purchasing-grouped' });

const GROUPED_ROUTE_CODE = 'PURCHASE_ORDER_GROUPED_USE_PO_ROUTES';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, code, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function requireUuid(value, name) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw fail(400, 'INVALID_INPUT', `${name} invalide`);
  }
  return value;
}

function requireLineIds(lineIds) {
  if (!Array.isArray(lineIds) || lineIds.length === 0) {
    throw fail(400, 'INVALID_INPUT', 'line_ids doit contenir au moins une ligne');
  }
  const ids = lineIds.map((id) => requireUuid(id, 'line_ids[]'));
  if (new Set(ids).size !== ids.length) {
    throw fail(400, 'INVALID_INPUT', 'line_ids contient des doublons');
  }
  return [...ids].sort();
}

/** Les routes historiques ne servent que la forme historique : une PO regroupée y répond 409. */
function groupedRouteError() {
  return fail(409, GROUPED_ROUTE_CODE, 'Cette PO est regroupée : utilisez les routes /po/:po_id de purchasing');
}

async function withTransaction(work) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const value = await work(client);
    await client.query('COMMIT');
    return value;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw mapDbError(err);
  } finally {
    client.release();
  }
}

// Les gardes de base lèvent 23514 avec un préfixe de code lisible : on les remonte en 409.
function mapDbError(err) {
  if (err && err.status) return err;
  const match = /^(purchase_line_[a-z_]+)/.exec(err && err.message ? err.message : '');
  if (err && err.code === '23514' && match) {
    return fail(409, match[1].toUpperCase(), err.message);
  }
  return err;
}

// P0 #5281: fail closed on the current commercial source, never on a UI snapshot.
// The caller holds its PO/line locks. NOWAIT on the order prevents a lock cycle
// with cancellation/refund transactions which may already own the order.
async function assertCommercialPurchaseItem(client, row) {
  if (row.fulfillment_source !== 'IMPORT') throw fail(409, 'ORDER_ITEM_LOCAL_STOCK', 'Seul un article IMPORT relève des achats Hub');
  if (['cancelled','refunded'].includes(row.order_status)) throw fail(409, 'ORDER_CANCELLED', 'Commande annulée ou remboursée : achat interdit');
  // SAV is not a commercial sale. A payment-mode label is never sufficient:
  // require the persisted compensation, actual return receipt and exact original item.
  if (row.payment_mode === 'sav_replacement') {
    const { rows } = await commercialRead(client, `
      SELECT c.id FROM relay_return_compensations c
      JOIN disputes d ON d.id=c.request_id AND d.type='product_return'
      JOIN relay_product_return_receipts r ON r.request_id=c.request_id
      JOIN order_items origin ON origin.id=d.return_order_item_id AND origin.order_id=c.order_id
      JOIN order_items replacement ON replacement.id=$2 AND replacement.order_id=c.replacement_order_id
      WHERE c.replacement_order_id=$1 AND c.movement='reship' AND c.amount=0
        AND d.order_id=c.order_id AND replacement.replacement_source_item_id=origin.id
        AND replacement.product_id=origin.product_id AND replacement.sku_id IS NOT DISTINCT FROM origin.sku_id
        AND replacement.fulfillment_source=origin.fulfillment_source
        AND replacement.quantity=r.quantity AND r.quantity=d.return_quantity
        AND replacement.price_kmf=0
      FOR SHARE OF c,d,r,origin NOWAIT
    `, [row.commercial_order_id, row.commercial_item_id]);
    if (rows.length !== 1) throw fail(409, 'PURCHASE_SAV_PROOF_REQUIRED', 'Remplacement SAV sans décision et reprise physique concordantes');
    return;
  }
  if (row.payment_status !== 'paid') throw fail(409, 'ORDER_PAYMENT_NOT_CONFIRMED', 'Paiement client intégral non confirmé : achat commercial interdit');
}
async function commercialRead(client, sql, params) {
  try { return await client.query(sql, params); }
  catch (error) {
    if (error.code === '55P03') throw fail(409, 'PURCHASE_COMMERCIAL_STATE_BUSY', 'Commande en cours de modification : réessayez après actualisation');
    throw error;
  }
}
async function assertEligiblePurchaseLines(client, ids) {
  const { rows } = await commercialRead(client, `
    SELECT pl.id, oi.id AS commercial_item_id, o.id AS commercial_order_id, oi.fulfillment_source,
           o.status::text AS order_status, o.payment_status::text AS payment_status, to_jsonb(o)->>'payment_mode' AS payment_mode
      FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id
     WHERE pl.id=ANY($1::uuid[]) AND pl.cancelled_at IS NULL
     ORDER BY o.id, oi.id, pl.id FOR SHARE OF o,oi NOWAIT
  `, [ids]);
  if (rows.length !== ids.length) throw fail(409, 'PURCHASE_LINES_UNAVAILABLE', 'Ligne d’achat absente ou annulée');
  for (const row of rows) await assertCommercialPurchaseItem(client, row);
}

// HB-11 : une PO regroupée se réceptionne par variante ; une ligne sans product_sku_id ne correspondrait à aucune réception.
async function assertLinesHaveVariant(client, ids) {
  const { rows } = await client.query(
    'SELECT id FROM purchase_lines WHERE id = ANY($1::uuid[]) AND product_sku_id IS NULL AND cancelled_at IS NULL', [ids]
  );
  if (rows.length) {
    throw fail(409, 'PURCHASE_LINE_VARIANT_REQUIRED', 'Une ligne sans variante (product_sku_id) ne peut pas être regroupée : elle ne serait pas réceptionnable', {
      line_ids: rows.map((r) => r.id),
    });
  }
}

async function lockGroupedPo(client, poId, { requireDraft = true } = {}) {
  const { rows: [po] } = await client.query(
    'SELECT id, order_id, status, supplier_id, procurement_hub_ref, market_id, trigger_mode FROM purchase_orders WHERE id = $1 FOR UPDATE',
    [poId]
  );
  if (!po) throw fail(404, 'PURCHASE_ORDER_NOT_FOUND', 'Purchase order introuvable');
  if (po.order_id !== null) {
    throw fail(409, 'PURCHASE_ORDER_NOT_GROUPED', 'Cette PO est de forme historique');
  }
  if (requireDraft && po.status !== 'draft') {
    throw fail(409, 'PURCHASE_ORDER_NOT_DRAFT', `PO au statut "${po.status}" : seule une PO draft est modifiable`, {
      current_status: po.status,
    });
  }
  return po;
}

// Une fois l'engagement validé par la responsable Hub (montant autorisé figé), le contenu de la PO ne bouge plus :
// rattacher ou détacher une ligne changerait silencieusement ce qui a été autorisé.
async function assertCommitmentNotAuthorized(client, poId) {
  const { rows } = await client.query(
    "SELECT 1 FROM purchase_order_authorizations WHERE purchase_order_id = $1 AND authorization_type = 'purchase_commitment'", [poId]);
  if (rows.length) {
    throw fail(409, 'PURCHASE_ORDER_COMMITMENT_FROZEN', 'Engagement déjà validé : le contenu de la PO est figé');
  }
}

// ─── Le marché est dérivé de la commande client et scelle la PO fournisseur ──────────────────────
// Chaque PO nouvellement préparée regroupe un seul fournisseur, un Hub et un marché.
// Les dossiers historiques multi-marchés restent lisibles, jamais réattribués silencieusement.

const LINE_COLUMNS = `
    pl.id AS line_id, pl.supplier_id, s.name AS supplier_name, s.platform AS supplier_platform, pl.procurement_hub_ref,
    pl.purchase_order_id, pl.order_item_id, vm.order_id, o.reference AS order_reference,
    vm.market_id, mk.code AS market_code, mk.name AS market_name,
    NULLIF(to_jsonb(o)->>'simulation_scope','') AS simulation_scope,
    p.name AS product_name, p.image_url AS product_image, oi.product_id,
    s.contact_name AS supplier_contact, s.contact_phone AS supplier_phone,
    (SELECT MAX(a.approved_at) FROM supplier_offer_continuity_approvals a
      WHERE a.product_sku_id = pl.product_sku_id AND a.supplier_id = pl.supplier_id) AS offer_approved_at, pl.product_sku_id, pl.supplier_sku, pl.supplier_unit_ref,
    pl.quantity, vm.effective_quantity, vm.cancelled, pl.supplier_unit_price, pl.supplier_currency, pl.created_at,
    pl.parent_line_id, pl.confirmed_quantity, pl.confirmed_unit_price, pl.confirmed_currency, pl.confirmed_at,
    pl.settled_quantity, pl.settled_at, pl.settle_reason, pl.cancel_reason,
    TRUE AS groupable,
    (pl.product_sku_id IS NOT NULL AND pl.supplier_unit_ref IS NOT NULL
       AND pl.supplier_order_identity IS NOT NULL AND pl.supplier_unit_price IS NOT NULL
       AND pl.supplier_currency IS NOT NULL) AS api_eligible`;

const LINE_JOINS = `
      FROM purchase_lines pl
      JOIN v_purchase_line_market vm ON vm.line_id = pl.id
      JOIN suppliers s ON s.id = pl.supplier_id
      JOIN order_items oi ON oi.id = pl.order_item_id
      JOIN orders o ON o.id = oi.order_id
      LEFT JOIN markets mk ON mk.id = vm.market_id
      LEFT JOIN products p ON p.id = oi.product_id`;

function shapeLine(row) {
  return {
    line_id: row.line_id,
    purchase_order_id: row.purchase_order_id,
    order_id: row.order_id,
    order_reference: row.order_reference,
    simulation_scope: row.simulation_scope || null,
    order_item_id: row.order_item_id,
    market_id: row.market_id,
    market_code: row.market_code || null,
    market_name: row.market_name || null,
    product_name: row.product_name || null,
    product_id: row.product_id,
    // De quoi passer la commande sans quitter la fenêtre : contact, photo, offre déjà validée.
    image_url: row.product_image || null,
    supplier_contact: row.supplier_contact || null,
    supplier_phone: row.supplier_phone || null,
    offer_approved_at: row.offer_approved_at || null,
    product_sku_id: row.product_sku_id,
    supplier_sku: row.supplier_sku,
    supplier_unit_ref: row.supplier_unit_ref,
    quantity: row.quantity,
    effective_quantity: row.effective_quantity,
    cancelled: row.cancelled,
    expected_unit_price: row.supplier_unit_price === null ? null : Number(row.supplier_unit_price),
    supplier_currency: row.supplier_currency,
    groupable: row.groupable,
    api_eligible: row.api_eligible,
    created_at: row.created_at,
    // PR 5 — engagement : null tant que la PO n'est pas confirmée ; reliquat = ligne dont parent_line_id est renseigné.
    parent_line_id: row.parent_line_id,
    confirmed_quantity: row.confirmed_quantity,
    confirmed_unit_price: row.confirmed_unit_price === null ? null : Number(row.confirmed_unit_price),
    confirmed_currency: row.confirmed_currency || null,
    confirmed_at: row.confirmed_at,
    settled_quantity: row.settled_quantity,
    settled_at: row.settled_at,
    settle_reason: row.settle_reason,
    cancel_reason: row.cancel_reason,
  };
}

/** Ventilation par marché (quantités et lignes seulement : aucune ventilation financière avant la PR 5). */
function summarizeMarkets(lines) {
  const byMarket = new Map();
  for (const line of lines) {
    if (line.cancelled) continue;
    const key = String(line.market_id);
    const entry = byMarket.get(key) || {
      market_id: line.market_id, market_code: line.market_code, market_name: line.market_name, lines: 0, quantity: 0,
    };
    entry.lines += 1;
    entry.quantity += Number(line.effective_quantity);
    byMarket.set(key, entry);
  }
  const markets = [...byMarket.values()].sort((a, b) => String(a.market_code || a.market_id).localeCompare(String(b.market_code || b.market_id)));
  return { markets, multi_market: markets.length > 1 };
}

// ─── Lecture : lignes ouvertes regroupées par (fournisseur, hub, marché) ─────────────────────────

/**
 * @param {{ market_id?: string }} [filter] filtre OPÉRATEUR uniquement (vue restreinte à un marché) :
 *   la clé de regroupement reste fournisseur + hub + marché (dérivé en base).
 */
async function listOpenLines({ market_id: marketId } = {}, q = db) {
  const marketFilter = marketId === undefined || marketId === null || marketId === '' ? null : requireUuid(marketId, 'market_id');
  const { rows } = await q.query(`
    SELECT ${LINE_COLUMNS}
    ${LINE_JOINS}
     WHERE pl.purchase_order_id IS NULL AND pl.cancelled_at IS NULL
       AND ($1::uuid IS NULL OR vm.market_id = $1::uuid)
     ORDER BY s.name, pl.procurement_hub_ref, pl.created_at, pl.id
  `, [marketFilter]);

  const groups = new Map();
  for (const row of rows) {
    const key = `${row.supplier_id}|${row.procurement_hub_ref}|${row.market_id}`;
    if (!groups.has(key)) {
      groups.set(key, {
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        supplier_platform: row.supplier_platform,
        procurement_hub_ref: row.procurement_hub_ref,
        market_id: row.market_id,
        market_code: row.market_code,
        market_name: row.market_name,
        currencies: new Set(),
        lines: [],
        by_supplier_unit_ref: new Map(),
      });
    }
    const group = groups.get(key);
    if (row.confirmed_currency || row.supplier_currency) group.currencies.add(row.confirmed_currency || row.supplier_currency);
    group.lines.push(shapeLine(row));
    if (row.supplier_unit_ref) {
      const agg = group.by_supplier_unit_ref.get(row.supplier_unit_ref) || { supplier_unit_ref: row.supplier_unit_ref, quantity: 0, lines: 0 };
      agg.quantity += Number(row.quantity);
      agg.lines += 1;
      group.by_supplier_unit_ref.set(row.supplier_unit_ref, agg);
    }
  }

  return {
    filter: { market_id: marketFilter },
    groups: [...groups.values()].map((g) => ({
      supplier_id: g.supplier_id,
      supplier_name: g.supplier_name,
      api_available: providerAuthority.remotePreflightRequirement(g.supplier_platform) === providerAuthority.PREFLIGHT_REQUIREMENT.REQUIRED,
      procurement_hub_ref: g.procurement_hub_ref,
      market_id: g.market_id,
      market_code: g.market_code,
      market_name: g.market_name,
      currencies: [...g.currencies].sort(),
      lines: g.lines,
      by_supplier_unit_ref: [...g.by_supplier_unit_ref.values()],
      ...summarizeMarkets(g.lines),
    })),
    total_lines: rows.length,
  };
}

async function loadPurchaseOrderLines(q, poId) {
  const { rows } = await q.query(`
    SELECT ${LINE_COLUMNS}, vp.received_quantity
    ${LINE_JOINS}
      JOIN v_purchase_line_progress vp ON vp.line_id = pl.id
     WHERE pl.purchase_order_id = $1
     ORDER BY o.created_at, pl.created_at, pl.id
  `, [poId]);
  return rows.map((row) => ({ ...shapeLine(row), received_quantity: row.received_quantity }));
}

/** Lecture d'une PO regroupée : marché canonique de l'en-tête et commandes clientes de ses lignes. */
async function getGroupedPurchaseOrder(poId, q = db) {
  requireUuid(poId, 'po_id');
  const { rows: [po] } = await q.query(`
    SELECT po.*, s.name AS supplier_name, s.platform AS supplier_platform, s.system_key AS supplier_system_key,
           (SELECT e.proof_ref FROM manual_purchase_executions e WHERE e.purchase_order_id = po.id ORDER BY e.recorded_at, e.id LIMIT 1) AS purchase_proof_ref
      FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
     WHERE po.id = $1
  `, [poId]);
  if (!po) throw fail(404, 'PURCHASE_ORDER_NOT_FOUND', 'Purchase order introuvable');
  if (po.order_id !== null) throw fail(409, 'PURCHASE_ORDER_NOT_GROUPED', 'Cette PO est de forme historique');
  const lines = await loadPurchaseOrderLines(q, po.id);
  return { purchase_order: po, lines, ...summarizeMarkets(lines) };
}

// ─── Préparation d'une PO regroupée (draft) ───────────────────────────────────────────────────────

async function preparePurchaseOrder({ supplier_id, procurement_hub_ref, line_ids, execution_mode } = {}, { actor = null } = {}) {
  // Mode d'exécution de la PO (arbitrage Hub autonome) : `manual` par défaut, indépendant de la plateforme d'origine des SKU.
  // `api` = exécution distante par le provider du fournisseur ; trigger_mode 'auto' est son seul porteur (pas de nouveau statut).
  const mode = execution_mode === undefined || execution_mode === null ? 'manual' : String(execution_mode);
  if (mode !== 'manual' && mode !== 'api') throw fail(400, 'INVALID_INPUT', 'execution_mode doit valoir manual ou api');
  const supplierId = requireUuid(supplier_id, 'supplier_id');
  const hub = typeof procurement_hub_ref === 'string' ? procurement_hub_ref.trim() : '';
  if (!hub) throw fail(400, 'INVALID_INPUT', 'procurement_hub_ref obligatoire');
  const ids = requireLineIds(line_ids);

  return withTransaction(async (client) => {
    const { rows: [supplier] } = await client.query(
      'SELECT id, platform FROM suppliers WHERE id = $1 AND deleted_at IS NULL',
      [supplierId]
    );
    if (!supplier) throw fail(404, 'SUPPLIER_NOT_FOUND', 'Fournisseur introuvable');
    if (mode === 'api' && providerAuthority.remotePreflightRequirement(supplier.platform) !== providerAuthority.PREFLIGHT_REQUIREMENT.REQUIRED) {
      throw fail(409, 'PURCHASE_ORDER_API_UNAVAILABLE', `Le fournisseur (${supplier.platform}) n'a pas d'intégration distante : la PO s'exécute en manuel`);
    }
    const triggerMode = mode === 'api' ? 'auto' : (supplier.platform === 'whatsapp' ? 'whatsapp' : 'manual');

    // Le navigateur n'est jamais autorité du marché : résolution directe par order_item -> order.
    // La garde PostgreSQL revérifie l'identité au rattachement, sous verrou de la PO.
    const { rows: markets } = await client.query(`
      SELECT DISTINCT o.market_id
        FROM purchase_lines pl
        JOIN order_items oi ON oi.id = pl.order_item_id
        JOIN orders o ON o.id = oi.order_id
       WHERE pl.id = ANY($1::uuid[])
    `, [ids]);
    if (markets.length !== 1 || !markets[0].market_id) {
      throw fail(409, 'PURCHASE_ORDER_MARKET_REQUIRED', 'Les lignes d’une PO doivent appartenir à un seul marché');
    }

    // qty est passé explicitement à NULL : la colonne garde son DEFAULT 1 pour les écrivains historiques.
    const { rows: [po] } = await client.query(`
      INSERT INTO purchase_orders (order_id, supplier_id, status, trigger_mode, procurement_hub_ref, market_id, qty, supplier_sku, notes)
      VALUES (NULL, $1, 'draft', $2, $3, $4, NULL, NULL, $5)
      RETURNING *
    `, [supplierId, triggerMode, hub, markets[0].market_id, actor && actor.id ? `[GROUPED] préparée par ${actor.id}` : '[GROUPED] préparée']);

    await client.query('SELECT id FROM purchase_lines WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
    await assertLinesHaveVariant(client, ids);
    await assertEligiblePurchaseLines(client, ids);
    // I2 : rattachement uniquement depuis l'état ouvert ; tout écart de compte annule tout.
    const { rows: attached } = await client.query(`
      UPDATE purchase_lines
         SET purchase_order_id = $1, updated_at = NOW()
       WHERE id = ANY($2::uuid[]) AND purchase_order_id IS NULL AND cancelled_at IS NULL
       RETURNING id
    `, [po.id, ids]);
    if (attached.length !== ids.length) {
      throw fail(409, 'PURCHASE_LINES_ALREADY_ATTACHED', 'Une ou plusieurs lignes sont déjà rattachées, annulées ou introuvables', {
        requested: ids.length,
        attached: attached.length,
      });
    }

    const lines = await loadPurchaseOrderLines(client, po.id);
    log.info({ po_id: po.id, supplier_id: supplierId, lines: ids.length }, '[PURCHASING] PO regroupée préparée (draft)');
    return { purchase_order: po, line_ids: ids, lines, ...summarizeMarkets(lines) };
  });
}

// ─── Enrichissement d'une PO ouverte : aucune création de nouvelle commande fournisseur ─────────
async function attachDraftLines(poId, lineIds) {
  requireUuid(poId, 'po_id');
  const ids = requireLineIds(lineIds);

  return withTransaction(async (client) => {
    // Verrouiller la PO en premier, puis les lignes dans un ordre stable.
    // Les triggers PostgreSQL imposent le même marché, le même fournisseur,
    // le même Hub, la même devise et une identité fournisseur exacte.
    const po = await lockGroupedPo(client, poId);
    if (!po.market_id) {
      throw fail(409, 'PURCHASE_ORDER_MARKET_REQUIRED', 'Ancienne PO sans marché unique : ajout impossible');
    }
    await assertCommitmentNotAuthorized(client, po.id);
    await client.query('SELECT id FROM purchase_lines WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
    await assertLinesHaveVariant(client, ids);
    await assertEligiblePurchaseLines(client, ids);
    const { rows: attached } = await client.query(`
      UPDATE purchase_lines
         SET purchase_order_id = $1, updated_at = NOW()
       WHERE id = ANY($2::uuid[]) AND purchase_order_id IS NULL AND cancelled_at IS NULL
       RETURNING id
    `, [poId, ids]);
    if (attached.length !== ids.length) {
      throw fail(409, 'PURCHASE_LINES_ALREADY_ATTACHED',
        'Une ligne est introuvable, annulée ou déjà engagée dans une autre PO',
        { requested: ids.length, attached: attached.length });
    }
    const lines = await loadPurchaseOrderLines(client, poId);
    return { purchase_order_id: poId, line_ids: ids, lines, ...summarizeMarkets(lines) };
  });
}

// ─── Détachement, abandon, annulation de ligne ───────────────────────────────────────────────────

async function detachLines(poId, lineIds) {
  requireUuid(poId, 'po_id');
  const ids = requireLineIds(lineIds);

  return withTransaction(async (client) => {
    const po = await lockGroupedPo(client, poId);
    await assertCommitmentNotAuthorized(client, po.id);
    await client.query('SELECT id FROM purchase_lines WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
    const { rows: detached } = await client.query(`
      UPDATE purchase_lines SET purchase_order_id = NULL, updated_at = NOW()
       WHERE id = ANY($1::uuid[]) AND purchase_order_id = $2
       RETURNING id
    `, [ids, po.id]);
    if (detached.length !== ids.length) {
      throw fail(409, 'PURCHASE_LINE_NOT_IN_PURCHASE_ORDER', 'Une ou plusieurs lignes ne sont pas rattachées à cette PO', {
        requested: ids.length,
        detached: detached.length,
      });
    }
    const { rows: [rest] } = await client.query(
      'SELECT count(*)::int AS n FROM purchase_lines WHERE purchase_order_id = $1 AND cancelled_at IS NULL',
      [po.id]
    );
    return { purchase_order_id: po.id, detached: ids, remaining_lines: rest.n };
  });
}

async function discardPurchaseOrder(poId) {
  requireUuid(poId, 'po_id');

  return withTransaction(async (client) => {
    const po = await lockGroupedPo(client, poId);
    await assertCommitmentNotAuthorized(client, po.id);
    await client.query('SELECT id FROM purchase_lines WHERE purchase_order_id = $1 ORDER BY id FOR UPDATE', [po.id]);
    const { rows: detached } = await client.query(`
      UPDATE purchase_lines SET purchase_order_id = NULL, updated_at = NOW()
       WHERE purchase_order_id = $1 AND cancelled_at IS NULL
       RETURNING id
    `, [po.id]);
    // Les lignes déjà annulées restent attachées : le trigger d'annulation de PO est sans effet sur elles.
    await client.query(
      `UPDATE purchase_orders SET status = 'cancelled', updated_at = NOW(),
              notes = CONCAT(COALESCE(notes, ''), E'\\n[GROUPED] abandonnée en brouillon') WHERE id = $1`,
      [po.id]
    );
    return { purchase_order_id: po.id, status: 'cancelled', detached: detached.map((r) => r.id) };
  });
}

async function cancelLine(lineId, reason) {
  requireUuid(lineId, 'line_id');
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (!cleanReason) throw fail(400, 'INVALID_INPUT', 'reason obligatoire');

  return withTransaction(async (client) => {
    // Ordre commun : PO d'abord. La PO de la ligne est lue sans verrou, verrouillée, puis la ligne est relue.
    const { rows: [peek] } = await client.query('SELECT id, purchase_order_id FROM purchase_lines WHERE id = $1', [lineId]);
    if (!peek) throw fail(404, 'PURCHASE_LINE_NOT_FOUND', 'Ligne d\'achat introuvable');
    let po = null;
    if (peek.purchase_order_id) po = await lockGroupedPo(client, peek.purchase_order_id, { requireDraft: false });

    const { rows: [line] } = await client.query(
      'SELECT id, purchase_order_id, cancelled_at FROM purchase_lines WHERE id = $1 FOR UPDATE',
      [lineId]
    );
    if (line.cancelled_at) throw fail(409, 'PURCHASE_LINE_ALREADY_CANCELLED', 'Ligne déjà annulée');
    if (String(line.purchase_order_id || '') !== String(peek.purchase_order_id || '')) {
      throw fail(409, 'PURCHASE_LINE_CONCURRENT_CHANGE', 'La ligne a changé pendant l\'opération, réessayez');
    }
    if (po && po.status !== 'draft') {
      throw fail(409, 'PURCHASE_LINE_NOT_CANCELLABLE', `PO au statut "${po.status}" : la ligne est engagée auprès du fournisseur`, {
        current_status: po.status,
      });
    }

    if (po) {
      await assertCommitmentNotAuthorized(client, po.id);
      await client.query('UPDATE purchase_lines SET purchase_order_id = NULL, updated_at = NOW() WHERE id = $1', [lineId]);
    }
    await client.query(
      'UPDATE purchase_lines SET cancelled_at = NOW(), cancel_reason = $2, updated_at = NOW() WHERE id = $1',
      [lineId, cleanReason]
    );
    return { line_id: lineId, cancelled: true, detached_from: po ? po.id : null };
  });
}

// Partagé avec purchasing-engagement-service (PR 5) : mêmes erreurs, même transaction, même ordre de verrouillage.
const shared = {
  fail, requireUuid, withTransaction, lockGroupedPo, assertCommitmentNotAuthorized, assertCommercialPurchaseItem, commercialRead,
  loadPurchaseOrderLines, summarizeMarkets, shapeLine, LINE_COLUMNS, LINE_JOINS,
};

module.exports = {
  shared,
  GROUPED_ROUTE_CODE,
  groupedRouteError,
  listOpenLines,
  getGroupedPurchaseOrder,
  preparePurchaseOrder,
  attachDraftLines,
  detachLines,
  discardPurchaseOrder,
  cancelLine,
};
