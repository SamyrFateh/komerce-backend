'use strict';
/** Projection de capacités simulée pour les tests navigateur : réponse construite avec la VRAIE fonction serveur destinationsFor (aucune table parallèle). */
const { destinationsFor, contextualFor } = require('../../services/session-capabilities-service');
function capsResponse(role, { markets = ['CM', 'KM'], relay = null, memberships = null, financePosting = false, financeMarkets, sourcingWrite = false } = {}) {
  const ms = memberships || markets.map(market_code => ({ market_code, capabilities: role === 'market_operator' ? ['operations.read'] : [] }));
  const destinations = destinationsFor({ role, markets: ms, financePosting, financeMarkets, sourcingWrite });
  if (!destinations.length) return { status: 403, json: { code: 'NO_BACK_OFFICE_ACCESS' } };
  return { status: 200, json: { role, central: role === 'admin', relay, markets: ms, destinations, financePosting, financeMarkets, sourcingWrite, contextual: contextualFor({ role }) } };
}
module.exports = { capsResponse };
