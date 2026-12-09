/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 relay cash slot lifecycle and busy navigation guard.
 */
'use strict';
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const source = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/relay.js'), 'utf8');

function connect() {
  const events = [], messages = [], actions = [];
  let slot = null, markup = '';
  const dataset = { hubMarket: 'KM' };
  const actor = { replaceChildren() {}, disabled: false };
  const frame = { dataset, dispatchEvent(event) { events.push(event); return true; } };
  const app = {
    querySelector(selector) { return selector === '[data-v44-relay-cash]' ? slot : null; },
    querySelectorAll() { return []; },
  };
  const ctx = {
    window: { frameElement: frame, parent: { CustomEvent: class { constructor(type, options) { this.type = type; Object.assign(this, options); } } },
      V43RelaySession: { active: () => false }, V43HubGestures: { has: () => false } },
    document: { getElementById: () => null }, app,
    S: {}, v43Names: {}, product: {},
    render() {
      markup = ctx.S.relayTab === 'funds' ? ctx.v43Funds() : '';
      slot = markup.includes('data-v44-relay-cash') ? { replaceWith(previous) { slot = previous; } } : null;
    },
    action(...args) { actions.push(args); },
    v43Cash() {}, v43Rows() {}, v43Paid: null, v43Facts: null, v43Funds: null, v43History: null,
    relayOrdersPanel: null, v43AssistPanel: null, pickupClientDemo: null, relayBoxes: null, relayScope: null,
    filter: null, save: null, dirSeed: null, processPhoneScan: null,
    $: selector => selector === '#actor' ? actor : null,
    Option: class {}, tell: (...args) => messages.push(args),
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  const state = { _relay: { canScan: true, relaisId: 'relay-1', marketCodes: ['KM'], orders: [], names: {}, label: 'Relais KM' }, v43: { cash: [] }, _product: {} };
  const bridge = ctx.window.KomerceV44Relay(state);
  return { ctx, bridge, dataset, events, messages, actions, slot: () => slot, markup: () => markup };
}

test('Ma caisse opens a native slot, not a Finance link, and emits one bubbling parent event', () => {
  const h = connect();
  expect(h.events).toHaveLength(0);
  h.ctx.S.relayTab = 'funds';
  h.bridge.refresh();
  expect(h.markup()).toContain('Ma caisse');
  expect(h.markup()).not.toContain('/admin#cash');
  expect(h.events).toHaveLength(1);
  expect(h.events[0].type).toBe('v44-relay-cash');
  expect(h.events[0].bubbles).toBe(true);
  expect(h.events[0].detail).toBe(h.slot());
});

test('refresh preserves the mounted controller; returning to Ma caisse creates a new slot', () => {
  const h = connect();
  h.ctx.S.relayTab = 'funds'; h.bridge.refresh();
  const mounted = h.slot();
  h.bridge.refresh();
  expect(h.slot()).toBe(mounted);
  expect(h.events).toHaveLength(1);
  h.ctx.S.relayTab = 'desk'; h.bridge.refresh();
  expect(h.slot()).toBeNull();
  h.ctx.S.relayTab = 'funds'; h.bridge.refresh();
  expect(h.slot()).not.toBe(mounted);
  expect(h.events).toHaveLength(2);
});

test('busy custody operation blocks native navigation until the parent releases the guard', () => {
  const h = connect();
  h.dataset.v44CashBusy = 'true';
  h.ctx.action('v43-tab', 'funds', null);
  expect(h.actions).toHaveLength(0);
  expect(h.messages).toHaveLength(1);
  expect(h.messages[0][1]).toBe(true);
  delete h.dataset.v44CashBusy;
  h.ctx.action('v43-tab', 'funds', null);
  expect(h.actions).toEqual([['v43-tab', 'funds', null]]);
});