/**
 * @komerce-arch
 * @role          market-timed-promotion-service
 * @domain        market-autonomy
 * @layer         service
 * @criticality   critical
 * @inputs        server-resolved market, product reference, local amount, window, actor
 * @outputs       planned or cancelled promotion; cost floor stays internal
 * @depends       db.js, services/market-commercial-price-service.js, services/market-local-price-resolution-service.js, services/market-feature-switch-service.js, services/pricing-engine.js, services/pricing-cdr.js
 * @used-by       routes/admin-pricing-workspace.js
 * @db-read       market_timed_promotions, markets
 * @db-write      market_timed_promotions
 * @db-txn        owns
 * @doctrine      never_below_variable_cost, off_by_default, normal_price_returns_by_itself
 * @impact-areas  pricing, catalog, checkout, dashboard
 * @version       2027-01
 */
'use strict';
// Le prix barré est lu au même endroit que le prix normal (résolution du prix pays) : grille, fiche, panier, commande.
const db = require('../db');
const prices = require('./market-commercial-price-service');
const resolution = require('./market-local-price-resolution-service');
const switches = require('./market-feature-switch-service');
const pricingEngine = require('./pricing-engine');
const pricingCdr = require('./pricing-cdr');

const FEATURE = 'dated_promo';
const MAX_DAYS = 90;
const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }); };

async function context(market, productRef) {
  const { product, decision } = await prices.getMarketPriceDecision(market, productRef);
  const { rows: [last] } = await db.query(
    `SELECT id, amount, currency, starts_at, ends_at FROM market_timed_promotions
      WHERE market_id=$1 AND product_id=$2 AND cancelled_at IS NULL AND ends_at>now() ORDER BY starts_at LIMIT 1`, [market.id, product.id]);
  const promotion = last ? { id: last.id, amount: Number(last.amount), currency: last.currency, starts_at: last.starts_at, ends_at: last.ends_at,
    state: new Date(last.starts_at) > new Date() ? 'planned' : 'running' } : null;
  return { product, decision, promotion, enabled: await switches.isEnabled(db, market.id, FEATURE) };
}

async function read({ market, productRef, actor }) {
  const c = await context(market, productRef);
  const active = c.decision.decision_status === 'LOCAL_ACTIVE';
  return { enabled: c.enabled, can_switch: actor.role === 'admin', current_price: active ? Number(c.decision.local_price) : null,
    currency: c.decision.currency, promotion: c.promotion };
}

async function plan({ market, productRef, actor, amount, starts_at, ends_at, acknowledged_risk }) {
  const c = await context(market, productRef);
  if (!c.enabled) fail('PROMO_DISABLED', 'Les promos datées ne sont pas activées pour ce pays.', 409);
  if (c.decision.decision_status !== 'LOCAL_ACTIVE') fail('PROMO_NOT_ON_SALE', 'Ce produit n’est pas en vente dans ce pays.', 409);
  if (c.promotion) fail('PROMO_ALREADY_PLANNED', 'Une promo est déjà prévue. Arrêtez-la d’abord.', 409);
  const value = Number(String(amount ?? '').replace(',', '.'));
  const base = Number(c.decision.local_price);
  const { rows: [m] } = await db.query('SELECT minor_unit FROM markets WHERE id=$1', [market.id]);
  const factor = 10 ** Number(m?.minor_unit || 0);
  if (!Number.isFinite(value) || value <= 0 || Math.abs(value * factor - Math.round(value * factor)) > 1e-6) fail('PROMO_AMOUNT_INVALID', 'Prix de promo invalide.');
  if (value >= base) fail('PROMO_NOT_LOWER', `La promo doit être sous le prix actuel (${base.toLocaleString('fr-FR')} ${c.decision.currency}).`);
  const now = Date.now();
  const start = starts_at ? new Date(starts_at) : new Date(now);
  const end = new Date(ends_at);
  if (!(start.getTime() > now - 86400000) || !(end > start) || !(end.getTime() > now) || end - start > MAX_DAYS * 86400000) {
    fail('PROMO_WINDOW_INVALID', `Dates invalides : la fin suit le début, ${MAX_DAYS} jours au plus.`);
  }
  await resolution.assertProductPriceShapeCompatible(db, c.product.id);
  const priceKmf = await resolution.projectLocalToKmf(value, c.decision.currency);
  const config = await pricingCdr.loadGlobalConfig({ marketId: market.id });
  const engine = await pricingEngine.recommend({ product_id: c.product.id, current_price_kmf: priceKmf, final_price_kmf: priceKmf, pricing_strategy: 'market_local' }, { config });
  if (!(engine.variable_cost_complete_kmf > 0)) fail('PROMO_ECONOMICS_UNAVAILABLE', 'Le coût complet de ce produit est inconnu : pas de promo possible.', 409);
  if (priceKmf < engine.variable_cost_complete_kmf) fail('PROMO_BELOW_COST', 'Ce prix vendrait à perte.', 409);
  const risky = engine.minimum_safe_price_kmf > 0 && priceKmf < engine.minimum_safe_price_kmf;
  if (risky && acknowledged_risk !== true) fail('PROMO_RISK_ACK_REQUIRED', 'Prix bas : la marge de sécurité n’est pas tenue. Confirmez pour l’enregistrer.', 409);

  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`promo:${market.id}:${c.product.id}`]);
    const { rows } = await client.query(
      'SELECT 1 FROM market_timed_promotions WHERE market_id=$1 AND product_id=$2 AND cancelled_at IS NULL AND ends_at>now()', [market.id, c.product.id]);
    if (rows.length) fail('PROMO_ALREADY_PLANNED', 'Une promo est déjà prévue. Arrêtez-la d’abord.', 409);
    await client.query(
      `INSERT INTO market_timed_promotions(market_id,product_id,amount,currency,starts_at,ends_at,economics,risk_acknowledged,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [market.id, c.product.id, value, c.decision.currency, start, end, JSON.stringify({ base, price_kmf: priceKmf,
        floor_kmf: engine.variable_cost_complete_kmf, safe_kmf: engine.minimum_safe_price_kmf }), risky, actor.id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
  return read({ market, productRef, actor });
}

async function cancel({ market, productRef, actor }) {
  const c = await context(market, productRef);
  if (!c.promotion) fail('PROMO_NOT_FOUND', 'Aucune promo à arrêter.', 409);
  await db.query('UPDATE market_timed_promotions SET cancelled_by=$2, cancelled_at=now() WHERE id=$1 AND cancelled_at IS NULL', [c.promotion.id, actor.id]);
  return read({ market, productRef, actor });
}

module.exports = { FEATURE, read, plan, cancel };
