/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat de Supervision des opérations V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel
 * (dashboard-operations, logistics-control-chain-projection, dashboard-metrics, dashboard-orders, session-capabilities) ; fixture des tests navigateur sans clé inconnue ;
 * refus (rôle non habilité, marché hors périmètre : aucun appel) ; « Non disponible » ; lecture seule (GET uniquement).
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/ops-adapter.js');
const fx = require('../e2e/pixel-v43/app-ops');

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
function allKeys(file) {
  const text = src(file), names = [...text.matchAll(/(?:async )?function (\w+)/g)].map(m => m[1]);
  return new Set([...serverKeys(file, names), ...[...text.matchAll(/\b(\w+)\s*:/g)].map(m => m[1]), ...[...text.matchAll(/'(\w+)'/g)].map(m => m[1])]);
}
const union = (...sets) => new Set(sets.flatMap(s => [...s]));
const OPS = union(allKeys('services/dashboard-operations.js'), new Set(['scope', 'code', 'name', 'currency']));
const CHAIN = union(allKeys('services/logistics-control-chain-projection.js'), new Set(['population', 'population_census', 'stage_counts', 'token', 'drill', 'orders']));
const KPI = union(allKeys('services/dashboard-metrics/_helpers.js'), new Set(['key', 'value']));
const WQ = union(allKeys('services/dashboard-orders.js'), new Set(['pending_cash_total']));
const VARS = { $caps: serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']), $mk: new Set(['market_code', 'capabilities']), $d: OPS, $c: CHAIN, $p: CHAIN, $cen: CHAIN, $o: CHAIN, $r: CHAIN, $ks: KPI, $k: KPI, $x: KPI };

describe('contrat de l\'adaptateur Supervision des opérations V43', () => {
  const reads = readsByVariable('scripts/v43-front/ops-adapter.js');
  test('toutes les variables `$` sont classées', () => { expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]); });
  test('champs lus : présents dans le sérialiseur serveur correspondant', () => {
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
    expect(WQ.has('pending_cash_total')).toBe(true);
    for (const k of ['colis_transit', 'disponibles_relais']) expect(src('services/dashboard-metrics/control-tower.js') + src('services/dashboard-metrics/logistics.js')).toContain("'" + k + "'");
  });
  test('la fixture des tests navigateur ne contient aucune clé inconnue du serveur', () => {
    const rows = [{ ref: 'K1', stage: 'RELAY', health: 'RED', cause: 'c' }, { ref: 'K2', stage: 'ORDER', health: 'GREEN', cause: 'x' }];
    const op = fx.operations('KM', { rows, name: 'Comores', currency: 'KMF' });
    expect(extra(op, union(OPS, CHAIN, KPI, WQ, new Set(['scope', 'name', 'code', 'currency', 'thresholds', 'unit'])))).toEqual([]);
    expect(extra(fx.chainFor(rows, { phase: 'RELAY', health: 'RED' }), CHAIN)).toEqual([]);
  });
});

const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: ['operations.read'] }, { market_code: 'KM', capabilities: [] }], destinations: ['ops'], ...over });
const rows = [{ ref: 'K1', stage: 'RELAY', health: 'RED', cause: 'Mainlevée attendue' }, { ref: 'K2', stage: 'ORDER', health: 'GREEN', cause: '' }];
const route = calls => async u => {
  calls.push(u);
  if (u.includes('capabilities')) return caps('admin');
  const m = /operations\/market\/(\w+)/.exec(u), q = new URLSearchParams(u.split('?')[1] || '');
  if (q.has('chain_drill')) return fx.chainFor(rows, { phase: q.get('chain_drill'), health: q.get('health') });
  return fx.operations(m[1], { rows, name: 'M ' + m[1], currency: 'KMF' });
};
describe('Supervision V43 : périmètre, refus, Non disponible, lecture seule', () => {
  test('périmètres : admin = marchés affectés ; tout autre rôle (destination ops absente) : refusé', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator', { destinations: ['hub'] }))).toEqual([]);
    expect(adapter.scopesFor(caps('agent_relais', { destinations: ['relay', 'cash'] }))).toEqual([]);
    expect(adapter.build({ caps: caps('agent_hub', { destinations: ['hub'] }), market: 'KM', data: {} })).toEqual({ denied: true });
  });
  test('marché hors périmètre : aucun appel autre que les capacités ; marché refusé par le serveur : chaîne absente (Non disponible)', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'ZZ' });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const refused = await adapter.load(async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('403'); e.status = 403; throw e; }, { market: 'KM' });
    expect(refused.denied).toBe(false); expect(refused.chain).toBeNull(); expect(refused.kpis).toBeNull();
  });
  test('lecture : recensement serveur, KPI et file de cash du marché ; détail par GET avec le jeton du recensement ; GET uniquement', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'KM' });
    expect(s.chain.total).toBe(2); expect(s.chain.census.token).toMatch(/^a{32}$/); expect(s.chain.census.cells.RELAY.RED).toBe(1);
    expect(s.kpis).toEqual({ transit: null, available: null }); expect(s.pendingCash).toBeNull();
    const d = await adapter.loadDrill(route(calls), s, 'RELAY', 'RED', ['RELAY']);
    expect(d.drill).toMatchObject({ phase: 'RELAY', health: 'RED', total: 1 }); expect(d.drill.rows[0]).toMatchObject({ ref: 'K1', cause: 'Mainlevée attendue' });
    expect(calls.filter(u => u.includes('chain_drill'))).toEqual(['/api/admin/dashboard/operations/market/KM?chain_drill=RELAY&page=1&token=' + 'a'.repeat(32) + '&health=RED']);
    expect(src('scripts/v43-front/ops-adapter.js')).not.toMatch(/method:|POST|PUT|PATCH|DELETE|localStorage/);
  });
});

test('le périmètre délégué ops exige la capacité sur le marché choisi', async () => {
  const session = caps('market_operator', { markets: [
    { market_code: 'CG', capabilities: ['team.read'] },
    { market_code: 'KM', capabilities: ['operations.read'] },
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

test('étapes par phase identiques au serveur, et une étape à zéro ne lance aucune lecture refusée', async () => {
  const service = src('services/logistics-control-chain-projection.js');
  const block = service.slice(service.indexOf('const PHASE_STAGES'), service.indexOf('});', service.indexOf('const PHASE_STAGES')));
  const server = Object.fromEntries([...block.matchAll(/(\w+): Object\.freeze\(\[([^\]]+)\]\)/g)].map(m => [m[1], [...m[2].matchAll(/'(\w+)'/g)].map(x => x[1])]));
  expect(adapter.PHASE_STAGES).toEqual(server);
  const read = jest.fn();
  const state = await adapter.loadDrill(read, { market: 'KM', chain: { census: { token: 'a'.repeat(32), cells: { ORDER: { GREEN: 0 }, RELAY: { GREEN: 9 } } } }, data: {} }, 'ORDER', null, []);
  expect(read).not.toHaveBeenCalled();
  expect(state.drill).toEqual({ phase: 'ORDER', health: null, rows: [], total: 0 });
});
