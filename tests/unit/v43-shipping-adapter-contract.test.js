/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat d'Expéditions & douane V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel (shipping-customs-workspace, session-capabilities) ;
 * fixture des tests navigateur sans clé inconnue ; refus (rôle non habilité, marché hors périmètre : aucun appel) ; « Non disponible » ; lecture seule (GET uniquement, workspace sans écriture).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/shipping-adapter.js');
const fx = require('../e2e/pixel-v43/app-shipping');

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
/** Tout identifiant du service (colonnes SQL, alias, clés d'objets) : un champ lu doit y figurer. */
const idents = f => new Set(src(f).match(/\b[a-z_][a-z0-9_]*\b/g));
const WS = idents('services/shipping-customs-workspace.js');
const VARS = { $caps: serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']), $mk: new Set(['market_code', 'capabilities']), $w: WS, $t: WS, $s: WS };

describe('contrat de l\'adaptateur Expéditions & douane V43', () => {
  const reads = readsByVariable('scripts/v43-front/shipping-adapter.js');
  test('toutes les variables `$` sont classées ; champs lus présents dans le sérialiseur serveur', () => {
    expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]);
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
  });
  test('la lecture est sans écriture côté serveur (buildWorkspace : SELECT seuls) et la fixture ne contient aucune clé inconnue', () => {
    const body = src('services/shipping-customs-workspace.js');
    const build = body.slice(body.indexOf('async function buildWorkspace'), body.indexOf('async function queryTransit('));
    expect(build).not.toMatch(/INSERT|UPDATE|DELETE|confirmTransit|holdCustoms/);
    for (const q of ['queryTransit', 'queryTransitHistory', 'queryCustoms', 'queryCustomsCandidates']) {
      const i = body.indexOf('async function ' + q + '('); expect(body.slice(i, body.indexOf('\n}\n', i))).not.toMatch(/INSERT|UPDATE |DELETE/);
    }
    const w = fx.workspace('KM', { rows: [{ ref: 'K1', stage: 'FORWARDER', units: 1, health: 'GREEN', cause: '' }, { ref: 'K2', stage: 'CUSTOMS', units: 1, health: 'RED', cause: 'c' }], name: 'Comores', currency: 'KMF' });
    const keys = new Set([...WS, 'scope', 'code', 'name', 'currency', 'summary', 'signals', 'transit', 'customs', 'in_transit', 'ready', 'history', 'shipments', 'candidates']);
    const flat = o => (Array.isArray(o) ? o.flatMap(flat) : o && typeof o === 'object' ? Object.keys(o).concat(Object.values(o).flatMap(flat)) : []);
    expect(flat(w).filter(k => !keys.has(k))).toEqual([]);
    expect(extra({ a: 1 }, new Set(['a']))).toEqual([]);
  });
});

const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }], destinations: ['shipping'], ...over });
const rows = [{ ref: 'K1', stage: 'FORWARDER', units: 2, health: 'GREEN', cause: '' }, { ref: 'K2', stage: 'TRANSPORT', units: 1, health: 'GREEN', cause: '' }, { ref: 'K3', stage: 'CUSTOMS', units: 1, health: 'RED', cause: 'Mainlevée attendue' }];
const route = (calls, role = 'admin') => async u => {
  calls.push(u);
  if (u.includes('capabilities')) return caps(role);
  return fx.workspace(/market\/(\w+)/.exec(u)[1], { rows, name: 'M', currency: 'KMF' });
};
describe('Expéditions & douane V43 : périmètre, refus, Non disponible, lecture seule', () => {
  test('périmètres : admin et transitaire = marchés de la session ; tout autre rôle (destination absente) : refusé', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('agent_transitaire'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator', { destinations: ['hub'] }))).toEqual([]);
    expect(adapter.build({ caps: caps('agent_relais', { destinations: ['relay'] }), market: 'KM', data: {} })).toEqual({ denied: true });
  });
  test('marché hors périmètre : aucun appel autre que les capacités ; marché refusé par le serveur : lecture absente (Non disponible)', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'ZZ' });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const refused = await adapter.load(async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('403'); e.status = 403; throw e; }, { market: 'KM' });
    expect(refused.denied).toBe(false); expect(refused.transit).toBeNull(); expect(refused.customs).toBeNull();
  });
  test('lecture : colis prêts / en transit et dossiers du marché, valeurs serveur telles quelles ; un seul GET ; aucune écriture', async () => {
    const calls = [];
    const s = await adapter.load(route(calls, 'agent_transitaire'), { market: 'KM' });
    expect(s.transit.ready[0]).toMatchObject({ order: 'K1', units: 2 }); expect(s.transit.inTransit[0]).toMatchObject({ order: 'K2' });
    expect(s.customs.shipments[0]).toMatchObject({ ref: 'K3', held: true, holdReason: 'Mainlevée attendue', cif: 1000 });
    expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/admin/workspaces/shipping-customs/market/KM']);
    expect(src('scripts/v43-front/shipping-adapter.js')).not.toMatch(/method:|POST|PUT|PATCH|DELETE|localStorage/);
  });
});

test('C15 : la session Hub peut ouvrir le marché du dossier uniquement via le workspace autorisé', async () => {
  const calls = [];
  const session = { role: 'agent_hub', destinations: ['hub'], markets: [] };
  const fetchJson = async url => {
    calls.push(url);
    if (url.endsWith('/capabilities')) return session;
    return { transit: { ready: [], in_transit: [] } };
  };
  expect(await adapter.load(fetchJson, { market: 'KM' })).toMatchObject({ denied: true });
  expect(await adapter.load(fetchJson, { market: '../CM', fromHub: true })).toMatchObject({ denied: true });
  expect(await adapter.load(fetchJson, { market: 'KM', fromHub: true })).toMatchObject({
    market: 'KM', scopes: ['KM'], caps: session, fromHub: true, transit: { ready: [] }
  });
  expect(calls.filter(url => !url.endsWith('/capabilities'))).toEqual(['/api/admin/workspaces/shipping-customs/market/KM']);
  const denied = Object.assign(new Error('Marché interdit'), { status: 403 });
  await expect(adapter.load(async url => {
    if (url.endsWith('/capabilities')) return session;
    throw denied;
  }, { market: 'KM', fromHub: true })).rejects.toBe(denied);
});

test('C15–C18 : liste et dossier international relus dans le marché exact', async () => {
  const fetchJson = jest.fn(async () => ({}));
  await adapter.loadJourneys(fetchJson, 'KM');
  await adapter.loadJourney(fetchJson, 'KM', 'INT/77');
  expect(fetchJson.mock.calls.flat()).toEqual([
    '/api/admin/workspaces/shipping-customs/market/KM/international',
    '/api/admin/workspaces/shipping-customs/market/KM/international/INT%2F77'
  ]);
});
