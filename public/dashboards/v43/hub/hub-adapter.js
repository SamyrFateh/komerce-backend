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
  /** Identifiants serveur des gestes (lot C) : projection des lectures déjà faites (tableau, dossiers), sans calcul ni écriture. Libellés = champs serveur ou « Non projeté ». */
  function writeTargets($board, $dossiers, $caps) {
    const pos = [], boxes = [], fillable = [];
    for (const $p of $board.purchase_orders || []) pos.push({ id: $p.id, reference: $p.reference, market: $p.market, amount: $p.amount ? $p.amount.value : null, currency: $p.amount ? $p.amount.currency : null });
    for (const [code, $d] of Object.entries($dossiers)) {
      for (const $b of $d.boxes || []) boxes.push({ market: code, id: $b.unit_id, reference: $b.reference, state: $b.state, shipment: $b.shipment_ref || null,
        contents: ($b.contents || []).map($c => ({ allocation_id: $c.allocation_id, order: $c.order_ref, quantity: $c.qty })) });
      for (const $f of $d.fillable || []) fillable.push({ market: code, allocation_id: $f.allocation_id, from_unit_id: $f.from_unit_id, from_ref: $f.from_unit_ref, order: $f.order_ref, product: $f.product || null,
        quantity: $f.quantity, purchase_order_id: $f.purchase_order_id, product_sku_id: $f.product_sku_id, relais_id: $f.relais_id || null });
    }
    return { canWrite: CONSULT[$caps.role] === false, markets: [...new Set(($caps.markets || []).map($m => $m.market_code))].sort(), pos, boxes, fillable };
  }
  async function load(fetchJson, V42 = root.V42Adapter) {
    const $caps = await fetchJson('/api/market-delegation/session/capabilities');
    if (!Array.isArray($caps.destinations) || !$caps.destinations.includes('hub') || !ACTORS[$caps.role]) return { denied: true, role: $caps.role };
    let $board = { purchase_orders: [] }; const $dossiers = {};
    const tap = async url => {
      const j = await fetchJson(url);
      if (url.startsWith('/api/hub/board')) $board = j; else if (url.startsWith('/api/hub/dossier')) $dossiers[decodeURIComponent(url.split('market=')[1] || '')] = j;
      return j;
    };
    const state = await V42.load(tap, { actors: ACTORS });
    if (state.denied) return state;
    return { ...state, _context: context($caps), _hub: writeTargets($board, $dossiers, $caps) };
  }
  const api = { load, context, writeTargets, ACTORS, CONSULT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
