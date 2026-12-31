/**
 * Adaptateur Supervision des opérations V43 : lectures serveur -> état d'affichage. Fonction pure `build`, lectures GET seules dans `load*`.
 * Lectures (routes/admin-dashboard-market.js, projection services/dashboard-operations.js + logistics-control-chain-projection.js) :
 * GET /api/admin/dashboard/operations/market/:code (chaîne 1-6 : population_census, orders, kpis, work_queues) et, pour le détail d'une phase,
 * la même route avec ?chain_drill=<PHASE>&page=1&token=<jeton du recensement>[&health=]. Aucune écriture (@db-write none).
 * Aucun calcul : les compteurs sont ceux du recensement serveur ; une valeur absente ou un refus = null (« Non disponible »), jamais zéro.
 * Contrat de champs : tests/unit/v43-ops-adapter-contract.test.js (variables `$`).
 */
(function (root) {
  'use strict';
  const OPS = '/api/admin/dashboard/operations/market/';
  const nz = v => (v === undefined || v === '' ? null : v);
  const HEALTH = ['GREEN', 'ORANGE', 'RED', 'UNKNOWN'];
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('ops')) return [];
    return ($caps.markets || [])
      .filter($mk => $caps.role === 'admin' || ($caps.role === 'market_operator'
        && ($mk.capabilities || []).includes('operations.read')))
      .map($mk => $mk.market_code);
  }
  // Étapes serveur par phase : copie contrôlée de PHASE_STAGES (services/logistics-control-chain-projection.js).
  const PHASE_STAGES = { ORDER: ['ORDER'], PURCHASING: ['PURCHASING', 'SUPPLIER'], HUB: ['HUB_RECEIVING', 'HUB_CONTROL'], CUSTOMS: ['FORWARDER', 'TRANSPORT', 'CUSTOMS'], RELAY: ['RELAY'] };
  // « Groupe » est une lecture serveur distincte, jamais une somme faite à l'écran.
  const viewScopes = caps => {
    const scopes = scopesFor(caps);
    return scopes.length && caps.role === 'admin' && caps.central === true ? ['ALL', ...scopes] : scopes;
  };
  const urlOf = code => (code === 'ALL' ? '/api/admin/dashboard/operations' : OPS + encodeURIComponent(code));
  function chain($c) {
    if (!$c) return null;
    const $p = $c.population || {}, $cen = $c.population_census;
    return {
      total: nz($p.total), shown: nz($p.shown), complete: $p.complete === true,
      census: $cen ? { token: nz($cen.token), cells: $cen.stage_counts || {}, oldest: $cen.stage_oldest || {} } : null,
      orders: ($c.orders || []).map($o => ({ ref: nz($o.order_reference), stage: nz($o.stage), health: HEALTH.includes($o.health) ? $o.health : 'UNKNOWN',
        cause: $o.exception ? nz($o.exception.summary) || nz($o.exception.code) : null }))
    };
  }
  const kpi = ($ks, key) => { const $k = ($ks || []).find($x => $x.key === key); return $k && $k.value != null ? $k.value : null; };
  function build({ caps, market, data }) {
    const $caps = caps || {}, scopes = viewScopes($caps);
    if (!scopes.length) return { denied: true };
    if (!scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const $d = (data && data.operations) || null;
    return { denied: false, role: $caps.role, scopes, market, caps: $caps, scope: $d && $d.scope ? { name: nz($d.scope.name), currency: nz($d.scope.currency) } : null, chain: chain($d && $d.control_chain),
      collection: $d ? kpi($d.kpis, 'taux_collecte_relais') : null, kpis: $d ? { transit: kpi($d.kpis, 'colis_transit'), available: kpi($d.kpis, 'disponibles_relais') } : null,
      pendingCash: $d && $d.work_queues ? nz($d.work_queues.pending_cash_total) : null, drill: (data && data.drill) || null };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Chargement initial : capacités puis lecture du marché choisi (un seul appel) ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    const scopes = viewScopes(caps);
    if (!scopes.length) return { denied: true, caps, data: {} };
    const code = market || scopesFor(caps)[0];
    if (!scopes.includes(code)) return { ...build({ caps, market: code }), caps, data: {} };
    const data = { operations: await optional(fetchJson, urlOf(code)) };
    return { ...build({ caps, market: code, data }), caps, data };
  }
  /**
   * Détail (lecture seule) d'une phase / d'un état : GET ?chain_drill. Le jeton vient du recensement ; une phase seule sans état = page 1 de la phase.
   * Sans phase (légende par état), une lecture par phase portant des commandes de cet état (jamais un filtre local sur des lignes déjà chargées).
   */
  async function loadDrill(fetchJson, rs, phase, health, phases) { // phases : phases portant des commandes de cet état (lecteur E.count)
    if (!rs || rs.denied || !rs.chain || !rs.chain.census) return { ...rs, drill: null };
    const base = urlOf(rs.market) + '?chain_drill=';
    const token = '&token=' + encodeURIComponent(rs.chain.census.token);
    // Une étape que le recensement donne à zéro est vide : le serveur refuse de paginer une sélection sans ligne.
    const count = k => { const c = rs.chain.census.cells; return (PHASE_STAGES[k] || []).reduce((n, stage) => n + Object.entries(c[stage] || {}).reduce((m, [h, v]) => m + (!health || h === health ? v : 0), 0), 0); };
    const keys = (phase ? [phase] : phases).filter(k => !PHASE_STAGES[k] || count(k) > 0);
    // Une étape vide se dit vide, même sans jeton : il ne sert qu'à lire des lignes.
    if (keys.length && !rs.chain.census.token) return { ...rs, drill: null };
    const rows = [];
    let total = 0, failed = false;
    for (const k of keys) {
      const $r = await optional(fetchJson, base + encodeURIComponent(k) + '&page=1' + token + (health ? '&health=' + encodeURIComponent(health) : ''));
      if (!$r || !$r.drill || !Array.isArray($r.orders)) { failed = true; continue; }
      total += $r.drill.total;
      for (const $o of $r.orders) rows.push({ ref: nz($o.order_reference), stage: nz($o.stage), health: HEALTH.includes($o.health) ? $o.health : 'UNKNOWN', cause: $o.exception ? nz($o.exception.summary) || nz($o.exception.code) : null });
    }
    const drill = failed ? { phase, health, rows: [], total: null } : { phase, health, rows, total };
    return { ...rs, drill, data: { ...rs.data, drill } };
  }
  const api = { build, load, loadDrill, scopesFor, PHASE_STAGES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43OpsAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
