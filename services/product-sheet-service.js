/**
 * @komerce-arch
 * @role          product-sheet-service
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        acteur (Direction ou responsable de marché), informations que seul l'humain connaît, photos, justificatifs
 * @outputs       brouillon Catalogue unique, fournisseur du registre, offre locale confirmée, pièces reçues et tracées
 * @depends       db.js, services/market-supplier-service.js, services/supplier-registry-service.js, services/market-delegation-local-stock-service.js, services/sourcing-workspace.js, services/sourcing-candidate-actions.js, services/catalog-simple-sheet.js, config/catalog-fact-icons.js
 * @used-by       routes/market-delegation-supplier.js, routes/admin-catalog-workspace.js
 * @db-read       boutique_categories, boutique_subcategories, local_stock, markets, product_skus, products, relais, supplier_local_offers, suppliers
 * @db-write      none
 * @db-write-via  services/sourcing-workspace.js, services/market-supplier-service.js, services/supplier-registry-service.js, services/market-delegation-local-stock-service.js, services/sourcing-candidate-actions.js
 * @db-txn        delegated
 * @doctrine      one_product_one_sheet, technical_fields_are_prefilled, single_supplier_registry, central_approves_sheet, supplier_quantity_is_not_stock
 * @impact-areas  market-delegation, catalog, local-stock, sourcing
 * @version       2026-12-v2
 */
'use strict';

const { randomBytes } = require('crypto');
const db = require('../db');
const registry = require('./supplier-registry-service');
const suppliers = require('./market-supplier-service');
const localStock = require('./market-delegation-local-stock-service');
const candidateActions = require('./sourcing-candidate-actions');
const sheet = require('./catalog-simple-sheet');
const ICONS = require('../config/catalog-fact-icons');

const CENTRAL_CURRENCIES = ['AED', 'EUR', 'USD', 'KMF', 'PLN'];
const VARIANTS_MAX = 20;
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const text = value => String(value || '').replace(/\s+/g, ' ').trim();
const inClient = async work => { const client = await db.getClient(); try { return await work(client); } finally { client.release(); } };
// La Direction achète pour tous les pays via le Hub ; un responsable achète pour le sien.
const isLocal = actor => Boolean(actor.marketCode);

/** Ce qu'il faut pour ouvrir la fiche : tout ce que Komerce sait déjà est proposé. */
async function readForm(actor) {
  return db.withTransaction(async client => {
    const owned = isLocal(actor) ? (await suppliers.list(client, actor)).filter(s => s.editable && s.is_active)
      : (await registry.listSuppliers(client)).filter(s => s.is_active && ['local', 'whatsapp'].includes(s.platform) && !s.managed_by_market && !s.hub_scoped && s.recipe !== true);
    const { rows: [market] } = isLocal(actor) ? await client.query('SELECT currency FROM markets WHERE code = $1', [String(actor.marketCode).toUpperCase()]) : { rows: [null] };
    const { rows: shelves } = await client.query(
      `SELECT c.key AS category, c.label AS category_label, s.key AS subcategory, s.label AS label FROM boutique_subcategories s JOIN boutique_categories c ON c.key = s.category_key
        WHERE s.is_active = TRUE AND c.is_active = TRUE AND c.filter_type IS NULL ORDER BY c.display_order, c.label, s.display_order, s.label`);
    return { currencies: market ? [market.currency] : CENTRAL_CURRENCIES, suppliers: owned.map(s => ({ id: s.supplier_id, name: s.name })), shelves };
  });
}

/** Proposé pendant la saisie : rayon et dessins, jamais appliqués sans la personne. */
async function suggest(name) {
  const rules = await sheet.loadRules(db);
  return { shelf: await sheet.suggestShelf(db, { name: text(name) }), facts: sheet.factsFrom(name, rules).map(f => ({ ...f, icon: ICONS[f.key] || null })) };
}

const SIZE = /^(?:xxs|xs|s|m|l|xl|xxl|xxxl|\d+(?:[.,]\d+)?(?: ?(?:cm|mm|m|l|ml|kg|g|ans|mois))?|petite?|moyen(?:ne)?|grande?)$/i;
const COLOUR = /^(?:blanc|blanche|noir|noire|rouge|bleu|bleue|vert|verte|jaune|orange|rose|violet|violette|marron|gris|grise|beige|doré|dorée|argenté|argentée|turquoise|bordeaux|kaki|multicolore)(?: (?:clair|claire|foncé|foncée))?$/i;
/** Ce que le client choisit : une taille, une couleur, sinon un modèle. */
const axisOf = labels => (labels.every(l => SIZE.test(l)) ? 'Taille' : labels.every(l => COLOUR.test(l)) ? 'Couleur' : 'Modèle');

function readVariants(body) {
  let rows = body.variants;
  if (typeof rows === 'string') { try { rows = JSON.parse(rows || '[]'); } catch { throw fail(422, 'Variantes illisibles.', 'product_sheet_variants_invalid'); } }
  rows = (Array.isArray(rows) ? rows : []).map(v => ({ label: text(v?.label), quantity: Number(v?.quantity) })).filter(v => v.label);
  if (rows.length > VARIANTS_MAX) throw fail(422, `${VARIANTS_MAX} variantes au plus.`, 'product_sheet_variants_invalid');
  if (new Set(rows.map(v => v.label.toLocaleLowerCase('fr'))).size !== rows.length) throw fail(422, 'Deux variantes portent le même nom.', 'product_sheet_variants_duplicate');
  if (rows.some(v => !Number.isInteger(v.quantity) || v.quantity < 0)) throw fail(422, 'Indiquez le nombre de pièces de chaque variante.', 'product_sheet_variants_invalid');
  return rows;
}

/** @param {{photos:string[], proofs:{url,sha256,file_id,name}[]}} files adresses produites par le serveur, jamais par le navigateur */
async function create(actor, body = {}, { photos = [], proofs = [] } = {}) {
  const local = isLocal(actor);
  const name = text(body.name), proof = text(body.proof), price = Number(body.price), variants = readVariants(body);
  const quantity = variants.length ? variants.reduce((sum, v) => sum + v.quantity, 0) : Number(body.quantity);
  const missing = [[photos.length, 'une photo'], [name.length >= 2 && name.length <= sheet.NAME_MAX, 'un nom court'], [body.category && body.subcategory, 'le rayon'],
    [price > 0, 'le prix d’achat'], [Number.isInteger(quantity) && quantity > 0, 'le nombre de pièces'], [(proof && proof.length <= 200) || proofs.length, 'la facture ou le reçu'],
    [body.supplier_id || text(body.supplier_name), 'le fournisseur']].filter(([ok]) => !ok).map(([, label]) => label);
  if (missing.length) throw fail(422, `Il manque : ${missing.join(', ')}.`, 'product_sheet_incomplete');
  const { supplierId, marketId, currency, shelf } = await db.withTransaction(async client => {
    const { rows: [row] } = await client.query('SELECT label FROM boutique_subcategories WHERE category_key = $1 AND key = $2 AND is_active = TRUE', [body.category, body.subcategory]);
    if (!row) throw fail(422, 'Rayon inconnu : choisissez-le dans la liste.', 'product_sheet_shelf_invalid');
    // Nouveau vendeur : créé dans le registre unique, sans quitter la fiche. Un homonyme est refusé par le registre.
    const fields = { name: text(body.supplier_name), platform: 'local', ...(text(body.supplier_phone) ? { contact_phone: text(body.supplier_phone) } : {}) };
    if (!local) {
      const wanted = text(body.currency).toUpperCase();
      if (!CENTRAL_CURRENCIES.includes(wanted)) throw fail(422, 'Choisissez la monnaie d’achat.', 'product_sheet_currency_invalid');
      const id = body.supplier_id || (await registry.createSupplier(fields, { id: actor.actorUserId }, { q: { withTransaction: work => work(client) } })).supplier_id;
      return { supplierId: id, marketId: null, currency: wanted, shelf: row.label };
    }
    const id = body.supplier_id || (await suppliers.create(client, actor, fields)).supplier_id;
    const market = await suppliers.requireProposer(client, actor, id);
    const { rows: [money] } = await client.query('SELECT currency FROM markets WHERE id = $1', [market]);
    return { supplierId: id, marketId: market, currency: money.currency, shelf: row.label };
  });
  const facts = sheet.factsFrom(name, await sheet.loadRules(db));
  // Champs techniques : référence, codes, langue et description ne sont jamais demandés. Le poids inconnu reste inconnu.
  const created = await require('./sourcing-workspace').createSupplierProduct(supplierId, {
    name, category: body.category, subcategory: body.subcategory, price, currency, stock: quantity, units: variants, axis: axisOf(variants.map(v => v.label)), weight_g: body.weight_g,
    reference: `${local ? String(actor.marketCode).toUpperCase() : 'DIR'}-${randomBytes(5).toString('hex').toUpperCase()}`, description: sheet.simpleDescription(name, facts, shelf),
  }, photos, { id: actor.actorUserId }, { marketId, prefilled: true });
  const proofRef = proof || `${proofs.length} justificatif${proofs.length > 1 ? 's' : ''} joint${proofs.length > 1 ? 's' : ''}`;
  await candidateActions.recordCommercialProofs(created.candidate_ref, { reference: proof || null, files: proofs }, actor.actorUserId);
  if (created.status !== 'TO_APPROVE' || !local) return { ...created, supplier_id: supplierId };
  await db.withTransaction(async client => {
    const { rows } = await client.query(
      `SELECT o.id, k.variant_combo FROM supplier_local_offers o JOIN products p ON p.id = o.product_id JOIN product_skus k ON k.id = o.sku_id
        WHERE p.product_ref = $1 AND o.market_id = $2 AND o.supplier_id = $3`, [created.product_ref, marketId, supplierId]);
    for (const offer of rows) {
      const label = Object.values(offer.variant_combo || {})[0];
      const announced = variants.length ? variants.find(v => v.label === label)?.quantity ?? 0 : quantity;
      await suppliers.confirm(client, actor, offer.id, { unit_price: price, currency, quantity_available: announced, proof_ref: proofRef });
      // Prix, quantité et preuve viennent du responsable lui-même : ses deux gestes habituels en un seul, chacun tracé.
      await suppliers.approve(client, actor, offer.id);
    }
  });
  return created;
}

/** Offre locale du produit dans ce marché : quantité annoncée par le vendeur d'un côté, pièces comptées de l'autre. */
async function read(actor, productId) {
  return inClient(async client => {
    const authz = await suppliers.authorize(client, actor);
    const { rows: offers } = await client.query(
      `SELECT o.id, o.sku_id, o.status, o.quantity_available, o.proof_ref, o.unit_price::float8 AS unit_price, o.currency, s.name AS supplier, k.sku, k.variant_combo
         FROM supplier_local_offers o JOIN suppliers s ON s.id = o.supplier_id AND s.is_active = TRUE AND s.deleted_at IS NULL JOIN product_skus k ON k.id = o.sku_id
        WHERE o.market_id = $1 AND o.product_id = $2::uuid AND o.status <> 'TO_CONFIRM' ORDER BY k.created_at, k.id`, [authz.market_id, productId]);
    const { rows: relais } = await client.query('SELECT id, name FROM relais WHERE market_id = $1 AND is_active = TRUE ORDER BY name', [authz.market_id]);
    const { rows: [stock] } = await client.query('SELECT qty_physical, commercial_exposure FROM local_stock WHERE market_id = $1 AND product_id = $2::uuid LIMIT 1', [authz.market_id, productId]);
    return { offers: offers.map(({ variant_combo: combo, ...o }) => ({ ...o, label: Object.values(combo || {}).join(' · ') || null })), relais,
      stock: stock ? { quantity: Number(stock.qty_physical), exposed: stock.commercial_exposure === 'ENABLED' } : null };
  });
}

/** Pièces comptées au relais : même registre de réception que « Stock local », une ligne tracée par variante et par clé. */
async function receive(actor, productId, body = {}, key) {
  if (!key) throw fail(400, 'Clé de réception requise.', 'LOCAL_STOCK_IDEMPOTENCY_KEY_REQUIRED');
  const { offers } = await read(actor, productId);
  const pieces = (Array.isArray(body.pieces) ? body.pieces : []).filter(p => Number(p?.quantity) > 0);
  if (!pieces.length) throw fail(422, 'Indiquez le nombre de pièces comptées.', 'product_sheet_pieces_required');
  if (!body.relais_id) throw fail(422, 'Choisissez le relais.', 'product_sheet_relay_required');
  const lines = pieces.map(p => ({ offer: offers.find(o => o.id === p.offer_id), quantity: Number(p.quantity) }));
  if (lines.some(l => !l.offer || !Number.isInteger(l.quantity))) throw fail(422, 'Pièces invalides : rechargez la fiche.', 'product_sheet_pieces_invalid');
  await db.withTransaction(async client => { for (const { offer } of lines) await suppliers.approve(client, actor, offer.id); });
  return inClient(async client => {
    const receipts = [];
    for (const { offer, quantity } of lines) {
      const receipt = await localStock.declareReceipt(client, { ...actor, productId, skuId: offer.sku_id, relaisId: body.relais_id, qtyReceived: quantity,
        proofRef: offer.proof_ref, localOfferId: offer.id, idempotencyKey: `${key}:${offer.id}`,
        note: quantity === offer.quantity_available ? null : `Annoncé ${offer.quantity_available}, compté ${quantity}` });
      receipts.push({ sku: offer.sku, announced: offer.quantity_available, counted: quantity, replayed: receipt.replayed });
    }
    const stock = await localStock.setExposure(client, { ...actor, productId, exposure: 'ENABLED' });
    return { product_id: productId, quantity: Number(stock.qty_physical), exposed: true, receipts };
  });
}

module.exports = { readForm, suggest, create, read, receive };
