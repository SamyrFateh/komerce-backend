/**
 * Adaptateur Expéditions & douane V43 : lectures serveur -> état d'affichage. Fonction pure `build`, lecture GET seule dans `load`.
 * Lecture : GET /api/admin/workspaces/shipping-customs/market/:code (routes/admin-shipping-customs-workspace.js, services/shipping-customs-workspace.js buildWorkspace :
 * SELECT seuls, @db-write none pour la lecture ; les gestes de transit et de douane sont des routes d’écriture distinctes, NON utilisées ici).
 * Rôles lus par le serveur : admin, agent_hub, agent_transitaire (tout marché ACTIF, sans membership), market_operator (logistics.read). La destination `shipping` n'est ouverte
 * que par session/capabilities. Aucun calcul : valeurs serveur telles quelles ; une valeur absente = null (« Non disponible »), jamais zéro.
 * Contrat de champs : tests/unit/v43-shipping-adapter-contract.test.js (variables `$`).
 */
(function (root) {
  'use strict';
  const WS = '/api/admin/workspaces/shipping-customs/market/';
  const nz = v => (v === undefined || v === '' ? null : v);
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('shipping')) return [];
    return ($caps.markets || []).map($mk => $mk.market_code);
  }
  const parcel = $t => ({ order: nz($t.order_ref), parcel: nz($t.reference), units: nz($t.item_count), status: nz($t.status) });
  const dossier = $s => ({ ref: nz($s.reference), active: $s.is_active === true, status: nz($s.status), held: $s.customs_held === true, holdReason: nz($s.hold_reason), journey: nz($s.journey_reference),
    transitaire: nz($s.transitaire_name), mode: nz($s.transport_mode), cif: nz($s.cif_value_kmf), customs: nz($s.customs_paid_kmf), freight: nz($s.freight_kmf), parcels: nz($s.linked_parcels), declaredAt: nz($s.declared_at) });
  function build({ caps, market, data }, scopes = scopesFor(caps)) {
    const $caps = caps || {};
    if (!scopes.length) return { denied: true };
    if (!scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const $w = (data && data.workspace) || null;
    return { denied: false, role: $caps.role, scopes, market, caps: $caps, scope: $w && $w.scope ? { name: nz($w.scope.name), currency: nz($w.scope.currency) } : null,
      transit: $w && $w.transit ? { ready: ($w.transit.ready || []).map(parcel), inTransit: ($w.transit.in_transit || []).map(parcel) } : null,
      customs: $w && $w.customs ? { shipments: ($w.customs.shipments || []).map(dossier), candidates: ($w.customs.candidates || []).length } : null };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Chargement initial : capacités puis lecture du marché choisi (un seul appel) ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market, fromHub = false } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    // Entrée contextuelle C14 : le workspace vérifie le marché actif et le rôle sur chaque requête.
    if (fromHub && caps.role === 'agent_hub' && caps.destinations?.includes('hub') && /^[A-Z]{2}$/.test(market)) {
      const workspace = await fetchJson(WS + encodeURIComponent(market));
      return { ...build({ caps, market, data: { workspace } }, [market]), fromHub: true };
    }
    const scopes = scopesFor(caps);
    if (!scopes.length) return { denied: true, caps, data: {} };
    const code = market || scopes[0];
    if (!scopes.includes(code)) return { ...build({ caps, market: code }), caps, data: {} };
    const data = { workspace: await optional(fetchJson, WS + encodeURIComponent(code)) };
    return { ...build({ caps, market: code, data }), caps, data };
  }
  const international = market => WS + encodeURIComponent(market) + '/international';
  const loadJourneys = (fetchJson, market) => fetchJson(international(market));
  const loadJourney = (fetchJson, market, reference) => fetchJson(international(market) + '/' + encodeURIComponent(reference));
  const api = { build, load, scopesFor, loadJourneys, loadJourney };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ShippingAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
