/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat de Commerce V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans les sérialiseurs réels (services/dashboard-commerce.js, session-capabilities) ;
 * fixture des tests navigateur sans clé inconnue ; refus (rôle non habilité, marché hors périmètre : aucun appel) ; « Non disponible » ; lecture seule : GET uniquement, et aucun
 * INSERT / UPDATE / DELETE sur le chemin des lectures retenues (services/dashboard-commerce.js).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/commerce-adapter.js');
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
const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }], destinations: ['commerce'], ...over });
const noWrite = (file, from, to) => { const t = src(file); const i = t.indexOf(from); expect(i).toBeGreaterThan(-1); expect(t.slice(i, to ? t.indexOf(to, i) : undefined)).not.toMatch(WRITE); };
const SRV = idents('services/dashboard-commerce.js', 'services/dashboard-metrics/_helpers.js', 'services/dashboard-metrics/market-currency.js');
const VARS = { $caps: serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']), $mk: new Set(['market_code', 'capabilities']), $c: SRV, $k: SRV, $b: SRV, $p: SRV, $s: SRV };
const model = { name: 'Comores', currency: 'KMF', paid: '1 000 KMF', orders: '12', products: [['Produit A', '32', '830 KMF']] };

describe('contrat de l\'adaptateur Commerce V43', () => {
  const reads = readsByVariable('scripts/v43-front/commerce-adapter.js');
  test('toutes les variables `$` sont classées ; champs lus présents dans les sérialiseurs serveur', () => {
    expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]);
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
  });
  test('la lecture retenue n\'écrit rien (service @db-write none, route GET sans requête directe) et la fixture ne contient aucune clé inconnue', () => {
    expect(src('services/dashboard-commerce.js')).toMatch(/@db-write\s+none/);
    for (const f of ['services/dashboard-commerce.js', 'services/dashboard-metrics/market-currency.js']) expect(src(f)).not.toMatch(WRITE);
    const routes = src('routes/admin-dashboard-market.js'); const i = routes.indexOf("'/commerce/market/:marketCode'");
    expect(routes.slice(i, routes.indexOf('router.get(', i))).not.toMatch(/router\.(post|put|patch|delete)|db\.query\(/);
    const flat = o => (Array.isArray(o) ? o.flatMap(flat) : o && typeof o === 'object' ? Object.keys(o).concat(Object.values(o).flatMap(flat)) : []);
    const ok = new Set([...SRV, 'scope', 'mode', 'market', 'code', 'name', 'currency', 'label', 'delta', 'drill_to', 'revenue_display', 'collected', 'native_net', 'total', 'eur_net', 'eur_partial', 'movements', 'coverage', 'available']);
    expect(flat(fx.commerce('KM', model)).filter(k => !ok.has(k))).toEqual([]);
  });
});
describe('Commerce V43 : périmètre, refus, Non disponible, lecture seule', () => {
  test('périmètres : admin = marchés de la session ; autre rôle : refusé', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator', { destinations: ['hub'] }))).toEqual([]);
    expect(adapter.build({ caps: caps('agent_relais', { destinations: ['relay'] }), market: 'KM', data: {} })).toEqual({ denied: true });
  });
  test('marché hors périmètre : aucun appel autre que les capacités ; marché refusé : lecture absente (Non disponible)', async () => {
    const calls = [];
    const s = await adapter.load(async u => { calls.push(u); return caps('admin'); }, { market: 'ZZ' });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const refused = await adapter.load(async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('403'); e.status = 403; throw e; }, { market: 'KM' });
    expect(refused.denied).toBe(false); expect(refused.kpis).toBeNull(); expect(refused.products).toBeNull();
  });
  test('lecture : ventes payées, commandes, acheteurs et assortiment du serveur tels quels ; marge et signaux de rentabilité non lus ; un seul GET', async () => {
    const calls = [];
    const s = await adapter.load(async u => { calls.push(u); if (u.includes('capabilities')) return caps('admin'); const c = fx.commerce('KM', model, 7); c.decision_signals = [{ key: 'm', kind: 'negative_margin', label: 'Marge négative' }, { key: 'o', kind: 'orders_lost', label: 'Commandes annulées', value_count: 3 }]; return c; }, { market: 'KM', period: '7 jours' });
    expect(s.kpis.paid).toEqual({ value: '1000', unit: 'KMF' }); expect(s.kpis.orders).toBe('12'); expect(s.buyers.paid).toBeNull();
    expect(s.products[0]).toMatchObject({ name: 'Produit A', quantity: '32', revenue: { value: '830', unit: 'KMF' } });
    expect(s.signals.map(x => x.key)).toEqual(['o']);
    expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/admin/dashboard/commerce/market/KM?period=7']);
    expect(src('scripts/v43-front/commerce-adapter.js').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/method:|POST|PUT|PATCH|DELETE|localStorage|marge_|margin_kmf/);
  });
});

test('le périmètre délégué commerce exige la capacité sur le marché choisi', async () => {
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

test('Commerce: selected Cameroon never consumes a global or Congo response; period is enforced', async () => {
  const session=caps('admin');
  const cm=fx.commerce('CM',{...model,currency:'XAF',paid:'14 627 XAF'},30);
  const cg=fx.commerce('CG',{...model,currency:'XAF',paid:'3 987 XAF'},30);
  const all={...cm,scope:{mode:'global',market:null}};
  const calls=[];
  const load=(payload,period='30 jours')=>adapter.load(async u=>{calls.push(u);return u.includes('capabilities')?session:payload;},{market:'CM',period});
  expect((await load(cm)).kpis.paid).toEqual({value:'14627',unit:'XAF'});
  for(const payload of [all,cg,{...cm,period:7}]) expect((await load(payload)).kpis).toBeNull();
  expect(calls.filter(u=>!u.includes('capabilities')).every(u=>u==='/api/admin/dashboard/commerce/market/CM?period=30')).toBe(true);
});
test('Commerce global: distinct authorized EUR endpoint, never a market fallback',async()=>{
  const all={...fx.commerce('KM',{...model,paid:'48,64 EUR'},30),scope:{mode:'global',market:null}};
  const calls=[];
  const s=await adapter.load(async u=>{calls.push(u);return u.includes('capabilities')?caps('admin'):all;},{market:'ALL'});
  expect(s.market).toBe('ALL');expect(s.scope.currency).toBe('EUR');expect(calls).toEqual(['/api/market-delegation/session/capabilities','/api/admin/dashboard/commerce?period=30']);
  expect(require('../../scripts/v43-front/commerce-reader').fmt(48.64,'EUR')).toBe('48,64 EUR');
});


test('B4 : aucune substitution KMF lorsque la projection monétaire attendue manque', () => {
  const session=caps('admin');
  const build=(market, row, currency='XAF')=>{
    const payload=fx.commerce(market,{...model,currency},30);
    if(market==='ALL')payload.scope={mode:'global',market:null};
    payload.top_products=[{name:'Produit',quantity:0,...row}];
    return adapter.build({caps:session,market,period:'30 jours',data:{commerce:payload}}).products[0];
  };
  expect(build('CM',{revenue_kmf:100,revenue_display:{value:null,unit:'XAF'}}).revenue).toBeNull();
  expect(build('CM',{revenue_kmf:100}).revenue).toBeNull();
  expect(build('CM',{revenue_kmf:100,revenue_display:{value:200,unit:'KMF'}}).revenue).toBeNull();
  expect(build('CM',{revenue_kmf:100,revenue_display:{value:0,unit:'XAF'}}).revenue).toEqual({value:'0',unit:'XAF'});
  expect(build('ALL',{revenue_kmf:100,revenue_display:{value:null,unit:'EUR'}}).revenue).toBeNull();
  expect(build('ALL',{revenue_display:{value:0,unit:'EUR'}}).revenue).toEqual({value:'0',unit:'EUR'});
  expect(build('KM',{revenue_kmf:0},'KMF').revenue).toEqual({value:'0',unit:'KMF'});
  expect(build('KM',{revenue_kmf:100,revenue_display:{value:null,unit:'KMF'}},'KMF').revenue).toBeNull();
});
