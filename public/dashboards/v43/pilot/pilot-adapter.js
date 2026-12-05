/**
 * Adaptateur Pilotage V43 : lectures serveur -> état d'affichage. Fonction pure `build`, lectures GET seules dans `load`.
 * Lectures (routes/admin-dashboard-market.js ; services/dashboard-pilotage-market.js, dashboard-commerce.js : @db-write none, aucun INSERT/UPDATE/DELETE sur le chemin) :
 *  - GET /api/admin/dashboard/unified/market/:code?period=N : KPIs du marché (ventes payées, exceptions critiques, retards critiques) et Résultat économique, lu par le serveur
 *    dans le lecteur ECO (readMarketPeriodDecision, transaction READ ONLY) : la rentabilité n'est JAMAIS recalculée ici ;
 *  - GET /api/admin/dashboard/commerce/market/:code?period=N : seul le sous-total `collected` (journal client daté, customerCashSubtotal) alimente « Encaissements nets attestés ».
 * Aucun calcul : valeurs serveur telles quelles ; une valeur absente ou un refus = null (« Non projeté »), jamais zéro.
 * Contrat de champs : tests/unit/v43-pilot-adapter-contract.test.js (variables `$`).
 */
(function (root) {
  'use strict';
  const UNIFIED = '/api/admin/dashboard/unified/market/', COMMERCE = '/api/admin/dashboard/commerce/market/';
  const GLOBAL_UNIFIED = '/api/admin/dashboard/unified', GLOBAL_TOWER = '/api/admin/dashboard/control-tower';
  const PERIODS = ['7 jours', '30 jours', '90 jours'];
  const nz = v => (v === undefined || v === '' ? null : v);
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('pilot')) return [];
    return ($caps.markets || [])
      .filter($mk => $caps.role === 'admin' || ($caps.role === 'market_operator'
        && ($mk.capabilities || []).includes('dashboard.market.read')))
      .map($mk => $mk.market_code);
  }
  const find = ($list, key) => ($list || []).find($k => $k && $k.key === key) || null;
  const value = $k => ($k && $k.value != null ? { value: String($k.value), unit: nz($k.unit) } : null);
  const central = caps => caps?.role === 'admin' && caps.central === true;
  // Le lecteur central n'a pas le champ scope des projections marché. Il atteste ses filtres réels et ses horloges.
  const globalReal = payload => payload?.scope == null && payload?.data_quality?.filters?.simulation_scope === null &&
    payload.data_quality.filters.market_id == null;
  const validGlobal = (payload, period) => globalReal(payload) &&
    payload.decision_clocks?.stock?.simulation_scope === null &&
    payload.decision_clocks?.flow?.simulation_scope === null &&
    payload.decision_clocks.flow.period === parseInt(period, 10);
  const countValue = k => k?.unit === 'count' ? value(k) : null;
  const reportingValue = k => k?.unit === 'EUR' ? value(k) : null;
  function centralKpis(data, period) {
    const u = validGlobal(data?.global, period) ? data.global : null;
    const tower = globalReal(data?.tower) ? data.tower : null;
    const all = u ? (u.kpis_global || []).concat(...(u.view_blocks || []).map(b => b.kpis_summary || [])) : [];
    const result = find(all, 'economic_period_result'), dq = result?.data_quality || {};
    return { kpis: u || tower ? {
      paid: reportingValue(find(all, 'ca_encaisse')),
      alerts: countValue(find(all, 'alertes_critiques')),
      delays: countValue(find(all, 'retards_critiques')),
      blocked: countValue(find(tower?.kpis, 'cmds_bloquees')),
      result: result ? { ...reportingValue(result), status: nz(dq.status), month: nz(dq.period_start), reasons: reasonsOf(dq) } : null,
    } : null, generatedAt: u?.data_quality?.generated_at || null,
    clocks: u?.decision_clocks ? { flow: u.decision_clocks.flow || null, economic: u.decision_clocks.economic || null } : null };
  }
  function build({ caps, market, period, data }) {
    const $caps = caps || {}, scopes = scopesFor($caps);
    if (!scopes.length) return { denied: true };
    if (market === 'ALL' && scopes.length > 1) {
      const per = PERIODS.includes(period) ? period : '30 jours';
      return { denied: false, role: $caps.role, scopes, market, period: per, caps: $caps,
        scope: null, kpis: null, cash: null, clocks: null,
        ...(central($caps) ? centralKpis(data, per) : {}),
        comparison: scopes.map(code => compareMarket(code, data?.comparison?.[code], per)) };
    }
    if (!scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const per = PERIODS.includes(period) ? period : '30 jours';
    // Un retour d'un autre marché ou d'une autre période ne nourrit aucun indicateur.
    const $u = validUnified(data?.unified, market, per) ? data.unified : null;
    const $c = validCommerce(data?.commerce, market, per) ? data.commerce : null;
    const $all = $u ? ($u.kpis_global || []).concat(...($u.view_blocks || []).map($b => $b.kpis_summary || [])) : [];
    const $res = find($all, 'economic_period_result'), $dq = ($res && $res.data_quality) || {};
    const cur = $u && $u.scope && $u.scope.market ? nz($u.scope.market.currency) : null;
    const $col = $c && $c.collected && $c.collected.available === true ? $c.collected : null;
    const $native = $col ? ($col.native_net || []).find($n => $n.currency === cur) : null;
    return { denied: false, role: $caps.role, scopes, market, period: PERIODS.includes(period) ? period : '30 jours', caps: $caps,
      scope: $u && $u.scope && $u.scope.market ? { name: nz($u.scope.market.name), currency: cur } : null,
      generatedAt: $u && $u.data_quality ? nz($u.data_quality.generated_at) : null,
      kpis: $u ? { paid: value(find($all, 'ca_encaisse')), alerts: value(find($all, 'alertes_critiques')), delays: value(find($all, 'retards_critiques')),
        result: $res ? { ...value($res), status: nz($dq.status), month: nz($dq.period_start), reasons: reasonsOf($dq) } : null } : null,
      cash: $native ? { value: String($native.total), unit: cur, partial: $col.eur_partial === true } : null,
      clocks: $u && $u.decision_clocks ? { flow: $u.decision_clocks.flow || null, economic: $u.decision_clocks.economic || null } : null };
  }
  const scoped = (payload, code) => payload?.scope?.mode === 'market' &&
    payload.scope.market?.code === code && payload.data_quality?.scope_enforced === true;
  const validUnified = ($u, code, period) => scoped($u, code) &&
    $u.decision_clocks?.flow?.period === parseInt(period, 10) &&
    $u.decision_clocks.flow.simulation_scope == null;
  const validCommerce = ($c, code, period) => scoped($c, code) &&
    $c.period === parseInt(period, 10) && $c.period_definition?.days === parseInt(period, 10) &&
    $c.simulation == null;
  // Comparatif = stock par marché lu, jamais agrégation des marchés ou calcul ECO.
  function compareMarket(code, $u, period) {
    const unavailable = { code, name: null, currency: null, alerts: null };
    if (!validUnified($u, code, period)) return unavailable;
    return { code, name: nz($u.scope.market.name), currency: nz($u.scope.market.currency),
      alerts: value(find($u.kpis_global, 'alertes_critiques')) };
  }
  const reasonsOf = $dq => (Array.isArray($dq.reasons) ? $dq.reasons.map(String) : []);
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Chargement initial : capacités, puis comparatif multi-marché ou deux GET du marché choisi ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market, period } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    const scopes = scopesFor(caps);
    if (!scopes.length) return { denied: true, caps, data: {} };
    const code = market === 'ALL' && scopes.length === 1 ? scopes[0] : (market || (scopes.length > 1 ? 'ALL' : scopes[0])), per = PERIODS.includes(period) ? period : '30 jours';
    if (code === 'ALL' && scopes.length > 1) {
      const comparison = {};
      // Lecture bornée : une seule lecture unifiée par marché autorisé, même période.
      for (const mk of scopes) comparison[mk] = await optional(fetchJson, UNIFIED + encodeURIComponent(mk) + '?period=' + parseInt(per, 10));
      // Aucun total côté navigateur : le lecteur global est réservé à l'admin central.
      // Les montants ne sont affichés que si le serveur les projette dans la devise de reporting EUR.
      const [global, tower] = central(caps) ? await Promise.all([
        optional(fetchJson, GLOBAL_UNIFIED + '?period=' + parseInt(per, 10)),
        optional(fetchJson, GLOBAL_TOWER)
      ]) : [null, null];
      const data = { comparison, global, tower };
      return { ...build({ caps, market: code, period: per, data }), caps, data };
    }
    if (!scopes.includes(code)) return { ...build({ caps, market: code, period: per }), caps, data: {} };
    const q = encodeURIComponent(code) + '?period=' + parseInt(per, 10);
    const [unified, commerce] = await Promise.all([optional(fetchJson, UNIFIED + q), optional(fetchJson, COMMERCE + q)]);
    const data = { unified, commerce };
    return { ...build({ caps, market: code, period: per, data }), caps, data };
  }
  const api = { build, load, scopesFor, PERIODS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43PilotAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
