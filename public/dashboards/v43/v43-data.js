/**
 * Point d'injection des données du back-office V43 (window.KomerceV43Data). Aucune autorité côté front : le rôle vient de /api/auth/me,
 * les marchés affectés de l'API de délégation existante ; les droits d'affichage de la maquette ne servent que d'indice, le serveur
 * reste seul juge de chaque lecture (refus rendu tel quel). Pur et testable : build() ne lit rien.
 * Lectures consommées : GET /api/auth/me (id, full_name, role) ; GET /api/market-delegation/catalog/authorized-markets (market_codes).
 * tests/unit/v43-data-contract.test.js vérifie ces champs contre les routes serveur.
 */
(function (root) {
  'use strict';
  // Rôle serveur -> clé de droits de la maquette. Tout autre rôle (client, inconnu) est refusé.
  const ROLE_MAP = Object.freeze({
    admin: ['admin', 'Direction / admin'], market_operator: ['market', 'Responsable marché'], agent_hub: ['agent', 'Agent Hub'],
    agent_relais: ['relay', 'Agent relais'], agent_transitaire: ['transit', 'Transitaire'], finance: ['finance', 'Finance'],
  });
  function build({ me, authorized, hint }) {
    const mapped = me && ROLE_MAP[me.role];
    const rights = mapped && hint && hint.rights[mapped[0]];
    if (!mapped || !rights) return { denied: true, role: me && me.role };
    const destinations = hint.destinations.filter(d => rights.includes(d));
    const codes = authorized && Array.isArray(authorized.market_codes) ? [...new Set(authorized.market_codes)].sort() : [];
    return {
      denied: false, role: mapped[0], serverRole: me.role, label: me.full_name ? me.full_name + ' · ' + mapped[1] : mapped[1],
      rights: { [mapped[0]]: [...rights] }, destinations, page: destinations.includes(rights[0]) ? rights[0] : destinations[0],
      marketCodes: codes, marketsAvailable: !!authorized, market: codes.length > 1 ? 'ALL' : codes[0] || 'ALL',
    };
  }
  async function load(fetchJson) {
    const me = await fetchJson('/api/auth/me');
    let authorized = null;
    try { authorized = await fetchJson('/api/market-delegation/catalog/authorized-markets'); } catch (e) { authorized = null; }
    return build({ me, authorized, hint: root.KomerceV43Destinations });
  }
  const api = { build, load, ROLE_MAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KomerceV43Data = api;
})(typeof window !== 'undefined' ? window : globalThis);
