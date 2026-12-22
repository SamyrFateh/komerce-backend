'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const L=path.join(__dirname,'..','..','scripts','recette','local'),ORCH=path.join(L,'orchestrator');
const ECO=require(path.join(ORCH,'eco.cjs')),WL=require(path.join(ORCH,'write-allowlist.cjs')),RSM=require(path.join(ORCH,'resume.cjs'));
const run=fs.readFileSync(path.join(L,'p16','Run-P16.cjs'),'utf8'),lots=fs.readFileSync(path.join(L,'p16','Lots-P16.cjs'),'utf8');
const ps=fs.readFileSync(path.join(L,'komerce.ps1'),'utf8'),sup=fs.readFileSync(path.join(L,'p16','Install-P16-Supervisor.ps1'),'utf8');
const journey=(over={})=>({steps:ECO.IDS.map(id=>({id,status:'DONE',detail:'',...(ECO.KEY_OF[id]?{proof:{source:'PREPARATION'}}:{})})),progress:{done:12,total:12},availability:{policy_approved:true},...over});
const prep={justification:'Validation du responsable marche',evidence_ref:'revue://km',recorded_at:'2026-12-19T10:00:00Z'};
const pgOk={policy:{complete:true,effectiveNotFuture:true,version:'V1'},historyCount:1,historyAppendOnly:true,refusals:true,crossWriteRefused:true,adjustment:{opened:true,openedAt:'2026-12-01T00:00:00Z',revisionsAfterOpening:1},simulationReadOnly:true,revisionPreviewVerified:true,activationControlVerified:true,validations:Object.fromEntries(Object.values(ECO.KEY_OF).map(k=>[k,prep]))};
const params=()=>({KM:{version:'KM-1',window_days:30,maturity_threshold:0.9,coverage_threshold:1,max_disposition_ratio:0.05,source:'proprietaire',evidence_ref:'decision://km',rationale:'Politique KM validee.',eco_attestations:Object.fromEntries(ECO.ATT.map(k=>[k,'Validation du responsable marche']))}});

test('ECO : 12 controles, KM pilote en premier puis CM/CG',()=>{
 assert.equal(ECO.IDS.length,12);assert.equal(ECO.IDS[0],'ECO.01');assert.equal(ECO.IDS[11],'ECO.12');
 assert.deepEqual(ECO.order(['CG','CM','KM']),['KM','CG','CM']);
});
test('ECO : aucune valeur par defaut — parametres absents, incomplets ou non numeriques refuses',()=>{
 assert.equal(ECO.policyParams(null,'KM').reason,'P16_ECO_POLICY_PARAMETERS_NOT_PROVIDED');
 assert.equal(ECO.policyParams(params(),'CM').reason,'P16_ECO_POLICY_PARAMETERS_NOT_PROVIDED');
 const p=params();delete p.KM.source;assert.equal(ECO.policyParams(p,'KM').reason,'P16_ECO_POLICY_PARAMETER_MISSING_source');
 const q=params();q.KM.window_days='abc';assert.match(ECO.policyParams(q,'KM').reason,/NOT_NUMERIC_window_days/);
 const r=params();r.KM.eco_attestations.floor='court';assert.equal(ECO.policyParams(r,'KM').reason,'P16_ECO_POLICY_ATTESTATION_MISSING_floor');
 assert.equal(ECO.policyParams(params(),'KM').ok,true);
});
test('ECO : la reserve P16_CANONICAL_DECISION_NOT_READY ne disparait pas sans politique approuvee reelle (aucun PASS artificiel)',()=>{
 const pending=journey({steps:ECO.IDS.map(id=>({id,status:['ECO.01'].includes(id)?'DONE':'TODO',detail:'a faire'})),progress:{done:1,total:12},availability:{policy_approved:false}});
 const pg={policy:null,historyCount:0,refusals:true};
 for(const id of ECO.IDS.slice(1,9))assert.equal(ECO.judge(id,{journey:pending,pg}).state,'RESERVE',id);
 assert.equal(ECO.judge('ECO.12',{journey:pending,pg}).state,'RESERVE');
 // le serveur dit DONE mais PG n'a aucune politique : jamais PASS
 assert.equal(ECO.judge('ECO.08',{journey:journey(),pg:{policy:null,historyCount:0}}).state,'RESERVE');
 // une politique future n'est pas une politique approuvee
 assert.equal(ECO.judge('ECO.09',{journey:journey(),pg:{...pgOk,policy:{...pgOk.policy,effectiveNotFuture:false}}}).state,'RESERVE');
 const prof=require(path.join(ORCH,'profitability.cjs'));
 assert.equal(prof.evaluate({basis:'CANONICAL_MATURE_ORDER_PERIOD_DECISION',evaluationSnapshot:'SEPARATE_CANONICAL_DECISION_READ',fullEconomicResult:false,status:'NOT_DECISIONAL',matureOrderCount:null,reason:'POLICY_DOES_NOT_COVER_CANONICAL_PERIOD'},null).reason,'P16_CANONICAL_DECISION_NOT_READY');
});
test('ECO : cas positif — politique approuvee + preuves reelles = 12 PASS ; simulation non verifiee sans ecriture = RESERVE',()=>{
 for(const id of ECO.IDS)assert.equal(ECO.judge(id,{journey:journey(),pg:pgOk}).state,'PASS',id);
 assert.equal(ECO.judge('ECO.07',{journey:journey(),pg:{...pgOk,simulationReadOnly:null}}).reason,'P16_ECO_SIMULATION_NOT_VERIFIED_READ_ONLY');
 assert.equal(ECO.judge('ECO.10',{journey:journey(),pg:{...pgOk,adjustment:{opened:true,openedAt:'2026-12-01T00:00:00Z',revisionsAfterOpening:0}}}).reason,'P16_ECO_ADJUSTMENT_EVIDENCE_ABSENT');
 assert.equal(ECO.judge('ECO.12',{journey:journey(),pg:{...pgOk,crossWriteRefused:false}}).reason,'P16_ECO_SCOPE_REFUSAL_NOT_PROVEN');
});
test('ECO : avant ouverture ECO.10/11 = NOT_EXECUTED, forme serveur inconnue = FAIL',()=>{
 const j=journey();j.steps.find(s=>s.id==='ECO.10').status='LATER';j.steps.find(s=>s.id==='ECO.11').status='LATER';
 assert.equal(ECO.judge('ECO.10',{journey:j,pg:pgOk}).state,'NOT_EXECUTED');assert.equal(ECO.judge('ECO.11',{journey:j,pg:pgOk}).state,'NOT_EXECUTED');
 assert.equal(ECO.judge('ECO.01',{journey:{steps:[]},pg:pgOk}).state,'FAIL');
});
test('ECO : reprise exacte au premier controle manquant',()=>{
 const e={};for(const id of ECO.IDS.slice(0,4))e[ECO.LOT+'.KM.'+id]={ok:true};
 assert.equal(ECO.firstMissing(e,'KM'),'ECO.05');assert.equal(ECO.firstMissing(e,'CM'),'ECO.01');
 assert.equal(ECO.firstMissing(e,'KM',cp=>cp.ok&&false),'ECO.01','un checkpoint invalide est un controle manquant');
 for(const id of ECO.IDS)e[ECO.LOT+'.KM.'+id]={ok:true};assert.equal(ECO.firstMissing(e,'KM'),null);
});
test('ECO : consolidation Groupe — echec marche = FAIL, reserve = RESERVE, tout PASS = PASS',()=>{
 const all=['KM','CM','CG'].flatMap(m=>ECO.IDS.map(id=>({id:ECO.LOT+'.'+m+'.'+id,state:'PASS'})));
 assert.equal(ECO.groupVerdict(all).state,'PASS');
 assert.equal(ECO.groupVerdict(all.slice(0,12)).state,'RESERVE');
 assert.equal(ECO.groupVerdict(all.map((r,i)=>i===0?{...r,state:'NOT_EXECUTED'}:r)).state,'RESERVE');
 assert.equal(ECO.groupVerdict([{id:'a',state:'PASS'},{id:'b',state:'RESERVE'}]).state,'RESERVE');
 assert.equal(ECO.groupVerdict([{id:'a',state:'FAIL'}]).state,'FAIL');
});
test('ECO : ecriture de politique = une seule autorisation d\'allow-list, operateur du marche, fixture P16, une insertion',()=>{
 const id='P16.4-ECO.KM.ECO_POLICY',t='pricing_market_decision_policy_events',b={[t]:{count:'1',hash:'a'}};
 assert.equal(WL.kindOf(id),'ECO_POLICY');
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_ECO_POLICY',before:b,after:{[t]:{count:'2',hash:'b'}}}).ok,true);
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'admin',objectRef:'P16_KM_ECO_POLICY',before:b,after:{[t]:{count:'2',hash:'b'}}}).violations[0].code,'ACTOR_NOT_ALLOWED');
 assert.equal(WL.evaluateStep({id,perim:'GROUPE',actorRole:'market_operator',objectRef:'P16_KM_ECO_POLICY',before:b,after:{[t]:{count:'2',hash:'b'}}}).violations[0].code,'MARKET_NOT_ALLOWED');
 assert.ok(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_ECO_POLICY',before:b,after:{[t]:{count:'3',hash:'b'}}}).violations.some(v=>v.code==='INSERT_COUNT_OUT_OF_RANGE'));
 assert.ok(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_ECO_POLICY',before:b,after:b}).violations.some(v=>v.code==='EXPECTED_INSERT_ABSENT'));
 assert.ok(WL.requiredTables().includes(t));
 assert.match(run,/pricing_market_decision_policy_events\$/,'le snapshot PG couvre la table de politique');
});
test('ECO : modes readback/resume/replay/new conserves et ECO selectionnable',()=>{
 for(const m of ['readback','resume','replay','new'])assert.ok(RSM.MODES.includes(m),m);
 assert.ok(RSM.selects(['P16.4-ECO'],'P16.4-ECO.KM.ECO_POLICY'));
 assert.match(run,/'P16\.4-ECO'/);assert.match(run,/run4Eco/);assert.match(lots,/run4Eco/);
 assert.match(ps,/P16\[\.\]\(\?:\[2-7\]\|4-ECO\|4-ERGO\|4-LOC\)/);assert.match(ps,/'P16\.4-ECO'/);
});
test('ECO : ecriture native seulement sur autorisation explicite, mode non readback et fichier proprietaire ; aucun UUID code en dur',()=>{
 assert.match(ps,/LOCAL_P16_ECO_WRITE_REQUIRES_MODE_AND_POLICY_FILE/);assert.match(ps,/KOMERCE_P16_ECO_WRITE/);
 const eco=lots.slice(lots.indexOf('// ===================== P16.4-ECO'),lots.indexOf('// ===================== P16.5'));
 assert.match(eco,/P16_ECO_WRITE_NOT_AUTHORIZED/);assert.match(eco,/KOMERCE_P16_ECO_POLICY_FILE/);
 assert.doesNotMatch(eco,/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
 assert.doesNotMatch(eco,/INSERT INTO|UPDATE pricing|DELETE FROM/i,'le runner PG reste en lecture seule');
 assert.doesNotMatch(eco,/PASS.*P16_CANONICAL_DECISION_NOT_READY/);
});
test('Superviseur : arret cible par PID + identite + port ; jamais de kill global ni M06',()=>{
 assert.match(sup,/'Stop','Restart'/);assert.match(sup,/function ChildIdentity/);assert.match(sup,/LOCAL_SUPERVISOR_PID_DOES_NOT_OWN_P16_PORT/);
 assert.match(sup,/LOCAL_SUPERVISOR_TARGET_IS_M06/);assert.match(sup,/LOCAL_SUPERVISOR_RESTART_NOT_VALIDATED/);assert.match(sup,/LOCAL_SUPERVISOR_SAME_PID_AFTER_RESTART/);
 assert.match(sup,/p16-child\.json/);
 assert.doesNotMatch(sup,/Get-Process\s+(-Name\s+)?['"]?node|Stop-Process\s+-Name|taskkill|killall/i);
 assert.match(sup,/Stop-Process -Id \$target/);
});

test('eco-final : Node orphelin du port P16 arrete par PID uniquement apres preuve d identite (jamais global, jamais M06)',()=>{
 const ps=require('fs').readFileSync(require('path').join(__dirname,'../../scripts/recette/local/komerce.ps1'),'utf8');
 assert.match(ps,/\$op -ne \$m06pid/);assert.match(ps,/P16_ORPHAN_IDENTITY_REFUSED/);assert.match(ps,/\$ci2\.CreationDate -eq \$ci\.CreationDate/);
 assert.match(ps,/ExecutablePath -ieq \$node/);
 assert.match(ps,/\$ci\.CommandLine -like "\*\$rt\\server\.js\*"/);
 assert.match(ps,/Stop-Process -Id \$op -Force/);
 assert.doesNotMatch(ps,/Stop-Process\s+-Name|taskkill|killall|Get-Process\s+(-Name\s+)?['"]?node/i);
});

test('mode assistant : selecteurs data-* stables et reprise a ECO.03 sans rejeu ECO.01/02',()=>{
  assert.equal(ECO.ASSIST.step('ECO.03'),'[data-eco-step="ECO.03"]');
  assert.equal(ECO.ASSIST.validate,'[data-eco-validate]');
  assert.equal(ECO.assistTarget({[ECO.LOT+'.KM.ECO.01']:{},[ECO.LOT+'.KM.ECO.02']:{}},'KM'),'ECO.03');
  assert.match(lots,/assistEnter\(F,eco\)/);
});
