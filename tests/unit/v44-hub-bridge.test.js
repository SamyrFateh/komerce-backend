/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief The V44 embedded Hub delegates writes to the existing Hub adapters.
 */
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/hub.js'), 'utf8');

test.each([true, false])('native Hub dispatch applies the live session rights (writer=%s)', async canWrite => {
  const gestures = { configure: jest.fn(), has: jest.fn(name => ['engage', 'v11-pay', 'receive-quality', 'receive-legacy', 'shipment-open', 'article-issue', 'article-check'].includes(name)), run: jest.fn() };
  const writer = { printUrl: jest.fn((m, kind, id) => '/api/admin/workspaces/operations/market/' + m + '/labels/' + kind + '/' + id + '/print') };
  const adapter42 = {};
  const load = jest.fn(async () => ({
    actor: 'amina',
    _session: {},
    _context: { consultation: !canWrite, market: 'KM' },
    _hub: { canWrite, markets: ['KM'], pos: [{ market: 'KM', id: 'real-po-uuid', reference: 'PO-1' }] },
    _product: { sku: ['Actual product'] },
    _upstream: { orders: [], details: {} },
  }));
  const window = { crypto: require("node:crypto").webcrypto,
    V43HubGestures: gestures, V43HubWriter: writer, V43HubAdapter: { load }, V42Adapter: adapter42,
    frameElement: { dataset: { hubMarket: 'KM' }, dispatchEvent: jest.fn() },
    parent: { CustomEvent: function (type, options) { Object.assign(this, { type }, options); } }, addEventListener: jest.fn(),
  };
  const nativeAction = jest.fn();
  const control = { replaceChildren: jest.fn() };
  const context = { markets: {}, isAgent: () => false, isDir: () => true,
    window, Option: function () {}, fetch: jest.fn(), document: { querySelectorAll: () => [] },
    product: { fixture: [] }, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board',
    hubConsultation: false, filter: 'ALL', integratedHubScope: '', hubTabRestore: jest.fn(),
    hubTabAllowed: () => true, render: jest.fn(), $: () => control, dirSeed: jest.fn(), save: jest.fn(),
    action: nativeAction, po: () => ({ market: 'KM' }), box: jest.fn(), unit: jest.fn(), activeBox: jest.fn(),
    open: jest.fn(), tell: jest.fn(), processPhoneScan: jest.fn(), marketOK: market => market === 'KM',
    activeByActor: {}, packFilter: 'ALL',
  };
  if (!context.app) context.app = { dataset: {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  require("./v44-hub-native-harness").mountHub(source, context);
  await window.KomerceV44Hub();
  expect(load.mock.calls[0][1]).toBe(adapter42);
  expect(context.product).toEqual({ sku: ['Actual product'] });
  expect(context.render).toHaveBeenCalledTimes(1);
  expect(control.disabled).toBe(true);
  context.action('hub-tab-focus', 'PO-1');
  expect(nativeAction).toHaveBeenCalledWith('hub-tab-focus', 'PO-1', undefined);
  context.view = 'PO-1';
  const proofField = { value: 'Justificatif du dossier actif' };
  const purchase = { isConnected: true, querySelector: jest.fn(() => proofField) };
  const purchaseButton = { closest: selector => selector === '[data-r1="purchase"]' ? purchase : null };
  context.action('engage', 'PO-1', purchaseButton);
  expect(gestures.run).toHaveBeenCalledTimes(canWrite ? 1 : 0);
  const target = '9056224a-b533-4246-8cb6-20cf9a5274b2';
  const printButton = value => ({ dataset: { print: 'boxes' }, closest: () => ({ querySelector: () => ({ value }) }) });
  context.action('aux-print', '', printButton('KM|' + target));
  expect(window.frameElement.dispatchEvent).toHaveBeenCalledTimes(canWrite ? 1 : 0);
  if (canWrite) expect(window.frameElement.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
    type: 'v44-hub-print', bubbles: true, detail: '/api/admin/workspaces/operations/market/KM/labels/boxes/' + target + '/print',
  }));
  context.action('aux-print', '', printButton('CM|' + target));
  expect(window.frameElement.dispatchEvent).toHaveBeenCalledTimes(canWrite ? 1 : 0);
  if (canWrite) {
    expect(gestures.run.mock.calls.at(-1)[3].$('#proof')).toBe(proofField);
    context.action('v11-pay', 'PO-1', purchaseButton);
    expect(gestures.run.mock.calls.at(-1)[3].$('#v11PayProof')).toBe(proofField);
    context.action('v11-pay', 'PO-2', purchaseButton);
    expect(gestures.run).toHaveBeenCalledTimes(2);
    const receipt = { market: 'KM', id: 'real-po-uuid', payload: { reference: 'SCAN1' } };
    context.action('receive-quality', 'PO-1', { closest: selector => selector === '[data-r1="receipt"]' ? { isConnected: true, r1Context: () => receipt } : null });
    expect(gestures.run.mock.calls.at(-1)[3].receipt).toBe(receipt);
    context.action('receive-legacy', 'PO-1', { closest: selector => selector === '[data-r1="receipt"]' ? { isConnected: true, r1Context: () => receipt } : null });
    expect(gestures.run.mock.calls.at(-1)).toEqual(['receive-legacy', 'PO-1', expect.anything(), expect.objectContaining({ receipt })]);
    const departure = { market: 'KM', reference: 'EXP-1', code: 'QR-1', current: () => true };
    context.action('shipment-open', '', { closest: () => ({ r1Departure: () => departure }) });
    expect(gestures.run.mock.calls.at(-1)[3].departure).toBe(departure);
    context.view = 'PO-1';
    const scan = { value: 'QR-1' };
    const labels = { isConnected: true, querySelector: () => scan };
    const allocation = '71d47f7e-96a8-4d3a-9b6a-a9e6e1111aae';
    const articleButton = { dataset: { allocation }, closest: selector => selector === '[data-r1="labels"]' ? labels : null };
    context.action('article-issue', 'PO-1', articleButton);
    const call = gestures.run.mock.calls.at(-1);
    expect(call.slice(0, 3)).toEqual(['article-issue', allocation, articleButton]);
    expect(call[3].labelWork).toEqual(expect.objectContaining({ poRef: 'PO-1', poId: 'real-po-uuid', market: 'KM' }));
    expect(call[3].labelWork.current()).toBe(true);
    context.view = 'PO-2';
    expect(call[3].labelWork.current()).toBe(false);
    context.view = 'PO-1';
    scan.value = 'QR-2';
    expect(call[3].labelWork.current()).toBe(false);
    scan.value = 'QR-1';
    labels.isConnected = false;
    expect(call[3].labelWork.current()).toBe(false);
    labels.isConnected = true;
    const checkButton = { dataset: {}, closest: articleButton.closest };
    context.action('article-check', 'PO-1', checkButton);
    const verify = gestures.run.mock.calls.at(-1);
    expect(verify.slice(0, 3)).toEqual(['article-check', '', checkButton]);
    expect(verify[3].labelWork.current()).toBe(true);
  }
  const deps = gestures.configure.mock.calls[0][0];
  expect(deps.W).toBe(writer);
  await deps.reread();
  expect(load).toHaveBeenCalledTimes(2);
  deps.invalidate();
  expect(deps.otherBusy()).toBe(true);
});

test.each([
  { flag: false, eligibility: null, calls: ['supply', 'receivable'], action: 'receive-legacy' },
  { flag: true, eligibility: { ok: true, data: { eligible: false } }, calls: ['supply', 'checks', 'receivable'], action: 'receive-legacy' },
  { flag: true, eligibility: { ok: true, data: { eligible: true } }, calls: ['supply', 'checks'], action: 'receive-quality' },
  { flag: true, eligibility: { ok: false, status: 403, code: 'DENIED', message: 'Refus serveur' }, calls: ['supply', 'checks'], error: 'DENIED · Refus serveur' },
  { flag: undefined, eligibility: null, calls: ['supply'], error: 'Disponibilité du contrôle qualité non disponible.' },
])('receipt selects the server-authorized contract: $action $error', async ({ flag, eligibility, calls, action: expectedAction, error }) => {
  const sku = '58fad274-8c09-4055-8a04-1e4eebd389ec';
  const poId = '030d87e1-ff8d-499d-9242-1def598a659c';
  const rows = [{ sku, product: 'Article réel', quantity: 1 }];
  const submit = { dataset: {}, disabled: false };
  const status = { setAttribute: jest.fn(), textContent: '' };
  const panel = { dataset: {}, isConnected: true, replaceChildren: jest.fn(), addEventListener: jest.fn(),
    querySelector: selector => selector === '[data-quality-submit]' ? submit : null };
  const W = {
    readSupply: jest.fn(() => 'supply'), readReceiptChecks: jest.fn(() => 'checks'), readReceivable: jest.fn(() => 'receivable'),
    run: jest.fn(async (_, request) => ({
      supply: { ok: true, data: { market: { code: 'KM' }, supplier_quality_v3_enabled: flag } },
      checks: eligibility,
      receivable: { ok: true, data: { purchase_orders: [{ purchase_order_id: poId, lines: [{ product_sku_id: sku, product_name: 'Article réel', remaining_quantity: 1 }] }] } }
    })[request]),
  };
  const V = { receiptRows: jest.fn(() => rows), receiptPanel: jest.fn(() => '<button data-quality-submit></button>') };
  const state = {
    actor: 'amina', _session: {}, _context: { consultation: false, market: 'KM' },
    _hub: { canWrite: true, markets: ['KM'], pos: [{ id: poId, reference: 'PO-030D', market: 'KM' }] },
    _product: {}, _upstream: { orders: [], details: {} },
  };
  let mount;
  const control = { replaceChildren: jest.fn() };
  const context = { markets: {}, isAgent: () => false, isDir: () => true,
    window : { crypto: require("node:crypto").webcrypto, V43HubGestures: { configure: jest.fn() }, V43HubWriter: W, V43HubViews: V,
      V43HubAdapter: { load: async () => state }, V42Adapter: {},
      frameElement: { dataset: { hubMarket: 'KM' } }, addEventListener: jest.fn() },
    MutationObserver: function (callback) { mount = callback; this.observe = jest.fn(); },
    Option: function () {}, fetch: jest.fn(),
    document: { querySelectorAll: () => [], createElement: () => status },
    app: { addEventListener: jest.fn(), querySelectorAll: () => [],
      querySelector: selector => selector === '.receipt-work' ? panel : selector === '[data-r1-aux]' ? { remove: jest.fn() } : null },
    product: {}, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board',
    hubConsultation: false, filter: 'ALL', integratedHubScope: '', hubTabRestore: jest.fn(),
    hubTabAllowed: () => true, render: jest.fn(), $: () => control, dirSeed: jest.fn(), save: jest.fn(),
    action: jest.fn(), po: jest.fn(), box: jest.fn(), unit: jest.fn(), activeBox: jest.fn(),
    open: jest.fn(), tell: jest.fn(), processPhoneScan: jest.fn(), marketOK: market => market === 'KM',
    activeByActor: {}, packFilter: 'ALL',
  };
  if (!context.app) context.app = { dataset: {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  require("./v44-hub-native-harness").mountHub(source, context);
  await context.window.KomerceV44Hub();
  context.view = 'PO-030D';
  mount();
  await new Promise(resolve => setImmediate(resolve));
  expect(W.run.mock.calls.map(call => call[1])).toEqual(calls);
  if (error) {
    expect(status.textContent).toBe(error);
    expect(V.receiptPanel).not.toHaveBeenCalled();
    expect(panel.r1Context).toBeUndefined();
  } else {
    expect(V.receiptPanel).toHaveBeenCalledWith(rows);
    expect(submit.dataset).toEqual({ do: expectedAction, id: 'PO-030D' });
    expect(typeof panel.r1Context).toBe('function');
    expect(submit.disabled).toBe(true);
  }
});

test('the Hub handover link carries the displayed market and shipment to V44', () => {
  expect(source).toContain('new URLSearchParams({ shippingMarket: market, shipment: selected })');
});

test('Hub preparation uses only the selected order, rechecks scope and opens the relit draft', async () => {
  const order = '030d87e1-ff8d-499d-9242-1def598a659c';
  const foreign = '030d87e2-ff8d-499d-9242-1def598a659c';
  const line = '030d87e3-ff8d-499d-9242-1def598a659c';
  const foreignLine = '030d87e4-ff8d-499d-9242-1def598a659c';
  const poId = '030d87e5-ff8d-499d-9242-1def598a659c';
  const supplier = '030d87e6-ff8d-499d-9242-1def598a659c';
  const candidate = (id, orderId) => ({
    line_id: id, order_id: orderId, order_reference: orderId, purchase_order_id: null,
    market_code: 'KM', groupable: true, cancelled: false,
  });
  const selected = candidate(line, order);
  const group = { supplier_id: supplier, procurement_hub_ref: 'ANJOUAN', market_code: 'KM',
    lines: [selected, candidate(foreignLine, foreign)] };
  const draft = { id: poId, status: 'draft', supplier_id: supplier, procurement_hub_ref: 'ANJOUAN' };
  const mockFetch = jest.fn(async url => ({
    ok: true, json: async () => url.endsWith('/open-lines')
      ? { groups: [group, { ...group, market_code: 'CM' }] }
      : { purchase_order: draft, lines: [selected] },
  }));
  function node(tag = "div") {
    const attrs = new Map();
    const n = { tagName: tag.toUpperCase(), dataset: {}, isConnected: true, children: [], events: {},
      append(...children) { this.children.push(...children); },
      prepend(...children) { this.children.unshift(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(k,v) { attrs.set(k,String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(name, callback) { this.events[name] = callback; },
      contains(child) { return this === child || this.children.some(c => c.contains?.(child)); },
      querySelectorAll(selector) {
        const matches = (el,part) => {
          const tag = part.match(/^[a-z]+/i); if(tag && el.tagName !== tag[0].toUpperCase()) return false;
          const attr = part.match(/\[data-([\w-]+)(?:="([^"]*)")?\]/);
          if(attr) { const key = attr[1].replace(/-([a-z])/g,(_,c)=>c.toUpperCase()); return Object.hasOwn(el.dataset,key) && (attr[2] === undefined || el.dataset[key] === attr[2]); }
          return part.startsWith(".") ? String(el.className || "").split(" ").includes(part.slice(1)) : !!tag;
        };
        const walk = el => el.children.flatMap(c => [c,...walk(c)]);
        const parts = selector.split(" ");
        let found = [this]; for(const part of parts) found = found.flatMap(el => walk(el).filter(c => matches(c,part))); return found;
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
      focus() {}
    };
    const classes = () => new Set(String(n.className || "").split(/\s+/).filter(Boolean));
    const update = fn => { const c = classes(); const result = fn(c); n.className = [...c].join(" "); return result; };
    n.classList = {
      contains: k => classes().has(k),
      add: (...keys) => update(c => keys.forEach(k => c.add(k))),
      remove: (...keys) => update(c => keys.forEach(k => c.delete(k))),
      toggle: (k, force) => update(c => { const on = force === undefined ? !c.has(k) : Boolean(force); if(on)c.add(k);else c.delete(k);return on; })
    };
    return n;
  }
  let panel;
  const app = node("main");
  app.ownerDocument = { createElement: node };
  const aux = node(); aux.dataset.r1Aux = ""; app.append(aux);
  app.prepend = element => { panel = element; app.children.unshift(element); };
  const writer = { preparePo: jest.fn(body => body), run: jest.fn(async () => ({ ok: true, data: { purchase_order: draft } })) };
  const adapter = { load: jest.fn(async () => ({
    actor: 'amina', _session: {}, _context: { consultation: false, market: 'KM' },
    _hub: { canWrite: true, rights: { po: true }, markets: ['KM'],
      pos: [{ id: poId, reference: 'PO-1', market: 'KM' }] },
    _product: {}, _upstream: { orders: [], details: {} },
  })) };
  const open = jest.fn();
  const context = { markets: {}, isAgent: () => false, isDir: () => true,
    window : { crypto: require("node:crypto").webcrypto, V43HubGestures: { configure: jest.fn(), isBusy: () => false }, V43HubWriter: writer,
      V43HubViews: {}, V43HubAdapter: adapter, frameElement: { dataset: { hubMarket: 'KM' } }, addEventListener() {} },
    MutationObserver: function () { this.observe = jest.fn(); },
    Option: function () {}, fetch: mockFetch, document: { createElement: node, querySelectorAll: () => [] },
    app, product: {}, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board',
    hubConsultation: false, filter: 'ALL', integratedHubScope: '', hubTabRestore() {}, hubTabAllowed: () => true,
    render() {}, $: () => node(), dirSeed() {}, save() {}, action() {}, open, tell: jest.fn(),
    processPhoneScan() {}, marketOK: market => market === 'KM', activeByActor: {}, packFilter: 'ALL',
  };
  if (!context.app) context.app = { dataset: {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  require("./v44-hub-native-harness").mountHub(source, context);
  await context.window.KomerceV44Hub();
  panel.open = true;
  await panel.events.toggle();
  const cards = panel.querySelectorAll("[data-v44-prepare-select]");
  expect(cards).toHaveLength(2);
  expect(panel.querySelector("[data-v44-prepare-order]")).toBeNull();
  const card = cards.find(c => c.dataset.v44PrepareSelect === order);
  expect(card).toBeDefined();
  card.events.click();
  const button = panel.querySelector("[data-v44-prepare-order]");
  expect(button).not.toBeNull();
  expect(button.dataset.v44PrepareOrder).toBe(order);
  button.events.click();
  button.events.click();
  await new Promise(resolve => setImmediate(resolve));
  expect(writer.preparePo.mock.calls).toEqual([[{
    supplier_id: supplier, procurement_hub_ref: 'ANJOUAN', line_ids: [line],
  }]]);
  expect(writer.run).toHaveBeenCalledTimes(1);
  expect(mockFetch.mock.calls.map(call => call[0])).toEqual([
    '/api/purchasing/open-lines', '/api/purchasing/open-lines', '/api/purchasing/po/' + poId,
  ]);
  expect(open).toHaveBeenCalledWith('PO-1');
});

test('unpriced manual PO reuses canonical multi-vendor purchase form in V44 and preserves active dossier binding', async () => {
  const id = '030d87e1-ff8d-499d-9242-1def598a659c';
  const line = '030d87e2-ff8d-499d-9242-1def598a659c';
  const po = { id, status: 'notified', trigger_mode: 'manual', sent_at: null };
  const detail = { purchase_order: po, lines: [{ line_id: line, market_code: 'KM', quantity: 3,
    cancelled: false, confirmed_quantity: null, expected_unit_price: null, supplier_currency: null,
    simulation_scope: 'G6-BUYER' }], g6_recipe: { eligible: true } };
  const node = () => ({ dataset: {}, isConnected: true, children: [], setAttribute() {},
    replaceChildren(...children) { this.children = children; }, querySelector() { return null; } });
  const panel = node();
  const writer = { run: jest.fn(async () => ({ ok: true, data: {} })) };
  const form = jest.fn();
  const load = jest.fn(async () => ({
    actor: 'amina', _session: {}, _context: { consultation: false, market: 'KM' },
    _hub: { canWrite: true, rights: { po: true }, markets: ['KM'],
      pos: [{ id, reference: 'PO-1', market: 'KM', status: 'notified' }] },
    _product: {}, _upstream: { orders: [], details: {} },
  }));
  let mount;
  const app = { addEventListener() {}, querySelectorAll: () => [], querySelector: selector =>
    selector === '.v12work, [data-r1="purchase"]' ? panel : ['[data-r1-aux]', '[data-v44-purchase-preparation]'].includes(selector) ? { remove: jest.fn() } : null };
  const context = { markets: {}, isAgent: () => false, isDir: () => true,
    window : { crypto: require("node:crypto").webcrypto, V43HubGestures: { configure: jest.fn(), isBusy: () => false }, V43HubWriter: writer,
      V43HubViews: { purchaseActions: () => '' }, V43HubAdapter: { load }, V42Adapter: {},
      KomerceCanonicalPurchasingWorkspace: { renderConfirmForm: form },
      frameElement: { dataset: { hubMarket: 'KM' } }, addEventListener() {} },
    MutationObserver: function (callback) { mount = callback; this.observe = jest.fn(); },
    Option: function () {}, fetch: jest.fn(async () => ({ ok: true, json: async () => detail })),
    document: { createElement: node, querySelectorAll: () => [] }, app,
    product: {}, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board',
    hubConsultation: false, filter: 'ALL', integratedHubScope: '', hubTabRestore() {}, hubTabAllowed: () => true,
    render() {}, $: () => node(), dirSeed() {}, save() {}, action() {}, open() {}, tell: jest.fn(),
    processPhoneScan() {}, marketOK: m => m === 'KM', activeByActor: {}, packFilter: 'ALL',
  };
  if (!context.app) context.app = { dataset: {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  require("./v44-hub-native-harness").mountHub(source, context);
  await context.window.KomerceV44Hub();
  context.po = ref => ref === 'PO-1' ? { ...po, market: 'KM', reference: 'PO-1', stage: 'purchase' } : null;
  context.rem = () => 3;
  context.view = 'PO-1'; mount();
  await new Promise(resolve => setImmediate(resolve));
  expect(form).toHaveBeenCalledTimes(1);
  expect(form.mock.calls[0][2]).toBe(po);
  expect(form.mock.calls[0][3]).toBe(detail.lines);
  const c = form.mock.calls[0][4], button = { isConnected: true, disabled: true };
  expect(c.embedded).toBe(true);
  const spec = { url: '/api/purchasing/po/' + id + '/confirm', body: { simulated: true,
    lines: [{ purchase_line_id: line, confirmed_quantity: 3 }] } };
  context.view = 'PO-2';
  await c.act(button, 'confirm', spec);
  expect(writer.run).not.toHaveBeenCalled();
  context.view = 'PO-1';
  await c.act(button, 'confirm', { ...spec, body: { ...spec.body, simulated: false } });
  expect(writer.run).not.toHaveBeenCalled();
  await c.act(button, 'confirm', spec);
  expect(writer.run).toHaveBeenCalledTimes(1);
  expect(writer.run.mock.calls[0][1].body).toBe(spec.body);
});

// P17_TIMER_LIFECYCLE
beforeEach(() => jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick"] }));
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('Hub Kanban and historical views cannot retain an operational scanner; packing remains available',()=>{
 
 const start=source.indexOf('    const hubReadingView ='),end=source.indexOf('    const dossierTasks',start);
 expect(start).toBeGreaterThan(-1);
 const context={view:'board',hubPostMode:'follow',scannerEnabled:true,app:{toggleAttribute:jest.fn()},document:{body:{querySelector:jest.fn(()=>null)}}};
 vm.createContext(context);
 vm.runInContext(source.slice(start,end)+'\nsyncHubScannerContext();',context);
 expect(context.scannerEnabled).toBe(false);
 expect(context.app.toggleAttribute).toHaveBeenCalledWith('data-v44-hub-reading',true);
 context.view='archive';context.hubPostMode='work';context.scannerEnabled=true;
 vm.runInContext('syncHubScannerContext();',context);
 expect(context.scannerEnabled).toBe(false);
 for(const mode of ['work','operations','follow']) {
  context.view='board';context.hubPostMode=mode;context.scannerEnabled=true;
  vm.runInContext('syncHubScannerContext();',context);
  expect(context.scannerEnabled).toBe(false);
  expect(context.app.toggleAttribute).toHaveBeenLastCalledWith('data-v44-hub-reading',true);
 }
 context.view='pack:KM|IT01|SEA';context.scannerEnabled=true;
 vm.runInContext('syncHubScannerContext();',context);
 expect(context.scannerEnabled).toBe(true);
 expect(context.app.toggleAttribute).toHaveBeenLastCalledWith('data-v44-hub-reading',false);
 context.document.body.querySelector.mockReturnValue({});
 vm.runInContext('syncHubScannerContext();',context);
 expect(context.document.body.querySelector).toHaveBeenCalledWith('[data-h03-context-dialog]');
 expect(context.scannerEnabled).toBe(false);
 expect(context.app.toggleAttribute).toHaveBeenLastCalledWith('data-v44-hub-reading',true);
 expect(source).toContain("if (hubScannerBlocked() && ['phone-toggle','phone-resume','phone-submit'].includes(name)) return;");
});
