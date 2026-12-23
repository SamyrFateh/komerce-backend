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
    // La KOMBOX exige un agent rattaché au relais : le formulaire n'est pas proposé, le serveur le refuserait.
    expect(html).not.toContain('receiveShipment');
    expect(html).toContain('KM|P-KM');
    expect(html).toContain('data-w="receiveLocal"');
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

describe('session de retrait : relais choisi dans une liste lue (network.read)', () => {
  const withRelays = relays => ({ ...relayState({ receive: [], cash: [], collect: ['KM'] }), relays });
  const net = (over = {}) => ({ market: { code: 'KM' }, relais: [{ id: 'r-1', name: 'Relais Moroni', is_active: true }, { id: 'r-2', name: 'Fermé', is_active: false }], ...over });
  const caps = (capabilities) => ({ role: 'market_operator', destinations: ['relay'], markets: [{ market_code: 'KM', capabilities }], relay: null });
  const loadRelays = async (capabilities, fetchJson) => {
    const real = await adapter.load(async url => {
      if (url.includes('network/relais')) return fetchJson(url);
      if (url.includes('session/capabilities')) return caps(capabilities);
      if (url.startsWith('/api/relay/orders')) return { orders: [] };
      return null;
    }, undefined);
    return real._relay.relays;
  };
  test('liste lue sur la route réseau du marché : relais actifs seulement, nom humain, valeur = identifiant', async () => {
    const seen = [];
    const relays = await loadRelays(['execution.parcel.collect', 'network.read'], async url => { seen.push(url); return net(); });
    expect(seen).toEqual(['/api/market-delegation/markets/KM/network/relais']);
    expect(relays.KM.rows).toEqual([{ id: 'r-1', name: 'Relais Moroni' }]);
    const html = Views.gestures('pickup', withRelays(relays));
    expect(html).toContain('<select name="relais_id"');
    expect(html).toContain('value="r-1"');
    expect(html).toContain('KM · Relais Moroni');
  });
  test('marché incohérent ou erreur de lecture : message, aucune saisie libre', async () => {
    const bad = await loadRelays(['execution.parcel.collect', 'network.read'], async () => net({ market: { code: 'CM' } }));
    expect(bad.KM).toEqual({ error: true });
    const html = Views.gestures('pickup', withRelays(bad));
    expect(html).toContain('Lecture des relais impossible');
    expect(html).not.toContain('<input name="relais_id"');
    const boom = await loadRelays(['execution.parcel.collect', 'network.read'], async () => { throw Object.assign(new Error('x'), { status: 500 }); });
    expect(boom.KM).toEqual({ error: true });
  });
  test('liste vide : message clair', () => {
    expect(Views.gestures('pickup', withRelays({ KM: { rows: [] } }))).toContain('Aucun relais actif sur ce marché');
  });
  test('network.read non détenue : lecture non tentée, saisie conservée (point ouvert)', async () => {
    const seen = [];
    const relays = await loadRelays(['execution.parcel.collect'], async url => { seen.push(url); return net(); });
    expect(seen).toEqual([]);
    expect(relays.KM).toBeNull();
    expect(Views.gestures('pickup', withRelays(relays))).toContain('<input name="relais_id"');
  });
  test('envoi : relais choisi transmis ; relais hors liste du marché refusé', async () => {
    const relay = withRelays({ KM: { rows: [{ id: 'r-1', name: 'Relais Moroni' }] } });
    const ok = await click({ relay, kind: 'sessionOpen', target: 'KM|', fields: { relais_id: 'r-1', credential: 'ABC' } });
    expect(ok.calls[0].body).toEqual({ credential: 'ABC', relais_id: 'r-1' });
    const ko = await click({ relay, kind: 'sessionOpen', target: 'KM|', fields: { relais_id: 'r-9', credential: 'ABC' } });
    expect(ko.calls).toHaveLength(0);
    expect(ko.out.textContent).toBe('Relais absent de la lecture de ce marché.');
  });
});
