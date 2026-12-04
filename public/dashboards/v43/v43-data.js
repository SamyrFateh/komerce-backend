/**
 * Point d'injection des données du back-office V43 (window.KomerceV43Data). Aucune autorité côté front : destinations, marchés, capacités et
 * affectation relais viennent de la projection serveur en lecture seule ; la maquette ne fournit AUCUNE table de droits.
 * Lectures consommées : GET /api/auth/me (full_name) ; GET /api/market-delegation/session/capabilities
 * (role, central, relay{relais_id,name}, markets[{market_code,capabilities}], destinations[]). 403/401 = accès refusé.
 * tests/unit/v43-front-build.test.js vérifie ces champs contre la route et le service serveur. Pur et testable : build() ne lit rien.
 */
(function (root) {
  'use strict';
  // Rôle serveur -> [clé de présentation de la maquette, libellé]. Présentation seule : aucun droit n'en découle.
  const ROLE_MAP = Object.freeze({
    admin: ['admin', 'Direction / admin'], market_operator: ['market', 'Responsable marché'], agent_hub: ['agent', 'Agent Hub'],
    agent_relais: ['relay', 'Agent relais'], agent_transitaire: ['transit', 'Transitaire'], finance: ['finance', 'Finance'],
    support: ['support', 'Support'], sourcing: ['sourcing', 'Sourcing'],
  });
  const preferredPage = Object.freeze({ agent_relais: 'relay', finance: 'cash', sourcing: 'sourcing' });
  function build({ me, caps }) {
    const mapped = caps && ROLE_MAP[caps.role];
    if (!mapped || !Array.isArray(caps.destinations) || !caps.destinations.length) return { denied: true, role: caps ? caps.role : null };
    const destinations = [...caps.destinations];
    const contextual = Array.isArray(caps.contextual) ? caps.contextual.filter(key => key === 'purchase') : [];
    const preferred = preferredPage[caps.role];
    const page = destinations.includes(preferred) ? preferred : destinations[0];
    const markets = Array.isArray(caps.markets) ? caps.markets : [];
    const codes = [...new Set(markets.map(m => m.market_code))].sort();
    const name = me && me.full_name;
    return {
      denied: false, role: mapped[0], serverRole: caps.role, label: name ? name + ' · ' + mapped[1] : mapped[1],
      rights: { [mapped[0]]: destinations.concat(contextual) }, destinations, contextual, page,
      marketCodes: codes, marketsAvailable: true, market: codes.length > 1 ? 'ALL' : codes[0] || 'ALL',
      capabilities: Object.fromEntries(markets.map(m => [m.market_code, [...m.capabilities]])), relay: caps.relay || null, central: caps.central === true,
    };
  }
  async function load(fetchJson) {
    let caps;
    try { caps = await fetchJson('/api/market-delegation/session/capabilities'); } catch (e) { if (e && (e.status === 401 || e.status === 403)) return { denied: true, role: null }; throw e; }
    let me = null;
    try { me = await fetchJson('/api/auth/me'); } catch (e) { me = null; }
    return build({ me, caps });
  }
  const api = { build, load, ROLE_MAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KomerceV43Data = api;
})(typeof window !== 'undefined' ? window : globalThis);
