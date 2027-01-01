/**
 * @komerce-arch
 * @role          market-supplier-service
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        actor user, market code, supplier_id, product and offer facts
 * @outputs       market_supplier_rows, local_supply_offer, audit
 * @depends       services/market-central-authority.js, services/market-delegation-team-service.js, services/market-delegation-service.js, services/supplier-registry-service.js
 * @used-by       routes/market-delegation-supplier.js, services/product-sheet-service.js, routes/admin/system.js
 * @db-read       supplier_local_offers, suppliers, supplier_market_scopes, products, product_skus, markets, relais
 * @db-write      supplier_local_offers
 * @db-write-via:supplier-registry-service suppliers
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      single_supplier_registry, local_circuit_never_creates_a_purchase_order, client_market_id_never_authority
 * @impact-areas  market-delegation, sourcing, local-stock
 * @version       2026-12
 */
'use strict';

// Décisions propriétaire (27/12/2026) : le responsable gère ses fournisseurs locaux et approuve seul ses offres
// d'achat ; la Direction garde le paiement et l'approbation des fiches produit. Aucune PO, aucun passage Hub.
const { audit } = require('./market-delegation-service');
const { resolveAuthorization } = require('./market-delegation-team-service');
const { resolveCentralAuthorization } = require('./market-central-authority');
const registry = require('./supplier-registry-service');

const CAPABILITY = 'local_offer.manage';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const { fail } = registry;

async function authorize(client, { actorUserId, actorRole, marketCode }) {
  if (actorRole === 'admin') return resolveCentralAuthorization(client, { userId: actorUserId, marketCode, requiredCapability: CAPABILITY });
  return resolveAuthorization(client, { userId: actorUserId, marketCode, requiredCapability: CAPABILITY });
}

const trace = (client, authz, actor, action, before, after) => audit(client, {
  actorUserId: actor.actorUserId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
  capability: CAPABILITY, action, before, after, correlationId: actor.correlationId || null,
});

// Un fournisseur est visible s'il appartient au marché ou si la Direction l'y autorise. Sinon : introuvable, sans détail.
async function requireVisible(client, authz, supplierId) {
  const supplier = await registry.requireSupplier(supplierId, client);
  if (supplier.owner_market_id === authz.market_id) return supplier;
  const { rows } = await client.query('SELECT 1 FROM supplier_market_scopes WHERE supplier_id = $1 AND market_id = $2', [supplier.id, authz.market_id]);
  if (!rows.length) throw fail(404, 'Fournisseur introuvable', 'supplier_not_found');
  return supplier;
}

async function list(client, actor) {
  const authz = await authorize(client, actor);
  const { rows } = await client.query(
    'SELECT supplier_id, COUNT(DISTINCT product_id)::int AS n FROM supplier_local_offers WHERE market_id = $1 GROUP BY supplier_id', [authz.market_id]);
  const counts = new Map(rows.map(row => [row.supplier_id, row.n]));
  return (await registry.listSuppliers(client, { marketId: authz.market_id }))
    .map(row => ({ ...row, products_count: counts.get(row.supplier_id) || 0, editable: row.managed_by_market === authz.market_code }));
}

async function read(client, actor, supplierId) {
  const authz = await authorize(client, actor);
  const supplier = await requireVisible(client, authz, supplierId);
  const { rows: [money] } = await client.query('SELECT currency FROM markets WHERE id = $1', [authz.market_id]);
  const { rows: relais } = await client.query('SELECT id, name FROM relais WHERE market_id = $1 AND is_active = TRUE ORDER BY name', [authz.market_id]);
  const own = supplier.owner_market_id === authz.market_id;
  return {
    supplier: { ...registry.project({ ...supplier, market_code: own ? authz.market_code : null }), editable: own },
    offers: await registry.readLocalOffers(client, { supplierId: supplier.id, marketId: authz.market_id }), offers_truncated: false, relais, currency: money?.currency || null,
  };
}

async function create(client, actor, body) {
  const authz = await authorize(client, actor);
  // withTransaction du registre rejoué sur la transaction de la route : fiche et audit réussissent ou échouent ensemble.
  const supplier = await registry.createSupplier(body, { id: actor.actorUserId }, { marketId: authz.market_id, q: { withTransaction: work => work(client) } });
  await trace(client, authz, actor, 'LOCAL_SUPPLIER_CREATED', null, { supplier_id: supplier.supplier_id, name: supplier.name });
  return supplier;
}

async function change(client, actor, supplierId, action, body) {
  const authz = await authorize(client, actor);
  await requireVisible(client, authz, supplierId);
  const options = { marketId: authz.market_id, q: { withTransaction: work => work(client) } };
  const user = { id: actor.actorUserId };
  const supplier = action === 'update' ? await registry.updateSupplier(supplierId, body, user, options)
    : await registry.setSupplierActive(supplierId, action === 'activate', user, options);
  await trace(client, authz, actor, `LOCAL_SUPPLIER_${action.toUpperCase()}D`, null, { supplier_id: supplier.supplier_id, fields: Object.keys(body || {}) });
  return supplier;
}

async function attach(client, actor, supplierId, body) {
  const authz = await authorize(client, actor);
  const supplier = await requireVisible(client, authz, supplierId);
  if (!supplier.is_active) throw fail(409, 'Ce fournisseur est inactif', 'supplier_inactive');
  if (!['local', 'whatsapp'].includes(supplier.platform)) throw fail(409, 'Un fournisseur API passe toujours par le Hub', 'supplier_local_manual_only');
  const supplierSku = String(body?.supplier_sku || '').trim();
  if (!UUID.test(String(body?.sku_id || '')) || !supplierSku || supplierSku.length > 160) throw fail(400, 'Produit et référence fournisseur obligatoires', 'supplier_product_required');
  const { rows: [sku] } = await client.query('SELECT k.id, k.product_id FROM product_skus k JOIN products p ON p.id=k.product_id WHERE k.id = $1 AND k.is_active = TRUE AND p.is_active = TRUE FOR KEY SHARE OF k', [body.sku_id]);
  if (!sku) throw fail(404, 'Produit introuvable', 'supplier_product_not_found');
  await require('./catalog-market-exposure-service').assertMarketProduct(client, sku.product_id, authz.market_id);
  const { rows: [offer] } = await client.query(
    `INSERT INTO supplier_local_offers (supplier_id, market_id, product_id, sku_id, supplier_sku, created_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (supplier_id, market_id, sku_id) DO NOTHING RETURNING id`, [supplier.id, authz.market_id, sku.product_id, sku.id, supplierSku, actor.actorUserId]);
  if (!offer) throw fail(409, 'Cette variante est déjà rattachée à ce fournisseur', 'supplier_product_linked');
  await trace(client, authz, actor, 'LOCAL_SUPPLY_OFFER_CREATED', null, { local_offer_id: offer.id, supplier_id: supplier.id, sku_id: sku.id });
  return { local_offer_id: offer.id };
}

async function lockOffer(client, authz, offerId) {
  if (!UUID.test(String(offerId || ''))) throw fail(400, 'Offre invalide', 'local_offer_invalid');
  const { rows: [offer] } = await client.query(
    `SELECT o.*, s.is_active AS supplier_active, k.is_active AS sku_active FROM supplier_local_offers o JOIN suppliers s ON s.id = o.supplier_id AND s.deleted_at IS NULL
      JOIN product_skus k ON k.id=o.sku_id AND k.product_id=o.product_id
      WHERE o.id = $1 AND o.market_id = $2 FOR UPDATE OF o FOR KEY SHARE OF k`, [offerId, authz.market_id]);
  if (!offer) throw fail(404, 'Offre introuvable', 'local_offer_not_found');
  await require('./catalog-market-exposure-service').assertMarketProduct(client, offer.product_id, authz.market_id);
  if (offer.sku_active !== true) throw fail(409, 'Cette variante est retirée', 'local_offer_sku_inactive');
  if (!offer.supplier_active) throw fail(409, 'Ce fournisseur est inactif', 'supplier_inactive');
  return offer;
}

const facts = row => ({ local_offer_id: row.id, unit_price: row.unit_price == null ? null : Number(row.unit_price), currency: row.currency, quantity_available: row.quantity_available, proof_ref: row.proof_ref, status: row.status });

async function confirm(client, actor, offerId, body) {
  const authz = await authorize(client, actor);
  const before = await lockOffer(client, authz, offerId);
  const price = Number(body?.unit_price); const quantity = Number(body?.quantity_available); const proof = String(body?.proof_ref || '').trim();
  const currency = String(body?.currency || '').trim().toUpperCase();
  if (!Number.isFinite(price) || price <= 0 || price > 1e10) throw fail(400, 'Prix d’achat invalide', 'local_offer_price_invalid');
  if (!/^[A-Z]{3}$/.test(currency)) throw fail(400, 'Devise invalide', 'local_offer_currency_invalid');
  if (body?.quantity_available === '' || body?.quantity_available == null || !Number.isInteger(quantity) || quantity < 0) throw fail(400, 'Quantité disponible invalide', 'local_offer_quantity_invalid');
  if (!proof || proof.length > 200) throw fail(400, 'La facture, le bon ou le devis est obligatoire', 'local_offer_proof_required');
  // Toute nouvelle condition redemande une approbation.
  const { rows: [after] } = await client.query(
    `UPDATE supplier_local_offers SET unit_price = $2, currency = $3, quantity_available = $4, proof_ref = $5, status = 'CONFIRMED',
            confirmed_by = $6, confirmed_at = NOW(), approved_by = NULL, approved_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [before.id, price, currency, quantity, proof, actor.actorUserId]);
  await trace(client, authz, actor, 'LOCAL_SUPPLY_OFFER_CONFIRMED', facts(before), facts(after));
  return facts(after);
}

async function approve(client, actor, offerId) {
  const authz = await authorize(client, actor);
  const before = await lockOffer(client, authz, offerId);
  if (before.status === 'TO_CONFIRM') throw fail(409, 'Confirmez d’abord le prix, la quantité et la preuve', 'local_offer_not_confirmed');
  if (before.status === 'APPROVED') return facts(before);
  const { rows: [after] } = await client.query(
    "UPDATE supplier_local_offers SET status = 'APPROVED', approved_by = $2, approved_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *", [before.id, actor.actorUserId]);
  await trace(client, authz, actor, 'LOCAL_SUPPLY_OFFER_APPROVED', facts(before), facts(after));
  return facts(after);
}

async function searchProducts(client, actor, search) {
  const authz = await authorize(client, actor);
  return registry.searchProducts(search, client, { marketId: authz.market_id });
}

/** Proposer des produits : réservé au fournisseur que le responsable gère lui-même. */
async function requireProposer(client, actor, supplierId) {
  const authz = await authorize(client, actor);
  const supplier = await requireVisible(client, authz, supplierId);
  if (supplier.owner_market_id !== authz.market_id) throw fail(403, 'Cette fiche est gérée par la Direction', 'supplier_not_managed_here');
  return authz.market_id;
}

/** Remise à zéro d'usine, poste local ou test seulement : les offres locales tiennent aux produits qui vont disparaître. */
async function purgeLocalFactoryOffers(client, { mode, actor } = {}) {
  const { env } = require('../middleware/require-non-production').resolveRuntimeEnvironment();
  if (mode !== 'factory' || actor?.role !== 'admin' || !['development', 'test'].includes(env)
    || process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_ENVIRONMENT_NAME) throw fail(403, 'Remise à zéro locale uniquement', 'LOCAL_FACTORY_RESET_REQUIRED');
  return (await client.query('DELETE FROM supplier_local_offers')).rowCount;
}

module.exports = { purgeLocalFactoryOffers, authorize, requireProposer, list, read, create, change, attach, confirm, approve, searchProducts };
