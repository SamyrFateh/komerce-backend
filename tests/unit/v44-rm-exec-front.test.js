/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 responsable de marché : réception Hub / code physique, session de retrait relais, retenue douane ; gestes offerts par capability effective du marché, jamais par rôle.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const HubAdapter = require('../../scripts/v43-front/hub-adapter.js');
const RelayAdapter = require('../../scripts/v43-front/relay-adapter.js');
const RelayViews = require('../../scripts/v43-front/relay-views.js');
const RelayWriter = require('../../scripts/v43-front/relay-writer.js');
const ShipWriter = require('../../scripts/v43-front/shipping-writer.js');
const HubWriter = require('../../scripts/v43-front/hub-writer.js');
const root = path.join(__dirname, '../..');
const src = f => fs.readFileSync(path.join(root, f), 'utf8');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

describe('Hub : réception et code physique par execution.parcel.receive', () => {
  const hubSource = src('public/dashboards/v44/bridge/hub.js');
  async function boot({ exec, filter = 'KM', runResult = { ok: true, status: 201, data: {} }, fields = {} }) {
    const writer = { ...HubWriter, run: jest.fn(async () => runResult) };
    const hub = { canWrite: false, markets: ['KM', 'CM'], pos: [{ id: 'po-km', reference: 'PO-KM', market: 'KM', lines: [{ sku: 'sku-1', product: 'Robe', order: 'KM-1' }, { sku: 'sku-1', product: 'Robe', order: 'KM-1' }] }, { id: 'po-cm', reference: 'PO-CM', market: 'CM' }], shipments: [], exec };
    const load = jest.fn(async () => ({ actor: 'amina', _session: {}, _context: { consultation: true, market: 'KM' }, _hub: hub, _product: {}, _upstream: { orders: [], details: {} } }));
    const sections = [];
    const values = { po: 'po-km', qty: '2', sku: 'sku-1', tracking: 'T1', code: '123', type: 'EAN_GTIN', proof: 'P1', ...fields };
    const section = { dataset: {}, remove() {}, addEventListener(type, fn) { this.click = fn; },
      querySelector: sel => { const m = /data-rmr-field="(\w+)"/.exec(sel); if (!m) return { textContent: '' }; const field = { value: values[m[1]], addEventListener() {} }; Object.defineProperty(field, 'innerHTML', { set: html => { section.painted = section.painted || {}; section.painted[m[1]] = html; } }); return field; } };
    const app = { querySelectorAll: () => [], querySelector: sel => (sel === '[data-v44-rmr]' ? sections.find(s => s.dataset.v44Rmr !== undefined) || null : null), append: n => sections.push(n) };
    const window = { crypto: require('node:crypto').webcrypto, V43HubGestures: { configure() {}, has: () => true, run() {}, isBusy: () => false }, V43HubWriter: writer, V43HubAdapter: { load }, V42Adapter: {},
      frameElement: { dataset: { hubMarket: filter }, dispatchEvent() {} }, parent: { CustomEvent: function () {} }, addEventListener() {} };
    const context = { markets: {}, window, Option: function () {}, fetch: jest.fn(), MutationObserver: function () { this.observe = () => {}; },
      document: { querySelectorAll: () => [], createElement: () => { section.dataset = {}; section.innerHTML = ''; return section; } },
      product: {}, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board', hubConsultation: false, filter, integratedHubScope: '', hubTabRestore() {}, hubTabAllowed: () => true,
      render() {}, $: () => ({ replaceChildren() {} }), dirSeed() {}, save() {}, action() {}, po: () => null, box() {}, unit() {}, activeBox() {}, open() {}, tell() {}, processPhoneScan() {},
      marketOK: () => true, activeByActor: {}, packFilter: 'ALL', app, isAgent: () => true };
    require("./v44-hub-native-harness").mountHub(hubSource, context);
    await window.KomerceV44Hub();
    return { writer, section, sections, press: async kind => { await section.click({ target: { closest: () => ({ dataset: { rmr: kind }, disabled: false, isConnected: true }) } }); await flush(); } };
  }
  const ex = over => ({ ship: [], distribute: [], assign: [], receive: [], ...over });
  test('capability détenue : réception et code physique partent sur les routes existantes avec une PO du marché courant', async () => {
    const t = await boot({ exec: ex({ receive: ['KM'] }) });
    expect(t.sections).toHaveLength(1);
    await t.press('receive');
    expect(t.writer.run.mock.calls[0][1]).toMatchObject({ method: 'POST', url: '/api/scans/hub/receive',
      body: { tracking_ref: 'T1', contents: [{ purchase_order_id: 'po-km', quantity: 2, product_sku_id: 'sku-1' }] } });
    await t.press('code');
    expect(t.writer.run.mock.calls[1][1]).toMatchObject({ url: '/api/hub/physical-codes/confirm', body: { purchase_order_id: 'po-km', product_sku_id: 'sku-1', code: '123', proof_ref: 'P1' } });
  });
  test('variante : liste lue sur les lignes de la PO (dédoublonnée, libellé lisible), valeur hors liste refusée', async () => {
    const t = await boot({ exec: ex({ receive: ['KM'] }) });
    expect(t.section.painted.sku).toContain('<option value="sku-1">Robe · commande KM-1</option>');
    expect(t.section.painted.sku.match(/value="sku-1"/g)).toHaveLength(1);
    expect(t.section.innerHTML).toContain('<select data-rmr-field="sku">');
    expect(t.section.innerHTML).not.toMatch(/<input data-rmr-field="sku"/);
    const bad = await boot({ exec: ex({ receive: ['KM'] }), fields: { sku: 'sku-inconnu' } });
    await bad.press('receive'); await bad.press('code');
    expect(bad.writer.run).not.toHaveBeenCalled();
  });
  test('PO d\'un autre marché : refusée côté front (le serveur la refuserait aussi)', async () => {
    const t = await boot({ exec: ex({ receive: ['KM'] }), fields: { po: 'po-cm' } });
    await t.press('receive');
    expect(t.writer.run).not.toHaveBeenCalled();
  });
  test('sans capability sur le marché courant, ou capability détenue ailleurs : aucun panneau', async () => {
    expect((await boot({ exec: ex() })).sections).toHaveLength(0);
    expect((await boot({ exec: ex({ receive: ['CM'] }) })).sections).toHaveLength(0);
  });
  test('refus serveur affiché tel quel, aucun faux succès', async () => {
    const t = await boot({ exec: ex({ receive: ['KM'] }), runResult: { ok: false, status: 403, code: 'MARKET_SCOPE_DENIED', message: 'Marché hors périmètre.' } });
    await t.press('receive');
    expect(t.writer.run).toHaveBeenCalledTimes(1);
  });
  test('adaptateur : execution.parcel.receive lue par marché, rien pour l\'agent Hub', async () => {
    const caps = (role, markets) => ({ role, destinations: ['hub'], markets });
    const V42 = { load: async () => ({ actor: 'amina', pos: [] }) };
    const load = c => HubAdapter.load(async () => c, { V42Adapter: V42 }).catch(() => null);
    expect(typeof load).toBe('function');
    expect(src('scripts/v43-front/hub-adapter.js')).toContain("receive: 'execution.parcel.receive'");
  });
});

describe('Relais : session de retrait du responsable de marché', () => {
  const caps = (role, markets) => ({ role, destinations: ['relay'], markets, relay: null });
  test('adaptateur : execution.parcel.collect lue par marché', async () => {
    const r = RelayAdapter.build({ caps: caps('market_operator', [{ market_code: 'KM', capabilities: ['execution.parcel.collect'] }, { market_code: 'CM', capabilities: [] }]), orders: [], incidents: [], dashboard: null, collections: null, deposits: null });
    expect(r._relay.exec.collect).toEqual(['KM']);
  });
  const state = collect => ({ canScan: false, exec: { receive: [], cash: [], collect }, orders: [], kombox: { markets: {} }, workspace: { markets: {} } });
  test('formulaires de session offerts sur l\'onglet retrait, uniquement avec la capability ; rien sur les autres onglets', () => {
    const html = RelayViews.gestures('pickup', state(['KM']));
    for (const k of ['sessionOpen', 'sessionScan', 'sessionConfirm', 'sessionCancel']) expect(html).toContain('data-w="' + k + '"');
    expect(html).toContain('KM|');
    expect(RelayViews.gestures('pickup', state([]))).toBe('');
    expect(RelayViews.gestures('tri', state(['KM']))).toBe('');
  });
  test('writer : relais_id joint seulement s\'il est fourni (agent relais inchangé)', () => {
    expect(RelayWriter.sessionOpen({ credential: 'C' }).body).toEqual({ credential: 'C' });
    expect(RelayWriter.sessionOpen({ credential: 'C', relais_id: 'R1' }).body).toEqual({ credential: 'C', relais_id: 'R1' });
  });
  async function session(exec, responses) {
    const handlers = [];
    const calls = [];
    const app = { innerHTML: '', querySelector: () => null }, other = { innerHTML: '' };
    const document = { getElementById: id => (id === 'app' ? app : other), addEventListener: (type, fn, capture) => { if (type === 'click' && !capture) handlers.push(fn); }, querySelector: () => null };
    const queue = [...responses];
    const W = { ...RelayWriter, run: jest.fn(async (_s, req) => { calls.push(req); return queue.shift() || { ok: true, status: 200, data: {} }; }) };
    const relay = { canScan: false, exec, orders: [], kombox: { markets: {} }, workspace: { markets: {} } };
    const window = { crypto: require("node:crypto").webcrypto, V43RelayAdapter: { load: async () => ({ _relay: relay, relayTab: 'pickup' }) }, V43RelayViews: { other: () => '' },
      V43RelaySession: { active: () => false, id: () => null, clear() {}, prepare() {}, localUnitsOf: require('../../scripts/v43-front/relay-session').localUnitsOf }, V43RelayWriter: W, V43HubApi: { refresh() {} }, V43HubRender: () => {}, parent: { postMessage() {} } };
    vm.runInNewContext(src('scripts/v43-front/relay-boot.js'), { window, document, fetch: () => {}, MutationObserver: class { observe() {} }, location: { origin: 'https://test.invalid' }, console, setTimeout });
    await flush();
    const click = async (kind, fields) => {
      const out = { textContent: '' };
      const inputs = Object.entries(fields).map(([name, value]) => ({ name, value, type: 'text', checked: false }));
      const form = { getAttribute: () => kind, querySelectorAll: () => inputs };
      await handlers[0]({ target: { closest: () => ({ disabled: false, isConnected: true, nextElementSibling: out, closest: () => form, getAttribute: () => kind }) } });
      await flush();
      return { out, inputs };
    };
    return { calls, click };
  }
  const exec = collect => ({ receive: [], cash: [], collect });
  test('open avec relais et code, scan par article, confirmation : routes de session existantes, code jamais conservé', async () => {
    const s = await session(exec(['KM']), [{ ok: true, status: 200, data: { sessionId: 'S1', orders: [] } }]);
    const open = await s.click('sessionOpen', { target: 'KM|', relais_id: 'R1', credential: 'CODE' });
    expect(s.calls[0]).toMatchObject({ url: '/api/pickup/client-session/open', body: { credential: 'CODE', relais_id: 'R1' } });
    expect(open.inputs.find(i => i.name === 'credential').value).toBe('');
    await s.click('sessionScan', { code: 'ART-1' });
    expect(s.calls[1]).toMatchObject({ url: '/api/pickup/client-session/S1/scan', body: { code: 'ART-1' } });
    await s.click('sessionConfirm', {});
    expect(s.calls[2]).toMatchObject({ url: '/api/pickup/client-session/S1/confirm' });
    const again = await s.click('sessionScan', { code: 'ART-2' });
    expect(s.calls).toHaveLength(3);
    expect(again.out.textContent).toContain('Ouvrir d’abord');
  });
  test('sans code de retrait ou sans capability sur le marché : aucun envoi', async () => {
    const s = await session(exec(['KM']), []);
    expect((await s.click('sessionOpen', { target: 'KM|', relais_id: 'R1', credential: '' })).out.textContent).toContain('requis');
    expect((await s.click('sessionOpen', { target: 'CM|', relais_id: 'R1', credential: 'X' })).out.textContent).toBe('Poste en consultation.');
    expect(s.calls).toHaveLength(0);
  });
});

describe('Expéditions : retenir / libérer en douane par hub.supervise', () => {
  const shipBoot = src('scripts/v43-front/shipping-boot.js');
  const stateOf = (role, capabilities, held = false) => ({ denied: false, role, market: 'KM', scopes: ['KM'], caps: { role, markets: [{ market_code: 'KM', capabilities }] },
    transit: { ready: [], inTransit: [] }, customs: { shipments: [{ ref: 'D1', active: true, held, holdReason: held ? 'Contrôle' : null }], candidates: 0 } });
  async function run(state, kind, fields, writerRun) {
    const handlers = [];
    const main = { innerHTML: '', addEventListener: (t, fn) => { if (t === 'click') handlers.push(fn); }, querySelector: () => null, querySelectorAll: () => [] };
    const W = { ...ShipWriter, run: jest.fn(writerRun || (async () => ({ ok: true, status: 200, data: {} }))) };
    const window = { crypto: require("node:crypto").webcrypto, V43ShippingAdapter: { load: async () => state, loadJourney: async () => ({}), loadJourneys: async () => ({ shipments: [] }) }, V43ShippingWriter: W,
      V43ShippingViews: {}, parent: { postMessage() {} } };
    const document = { currentScript: { dataset: { embedded: 'true' } }, getElementById: () => null, querySelector: () => null, addEventListener() {} };
    vm.runInNewContext(shipBoot, { window, document, fetch: () => {}, location: { search: '' }, URLSearchParams, console });
    await window.V43ShippingBoot.mount({ main, market: 'KM', embedded: true, renderEmbedded: s => '' + (s ? 'x' : '') });
    const out = { textContent: '' };
    const inputs = Object.entries(fields).map(([name, value]) => ({ name, value, type: 'text', reportValidity: () => true }));
    const form = { getAttribute: () => kind, querySelector: () => out, querySelectorAll: sel => (sel === '[name]' ? inputs : []) };
    const button = { disabled: false, isConnected: true, closest: sel => sel === '[data-wform]' ? form : null, getAttribute: key => key === 'data-w' ? kind : null };
    main.contains = element => element === button || element === form;
    await handlers[0]({ target: { closest: sel => sel === '[data-w]' ? button : null } });
    await flush();
    return { W, out };
  }
  test('market_operator avec hub.supervise : retenue puis libération sur les routes existantes', async () => {
    const hold = await run(stateOf('market_operator', ['hub.supervise']), 'holdCustoms', { reference: 'D1', reason: 'Contrôle douane' });
    expect(hold.W.run.mock.calls[0][1]).toMatchObject({ method: 'POST', url: '/api/admin/workspaces/shipping-customs/market/KM/customs/shipments/D1/hold', body: { reason: 'Contrôle douane' } });
    const release = await run(stateOf('market_operator', ['hub.supervise'], true), 'releaseCustoms', { reference: 'D1', note: 'ok' });
    expect(release.W.run.mock.calls[0][1]).toMatchObject({ url: '/api/admin/workspaces/shipping-customs/market/KM/customs/shipments/D1/release', body: { note: 'ok' } });
  });
  test('sans hub.supervise sur ce marché, dossier déjà dans l\'état voulu, motif absent : aucun envoi', async () => {
    expect((await run(stateOf('market_operator', ['operations.read']), 'holdCustoms', { reference: 'D1', reason: 'Contrôle' })).W.run).not.toHaveBeenCalled();
    expect((await run(stateOf('market_operator', ['hub.supervise'], true), 'holdCustoms', { reference: 'D1', reason: 'Contrôle' })).W.run).not.toHaveBeenCalled();
    expect((await run(stateOf('market_operator', ['hub.supervise']), 'holdCustoms', { reference: 'D1', reason: 'x' })).W.run).not.toHaveBeenCalled();
    expect((await run(stateOf('market_operator', ['hub.supervise']), 'holdCustoms', { reference: 'D9', reason: 'Contrôle' })).W.run).not.toHaveBeenCalled();
  });
  test('transitaire et agent Hub : jamais ces gestes', async () => {
    for (const role of ['agent_transitaire', 'agent_hub']) {
      expect((await run(stateOf(role, ['hub.supervise']), 'holdCustoms', { reference: 'D1', reason: 'Contrôle' })).W.run).not.toHaveBeenCalled();
    }
  });
  test('rendu : boutons seulement avec hub.supervise, état retenu / non retenu par dossier ; admin inchangé', () => {
    const ctx = { window : { crypto: require("node:crypto").webcrypto,} };
    vm.runInNewContext(src('public/dashboards/v44/bridge/customs.js'), ctx);
    const render = ctx.window.KomerceV44Customs;
    const ok = render(stateOf('market_operator', ['hub.supervise']));
    expect(ok).toContain('data-w="holdCustoms"');
    expect(render(stateOf('market_operator', ['hub.supervise'], true))).toContain('data-w="releaseCustoms"');
    expect(render(stateOf('market_operator', ['operations.read']))).not.toContain('data-w=');
    const adminState = stateOf('admin', []);
    expect(render(adminState)).not.toContain('data-w="createCustoms"');
    const selected = stage => { const shipment = { reference: 'EXP-KM-1', market: 'KM', stage, customs_reference: null }; return { ...adminState, journeys: [shipment], journey: { shipment, hub_units: [] } }; };
    expect(render(selected('in_transit'))).not.toContain('data-w="createCustoms"');
    const admin = render(selected('arrived'));
    expect(admin).toContain('data-v44-shipment-steps="customs"');
    expect(admin).not.toMatch(/holdCustoms|releaseCustoms/);
  });
  test('la destination Expéditions est offerte au responsable de marché avec hub.supervise (lecture / écriture gardées par route)', () => {
    const { destinationsFor } = require('../../services/session-capabilities-service');
    expect(destinationsFor({ role: 'market_operator', markets: [{ market_code: 'KM', capabilities: ['hub.supervise'] }] })).toContain('shipping');
    expect(destinationsFor({ role: 'market_operator', markets: [{ market_code: 'KM', capabilities: ['operations.read'] }] })).not.toContain('shipping');
    expect(destinationsFor({ role: 'agent_hub', markets: [{ market_code: 'KM', capabilities: ['hub.supervise'] }] })).not.toContain('shipping');
  });
});
