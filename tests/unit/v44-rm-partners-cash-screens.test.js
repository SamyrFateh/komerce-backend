/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief RM04 (partenaires) et RM07 (politique de caisse) V44 : visibles seulement avec la capability sur le marché, bonne route, vide et erreur explicites, aucun faux succès.
 * @komerce-arch v43-front
 */
'use strict';
const P = require('../../scripts/v43-front/partners-actions.js');
const C = require('../../scripts/v43-front/cash-policy-actions.js');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const caps = (code, list) => ({ markets: [{ market_code: code, capabilities: list }] });
function host() { const h = { innerHTML: '', handlers: {}, addEventListener(t, fn) { this.handlers[t] = fn; } }; return h; }
function net(routes) { const calls = []; const fetchFn = jest.fn(async (url, init) => { calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) }); const r = routes(url, init.method, calls); return { ok: r.status < 400, status: r.status, json: async () => r.data }; }); return { calls, fetchFn }; }
const form = (sel, values) => ({ closest: s => (s === sel ? { elements: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'boolean' ? { checked: v } : { value: v }])) } : null) });

describe('RM04 : partenaires du marché', () => {
  test('aucune capability partners.* : rien rendu, aucun appel', async () => {
    const h = host(), n = net(() => ({ status: 200, data: [] }));
    expect(await P.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['network.read', 'provider.manage']) })).toBeNull(); expect(h.innerHTML).toBe(''); expect(n.calls).toHaveLength(0);
  });
  test('partners.read : liste du marché (route GET country=marché), pas de formulaire', async () => {
    const h = host(), n = net(() => ({ status: 200, data: [{ id: 'p1', name: 'Transit Moroni', partner_type: 'logistique', is_active: true }] }));
    await P.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['partners.read']) });
    expect(n.calls[0]).toMatchObject({ method: 'GET', url: '/api/admin/partners?country=KM' });
    expect(h.innerHTML).toContain('Transit Moroni'); expect(h.innerHTML).not.toContain('data-rm-partner-form');
  });
  test('vide et erreur explicites', async () => {
    const e = host(); await P.mount({ host: e, fetchFn: net(() => ({ status: 200, data: [] })).fetchFn, caps: caps('KM', ['partners.read']) }); expect(e.innerHTML).toContain('data-rm-empty');
    const f = host(); await P.mount({ host: f, fetchFn: net(() => ({ status: 403, data: { error: 'Capability partners.read requise' } })).fetchFn, caps: caps('KM', ['partners.read']) }); expect(f.innerHTML).toContain('data-rm-error'); expect(f.innerHTML).toContain('requise');
  });
  test('partners.manage : création sur la route POST, pays = marché, succès seulement après relecture', async () => {
    const h = host(); let created = false;
    const n = net((url, m) => (m === 'POST' ? (created = true, { status: 201, data: { id: 'p2' } }) : { status: 200, data: created ? [{ id: 'p2', name: 'Relais Itsandra', partner_type: 'relais_simple', is_active: true }] : [] }));
    await P.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['partners.read', 'partners.manage']) });
    await h.handlers.submit({ target: form('[data-rm-partner-form]', { id: '', name: 'Relais Itsandra', partner_type: 'relais_simple', contact_name: '', contact_phone: '', address: '', currency: '', is_active: 'true' }), preventDefault() {} }); await flush();
    expect(n.calls[1]).toMatchObject({ method: 'POST', url: '/api/admin/partners', body: expect.objectContaining({ name: 'Relais Itsandra', partner_type: 'relais_simple', country_code: 'KM' }) });
    expect(h.innerHTML).toContain('enregistré et relu'); expect(h.innerHTML).toContain('data-state="ok"');
  });
  test('écriture acceptée mais absente de la relecture : pas de faux succès ; refus serveur affiché', async () => {
    const h = host(); const n = net((u, m) => (m === 'POST' ? { status: 201, data: {} } : { status: 200, data: [] }));
    await P.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['partners.read', 'partners.manage']) });
    await h.handlers.submit({ target: form('[data-rm-partner-form]', { id: '', name: 'X', partner_type: 'relais_simple', is_active: 'true' }), preventDefault() {} }); await flush();
    expect(h.innerHTML).toContain('data-state="error"'); expect(h.innerHTML).toContain('ne la confirme pas');
    const g = host(); const n2 = net((u, m) => (m === 'PUT' ? { status: 403, data: { error: 'Capability partners.manage requise sur ce marché' } } : { status: 200, data: [{ id: 'p1', name: 'A', partner_type: 'relais_simple' }] }));
    await P.mount({ host: g, fetchFn: n2.fetchFn, caps: caps('KM', ['partners.read', 'partners.manage']) });
    await g.handlers.submit({ target: form('[data-rm-partner-form]', { id: 'p1', name: 'A', partner_type: 'relais_simple', is_active: 'false' }), preventDefault() {} }); await flush();
    expect(n2.calls[1]).toMatchObject({ method: 'PUT', url: '/api/admin/partners/p1', body: expect.objectContaining({ is_active: false }) }); expect(g.innerHTML).toContain('requise sur ce marché'); expect(g.innerHTML).toContain('data-state="error"');
  });
});

describe('RM07 : politique de caisse du marché', () => {
  const pol = (o = {}) => ({ status: 200, data: { policy: { cash_enabled: true, confirmation_mode: 'SINGLE', custody_max_days: null, ...o } } });
  test('sans cash_control.policy.manage ou marché ALL : rien, aucun appel', async () => {
    const n = net(() => pol());
    for (const [c, m] of [[caps('KM', ['finance.read']), 'KM'], [caps('KM', ['cash_control.policy.manage']), 'ALL'], [caps('CM', ['cash_control.policy.manage']), 'KM']]) { const h = host(); expect(await C.mount({ host: h, fetchFn: n.fetchFn, caps: c, market: m })).toBeNull(); expect(h.innerHTML).toBe(''); }
    expect(n.calls).toHaveLength(0);
  });
  test('lecture impossible : message, aucun formulaire', async () => {
    const h = host(); await C.mount({ host: h, fetchFn: net(() => ({ status: 503, data: { error: 'Indisponible' } })).fetchFn, caps: caps('KM', ['cash_control.policy.manage']), market: 'KM' });
    expect(h.innerHTML).toContain('data-rm-error'); expect(h.innerHTML).not.toContain('data-rm-cash-form');
  });
  test('enregistrement : PUT sur la route du marché, relecture concordante', async () => {
    const h = host(); let state = { cash_enabled: true, confirmation_mode: 'SINGLE' };
    const n = net((u, m, calls) => { if (m === 'PUT') { state = { cash_enabled: false, confirmation_mode: 'DUAL_ALWAYS', custody_max_days: 7 }; return { status: 200, data: { success: true } }; } return pol(state); });
    await C.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['finance.read', 'cash_control.policy.manage']), market: 'KM' });
    await h.handlers.submit({ target: form('[data-rm-cash-form]', { cash_enabled: 'false', confirmation_mode: 'DUAL_ALWAYS', custody_max_days: '7', custody_default: false }), preventDefault() {} }); await flush();
    expect(n.calls.find(c => c.method === 'PUT')).toMatchObject({ url: '/api/market-delegation/markets/KM/cash-control-policy', body: { cash_enabled: false, confirmation_mode: 'DUAL_ALWAYS', custody_max_days: 7 } });
    expect(h.innerHTML).toContain('enregistrée et relue');
  });
  test('délai invalide refusé sans appel ; refus serveur et relecture discordante : pas de faux succès', async () => {
    const h = host(); const n = net((u, m) => (m === 'PUT' ? { status: 422, data: { error: 'Délai de garde supérieur à la limite centrale (30 jours).' } } : pol()));
    await C.mount({ host: h, fetchFn: n.fetchFn, caps: caps('KM', ['cash_control.policy.manage']), market: 'KM' });
    await h.handlers.submit({ target: form('[data-rm-cash-form]', { cash_enabled: 'true', confirmation_mode: 'SINGLE', custody_max_days: '0', custody_default: false }), preventDefault() {} }); await flush();
    expect(n.calls.some(c => c.method === 'PUT')).toBe(false); expect(h.innerHTML).toContain('entre 1 et 365');
    await h.handlers.submit({ target: form('[data-rm-cash-form]', { cash_enabled: 'true', confirmation_mode: 'SINGLE', custody_max_days: '90', custody_default: false }), preventDefault() {} }); await flush();
    expect(h.innerHTML).toContain('limite centrale'); expect(h.innerHTML).toContain('data-state="error"');
    const g = host(); await C.mount({ host: g, fetchFn: net((u, m) => (m === 'PUT' ? { status: 200, data: {} } : pol())).fetchFn, caps: caps('KM', ['cash_control.policy.manage']), market: 'KM' });
    await g.handlers.submit({ target: form('[data-rm-cash-form]', { cash_enabled: 'false', confirmation_mode: 'SINGLE', custody_max_days: '', custody_default: false }), preventDefault() {} }); await flush();
    expect(g.innerHTML).toContain('ne la confirme pas'); expect(g.innerHTML).toContain('data-state="error"');
  });
});
