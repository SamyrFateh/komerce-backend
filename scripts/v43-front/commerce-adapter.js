/**
 * Adaptateur Commerce V43 : lecture serveur -> état d'affichage. Fonction pure `build`, lecture GET seule dans `load`.
 * Lecture : GET /api/admin/dashboard/commerce/market/:code?period=N (routes/admin-dashboard-market.js ; services/dashboard-commerce.js buildCommerce : @db-write none, SELECT seuls ;
 * projection en devise du marché par services/dashboard-metrics/market-currency.js). Seuls les champs de la maquette sont projetés : ventes payées, commandes créées, acheteurs payants
 * (cohorte), assortiment (produits vendus). La marge et les signaux de rentabilité ne sont PAS lus (la rentabilité vient d'ECO). Aucun calcul : valeur absente = null (« Non disponible »).
 * Contrat de champs : tests/unit/v43-commerce-adapter-contract.test.js (variables `$`).
 */
(function (root) {
  'use strict';
  const COMMERCE = '/api/admin/dashboard/commerce';
  const PERIODS = ['7 jours', '30 jours', '90 jours'];
  const nz = v => (v === undefined || v === '' ? null : v);
  const NOT_MARGIN = ['negative_margin', 'costing_incomplete'];
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('commerce')) return [];
    return ($caps.markets || [])
      .filter($mk => $caps.role === 'admin' || ($caps.role === 'market_operator'
        && ($mk.capabilities || []).includes('dashboard.market.read')))
      .map($mk => $mk.market_code);
  }
  // ALL is a distinct global read, never the first market or a client-side sum.
  const viewScopes = caps => {
    const scopes = scopesFor(caps);
    return scopes.length && caps.role === 'admin' && caps.central === true ? ['ALL', ...scopes] : scopes;
  };
  const valid = (payload, code, period) => Boolean(payload &&
    payload.data_quality?.scope_enforced === true && payload.simulation == null &&
    payload.period === parseInt(period, 10) && payload.period_definition?.days === parseInt(period, 10) &&
    (code === 'ALL' ? payload.scope?.mode === 'global' && payload.scope.market === null
      : payload.scope?.mode === 'market' && payload.scope.market?.code === code));
  const find = ($list, key) => ($list || []).find($k => $k && $k.key === key) || null;
  const amount = $k => ($k && $k.value != null ? { value: String($k.value), unit: nz($k.unit) } : null);
  function build({ caps, market, period, data }) {
    const $caps = caps || {}, scopes = viewScopes($caps);
    if (!scopes.length) return { denied: true };
    if (!scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const $c = valid(data?.commerce, market, PERIODS.includes(period) ? period : '30 jours') ? data.commerce : null;
    const $b = $c && $c.buyer_cohort ? $c.buyer_cohort : null;
    const displayCurrency = market === 'ALL' ? 'EUR' : $c?.scope?.market?.currency;
    return { denied: false, role: $caps.role, scopes, market, period: PERIODS.includes(period) ? period : '30 jours', caps: $caps,
      scope: $c && market === 'ALL' ? { name: 'Global · Tous les marchés', currency: 'EUR' } : ($c && $c.scope && $c.scope.market ? { name: nz($c.scope.market.name), currency: nz($c.scope.market.currency) } : null),
      generatedAt: $c && $c.data_quality ? nz($c.data_quality.generated_at) : null,
      kpis: $c ? { paid: amount(find($c.kpis, 'ca_encaisse')), orders: ($k => ($k && $k.value != null ? String($k.value) : null))(find($c.kpis, 'cmds_creees')),
        basket: amount(find($c.kpis, 'panier_moyen')), soldProducts: ($k => ($k && $k.value != null ? String($k.value) : null))(find($c.kpis, 'produits_actifs_vendus')) } : null,
      pendingPayments: $c && Number.isSafeInteger($c.pending_payments) ? String($c.pending_payments) : null,
      buyers: $b ? { paid: $b.paid_buyers == null ? null : String($b.paid_buyers), completeness: nz($b.completeness), unidentified: $b.unidentified_paid_orders == null ? null : String($b.unidentified_paid_orders) } : null,
      products: $c ? ($c.top_products || []).map($p => ({ ref: nz($p.product_ref), name: nz($p.name), image: nz($p.image_url), quantity: $p.quantity == null ? null : String($p.quantity),
        revenue: $p.revenue_display != null
          ? ($p.revenue_display.unit === displayCurrency ? amount($p.revenue_display) : null)
          : (displayCurrency === 'KMF' && $p.revenue_kmf != null ? { value: String($p.revenue_kmf), unit: 'KMF' } : null) })) : null,
      signals: $c ? ($c.decision_signals || []).filter($s => !NOT_MARGIN.includes($s.kind)).map($s => ({ key: nz($s.key), severity: nz($s.severity), label: nz($s.label), helper: nz($s.helper), count: $s.value_count == null ? null : String($s.value_count) })) : null,
      window: $c && $c.period_definition ? { from: nz($c.period_definition.from), to: nz($c.period_definition.to), timezone: nz($c.period_definition.timezone) } : null };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Chargement initial : capacités puis lecture du marché et de la période choisis (un seul appel) ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market, period } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    const scopes = viewScopes(caps);
    if (!scopes.length) return { denied: true, caps, data: {} };
    const code = market || scopesFor(caps)[0], per = PERIODS.includes(period) ? period : '30 jours';
    if (!scopes.includes(code)) return { ...build({ caps, market: code, period: per }), caps, data: {} };
    const data = { commerce: await optional(fetchJson, COMMERCE + (code === 'ALL' ? '' : '/market/' + encodeURIComponent(code)) + '?period=' + parseInt(per, 10)) };
    return { ...build({ caps, market: code, period: per, data }), caps, data };
  }
  const api = { build, load, scopesFor, PERIODS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43CommerceAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
