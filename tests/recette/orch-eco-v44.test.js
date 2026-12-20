'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const ECO=require('../../scripts/recette/local/orchestrator/eco.cjs'),GR=require('../../scripts/recette/local/orchestrator/guided-run.cjs');
const LG='P16.4-ECO-GA',cp=(fields,at)=>({at,proof:{fields}});
test('ECO.07 : attestation sans simulation observee invalidee, historique archive append-only',()=>{
 const store={entries:{[LG+'.KM.ECO_STEP_VALIDATION_simulation']:{x:1},'P16.4-ECO.KM.ECO.07':{x:2},[LG+'.KM.CENTER']:{x:3}}};
 const r=ECO.reconcileSimulationAttestation(store,{lot:LG,market:'KM',validation:{recorded_at:'2026-12-20T10:00:00Z'},at:'t'});
 assert.equal(r.valid,false);assert.equal(r.invalidated.length,2);assert.ok(store.entries[LG+'.KM.CENTER']);assert.equal(store.invalidations.length,2);assert.deepEqual(store.invalidations[0].entry,{x:1});
});
test('ECO.07 : valide seulement si simulation UI+HTTP 200+persisted=false observee AVANT l attestation',()=>{
 const f={verified:true,persisted:false,http:200,uiObserved:true};
 assert.equal(ECO.simulationAttestationValid({validation:{recorded_at:'2026-12-20T11:00:00Z'},simCp:cp(f,'2026-12-20T10:00:00Z')}).ok,true);
 assert.equal(ECO.simulationAttestationValid({validation:{recorded_at:'2026-12-20T09:00:00Z'},simCp:cp(f,'2026-12-20T10:00:00Z')}).reason,'P16_ECO_ATTESTATION_BEFORE_SIMULATION');
 assert.equal(ECO.simulationAttestationValid({validation:{recorded_at:'2026-12-20T11:00:00Z'},simCp:cp({verified:true,persisted:false},'2026-12-20T10:00:00Z')}).ok,false);
 assert.equal(ECO.reconcileSimulationAttestation({entries:{}},{lot:LG,market:'KM',validation:{recorded_at:'2026-12-20T11:00:00Z'}}).valid,false);
 assert.equal(ECO.judge('ECO.07',{journey:{steps:ECO.IDS.map(id=>({id,status:'DONE',proof:{source:'PREPARATION'}})),progress:{},availability:{policy_approved:true}},pg:{policy:{complete:true,effectiveNotFuture:true},validations:{simulation:{justification:'x'.repeat(12),evidence_ref:'REF'}},simulationReadOnly:true,simulationBeforeAttestation:false}}).state,'RESERVE');
});
test('ECO.09 : ACTIVE preexistant sans audit posterieur a la politique = jamais ouverture du scenario',()=>{
 const policy={version:'v1',recorded_at:'2026-12-20T10:00:00Z'};
 assert.equal(ECO.openingCorrelation({marketId:'m',lifecycle:'ACTIVE',policy,audits:[{market_id:'m',lifecycle:'ACTIVE',occurred_at:'2026-12-19T10:00:00Z'}]}).case,'ACTIVE_PREEXISTANT');
 assert.equal(ECO.openingCorrelation({marketId:'m',lifecycle:'ACTIVE',policy,audits:[{market_id:'autre',lifecycle:'ACTIVE',occurred_at:'2026-12-20T11:00:00Z'}]}).ok,false);
 const ok=ECO.openingCorrelation({marketId:'m',lifecycle:'ACTIVE',policy,audits:[{market_id:'m',lifecycle:'ACTIVE',occurred_at:'2026-12-20T11:00:00Z'}]});assert.equal(ok.ok,true);assert.equal(ok.version,'v1');
 assert.equal(ECO.openingCorrelation({marketId:'m',lifecycle:'ACTIVE',policy:null,audits:[]}).reason,'P16_ECO_OPEN_POLICY_VERSION_UNPROVEN');
});
test('ECO.12 : historique absent (RESERVE) distinct de violation append-only (FAIL)',()=>{
 assert.equal(ECO.historyVerdict({count:0}).state,'RESERVE');assert.equal(ECO.historyVerdict({count:0}).reason,'P16_ECO_HISTORY_ABSENT');
 assert.equal(ECO.historyVerdict({count:3,backdated:1}).state,'FAIL');assert.equal(ECO.historyVerdict({count:3,duplicateVersions:1}).reason,'P16_ECO_HISTORY_APPEND_ONLY_VIOLATION');
 assert.equal(ECO.historyVerdict({count:2}).state,'PASS');
});
test('fail-closed : premiere precondition non satisfaite => aval NOT_EXECUTED ; abort immediat sauf reconciliation',()=>{
 const h=ECO.createHalt();assert.equal(h.tripped(),false);h.trip('A');h.trip('B');assert.equal(h.why,'A');assert.deepEqual(h.rowFor('X'),{id:'X',state:'NOT_EXECUTED',reason:'A'});
 assert.equal(ECO.abortDecision({stopped:true,reconciling:false}),'ABORT_NOW');assert.equal(ECO.abortDecision({stopped:true,reconciling:true}),'DEFER_UNTIL_RECONCILED');assert.equal(ECO.abortDecision({stopped:false,reconciling:true}),'CONTINUE');
});
test('ECO.08 : confirmation c sans demande en attente = ignoree explicitement, jamais un succes suppose',async()=>{
 const ctl=GR.createController({sleep:async()=>{}});
 assert.equal(ctl.command('c'),'IGNORED');
 const p=ctl.confirm({id:'x'});assert.equal(ctl.command('c'),true);assert.equal(await p,'confirm');
 const out=[];const inp=new (require('node:events'))();inp.resume=()=>{};inp.pause=()=>{};GR.attachKeys(ctl,{input:inp,output:{write:x=>out.push(x)}});inp.emit('data','c');assert.match(out.join(''),/aucune confirmation en attente/);
});
test('Overlay : transparent aux clics, justification complete (lignes), phases preparation/confirmation/validation distinctes',()=>{
 const js=GR.overlayInitScript();
 assert.match(js,/pointer-events:none/);assert.match(js,/PREPARATION/);assert.match(js,/CONFIRMATION/);assert.match(js,/VALIDATION EFFECTIVE/);assert.match(js,/white-space:pre-wrap/);assert.match(js,/__recetteGuideYield/);
 const op={eco:'ECO.08',title:'t',index:1,total:2,objective:'o',data:['a'],expected:'e',confirm:true};
 assert.equal(GR.overlayPayload(op,'running').phase,'PREPARATION');assert.equal(GR.overlayPayload(op,'running','VALIDEE').phase,'VALIDEE');
});
// ---- v44-final-4 : ECO.07 re-attestation, verdict agrege, abort etiquete, wrapper XR ----
const EC=require('../../scripts/recette/local/orchestrator/exit-codes.cjs'),GD=require('../../scripts/recette/local/orchestrator/guided.cjs');
test('ECO.07 : re-attestation apres simulation = reference nouvelle derivee du run ; rejeu idempotent jamais preuve',()=>{
 const base='RECETTE-FICTIF-KM-A-VAL-SIMULATION',a=ECO.simulationAttestationRef(base,'p16-2026-12-20T14-52-56-758Z-1e10ce');
 assert.notEqual(a,base);assert.equal(a,base+'-8Z1e10ce');
 assert.notEqual(ECO.simulationAttestationRef(base,'run-aaaaaaaa1'),ECO.simulationAttestationRef(base,'run-bbbbbbbb2'));
 assert.equal(ECO.idempotentReplayIsNotProof({recorded:false}),true);assert.equal(ECO.idempotentReplayIsNotProof({recorded:true}),false);
 // l'ancienne ligne (anterieure a la simulation) est invalide, la nouvelle (posterieure) valide
 const f={verified:true,persisted:false,http:200,uiObserved:true},simCp=cp(f,'2026-12-20T10:00:00Z');
 assert.equal(ECO.simulationAttestationValid({validation:{recorded_at:'2026-12-20T09:00:00Z'},simCp}).ok,false);
 assert.equal(ECO.simulationAttestationValid({validation:{recorded_at:'2026-12-20T10:05:00Z'},simCp}).ok,true);
});
test('verdict agrege = pire etat : un FAIL ne donne jamais P16_PASS',()=>{
 assert.equal(EC.aggregateVerdict([{state:'PASS'},{state:'FAIL'}],true),'P16_FAIL');
 assert.equal(EC.aggregateVerdict([{state:'PASS'},{state:'BLOCKED'}],true),'P16_BLOCKED');
 assert.equal(EC.aggregateVerdict([{state:'PASS'}],true),'P16_PASS');
 assert.equal(EC.aggregateVerdict([{state:'PASS'}],false),'P16_NOT_PROVEN');
 assert.equal(EC.aggregateVerdict([{state:'FAIL'},{state:'NOT_EXECUTED'}],false),'P16_FAIL');
});
test('abort integrite (ecriture inattendue) n est pas etiquete operateur',()=>{
 assert.equal(new GD.OperatorStop('abort','G','INTEGRITE:WRITE').message,'P16_ABORTED_BY_INTEGRITY_GUARD:WRITE');
 assert.equal(new GD.OperatorStop('abort','G','OPERATEUR').message,'P16_ABORTED_BY_OPERATOR');
 assert.equal(new GD.OperatorStop('abort','G').message,'P16_ABORTED_BY_OPERATOR');
});
test('komerce.ps1 : cause exacte du wrapper, preconditions XR explicites, XR independant de KM, priorSha',()=>{
 const s=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../scripts/recette/local/komerce.ps1'),'utf8');
 assert.match(s,/\[CAUSE\] exception=/);assert.match(s,/LOCAL_P16_ECO_OPEN_NEEDS_POLICY_FILE/);assert.match(s,/LOCAL_P16_ECO_OPEN_NEEDS_INTERACTIVE_CONSOLE/);
 assert.match(s,/independant de la certification KM/);assert.match(s,/if\(\$xrRep\)\{/);
 assert.match(s,/\$priorSha='[^']*51b36d018dd0c436702155d874996594bc27629c/);
});
