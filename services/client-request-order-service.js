/**
 * @komerce-arch
 * @role          client-request-order-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   critical
 * @inputs        authenticated client, accepted proposal, chosen relay
 * @outputs       private product reserved to this request, its market price and exposure
 * @depends       services/market-delegation-client-request-service.js, services/market-feature-switch-service.js, services/catalog-private-product-service.js, services/market-private-price-service.js
 * @used-by       routes/client-requests.js, services/order-checkout-item-resolution.js
 * @db-read       client_request_proposals, client_request_consultations, client_requests, products, relais, order_items, orders, product_skus, supplier_offer_continuity_approvals
 * @db-write      none
 * @db-txn        caller-owned
 * @doctrine      accepted_version_only, reserved_to_requester, one_order_per_request, off_by_default
 * @impact-areas  market-delegation, boutique, checkout, catalog
 * @version       2027-01
 */
'use strict';
// La proposition acceptée devient une fiche que personne d'autre ne voit. La commande elle-même passe
// par le parcours normal (runOrderCheckout) : prix du pays, relais, paiement au relais, suivi.
const requests = require('./market-delegation-client-request-service');
const switches = require('./market-feature-switch-service');
const privateProducts = require('./catalog-private-product-service');
const privatePrices = require('./market-private-price-service');

const FEATURE = 'client_ordering';
const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }); };

async function accepted(q, requestId) {
  const { rows: [p] } = await q.query(
    `SELECT p.*, c.valid_until, c.weight_kg
       FROM client_request_proposals p JOIN client_request_consultations c ON c.id=p.consultation_id
      WHERE p.request_id=$1 AND p.status='accepted' ORDER BY p.version DESC LIMIT 1`, [requestId]);
  return p || null;
}
async function orderOf(q, requestId) {
  const { rows: [order] } = await q.query(
    `SELECT o.reference FROM products p JOIN order_items oi ON oi.product_id=p.id JOIN orders o ON o.id=oi.order_id
      WHERE p.reserved_request_id=$1 AND o.status<>'cancelled' ORDER BY o.created_at DESC LIMIT 1`, [requestId]);
  return order?.reference || null;
}

/** Fournisseur validé : la fiche réservée a une offre approuvée, comme tout produit sourcé à la main. */
async function ready(q, requestId) {
  const { rows: [row] } = await q.query(
    `SELECT p.id AS product_id FROM products p JOIN product_skus k ON k.product_id=p.id
       JOIN supplier_offer_continuity_approvals a ON a.product_sku_id=k.id
      WHERE p.reserved_request_id=$1 LIMIT 1`, [requestId]);
  return row?.product_id || null;
}

/** Ce que le client peut faire après son accord : attendre le fournisseur, commander, ou voir sa commande. */
async function state(q, row) {
  const order = await orderOf(q, row.id);
  if (order) return { order_reference: order };
  const p = await accepted(q, row.id);
  if (!p || row.status === 'closed' || !(await switches.isEnabled(q, row.market_id, FEATURE))) return null;
  if (new Date(p.valid_until) <= new Date()) return { expired: true };
  if (!(await ready(q, row.id))) return { waiting_supplier: true };
  const { rows } = await q.query('SELECT id, name FROM relais WHERE market_id=$1 AND is_active=TRUE ORDER BY name', [row.market_id]);
  return { relays: rows };
}

/** La fiche réservée, son SKU et son prix pays exactement au montant accepté. */
async function buildFiche(q, row, p) {
  const costKmf = Number(p.economics?.cost) > 0 ? p.economics.cost : null;
  const priceKmf = Math.max(1, Math.round(Number(p.economics?.recommended) || Number(costKmf) || 1));
  // Chaque table reste écrite par son module : fiche et exposition au catalogue, prix pays au marché.
  const fiche = await privateProducts.upsert(q, { requestId: row.id, ref: row.reference, name: p.label, priceKmf, costKmf,
    weightKg: p.weight_kg, marketId: row.market_id, actorId: p.sent_by });
  await privatePrices.activate(q, { marketId: row.market_id, productId: fiche.productId, amount: p.amount, currency: p.currency, actorId: p.sent_by,
    snapshot: { proposal_id: p.id, version: p.version, ...p.economics } });
  return fiche;
}

/** Au moment de commander : tout est encore valable, fournisseur compris. */
async function prepare(q, { actor, ref, version }) {
  const auth = await requests.authority(q, actor, 'client');
  const row = await requests.find(q, auth, ref, 'UPDATE');
  if (!(await switches.isEnabled(q, row.market_id, FEATURE))) fail('ORDERING_DISABLED', 'La commande en ligne n’est pas encore ouverte : votre conseiller la passe avec vous.', 409);
  if (row.status === 'closed') fail('CLIENT_REQUEST_CLOSED', 'Cette demande est clôturée.', 409);
  const p = await accepted(q, row.id);
  if (!p || p.version !== Number(version)) fail('PROPOSAL_NOT_ACCEPTED', 'Acceptez d’abord la proposition affichée.', 409);
  if (new Date(p.valid_until) <= new Date()) fail('PROPOSAL_SUPPLIER_EXPIRED', 'L’offre n’est plus disponible. Redemandez à votre conseiller.', 409);
  if (await orderOf(q, row.id)) fail('REQUEST_ALREADY_ORDERED', 'Cette demande est déjà commandée.', 409);
  const productId = await ready(q, row.id);
  if (!productId) fail('SUPPLIER_NOT_VALIDATED', 'Nous validons encore le fournisseur. Réessayez bientôt.', 409);
  return { product_id: productId, proposal_id: p.id, amount: Number(p.amount) };
}

/** Garde du checkout : une fiche réservée ne se commande que par le client de la demande, après son accord. */
async function mayOrder(q, requestId, userId) {
  const { rows } = await q.query(
    `SELECT 1 FROM client_requests r JOIN client_request_proposals p ON p.request_id=r.id AND p.status='accepted'
       JOIN client_request_consultations c ON c.id=p.consultation_id AND c.valid_until>now()
      WHERE r.id=$1 AND r.user_id=$2
        AND NOT EXISTS (SELECT 1 FROM products x JOIN order_items oi ON oi.product_id=x.id JOIN orders o ON o.id=oi.order_id
                         WHERE x.reserved_request_id=r.id AND o.status<>'cancelled')`, [requestId, userId]);
  return rows.length > 0;
}

module.exports = { FEATURE, accepted, orderOf, ready, buildFiche, state, prepare, mayOrder };
