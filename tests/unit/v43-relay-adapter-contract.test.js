/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat du Comptoir Relais V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel
 * (SQL et objets de services/relay-dashboard-queries.js, routes/cash.js, services/cash-custody-service.js, session de capacités) ; la fixture des tests
 * navigateur ne contient aucune clé inconnue du serveur ; refus et « Non projeté » de l'adaptateur pur.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/relay-adapter.js');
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
const selectCols = text => new Set(((/SELECT\s+([\s\S]*?)\s+FROM/.exec(text) || [])[1] || '').split(',').map(c => c.trim().split(/\s+/).pop().replace(/^\w+\./, '')).filter(Boolean));
const custodyKeys = union(selectCols(fnText('services/cash-custody-service.js', 'listDestinations')), serverKeys('services/cash-custody-service.js', ['listRecipients', 'snapshot', 'centralLimits']), sqlKeys(fnText('services/cash-custody-service.js', 'listDestinations')), sqlKeys(fnText('services/cash-custody-service.js', 'listRecipients')));

const VARS = { $caps: capsKeys, $o: ordersKeys, $d: detailKeys, $i: union(detailKeys, incidentKeys), $dash: dashKeys, $col: new Set(['collections', 'total', 'page', 'pages']), $orders: serverKeys(queries, ['getOrders']), $inc: serverKeys(queries, ['getRelayOperationalIncidents']), $c: union(collectionKeys, dashKeys), $dep: new Set(['deposits', 'total', 'page', 'pages']), $x: union(depositKeys, custodyKeys), $g: custodyKeys, $m: capsKeys, $r: custodyKeys };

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

describe('adaptateur relais : session = autorité, lectures seules, Non projeté', () => {
  const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: { relais_id: 'r1', name: 'Relais A' }, markets: [{ market_code: 'KM', capabilities: ['operations.read'] }], destinations: ['relay'], ...over });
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
  test('donnée indisponible : null / Non projeté, jamais zéro', () => {
    const s = adapter.build({ caps: caps('agent_relais'), orders: { orders: [order({ a_encaisser: { amount: null, currency: 'XAF', available: false } })] } });
    const r = s._relay.orders[0];
    expect(r.amount).toBeNull(); expect(r.facts.total).toBeNull(); expect(r.lines).toEqual([]);
    expect(s._relay.cashLabel).toBeNull(); expect(s._relay.cashCount).toBeNull();
    expect(s._relay.reads).toEqual({ collections: false, deposits: false, incidents: false, dashboard: false });
    expect(s.units).toEqual([]); expect(s.boxes).toEqual([]);
  });
  test('encaissements hors périmètre écartés ; garde refusée = null', () => {
    const s = adapter.build({ caps: caps('agent_relais'), orders: { orders: [order()] }, collections: { collections: [{ id: 'abcdef12-0', order_reference: 'K1', amount_kmf: 100, confirmed_at: 't', agent_name: 'A' }, { id: 'x', order_reference: 'ZZ', amount_kmf: 5, confirmed_at: 't' }] },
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
  test('load : lectures GET existantes uniquement, garde 403 = Non projeté', async () => {
    const calls = [];
    const s = await adapter.load(async u => {
      calls.push(u);
      if (u.includes('session/capabilities')) return caps('market_operator', { relay: null });
      if (u.startsWith('/api/relay/orders?')) return { orders: [order()] };
      if (u.includes('cash-custody')) { const e = new Error('403'); e.status = 403; throw e; }
      if (u.startsWith('/api/relay/orders/')) return { items: [{ produit: 'Robe', quantity: 2 }] };
      return {};
    });
    expect(calls.every(u => u.startsWith('/api/'))).toBe(true);
    expect(s._relay.custody).toEqual({ KM: null });
    expect(s._relay.orders[0].facts.total).toBe(2);
  });
});
