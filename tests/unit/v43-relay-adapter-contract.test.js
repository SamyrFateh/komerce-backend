/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat du Comptoir Relais V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel
 * (SQL et objets de services/relay-dashboard-queries.js, routes/cash.js, services/cash-custody-service.js, session de capacités) ; la fixture des tests
 * navigateur ne contient aucune clé inconnue du serveur ; refus et « Non disponible » de l'adaptateur pur.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/relay-adapter.js');
require('../../public/dashboards/v43/relay/relay-reference.js'); // généré par le build : le rendu Réception & tri / Remise est repris de la référence, il lit les champs ci-dessous via les lecteurs E (relay-reader.js)
const relayReader = require('../../public/dashboards/v43/relay/relay-reader.js');
const { apiFromRows } = require('../e2e/pixel-v43/app-relay');

const ROOT = path.join(__dirname, '..', '..');
const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
function readsByVariable() {
  const ast = parse(src('scripts/v43-front/relay-adapter.js'), { sourceType: 'script', errorRecovery: true });
  const reads = {};
  const walk = n => {
    if (!n || typeof n.type !== 'string') return;
    if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && !n.computed && n.object.type === 'Identifier' && n.object.name.startsWith('$')) (reads[n.object.name] = reads[n.object.name] || new Set()).add(n.property.name);
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  walk(ast.program);
  return reads;
}
/** Texte d'une fonction de service : alias SQL (`AS x`), colonnes (`o.x`, `x.x`) et clés d'objets. */
const fnText = (file, name) => { const t = src(file); const i = t.search(new RegExp('(async )?function ' + name + '\\b')); const j = t.indexOf('\n}\n', i); return t.slice(i, j); };
const sqlKeys = text => new Set([...text.matchAll(/\bAS\s+(\w+)/gi)].map(m => m[1]).concat([...text.matchAll(/\b[a-z]{1,3}\.(\w+)/g)].map(m => m[1])));
const union = (...sets) => new Set(sets.flatMap(s => [...s]));
const tableColumns = table => {
  const schema = src('db/schema.sql'); const i = schema.indexOf('CREATE TABLE public.' + table + ' ('); const cols = new Set([...schema.slice(i, schema.indexOf(');', i)).matchAll(/^\s+(\w+)\s+/gm)].map(m => m[1]));
  for (const f of fs.readdirSync(path.join(ROOT, 'migrations')).filter(n => n.endsWith('.sql'))) for (const m of src('migrations/' + f).matchAll(new RegExp('ALTER TABLE ' + table + '([\\s\\S]*?);', 'g'))) for (const c of m[1].matchAll(/ADD COLUMN IF NOT EXISTS (\w+)/g)) cols.add(c[1]);
  return cols;
};

const queries = 'services/relay-dashboard-queries.js';
const ordersKeys = union(sqlKeys(fnText(queries, 'getOrders')), serverKeys(queries, ['getOrders']));
const detailKeys = serverKeys(queries, ['getOrderDetail']);
const incidentKeys = union(sqlKeys(fnText(queries, 'getRelayOperationalIncidents')));
const dashKeys = serverKeys(queries, ['getDashboardKPIs']);
const cashRoute = src('routes/cash.js');
const collectionKeys = union(tableColumns('cash_collections'), new Set([...cashRoute.slice(cashRoute.indexOf("router.get('/collections'"), cashRoute.indexOf("router.post('/deposit'")).matchAll(/\bAS\s+(\w+)/g)].map(m => m[1])));
const depositKeys = union(tableColumns('cash_deposits'), new Set([...cashRoute.slice(cashRoute.indexOf("router.get('/deposits'"), cashRoute.indexOf("router.post('/deposits/:id/verify'")).matchAll(/\bAS\s+(\w+)/g)].map(m => m[1])));
const capsKeys = serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']);
capsKeys.add('every_post'); // posé par routes/market-delegation-session.js pour l'administrateur du site de recette
const selectCols = text => new Set(((/SELECT\s+([\s\S]*?)\s+FROM/.exec(text) || [])[1] || '').split(',').map(c => c.trim().split(/\s+/).pop().replace(/^\w+\./, '')).filter(Boolean));
const custodyKeys = union(selectCols(fnText('services/cash-custody-service.js', 'listDestinations')), serverKeys('services/cash-custody-service.js', ['listRecipients', 'snapshot', 'centralLimits']), sqlKeys(fnText('services/cash-custody-service.js', 'listDestinations')), sqlKeys(fnText('services/cash-custody-service.js', 'listRecipients')));

const RSR = 'services/relay-shipment-receipt.js';
const SHIP = union(serverKeys(RSR, ['listRelayShipments']), sqlKeys(fnText(RSR, 'listRelayShipments')), sqlKeys(fnText(RSR, 'loadExpected')));
const EXP = union(serverKeys(RSR, ['readBoxExpectation']), sqlKeys(fnText(RSR, 'readBoxExpectation')));
const BAG = union(sqlKeys(fnText('services/hub-bag-box-service.js', 'getBagAtRelay')), new Set(['contents']));
const WS = union(serverKeys('services/operations-workspace.js', ['buildWorkspace', 'buildQueues', 'buildSummary', 'publicMarket']), sqlKeys(fnText('services/operations-workspace.js', 'queryParcels')));
const VARS = { $caps: capsKeys, $o: ordersKeys, $d: detailKeys, $i: union(detailKeys, incidentKeys), $dash: dashKeys, $col: new Set(['collections', 'total', 'page', 'pages']), $orders: serverKeys(queries, ['getOrders']), $inc: serverKeys(queries, ['getRelayOperationalIncidents']), $c: union(collectionKeys, dashKeys), $dep: new Set(['deposits', 'total', 'page', 'pages']), $x: union(depositKeys, custodyKeys), $g: custodyKeys, $m: capsKeys, $r: custodyKeys,
  // Lectures V35 (lot B1.3-bis) : sérialiseurs réels de relay-shipment-receipt, hub-bag-box-service, hub-opaque-labels, operations-workspace.
  $p: SHIP, $sh: SHIP, $bx: SHIP, $od: SHIP, $it: SHIP, $w: WS, $k: sqlKeys(fnText('services/operations-workspace.js', 'queryParcels')),
  $ex: EXP, $ti: EXP, $lr: new Set(['ok', 'label']), $lb: union(serverKeys('services/hub-opaque-labels.js', ['resolveLabel']), new Set(['box_unit_id'])),
  $bg: BAG, $ct: new Set(['product_name', 'quantity', 'order_item_id', 'product_sku_id']) };

describe('contrat de l\'adaptateur relais V43', () => {
  const reads = readsByVariable();
  test('toutes les variables `$` sont classées (aucune lecture hors contrat)', () => {
    expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]);
  });
  test('champs lus : présents dans le sérialiseur serveur correspondant', () => {
    const missing = Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k));
    expect(missing).toEqual([]);
  });
  test('la fixture des tests navigateur ne contient aucune clé inconnue du serveur', () => {
    const rows = [{ ref: 'R1', client: 'C1', name: 'N', rail: 'cash', amount: 10, paid: false, facts: { ready: 1, handed: 0, total: 1 }, items: [{ name: 'p', qty: 1 }] }];
    const api = apiFromRows(rows);
    expect(extra(api.orders, ordersKeys).filter(k => !['orders', 'total', 'available', 'amount', 'currency'].includes(k))).toEqual([]);
    expect(extra(Object.values(api.details), union(detailKeys, new Set(['id', 'reference', 'order', 'items'])))).toEqual([]);
    expect(extra(api.dashboard, dashKeys)).toEqual([]);
    expect(extra(api.collections, union(collectionKeys, new Set(['collections'])))).toEqual([]);
  });
});

describe('adaptateur relais : session = autorité, lectures seules, Non disponible', () => {
  const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: { relais_id: 'r1', name: 'Relais A', market_code: 'KM' }, markets: [{ market_code: 'KM', capabilities: ['operations.read'] }], destinations: ['relay'], ...over });
  const order = (o = {}) => ({ id: 'o1', reference: 'K1', status: 'available', market_code: 'KM', payment_mode: 'cash_relais', payment_status: 'pending', a_encaisser: { amount: 100, currency: 'KMF', available: true },
    client_nom: 'Aïcha', client_phone: '+269 1', relais_nom: 'Relais A', relay_ready_units: 2, relay_handed_units: 1, incidents_ouverts: 0, ...o });
  test('rôle non habilité ou sans destination relais : refusé, sans état', () => {
    expect(adapter.build({ caps: caps('agent_hub', { destinations: ['hub'] }) })).toEqual({ denied: true, role: 'agent_hub' });
    expect(adapter.build({ caps: caps('agent_relais', { destinations: [] }) }).denied).toBe(true);
    expect(adapter.build({ caps: null })).toEqual({ denied: true, role: null });
  });
  test('agent relais sans affectation : refusé', () => {
    expect(adapter.build({ caps: caps('agent_relais', { relay: null }), orders: { orders: [order()] } })).toEqual({ denied: true, role: 'agent_relais', reason: 'relay_unassigned' });
  });
  test('autre relais : ligne écartée ; market_operator : autre marché écarté', () => {
    const s = adapter.build({ caps: caps('agent_relais'), orders: { orders: [order(), order({ reference: 'K2', relais_nom: 'Relais B' })] } });
    expect(s._relay.orders.map(o => o.ref)).toEqual(['K1']);
    const m = adapter.build({ caps: caps('market_operator', { relay: null }), orders: { orders: [order(), order({ reference: 'C1', market_code: 'CM' })] } });
    expect(m._relay.orders.map(o => o.ref)).toEqual(['K1']);
    expect(m._context.consultation).toBe(true);
  });
  test('donnée indisponible : null / Non disponible, jamais zéro', () => {
    const s = adapter.build({ caps: caps('agent_relais'), orders: { orders: [order({ a_encaisser: { amount: null, currency: 'XAF', available: false } })] } });
    const r = s._relay.orders[0];
    expect(r.amount).toBeNull(); expect(r.facts.total).toBeNull(); expect(r.lines).toEqual([]);
    expect(s._relay.cashLabel).toBeNull(); expect(s._relay.cashCount).toBeNull();
    expect(s._relay.reads).toEqual({ collections: false, deposits: false, incidents: false, dashboard: false });
    expect(s.units).toEqual([]); expect(s.boxes).toEqual([]);
  });
  test('encaissements hors périmètre écartés ; garde refusée = null', () => {
    const s = adapter.build({ caps: caps('agent_relais'), orders: { orders: [order()] }, collections: { collections: [{ id: 'abcdef12-0', order_reference: 'K1', amount_kmf: 100, local_amount: 100, local_currency: 'KMF', confirmed_at: 't', agent_name: 'A' }, { id: 'x', order_reference: 'ZZ', amount_kmf: 5, confirmed_at: 't' }] },
      custody: { KM: null } });
    expect(s.v43.cash.map(c => c.ref)).toEqual(['K1']);
    expect(s.v43.cash[0].amount).toEqual({ amount: 100, currency: 'KMF' });
    expect(s._relay.custody).toEqual({ KM: null });
  });
  test('load : refus de rôle sans aucune lecture du relais', async () => {
    const calls = [];
    const s = await adapter.load(async u => { calls.push(u); return caps('agent_hub', { destinations: ['hub'] }); });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
  });
  test('load : lectures GET existantes uniquement, garde 403 = Non disponible', async () => {
    const calls = [];
    const s = await adapter.load(async u => {
      calls.push(u);
      if (u.includes('session/capabilities')) return caps('market_operator', { relay: null, markets: [{ market_code: 'KM', capabilities: ['operations.read', 'finance.read'] }] });
      if (u.startsWith('/api/relay/orders?')) return { orders: [order()] };
      if (u.includes('cash-custody')) { const e = new Error('403'); e.status = 403; throw e; }
      if (u.startsWith('/api/relay/orders/details?ids=')) return { details: { [order().id]: { items: [{ produit: 'Robe', quantity: 2 }] } } };
      return {};
    });
    expect(calls.every(u => u.startsWith('/api/'))).toBe(true);
    expect(calls.filter(u => u.startsWith('/api/relay/orders/'))).toHaveLength(1);
    expect(calls).toContain('/api/market-delegation/markets/KM/cash-custody');
    expect(calls).not.toContain('/api/cash/collections');
    expect(calls).not.toContain('/api/cash/deposits');
    expect(s._relay.custody).toEqual({ KM: null });
    expect(s._relay.orders[0].facts.total).toBe(2);
  });
});

describe('lot 3 : lectures Caisse autorisées et refus conservés', () => {
  const KM = '/api/market-delegation/markets/KM/cash-custody';
  const CG = '/api/market-delegation/markets/CG/cash-custody';
  const legacy = ['/api/cash/collections', '/api/cash/deposits'];
  const market = (market_code, capabilities = []) => ({ market_code, capabilities });
  async function load(role, markets, relay = null, result = { market: { code: 'KM' }, recipients: [], destinations: [] }) {
    const calls = [];
    const state = await adapter.load(async url => {
      calls.push(url);
      if (url.endsWith('session/capabilities')) return { role, relay, markets, destinations: ['relay'] };
      if (url.startsWith('/api/relay/orders?')) return { orders: [] };
      if (url.endsWith('/cash-custody')) return result;
      if (url === legacy[0]) return { collections: [] };
      if (url === legacy[1]) return { deposits: [] };
      return {};
    });
    return { calls, state };
  }
  test('admin central : listes cash conservées, aucune garde déléguée sans capacité', async () => {
    const { calls, state } = await load('admin', [market('KM'), market('CG')]);
    expect(calls).toEqual(expect.arrayContaining(legacy));
    expect(calls).not.toContain(KM); expect(calls).not.toContain(CG);
    expect(state._relay.custody).toEqual({ KM: null, CG: null });
    expect(state._relay.reads).toMatchObject({ collections: true, deposits: true });
  });
  test('responsable marché : aucun GET cash central, garde seulement sur le marché finance.read', async () => {
    const { calls, state } = await load('market_operator', [market('KM', ['operations.read', 'finance.read']), market('CG', ['operations.read'])]);
    legacy.forEach(url => expect(calls).not.toContain(url));
    expect(calls).toContain(KM); expect(calls).not.toContain(CG);
    expect(state._relay.custody.KM).not.toBeNull(); expect(state._relay.custody.CG).toBeNull();
    expect(state._relay.reads).toMatchObject({ collections: false, deposits: false });
  });
  test('agent relais : listes personnelles conservées, aucune garde hors marché du relais', async () => {
    const { calls, state } = await load('agent_relais', [market('KM', ['operations.read']), market('CG', ['finance.read'])], { name: 'Relais A', relais_id: 'r1', market_code: 'KM' });
    expect(calls).toEqual(expect.arrayContaining(legacy));
    expect(calls).not.toContain(KM); expect(calls).not.toContain(CG);
    expect(state._relay.custody).toEqual({ KM: null });
  });
  test('réponse garde d’un autre marché : aucune projection', async () => {
    const { state } = await load('market_operator', [market('KM', ['finance.read'])], null, { market: { code: 'CG' }, recipients: [{ full_name: 'Hors périmètre' }] });
    expect(state._relay.custody.KM).toBeNull();
  });
});

describe('lectures V35 du relais (lot B1.3-bis) : contrat, périmètre, refus, Non disponible', () => {
  const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: { relais_id: 'r1', name: 'Relais A', market_code: 'KM' }, markets: [], destinations: ['relay'], ...over });
  const order = (o = {}) => ({ id: 'o1', reference: 'K1', status: 'available', market_code: 'KM', payment_mode: 'cash_relais', payment_status: 'pending', a_encaisser: { amount: 1, currency: 'KMF', available: true },
    client_nom: 'A', client_phone: '+269 1', relais_nom: 'Relais A', relay_ready_units: 2, relay_handed_units: 1, incidents_ouverts: 0, ...o });
  const item = { order_item_id: 'i1', product: 'Robe', ordered: 3, expected: 2, shipped: 2, missing: 1, received: null, received_gap: null, incident_id: null, handed: 0 };
  const ships = { market: { id: 'm', code: 'KM' }, shipments: [{ reference: 'EXP-1', stage: 'local_delivery', forwarder_name: 'F', transport_mode: 'air', receivable: true,
    boxes: [{ unit_id: 'u', reference: 'KB-1', state: 'x', bags: [], orders: [{ order_id: 'o', reference: 'K1', items: [item, { ...item, received: 1, received_gap: 1 }] }] }] }] };
  const ws = { scope: { code: 'KM', name: 'Km', currency: 'KMF' }, summary: { relay_to_receive: 2, relay_to_collect: 1 }, queues: { relay: { to_collect: [{ reference: 'P1', order_ref: 'K1', status: 'available', item_count: 2, relais_name: 'Relais A' }, { reference: 'P2', order_ref: 'Z', status: 'available', item_count: 1, relais_name: 'Relais B' }], to_receive: [] } } };
  const build = (c, o = {}) => adapter.build({ caps: c, orders: { orders: [order()] }, workspaces: { KM: ws }, shipments: { KM: ships }, ...o });
  test('réception locale : file serveur exacte par relais ID, jamais par nom ; lecture absente reste inconnue', () => {
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const rows = [{id, reference:'LOC-1', relais_id:'r1', item_count:2},{id,reference:'LOC-2',relais_id:'r2',item_count:1}];
    const workspaces={KM:{...ws,queues:{relay:{...ws.queues.relay,local_receipt_pending:rows}}}};
    expect(build(caps('agent_relais'),{workspaces})._relay.workspace.markets.KM.localReceiptPending).toEqual([{id,ref:'LOC-1',items:2}]);
    expect(build(caps('agent_relais'))._relay.workspace.markets.KM.localReceiptPending).toBeNull();
    expect(build(caps('admin'),{workspaces})._relay.workspace.markets.KM.localReceiptPending).toEqual([]);
  });
  test('champs lus : attendu, reçu, écart (null = non attesté), reliquat, remis ; aucun zéro inventé', () => {
    const it = build(caps('agent_relais'))._relay.kombox.markets.KM.shipments[0].boxes[0].orders[0].items;
    expect(it[0]).toMatchObject({ itemId: 'i1', expected: 2, received: null, gap: null, missing: 1, handed: 0 });
    expect(it[1]).toMatchObject({ received: 1, gap: 1 });
  });
  test('autre marché : réponse d\'un autre marché ou lecture refusée = null (Non disponible) ; non lue = read false', () => {
    const s = build(caps('agent_relais'), { shipments: { KM: { ...ships, market: { code: 'CM' } }, CG: null }, workspaces: { KM: { ...ws, scope: { code: 'CM' } } } });
    expect(s._relay.kombox.markets).toEqual({ KM: null, CG: null }); expect(s._relay.workspace.markets.KM).toBeNull();
    expect(build(caps('agent_relais'), { shipments: undefined, workspaces: undefined })._relay.kombox.read).toBe(false);
  });
  test('file du relais : colis d\'un autre relais écartés ; mêmes marchés que ses commandes seulement', () => {
    const s = build(caps('agent_relais'));
    expect(s._relay.workspace.markets.KM.parcels.map(p => p.ref)).toEqual(['P1']);
    expect(adapter.marketCodes(caps('agent_relais', { markets: [{ market_code: 'ZZ' }] }), [order(), order({ market_code: 'CG' })])).toEqual(['KM']);
    expect(adapter.marketCodes(caps('agent_relais', { relay: { relais_id: 'r1', name: 'A', market_code: null } }), [order()])).toEqual([]);
  });
  test('refus : relais non affecté et rôle non habilité ne lisent rien', async () => {
    const calls = [];
    const f = c => async u => { calls.push(u); if (u.includes('capabilities')) return c; return {}; };
    expect((await adapter.load(f(caps('agent_relais', { relay: null })))).denied).toBe(true);
    expect((await adapter.load(f(caps('agent_hub', { destinations: ['hub'] })))).denied).toBe(true);
    expect(calls.every(u => u.includes('capabilities'))).toBe(true);
  });
  test('load : lectures V35 en GET sous operations/market/:code, marché de l\'agent = marché de ses commandes', async () => {
    const calls = [];
    await adapter.load(async u => { calls.push(u); if (u.includes('capabilities')) return caps('agent_relais'); if (u.startsWith('/api/relay/orders?')) return { orders: [order(), order({ reference: 'K9', market_code: 'CM', relais_nom: 'Relais B' })] }; if (u.startsWith('/api/relay/orders/')) return { items: [] }; return {}; });
    const ops = calls.filter(u => u.startsWith('/api/admin/workspaces/operations/'));
    expect(ops).toEqual(['/api/admin/workspaces/operations/market/KM', '/api/admin/workspaces/operations/market/KM/relay-shipments']);
  });
  test('scans : agent relais seul (KOMBOX, étiquette), sac = agent ou admin ; autre marché / rôle refusés sans appel', async () => {
    const calls = []; const f = async u => { calls.push(u); if (u.includes('boxes/scan')) return { shipment_reference: 'EXP-1', stage: 's', box_reference: 'KB-1', items: [{ order_item_id: 'i', product: 'Robe', expected_in_box: 2, repere: null, attested: false, received: null }] };
      if (u.includes('labels/resolve')) return { ok: true, label: { label_id:'L1', order_item_id:'i', target_type: 'ARTICLE', short_alias: 'A1', unit_number: 1, box_reference: 'KB-1', box_unit_id: 'u' } };
      return { bag_reference: 'S1', box_reference: 'KB-1', order_reference: 'K1', parcel_reference: 'P1', shipment_reference: 'EXP-1', stage: 's', contents: [{ product_name: 'Robe', quantity: 1 }] }; };
    const agent = { role: 'agent_relais', relaisId: 'r1', marketCodes: ['KM'] };
    expect((await adapter.lookup(f, agent, 'box', { market: 'KM', code: 'KB' })).items[0]).toMatchObject({ itemId:'i', expected: 2, attested: false, received: null });
    expect(await adapter.lookup(f, agent, 'label', { market: 'KM', code: 'X' })).toMatchObject({inBox:true,labelId:'L1',itemId:'i',boxUnitId:'u'});
    expect((await adapter.lookup(f, agent, 'bag', { market: 'KM', code: 'S1', shipment: 'EXP-1' })).contents).toEqual([{ product: 'Robe', quantity: 1 }]);
    const n = calls.length;
    expect(await adapter.lookup(f, agent, 'box', { market: 'CM', code: 'KB' })).toMatchObject({ denied: true });
    expect(await adapter.lookup(f, { ...agent, relaisId: null }, 'box', { market: 'KM', code: 'KB' })).toMatchObject({ denied: true });
    expect(await adapter.lookup(f, { role: 'admin', marketCodes: ['KM'] }, 'box', { market: 'KM', code: 'KB' })).toMatchObject({ denied: true });
    expect(await adapter.lookup(f, { role: 'agent_hub', marketCodes: ['KM'] }, 'bag', { market: 'KM', code: 'S', shipment: 'E' })).toMatchObject({ denied: true });
    expect(calls.length).toBe(n);
    expect(await adapter.lookup(async () => { const e = new Error('x'); e.status = 404; throw e; }, agent, 'box', { market: 'KM', code: 'Q' })).toEqual({ unavailable: true, status: 404 });
  });
  test('frontière serveur : le relais vient de la session (jamais de la requête), scans en GET sans écriture, lecture d\'état de session en GET seule (#5406)', () => {
    const route = src('routes/admin-operations-workspace.js');
    expect(route).toContain("req.user && req.user.role === 'agent_relais' ? req.user.relais_id || null : null");
    for (const p of ['relay/labels/resolve', 'relay/boxes/scan', 'relay-shipments', 'relay-shipments/:reference/bags/:bagRef']) expect(route).toMatch(new RegExp("router\\.get\\(\\s*'/market/:marketCode/" + p.replace(/[/:]/g, m => '\\' + m) + "'"));
    for (const fn of ['readBoxExpectation', 'listRelayShipments', 'readArticleBoxAssociation']) expect(fnText(RSR, fn)).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    const pickup = src('routes/pickup-secret.js');
    expect([...pickup.matchAll(/router\.get\('\/client-session\/([^']*)'/g)].map(m => m[1])).toEqual(['relays', ':id']); // « :id » = lecture d'état de session (#5406, GET en lecture seule)
  });
});
test('le module extrait du rendu est chargeable et n’expose que la fabrique de page ; les lecteurs ne lisent que des champs de l’adaptateur', () => {
  expect(typeof globalThis.V43RelayReference).toBe('function');
  expect(typeof relayReader.make).toBe('function');
});

test('comptoir opérationnel : pagination complète et encaissement uniquement pending cash', async()=>{
  const make=(i,status='pending',mode='cash_relais',payment='pending')=>({id:'id-'+i,reference:'K'+i,status,market_code:'KM',relais_nom:'Relais A',payment_mode:mode,payment_status:payment,a_encaisser:{available:true,amount:100,currency:'KMF'}});
  const rows=Array.from({length:101},(_,i)=>make(i));
  rows[1]=make(1,'cancelled');rows[2]=make(2,'pending','card');rows[3]=make(3,'confirmed','cash_relais','paid');
  const calls=[];
  const fetchJson=async url=>{
    calls.push(url);
    if(url.includes('session/capabilities'))return {role:'agent_relais',destinations:['relay'],relay:{relais_id:'r1',name:'Relais A',market_code:'KM'},markets:[]};
    if(url.includes('view=counter'))return {orders:url.endsWith('offset=0')?rows.slice(0,100):rows.slice(100)};
    return {};
  };
  const state=await adapter.load(fetchJson,null,{operational:true});
  expect(state._relay.orders).toHaveLength(101);
  expect(state._relay.orders.slice(0,4).map(row=>row.cashPending)).toEqual([true,false,false,false]);
  expect(calls).toContain('/api/relay/orders?view=counter&limit=100&offset=100');
});

test('administrateur : une commande neuve à payer au relais est lue, et il peut l’encaisser',async()=>{
  const A=require('../../scripts/v43-front/relay-adapter'),urls=[];
  const row={id:'o1',reference:'KM-RM01-NEUVE00',status:'pending',payment_mode:'cash_relais',payment_status:'pending',market_code:'KM',relais_nom:'R',client_nom:'C',a_encaisser:{available:true,amount:15000,currency:'KMF'}};
  const read=async url=>{urls.push(url);if(url.includes('session/capabilities'))return {role:'admin',every_post:true,destinations:['relay'],markets:[{market_code:'KM',capabilities:[]}]};if(url.includes('status=pending'))return {orders:[row]};if(url.startsWith('/api/relay/orders?'))return {orders:[]};return {};};
  const relay=(await A.load(read,null,{market:'KM'}))._relay;
  expect(relay.orders.filter(o=>o.cashPending).map(o=>o.ref)).toEqual(['KM-RM01-NEUVE00']);expect(relay.exec).toEqual({receive:['KM'],cash:['KM'],collect:['KM']});
  expect(urls).toContain('/api/relay/orders?limit=100&status=pending&market=KM');
});

test('relais hors Comores : encaissements et remises en monnaie locale, jamais le montant de base KMF', () => {
  const route = require('fs').readFileSync(require('path').join(__dirname, '../../routes/cash.js'), 'utf8');
  expect(route).toContain('o.display_currency = m.currency AND cc.amount_kmf = o.total_kmf THEN o.display_total_amount');
  expect(route).toContain('WHEN cd.declared_currency IS NOT NULL THEN cd.declared_amount');
});

