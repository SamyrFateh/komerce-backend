'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const O='../../scripts/recette/local/orchestrator/';
const {EXIT,exitCodeFor}=require(O+'exit-codes.cjs');
const prof=require(O+'profitability.cjs');
const hist=require(O+'reconcile-history.cjs');
const cons=require(O+'consolidate.cjs');
const readers=require(O+'historical-readers.cjs');
const probe=require(O+'family-probe.cjs');
const recipes=require(O+'recipes-registry.cjs');
const lots=require('../../scripts/recette/local/p16/Lots-P16.cjs');
const idn=require(O+'identity.cjs');

test('B2 codes de sortie distincts : certifie, NOT_PROVEN, FAIL, BLOCKED', () => {
  assert.equal(exitCodeFor({rows:[{state:'PASS'}],certifiedOk:true}),EXIT.CERTIFIED);
  assert.equal(exitCodeFor({rows:[{state:'PASS'},{state:'NOT_EXECUTED'}],certifiedOk:false}),EXIT.NOT_PROVEN);
  assert.equal(exitCodeFor({rows:[{state:'PASS'},{state:'RESERVE'}],certifiedOk:false}),10);
  assert.equal(exitCodeFor({rows:[{state:'BLOCKED'}],certifiedOk:false}),30);
  assert.equal(exitCodeFor({rows:[{state:'BLOCKED'},{state:'FAIL'}],certifiedOk:false}),20);
  assert.equal(exitCodeFor({rows:[],fatal:true}),1);
  assert.equal(new Set(Object.values(EXIT)).size,5);
  const run=fs.readFileSync(path.join(__dirname,O,'../p16/Run-P16.cjs'),'utf8');
  assert.match(run,/exitCodeFor\(\{rows,certifiedOk:ok/);assert.ok(!/if\(!ok&&!\(MODE==='readback'/.test(run));
});
test('B2 rentabilite : contrat canonique, jamais de resultat complet fabrique', () => {
 const base={basis:'CANONICAL_MATURE_ORDER_PERIOD_DECISION',evaluationSnapshot:'SEPARATE_CANONICAL_DECISION_READ',fullEconomicResult:false,status:'AVAILABLE_ON_MATURE_COHORT',reason:null,gateStatus:'COVERED',matureOrderCount:4,contributionKmf:'100.00',structureKmf:'50.00',coverageRatio:'2'};
 assert.equal(prof.evaluate(null,null).reason,'P16_PROFITABILITY_EVIDENCE_SHAPE_UNKNOWN');
 assert.equal(prof.evaluate({...base,status:'NOT_DECISIONAL',matureOrderCount:null,reason:'DECISION_UNAVAILABLE'},null).reason,'P16_CANONICAL_DECISION_NOT_READY');
 assert.equal(prof.evaluate({...base,matureOrderCount:2},null).reason,'P16_NON_DECISIONAL_NO_SOURCE_OBSERVATIONS');
 assert.equal(prof.evaluate({observationCount:99,decisional:true},{decisional:true}).state,'RESERVE');
 assert.equal(prof.evaluate({...base,matureOrderCount:null,source:{orderCount:99}},null).state,'RESERVE');
 assert.equal(prof.evaluate({...base,structureKmf:'0.00'},null).reason,'P16_DECISION_AMOUNTS_UNAVAILABLE');
 for(const gateStatus of ['COVERED','UNCOVERED']){const result=prof.evaluate({...base,gateStatus},null);assert.equal(result.state,'RESERVE');assert.equal(result.reason,'P16_FULL_ECONOMIC_RESULT_NOT_PROVEN');assert.equal(result.detail.cohortDecisionVerified,true);}
});
const row=(o={})=>({id:'P16.5.KM.CAPABILITY_GRANT_REVOKE',state:'PASS',detail:{membership:'M1',initial:['pricing.read'],final:['pricing.read'],grant:200,revoke:200},...o});
const facts=(o={})=>({membershipId:'M1',activeCaps:['pricing.read'],capRows:[{capability:'pricing.cost_component.update',revoked_at:'t'},{capability:'pricing.read',revoked_at:null}],auditCount:null,...o});
test('B2 reconciliation historique des droits : suffisante seulement si HTTP, base, membership et PG concordent', () => {
  const C='pricing.cost_component.update';
  assert.equal(hist.judge({row:row(),facts:facts(),capability:C}).sufficient,true);
  assert.deepEqual(hist.judge({row:row({detail:{...row().detail,revoke:500}}),facts:facts(),capability:C}).why,['HTTP_NOT_200_200']);
  assert.ok(hist.judge({row:row(),facts:facts({membershipId:'OTHER'}),capability:C}).why.includes('MEMBERSHIP_MISMATCH'));
  assert.ok(hist.judge({row:row(),facts:facts({activeCaps:['pricing.read',C]}),capability:C}).why.includes('PG_FINAL_STATE_NOT_BASELINE'));
  assert.ok(hist.judge({row:row(),facts:facts({capRows:[]}),capability:C}).why.includes('NO_REVOKED_ROW_IN_PG'));
  assert.ok(hist.judge({row:row(),facts:facts({auditCount:1}),capability:C}).why.includes('AUDIT_ROWS_MISSING'));
  assert.equal(hist.judge({row:row(),facts:facts({auditCount:4}),capability:C}).auditChecked,true);
  assert.deepEqual(hist.judge({row:null,facts:facts(),capability:C}).why,['NO_HISTORICAL_PASS_ROW']);
});
test('B2 recherche du rapport historique : prefere le rapport indique, sinon le plus recent du cache', () => {
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'h-'));
  const w=(d,rows)=>{fs.mkdirSync(path.join(cache,d));fs.writeFileSync(path.join(cache,d,'report.json'),JSON.stringify({rows}));};
  w('p16-2026-12-19T01-00-00-000Z-aaaaaa',[row({state:'BLOCKED'})]);w('p16-2026-12-19T01-45-21-657Z-6eb704',[row()]);w('p16-2026-12-19T02-35-19-583Z-96bb5c',[{id:'P16.2.KM.CENTER',state:'ACQUIS'}]);
  const f=hist.findHistoricalReport(cache,path.join(cache,'p16-2026-12-19T01-45-21-657Z-6eb704','report.json'),'KM');
  assert.ok(f&&f.row.state==='PASS');assert.ok(hist.findHistoricalReport(cache,null,'KM'));assert.equal(hist.findHistoricalReport(cache,null,'CM'),null);
});
function fakeH(rowsPg,{hist:histRows,entries={}}={}){
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'hr-'));
  fs.mkdirSync(path.join(cache,'p16-2026-12-19T01-45-21-657Z-6eb704'));fs.writeFileSync(path.join(cache,'p16-2026-12-19T01-45-21-657Z-6eb704','report.json'),JSON.stringify({rows:histRows}));
  const store={entries};const pin={durable:'D',instance:'I',instanceHistory:[]};
  return {store,H:{env:{KOMERCE_RECIPE_CACHE:cache},report:{},log(){},sha:idn.sha,store:()=>store,saveStore(){},mkCp:(id,ref,c,proof,h)=>({id,target:{durable:'D',fingerprint:'I'},business:{ref},proof:{hash:h,fields:proof}}),db:{query:async()=>({rows:[]})}}};
}
test('B2 historyReconcile : preuve suffisante => checkpoint historique, aucun nouveau geste ; insuffisante => rien d\'ecrit', async () => {
  const C='pricing.cost_component.update';
  const ctx=(H,okCaps=['pricing.read'])=>({email:'p16.viewer.km@komerce.test',mid:'M1',CAP:C,gid:'P16.5.KM.CAPABILITY_GRANT',contract:'c',
    pgRows:async()=>[{capability:C,revoked_at:'t'}],active:async()=>okCaps,proofOf:async st=>({state:st})});
  let e=fakeH(null,{hist:[row()]});
  await lots._historyReconcile(e.H,{key:'KM'},ctx(e.H));
  assert.ok(e.store.entries['P16.5.KM.CAPABILITY_GRANT']);assert.equal(e.store.entries['P16.5.KM.CAPABILITY_GRANT'].historical.http.grant,200);assert.equal(e.H.report.historyReconciliation[0].sufficient,true);
  e=fakeH(null,{hist:[row()]});await lots._historyReconcile(e.H,{key:'KM'},ctx(e.H,['pricing.read',C]));
  assert.deepEqual(e.store.entries,{});assert.equal(e.H.report.historyReconciliation[0].sufficient,false);
  e=fakeH(null,{hist:[row()],entries:{'P16.5.KM.CAPABILITY_GRANT':{x:1}}});await lots._historyReconcile(e.H,{key:'KM'},ctx(e.H));
  assert.equal(e.H.report.historyReconciliation,undefined,'checkpoint existant : aucune relecture');
});
test('B2 consolidation : ancien BLOCKED/FAIL resolu = resolu (historique garde), ligne V7.6 remplacee sans double comptage', () => {
  const e=(o)=>({recipe:'P16',target:'P16',market:'KM',actor:'admin',state:'PASS',at:'2026-12-19T01:00:00Z',runId:'r',...o});
  const c=cons.consolidate([
    e({step:'P16.5.KM.CAPABILITY_PRECONDITION',state:'BLOCKED',reason:'P16_REF_NOT_FOUND_MEMBERSHIP_KM',at:'2026-12-18T20:00:00Z'}),
    e({step:'P16.5.KM.CAPABILITY_GRANT_REVOKE',state:'PASS',actor:null}),
    e({step:'P16.5.KM.CAPABILITY_GRANT',state:'ACQUIS',at:'2026-12-19T05:00:00Z'}),e({step:'P16.5.KM.CAPABILITY_REVOKE',state:'ACQUIS',at:'2026-12-19T05:00:00Z'}),
    e({step:'P16.2.KM.FAMILY',state:'FAIL',reason:'X',at:'2026-12-19T01:00:00Z',actor:'market_operator'}),e({step:'P16.2.KM.FAMILY',state:'ACQUIS',at:'2026-12-19T04:00:00Z'})]);
  assert.equal(c.totals.BLOCKED,0);assert.equal(c.totals.FAIL,0);assert.equal(c.totals.ACQUIS,3);assert.equal(c.totals.PASS,0);
  assert.equal(c.resolved.length,2);assert.ok(c.resolved.some(x=>x.state==='BLOCKED'&&x.resolvedBy.includes('P16.5.KM.CAPABILITY_GRANT')));assert.ok(c.resolved.some(x=>x.state==='FAIL'));
  assert.equal(c.superseded.length,1);assert.equal(c.verdict,'GREEN');assert.match(cons.renderText(c),/resolus/);
  // un FAIL non resolu reste actif
  const c2=cons.consolidate([e({step:'S',state:'FAIL',reason:'X'})]);assert.equal(c2.totals.FAIL,1);assert.equal(c2.resolved.length,0);
});
test('B2 selection des marches explicite et coherente (source du runner et du lanceur)', () => {
  const run=fs.readFileSync(path.join(__dirname,O,'../p16/Run-P16.cjs'),'utf8');
  assert.match(run,/for\(const p of SELECTED\)/);assert.ok(!/if\(STEPS\.includes\('P16\.2'\)\)for\(const p of PERIMS\)/.test(run));
  assert.match(run,/report\.selection=/);
  const ps=fs.readFileSync(path.join(__dirname,O,'../komerce.ps1'),'utf8');
  assert.match(ps,/GROUPE\|KM\|CM\|CG/);assert.match(ps,/selection explicite/);
});
test('B2 uniformite V44 : le cockpit n\'ouvre plus la page canonique sans option explicite', () => {
  const run=fs.readFileSync(path.join(__dirname,O,'../p16/Run-P16.cjs'),'utf8');
  assert.match(run,/P16_INTERFACE_NOT_V44/);assert.match(run,/ALLOW_CANONICAL/);
  assert.ok(!/entries=p\.market\?\['\/admin\/workspaces\/pricing\?market=/.test(run));
});
test('B2 epinglage du runtime : verifie puis explicite, une seule reserve (pas de doublon)', () => {
  const run=fs.readFileSync(path.join(__dirname,O,'../p16/Run-P16.cjs'),'utf8');
  assert.match(run,/runtimeDigestVerifiedAt/);assert.ok(!/P16_RUNTIME_DIGEST_FIRST_PIN/.test(run));assert.match(run,/x!=='RUNTIME_DIGEST_NOT_PINNED'/);
});
test('B9 lecteurs de preuves historiques : P15 82/82 en DRY_RUN, ledger G6 jamais PASS, cache absent = NOT_EXECUTED', () => {
  const p15=readers.p15();assert.equal(p15[0].state,'ACQUIS');assert.equal(p15[0].proofKind,'DRY_RUN');assert.equal(p15[0].units,82);
  const g6=readers.g6Ledger();assert.equal(g6.length,46);assert.ok(g6.every(x=>['RESERVE','NOT_EXECUTED'].includes(x.state)));
  const miss=readers.cacheReports('P14BIS-MARKET-RO','p14-market-readonly-',{cache:path.join(os.tmpdir(),'nope-'+Date.now())});assert.equal(miss[0].state,'NOT_EXECUTED');
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'cr-'));fs.mkdirSync(path.join(cache,'p14-market-readonly-1'));
  fs.writeFileSync(path.join(cache,'p14-market-readonly-1','report.json'),JSON.stringify({rows:[{id:'a',state:'PASS'},{id:'b',ok:false,reason:'x'}]}));
  const r=readers.cacheReports('P14BIS-MARKET-RO','p14-market-readonly-',{cache});assert.deepEqual(r.map(x=>x.state),['PASS','FAIL']);
  assert.doesNotThrow(()=>cons.consolidate([...p15,...g6,...r].map(cons.normalize)));
});
test('B9 24 familles : statut explicite et verifiable, commande de qualification pour chaque NOT_EXECUTED', () => {
  const all=probe.probeAll({});assert.equal(all.length,24);
  const allowed=new Set(['ACQUIS','NOT_EXECUTED','NOT_APPLICABLE','FAIL']);
  for(const r of all){
    assert.ok(allowed.has(r.status),r.id);
    if(r.status==='NOT_APPLICABLE')assert.ok(r.justification&&r.justification.length>20,r.id);
    if(r.status==='NOT_EXECUTED'){assert.ok(r.qualifyCommand,r.id+' sans commande de qualification');assert.ok(r.reason,r.id+' sans raison');}
    if(r.status==='ACQUIS'){assert.ok(Object.values(r.checks).every(c=>c.state==='PASS'),r.id);}
    if(r.status!=='NOT_APPLICABLE')for(const k of ['runner','dependencies','historicalProofs','resume','replay','consolidation'])assert.ok(r.checks[k]&&r.checks[k].state,r.id+'.'+k);
  }
  assert.deepEqual(all.filter(r=>r.status==='FAIL').map(r=>r.id),[],'aucune famille en echec statique');
  for(const id of ['P13-M06-FINAL','P14BIS-MARKET-RO','P15-DRYRUN','G6-CAMPAIGN-LOCAL','G6-NEGATIVES','V44-ERGO-AUDIT','V44-PANEL-GUIDE','V44-LINK-CENSUS']){
    const r=all.find(x=>x.id===id);for(const k of ['runner','dependencies','replay','consolidation'])assert.equal(r.checks[k].state,'PASS',id+'.'+k);
  }
  assert.equal(all.find(x=>x.id==='P15-DRYRUN').status,'ACQUIS');assert.equal(all.find(x=>x.id==='P15-DRYRUN').checks.historicalProofs.state,'PASS');
  const m=recipes.buildMatrix(['scripts/recette/local/orchestrator/orch-cli.cjs'],{probes:all});assert.ok(m.rows.every(r=>r.status));
});
