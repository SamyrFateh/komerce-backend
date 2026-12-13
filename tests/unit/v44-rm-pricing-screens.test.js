/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief RM06 V44 : écran Prix & économie du responsable de marché ; visible seulement avec la capability sur le marché courant, bonne route, vide et erreur explicites, aucun faux succès.
 * @komerce-arch v43-front
 */
'use strict';
const A = require('../../scripts/v43-front/eco-pricing-actions.js');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const WS = { scope: { market_code: 'KM', market_currency: 'KMF' }, simulation_products: [{ product_ref: 'KPR-1', name: 'Sac' }],
  cost_components: [{ key: 'transport', label: 'Transport', default_value: 100, unit: 'KMF', inherited: false }, { key: 'douane', label: 'Douane', default_value: 5, inherited: true }] };
const caps = list => ({ markets: [{ market_code: 'KM', capabilities: list }] });
function harness(list, routes = {}) {
  const handlers = {}; const nodes = {};
  const host = { innerHTML: '', addEventListener: (t, fn) => { handlers[t] = fn; },
    querySelector: sel => (nodes[sel] = nodes[sel] || { textContent: '', innerHTML: '', dataset: {} }) };
  const calls = [];
  const fetchFn = jest.fn(async (url, init) => { calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) });
    const r = routes[init.method + ' ' + url.replace(/^.*market\/KM/, '')] ; const res = typeof r === 'function' ? r() : r || { status: 200, data: {} };
    return { ok: res.status < 400, status: res.status, json: async () => res.data }; });
  const ready = A.mount({ host, fetchFn, caps: caps(list), market: 'KM' });
  const form = (kind, values) => ({ closest: () => ({ getAttribute: () => kind, elements: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v }])) }) });
  return { host, nodes, calls, ready, submit: async (kind, values) => { await ready; await handlers.submit({ target: form(kind, values), preventDefault() {} }); await flush(); } };
}
const GET = { 'GET ': { status: 200, data: WS } };
describe('RM06 : visibilité par capability', () => {
  test('aucune capability RM06 : rien rendu, aucune route appelée', async () => {
    const t = harness(['pricing.read', 'pricing.decide']); await t.ready; expect(t.host.innerHTML).toBe(''); expect(t.calls).toHaveLength(0);
  });
  test('chaque bloc n\'apparaît qu\'avec sa capability', async () => {
    const t = harness(['pricing.simulate', 'market.observation.record'], GET); await t.ready;
    expect(t.host.innerHTML).toContain('data-rm-block="simulate"'); expect(t.host.innerHTML).toContain('data-rm-block="observe"');
    ['update', 'reset', 'policy'].forEach(b => expect(t.host.innerHTML).not.toContain('data-rm-block="' + b + '"'));
    expect(t.host.innerHTML).toContain('Prix observé (KMF)'); expect(t.host.innerHTML).toContain('<select name="product_ref"');
    expect(t.host.innerHTML).not.toContain('name="product_ref" type="text"');
  });
  test('capability détenue sur un autre marché seulement : rien', async () => {
    const t = { host: { innerHTML: 'x' } }; expect(await A.mount({ host: t.host, fetchFn: jest.fn(), caps: { markets: [{ market_code: 'CM', capabilities: ['pricing.simulate'] }] }, market: 'KM' })).toBeNull(); expect(t.host.innerHTML).toBe('');
  });
  test('reset : seuls les composants surchargés sont proposés', async () => {
    const t = harness(['pricing.cost_component.reset'], GET); await t.ready;
    expect(t.host.innerHTML).toContain('value="transport"'); expect(t.host.innerHTML).not.toContain('value="douane"');
  });
  test('lecture impossible : message d\'erreur, aucun geste proposé', async () => {
    const t = harness(['pricing.simulate'], { 'GET ': { status: 503, data: { error: 'Indisponible' } } }); await t.ready;
    expect(t.host.innerHTML).toContain('data-rm-error'); expect(t.host.innerHTML).not.toContain('data-rm-form');
  });
});
describe('RM06 : gestes sur les routes existantes', () => {
  test('simulation : POST simulate-impact, rien d\'enregistré', async () => {
    const t = harness(['pricing.simulate'], { ...GET, 'POST /simulate-impact': { status: 200, data: { ok: true, result: {}, baseline: { metrics: { contribution_kmf: 10 } }, scenario: { metrics: { contribution_kmf: 8 } }, delta: { contribution_kmf: -2 } } } });
    await t.submit('simulate', { product_ref: 'KPR-1', key: 'transport', value: '120' });
    expect(t.calls[1]).toMatchObject({ method: 'POST', url: '/api/admin/workspaces/pricing/market/KM/simulate-impact', body: { product_ref: 'KPR-1', overrides: [{ key: 'transport', default_value: 120 }] } });
    expect(t.nodes['[data-rm-out="simulate"]'].innerHTML).toContain('-2');
  });
  test('marché non KMF : aucun montant KMF affiché, indisponibilité signalée', async () => {
    const t = harness(['pricing.simulate'], { 'GET ': { status: 200, data: { ...WS, scope: { market_code: 'KM', market_currency: 'XAF' } } }, 'POST /simulate-impact': { status: 200, data: { ok: true, baseline: { metrics: { contribution_kmf: 10 } }, scenario: { metrics: { contribution_kmf: 8 } }, delta: { contribution_kmf: -2 } } } });
    await t.submit('simulate', { product_ref: 'KPR-1', key: 'transport', value: '120' });
    const out = t.nodes['[data-rm-out="simulate"]'].innerHTML; expect(out).toContain('data-rm-local-amount-unavailable'); expect(out).not.toContain('contribution_kmf'); expect(out).not.toContain('KMF, moteur');
  });
  test('mise à jour composant : succès annoncé seulement si la relecture concorde', async () => {
    let n = 0; const t = harness(['pricing.cost_component.update'], { 'GET ': () => ({ status: 200, data: { ...WS, cost_components: [{ key: 'transport', label: 'T', default_value: ++n > 1 ? 150 : 100, inherited: false }] } }), 'POST /cost-components/transport/update': { status: 200, data: { ok: true } } });
    await t.submit('update', { key: 'transport', value: '150' });
    expect(t.calls[1]).toMatchObject({ method: 'POST', url: expect.stringContaining('/cost-components/transport/update'), body: { default_value: 150 } });
    expect(t.nodes['[data-rm-msg="update"]'].textContent).toContain('relu'); expect(t.nodes['[data-rm-msg="update"]'].dataset.state).toBe('ok');
  });
  test('mise à jour acceptée mais relecture discordante : pas de faux succès', async () => {
    const t = harness(['pricing.cost_component.update'], { ...GET, 'POST /cost-components/transport/update': { status: 200, data: { ok: true } } });
    await t.submit('update', { key: 'transport', value: '150' });
    expect(t.nodes['[data-rm-msg="update"]'].dataset.state).toBe('error');
  });
  test('rétablissement : POST reset puis relecture', async () => {
    let n = 0; const t = harness(['pricing.cost_component.reset'], { 'GET ': () => ({ status: 200, data: { ...WS, cost_components: [{ key: 'transport', default_value: 1, inherited: ++n > 1 }] } }), 'POST /cost-components/transport/reset': { status: 200, data: { ok: true } } });
    await t.submit('reset', { key: 'transport' });
    expect(t.calls[1]).toMatchObject({ method: 'POST', url: expect.stringContaining('/cost-components/transport/reset') });
    expect(t.nodes['[data-rm-msg="reset"]'].dataset.state).toBe('ok');
  });
  test('politique : POST decision-policy ; refus serveur affiché, jamais de succès', async () => {
    const v = { version: 'v2', window_days: '90', maturity_threshold: '0.5', coverage_threshold: '1', max_disposition_ratio: '0.2', source: 'Comité', evidence_ref: 'DOC-1', rationale: 'Justification longue' };
    const t = harness(['pricing.policy.set'], { ...GET, 'POST /decision-policy': { status: 403, data: { error: 'Capability pricing.policy.set requise.' } } });
    await t.submit('policy', v);
    expect(t.calls[1]).toMatchObject({ method: 'POST', url: expect.stringContaining('/decision-policy'), body: expect.objectContaining({ window_days: 90, version: 'v2' }) });
    expect(t.nodes['[data-rm-msg="policy"]'].textContent).toContain('requise'); expect(t.nodes['[data-rm-msg="policy"]'].dataset.state).toBe('error');
  });
  test('observation : POST price-observations avec montant positif ; montant nul refusé sans appel', async () => {
    const t = harness(['market.observation.record'], { ...GET, 'POST /price-observations': { status: 201, data: { ok: true, result: { observation_ref: 'OBS-1' } } } });
    await t.submit('observe', { product_ref: 'KPR-1', competitor_name: 'Rival', amount: '0', notes: '' });
    expect(t.calls).toHaveLength(1); expect(t.nodes['[data-rm-msg="observe"]'].dataset.state).toBe('error');
    await t.submit('observe', { product_ref: 'KPR-1', competitor_name: 'Rival', amount: '9500', notes: '' });
    expect(t.calls[1]).toMatchObject({ method: 'POST', url: expect.stringContaining('/price-observations'), body: { product_ref: 'KPR-1', competitor_name: 'Rival', amount: 9500, source: 'market_manager' } });
    expect(t.nodes['[data-rm-msg="observe"]'].dataset.state).toBe('ok');
  });
});
