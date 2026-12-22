'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os'),{PassThrough}=require('node:stream');
const L=path.join(__dirname,'..','..','scripts','recette','local');
const GR=require(path.join(L,'orchestrator','guided-run.cjs')),ECO=require(path.join(L,'orchestrator','eco.cjs')),WL=require(path.join(L,'orchestrator','write-allowlist.cjs'));
const scen=()=>['A','C','D'].map(l=>GR.loadScenario(l));
test('temporisation injectable : 3 s en tranches, pause gele le decompte, arret interrompt',async()=>{
 const slept=[];const c=GR.createController({sleep:async ms=>{slept.push(ms);}});
 await c.wait(GR.TIMING.pauseMs);assert.equal(slept.reduce((a,b)=>a+b,0),3000);assert.ok(slept.every(x=>x<=200));
 c.pause();let done=false;const w=c.wait(400).then(()=>{done=true;});await new Promise(r=>setImmediate(r));assert.equal(done,false);
 c.resume();await w;assert.equal(done,true);
 const c2=GR.createController({sleep:async()=>{c2.stop('x');}});await assert.rejects(()=>c2.wait(1000),e=>e.operatorStop==='abort');
 await assert.rejects(()=>c2.checkpoint(),e=>/ABORTED/.test(e.p16));assert.equal(c2.stopped,true);
});
test('pause/reprise/arret : touches console p/r/q et commandes overlay identiques',async()=>{
 const c=GR.createController({sleep:async()=>{}}),inp=new PassThrough(),out={write(){}};const off=GR.attachKeys(c,{input:inp,output:out});
 inp.write('p');assert.equal(c.state,'paused');inp.write('r');assert.equal(c.state,'running');
 c.command('p');assert.equal(c.paused,true);c.command('r');inp.write('q');assert.equal(c.stopped,true);assert.equal(c.reason,'OPERATEUR');
 off();assert.equal(inp.listenerCount('data'),0);
 const c3=GR.createController();inp.on('data',()=>{});const off2=GR.attachKeys(c3,{input:inp,output:out});inp.write('\u0003');assert.equal(c3.stopped,true);off2();
});
test('confirmation explicite : confirmer, sauter, et arret rejette',async()=>{
 const c=GR.createController();let p=c.confirm({id:'a'});assert.equal(c.awaitingConfirm.id,'a');c.command('c');assert.equal(await p,'confirm');
 p=c.confirm({id:'b'});c.command('s');assert.equal(await p,'skip');
 p=c.confirm({id:'c'});c.stop();await assert.rejects(()=>p,e=>e.operatorStop==='abort');
});
test('registre des anomalies : dedoublonnage, integrite toujours bloquante, json + md ecrits',()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'an-')),a=GR.createAnomalies({dir:d,now:()=>'T'});
 assert.ok(a.add({step:'s1',severity:'MINEUR',kind:'CONSOLE_ERROR',evidence:'x'}));assert.equal(a.add({step:'s1',severity:'MINEUR',kind:'CONSOLE_ERROR',evidence:'x'}),null);
 const w=a.add({step:'s2',severity:'INFO',kind:'WRITE_OUTSIDE_WHITELIST',evidence:'POST /x | y'});assert.equal(w.gravite,'BLOQUANT');assert.equal(a.hasIntegrity(),true);
 assert.throws(()=>a.add({step:'s',severity:'ZZ',kind:'K'}));
 const j=JSON.parse(fs.readFileSync(path.join(d,'anomalies.json'),'utf8'));assert.equal(j.total,2);assert.equal(j.anomalies[0].gravite,'BLOQUANT');assert.ok(j.anomalies[0].correction);
 const md=fs.readFileSync(path.join(d,'anomalies.md'),'utf8');assert.match(md,/Correction proposee/);assert.match(md,/POST \/x \\\| y/);
});
test('refus d\'ecriture hors liste blanche : autre marche, route inconnue, verbe, lifecycle non arme',()=>{
 const P='/api/admin/workspaces/pricing/market/KM/',u='11111111-2222-3333-4444-555555555555';
 for(const x of ['cost-centers/references','cost-centers/families/'+u+'/posts','cost-centers/posts/'+u+'/budget-revisions','cost-centers/posts/'+u+'/commitments','cost-centers/posts/'+u+'/actuals','cost-centers/commitments/'+u+'/movements','eco-validations','decision-policy','decision-policy/preview','simulate-impact'])
  assert.equal(GR.guardRequest({method:'POST',pathname:P+x}).allow,true,x);
 assert.equal(GR.guardRequest({method:'GET',pathname:'/api/anything'}).allow,true);
 const cm=GR.guardRequest({method:'POST',pathname:P.replace('KM','CM')+'decision-policy'});assert.equal(cm.allow,false);assert.equal(cm.kind,'TARGET_MISMATCH');
 assert.equal(GR.guardRequest({method:'POST',pathname:'/api/orders/1/pay'}).kind,'WRITE_OUTSIDE_WHITELIST');
 assert.equal(GR.guardRequest({method:'DELETE',pathname:P+'decision-policy'}).allow,false);assert.equal(GR.guardRequest({method:'PUT',pathname:P+'eco-validations'}).allow,false);
 assert.equal(GR.guardRequest({method:'POST',pathname:'/api/admin/markets/KM/lifecycle'}).allow,false);
 assert.equal(GR.guardRequest({method:'POST',pathname:'/api/admin/markets/KM/lifecycle',armed:['LIFECYCLE']}).allow,true);
 assert.equal(GR.guardRequest({method:'POST',pathname:'/api/admin/markets/M06/lifecycle',armed:['LIFECYCLE']}).kind,'TARGET_MISMATCH');
});
test('scenarios A/C/D : fictifs prefixes, KM, references distinctes ; non prefixe refuse',()=>{
 const s=scen();assert.deepEqual(GR.assertDistinct(s),[]);
 for(const x of s){assert.equal(x.market,'KM');assert.match(x.center.label,/RECETTE-FICTIF/);assert.match(x.policy.version,/^RECETTE-FICTIF-KM-[ACD]-/);}
 const bad=JSON.parse(JSON.stringify(s[0]));bad.family.label='Famille reelle';assert.ok(GR.validateScenario(bad,'A').some(e=>/NOT_PREFIXED:family.label/.test(e)));
 const b2=JSON.parse(JSON.stringify(s[0]));b2.post.code='post-x';assert.ok(GR.validateScenario(b2,'A').some(e=>/CODE_INVALID/.test(e)));
 const b3=JSON.parse(JSON.stringify(s[0]));b3.market='CM';assert.ok(GR.validateScenario(b3,'A').includes('SCENARIO_MARKET_NOT_KM'));
 const dup=JSON.parse(JSON.stringify(s[1]));dup.policy.version=s[0].policy.version;assert.ok(GR.assertDistinct([s[0],dup]).length>0);
 assert.throws(()=>GR.loadScenario('Z'),/UNKNOWN/);
});
test('operations ECO.03-12 : explications francaises, confirmation seulement ECO.08/ECO.09, kinds en liste blanche',()=>{
 const ops=GR.describeOps(scen()[0]);
 assert.deepEqual([...new Set(ops.map(o=>o.eco))],['ECO.03','ECO.04','ECO.05','ECO.06','ECO.07','ECO.08','ECO.09','ECO.10','ECO.11','ECO.12']);
 assert.deepEqual(ops.filter(o=>o.confirm).map(o=>o.eco),['ECO.08','ECO.09']);
 for(const o of ops){assert.ok(o.objective&&o.expected&&o.data.length);assert.match(GR.consoleBanner(o),/Objectif[\s\S]*Donnees[\s\S]*Attendu/);}
 for(const o of ops.filter(x=>!['HISTORY'].includes(x.key)&&!/^ECO_(SIMULATION|REVISION_PREVIEW)$/.test(x.key)))assert.ok(WL.isWriteKind(WL.kindOf('a.b.c.'+o.key)),o.key);
});
test('liste blanche d\'etape : references RECETTE-FICTIF admises, autres tables ou references refusees',()=>{
 const snap=(o={})=>({economic_cost_centers:{count:'1',hash:'a'},...o});
 const ok=WL.evaluateStep({id:'P16.4-ECO-GA.KM.CENTER',perim:'KM',actorRole:'admin',objectRef:'RECETTE-FICTIF-KM-A-CENTER',before:snap(),after:snap({economic_cost_centers:{count:'2',hash:'b'}})});assert.equal(ok.ok,true);
 const bad=WL.evaluateStep({id:'P16.4-ECO-GA.KM.CENTER',perim:'KM',actorRole:'admin',objectRef:'AUTRE_REF',before:snap(),after:snap({economic_cost_centers:{count:'2',hash:'b'}})});assert.ok(bad.violations.some(v=>v.code==='OBJECT_NOT_RECIPE_OWNED'));
 const inj=WL.evaluateStep({id:'P16.4-ECO-GA.KM.CENTER',perim:'KM',actorRole:'admin',objectRef:'RECETTE-FICTIF-KM-A-CENTER',before:snap({orders:{count:'1',hash:'a'}}),after:snap({economic_cost_centers:{count:'2',hash:'b'},orders:{count:'2',hash:'b'}})});assert.ok(inj.violations.some(v=>v.code==='TABLE_NOT_ALLOWED_FOR_STEP'));
 const v=WL.evaluateStep({id:'P16.4-ECO-GA.KM.ECO_STEP_VALIDATION_floor',perim:'KM',actorRole:'market_operator',objectRef:'RECETTE-FICTIF-KM-A-ECO_STEP_floor',before:{market_eco_step_validations:{count:'0',hash:'a'}},after:{market_eco_step_validations:{count:'1',hash:'b'}}});assert.equal(v.ok,true);
 const op=WL.evaluateStep({id:'P16.4-ECO-GA.KM.ECO_MARKET_OPEN',perim:'KM',actorRole:'admin',objectRef:'RECETTE-FICTIF-KM-A-OUVERTURE',before:{markets:{count:'3',hash:'a'}},after:{markets:{count:'3',hash:'b'}}});assert.equal(op.ok,true);
 assert.equal(WL.evaluateStep({id:'P16.4-ECO-GA.KM.ECO_MARKET_OPEN',perim:'CM',actorRole:'admin',objectRef:'RECETTE-FICTIF-KM-A-OUVERTURE',before:{},after:{}}).violations[0].code,'MARKET_NOT_ALLOWED');
 assert.equal(WL.evaluateStep({id:'P16.4-ECO-GA.KM.ECO_SIMULATION',perim:'KM',actorRole:'market_operator',before:snap(),after:snap({economic_cost_centers:{count:'2',hash:'b'}}),wrote:false}).violations[0].code,'WRITE_ON_NON_WRITING_STEP');
});
test('reprise sans rejeu : operation acquise relue, ECO.01/02 acquis -> reprise a ECO.03',async()=>{
 const entries={[ECO.LOT+'.KM.ECO.01']:{},[ECO.LOT+'.KM.ECO.02']:{}};assert.equal(ECO.firstMissing(entries,'KM'),'ECO.03');
 const {_step:step}=require(path.join(L,'p16','Lots-P16.cjs'));
 const calls=[],rows=[],store={entries:{},pending:{}};
 const H={report:{rows},log(){},get stopped(){return null;},gate:async()=>true,banner:()=>'',pause:async()=>{},sleep:async()=>{},MODE:'resume',ONLY:[],selects:()=>true,
  pendingOf:()=>null,clearPending(){},store:()=>store,saveStore(){},sha:x=>JSON.stringify(x),cpValid:(cp,ref,h)=>Boolean(cp)&&cp.ref===ref&&cp.hash===h,mkCp:(id,ref,c,proof,hash)=>({ref,hash}),
  guide:{interactive:true},G:{begin:async()=>calls.push('begin'),end:async()=>calls.push('end'),cancel:async()=>{}},cur:{},ensureBrowser:async()=>calls.push('browser'),reasonOf:e=>e.message,page:()=>null,dir:()=>'.'};
 const spec=(rec)=>({id:'P16.4-ECO-GA.KM.CENTER',lot:'L',perim:'KM',kind:'CENTER',ref:'R1',title:'t',metier:'m',contract:'c',market:'KM',profile:'admin',reconcile:async()=>rec,native:{open:async()=>calls.push('open'),submit:async()=>calls.push('submit')},verify:async()=>({}),pgMsg:'ok'});
 store.entries['P16.4-ECO-GA.KM.CENTER']={ref:'R1',hash:JSON.stringify({id:1})};
 const proof=await step(H,spec({id:1}));assert.deepEqual(proof,{id:1});assert.equal(rows[0].state,'ACQUIS');assert.deepEqual(calls,[]);
 // arret operateur : aucune ecriture, NOT_EXECUTED
 const H2={...H,report:{rows:[]},store:()=>({entries:{},pending:{}}),stoppedNow:()=>true,gate:async()=>{throw new Error('boom');}};
 await step(H2,spec(null));assert.equal(H2.report.rows[0].state,'NOT_EXECUTED');assert.equal(calls.length,0);
});
test('overlay : script valide, marqueur data-recette-guide, boutons pause/reprise/arret',()=>{
 const s=GR.overlayInitScript();new Function(s);for(const k of ['data-recette-guide','pause','resume','stop','__recetteGuideCmd','__recetteGuideSet'])assert.ok(s.includes(k),k);
 assert.equal(GR.overlayPayload(null,'running').index,0);assert.equal(GR.overlayPayload(GR.describeOps(scen()[0])[14],'paused').confirm,true);
});
test('mesures et comparaisons : debordement 1440/390, UI vs PG, HTTP',()=>{
 const f=GR.overflowFindings({doc:{sw:1500,cw:1440},forms:[{title:'F',scrollW:500,clientW:400},{title:'ok',scrollW:10,clientW:10}]},{viewport:1440,step:'s'});assert.equal(f.length,2);assert.ok(f.every(x=>x.kind==='OVERFLOW_1440'));
 assert.equal(GR.overflowFindings({doc:{sw:400,cw:390},forms:[]},{viewport:390,step:'s'})[0].severity,'MAJEUR');
 assert.equal(GR.compareUiPg('Budget 1 200 €',[['b','1200.0000']],{step:'s'}).length,0);assert.equal(GR.compareUiPg('Budget 900 €',[['b','1200']],{step:'s'})[0].kind,'UI_PG_MISMATCH');
 assert.equal(GR.classifyHttp(200,'/x',{step:'s'}),null);assert.equal(GR.classifyHttp(500,'/x',{step:'s'}).kind,'HTTP_ERROR_5XX');assert.equal(GR.classifyHttp(403,'/x',{step:'s'}).severity,'MINEUR');
});
test('ECO.09 : refus legitime = RESERVE sans acquis ; preparation complete ; ouverture effective seule ACQUIS',()=>{
 const r=GR.openOutcome({lifecycle:'PROVISIONING',buttonPresent:true,disabled:true,gaps:'ecart X'});assert.equal(r.case,'REFUS_LEGITIME');assert.equal(r.state,'RESERVE');assert.equal(r.acquis,false);assert.match(r.reason,/REFUSED_LEGITIMATE/);
 assert.equal(GR.openOutcome({lifecycle:'PROVISIONING',buttonPresent:false}).acquis,false);
 const s=GR.openOutcome({lifecycle:'PROVISIONING',buttonPresent:true,serverCode:'MARKET_NOT_READY_FOR_ACTIVATION'});assert.equal(s.serverCode,'MARKET_NOT_READY_FOR_ACTIVATION');assert.match(s.reason,/:MARKET_NOT_READY/);assert.equal(s.acquis,false);
 const p=GR.openOutcome({lifecycle:'PROVISIONING',buttonPresent:true,disabled:false});assert.equal(p.case,'PREPARATION_COMPLETE');assert.equal(p.acquis,false);assert.equal(p.openingExecuted,false);
 const o=GR.openOutcome({lifecycle:'ACTIVE',buttonPresent:false});assert.equal(o.case,'OUVERTURE_EFFECTIVE');assert.equal(o.state,'ACQUIS');assert.equal(o.acquis,true);
 // reprise : un refus n'a pas de checkpoint -> le juge ECO retombe sur RESERVE (retentee), jamais ACQUIS
 const steps=ECO.IDS.map(id=>({id,status:'DONE'})),j={steps,progress:{},availability:{policy_approved:true},activation_control:{ready_for_activation:false,blocker_codes:['X']}};
 const pg={policy:{complete:true,effectiveNotFuture:true,version:'v'},opened:false,adjustment:{},activationControlVerified:false};
 const v=ECO.judge('ECO.09',{journey:j,pg});assert.equal(v.state,'RESERVE');assert.equal(v.detail.case,'REFUS_LEGITIME');
});
test('ECO.12 : cloisonnement par UI native + PG, aucun appel API direct ; indeterminable = NOT_EXECUTED',()=>{
 assert.equal(GR.isolationVerdict({selectorFound:true,marketOptions:['KM'],foreignMemberships:0}).state,'PASS');
 assert.equal(GR.isolationVerdict({selectorFound:false,marketOptions:[],foreignMemberships:0}).state,'PASS');
 assert.match(GR.isolationVerdict({selectorFound:true,marketOptions:['KM','CM'],foreignMemberships:0}).reason,/NOT_ISOLATED_UI:CM/);
 assert.match(GR.isolationVerdict({selectorFound:false,marketOptions:[],foreignMemberships:2}).reason,/NOT_ISOLATED_PG:2/);
 assert.equal(GR.isolationVerdict({selectorFound:null,marketOptions:[],foreignMemberships:0}).state,'NOT_EXECUTED');
 assert.equal(GR.isolationVerdict({selectorFound:true,marketOptions:['KM'],foreignMemberships:null}).reason,'P16_ECO_ISOLATION_PG_UNREADABLE');
 const src=fs.readFileSync(path.join(L,'p16','Guided-Eco.cjs'),'utf8');assert.ok(!/ecoPost\(/.test(src));assert.ok(!/ctx\(\)\.request/.test(src));
});
