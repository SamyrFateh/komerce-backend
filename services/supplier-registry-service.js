/**
 * @komerce-arch
 * @role          supplier-registry-service
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        supplier_id, name, platform, contacts, lead_time_days, notes, actor
 * @outputs       supplier_registry_rows, supplier_record_with_offers, supplier_mutation_result
 * @depends       db.js, services/supplier-source-resolution.js, services/sourcing-qualified-continuity-worklist.js, utils/recipe-data.js
 * @used-by       routes/admin-sourcing-workspace.js, services/sourcing-workspace.js, services/sourcing-candidate-actions.js, services/market-supplier-service.js
 * @db-read       suppliers, supplier_market_scopes, supplier_local_offers, markets, product_suppliers, products, product_skus, sourcing_candidates, sourcing_candidate_events
 * @db-write      suppliers, supplier_market_scopes, supplier_local_offers, product_suppliers
 * @db-txn        deactivation_guard_and_update_in_one_transaction
 * @doctrine      single_supplier_registry, purchasing_truth_is_suppliers, partners_never_a_product_supplier
 * @impact-areas  sourcing, purchasing, admin-dashboard
 * @version       2026-12
 */
'use strict';

// Décision propriétaire (27/12/2026) : `suppliers`, le registre lu par les achats, est le seul registre
// des fournisseurs de produits. Le poste Sourcing n'écrit plus dans `partners`.
const db = require('../db');
const { assertSourceRemovable } = require('./supplier-source-resolution');
const continuityWorklist = require('./sourcing-qualified-continuity-worklist');
const { isRecipeSupplierName } = require('../utils/recipe-data');
const log = require('../utils/logger').child({ module: 'supplier-registry' });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANUAL = ['local', 'whatsapp'];
const OFFER_LIMIT = 100;
// Refus levés par une simple approbation ; les autres demandent d'abord une nouvelle confirmation de l'offre.
const APPROVABLE = /^(?:MANUAL_OFFER_APPROVAL_[A-Z_]+|POLICY_MISSING_OR_INVALID|PRICE_REVIEW_REQUIRED)$/;
const TEXT_LIMITS = Object.freeze({ name: 160, contact_name: 160, contact_phone: 60, contact_email: 200, notes: 2000 });

const fail = (status, message, code, details) => Object.assign(new Error(message), { status, code, ...(details ? { details } : {}) });
const squash = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function project(row) {
  return {
    supplier_id: row.id,
    name: row.name,
    platform: row.platform,
    acquisition: MANUAL.includes(row.platform) ? 'MANUAL' : 'API',
    contact_name: row.contact_name || null,
    contact_phone: row.contact_phone || null,
    contact_email: row.contact_email || null,
    lead_time_days: row.lead_time_days == null ? null : Number(row.lead_time_days),
    notes: row.notes || null,
    is_active: row.is_active === true,
    hub_scoped: row.owner_scope === 'hub',
    managed_by_market: row.market_code || (row.owner_scope === 'market' ? 'MARKET' : null),
    local_markets: row.local_markets || [],
    system: row.system_key || null,
    recipe: isRecipeSupplierName(row.name),
    ...(row.products_count === undefined ? {} : { products_count: Number(row.products_count) }),
  };
}

async function listSuppliers(q = db, { marketId = null } = {}) {
  const { rows } = await q.query(
    `SELECT s.id, s.name, s.platform, s.contact_name, s.contact_phone, s.contact_email, s.lead_time_days, s.notes,
            s.is_active, s.owner_scope, s.system_key, s.owner_market_id, m.code AS market_code,
            ARRAY(SELECT mk.code FROM supplier_market_scopes sm JOIN markets mk ON mk.id = sm.market_id WHERE sm.supplier_id = s.id ORDER BY mk.code) AS local_markets,
            COUNT(DISTINCT ps.product_id)::int AS products_count
       FROM suppliers s
       LEFT JOIN markets m ON m.id = s.owner_market_id
       LEFT JOIN product_suppliers ps ON ps.supplier_id = s.id AND ps.is_active = TRUE AND ps.deleted_at IS NULL
      WHERE s.deleted_at IS NULL${marketId ? ' AND (s.owner_market_id = $1 OR EXISTS (SELECT 1 FROM supplier_market_scopes x WHERE x.supplier_id = s.id AND x.market_id = $1))' : ''}
      GROUP BY s.id, m.code
      ORDER BY CASE WHEN s.system_key = 'central_hub' THEN 0 ELSE 1 END, lower(s.name), s.id`, marketId ? [marketId] : []);
  return rows.map(project);
}

async function requireSupplier(supplierId, q = db, { lock = false } = {}) {
  const id = String(supplierId || '').trim().toLowerCase();
  if (!UUID.test(id)) throw fail(400, 'Identifiant fournisseur invalide', 'supplier_id_invalid');
  const { rows: [row] } = await q.query(
    `SELECT id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key, owner_market_id
       FROM suppliers WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!row) throw fail(404, 'Fournisseur introuvable', 'supplier_not_found');
  return row;
}

/** Une fiche se modifie par son seul gestionnaire : le centre, ou le responsable du marché propriétaire. */
function assertEditable(row, marketId = null) {
  if (row.system_key) throw fail(409, 'Cette fiche système ne se modifie pas', 'supplier_system_immutable');
  if (marketId ? row.owner_market_id !== marketId : row.owner_scope === 'market') {
    throw fail(403, marketId ? 'Cette fiche est gérée par la Direction' : 'Cette fiche est gérée par le responsable de son marché', 'supplier_not_managed_here');
  }
}

function optionLabel(combo) {
  if (!combo || typeof combo !== 'object' || Array.isArray(combo)) return null;
  return Object.values(combo).map(String).join(', ') || null;
}

/** Une ligne par variante vendue par ce fournisseur, avec l'état décidé par le moteur de continuité existant. */
async function readOffers(client, supplier) {
  const { rows } = await client.query(
    `SELECT p.product_ref, p.name AS product_name, k.sku, k.variant_combo,
            COALESCE(k.supplier_sku, ps.supplier_sku) AS supplier_sku,
            ps.supplier_price_aed::float8 AS mapping_price_aed,
            (k.supplier_order_identity->'payload'->>'supplier_id' = $1::text
              AND k.supplier_order_identity->>'provider' IN ('local','whatsapp')) AS confirmed,
            proof.changes AS proof, proof.created_at AS confirmed_at
       FROM product_suppliers ps
       JOIN products p ON p.id = ps.product_id
       LEFT JOIN product_skus k ON k.product_id = p.id AND k.is_active = TRUE
       LEFT JOIN LATERAL (
         SELECT e.changes, e.created_at FROM sourcing_candidate_events e
           JOIN sourcing_candidates c ON c.id = e.candidate_id
          WHERE c.product_id = p.id AND e.changes->>'action' = 'HUMAN_SUPPLIER_QUALIFIED'
            AND e.changes->>'supplier_id' = $1::text AND e.changes->>'sku' = k.sku
          ORDER BY e.created_at DESC LIMIT 1) proof ON TRUE
      WHERE ps.supplier_id = $1::uuid AND ps.is_active = TRUE AND ps.deleted_at IS NULL
      ORDER BY p.name, p.product_ref, k.sku LIMIT ${OFFER_LIMIT + 1}`, [supplier.id]);
  const manual = MANUAL.includes(supplier.platform);
  const offers = [];
  for (const row of rows.slice(0, OFFER_LIMIT)) {
    const offer = {
      product_ref: row.product_ref, product_name: row.product_name, sku: row.sku || null, option_label: optionLabel(row.variant_combo),
      supplier_sku: row.supplier_sku || null, price: row.mapping_price_aed, currency: row.mapping_price_aed == null ? null : 'AED',
      stock_available: null, observed_at: null, proof_url: null, state: 'API_MANAGED', reason: null,
    };
    if (!row.sku) offer.state = 'SKU_REQUIRED';
    else if (manual && row.confirmed !== true) offer.state = 'TO_CONFIRM';
    else if (manual) {
      const proof = row.proof || {};
      Object.assign(offer, {
        price: proof.supplier_price == null ? offer.price : Number(proof.supplier_price), currency: proof.currency || offer.currency,
        stock_available: proof.stock_available == null ? null : Number(proof.stock_available),
        observed_at: row.confirmed_at || null, proof_url: /^https:\/\//.test(proof.proof_url || '') ? proof.proof_url : null,
      });
      try {
        // eslint-disable-next-line no-await-in-loop
        const verdict = await continuityWorklist.inspect(client, { product_ref: row.product_ref, sku: row.sku }, new Date().toISOString());
        offer.state = verdict.sellable ? (verdict.alert ? 'TO_RENEW' : 'ORDERABLE')
          : APPROVABLE.test(verdict.reason || '') ? 'TO_APPROVE' : verdict.reason === 'OBSERVATION_EXPIRED' ? 'EXPIRED' : 'TO_CONFIRM';
        offer.reason = verdict.sellable ? null : verdict.reason || null;
      } catch (error) {
        // Seuls les refus métier explicites deviennent un état ; une erreur SQL reste une erreur.
        if (![400, 404, 409].includes(error?.status) || !/^CONTINUITY_[A-Z_]+$/.test(error?.code || '')) throw error;
        offer.state = 'TO_CONFIRM';
        offer.reason = error.code;
      }
    }
    offers.push(offer);
  }
  return { offers, truncated: rows.length > OFFER_LIMIT };
}

async function readLocalOffers(q, { supplierId, marketId = null }) {
  const { rows } = await q.query(
    `SELECT o.id AS local_offer_id, m.code AS market, p.product_ref, p.name AS product_name, k.sku, k.variant_combo, o.supplier_sku,
            o.unit_price::float8 AS price, o.currency, o.quantity_available AS stock_available, o.proof_ref, o.status, o.confirmed_at,
            o.product_id, o.sku_id, p.is_active AS product_active
       FROM supplier_local_offers o
       JOIN markets m ON m.id = o.market_id JOIN products p ON p.id = o.product_id JOIN product_skus k ON k.id = o.sku_id
      WHERE o.supplier_id = $1 AND k.is_active=TRUE AND ($2::uuid IS NULL OR o.market_id = $2) ORDER BY m.code, p.name, k.sku LIMIT ${OFFER_LIMIT}`, [supplierId, marketId]);
  const states = { TO_CONFIRM: 'TO_CONFIRM', CONFIRMED: 'TO_APPROVE', APPROVED: 'ORDERABLE' };
  return rows.map(({ variant_combo: combo, status, confirmed_at: observedAt, ...row }) => ({
    ...row, circuit: 'LOCAL', option_label: optionLabel(combo), observed_at: observedAt, proof_url: null, state: states[status], reason: null,
  }));
}

/** Produits rattachables : fiches existantes seulement, une ligne par variante. */
async function searchProducts(search, q = db, { marketId = null } = {}) {
  const term = squash(search);
  if (term.length < 2 || term.length > 80) throw fail(400, 'Saisissez entre 2 et 80 caractères', 'supplier_product_search_invalid');
  const { rows } = await q.query(
    `SELECT p.product_ref, p.name AS product_name, k.id AS sku_id, k.sku, k.variant_combo
       FROM products p JOIN product_skus k ON k.product_id = p.id AND k.is_active = TRUE
      WHERE p.product_ref IS NOT NULL AND p.lifecycle_status IS DISTINCT FROM 'archived'
        AND (p.name ILIKE $1 OR p.product_ref ILIKE $1 OR k.sku ILIKE $1)
        ${marketId ? `AND p.is_active AND NOT ${require('./catalog-market-exposure-service').localSourceSql('p','$2::uuid')}` : ''}
      ORDER BY p.name, p.product_ref, k.sku LIMIT 40`, [`%${term.replace(/[\\%_]/g, '\\$&')}%`, ...(marketId ? [marketId] : [])]);
  return rows.map(({ variant_combo: combo, ...row }) => ({ ...row, option_label: optionLabel(combo) }));
}

async function getSupplier(supplierId) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const row = await requireSupplier(supplierId, client);
    const { offers, truncated } = await readOffers(client, row);
    const local = await readLocalOffers(client, { supplierId: row.id });
    const { rows: [scope] } = await client.query(
      `SELECT (SELECT code FROM markets WHERE id = $2) AS market_code,
              ARRAY(SELECT mk.code FROM supplier_market_scopes sm JOIN markets mk ON mk.id = sm.market_id WHERE sm.supplier_id = $1 ORDER BY mk.code) AS local_markets,
              ARRAY(SELECT code FROM markets WHERE lifecycle_status = 'ACTIVE' ORDER BY code) AS available_markets`, [row.id, row.owner_market_id || null]);
    await client.query('COMMIT');
    return { scope: 'supplier_registry', supplier: project({ ...row, ...scope }), available_markets: scope.available_markets,
      offers: [...offers.map(offer => ({ ...offer, circuit: 'HUB' })), ...local], offers_truncated: truncated };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

function readFields(body = {}, { partial }) {
  const out = {};
  for (const [field, limit] of Object.entries(TEXT_LIMITS)) {
    if (body[field] === undefined) continue;
    const value = field === 'notes' ? String(body[field] ?? '').trim() : squash(body[field]);
    if (value.length > limit) throw fail(400, `Champ trop long : ${field}`, 'supplier_field_too_long');
    out[field] = value || null;
  }
  if (out.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.contact_email)) throw fail(400, 'Adresse e-mail invalide', 'supplier_email_invalid');
  if (body.lead_time_days !== undefined && body.lead_time_days !== null && body.lead_time_days !== '') {
    const days = Number(body.lead_time_days);
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw fail(400, 'Délai : nombre entier de 0 à 3650 jours', 'supplier_lead_time_invalid');
    out.lead_time_days = days;
  }
  if ((!partial || 'name' in out) && !out.name) throw fail(400, 'Le nom du fournisseur est obligatoire', 'supplier_name_required');
  return out;
}

// Le nom sert de clé aux imports et candidats : deux fiches homonymes seraient indiscernables.
async function assertNameFree(client, name, exceptId = null) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('supplier_registry_name'), hashtext(lower($1)))", [name]);
  const { rows } = await client.query(
    'SELECT 1 FROM suppliers WHERE deleted_at IS NULL AND lower(btrim(name)) = lower($1) AND id IS DISTINCT FROM $2::uuid LIMIT 1', [name, exceptId]);
  if (rows.length) throw fail(409, 'Un fournisseur porte déjà ce nom', 'supplier_name_exists');
}

async function createSupplier(body, actor, { marketId = null, q = db } = {}) {
  const fields = readFields(body, { partial: false });
  const platform = squash(body?.platform).toLowerCase();
  if (!MANUAL.includes(platform)) throw fail(400, 'Choisissez Local ou WhatsApp. Un fournisseur API s’ajoute depuis Sources', 'supplier_platform_manual_only');
  return q.withTransaction(async client => {
    await assertNameFree(client, fields.name);
    const { rows: [row] } = await client.query(
      `INSERT INTO suppliers (name, platform, contact_name, contact_phone, contact_email, notes, lead_time_days, auto_order, created_by, owner_scope, owner_market_id)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::int, 2),FALSE,$8,CASE WHEN $9::uuid IS NULL THEN NULL ELSE 'market' END,$9::uuid)
       RETURNING id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key, owner_market_id`,
      [fields.name, platform, fields.contact_name ?? null, fields.contact_phone ?? null, fields.contact_email ?? null,
        fields.notes ?? null, fields.lead_time_days ?? null, actor?.id || null, marketId]);
    log.info({ supplierId: row.id, actorId: actor?.id || null }, '[supplier-registry] fournisseur créé');
    return project(row);
  });
}

async function updateSupplier(supplierId, body, actor, { marketId = null, q = db } = {}) {
  const fields = readFields(body, { partial: true });
  if (!Object.keys(fields).length) throw fail(400, 'Aucun champ à modifier', 'supplier_update_empty');
  return q.withTransaction(async client => {
    const row = await requireSupplier(supplierId, client, { lock: true });
    assertEditable(row, marketId);
    if (fields.name && fields.name !== row.name) {
      const { rows } = await client.query('SELECT 1 FROM sourcing_candidates WHERE supplier_name = $1 LIMIT 1', [row.name]);
      if (rows.length) throw fail(409, 'Ce fournisseur a déjà des produits importés : son nom ne peut plus changer', 'supplier_name_locked');
      await assertNameFree(client, fields.name, row.id);
    }
    const names = Object.keys(fields);
    const { rows: [after] } = await client.query(
      `UPDATE suppliers SET ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1
       RETURNING id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key, owner_market_id`,
      [row.id, ...names.map(name => fields[name])]);
    log.info({ supplierId: row.id, actorId: actor?.id || null, fields: names }, '[supplier-registry] fiche modifiée');
    return project(after);
  });
}

async function setSupplierActive(supplierId, active, actor, { marketId = null, q = db } = {}) {
  return q.withTransaction(async client => {
    const row = await requireSupplier(supplierId, client, { lock: true });
    assertEditable(row, marketId);
    // Même garde que les Achats : ni engagement ouvert, ni produit vendable laissé sans fournisseur.
    if (!active && row.is_active) await assertSourceRemovable(client, { supplierId: row.id });
    const { rows: [after] } = await client.query(
      `UPDATE suppliers SET is_active = $2, updated_at = NOW() WHERE id = $1
       RETURNING id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key, owner_market_id`,
      [row.id, Boolean(active)]);
    log.info({ supplierId: row.id, actorId: actor?.id || null, active: Boolean(active) }, '[supplier-registry] activité modifiée');
    return project(after);
  });
}

/** Marchés où un fournisseur central manuel peut aussi vendre en circuit local. */
async function setLocalMarkets(supplierId, codes, actor) {
  if (!Array.isArray(codes) || codes.some(code => !/^[A-Z]{2}$/.test(String(code)))) throw fail(400, 'Marchés invalides', 'supplier_markets_invalid');
  return db.withTransaction(async client => {
    const row = await requireSupplier(supplierId, client, { lock: true });
    assertEditable(row);
    if (!MANUAL.includes(row.platform)) throw fail(409, 'Un fournisseur API passe toujours par le Hub', 'supplier_local_manual_only');
    const wanted = [...new Set(codes)];
    const { rows: markets } = await client.query('SELECT id, code FROM markets WHERE code = ANY($1::text[])', [wanted]);
    if (markets.length !== wanted.length) throw fail(400, 'Marché inconnu', 'supplier_markets_invalid');
    await client.query('DELETE FROM supplier_market_scopes WHERE supplier_id = $1 AND market_id <> ALL($2::uuid[])', [row.id, markets.map(m => m.id)]);
    for (const market of markets) {
      await client.query('INSERT INTO supplier_market_scopes (supplier_id, market_id, granted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [row.id, market.id, actor?.id || null]);
    }
    log.info({ supplierId: row.id, actorId: actor?.id || null, markets: wanted }, '[supplier-registry] marchés locaux modifiés');
    return { supplier_id: row.id, local_markets: wanted.sort() };
  });
}

/** Rattache un produit au circuit Hub. Le prix se saisit une seule fois, dans sa devise, à la confirmation de l'offre. */
async function linkProduct(client, { supplierId, productId, supplierSku, priceAed = null }) {
  await client.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [productId]);
  const { rows } = await client.query(
    `INSERT INTO product_suppliers (product_id, supplier_id, supplier_sku, supplier_price_aed, priority)
     SELECT $1, $2, $3, $4, COALESCE(MAX(priority), 0) + 1 FROM product_suppliers WHERE product_id = $1 AND is_active = TRUE AND deleted_at IS NULL
     ON CONFLICT (product_id, supplier_id) DO NOTHING RETURNING id`, [productId, supplierId, supplierSku, priceAed]);
  return rows.length === 1;
}

async function attachProduct(supplierId, body, actor) {
  const ref = squash(body?.product_ref); const supplierSku = squash(body?.supplier_sku);
  if (!ref || !supplierSku || supplierSku.length > 160) throw fail(400, 'Produit et référence fournisseur obligatoires', 'supplier_product_required');
  return db.withTransaction(async client => {
    const row = await requireSupplier(supplierId, client, { lock: true });
    assertEditable(row);
    if (!row.is_active) throw fail(409, 'Ce fournisseur est inactif', 'supplier_inactive');
    const { rows: [product] } = await client.query('SELECT id FROM products WHERE product_ref = $1', [ref]);
    if (!product) throw fail(404, 'Produit introuvable', 'supplier_product_not_found');
    if (!await linkProduct(client, { supplierId: row.id, productId: product.id, supplierSku })) throw fail(409, 'Ce produit est déjà rattaché à ce fournisseur', 'supplier_product_linked');
    log.info({ supplierId: row.id, productRef: ref, actorId: actor?.id || null }, '[supplier-registry] produit rattaché');
    return { supplier_id: row.id, product_ref: ref };
  });
}

/** Appelée par la promotion d'un candidat, dans sa transaction : le fournisseur suit le produit jusqu'au Catalogue. */
async function keepSupplierOnPromotion(client, { candidate, productId, actorId = null }) {
  if (!candidate?.supplier_id) return null;
  const { rows: [supplier] } = await client.query(
    'SELECT id, owner_scope, owner_market_id, system_key FROM suppliers WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL', [candidate.supplier_id]);
  if (!supplier || supplier.system_key) return null;
  const supplierSku = String(candidate.supplier_product_id || '').trim();
  if (!supplierSku) return null;
  if (supplier.owner_scope !== 'market') {
    const priceAed = candidate.currency === 'AED' && Number(candidate.purchase_price) > 0 ? Number(candidate.purchase_price) : null;
    return { circuit: 'HUB', linked: await linkProduct(client, { supplierId: supplier.id, productId, supplierSku, priceAed }) };
  }
  const author = actorId || null;
  if (!author) return null;
  await client.query(
    `INSERT INTO supplier_local_offers (supplier_id, market_id, product_id, sku_id, supplier_sku, created_by)
     SELECT $1, $2, $3, k.id, COALESCE(k.supplier_sku, $4), $5 FROM product_skus k WHERE k.product_id = $3 AND k.is_active = TRUE
     ON CONFLICT (supplier_id, market_id, sku_id) DO NOTHING`, [supplier.id, supplier.owner_market_id, productId, supplierSku, author]);
  return { circuit: 'LOCAL', linked: true };
}

/** Complete the initial central supplier mapping without replacing its identity or claiming continuity. */
async function completeHubDraftMapping(client,{productId,supplierId,supplierSku,price,currency}) {
  const {rows}=await client.query(`SELECT ps.id,ps.supplier_sku,ps.supplier_price_aed FROM product_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id
    WHERE ps.product_id=$1 AND ps.supplier_id=$2 AND ps.is_active=TRUE AND ps.deleted_at IS NULL AND s.is_active=TRUE AND s.deleted_at IS NULL AND s.owner_scope IS DISTINCT FROM 'market' FOR UPDATE OF ps,s`,[productId,supplierId]);
  if(rows.length!==1||rows[0].supplier_sku!==supplierSku||rows[0].supplier_price_aed!=null)throw fail(409,'Rattachement fournisseur déjà modifié.','hub_draft_mapping_drift');
  // Same convention as linkProduct: only actual AED amounts populate the AED field.
  if(currency==='AED'){const {rowCount}=await client.query('UPDATE product_suppliers SET supplier_price_aed=$2 WHERE id=$1 AND supplier_price_aed IS NULL',[rows[0].id,price]);if(rowCount!==1)throw fail(409,'Rattachement fournisseur modifié.','hub_draft_mapping_drift');}
  return {supplier_id:supplierId};
}

module.exports = { completeHubDraftMapping, linkProduct, setLocalMarkets, attachProduct, keepSupplierOnPromotion, searchProducts, readLocalOffers, requireSupplier, fail,
  listSuppliers, getSupplier, createSupplier, updateSupplier, setSupplierActive, project };
