/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 Hub : le responsable de marché n'obtient un geste d'exécution que par capability effective sur le marché courant ; agent Hub inchangé.
 */
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const G = require('../../scripts/v43-front/hub-gestures.js');
const W = require('../../scripts/v43-front/hub-writer.js');

const source = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/hub.js'), 'utf8');
const ok = { ok: true, status: 200, data: {} };

const workspace = (over = {}) => ({ scope: { code: 'KM' },
  distribution: { unassigned: [{ reference: 'CMD-1', client_name: 'Amina', item_count: 2 }] },
  inventory: { items: [{ item_id: 'ITEM-1', product_name: 'Robe wax', order_ref: 'CMD-1', status: 'received' }],
    open_parcels: [{ reference: 'COLIS-1', order_ref: 'CMD-1', item_count: 1 }] }, ...over });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

async function boot({ exec, canWrite = exec ? exec.ship.length > 0 : true, runResult = ok, filter = 'KM', work = workspace(), readStatus = 200 }) {
  const gestures = { configure: jest.fn(), has: () => true, run: jest.fn(), isBusy: () => false };
  const writer = { ...W, run: jest.fn(async () => runResult) };
  const hub = { canWrite, markets: ['KM', 'CM'], pos: [], shipments: [], ...(exec ? { exec } : {}) };
  const load = jest.fn(async () => ({
    actor: 'amina', _session: {}, _context: { consultation: !canWrite, market: 'KM' }, _hub: hub,
    _product: {}, _upstream: { orders: [], details: {} },
  }));
  let click;
  const section = { dataset: {}, remove: jest.fn(), querySelector: jest.fn(() => ({ value: '', textContent: '' })),
    addEventListener: (type, handler) => { click = handler; } };
  const fields = { order: 'CMD-1', item: 'ITEM-1', parcel: 'COLIS-1' };
  const nodes = {};
  section.querySelector = selector => {
    const match = /data-rmx-field="(\w+)"/.exec(selector);
    if (match) return (nodes[selector] ||= { get value() { return fields[match[1]]; }, innerHTML: '' });
    return (nodes[selector] ||= { textContent: '', disabled: true });
  };
  section.nodes = nodes;
  section.fields = fields;
  const hidden = [{ dataset: { do: 'new-box' } }, { dataset: { do: 'engage' } }, { dataset: { do: 'view' } }];
  let mounted = null;
  const app = {
    querySelectorAll: () => hidden, querySelector: selector => selector === '[data-v44-rmx]' ? mounted : null,
    append: node => { mounted = node; },
  };
  const window = { crypto: require("node:crypto").webcrypto,
    V43HubGestures: gestures, V43HubWriter: writer, V43HubAdapter: { load }, V42Adapter: {},
    frameElement: { dataset: { hubMarket: filter }, dispatchEvent: jest.fn() },
    parent: { CustomEvent: function () {} }, addEventListener: jest.fn(),
  };
  const nativeAction = jest.fn();
  const fetchMock = jest.fn(async () => ({ ok: readStatus === 200, status: readStatus, json: async () => (readStatus === 200 ? work : { error: 'Accès refusé' }) }));
  const context = { markets: {},
    window, Option: function () {}, fetch: fetchMock, MutationObserver: function () { this.observe = () => {}; },
    document: { querySelectorAll: () => [], createElement: () => { Object.assign(section, { innerHTML: '' }); return section; } },
    product: {}, v36Orders: [], v37Details: {}, S: {}, tabs: [], view: 'board', hubConsultation: false, filter,
    integratedHubScope: '', hubTabRestore: jest.fn(), hubTabAllowed: () => true, render: jest.fn(), $: () => ({ replaceChildren() {} }),
    dirSeed: jest.fn(), save: jest.fn(), action: nativeAction, po: () => null, box: jest.fn(), unit: jest.fn(),
    activeBox: jest.fn(), open: jest.fn(), tell: jest.fn(), processPhoneScan: jest.fn(), marketOK: () => true,
    activeByActor: {}, packFilter: 'ALL', app, isAgent: () => true,
  };
  require("./v44-hub-native-harness").mountHub(source, context);
  await window.KomerceV44Hub();
  await flush();
  return { fetchMock, context, gestures, writer, hidden, section, click: () => click, app, mounted: () => mounted };
}

const exec = (over = {}) => ({ ship: [], distribute: [], assign: [], receive: [], ...over });

describe('responsable de marché : gestes d\'expédition par capability', () => {
  test('avec execution.parcel.ship sur le marché courant : le geste d\'expédition part, l\'achat reste refusé', async () => {
    const { context, gestures, hidden } = await boot({ exec: exec({ ship: ['KM'] }) });
    context.action('new-box', '', {});
    expect(gestures.run).toHaveBeenCalledTimes(1);
    context.action('engage', 'PO-1', {});
    context.action('receive-legacy', 'PO-1', {});
    expect(gestures.run).toHaveBeenCalledTimes(1);
    expect(hidden.map(node => !!node.hidden)).toEqual([false, true, false]);
  });
  test('sans la capability sur le marché courant (détenue ailleurs) : aucun geste', async () => {
    const { context, gestures } = await boot({ exec: exec({ ship: ['CM'] }), filter: 'KM' });
    context.action('new-box', '', {});
    expect(gestures.run).not.toHaveBeenCalled();
  });
  test('sans aucune capability : consultation seule, aucun geste', async () => {
    const { context, gestures, mounted } = await boot({ exec: exec() });
    context.action('new-box', '', {});
    expect(gestures.run).not.toHaveBeenCalled();
    expect(mounted()).toBeNull();
  });
  test('agent Hub (sans exec) : comportement inchangé, tous les gestes natifs partent', async () => {
    const { context, gestures, hidden, mounted } = await boot({});
    for (const name of ['new-box', 'scan-unit']) context.action(name, 'PO-1', {});
    expect(gestures.run).toHaveBeenCalledTimes(2);
    expect(hidden.every(node => !node.hidden)).toBe(true);
    expect(mounted()).toBeNull();
  });
});

describe('responsable de marché : distribution et affectation (routes existantes)', () => {
  test('distribution.run : lancement et commande unique appellent les routes existantes du marché courant', async () => {
    const { writer, click, mounted, section } = await boot({ exec: exec({ distribute: ['KM'] }) });
    expect(mounted().dataset).toMatchObject({ market: 'KM', distribute: 'true', assign: 'false' });
    const press = kind => click()({ target: { closest: () => ({ dataset: { rmx: kind }, disabled: false, isConnected: true }) } });
    await press('run');
    await press('distribute');
    expect(writer.run.mock.calls.map(call => [call[1].method, call[1].url])).toEqual([
      ['POST', '/api/admin/workspaces/operations/market/KM/distribution/run'],
      ['POST', '/api/admin/workspaces/operations/market/KM/orders/CMD-1/distribute'],
    ]);
    await press('assign');
    expect(writer.run).toHaveBeenCalledTimes(2);
    expect(section.dataset.assign).toBe('false');
  });
  test('inventory.assign : route existante avec parcel_ref ; distribution non offerte sans sa capability', async () => {
    const { writer, click, mounted } = await boot({ exec: exec({ assign: ['KM'] }) });
    expect(mounted().dataset).toMatchObject({ distribute: 'false', assign: 'true' });
    await click()({ target: { closest: () => ({ dataset: { rmx: 'assign' }, disabled: false, isConnected: true }) } });
    expect(writer.run.mock.calls[0][1]).toEqual({ method: 'POST', body: { parcel_ref: 'COLIS-1' },
      url: '/api/admin/workspaces/operations/market/KM/inventory/items/ITEM-1/assign' });
    await click()({ target: { closest: () => ({ dataset: { rmx: 'run' }, disabled: false, isConnected: true }) } });
    expect(writer.run).toHaveBeenCalledTimes(1);
  });
  test('listes de choix : alimentées par la lecture du marché courant, libellés humains, valeur envoyée = id choisi', async () => {
    const { fetchMock, section, writer, click } = await boot({ exec: exec({ distribute: ['KM'], assign: ['KM'] }) });
    expect(fetchMock.mock.calls.map(call => call[0])).toContain('/api/admin/workspaces/operations/market/KM');
    const html = key => section.nodes['[data-rmx-field="' + key + '"]'].innerHTML;
    expect(html('order')).toContain('CMD-1 · Amina · 2 article(s)');
    expect(html('item')).toContain('value="ITEM-1"');
    expect(html('item')).toContain('Robe wax · commande CMD-1');
    expect(html('parcel')).toContain('COLIS-1 · commande CMD-1');
    expect(section.nodes['[data-rmx="distribute"]'].disabled).toBe(false);
    expect(section.nodes['[data-rmx="assign"]'].disabled).toBe(false);
    await click()({ target: { closest: () => ({ dataset: { rmx: 'distribute' }, disabled: false, isConnected: true }) } });
    expect(writer.run.mock.calls[0][1].url).toBe('/api/admin/workspaces/operations/market/KM/orders/CMD-1/distribute');
  });
  test('valeur hors liste lue refusée, aucune écriture', async () => {
    const { section, writer, click } = await boot({ exec: exec({ distribute: ['KM'] }) });
    section.fields.order = 'CMD-AUTRE';
    await click()({ target: { closest: () => ({ dataset: { rmx: 'distribute' }, disabled: false, isConnected: true }) } });
    expect(writer.run).not.toHaveBeenCalled();
  });
  test('listes vides : message clair et boutons désactivés', async () => {
    const { section } = await boot({ exec: exec({ distribute: ['KM'], assign: ['KM'] }),
      work: workspace({ distribution: { unassigned: [] }, inventory: { items: [], open_parcels: [] } }) });
    expect(section.nodes['[data-rmx-field="order"]'].innerHTML).toContain('Aucune commande à répartir sur ce marché');
    expect(section.nodes['[data-rmx-field="item"]'].innerHTML).toContain('Aucun article d’inventaire à affecter');
    expect(section.nodes['[data-rmx="distribute"]'].disabled).toBe(true);
    expect(section.nodes['[data-rmx="assign"]'].disabled).toBe(true);
  });
  test('filtrage marché : lecture d\'un autre marché rejetée', async () => {
    const { section, context } = await boot({ exec: exec({ distribute: ['KM'] }), work: workspace({ scope: { code: 'CM' } }) });
    expect(section.nodes['[data-rmx-field="order"]'].innerHTML).toContain('Liste indisponible');
    expect(section.nodes['[data-rmx="distribute"]'].disabled).toBe(true);
    expect(context.tell).toHaveBeenCalledWith(expect.stringContaining('Lecture des listes impossible'), true);
  });
  test('erreur de lecture : message d\'erreur, jamais de faux succès', async () => {
    const { section, context, writer } = await boot({ exec: exec({ distribute: ['KM'] }), readStatus: 403 });
    expect(section.nodes['[data-rmx-out]'].textContent).toContain('Accès refusé');
    expect(context.tell).toHaveBeenCalledWith(expect.stringContaining('Accès refusé'), true);
    expect(section.nodes['[data-rmx="distribute"]'].disabled).toBe(true);
    expect(writer.run).not.toHaveBeenCalled();
  });
  test('refus serveur affiché tel quel, aucun faux succès', async () => {
    const { context, click } = await boot({ exec: exec({ distribute: ['KM'] }), runResult: { ok: false, status: 403, code: 'DENIED', message: 'Refus' } });
    await click()({ target: { closest: () => ({ dataset: { rmx: 'run' }, disabled: false, isConnected: true }) } });
    expect(context.tell).toHaveBeenCalledWith('DENIED · Refus', true);
  });
  test('aucun panneau sans capability, ni sur un autre marché, ni pour l\'agent Hub', async () => {
    expect((await boot({ exec: exec({ distribute: ['CM'] }) })).mounted()).toBeNull();
    expect((await boot({ exec: exec() })).mounted()).toBeNull();
    expect((await boot({})).mounted()).toBeNull();
  });
});

describe('gestes du Hub (hub-gestures) pour un responsable de marché', () => {
  const run = async (hub, name = 'new-box', id = '') => {
    const send = jest.fn(async () => ({ ok: true, status: 201, json: async () => ({}) }));
    const tell = jest.fn();
    const fields = { '#boxScan': 'KQ1_' + 'A'.repeat(32) };
    G.configure({ W, send, reread: async () => {}, hub: () => hub });
    await G.run(name, id, { disabled: false }, { tell, $: s => (fields[s] === undefined ? null : { value: fields[s] }), box: () => null, market: () => 'KM' });
    return { send, tell };
  };
  test('capability détenue : la route existante du marché part ; autre marché : aucun envoi', async () => {
    const held = { canWrite: true, exec: exec({ ship: ['KM'] }), rights: {} };
    const sent = await run(held, 'new-box', 'KM');
    expect(sent.send).toHaveBeenCalledTimes(1);
    expect(sent.send.mock.calls[0][0]).toBe('/api/admin/workspaces/operations/market/KM/boxes');
    const other = await run(held, 'new-box', 'CM');
    expect(other.send).not.toHaveBeenCalled();
    expect(other.tell).toHaveBeenCalledWith('Marché hors des droits délégués (expédition).', true);
  });
  test('geste hors expédition ou sans capability : aucun envoi', async () => {
    const withoutShip = await run({ canWrite: false, exec: exec({ distribute: ['KM'] }), rights: {} });
    expect(withoutShip.send).not.toHaveBeenCalled();
    const purchase = await run({ canWrite: true, exec: exec({ ship: ['KM'] }), rights: { po: true, commitment: true } }, 'engage');
    expect(purchase.send).not.toHaveBeenCalled();
    expect(purchase.tell).toHaveBeenCalledWith('Geste non délégué à ce responsable de marché.', true);
  });
});

test('writers : routes existantes de distribution et d\'affectation', () => {
  expect(W.runDistribution('KM')).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/distribution/run', body: {} });
  expect(W.distributeOrder('KM', 'CMD 1').url).toBe('/api/admin/workspaces/operations/market/KM/orders/CMD%201/distribute');
  expect(W.assignInventory('KM', 'I1', ' P1 ')).toEqual({ method: 'POST', body: { parcel_ref: 'P1' },
    url: '/api/admin/workspaces/operations/market/KM/inventory/items/I1/assign' });
});
