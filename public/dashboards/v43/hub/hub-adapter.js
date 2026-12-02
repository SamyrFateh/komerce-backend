/**
 * @brief Adaptateur du module Hub embarqué de V43 : réutilise l'adaptateur V42 (même structure d'état, copié à l'identique dans ce dossier)
 * et ajoute le contexte d'affichage. L'autorité reste le serveur : la destination « hub » doit figurer dans la projection de capacités
 * (GET /api/market-delegation/session/capabilities) ; sinon refus, sans lecture du tableau. Aucune donnée inventée.
 * Convention de contrat : lectures serveur via variables `$` (voir tests/unit/v43-hub-adapter-contract.test.js).
 * Lectures : GET /api/market-delegation/session/capabilities puis celles de V42Adapter.load (auth/me, hub/board, hub/dossier).
 */
(function (root) {
  'use strict';
  const ACTORS = Object.freeze({ admin: 'direction', agent_hub: 'amina', market_operator: 'amina' });
  // Consultation (aucun geste, même relié) pour l'admin central et le responsable marché, comme dans la maquette V43.
  const CONSULT = Object.freeze({ admin: true, agent_hub: false, market_operator: true });
  function context($caps) {
    const codes = [...new Set(($caps.markets || []).map($m => $m.market_code))].sort();
    return { consultation: CONSULT[$caps.role] !== false, market: codes.length === 1 ? codes[0] : 'ALL' };
  }
  async function load(fetchJson, V42 = root.V42Adapter) {
    const $caps = await fetchJson('/api/market-delegation/session/capabilities');
    if (!Array.isArray($caps.destinations) || !$caps.destinations.includes('hub') || !ACTORS[$caps.role]) return { denied: true, role: $caps.role };
    const state = await V42.load(fetchJson, { actors: ACTORS });
    if (state.denied) return state;
    return { ...state, _context: context($caps) };
  }
  const api = { load, context, ACTORS, CONSULT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
