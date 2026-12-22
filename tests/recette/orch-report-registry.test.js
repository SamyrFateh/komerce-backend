'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const cons=require('../../scripts/recette/local/orchestrator/consolidate.cjs');
const refs=require('../../scripts/recette/local/orchestrator/ref-resolver.cjs');
const recipes=require('../../scripts/recette/local/orchestrator/recipes-registry.cjs');
const {RESERVES}=require('../../scripts/recette/local/orchestrator/reserves.cjs');
const cli=require('../../scripts/recette/local/orchestrator/orch-cli.cjs');
const ev=(o)=>({recipe:'P16',step:'P16.3.KM.BUDGET_V1',target:'P16',market:'KM',actor:'admin',version:'v',instance:'i',proofHash:'h1',state:'PASS',runId:'r1',at:'2026-12-19T01:00:00Z',...o});

test('B7 aucun double comptage : PASS puis relecture ACQUIS de la meme preuve = une entree', () => {
  const c=cons.consolidate([ev({}),ev({state:'ACQUIS',runId:'r2',at:'2026-12-19T02:00:00Z'}),ev({state:'ACQUIS',runId:'r3',at:'2026-12-19T03:00:00Z'})]);
  assert.equal(c.entriesCount,1);assert.equal(c.evidenceCount,3);assert.equal(c.duplicatesMerged,2);
  assert.equal(c.totals.ACQUIS,1);assert.equal(c.totals.PASS,0);assert.equal(c.entries[0].sameProofReread,true);assert.deepEqual(c.entries[0].runs,['r1','r2','r3']);
});
test('B7 un run readback NOT_EXECUTED n\'ecrase pas un PASS ; un FAIL posterieur = regression', () => {
  let c=cons.consolidate([ev({}),ev({state:'NOT_EXECUTED',reason:'READBACK_NO_WRITE',runId:'r2',at:'2026-12-19T02:00:00Z'})]);
  assert.equal(c.totals.PASS,1);assert.equal(c.totals.NOT_EXECUTED,0);
  c=cons.consolidate([ev({}),ev({state:'FAIL',reason:'X',runId:'r2',at:'2026-12-19T02:00:00Z'})]);
  assert.equal(c.totals.FAIL,1);assert.deepEqual(c.regressions,[c.entries[0].key]);assert.equal(c.verdict,'NOT_GREEN');
  c=cons.consolidate([ev({state:'FAIL',reason:'X'}),ev({runId:'r2',at:'2026-12-19T02:00:00Z'})]);
  assert.equal(c.totals.PASS,1);assert.equal(c.verdict,'GREEN');
});
test('B7 sept etats, justification obligatoire, marche/acteur distinguent les entrees', () => {
  const all=['ACQUIS','PASS','FAIL','BLOCKED','RESERVE','NOT_EXECUTED','NOT_APPLICABLE'].map((s,i)=>ev({step:'S'+i,state:s,reason:'r'}));
  const c=cons.consolidate(all);assert.deepEqual(Object.keys(c.totals),cons.STATES);assert.ok(cons.STATES.every(s=>c.totals[s]===1));
  assert.throws(()=>cons.normalize(ev({state:'NOT_APPLICABLE'})),{code:'NOT_APPLICABLE_REQUIRES_JUSTIFICATION'});
  assert.throws(()=>cons.normalize(ev({state:'RESERVE'})),{code:'EVIDENCE_REASON_REQUIRED'});
  assert.throws(()=>cons.normalize(ev({state:'PASS',proofKind:'NONE'})),{code:'EVIDENCE_PASS_WITHOUT_PROOF'});
  assert.throws(()=>cons.normalize({recipe:'x'}),/EVIDENCE_FIELDS_MISSING/);
  assert.equal(cons.consolidate([ev({market:'KM'}),ev({market:'CM'}),ev({actor:'market_operator'})]).entriesCount,3);
});
test('B7 dry-run et simulation ne gonflent jamais le total de preuves reelles ; autre base exclue', () => {
  const c=cons.consolidate([ev({}),ev({step:'D',proofKind:'DRY_RUN',recipe:'P15-DRYRUN',target:'M06'}),ev({step:'F',durable:'OTHER'})],{durableByTarget:{P16:'D1'}});
  assert.equal(c.realProofOk,1);assert.equal(c.notRealOk,1);assert.equal(c.foreign.length,1);assert.equal(c.entriesCount,2);
  assert.match(cons.renderText(c),/Preuve REELLE OK : 1/);
});
test('B7 lecture des rapports P16 multi-executions + agregats historiques sans double comptage', () => {
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'orch-'));
  const mk=(d,rows,t)=>{fs.mkdirSync(path.join(cache,d));const f=path.join(cache,d,'report.json');fs.writeFileSync(f,JSON.stringify({target:{sha:'s',fingerprint:'i'},actor:{role:'admin'},rows}));fs.utimesSync(f,t,t);};
  mk('p16-2026-12-19T01-00-00-000Z-aaaaaa',[{id:'P16.2.KM.CENTER',perim:'KM',state:'PASS',pg:{id:1}},{id:'P16.5.KM.RELAIS_CREATE',perim:'KM',state:'FAIL',reason:'X'}],new Date('2026-12-19T01:00:00Z'));
  mk('p16-2026-12-19T02-00-00-000Z-bbbbbb',[{id:'P16.2.KM.CENTER',perim:'KM',state:'ACQUIS',pg:{id:1}},{id:'P16.5.KM.RELAIS_CREATE',perim:'KM',state:'PASS',pg:{id:2}},{id:'P16.4.KM.BUDGET_PROJECTION',perim:'KM',state:'RESERVE',reason:'P16_NO_OBS'}],new Date('2026-12-19T02:00:00Z'));
  const {ev:evs,runs}=cli.loadEvidence(cache);assert.equal(runs,2);assert.equal(evs.length,5);
  const hist=cli.historicalAcquis(new Set(evs.map(e=>e.recipe)));
  assert.ok(!hist.some(h=>h.recipe==='P16-QUALIF'),'agregat P16 ecarte quand le detail existe');
  assert.ok(hist.some(h=>h.recipe==='M06-JOURNEY'&&h.state==='ACQUIS'));
  const c=cons.consolidate([...evs,...hist.map(cons.normalize)]);
  assert.equal(c.byRecipe.P16.ACQUIS,1);assert.equal(c.byRecipe.P16.PASS,1);assert.equal(c.byRecipe.P16.RESERVE,1);assert.equal(c.byRecipe.P16.FAIL,0);
  assert.equal(c.verdict,'GREEN_WITH_RESERVES');
  assert.equal(cli.main(['report','--cache',cache]),0);
});
test('B5 resolution par reference avec controle d\'unicite (aucun UUID en dur)', async () => {
  const db=rows=>({query:async()=>({rows})});
  const U='d9572bd2-9d96-4ff1-a483-9b1faa911170';
  assert.equal((await refs.resolveMembership(db([{id:U}]),{email:'e',market:'KM'})).id,U);
  await assert.rejects(refs.resolveMembership(db([]),{email:'e',market:'KM'}),{code:'P16_REF_NOT_FOUND_MEMBERSHIP_KM'});
  await assert.rejects(refs.resolveMembership(db([{id:U},{id:U.replace('d9','da')}]),{email:'e',market:'KM'}),{code:'P16_REF_AMBIGUOUS_MEMBERSHIP_KM'});
  await assert.rejects(refs.resolveOne(db([{id:'not-a-uuid'}]),'X','SELECT 1',[]),{code:'P16_REF_BAD_ID_X'});
  await assert.rejects(refs.resolveOne(db([]),'X','DELETE FROM t',[]),{code:'P16_REF_SQL_NOT_SELECT'});
  assert.equal(refs.operatorEmail('CM'),'e2e.market.operator.cm@komerce.test');assert.equal(refs.viewerEmail('CG'),'p16.viewer.cg@komerce.test');
  const root=path.resolve(__dirname,'../../scripts/recette/local/p16');
  for(const f of ['Run-P16.cjs','Lots-P16.cjs'])assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(fs.readFileSync(path.join(root,f),'utf8')),f+' contient un UUID en dur');
});
test('B9 matrice exhaustive : chaque fichier de recette dans une seule famille, zero orphelin, hors-orchestrateur justifie', () => {
  let files;try{files=cp.execFileSync('git',['ls-files'],{cwd:path.resolve(__dirname,'../..'),maxBuffer:1e8}).toString().split('\n').filter(Boolean);}catch{return;}
  const m=recipes.buildMatrix(files);
  assert.deepEqual(m.orphans,[]);
  assert.equal(m.filesTotal,files.filter(recipes.inScope).length,'pas de double comptage');
  for(const r of m.rows){
    if(r.integrated==='NON')assert.ok(r.justification&&r.justification.length>20,r.id+' hors orchestrateur sans justification');
    else{assert.ok(r.command,r.id+' sans commande');assert.equal(r.executedInThisLot,'NOT_EXECUTED');assert.ok(r.notExecutedReason,r.id+' sans raison NOT_EXECUTED');}
  }
  const ids=m.rows.map(r=>r.id);for(const need of ['M06-JOURNEY','P13-M06-FINAL','P14BIS-MARKET-RO','P15-DRYRUN','P16-QUALIF','G6-CAMPAIGN-LOCAL','V44-ERGO-AUDIT','V44-PANEL-GUIDE','E2E-PLAYWRIGHT'])assert.ok(ids.includes(need),need);
  assert.equal(m.rows.find(r=>r.id==='P15-DRYRUN').proofKind,'DRY_RUN');
  assert.match(recipes.renderMd(m),/\| P16-QUALIF \|/);
});
test('§6 reserves explicites : chacune avec raison, cloture et responsable', () => {
  assert.ok(RESERVES.length>=14);
  for(const r of RESERVES){assert.equal(r.state,'RESERVE');assert.ok(r.why&&r.action&&r.owner,r.id);}
  assert.equal(new Set(RESERVES.map(r=>r.id)).size,RESERVES.length);
});
test('B8 interactif : banniere metier, verdict d\'interface', () => {
  const ia=require('../../scripts/recette/local/orchestrator/interactive.cjs');
  const b=ia.banner({id:'S1',title:'T',metier:'M',market:'KM',role:'admin',object:'P16_KM_CENTRE',contract:'C'});
  for(const x of ['S1','M','KM','admin','P16_KM_CENTRE'])assert.ok(b.includes(x));
  assert.match(ia.banner({id:'S',market:null}),/Groupe/);
  assert.equal(ia.interfaceVerdict([{generation:'v44-r0'},{generation:'v44-r0'}]).state,'PASS');
  assert.equal(ia.interfaceVerdict([{generation:'v44-r0',main:true},{generation:null,main:true}]).state,'FAIL');
  assert.equal(ia.interfaceVerdict([{generation:'v44-r0',main:true},{generation:'canonical',main:false,embed:true}]).state,'PASS');
  assert.equal(ia.interfaceVerdict([{generation:'v44-r0',main:true},{generation:'canonical',main:false,embed:false}]).state,'RESERVE');
  assert.equal(ia.interfaceVerdict([]).state,'NOT_EXECUTED');
});
