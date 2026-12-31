/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief RM09 (litiges clients) et RM10 (événements de structure) V44 : visibles seulement avec la capability sur le marché, bonne route, vide et erreur explicites, aucun faux succès.
 * @komerce-arch v43-front
 */
'use strict';
const K = require('../../scripts/v43-front/clients-case-actions.js');
const S = require('../../scripts/v43-front/structure-actions.js');
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const caps = (code, list) => ({ markets: [{ market_code: code, capabilities: list }] });
const host = () => ({ innerHTML: '', handlers: {}, addEventListener(t, fn) { this.handlers[t] = fn; } });
function net(routes) { const calls = []; const fetchFn = jest.fn(async (url, init) => { calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body) }); const r = routes(url, init.method || 'GET'); return { ok: r.status < 400, status: r.status, json: async () => r.data }; }); return { calls, fetchFn }; }
const form = (kind, attr, values) => ({ closest: s => (s === attr ? { getAttribute: () => kind, elements: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v }])) } : null) });

describe('RM09 : litiges clients', () => {
  const list = disputes => ({ status: 200, data: { market: { code: 'KM' }, actor_capabilities: ['client.case.handle'], disputes } });
  const D = [{ id: 'd1', order_reference: 'KM-1', type: 'product_return', level: 1, status: 'open', description: 'Colis abîmé' }];
  test('sans client.case.handle : rien, aucun appel', async () => {
    const h = host(), n = net(() => list(D)); expect(await K.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['client.read']) })).toBeNull(); expect(h.innerHTML).toBe(''); expect(n.calls).toHaveLength(0);
  });
  test('liste du marché sur la bonne route ; vide et erreur explicites', async () => {
    const h = host(), n = net(() => list(D)); await K.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['client.case.handle']) });
    expect(n.calls[0]).toMatchObject({ method: 'GET', url: '/api/market-delegation/markets/KM/client-cases/disputes' }); expect(h.innerHTML).toContain('Colis abîmé'); expect(h.innerHTML).toContain('data-rm-case-open="d1"'); expect(h.innerHTML).not.toContain('data-rm-case-form');
    const e = host(); await K.mount({ host: e, fetchFn: net(() => list([])).fetchFn, caps: caps('KM', ['client.case.handle']) }); expect(e.innerHTML).toContain('data-rm-empty');
    const f = host(); await K.mount({ host: f, fetchFn: net(() => ({ status: 403, data: { error: 'Refusé' } })).fetchFn, caps: caps('KM', ['client.case.handle']) }); expect(f.innerHTML).toContain('data-rm-error'); expect(f.innerHTML).not.toContain('data-rm-case-form');
  });
  test('transition : PUT sans champ financier, succès après relecture', async () => {
    const h = host(); let status = 'open';
    const n = net((u, m) => (m === 'PUT' ? (status = 'processing', { status: 200, data: { success: true } }) : list([{ ...D[0], status }])));
    await K.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['client.case.handle']) });
    await h.handlers.submit({ target: form('', '[data-rm-case-form]', { id: 'd1', status: 'processing', resolution: '' }), preventDefault() {} }); await flush();
    const put = n.calls.find(c => c.method === 'PUT'); expect(put.url).toBe('/api/market-delegation/markets/KM/client-cases/disputes/d1'); expect(put.body).toEqual({ status: 'processing' });
    expect(Object.keys(put.body)).not.toContain('refund_kmf'); expect(h.innerHTML).toContain('relu');
  });
  test('transition interdite et note manquante refusées sans appel ; refus serveur affiché', async () => {
    const h = host(), n = net((u, m) => (m === 'PUT' ? { status: 409, data: { error: 'Transition non autorisée.' } } : list([{ ...D[0], status: 'processing' }])));
    await K.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['client.case.handle']) });
    await h.handlers.submit({ target: form('', '[data-rm-case-form]', { id: 'd1', status: 'closed', resolution: '' }), preventDefault() {} }); await flush();
    expect(n.calls.some(c => c.method === 'PUT')).toBe(false); expect(h.innerHTML).toContain('note factuelle');
    await h.handlers.submit({ target: form('', '[data-rm-case-form]', { id: 'd1', status: 'closed', resolution: 'Client satisfait' }), preventDefault() {} }); await flush();
    expect(h.innerHTML).toContain('Transition non autorisée'); expect(h.innerHTML).toContain('data-state="error"');
  });
});

describe('RM10 : événements de structure', () => {
  const WS = { status: 200, data: { scope: { market_currency: 'XAF' } } }, CH = { status: 200, data: { charges: [{ id: 'c1', name: 'Loyer entrepôt', family: 'structure' }] } };
  const EV = [{ id: 'e1', charge_id: 'c1', charge_name_snapshot: 'Loyer entrepôt', event_kind: 'ACCRUAL', economic_from: '2026-11-01T00:00:00.000Z', economic_to: '2026-12-01T00:00:00.000Z', amount_original: '100000', currency: 'XAF', fx_rate_to_kmf: '0.75', fx_source: 'BCE', amount_kmf: '75000', evidence_ref: 'F-1' }];
  const routes = events => (u, m) => (m === 'POST' ? { status: 201, data: { ok: true } } : u.endsWith('/charges') ? CH : u.endsWith('/structure-events') ? { status: 200, data: { events: events() } } : WS);
  test('sans structure.event.record : rien, aucun appel', async () => {
    const h = host(), n = net(routes(() => [])); expect(await S.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['pricing.read']) })).toBeNull(); expect(h.innerHTML).toBe(''); expect(n.calls).toHaveLength(0);
  });
  test('listes de choix (charge, fait), devise du marché, vide explicite', async () => {
    const h = host(); await S.mount({ host: h, fetchFn: net(routes(() => EV)).fetchFn, caps: caps('CM', ['structure.event.record']) });
    expect(h.innerHTML).toContain('<select name="charge_id"'); expect(h.innerHTML).toContain('Montant (XAF)'); expect(h.innerHTML).toContain('<select name="event_id"'); expect(h.innerHTML).not.toContain('name="charge_id" type');
    const e = host(); await S.mount({ host: e, fetchFn: net(routes(() => [])).fetchFn, caps: caps('CM', ['structure.event.record']) }); expect(e.innerHTML).toContain('data-rm-empty');
  });
  test('lecture impossible : message, aucun formulaire', async () => {
    const h = host(); await S.mount({ host: h, fetchFn: net(() => ({ status: 503, data: { error: 'Indisponible' } })).fetchFn, caps: caps('KM', ['structure.event.record']) });
    expect(h.innerHTML).toContain('data-rm-error'); expect(h.innerHTML).not.toContain('data-rm-structure-form');
  });
  test('constat : POST structure-events en devise du marché, succès après relecture', async () => {
    let events = []; const h = host(), n = net((u, m) => (m === 'POST' ? (events = [{ ...EV[0], id: 'e2', evidence_ref: 'FAC-9' }], { status: 201, data: {} }) : routes(() => events)(u, m)));
    await S.mount({ host: h, fetchFn: n.fetchFn, caps: caps('CM', ['structure.event.record']) });
    await h.handlers.submit({ target: form('accrual', '[data-rm-structure-form]', { charge_id: 'c1', from: '2026-11-01', to: '2026-12-01', amount: '100000', fx: '0.75', fx_source: 'BCE', source_kind: 'INVOICE', evidence_ref: 'FAC-9', notes: '' }), preventDefault() {} }); await flush();
    const post = n.calls.find(c => c.method === 'POST'); expect(post.url).toBe('/api/admin/workspaces/pricing/market/CM/structure-events');
    expect(post.body).toMatchObject({ charge_id: 'c1', event_kind: 'ACCRUAL', currency: 'XAF', amount_original: 100000, fx_rate_to_kmf: 0.75, amount_kmf: 75000, source_kind: 'INVOICE' }); expect(h.innerHTML).toContain('enregistré et relu');
  });
  test('période inversée, preuve absente ou écriture non relue : pas de faux succès', async () => {
    const h = host(), n = net(routes(() => EV)); await S.mount({ host: h, fetchFn: n.fetchFn, caps: caps('CM', ['structure.event.record']) });
    const base = { charge_id: 'c1', from: '2026-12-01', to: '2026-11-01', amount: '10', fx: '1', fx_source: 'BCE', source_kind: 'INVOICE', evidence_ref: 'FAC-9' };
    await h.handlers.submit({ target: form('accrual', '[data-rm-structure-form]', base), preventDefault() {} }); await flush(); expect(h.innerHTML).toContain('Période invalide');
    await h.handlers.submit({ target: form('accrual', '[data-rm-structure-form]', { ...base, from: '2026-11-01', to: '2026-12-01', evidence_ref: '' }), preventDefault() {} }); await flush(); expect(h.innerHTML).toContain('preuve est obligatoire');
    expect(n.calls.some(c => c.method === 'POST')).toBe(false);
    await h.handlers.submit({ target: form('accrual', '[data-rm-structure-form]', { ...base, from: '2026-11-01', to: '2026-12-01' }), preventDefault() {} }); await flush();
    expect(h.innerHTML).toContain('ne la confirme pas'); expect(h.innerHTML).toContain('data-state="error"');
  });
  test('annulation : le fait est choisi dans la liste, montants repris et inversés', async () => {
    const h = host(), n = net(routes(() => EV)); await S.mount({ host: h, fetchFn: n.fetchFn, caps: caps('CM', ['structure.event.record']) });
    await h.handlers.submit({ target: form('reversal', '[data-rm-structure-form]', { event_id: 'e1', evidence_ref: 'ANN-1', notes: '' }), preventDefault() {} }); await flush();
    expect(n.calls.find(c => c.method === 'POST').body).toMatchObject({ event_kind: 'REVERSAL', adjusts_event_id: 'e1', charge_id: 'c1', amount_original: -100000, amount_kmf: -75000, fx_rate_to_kmf: 0.75, currency: 'XAF' });
  });
});
