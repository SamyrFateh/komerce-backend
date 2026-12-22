'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const O=path.join(__dirname,'..','..','scripts','recette','local','orchestrator');
const GD=require(path.join(O,'guided.cjs')),LOC=require(path.join(O,'loc.cjs')),ECO=require(path.join(O,'eco.cjs')),WL=require(path.join(O,'write-allowlist.cjs'));
const out={write(){}};
test('guide : confirmation explicite, pause et abandon sont des arrets controles',async()=>{
 const g=GD.createGuide({interactive:true,output:out,answers:['c']});assert.equal(await g.confirmWrite({id:'x'}),'confirm');
 await assert.rejects(()=>GD.createGuide({interactive:true,output:out,answers:['p']}).confirmWrite({id:'x'}),e=>e.operatorStop==='pause'&&/PAUSED/.test(e.p16));
 await assert.rejects(()=>GD.createGuide({interactive:true,output:out,answers:['a']}).confirmWrite({id:'x'}),e=>e.operatorStop==='abort');
 assert.equal(await GD.createGuide({interactive:true,output:out,answers:['s']}).confirmWrite({id:'x'}),'skip');
 assert.equal(await GD.createGuide({interactive:true,output:out,answers:['?','?','?','?','?']}).confirmWrite({id:'x'}).catch(e=>e.operatorStop),'pause');
 assert.equal(await GD.createGuide({interactive:false}).confirmWrite({id:'x'}),'confirm');
});
test('correlation : une offre, une commande, jamais ecrasees',()=>{
 let s=GD.corrSet({},'KM',{offer_id:'o1',order_id:null});s=GD.corrSet(s,'KM',{order_id:'c1'});
 assert.deepEqual(GD.corrGet(s,'KM'),{offer_id:'o1',order_id:'c1'});
 assert.throws(()=>GD.corrSet(s,'KM',{order_id:'c2'}),/CORRELATION_CONFLICT_order_id/);
 assert.deepEqual(GD.corrGet(s,'CM'),{});
});
test('preuves : historique, nouveau, reserve, non execute',()=>{
 const r=GD.evidenceSummary([{id:'a',state:'ACQUIS'},{id:'b',state:'PASS'},{id:'c',state:'RESERVE'},{id:'d',state:'NOT_EXECUTED'},{id:'e',state:'FAIL'}],{runId:'r'});
 assert.deepEqual([r.HISTORIQUE,r.NOUVEAU,r.RESERVE,r.NOT_EXECUTED,r.FAIL],[['a'],['b'],['c'],['d'],['e']]);
 assert.deepEqual(GD.ergoPending(new Set(['k1']),['k1','k2']),['k2']);
 assert.equal(GD.postedMatches({a:' x '},{b:'x'},[['a','b']]).ok,true);assert.equal(GD.postedMatches({a:'x'},{b:'y'},[['a','b']]).ok,false);
});
const base={offerId:'o',orderId:'c',orderOfferProductMatch:true,source:'LOCAL_STOCK',qty:2,paid:true,collected:2,stock:{before:10,afterPurchase:10,current:8},alloc:{active:2,consumed:0,released:0,restored:0},refunds:{count:1,sum:'10',total:'50'}};
test('LOC.09-11 : chaine correlee, reservation puis decrement exact',()=>{
 assert.equal(LOC.judgeChain('LOC.09',base).state,'PASS');
 assert.equal(LOC.judgeChain('LOC.09',{...base,stock:{before:10,afterPurchase:8}}).reason,'P16_LOC_PHYSICAL_DECREMENTED_AT_RESERVATION');
 assert.equal(LOC.judgeChain('LOC.10',{...base,alloc:{active:0,consumed:2,released:0}}).state,'PASS');
 assert.equal(LOC.judgeChain('LOC.10',{...base,alloc:{active:0,consumed:2,released:0},stock:{before:10,current:9}}).reason,'P16_LOC_DECREMENT_NOT_EXACT');
 assert.equal(LOC.judgeChain('LOC.10',{...base,alloc:{consumed:2,released:1}}).reason,'P16_LOC_DOUBLE_DECREMENT_OR_RELEASE');
 assert.equal(LOC.judgeChain('LOC.11',base).state,'PASS');
 assert.equal(LOC.judgeChain('LOC.11',{...base,refunds:{count:1,sum:'60',total:'50'}}).reason,'P16_LOC_REFUND_EXCEEDS_ORDER');
 assert.equal(LOC.judgeChain('LOC.11',{...base,refunds:{count:0,sum:'0',total:'50'}}).state,'RESERVE');
 assert.equal(LOC.judgeChain('LOC.09',{...base,orderOfferProductMatch:false}).state,'FAIL');
 assert.equal(LOC.judgeChain('LOC.09',{offerId:null}).reason,'P16_LOC_NO_CORRELATED_OFFER');
 assert.equal(LOC.judgeChain('LOC.10',{...base,source:'IMPORT'}).state,'FAIL');
 assert.equal(LOC.judgeLot({offerId:'o',lot:'r'}).state,'PASS');assert.equal(LOC.judgeLot({offerId:'o',lot:'r',customsLeak:true}).state,'FAIL');assert.equal(LOC.judgeLot({offerId:'o'}).state,'RESERVE');
});
test('ECO.09 : refus legitime / preparation complete / ouverture effective',()=>{
 const steps=ECO.IDS.map(id=>({id,status:'DONE'}));
 const j=(ac)=>({steps,progress:{},availability:{policy_approved:true},activation_control:ac});
 const pg=(o={})=>({policy:{complete:true,effectiveNotFuture:true,version:'v1'},activationControlVerified:false,opened:false,adjustment:{},...o});
 assert.equal(ECO.judge('ECO.09',{journey:j({ready_for_activation:false,blocker_codes:['X']}),pg:pg({})}).detail.case,'REFUS_LEGITIME');
 assert.equal(ECO.judge('ECO.09',{journey:j({ready_for_activation:true,economic_policy_ready:true}),pg:pg({activationControlVerified:true})}).detail.case,'PREPARATION_COMPLETE');
 const o=ECO.judge('ECO.09',{journey:j(null),pg:pg({opened:true,openingCorrelated:true,adjustment:{openedAt:'2026-12-19'}})});assert.equal(o.state,'PASS');assert.equal(o.detail.case,'OUVERTURE_EFFECTIVE');
 const pre=ECO.judge('ECO.09',{journey:j(null),pg:pg({opened:true,adjustment:{openedAt:'2026-12-19'}})});assert.equal(pre.state,'RESERVE');assert.equal(pre.reason,'P16_ECO_OPEN_PREEXISTING_UNCORRELATED');
 assert.equal(ECO.judge('ECO.10',{journey:j(null),pg:pg({adjustment:{opened:true,openedAt:null,revisionsAfterOpening:2}})}).state,'RESERVE');
});
test('allow-list : apercu/simulation lecture seule, lot local, observation operateur',()=>{
 assert.ok(WL.READ_ONLY.test('ECO_REVISION_PREVIEW'));assert.ok(WL.isWriteKind('LOC_LOT'));
 const r=WL.evaluateRun({before:{orders:{count:'1',hash:'a'}},after:{orders:{count:'2',hash:'b'}},writtenKinds:[]});assert.equal(r.ok,false);
 assert.equal(WL.evaluateRun({before:{orders:{count:'1',hash:'a'}},after:{orders:{count:'2',hash:'b'}},writtenKinds:[],observedTables:['orders']}).ok,true);
});
test('installateur : un candidat precedent deja installe n\'est pas une derive ; rollback verifiable',()=>{
 const cp=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),CAND=require(path.join(O,'candidate.cjs')),PA=require(path.join(O,'package-apply.cjs'));
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'cand2-')),g=(...a)=>cp.execFileSync('git',['-C',d,...a],{encoding:'utf8'}).trim(),put=(r,t)=>{fs.mkdirSync(path.dirname(path.join(d,r)),{recursive:true});fs.writeFileSync(path.join(d,r),t);};
 g('init','-q');g('config','user.email','t@t');g('config','user.name','t');
 put('services/a.js','1\n');g('add','-A');g('commit','-qm','b');const base=g('rev-parse','HEAD');
 put('services/a.js','2\n');g('add','-A');g('commit','-qm','p');const prior=g('rev-parse','HEAD');
 put('services/a.js','3\n');g('add','-A');g('commit','-qm','c');const sha=g('rev-parse','HEAD');
 const man=CAND.manifest({repo:d,base,sha,priors:[prior]}),pre={files:man.files,removed:man.removed};
 const rt=fs.mkdtempSync(path.join(os.tmpdir(),'rt-'));fs.mkdirSync(path.join(rt,'services'));fs.writeFileSync(path.join(rt,'services/a.js'),'2\n');
 assert.equal(PA.plan({worktree:rt,payload:d,pre}).drift.length,0);
 const bk=fs.mkdtempSync(path.join(os.tmpdir(),'bk-'));PA.apply({worktree:rt,payload:d,pre,backupDir:bk});assert.equal(fs.readFileSync(path.join(rt,'services/a.js'),'utf8'),'3\n');
 PA.rollback({worktree:rt,backupDir:bk});assert.equal(PA.verifyRollback({worktree:rt,pre,backupDir:bk}).ok,true);
 fs.writeFileSync(path.join(rt,'services/a.js'),'local edit\n');assert.equal(PA.plan({worktree:rt,payload:d,pre}).drift.length,1);
});
