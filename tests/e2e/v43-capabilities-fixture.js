'use strict';
/** Projection de capacités simulée pour les tests navigateur : réponse construite avec la VRAIE fonction serveur destinationsFor (aucune table parallèle). */
const { destinationsFor, contextualFor } = require('../../services/session-capabilities-service');
function capsResponse(role, { markets = ['CM', 'KM'], relay = null, memberships = null } = {}) {
  const ms = memberships || markets.map(market_code => ({ market_code, capabilities: role === 'market_operator' ? ['operations.read'] : [] }));
  const destinations = destinationsFor({ role, markets: ms });
  if (!destinations.length) return { status: 403, json: { code: 'NO_BACK_OFFICE_ACCESS' } };
  return { status: 200, json: { role, central: role === 'admin', relay, markets: ms, destinations, contextual: contextualFor({ role }) } };
}
module.exports = { capsResponse };
