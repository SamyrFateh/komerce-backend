/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat de Pilotage V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans les sérialiseurs réels (services/dashboard-pilotage-market.js, dashboard-commerce.js, session-capabilities) ;
 * fixture des tests navigateur sans clé inconnue ; refus (rôle non habilité, marché hors périmètre : aucun appel) ; « Non projeté » ; lecture seule : GET uniquement, et aucun
 * INSERT / UPDATE / DELETE sur le chemin des lectures retenues (services/dashboard-pilotage-market.js, dashboard-commerce.js, readMarketPeriodDecision, customerCashSubtotal).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/pilot-adapter.js');
const fx = require('../e2e/pixel-v43/app-kpi');

const ROOT = path.join(__dirname, '..', '..');
const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
function readsByVariable(file) {
  const ast = parse(src(file), { sourceType: 'script', errorRecovery: true });
  const reads = {};
  const walk = n => {
    if (!n || typeof n.type !== 'string') return;
    if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && !n.computed && n.object.type === 'Identifier' && n.object.name.startsWith('$')) (reads[n.object.name] = reads[n.object.name] || new Set()).add(n.property.name);
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  walk(ast.program);
  return reads;
}
/** Tout identifiant ou littéral du service : un champ lu doit y figurer. */
const idents = (...files) => new Set(files.flatMap(f => [...(src(f).match(/\b[a-z_][a-z0-9_]*\b/g) || [])]));
const WRITE = /\b(INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|TRUNCATE)\b/i;
const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }], destinations: ['pilot'], ...over });
const noWrite = (file, from, to) => { const t = src(file); const i = t.indexOf(from); expect(i).toBeGreaterThan(-1); expect(t.slice(i, to ? t.indexOf(to, i) : undefined)).not.toMatch(WRITE); };
const SRV = idents('services/dashboard-pilotage-market.js', 'services/dashboard-pilotage-alert-aggregation.js', 'services/dashboard-metrics/_helpers.js', 'services/dashboard-commerce.js', 'services/financial-journal-reporting.js');
const VARS = { $caps: serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']), $mk: new Set(['market_code', 'capabilities']), $u: SRV, $b: SRV, $k: SRV, $res: SRV, $dq: SRV, $c: SRV, $col: SRV, $native: SRV, $n: SRV };
const model = { name: 'Comores', currency: 'KMF', paid: '1 000 KMF', cash: '500 KMF', result: '300 KMF', alerts: '2', delays: '1' };

describe('contrat de l\'adaptateur Pilotage V43', () => {
  const reads = readsByVariable('scripts/v43-front/pilot-adapter.js');
  test('toutes les variables `$` sont classées ; champs lus présents dans les sérialiseurs serveur', () => {
    expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]);
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
  });
  test('les lectures retenues n\'écrivent rien : services @db-write none, résultat ECO lu en transaction READ ONLY, sous-total du journal en SELECT seul', () => {
    for (const f of ['services/dashboard-pilotage-market.js', 'services/dashboard-commerce.js']) expect(src(f)).toMatch(/@db-write\s+none/);
    for (const f of ['services/dashboard-pilotage-market.js', 'services/dashboard-pilotage-alert-aggregation.js', 'services/dashboard-metrics/market-currency.js']) expect(src(f)).not.toMatch(WRITE);
    noWrite('services/economic-cost-center-read-model.js', 'async function readMarketPeriodDecision', 'async function readCostCenters(');
    expect(src('services/economic-cost-center-read-model.js')).toMatch(/async function readMarketPeriodDecision[\s\S]{0,400}BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
    noWrite('services/financial-journal-reporting.js', 'async function customerCashSubtotal', 'module.exports');
    const routes = src('routes/admin-dashboard-market.js'); const i = routes.indexOf("'/unified/market/:marketCode'");
    expect(routes.slice(i, routes.indexOf('router.get(', i))).not.toMatch(/router\.(post|put|patch|delete)|\.query\(/);
  });
  test('la fixture des tests navigateur ne contient aucune clé inconnue du serveur', () => {
    const flat = o => (Array.isArray(o) ? o.flatMap(flat) : o && typeof o === 'object' ? Object.keys(o).concat(Object.values(o).flatMap(flat)) : []);
    const ok = new Set([...SRV, 'scope', 'mode', 'market', 'code', 'name', 'currency', 'label', 'delta', 'drill_to', 'view', 'title', 'subtitle', 'url', 'collected', 'native_net', 'total', 'eur_net', 'eur_partial', 'movements', 'coverage', 'available']);
    expect(flat([fx.unified('KM', model), fx.commerce('KM', model)]).filter(k => !ok.has(k))).toEqual([]);
  });
});
const route = (calls, role = 'admin') => async u => {
  calls.push(u);
  if (u.includes('capabilities')) return caps(role);
  const code = /market\/(\w+)/.exec(u)[1];
  const period = Number(new URL(u, 'http://komerce.test').searchParams.get('period') || 30);
  return u.includes('/unified/') ? fx.unified(code, model, period) : fx.commerce(code, model, period);
};
describe('Pilotage V43 : périmètre, refus, Non projeté, lecture seule', () => {
  test('périmètres : admin = marchés de la session ; tout autre rôle (destination absente) : refusé', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator', { destinations: ['hub'] }))).toEqual([]);
    expect(adapter.build({ caps: caps('agent_relais', { destinations: ['relay'] }), market: 'KM', data: {} })).toEqual({ denied: true });
  });
  test('marché hors périmètre : aucun appel autre que les capacités ; marché refusé par le serveur : lecture absente (Non projeté)', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'ZZ' });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const refused = await adapter.load(async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('403'); e.status = 403; throw e; }, { market: 'KM' });
    expect(refused.denied).toBe(false); expect(refused.kpis).toBeNull(); expect(refused.cash).toBeNull();
  });
  test('lecture : valeurs serveur telles quelles (résultat ECO non recalculé), période transmise, deux GET bornés, aucune écriture', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'KM', period: '90 jours' });
    expect(s.kpis.paid).toEqual({ value: '1000', unit: 'KMF' }); expect(s.kpis.result).toMatchObject({ value: '300', unit: 'KMF', status: 'PROVISIONAL', month: '2026-11-01' });
    expect(s.kpis.alerts.value).toBe('2'); expect(s.kpis.delays.value).toBe('1'); expect(s.cash).toMatchObject({ value: '500', unit: 'KMF' }); expect(s.period).toBe('90 jours');
    expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/admin/dashboard/unified/market/KM?period=90', '/api/admin/dashboard/commerce/market/KM?period=90']);
    expect(src('scripts/v43-front/pilot-adapter.js').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/method:|POST|PUT|PATCH|DELETE|localStorage/);
  });
  test('valeur absente ou conversion indisponible : null (jamais zéro) ; sous-total du journal indisponible : pas de flux', () => {
    const base = { caps: caps('admin'), market: 'KM', period: '30 jours' };
    const u = fx.unified('KM', { ...model, paid: 'x', result: 'x', alerts: 'x' });
    const s = adapter.build({ ...base, data: { unified: u, commerce: { collected: { available: false, reason: 'no_documented_customer_cash' } } } });
    expect(s.kpis.paid).toBeNull(); expect(s.kpis.result.value).toBeUndefined(); expect(s.kpis.alerts).toBeNull(); expect(s.cash).toBeNull();
  });
});

test('Pilotage mono-marché : une réponse de marché ou période différente ne s’affiche pas', () => {
  const base = { caps: caps('admin'), market: 'KM', period: '90 jours' };
  const good = fx.unified('KM', model, 90), cash = fx.commerce('KM', model, 90);
  const build = (unified, commerce) => adapter.build({ ...base, data: { unified, commerce } });
  expect(build(good, cash).cash).toMatchObject({ value: '500', unit: 'KMF' });
  expect(build(fx.unified('CM', model, 90), cash).kpis).toBeNull();
  expect(build(fx.unified('KM', model, 30), cash).cash).toBeNull();
  expect(build(good, fx.commerce('CM', model, 90)).cash).toBeNull();
  expect(build(good, fx.commerce('KM', model, 30)).cash).toBeNull();
  expect(build(good, { ...cash, data_quality: { scope_enforced: false } }).cash).toBeNull();
  expect(build(good, { ...cash, simulation: { scope: 'recipe' } }).cash).toBeNull();
});

test('comparatif : seules les lectures unifiées autorisées, refus et réponse hors périmètre non projetés', async () => {
  const calls = [];
  const session = caps('market_operator', { markets: [
    { market_code: 'KM', capabilities: ['dashboard.market.read'] },
    { market_code: 'CM', capabilities: ['dashboard.market.read'] },
    { market_code: 'CG', capabilities: ['team.read'] },
  ] });
  const state = await adapter.load(async url => {
    calls.push(url);
    if (url.includes('capabilities')) return session;
    if (url.includes('/CM?')) { const e = new Error('403'); e.status = 403; throw e; }
    return fx.unified('KM', model);
  }, { market: 'ALL', period: '30 jours' });
  expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/admin/dashboard/unified/market/KM?period=30', '/api/admin/dashboard/unified/market/CM?period=30']);
  expect(state.kpis).toBeNull();
  expect(state.comparison).toEqual([
    { code: 'KM', name: 'Comores', currency: 'KMF', alerts: { value: '2', unit: 'count' } },
    { code: 'CM', name: null, currency: null, alerts: null }
  ]);
  const wrong = adapter.build({ caps: session, market: 'ALL', period: '30 jours', data: { comparison: { KM: fx.unified('CG', model) } } });
  expect(wrong.comparison[0].alerts).toBeNull();
  const wrongPeriod = adapter.build({ caps: session, market: 'ALL', period: '90 jours', data: { comparison: { KM: fx.unified('KM', model) } } });
  expect(wrongPeriod.comparison[0].alerts).toBeNull();
});

test('ALL du shell avec un seul marché pilot autorisé : lecture de ce seul marché', async () => {
  const calls = [];
  const session = caps('market_operator', { markets: [{ market_code: 'KM', capabilities: ['dashboard.market.read'] }, { market_code: 'CG', capabilities: ['team.read'] }] });
  const state = await adapter.load(async url => {
    calls.push(url);
    if (url.includes('capabilities')) return session;
    return url.includes('/unified/') ? fx.unified('KM', model) : fx.commerce('KM', model);
  }, { market: 'ALL', period: '30 jours' });
  expect(state.market).toBe('KM');
  expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/admin/dashboard/unified/market/KM?period=30', '/api/admin/dashboard/commerce/market/KM?period=30']);
});

test('le périmètre délégué pilot exige la capacité sur le marché choisi', async () => {
  const session = caps('market_operator', { markets: [
    { market_code: 'CG', capabilities: ['team.read'] },
    { market_code: 'KM', capabilities: ['dashboard.market.read'] },
  ] });
  expect(adapter.scopesFor(session)).toEqual(['KM']);
  const calls = [];
  const state = await adapter.load(async url => {
    calls.push(url);
    return session;
  }, { market: 'CG' });
  expect(state.denied).toBe(true);
  expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
});

test('ALL central : stocks et clôture lus sur les contrats centraux, aucun montant multidevise calculé', async () => {
  const calls = [], globalModel = { ...model, paid: '0 EUR', result: '300 EUR', alerts: '24', blocked: '5' };
  const session = caps('admin');
  const read = async url => {
    calls.push(url);
    if (url.includes('capabilities')) return session;
    if (url.includes('/unified/market/')) return fx.unified(/market\/(\w+)/.exec(url)[1], model, 90);
    if (url.includes('/unified?')) return fx.globalUnified(globalModel, 90);
    if (url.endsWith('/control-tower')) return fx.controlTower(globalModel);
    throw Error('unexpected GET ' + url);
  };
  const s = await adapter.load(read, { market: 'ALL', period: '90 jours' });
  expect(s.kpis).toMatchObject({ paid: { value: '0', unit: 'EUR' }, alerts: { value: '24', unit: 'count' }, blocked: { value: '5', unit: 'count' }, result: { status: 'PROVISIONAL', month: '2026-11-01' } });
  expect(s.cash).toBeNull();
  expect(calls).toContain('/api/admin/dashboard/unified?period=90');
  expect(calls).toContain('/api/admin/dashboard/control-tower');
  const base = { caps: session, market: 'ALL', period: '90 jours' };
  const build = global => adapter.build({ ...base, data: { global } });
  expect(build(fx.unified('KM', model, 90)).kpis).toBeNull();
  expect(build(fx.globalUnified(globalModel, 30)).kpis).toBeNull();
  expect(build({ ...fx.globalUnified(globalModel, 90), data_quality: { filters: { simulation_scope: 'recipe' } } }).kpis).toBeNull();
  expect(build(fx.globalUnified({ ...globalModel, paid: '1 000 KMF' }, 90)).kpis.paid).toBeNull();
  const delegated = caps('market_operator', { markets: [{ market_code: 'KM', capabilities: ['dashboard.market.read'] }, { market_code: 'CM', capabilities: ['dashboard.market.read'] }] });
  const denied = adapter.build({ ...base, caps: delegated, data: { global: fx.globalUnified(globalModel, 90), tower: fx.controlTower(globalModel) } });
  expect(denied.kpis).toBeNull();
});
