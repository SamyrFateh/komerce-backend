/**
 * @komerce-arch
 * @role          orders-create
 * @domain        orders
 * @layer         route
 * @criticality   critical
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       middleware/auth.js, services/order-reference-v2.js, services/order-checkout-service.js,
 *                services/cart-share-service.js, utils/rates.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       finance_config
 * @db-write      none
 * @db-write-via:order-checkout-service order_items, order_status_history, orders, recipients
 * @db-write-via:cart-share-service shared_carts, shared_cart_events
 * @doctrine-note l'orchestration checkout (validation → pricing → shared-cart →
 *                transport → wallet → INSERT) vit dans order-checkout-service ;
 *                après son COMMIT, la façade demande au boundary shared-cart
 *                de réconcilier la complétion avant de rendre le HTTP 201.
 *                Pour Stripe/PayPal, finance_config est validée strictement
 *                avant toute création : aucun fallback FX ne peut engager un
 *                paiement en EUR. Le cash KMF reste indépendant de ce garde.
 * @db-txn        delegated_to_service
 * @doctrine      resolve_before_behavior_change, payment_fx_authority
 * @impact-areas  orders, checkout, shared-cart, payment, finance
 * @version       2026-09
 */

'use strict';

/**
 * KOMERCE — POST /api/orders
 *
 * Créer une commande (client authentifié).
 */

const express = require('express');
const router  = express.Router();
const { authenticateOrCreateGuest }      = require('../../middleware/auth-guest');
const { validate }                       = require('../../middleware/validate');
const { orders }                         = require('../../validators');
const { runOrderCheckout }               = require('../../services/order-checkout-service');
const { orderProjection } = require('../../services/order-reference-v2');
const { renderCartQuotePdf } = require('../../services/documents/cart-quote-pdf');
const { quotePublicCart, PublicQuoteError } = require('../../services/public-cart-quote-service');
const { MarketCommercialPriceError } = require('../../services/market-commercial-price-service');
const { TransportPricingError } = require('../../services/transport-pricing');
const { closeCompletedSharedCartForOrderItems } = require('../../services/cart-share-service');

// Business Alignment Closure — un relais explicite est désormais une
// précondition du checkout. Il fixe le marché, le routage et la résolution
// LOCAL_STOCK/IMPORT ; laisser le service choisir "le premier relais actif"
// rendrait ces décisions arbitraires en environnement multi-marché.
const orderCreateSchema = {
  ...orders.create,
  body: orders.create.body.fork(['relais_id'], schema => schema.required()),
};

// Devis personnel autonome : calcul CANONIQUE public, sans relais, OTP ni
// commande. Le checkout réel (ci-dessous) conserve son identité et son relais.
function handleQuoteError(err, res, next) {
  if (err instanceof PublicQuoteError || err instanceof MarketCommercialPriceError ||
      err instanceof TransportPricingError) {
    return res.status(err.status || 409).json({ error: err.message, code: err.code });
  }
  return next(err);
}

// PDF informatif éphémère. Recalcule le prix sur le serveur et bloque un
// PDF périmé si le prix a varié depuis l'aperçu (expected_total_kmf).
router.post('/quote-pdf', async (req, res, next) => {
  try {
    const quote = await quotePublicCart(req.body);
    // Un contrat unique : aperçu JSON ou document PDF selon Accept.
    // Aucun endpoint supplémentaire ni dépendance au checkout authentifié.
    if (String(req.get('accept') || '').includes('application/json')) {
      return res.set('Cache-Control', 'no-store').json(quote);
    }
    const pdf = await renderCartQuotePdf(quote);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="Komerce-devis-estimatif.pdf"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.status(200).send(pdf);
  } catch (error) {
    return handleQuoteError(error, res, next);
  }
});

// POST /api/orders/preview — aperçu serveur du total (même calcul que la création, rien n'est persisté).
router.post('/preview', authenticateOrCreateGuest, validate(orderCreateSchema), async (req, res, next) => {
  let result;
  try {
    result = await runOrderCheckout({ user: req.user, body: { ...req.body, use_wallet: false }, previewOnly: true });
  } catch (err) {
    return next(err);
  }
  if (!result.ok) return res.status(result.status).json(result.body);
  return res.json(result.preview);
});

router.post('/', authenticateOrCreateGuest, validate(orderCreateSchema), async (req, res, next) => {
  let result;
  try {
    const idempotencyKey = req.get('Idempotency-Key') || null;
    // FA-22 : clé obligatoire avant toute écriture (400 stable, jamais de création sans clé).
    if (!idempotencyKey) {
      return res.status(400).json({
        error: 'Clé anti-doublon (Idempotency-Key) obligatoire pour créer une commande.',
        code: 'idempotency_key_required',
      });
    }
    result = await runOrderCheckout({ user: req.user, body: req.body, idempotencyKey });
  } catch (err) {
    return next(err);
  }

  if (!result.ok) {
    return res.status(result.status).json(result.body);
  }

  const { order, creditApplied, relais } = result;

  // Régression 2026-09 : une liste entièrement réclamée restait OPEN et
  // continuait à proposer « Clôturer la liste » malgré 4/4 achetés / reste 0.
  if (!result.replayed) await closeCompletedSharedCartForOrderItems(req.body.items, order.id);

  return res.status(result.replayed ? 200 : 201).json({
    replayed: Boolean(result.replayed),
    discount_pct: order.discount_pct || 0,
    discount_kmf: order.discount_kmf || 0,
    loyalty_label: order.loyalty_label || null,
    credit_applied_kmf: creditApplied,
    order: {
      id: order.id,
      reference: order.reference,
      ...orderProjection(order.reference),
      status: order.status,
      total_kmf: order.total_kmf,
      total_eur: order.total_eur,
      display_total_amount: order.display_total_amount,
      display_currency: order.display_currency,
      transport_price_kmf: order.transport_price_kmf,
      payment_mode: order.payment_mode,
      payment_status: order.payment_status,
      cash_ref_code: order.cash_ref_code,
      pickup_code_recipient: order.pickup_code_recipient,
      confection_type: order.confection_type,
      module_type: order.module_type,
      relais: relais ? {
        id: relais.id,
        name: relais.name,
        address: relais.address,
      } : null,
      routing: {
        destination_island: order.destination_island,
        routing_mode: order.routing_mode,
        transit_hub: order.transit_hub,
      },
      created_at: order.created_at,
    },
  });
});

module.exports = router;