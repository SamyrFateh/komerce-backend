/**
 * @komerce-arch
 * @role          client-request-supplier-service
 * @domain        sourcing
 * @layer         service
 * @criticality   critical
 * @inputs        sourcing authority, accepted proposal, confirmed supplier, purchase price, proof of the offer
 * @outputs       reserved product with SKU, qualified supplier identity and approved offer
 * @depends       db.js, services/client-request-order-service.js, services/catalog-private-product-service.js, services/supplier-registry-service.js, services/sourcing-human-supplier-qualification.js, services/sourcing-qualified-continuity-write.js
 * @used-by       routes/admin-sourcing-workspace.js
 * @db-read       client_requests, client_request_consultations, suppliers, supplier_offer_continuity_policies
 * @db-write      none
 * @db-txn        fiche_then_canonical_supplier_gestures_each_idempotent
 * @doctrine      same_guards_as_any_manual_supplier, proof_required, central_authority_only
 * @impact-areas  sourcing, purchasing, market-delegation
 * @version       2027-01
 */
'use strict';
// Après l'accord du client, le fournisseur est connu : la demande devient un produit ordinaire (fiche,
// SKU, fournisseur qualifié avec preuve, offre approuvée). L'achat suit ensuite le circuit normal.
const db = require('../db');
const orders = require('./client-request-order-service');
const privateProducts = require('./catalog-private-product-service');
const registry = require('./supplier-registry-service');
const qualification = require('./sourcing-human-supplier-qualification');
const continuity = require('./sourcing-qualified-continuity-write');

const fail = (code, message, status = 409) => { throw Object.assign(new Error(message), { code, status }); };

async function context(q, ref, lock = '') {
  const { rows: [row] } = await q.query(`SELECT id, reference, market_id, status FROM client_requests WHERE reference=$1 ${lock}`, [ref]);
  if (!row) fail('CLIENT_REQUEST_NOT_FOUND', 'Demande introuvable.', 404);
  const proposal = await orders.accepted(q, row.id);
  if (!proposal || row.status === 'closed') fail('PROPOSAL_NOT_ACCEPTED', 'Le client n’a pas encore accepté de proposition.');
  return { row, proposal };
}

/** Ce que voit la Direction : déjà validé, ou le formulaire prérempli depuis la consultation. */
async function read(ref, q = db) {
  const { row, proposal } = await context(q, ref);
  if (await orders.ready(q, row.id)) return { validated: true };
  const { rows: [asked] } = await q.query(
    'SELECT supplier_id, cost_amount, cost_currency FROM client_request_consultations WHERE id=$1', [proposal.consultation_id]);
  const { rows: suppliers } = await q.query(
    `SELECT id, name FROM suppliers WHERE is_active=TRUE AND deleted_at IS NULL AND lower(platform) IN ('local','whatsapp')
       AND system_key IS DISTINCT FROM 'central_hub' ORDER BY name`);
  return { validated: false, suppliers, supplier_id: asked?.supplier_id || null,
    price: asked ? Number(asked.cost_amount) : null, currency: asked?.cost_currency || null };
}

async function validate({ ref, supplierId, price, currency, proof, actor }) {
  // La saisie est contrôlée avant toute écriture.
  qualification.validateInput({ supplier_id: supplierId, product_ref: ref, sku: `${ref}-1`, supplier_price: price, currency, stock_available: 1 });
  qualification.validateProof(proof);
  const fiche = await db.withTransaction(async q => {
    const { row, proposal } = await context(q, ref, 'FOR UPDATE');
    if (new Date(proposal.valid_until) <= new Date()) fail('PROPOSAL_SUPPLIER_EXPIRED', 'L’offre a expiré : redemandez au fournisseur et renvoyez une proposition.');
    if (await orders.orderOf(q, row.id)) fail('REQUEST_ALREADY_ORDERED', 'Cette demande est déjà commandée.');
    const supplier = await registry.requireSupplier(supplierId, q, { lock: true });
    if (!supplier.is_active || !['local', 'whatsapp'].includes(String(supplier.platform).toLowerCase())) {
      fail('SUPPLIER_NOT_MANUAL', 'Choisissez un fournisseur local ou WhatsApp actif.');
    }
    const built = await orders.buildFiche(q, row, proposal);
    await registry.linkProduct(q, { supplierId: supplier.id, productId: built.productId, supplierSku: built.sku });
    await privateProducts.assignSupplier(q, { productId: built.productId, supplierId: supplier.id });
    return { ...built, supplierId: supplier.id, validUntil: proposal.valid_until };
  });
  // Les mêmes gestes que pour tout fournisseur humain : qualification avec preuve, puis approbation.
  await qualification.qualifyHumanSupplierUnit({ supplier_id: fiche.supplierId, product_ref: ref, sku: fiche.sku,
    supplier_price: price, currency, stock_available: 1, note: `Demande client ${ref}` }, proof, actor);
  const gesture = (action, body) => continuity.operate({ productRef: ref, sku: fiche.sku, action, body, actor });
  let review = await gesture('review');
  if (!review.policy) {
    // Aucune règle pour ce fournisseur : l'offre vaut jusqu'à la date qu'il a donnée.
    await gesture('policy', { max_age_ms: Math.max(1000, new Date(fiche.validUntil) - Date.now()), renew_before_ms: 0 });
    review = await gesture('review');
  }
  await gesture('approve', { review_token: review.review_token });
  return { validated: true, sku: fiche.sku };
}

module.exports = { read, validate };
