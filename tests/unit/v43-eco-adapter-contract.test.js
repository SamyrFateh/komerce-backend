/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat de Prix & économie V43 (ECO V13, lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel
 * (services/economic-cost-center-read-model.js, economic-cost-reference-service.js, hub-internal-invoice-service.js, market-delegation-cost-statement-service.js) ;
 * la fixture des tests navigateur ne contient aucune clé inconnue ; refus (rôle, marché hors délégation), « Non disponible » (jamais zéro), aucune écriture.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/eco-adapter.js');
const views = require('../../scripts/v43-front/eco-views.js');
require('../../public/dashboards/v43/eco/eco-reference.js');
const fx = require('../e2e/pixel-v43/app-eco-finance');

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
/** Toutes les clés qu'un fichier de service produit : littéraux d'objet de toutes ses fonctions, alias SQL et colonnes qualifiées. */
function allKeys(file) {
  const text = src(file), names = [...text.matchAll(/(?:async )?function (\w+)/g)].map(m => m[1]);
  const sql = [...text.matchAll(/\bAS\s+"?(\w+)"?/gi)].map(m => m[1]).concat([...text.matchAll(/\b[a-z]{1,3}\.(\w+)/g)].map(m => m[1]));
  return new Set([...serverKeys(file, names), ...sql]);
}
const union = (...sets) => new Set(sets.flatMap(s => [...s]));
const READ = union(allKeys('services/economic-cost-center-read-model.js'), allKeys('services/economic-cost-reference-service.js'), allKeys('services/fx-authority.js'),
  new Set(['analyticalCenters', 'centerCode', 'family', 'post', 'mode', 'target', 'basis', 'source', 'rules', 'version', 'status', 'side', 'rate', 'from', 'to']));
const TABLE = table => { const schema = src('db/schema.sql'); const i = schema.indexOf('CREATE TABLE public.' + table + ' ('); return new Set([...schema.slice(i, schema.indexOf(');', i)).matchAll(/^\s+(\w+)\s+/gm)].map(m => m[1])); };
const STATEMENT = union(allKeys('services/hub-internal-invoice-service.js'), allKeys('services/market-delegation-cost-statement-service.js'), TABLE('hub_internal_invoices'), new Set(['status']));
const CAPS = serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']);
const VARS = { $caps: CAPS, $m: READ, $c: READ, $p: READ, $k: READ, $s: READ, $a: READ, $sh: READ, $cur: READ, $pf: READ, $r: READ, $d: READ, $l: READ, $h: READ, $cr: READ, $ar: READ, $x: READ, $mk: new Set(['market_code', 'capabilities']), $ln: STATEMENT, $def: READ, $b: STATEMENT, $t: STATEMENT, $v: STATEMENT, $i: STATEMENT };

describe('contrat de l\'adaptateur Prix & économie V43', () => {
  const reads = readsByVariable('scripts/v43-front/eco-adapter.js');
  test('toutes les variables `$` sont classées (aucune lecture hors contrat)', () => { expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]); });
  test('champs lus : présents dans le sérialiseur serveur correspondant', () => {
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
  });
  test('la fixture des tests navigateur ne contient aucune clé inconnue du serveur', () => {
    const known = k => !/^\d+\.\d{2}$/.test(k); // clés de la table de conversion (montants KMF -> montant converti)
    expect(extra(fx.costCenters('GROUP'), READ).filter(known)).toEqual([]);
    expect(extra(fx.costCenters('KM'), READ).filter(known)).toEqual([]);
    expect(extra(fx.hubInvoices('KM'), union(STATEMENT, new Set(['statement', 'evidence_hash', 'can_issue', 'invoice', 'EUR', 'XAF'])))).toEqual([]);
  });
});

const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: ['pricing.read'] }, { market_code: 'KM', capabilities: [] }], destinations: ['eco'], ...over });
describe('Prix & économie V43 : périmètre, refus, Non disponible', () => {
  const NOW = new Date('2026-11-30T09:00:00Z');
  test('admin : groupe + marchés affectés ; responsable marché : seulement pricing.read ; autres rôles : refusés', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['GROUP', 'CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator'))).toEqual(['CM']);
    expect(adapter.scopesFor(caps('agent_hub', { destinations: ['hub'] }))).toEqual([]);
    expect(adapter.scopesFor(caps('agent_relais', { destinations: ['relay', 'cash'] }))).toEqual([]);
    expect(adapter.build({ caps: caps('agent_hub', { destinations: ['hub'] }), scope: 'GROUP', period: '2026-11-01' })).toEqual({ denied: true });
  });
  test('marché hors délégation : aucun appel serveur, refus explicite', async () => {
    const calls = [];
    const s = await adapter.load(async u => { calls.push(u); return u.includes('capabilities') ? caps('market_operator') : {}; }, { scope: 'KM', period: '2026-11-01', now: NOW });
    expect(s.denied).toBe(true); expect(s.reason).toBe('scope');
    expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const g = await adapter.load(async u => { calls.push(u); return u.includes('capabilities') ? caps('market_operator') : {}; }, { scope: 'GROUP', period: '2026-11-01', now: NOW });
    expect(g.denied).toBe(true); expect(calls.filter(u => u.includes('cost-centers'))).toEqual([]);
  });
  test('lectures GET par périmètre et période (aucun paramètre inventé)', async () => {
    const calls = [];
    await adapter.load(async u => { calls.push(u); return u.includes('capabilities') ? caps('admin') : fx.costCenters('GROUP'); }, { now: NOW });
    await adapter.load(async u => { calls.push(u); return u.includes('capabilities') ? caps('admin') : fx.costCenters('CM'); }, { scope: 'CM', period: '2026-10-01', now: NOW });
    expect(calls.filter(u => u.includes('cost-centers'))).toEqual(['/api/admin/workspaces/pricing/cost-centers?periodStart=2026-11-01', '/api/admin/workspaces/pricing/market/CM/cost-centers?periodStart=2026-10-01']);
  });
  test('lecture refusée ou absente = indisponible, jamais zéro ; la maquette de rendu affiche « Non disponible »', async () => {
    const s = await adapter.load(async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('x'); e.status = 403; throw e; }, { now: NOW });
    expect(s.unavailable).toBe(true); expect(s.result).toBeUndefined();
    const el = { querySelector: () => ({ innerHTML: '' }) }; const nodes = {}; el.querySelector = id => (nodes[id] = nodes[id] || { innerHTML: '' });
    views.render(el, s, 'Vue d’ensemble', {});
    expect(nodes['#root'].innerHTML).toContain('data-projection="non-projete"');
    expect(nodes['#root'].innerHTML).not.toMatch(/0,00|>0</);
  });
  test('valeurs serveur reprises telles quelles : six centres, résultat, FX, activité, Hub, consolidation, règles', () => {
    const s = adapter.build({ caps: caps('admin'), scope: 'GROUP', period: '2026-11-01', model: fx.costCenters('GROUP') });
    expect(s.centers.map(c => c.code)).toEqual(['PUR', 'LOG', 'MKT', 'SAL', 'SAV', 'STR']);
    expect(s.result).toMatchObject({ status: 'PROVISIONAL', result: '-3230.39', currency: 'EUR', fxStatus: 'GOVERNED_FIXED_PARITY_PROJECTION', coveragePercent: '56.03' });
    expect(s.activity.transport.shown).toBe(fx.costCenters('GROUP').activityCurrencyProjection.amounts[s.activity.transport.kmf]);
    expect(s.hub.posts[0].label).toBe('Personnel Hub'); expect(s.consolidation.centers).toHaveLength(6); expect(s.rules.rules[0].post).toBe('Marchandises');
    expect(s.centers[1].balance.availableEur).toBe('3646.00');
  });
  test('résultat non établi : jamais converti en zéro, motifs conservés', () => {
    const m = fx.costCenters('KM'); m.profitability.marketPeriodResult = { status: 'NOT_RECONCILED', reasons: ['SALES_INCOMPLETE'], resultKmf: null, display: { currency: 'KMF', fxStatus: 'NO_RESULT', result: null } };
    const s = adapter.build({ caps: caps('admin'), scope: 'KM', period: '2026-11-01', model: m });
    expect(s.result.result).toBeNull(); expect(s.result.reasons).toEqual(['SALES_INCOMPLETE']);
  });
  test('un centre non initialisé reste « non provisionné », une conversion absente reste null', () => {
    const m = fx.costCenters('KM'); m.centers = m.centers.slice(1); m.activityCurrencyProjection.amounts = {};
    const s = adapter.build({ caps: caps('admin'), scope: 'KM', period: '2026-11-01', model: m });
    expect(s.centers[0]).toMatchObject({ code: 'PUR', provisioned: false }); expect(s.activity.transport.shown).toBeNull();
  });
  test('refacturation : admin seul ; relevé KMF + EUR/XAF fournis par le serveur ; marché sans relevé = null', async () => {
    const st = adapter.build({ caps: caps('admin'), scope: 'GROUP', period: '2026-11-01', model: fx.costCenters('GROUP') });
    const calls = []; const b = await adapter.loadBilling(async u => { calls.push(u); if (u.includes('/KM/')) return fx.hubInvoices('KM'); const e = new Error('x'); e.status = 403; throw e; }, st);
    expect(calls).toEqual(['/api/admin/market-settlements/markets/CM/hub-invoices?from=2026-11-01&to=2026-12-01', '/api/admin/market-settlements/markets/KM/hub-invoices?from=2026-11-01&to=2026-12-01']);
    expect(b.KM).toMatchObject({ totalKmf: '23614.45', eur: '48.00', xaf: '31486' }); expect(b.CM).toBeNull();
    const op = adapter.build({ caps: caps('market_operator'), scope: 'CM', period: '2026-11-01', model: fx.costCenters('CM') });
    expect(op.canBilling).toBe(false); expect(await adapter.loadBilling(async () => { throw new Error('appel interdit'); }, op)).toEqual({});
  });
  test('aucune écriture, aucun calcul métier ni stockage navigateur dans les sources du front', () => {
    for (const f of ['eco-adapter.js', 'eco-views.js', 'eco-boot.js']) {
      const t = src('scripts/v43-front/' + f);
      expect(t).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)|localStorage|sessionStorage|indexedDB|reduce\(|Math\.(round|floor|ceil)/);
    }
  });
});
