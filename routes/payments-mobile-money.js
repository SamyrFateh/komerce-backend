/**
 * @komerce-arch
 * @role          route-payment-mobile-money
 * @domain        payment
 * @layer         route
 * @criticality   critical
 * @inputs        market_code, order_reference, msisdn, provider_callback, provider_webhook
 * @outputs       availability, mobile_money_transaction
 * @depends       db.js, middleware/auth-guest.js, services/payment-mobile-money.js,
 *                services/mobile-money/registry.js, services/market-payment-provider-config-service.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  boutique checkout, providers
 * @db-read       orders, markets, mobile_money_transactions, relais
 * @db-write      none
 * @db-txn        delegated_to_payment_mobile_money
 * @doctrine      route_auth_ownership_facade, callback_reconciles_server_to_server,
 *                signed_webhook_then_provider_recheck
 * @impact-areas  payment, checkout
 * @version       2026-09
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const log = require('../utils/logger').child({ module: 'payments-mobile-money' });
const { authenticateOrCreateGuest } = require('../middleware/auth-guest');
const { getAdapter } = require('../services/mobile-money/registry');
const { checkoutPaymentModes } = require('../services/market-payment-provider-config-service');
const {
  MobileMoneyError,
  getAvailability,
  loadOrderForPayment,
  initiateMobileMoney,
  reconcileMobileMoneyTransaction,
  adoptExternalIdForUncertain,
  getTransaction,
} = require('../services/payment-mobile-money');

const MARKET_CODE_RE = /^[A-Z]{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDERS = new Set(['orange_money', 'mtn_momo', 'kartapay']);
const PRIVILEGED_ROLES = new Set(['admin', 'agent_hub', 'agent_relais']);

function handleError(res, next, err) {
  if (err instanceof MobileMoneyError || err?.name === 'MobileMoneyError') {
    return res.status(err.statusCode || 400).json({
      error: err.message,
      code: err.code,
      details: err.details || undefined,
    });
  }
  return next(err);
}

function ownsOrder(user, order) {
  if (!user || !order) return false;
  if (PRIVILEGED_ROLES.has(user.role)) return true;
  return String(order.user_id || '') === String(user.id || '');
}

router.get('/availability', async (req, res, next) => {
  try {
    const relayId = String(req.query.relais_id || '').trim();
    let marketCode = String(req.query.market_code || '').trim().toUpperCase();
    let marketId = null;

    if (relayId) {
      if (relayId.length > 80) {
        return res.status(400).json({ error: 'relais_id invalide' });
      }
      const { rows } = await db.query(
        `SELECT m.code AS market_code, m.id AS market_id
 FROM relais r
 JOIN markets m ON m.id = r.market_id
WHERE r.id = $1
  AND r.is_active = TRUE
  AND m.is_active = TRUE
LIMIT 1`,
        [relayId]
      );
      if (!rows.length) {
        return res.json({ available: false, reason: 'relay_not_found' });
      }
      marketCode = rows[0].market_code;
      marketId = rows[0].market_id;
    }

    if (!MARKET_CODE_RE.test(marketCode)) {
      return res.status(400).json({ error: 'market_code ou relais_id requis' });
    }
    const availability=await getAvailability(marketCode);
    if(req.query.checkout==='1' && marketId){
      res.set('Cache-Control','no-store');
      return res.json({...availability,checkout_modes:await checkoutPaymentModes(db,marketId,availability.available)});
    }
    res.json(availability);
  } catch (err) { next(err); }
});

router.post('/initiate', authenticateOrCreateGuest, async (req, res, next) => {
  const orderReference = String(req.body?.order_reference || '').trim();
  const msisdn = req.body?.msisdn == null ? null : String(req.body.msisdn).trim();
  if (!orderReference || orderReference.length > 80) {
    return res.status(400).json({ error: 'order_reference requis', code: 'order_reference_required' });
  }
  if (msisdn && !/^\+?[0-9\s().-]{6,24}$/.test(msisdn)) {
    return res.status(400).json({ error: 'Numéro Mobile Money invalide', code: 'invalid_msisdn' });
  }

  try {
    const order = await loadOrderForPayment(orderReference);
    if (!order) return res.status(404).json({ error: 'Commande introuvable', code: 'order_not_found' });
    if (!ownsOrder(req.user, order)) {
      return res.status(403).json({ error: 'Accès refusé à cette commande', code: 'order_forbidden' });
    }
    const result = await initiateMobileMoney({ orderReference, msisdn });
    return res.status(result.reused ? 200 : 201).json(result);
  } catch (err) { return handleError(res, next, err); }
});

router.post('/transactions/:transactionId/refresh', authenticateOrCreateGuest, async (req, res, next) => {
  const { transactionId } = req.params;
  if (!UUID_RE.test(transactionId || '')) {
    return res.status(400).json({ error: 'transactionId invalide', code: 'invalid_transaction_id' });
  }
  try {
    const current = await getTransaction(transactionId);
    if (!ownsOrder(req.user, current.raw)) {
      return res.status(403).json({ error: 'Accès refusé', code: 'transaction_forbidden' });
    }
    return res.json(await reconcileMobileMoneyTransaction(transactionId));
  } catch (err) { return handleError(res, next, err); }
});

router.get('/transactions/:transactionId', authenticateOrCreateGuest, async (req, res, next) => {
  const { transactionId } = req.params;
  if (!UUID_RE.test(transactionId || '')) {
    return res.status(400).json({ error: 'transactionId invalide', code: 'invalid_transaction_id' });
  }
  try {
    const current = await getTransaction(transactionId);
    if (!ownsOrder(req.user, current.raw)) {
      return res.status(403).json({ error: 'Accès refusé', code: 'transaction_forbidden' });
    }
    return res.json({ transaction: current.public });
  } catch (err) { return handleError(res, next, err); }
});

// Webhooks gateway globaux (KartaPay) :
// 1) retrouver la tentative par l'identifiant externe ;
// 2) vérifier la signature provider et le clientId local ;
// 3) relire ensuite le statut par API authentifiée avant toute mutation métier.
router.post('/webhook/:provider', async (req, res) => {
  const provider = String(req.params.provider || '').trim();
  if (!PROVIDERS.has(provider)) return res.status(400).json({ received: false });

  let adapter;
  try { adapter = getAdapter(provider); }
  catch (_) { return res.status(400).json({ received: false }); }

  if (typeof adapter.getWebhookReference !== 'function' || typeof adapter.verifyWebhook !== 'function') {
    return res.status(400).json({ received: false, code: 'provider_webhook_not_supported' });
  }

  const ref = adapter.getWebhookReference(req.body);
  if (!ref?.externalTransactionId) {
    return res.status(400).json({ received: false, code: 'provider_webhook_reference_missing' });
  }

  try {
    const { rows } = await db.query(
      `SELECT id, external_transaction_id, provider_payload
         FROM mobile_money_transactions
        WHERE provider = $1
          AND (external_transaction_id = $2
               OR (external_transaction_id IS NULL AND status = 'uncertain'
                   AND replace(id::text, '-', '') = $3))
        ORDER BY (external_transaction_id IS NOT NULL) DESC
        LIMIT 1`,
      [provider, ref.externalTransactionId, String(ref.clientId || '').toLowerCase()]
    );
    const tx = rows[0];
    if (!tx) {
      return res.status(404).json({ received: false, code: 'mobile_money_transaction_not_found' });
    }

    const expectedClientId = String(
      tx.provider_payload?.provider?.client_id || tx.provider_payload?.provider?.clientId || ''
    ).trim() || null;
    const signature = req.get('KartaPay-Signature') || '';
    const verified = adapter.verifyWebhook({
      payload: req.body,
      signature,
      expectedClientId,
      expectedExternalTransactionId: tx.external_transaction_id,
    });
    if (!verified) {
      log.warn({ provider, external_transaction_id: ref.externalTransactionId }, '[MOBILE-MONEY] webhook signature rejected');
      return res.status(401).json({ received: false, code: 'provider_webhook_signature_invalid' });
    }

    if (!tx.external_transaction_id) {
      // Tentative uncertain : le webhook signé (clientId = id de tentative) révèle l'id externe perdu.
      await adoptExternalIdForUncertain(tx.id, ref.externalTransactionId);
    }
    const result = await reconcileMobileMoneyTransaction(tx.id, { expectedProvider: provider });
    return res.json({ received: true, status: result.transaction?.status || 'unknown' });
  } catch (err) {
    log.error({ err, provider, external_transaction_id: ref.externalTransactionId }, '[MOBILE-MONEY] webhook reconciliation failed');
    const status = err instanceof MobileMoneyError ? (err.statusCode || 500) : 500;
    return res.status(status >= 500 ? 500 : status).json({ received: false, code: err.code || 'reconciliation_failed' });
  }
});

// Callback opérateur volontairement sans auth utilisateur : le body n'est
// jamais une preuve, le statut est relu directement auprès du provider.
router.post('/callback/:provider/:transactionId', async (req, res) => {
  const provider = String(req.params.provider || '').trim();
  const transactionId = String(req.params.transactionId || '').trim();
  if (!PROVIDERS.has(provider) || !UUID_RE.test(transactionId)) {
    return res.status(400).json({ received: false });
  }

  try {
    const result = await reconcileMobileMoneyTransaction(transactionId, { expectedProvider: provider });
    return res.json({ received: true, status: result.transaction?.status || 'unknown' });
  } catch (err) {
    log.error({ err, provider, transaction_id: transactionId }, '[MOBILE-MONEY] callback reconciliation failed');
    const status = err instanceof MobileMoneyError ? (err.statusCode || 500) : 500;
    return res.status(status >= 500 ? 500 : status).json({ received: false, code: err.code || 'reconciliation_failed' });
  }
});

router.get('/admin/pending', authenticateOrCreateGuest, async (req, res, next) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin uniquement' });
  try {
    const { rows } = await db.query(
      `SELECT t.id, o.reference AS order_reference, m.code AS market_code,
              t.provider, t.status, t.provider_status, t.currency,
              t.amount_minor, t.minor_unit, t.created_at, t.updated_at
         FROM mobile_money_transactions t
         JOIN orders o ON o.id=t.order_id
         JOIN markets m ON m.id=t.market_id
        WHERE t.status IN ('initiated','pending','uncertain')
        ORDER BY t.created_at ASC
        LIMIT 100`
    );
    return res.json({ transactions: rows });
  } catch (err) { return next(err); }
});

module.exports = router;
