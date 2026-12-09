/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Comptoir relais V43/V44 : le responsable de marché n'obtient réception locale et encaissement que par capability effective sur le marché ; agent relais inchangé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const adapter = require('../../scripts/v43-front/relay-adapter.js');
const Views = require('../../scripts/v43-front/relay-views.js');
const Writer = require('../../scripts/v43-front/relay-writer.js');
const source = fs.readFileSync(path.join(__dirname, '../../scripts/v43-front/relay-boot.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

const orders = [{ ref: 'CMD-1', market: 'KM', cashPending: true }, { ref: 'CMD-2', market: 'CM', cashPending: true }];
const relayState = (exec, canScan = false) => ({ canScan, ...(exec ? { exec: { collect: [], ...exec } } : {}), orders, kombox: { markets: {
  KM: { shipments: [{ reference: 'EXP-KM', receivable: true, boxes: [] }] }, CM: { shipments: [{ reference: 'EXP-CM', receivable: true, boxes: [] }] } } },
  workspace: { markets: { KM: { incoming: [{ ref: 'P-KM' }] }, CM: { incoming: [{ ref: 'P-CM' }] } } } });

describe('adaptateur relais : exec par capability pour market_operator uniquement', () => {
  const caps = (role, markets) => ({ role, destinations: ['relay'], markets, relay: null });
  const load = async c => adapter.build({ caps: c, orders: [], incidents: [], dashboard: null, collections: null, deposits: null });
  test('capabilities lues par marché ; aucune pour les autres rôles', async () => {
    const operator = await load(caps('market_operator', [{ market_code: 'KM', capabilities: ['execution.parcel.receive'] },
      { market_code: 'CM', capabilities: ['execution.cash.confirm', 'execution.parcel.collect'] }]));
    expect(operator._relay.exec).toEqual({ receive: ['KM'], cash: ['CM'], collect: ['CM'] });
    expect(operator._relay.canScan).toBe(false);
    expect((await load(caps('admin', [])))._relay?.exec).toBeUndefined();
  });
});

describe('vues : gestes offerts selon la capability du marché', () => {
  test('réception : seuls les marchés détenus, formulaires de réception', () => {
    const html = Views.gestures('tri', relayState({ receive: ['KM'], cash: [] }));
    expect(html).toContain('KM|EXP-KM');
    expect(html).toContain('KM|P-KM');
    expect(html).not.toContain('CM|');
    expect(html).toContain('data-w="receiveParcel"');
  });
  test('encaissement : onglet caisse, commandes à encaisser des marchés détenus seulement', () => {
    const html = Views.gestures('cash', relayState({ receive: [], cash: ['CM'] }));
    expect(html).toContain('data-w="confirmCash"');
    expect(html).toContain('CM|CMD-2');
    expect(html).not.toContain('KM|CMD-1');
    expect(Views.gestures('tri', relayState({ receive: [], cash: ['CM'] }))).toBe('');
  });
  test('sans capability : aucun geste ; remise client jamais offerte', () => {
    expect(Views.gestures('tri', relayState({ receive: [], cash: [] }))).toBe('');
    expect(Views.gestures('cash', relayState({ receive: [], cash: [] }))).toBe('');
    expect(Views.gestures('pickup', relayState({ receive: ['KM'], cash: ['KM'] }))).toBe('');
  });
  test('agent relais : formulaires de réception inchangés, pas de formulaire d\'encaissement', () => {
    const html = Views.gestures('tri', relayState(null, true));
    expect(html).toContain('KM|EXP-KM');
    expect(html).toContain('CM|EXP-CM');
    expect(Views.gestures('cash', relayState(null, true))).toBe('');
  });
});

async function click({ relay, kind, target, fields = {} }) {
  const handlers = [];
  const calls = [];
  const app = { innerHTML: '', querySelector: () => null }, other = { innerHTML: '' };
  const document = { getElementById: id => id === 'app' ? app : other, addEventListener: (type, fn, capture) => { if (type === 'click' && !capture) handlers.push(fn); }, querySelector: () => null };
  const W = { ...Writer, run: jest.fn(async (_send, req) => { calls.push(req); return { ok: true, status: 200, data: {} }; }) };
  const window = { V43RelayAdapter: { load: async () => ({ _relay: relay, relayTab: 'tri' }) }, V43RelayViews: { other: () => '' },
    V43RelaySession: { active: () => false, id: () => null, clear() {}, prepare() {} }, V43RelayWriter: W, V43HubApi: { refresh() {} }, V43HubRender: () => {}, parent: { postMessage() {} } };
  vm.runInNewContext(source, { window, document, fetch: () => {}, MutationObserver: class { observe() {} }, location: { origin: 'https://test.invalid' }, console, setTimeout });
  await flush();
  const out = { textContent: '' };
  const form = { getAttribute: () => kind, querySelectorAll: () => [{ name: 'target', value: target }, ...Object.entries(fields).map(([name, value]) => ({ name, value, type: typeof value === 'boolean' ? 'checkbox' : 'text', checked: value === true }))] };
  const button = { disabled: false, isConnected: true, nextElementSibling: out, closest: () => form, getAttribute: () => kind };
  await handlers[0]({ target: { closest: () => button } });
  await flush();
  return { calls, out };
}

describe('Comptoir relais : envoi par capability', () => {
  const exec = { receive: ['KM'], cash: ['CM'] };
  test('réception locale avec capability : route existante du marché', async () => {
    const { calls } = await click({ relay: relayState(exec), kind: 'receiveParcel', target: 'KM|P-KM', fields: { reason: 'manual_entry' } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/admin/workspaces/operations/market/KM/parcels/P-KM/receive');
  });
  test('réception sur un marché sans capability : consultation, aucun envoi', async () => {
    const { calls, out } = await click({ relay: relayState(exec), kind: 'receiveParcel', target: 'CM|P-CM', fields: { reason: 'manual_entry' } });
    expect(calls).toHaveLength(0);
    expect(out.textContent).toBe('Poste en consultation.');
  });
  test('encaissement avec capability et case cochée : route confirm-cash ; sans case, aucun envoi', async () => {
    const done = await click({ relay: relayState(exec), kind: 'confirmCash', target: 'CM|CMD-2', fields: { cash_received: true } });
    expect(done.calls.map(call => call.url)).toEqual(['/api/admin/workspaces/operations/market/CM/orders/CMD-2/confirm-cash']);
    const unchecked = await click({ relay: relayState(exec), kind: 'confirmCash', target: 'CM|CMD-2', fields: { cash_received: false } });
    expect(unchecked.calls).toHaveLength(0);
    const other = await click({ relay: relayState(exec), kind: 'confirmCash', target: 'KM|CMD-1', fields: { cash_received: true } });
    expect(other.calls).toHaveLength(0);
  });
  test('agent relais : envoi inchangé sans exec', async () => {
    const { calls } = await click({ relay: relayState(null, true), kind: 'receiveParcel', target: 'CM|P-CM', fields: { reason: 'manual_entry' } });
    expect(calls).toHaveLength(1);
  });
});
