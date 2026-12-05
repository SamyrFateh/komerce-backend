/**
 * Monte Pilotage et Commerce V43 (/dashboards/v43/pilot/, /commerce/) sur une API simulée en lecture seule (tests uniquement).
 * La fixture est DÉRIVÉE du module de la référence : `pilotFromMaquette` / `commerceFromMaquette` lisent les valeurs que la maquette affiche (cartes KPI, assortiment) ;
 * jamais un fichier versionné. Toute clé doit exister dans les sérialiseurs serveur (tests/unit/v43-pilot-adapter-contract.test.js, v43-commerce-adapter-contract.test.js).
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
const GENERATED_AT = '2026-11-27T10:40:00.000Z';
/** « 1 198 512 KMF » -> { value: '1198512', unit: 'KMF' } ; texte non numérique -> null (la maquette n'a aucun chiffre à dériver). */
const amountOf = s => { const m = /^([\d\s  ]+)\s([A-Z]{3})$/.exec(String(s).trim()); return m ? { value: m[1].replace(/[^\d]/g, ''), unit: m[2] } : null; };
const countOf = s => (/^\d+$/.test(String(s).trim()) ? String(s).trim() : null);

/** Dans la page de la maquette : valeurs affichées par les cartes de Pilotage pour un marché. */
const pilotFromMaquette = (page, market) => page.evaluate(m => { role = 'admin'; market = m; page = 'pilot'; render();
  return { name: markets[m][0], currency: markets[m][1], paid: metrics.paid[1](), cash: metrics.cash[1](), result: metrics.result[1](), alerts: metrics.alerts[1](), delays: metrics.delays[1]() }; }, market);
/** Dans la page de la maquette : valeurs affichées par Commerce (cartes, tableau d'assortiment) pour un marché. */
const commerceFromMaquette = (page, market) => page.evaluate(m => { role = 'admin'; market = m; page = 'commerce'; render();
  const panel = [...document.querySelectorAll('#main section.panel')].find(p => /Assortiment/.test(p.textContent));
  return { name: markets[m][0], currency: markets[m][1], paid: metrics.paid[1](), orders: metrics.orders[1](),
    products: [...panel.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent)) }; }, market);

const kpi = (key, v, extra = {}) => ({ key, label: key, value: v == null ? null : v.value, unit: v == null ? 'count' : v.unit, delta: null, data_quality: { completeness: 'complete' }, drill_to: null, ...extra });
const count = (key, s) => kpi(key, countOf(s) == null ? null : { value: Number(countOf(s)), unit: 'count' });
function unified(code, d, period = 30) {
  const cur = d.currency || 'XAF';
  return { scope: { mode: 'market', market: { code, name: d.name || 'Marché ' + code, currency: cur } },
    decision_clocks: { stock: { basis: 'current_active_orders', observed_at: GENERATED_AT, simulation_scope: null }, flow: { basis: 'orders.created_at', from: '2026-10-29T00:00:00.000Z', to: GENERATED_AT, period, timezone: 'UTC', timezone_source: 'default' },
      economic: { basis: 'utc_calendar_month', period_start: '2026-11-01', metric_id: 'eco.period_result' } },
    kpis_global: [kpi('ca_encaisse', amountOf(d.paid)), kpi('economic_period_result', amountOf(d.result), { data_quality: { metric_id: 'eco.period_result', period_start: '2026-11-01', status: 'PROVISIONAL', reasons: [], completeness: 'provisional' } }), count('alertes_critiques', d.alerts)],
    view_blocks: [{ view: 'orders_logistics', title: 't', subtitle: 's', url: '/admin/operations', kpis_summary: [count('retards_critiques', d.delays)] }],
    data_quality: { generated_at: GENERATED_AT, warnings: [], incomplete_fields: [], scope_enforced: true } };
}
function globalUnified(d, period = 30) {
  const { scope, data_quality, decision_clocks, ...rest } = unified('ALL', d, period);
  return { ...rest, decision_clocks: { ...decision_clocks, flow: { ...decision_clocks.flow, simulation_scope: null } },
    data_quality: { generated_at: data_quality.generated_at, filters: { simulation_scope: null }, warnings: [], incomplete_fields: [] } };
}
function controlTower(d) {
  return { kpis: [count('cmds_bloquees', d.blocked)], data_quality: { generated_at: GENERATED_AT, filters: { simulation_scope: null } } };
}
function commerce(code, d, period = 30) {
  const cur = d.currency || 'XAF', cash = amountOf(d.cash);
  return { scope: { mode: 'market', market: { code, name: d.name || 'Marché ' + code, currency: cur } }, period, simulation: null,
    period_definition: { kind: 'civil_days_including_today', days: period, timezone: 'UTC', timezone_source: 'default', from: '2026-10-29T00:00:00.000Z', to: GENERATED_AT },
    kpis: [kpi('ca_encaisse', amountOf(d.paid)), count('cmds_creees', d.orders), kpi('panier_moyen', null), kpi('produits_actifs_vendus', null)],
    buyer_cohort: { paid_buyers: null, repeat_paid_buyers: null, unidentified_paid_orders: null, paid_orders: null, completeness: 'unknown', population_token: null },
    top_products: (d.products || []).map(([name, qty, val]) => ({ product_ref: null, name, category: null, quantity: Number(qty), revenue_kmf: null, revenue_display: { value: amountOf(val).value, unit: amountOf(val).unit, base_currency: 'KMF', minor_unit: 0 } })),
    collected: cash ? { available: true, eur_net: null, eur_partial: false, native_net: [{ currency: cash.unit, total: cash.value }], movements: 1, coverage: 'DOCUMENTED_SUBTOTAL' } : { available: false, reason: 'no_documented_customer_cash' },
    decision_signals: [], data_quality: { generated_at: GENERATED_AT, scope_enforced: true } };
}
async function mount(page, kind, { role = 'admin', markets = ['CM', 'KM'], memberships = null, models = {}, globalModel = null, reads = [], writes = [], deny = [] } = {}) {
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url()), p = u.pathname;
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + p); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p.startsWith('/api/')) reads.push(p + u.search);
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, memberships }); return r.fulfill({ status: c.status, json: c.json }); }
    if (globalModel && p === '/api/admin/dashboard/unified') return r.fulfill({ json: globalUnified(globalModel, Number(u.searchParams.get('period') || 30)) });
    if (globalModel && p === '/api/admin/dashboard/control-tower') return r.fulfill({ json: controlTower(globalModel) });
    const m = /^\/api\/admin\/dashboard\/(unified|commerce)\/market\/([A-Z]{2})$/.exec(p);
    if (m) {
      if (deny.includes(m[2]) || !models[m[2]]) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      return r.fulfill({ json: (m[1] === 'unified' ? unified : commerce)(m[2], models[m[2]], Number(u.searchParams.get('period') || 30)) });
    }
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/' + kind + '/index.html', { waitUntil: 'domcontentloaded' });
}
module.exports = { mountPilot: (p, o) => mount(p, 'pilot', o), mountCommerce: (p, o) => mount(p, 'commerce', o), pilotFromMaquette, commerceFromMaquette, unified, globalUnified, controlTower, commerce, ORIGIN, GENERATED_AT };
