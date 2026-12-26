/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat de Alertes & exceptions V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel de GET /api/admin/action-center/market/:code
 * (services/action-center-workspace.js publicSignal, PR #5407 : snooze échu projeté « open », aucune écriture) ; fixture des tests navigateur sans clé inconnue ;
 * refus (rôle non habilité, marché hors périmètre : aucun appel) ; « Non disponible » ; lecture seule (GET uniquement).
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/action-adapter.js');
const reader = require('../../scripts/v43-front/action-reader.js');
const fx = require('../e2e/pixel-v43/app-action');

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
const allKeys = (file, names) => new Set([...serverKeys(file, names), ...[...src(file).matchAll(/\b(\w+)\s*:/g)].map(m => m[1])]);
const WS = 'services/action-center-workspace.js';
const SIGNAL = new Set([...allKeys(WS, ['publicSignal']), 'entity', 'recommendation']); // propriétés abrégées du sérialiseur (`entity,` `recommendation,`)
const WORKSPACE = allKeys(WS, ['buildScopedWorkspace']);
const MARKET = new Set(['code', 'name', 'currency']);
const VARS = { $caps: serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']), $mk: new Set(['market_code', 'capabilities']), $w: WORKSPACE, $pg: new Set(['total', 'limit', 'offset']), $s: SIGNAL };

describe('contrat de l\'adaptateur Alertes & exceptions V43', () => {
  const reads = readsByVariable('scripts/v43-front/action-adapter.js');
  test('toutes les variables `$` sont classées', () => { expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]); });
  test('champs lus : présents dans le sérialiseur serveur (publicSignal, buildScopedWorkspace) ; pagination et marché du périmètre', () => {
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
    for (const k of ['total', 'limit', 'offset']) expect(src(WS) + src('services/signal-admin-service.js')).toContain(k);
    for (const k of ['code', 'name', 'currency']) expect(src(WS)).toContain(k + ': market.' + k);
  });
  test('lecture sans écriture déclarée (@db-write none), route GET du marché ; absence de reactivateExpiredSnoozes dans la lecture = condition de report (#5407), voir HANDOFF', () => {
    expect(src(WS)).toMatch(/@db-write\s+none/);
    expect(src('routes/admin-action-center.js')).toMatch(/router\.get\(\s*'\/market\/:marketCode'/);
  });
  test('la fixture des tests navigateur ne contient aucune clé inconnue du serveur', () => {
    const w = fx.workspace('KM', { name: 'Comores', currency: 'KMF', rows: [{ id: 'INC-001', priority: 'Critique', owner: 'transit', motif: 'Expédition en retard', status: 'Ouvert' }] }, null);
    expect(extra(w, union(WORKSPACE, MARKET, SIGNAL, new Set(['mode', 'label', 'market_dimension', 'market_note', 'market'])))).toEqual([]);
    expect(extra(w.signals[0], SIGNAL)).toEqual([]);
    expect(extra(w.summary, new Set(['total_active', 'urgent', 'warning', 'info', 'ops', 'economic', 'sourcing', 'disputes']))).toEqual([]);
  });
});
function union(...sets) { return new Set(sets.flatMap(s => [...s])); }

const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }], destinations: ['action'], ...over });
const model = { name: 'M', currency: 'KMF', rows: [{ id: 'INC-001', priority: 'Critique', owner: 'transit', motif: 'Retard', status: 'Ouvert' }, { id: 'INC-002', priority: 'Urgent', owner: 'hub', motif: 'Non conforme', status: 'Ouvert' }, { id: 'INC-009', priority: 'Normal', owner: 'finance', motif: 'Clos', status: 'Résolu' }] };
const route = calls => async u => {
  calls.push(u);
  if (u.includes('capabilities')) return caps('admin');
  return fx.workspace('KM', model, new URLSearchParams(u.split('?')[1] || '').get('status'));
};
describe('Alertes V43 : périmètre, refus, Non disponible, lecture seule', () => {
  test('périmètres : admin = marchés affectés ; tout autre rôle (destination action absente) : refusé', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator', { destinations: ['hub'] }))).toEqual([]);
    expect(adapter.build({ caps: caps('agent_relais', { destinations: ['relay'] }), market: 'KM', data: {} })).toEqual({ denied: true });
  });
  test('marché hors périmètre : aucun appel autre que les capacités ; marché refusé par le serveur : listes absentes (Non disponible)', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'ZZ' });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const refused = await adapter.load(async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('403'); e.status = 403; throw e; }, { market: 'KM' });
    expect(refused.denied).toBe(false); expect(refused.active).toBeNull(); expect(refused.history).toBeNull();
    const E = reader.make(refused, { esc: x => x }, 'M'); expect(E.rows()).toEqual([]); expect(E.count('En cours', 0)).toBe('Non disponible');
  });
  test('lecture : actifs et résolus par GET ; totaux serveur ; âge calculé, poste « Non disponible » ; GET uniquement', async () => {
    const calls = [];
    const s = await adapter.load(route(calls), { market: 'KM' });
    expect(calls.slice(1).sort()).toEqual(['/api/admin/action-center/market/KM', '/api/admin/action-center/market/KM?status=resolved']);
    expect(s.active.total).toBe(2); expect(s.history.total).toBe(1);
    const E = reader.make(s, { esc: x => x }, 'M'), rows = E.rows();
    expect(rows.map(r => [r.priority, r.status])).toEqual([['Critique', 'Ouvert'], ['Urgent', 'Ouvert'], ['À surveiller', 'Résolu']]);
    rows.forEach(r => expect(r.age).toMatch(/^(\d+ (h|j)|moins d’une heure|Non disponible)$/));
    expect(E.owner('customs')).toBe('Transitaire'); expect(E.owner(null)).toBe('Non disponible'); expect(E.post({})).toBe('Non disponible');
    // liste tronquée par la pagination : total serveur (En cours) ou « Non disponible » (jamais le nombre de lignes chargées)
    const part = { ...s, active: { total: 120, rows: s.active.rows } };
    expect(reader.make(part, { esc: x => x }, 'M').count('En cours', 2)).toBe(120);
    expect(reader.make(part, { esc: x => x }, 'M').count('En retard', 1)).toBe('Non disponible');
    expect(src('scripts/v43-front/action-adapter.js')).not.toMatch(/method:|POST|PUT|PATCH|DELETE|localStorage/);
  });
});

test('le périmètre délégué action exige la capacité sur le marché choisi', async () => {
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

describe('preuve du signal après mutation', () => {
  const request = { role:'market_operator', market:'KM', ref:'KSG-000001', expected:'resolved', actor:'acteur-1', receiptVersion:'2026-01-01T10:00:00Z' };
  const session = { role:request.role, destinations:['action'], markets:[{market_code:'KM',capabilities:['dashboard.market.read']}] };
  function page(offset, total, signals) {
    return { scope:{market:{code:'KM'}}, pagination:{offset,total}, signals };
  }

  test('relit la référence exacte sur une page suivante', async () => {
    const read=jest.fn().mockResolvedValueOnce({id:request.actor,role:request.role}).mockResolvedValueOnce(session)
      .mockResolvedValueOnce(page(0,2,[{signal_ref:'KSG-000002',status:'resolved'}]))
      .mockResolvedValueOnce(page(1,2,[{signal_ref:request.ref,status:'resolved',updated_at:request.receiptVersion}])).mockResolvedValueOnce({id:request.actor,role:request.role});
    await expect(adapter.verifySignal(read,request)).resolves.toBe('confirmed');
    expect(read.mock.calls[3][0]).toContain('offset=1&status=resolved');
  });

  test.each([
    [page(0,0,[]),'absent'],
    [page(0,1,[{signal_ref:request.ref,status:'open'}]),'different'],
    [page(1,1,[{signal_ref:request.ref,status:'resolved'}]),'uncertain'],
  ])('une lecture incomplète ou divergente ne confirme pas la mutation', async (payload, outcome) => {
    const read=jest.fn().mockResolvedValueOnce({id:request.actor,role:request.role}).mockResolvedValueOnce(session).mockResolvedValueOnce(payload);
    await expect(adapter.verifySignal(read,request)).resolves.toBe(outcome);
  });

  test('distingue la révocation de session et le refus de la lecture', async () => {
    const revoked=jest.fn().mockResolvedValueOnce({id:request.actor,role:request.role}).mockResolvedValue({...session,destinations:[]});
    await expect(adapter.verifySignal(revoked,request)).resolves.toBe('refused');
    expect(revoked).toHaveBeenCalledTimes(2);
    const denied=jest.fn().mockResolvedValueOnce({id:request.actor,role:request.role}).mockResolvedValueOnce(session).mockRejectedValueOnce(Object.assign(Error('Refus'),{status:403}));
    await expect(adapter.verifySignal(denied,request)).resolves.toBe('refused');
  });
});

test('un report relu avec une autre échéance ne confirme pas l’accusé reçu', async () => {
  const role = 'market_operator';
  const read = jest.fn().mockResolvedValueOnce({id:'agent',role}).mockResolvedValueOnce({ role, destinations: ['action'], markets: [
    { market_code: 'KM', capabilities: ['dashboard.market.read'] },
  ] }).mockResolvedValueOnce({scope:{market:{code:'KM'}},pagination:{offset:0,total:1},signals:[
    {signal_ref:'KSG-000001',status:'snoozed',snoozed_until:'2026-12-04T21:00:00Z'},
  ]});
  await expect(adapter.verifySignal(read,{market:'KM',role,actor:'agent',ref:'KSG-000001',expected:'snoozed',
    snoozedUntil:'2026-12-04T22:00:00Z'})).resolves.toBe('different');
  expect(read.mock.calls[2][0]).toContain('status=snoozed');
});

test('le Relais utilise exclusivement son lecteur agent et retrouve un report exact', async () => {
 const role='agent_relais';
 const session={role,destinations:['action']};
 const deadline=new Date(Date.now()+3600000).toISOString();
 const updated=new Date().toISOString();
 const page={role,signals:[{signal_ref:'KSG-000003',status:'snoozed',snoozed_until:deadline,updated_at:updated,actions:[]}],
  pagination:{offset:0,total:1}};
 const read=jest.fn().mockResolvedValueOnce({id:'agent',role}).mockResolvedValueOnce(session).mockResolvedValueOnce(page).mockResolvedValueOnce({id:'agent',role});
 await expect(adapter.verifySignal(read,{market:'—',role,actor:'agent',receiptVersion:updated,ref:'KSG-000003',expected:'snoozed',snoozedUntil:deadline})).resolves.toBe('confirmed');
 expect(read.mock.calls[2][0]).toBe('/api/agent/action-center?limit=100&offset=0&status=snoozed');
 const load=jest.fn().mockResolvedValueOnce(session).mockResolvedValueOnce(page);
 await expect(adapter.load(load)).resolves.toMatchObject({agent:true,role,scopes:[]});
 expect(load.mock.calls[1][0]).toBe('/api/agent/action-center');
});

test('un report échu ne confirme jamais un accusé même avec une échéance identique', async () => {
  const role='agent_relais', actor='agent', ref='KSG-000001';
  const date='2020-01-01T00:00:00Z';
  const read=jest.fn().mockResolvedValueOnce({id:actor,role})
    .mockResolvedValueOnce({role,destinations:['action']})
    .mockResolvedValueOnce({role,pagination:{offset:0,total:1},signals:[
      {signal_ref:ref,status:'snoozed',snoozed_until:date,updated_at:date},
    ]});
  await expect(adapter.verifySignal(read,{market:'KM',role,actor,ref,expected:'snoozed',snoozedUntil:date,receiptVersion:date})).resolves.toBe('different');
});

test('filtre priorité transmis aux deux lectures, jamais hors périmètre', async () => {
  const calls = [];
  const state = await adapter.load(route(calls), { market: 'KM', severity: 'critical' });
  expect(state.severity).toBe('critical');
  expect(calls.slice(1).sort()).toEqual(['/api/admin/action-center/market/KM?severity=critical', '/api/admin/action-center/market/KM?status=resolved&severity=critical']);
  calls.length = 0;
  expect((await adapter.load(route(calls), { market: 'ZZ', severity: 'critical' })).denied).toBe(true);
  expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
  await expect(adapter.load(route(calls), { market: 'KM', severity: 'unknown' })).rejects.toThrow('Invalid severity filter');
});

test('un résultat alertes retourné pour un autre marché ne peut pas être affiché', () => {
  const active=fx.workspace('KM', model, null);
  const history=fx.workspace('CM', model, 'resolved');
  const s=adapter.build({caps:caps('admin'),market:'CM',data:{active,history}});
  expect(s.active).toBeNull();
  expect(s.scope).toBeNull();
  expect(s.history.total).toBe(1);
});


test('cash alerts display only a structured projected amount, never parse a legacy KMF title',()=>{
 const market='CM', w={scope:{market:{code:market,name:'Cameroun',currency:'XAF'}},pagination:{total:1},signals:[{signal_ref:'KSG-000099',signal_type:'cash_expiring',title:'Cash non couvert — 4 991 KMF',amount_display:{value:6655,unit:'XAF',label:'6 655 XAF'}}]};
 const project=()=>adapter.build({caps:caps('admin'),market,data:{active:w}}).active.rows[0].title;
 expect(project()).toBe('Cash non couvert — 6 655 XAF');
 w.signals[0].amount_display={value:null,unit:'XAF',label:null};
 expect(project()).toBe('Cash non couvert — montant non disponible');
 delete w.signals[0].amount_display;
 expect(project()).not.toContain('KMF');
});
