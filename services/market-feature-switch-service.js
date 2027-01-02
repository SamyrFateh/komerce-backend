/**
 * @komerce-arch
 * @role          market-feature-switch-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        server-resolved market, known feature key, central actor
 * @outputs       activation state per market
 * @depends       none
 * @used-by       services/client-request-proposal-service.js, services/market-timed-promotion-service.js, routes/admin-pricing-workspace.js
 * @db-read       market_feature_switches, markets
 * @db-write      market_feature_switches
 * @db-txn        caller-owned
 * @doctrine      off_by_default, central_authority_only
 * @impact-areas  market-delegation, dashboard
 * @version       2027-01
 */
'use strict';
// Une fonction livrée reste éteinte tant que la Direction ne l'allume pas pour un pays.
const FEATURES = Object.freeze({ client_proposals: 'Propositions au client sur ses demandes', dated_promo: 'Promos datées sur un produit en vente', client_ordering: 'Commande en ligne après une proposition acceptée' });
const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }); };
const known = feature => { if (!Object.hasOwn(FEATURES, feature)) fail('FEATURE_UNKNOWN', 'Fonction inconnue.'); return feature; };

async function isEnabled(q, marketId, feature) {
  const { rows: [row] } = await q.query('SELECT enabled FROM market_feature_switches WHERE market_id=$1 AND feature=$2', [marketId, known(feature)]);
  return row?.enabled === true;
}

async function set(q, { actor, market, feature, enabled }) {
  if (actor?.role !== 'admin') fail('FEATURE_FORBIDDEN', 'Seule la Direction active une fonction.', 403);
  if (typeof enabled !== 'boolean') fail('FEATURE_VALUE_INVALID', 'Choix invalide.');
  const { rows: [m] } = await q.query('SELECT id FROM markets WHERE code=$1 AND is_active IS TRUE', [String(market || '').toUpperCase()]);
  if (!m) fail('MARKET_NOT_ACTIVE', 'Marché inconnu.', 404);
  await q.query(
    `INSERT INTO market_feature_switches(market_id,feature,enabled,updated_by,updated_at) VALUES($1,$2,$3,$4,now())
     ON CONFLICT (market_id,feature) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [m.id, known(feature), enabled, actor.id]);
  return { feature, enabled };
}

module.exports = { FEATURES, isEnabled, set };
