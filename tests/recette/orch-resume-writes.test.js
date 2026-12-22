'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const rsm=require('../../scripts/recette/local/orchestrator/resume.cjs');
const wl=require('../../scripts/recette/local/orchestrator/write-allowlist.cjs');
const idn=require('../../scripts/recette/local/orchestrator/identity.cjs');
const lots=require('../../scripts/recette/local/p16/Lots-P16.cjs');

// ---- simulated H (checkpoints + PG as in-memory objects) ----
function makeEnv({mode='resume',only=[],pg={},entries={},pending={}}={}){
  const pin={durable:'D',instance:'I',instanceHistory:[]};
  const store={entries:{...entries},pending:{...pending}};
  const calls={ui:0,begin:0,end:0};
  const H={
    MODE:mode,ONLY:only,selects:rsm.selects,report:{rows:[]},log(){},sleep:async()=>{},pause:async()=>{},gate:async()=>true,banner:()=>'',
    sha:idn.sha,check:(x,c)=>{if(!x)throw Object.assign(new Error(c),{p16:c});},reasonOf:e=>e.p16||String(e.message),
    store:()=>store,saveStore(){},page:()=>null,dir:()=>'/tmp',actor:()=>({role:'market_operator'}),
    cpTargetOk:cp=>idn.checkpointTargetOk(cp,pin),
    cpValid:(cp,ref,h)=>idn.checkpointUsable(cp,pin,ref,h),
    mkCp:(id,ref,contract,proof,hash)=>({id,target:{durable:pin.durable,fingerprint:pin.instance},business:{ref},contract:{id:contract},proof:{hash,fields:proof}}),
    pendingOf:id=>store.pending[id]||null,clearPending:id=>{delete store.pending[id];},
    G:{async begin(id){calls.begin++;store.pending[id]={runId:'r'};},async end(id){calls.end++;delete store.pending[id];}},
    T:{fp:'I'},guide:{interactive:false},cur:{},stopped:null,
  };
  return {H,store,calls,pg};
}
const mkStep=(env,id,{exists=()=>null,onUi})=>lots._mk(env.H,{key:'KM',name:'KM',market:'KM'},'P16.5','RELAIS_CREATE','P16 KM Relais','creation','m','c',{
  reconcile:async()=>exists(),
  ui:async()=>{env.calls.ui++;if(onUi)onUi();return {status:201};},
  verify:async()=>{const r=exists();env.H.check(r,'P16_PG_ABSENT');return r;},pgMsg:'ok'});

test('B3/B4 reprise : objet deja valide + checkpoint valide => relu, aucune ecriture, aucune recreation', async () => {
  const obj={id:'u1',name:'P16 KM Relais'};const env=makeEnv({pg:{obj}});
  const s=mkStep(env,'x',{exists:()=>env.pg.obj});
  const h=env.H.sha(obj);env.store.entries['P16.5.KM.RELAIS_CREATE']=env.H.mkCp('P16.5.KM.RELAIS_CREATE','P16 KM Relais','c',obj,h);
  await lots._step(env.H,s);
  assert.equal(env.H.report.rows[0].state,'ACQUIS');assert.equal(env.calls.ui,0);assert.equal(env.calls.begin,0);
  assert.equal(env.H.report.rows[0].checkpoint,'EXISTANT_VALIDE');
});
test('B6 interruption apres ecriture reussie : objet present sans checkpoint + pending => rapproche, pending efface, pas de rejeu', async () => {
  const obj={id:'u1',name:'P16 KM Relais'};const env=makeEnv({pending:{'P16.5.KM.RELAIS_CREATE':{runId:'old'}}});env.pg.obj=obj;
  await lots._step(env.H,mkStep(env,'x',{exists:()=>env.pg.obj}));
  const r=env.H.report.rows[0];assert.equal(r.state,'ACQUIS');assert.equal(r.checkpoint,'RAPPROCHE');assert.match(r.recovered,/INTERRUPTION/);
  assert.equal(env.calls.ui,0);assert.deepEqual(env.store.pending,{});assert.ok(env.store.entries['P16.5.KM.RELAIS_CREATE']);
});
test('B4 nouvelle ecriture : un seul geste, checkpoint enregistre, puis 2e passage = ACQUIS sans geste (idempotence)', async () => {
  const env=makeEnv();
  const s=mkStep(env,'x',{exists:()=>env.pg.obj,onUi:()=>{env.pg.obj={id:'u2',name:'P16 KM Relais'};}});
  await lots._step(env.H,s);assert.equal(env.H.report.rows[0].state,'PASS');assert.equal(env.calls.ui,1);assert.equal(env.calls.end,1);
  await lots._step(env.H,s);assert.equal(env.H.report.rows[1].state,'ACQUIS');assert.equal(env.calls.ui,1);
});
test('B4 relecture (readback) : jamais d\'ecriture, NOT_EXECUTED si l\'objet est absent', async () => {
  const env=makeEnv({mode:'readback'});
  await lots._step(env.H,mkStep(env,'x',{exists:()=>env.pg.obj}));
  assert.equal(env.H.report.rows[0].state,'NOT_EXECUTED');assert.equal(env.calls.ui,0);assert.equal(env.calls.begin,0);
});
test('B4 rejeu cible : etape non selectionnee non executee', async () => {
  const env=makeEnv({mode:'replay',only:['BUDGET_V1']});
  await lots._step(env.H,mkStep(env,'x',{exists:()=>env.pg.obj}));
  assert.equal(env.H.report.rows[0].state,'NOT_EXECUTED');assert.equal(env.H.report.rows[0].reason,'NOT_SELECTED_FOR_TARGETED_REPLAY');assert.equal(env.calls.ui,0);
});
test('B3 checkpoint sans objet : refus (aucune recreation silencieuse)', async () => {
  const env=makeEnv();const obj={id:'u1'};
  env.store.entries['P16.5.KM.RELAIS_CREATE']=env.H.mkCp('P16.5.KM.RELAIS_CREATE','P16 KM Relais','c',obj,env.H.sha(obj));
  await lots._step(env.H,mkStep(env,'x',{exists:()=>null}));
  assert.equal(env.H.report.rows[0].state,'FAIL');assert.match(env.H.report.rows[0].reason,/CHECKPOINT_WITHOUT_OBJECT/);assert.equal(env.calls.ui,0);
});
test('B4 prerequis non execute => dependants NOT_EXECUTED (jamais BLOCKED)', async () => {
  const env=makeEnv({mode:'readback'});
  const a=mkStep(env,'a',{exists:()=>null});await lots._step(env.H,a);
  const b=lots._mk(env.H,{key:'KM',name:'KM',market:'KM'},'P16.5','RELAIS_SUSPEND','P16 KM Relais#s','t','m','c',{dead:'P16_PREREQ_'+a.id,reconcile:async()=>null,ui:async()=>({}),verify:async()=>({})});
  await lots._step(env.H,b);assert.equal(env.H.report.rows[1].state,'NOT_EXECUTED');
});
test('B4 planificateur : premiere etape non acquise, modes et allocation de run distincte', () => {
  const probes={A:{pgProof:{},usable:true},B:{pgProof:{},usable:false},C:{},D:{}};
  const plan=rsm.planResume(['A','B','C','D'],probes,{mode:'resume'});
  assert.deepEqual(plan.rows.map(r=>r.action),['REREAD','RECONCILE','WRITE','WRITE']);assert.equal(plan.firstPending,'C');assert.deepEqual(plan.writes,['C','D']);
  assert.equal(rsm.planResume(['A','C'],probes,{mode:'readback'}).writes.length,0);
  assert.equal(rsm.planResume(['A','C'],probes,{mode:'replay',only:['A']}).rows[1].action,'NOT_EXECUTED');
  assert.deepEqual(rsm.planResume(['X'],{X:{cp:{}}},{mode:'resume'}).refusals,['X']);
  assert.equal(rsm.planResume(['X'],{X:{pending:{}}},{mode:'resume'}).rows[0].class,'RETRY_AFTER_INTERRUPTION');
  const base=rsm.upgradeStore(null,{db:'d'});
  const r1=rsm.allocateRun(base,'resume',{now:new Date(0),rand:()=>'aaaaaa'});assert.equal(r1.run.suffixSeq,0);assert.equal(r1.store.replaySeq,0);
  const r2=rsm.allocateRun(r1.store,'new',{now:new Date(1),rand:()=>'bbbbbb'});const r3=rsm.allocateRun(r2.store,'replay',{only:['KM'],now:new Date(2),rand:()=>'cccccc'});
  assert.deepEqual([r2.run.suffixSeq,r3.run.suffixSeq],[1,2]);assert.notEqual(r2.run.runId,r3.run.runId);assert.equal(r3.store.runs.length,3);
  assert.equal(rsm.allocateRun(r3.store,'resume',{replaySeq:1}).run.suffixSeq,1);
  assert.throws(()=>rsm.allocateRun(r3.store,'resume',{replaySeq:9}),{code:'RECIPE_REPLAY_SEQ_UNKNOWN'});
  assert.throws(()=>rsm.normalizeMode('replay'),{code:'RECIPE_REPLAY_REQUIRES_ONLY'});
  assert.throws(()=>rsm.normalizeMode('new',{only:['x']}),{code:'RECIPE_NEW_RUN_FORBIDS_ONLY'});
  assert.throws(()=>rsm.normalizeMode('resume',{only:['x']}),{code:'RECIPE_RESUME_FORBIDS_ONLY'});
  assert.throws(()=>rsm.normalizeMode('magic'),{code:'RECIPE_MODE_UNKNOWN'});
});
test('B6 allow-list : ecritures attendues par etape, marche, acteur, objet', () => {
  const snap=o=>Object.fromEntries(Object.entries(o).map(([t,[c,h]])=>[t,{count:String(c),hash:h}]));
  const b=snap({relais:[3,'a'],providers:[2,'p'],economic_cost_centers:[5,'c'],some_audit_log:[10,'']});
  const ok=wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'market_operator',objectRef:'P16 KM Relais',before:b,after:{...b,relais:{count:'4',hash:'b'},some_audit_log:{count:'11',hash:''}}});
  assert.equal(ok.ok,true);
  const codes=r=>r.violations.map(v=>v.code+':'+(v.table||''));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'market_operator',objectRef:'P16 KM Relais',before:b,after:{...b,relais:{count:'4',hash:'b'},providers:{count:'3',hash:'q'}}})).includes('TABLE_NOT_ALLOWED_FOR_STEP:providers'));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'admin',objectRef:'P16 KM Relais',before:b,after:b})).includes('ACTOR_NOT_ALLOWED:'));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.GROUPE.RELAIS_CREATE',perim:'GROUPE',actorRole:'market_operator',objectRef:'P16 KM Relais',before:b,after:b})).includes('MARKET_NOT_ALLOWED:'));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'market_operator',objectRef:'Relais historique',before:b,after:{...b,relais:{count:'4',hash:'b'}}})).includes('OBJECT_NOT_RECIPE_OWNED:'));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'market_operator',objectRef:'P16 KM Relais',before:b,after:{...b,relais:{count:'6',hash:'b'}}})).includes('INSERT_COUNT_OUT_OF_RANGE:relais'));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'market_operator',objectRef:'P16 KM Relais',before:b,after:{...b,relais:{count:'2',hash:'b'}}})).includes('ROWS_DELETED:relais'));
  assert.ok(codes(wl.evaluateStep({id:'P16.5.KM.RELAIS_CREATE',perim:'KM',actorRole:'market_operator',objectRef:'P16 KM Relais',before:b,after:b})).includes('EXPECTED_INSERT_ABSENT:relais'));
  // mise a jour sans insertion : suspension ok, creation interdite de muter un autre referentiel
  assert.equal(wl.evaluateStep({id:'P16.5.KM.RELAIS_SUSPEND',perim:'KM',actorRole:'market_operator',objectRef:'P16 KM Relais#suspend',before:b,after:{...b,relais:{count:'3',hash:'z'}}}).ok,true);
  // refus / lecture : aucune mutation toleree, meme audit
  const neg=wl.evaluateStep({id:'P16.3.KM.NEG_BUDGET_REPLAY',perim:'KM',actorRole:'admin',objectRef:'x',before:b,after:{...b,some_audit_log:{count:'11',hash:''}}});
  assert.equal(neg.ok,false);assert.equal(neg.violations[0].code,'WRITE_ON_NON_WRITING_STEP');
  assert.equal(wl.evaluateStep({id:'P16.3.KM.NEG_BUDGET_REPLAY',perim:'KM',actorRole:'admin',objectRef:'x',before:b,after:b}).ok,true);
  assert.equal(wl.evaluateStep({id:'P16.9.KM.MYSTERY',perim:'KM',actorRole:'admin',objectRef:'P16_x',before:b,after:b}).violations[0].code,'STEP_KIND_NOT_IN_ALLOWLIST');
  // capacites : objet = compte viewer P16 uniquement
  const c=snap({membership_capabilities:[4,'a']});
  assert.equal(wl.evaluateStep({id:'P16.5.KM.CAPABILITY_GRANT',perim:'KM',actorRole:'market_operator',objectRef:'p16.viewer.km@komerce.test',before:c,after:{membership_capabilities:{count:'5',hash:'b'}}}).ok,true);
  assert.equal(wl.evaluateStep({id:'P16.5.KM.CAPABILITY_REVOKE',perim:'KM',actorRole:'market_operator',objectRef:'admin@komerce.km',before:c,after:{membership_capabilities:{count:'4',hash:'b'}}}).ok,false);
});
test('B6 bilan de run : derive couverte par les etapes ecrites, sinon refus ; run sans ecriture = zero derive', () => {
  const s={relais:{count:'1',hash:'a'},providers:{count:'1',hash:'a'}};
  assert.equal(wl.evaluateRun({before:s,after:s,writtenKinds:[]}).ok,true);
  assert.equal(wl.evaluateRun({before:s,after:{...s,relais:{count:'2',hash:'b'}},writtenKinds:[]}).ok,false);
  assert.equal(wl.evaluateRun({before:s,after:{...s,relais:{count:'2',hash:'b'}},writtenKinds:['RELAIS_CREATE']}).ok,true);
  const x=wl.evaluateRun({before:s,after:{...s,providers:{count:'2',hash:'b'}},writtenKinds:['RELAIS_CREATE']});
  assert.deepEqual(x.unexpected,['providers']);
  assert.deepEqual(wl.requiredTables().includes('membership_capabilities'),true);
});
test('B6 P16 ne mute pas M06', () => {
  assert.equal(wl.assertM06Untouched({counterBefore:'10',counterAfter:'10',journalBefore:'h',journalAfter:'h'}).ok,true);
  assert.deepEqual(wl.assertM06Untouched({counterBefore:'10',counterAfter:'12',journalBefore:'h',journalAfter:'g'}).violations,['M06_WRITE_COUNTER_CHANGED','M06_JOURNAL_CHANGED']);
  assert.equal(wl.assertM06Untouched({counterBefore:null,counterAfter:null,journalBefore:'h',journalAfter:'h'}).ok,false);
});
