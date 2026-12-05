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
  const gestures = { configure: jest.fn(), has: jest.fn(name => ['engage', 'receive-quality', 'receive-legacy', 'shipment-open'].includes(name)), run: jest.fn() };
  const writer = {};
  const adapter42 = {};
  const load = jest.fn(async () => ({
    actor: 'amina',
    _session: {},
    _context: { consultation: !canWrite, market: 'KM' },
    _hub: { canWrite, markets: ['KM'] },
    _product: { sku: ['Actual product'] },
    _upstream: { orders: [], details: {} },
  }));
  const window = {
    V43HubGestures: gestures, V43HubWriter: writer, V43HubAdapter: { load }, V42Adapter: adapter42,
    frameElement: { dataset: { hubMarket: 'KM' } }, addEventListener: jest.fn(),
  };
  const nativeAction = jest.fn();
  const control = { replaceChildren: jest.fn() };
  const context = {
    window, Option: function () {}, fetch: jest.fn(), document: { querySelectorAll: () => [] },
    product: { fixture: [] }, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board',
    hubConsultation: false, filter: 'ALL', integratedHubScope: '', hubTabRestore: jest.fn(),
    hubTabAllowed: () => true, render: jest.fn(), $: () => control, dirSeed: jest.fn(), save: jest.fn(),
    action: nativeAction, po: () => ({ market: 'KM' }), box: jest.fn(), unit: jest.fn(), activeBox: jest.fn(),
    open: jest.fn(), tell: jest.fn(), processPhoneScan: jest.fn(), marketOK: market => market === 'KM',
    activeByActor: {}, packFilter: 'ALL',
  };
  vm.runInNewContext(source, context);
  await window.KomerceV44Hub();
  expect(load.mock.calls[0][1]).toBe(adapter42);
  expect(context.product).toEqual({ sku: ['Actual product'] });
  expect(context.render).toHaveBeenCalledTimes(1);
  expect(control.disabled).toBe(true);
  context.action('hub-tab-focus', 'PO-1');
  expect(nativeAction).toHaveBeenCalledWith('hub-tab-focus', 'PO-1', undefined);
  context.action('engage', 'PO-1');
  expect(gestures.run).toHaveBeenCalledTimes(canWrite ? 1 : 0);
  if (canWrite) {
    const receipt = { market: 'KM', id: 'real-po-uuid', payload: { reference: 'SCAN1' } };
    context.action('receive-quality', 'PO-1', { closest: () => ({ r1Context: () => receipt }) });
    expect(gestures.run.mock.calls.at(-1)[3].receipt).toBe(receipt);
    context.action('receive-legacy', 'PO-1', { closest: () => ({ r1Context: () => receipt }) });
    expect(gestures.run.mock.calls.at(-1)).toEqual(['receive-legacy', 'PO-1', expect.anything(), expect.objectContaining({ receipt })]);
    const departure = { market: 'KM', reference: 'EXP-1', code: 'QR-1', current: () => true };
    context.action('shipment-open', '', { closest: () => ({ r1Departure: () => departure }) });
    expect(gestures.run.mock.calls.at(-1)[3].departure).toBe(departure);
  }
  const deps = gestures.configure.mock.calls[0][0];
  expect(deps.W).toBe(writer);
  await deps.reread();
  expect(load).toHaveBeenCalledTimes(2);
  deps.invalidate();
  expect(deps.otherBusy()).toBe(true);
});

test('the Hub handover link carries the displayed market and shipment to V44', () => {
  expect(source).toContain('new URLSearchParams({ shippingMarket: market, shipment: selected })');
});
