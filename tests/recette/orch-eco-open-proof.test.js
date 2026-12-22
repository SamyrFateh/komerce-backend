'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const EOP=require('../../scripts/recette/local/p16/Eco-Open-Proof.cjs'),GR=require('../../scripts/recette/local/orchestrator/guided-run.cjs');
const snap=o=>Object.fromEntries(Object.entries(o).map(([t,[c,h]])=>[t,{count:String(c),hash:h||''}]));
const km={limits:[{capability:'a',limit_amount:'10'}],cash:[{cash_enabled:true,confirmation_mode:'SINGLE'}]};
const att=Object.fromEntries(['cost_centers','charges','coefficient','floor','margin','simulation'].map(k=>[k,'attestation '+k+' ok']));
const file={KM:{version:'V1',window_days:90,maturity_threshold:0.5,coverage_threshold:0.6,max_disposition_ratio:0.2,source:'s',evidence_ref:'e',rationale:'r',eco_attestations:att}};
/** io en memoire : simule le serveur (marche, readiness, politique, ouverture) et enregistre chaque ecriture. */
function fakeIo({xrExists=false,kmLimits=km.limits,gaps=['MARKET_INACTIVE','NO_RELAIS','NO_PREPARED_PRICE','NO_ECONOMIC_POLICY'],policy=file,ck={}}={}){
 const st={xr:xrExists?{id:'11111111-1111-1111-1111-111111111111',code:'XR',name:'RECETTE-FICTIF XR',currency:'KMF',minor_unit:0,business_timezone:'Indian/Comoro',lifecycle_status:'PROVISIONING'}:null,gaps:[...gaps],policy:null,calls:[],tables:{markets:[5,'a'],relais:[0,'r'],pricing_market_decision_policy_events:[0,'p0']},foreign:{x:'1'},opened:false,confirms:0};
 const io={leadEmail:'op@t',adminId:'ad',policyFile:policy,log(){},ck:{get:k=>ck[k]||null,set:(k,v)=>{ck[k]=v;}},
  async pg(sql){
   if(/capability_registry/.test(sql)&&/m\.code='KM'/.test(sql))return kmLimits;
   if(/market_cash_control_policies/.test(sql))return km.cash;
   if(/FROM users/.test(sql))return [{id:'op-id',email:'op@t',role:'market_operator'}];
   if(/SELECT now/.test(sql))return [{t:new Date()}];
   if(/FROM markets WHERE code/.test(sql))return st.xr?[st.xr]:[];
   if(/assignment_memberships am/.test(sql))return [{is_operating_lead:true,caps:[...EOP.NEEDED_CAPS,'x']}];
   if(/assignment_capability_ceiling acc/.test(sql))return [{capability:'a',limit_amount:'10'}];
   if(/central_referent_user_id/.test(sql))return [{u:'ad'}];
   if(/FROM products/.test(sql))return [{product_ref:'P1',p:'100'}];
   if(/recorded_by/.test(sql))return [{recorded_by:'op-id',recorded_at:new Date(),after_run:true}];
   if(/MARKET_LIFECYCLE_CHANGED/.test(sql))return [{at:new Date(),after_run:true}];
   throw new Error('SQL inattendu '+sql.slice(0,60));},
  snapshot:async()=>snap(st.tables),foreign:async()=>({...st.foreign}),
  async api(who,m,p,b){st.calls.push([who,m,p]);
   if(m==='POST'&&p==='/api/admin/markets'){st.xr={id:'11111111-1111-1111-1111-111111111111',code:'XR',name:'RECETTE-FICTIF XR',currency:'KMF',minor_unit:0,business_timezone:'Indian/Comoro',lifecycle_status:'PROVISIONING'};st.tables.markets=[6,'b'];st.provBody=b;return {status:201,body:{}};}
   if(/control-plane$/.test(p))return {status:200,body:{gaps:st.gaps.map(code=>({code})),readiness:{ready_for_activation:st.gaps.filter(c=>c!=='MARKET_INACTIVE').length===0}}};
   if(/network\/relais$/.test(p)){st.gaps=st.gaps.filter(c=>c!=='NO_RELAIS');st.tables.relais=[1,'r2'];return {status:201,body:{}};}
   if(/local-price$/.test(p)){st.gaps=st.gaps.filter(c=>c!=='NO_PREPARED_PRICE');return {status:200,body:{}};}
   if(/\/lifecycle$/.test(p)){if(st.gaps.some(c=>c!=='MARKET_INACTIVE'))return {status:409,body:{code:'MARKET_NOT_READY_FOR_ACTIVATION'}};st.xr.lifecycle_status='ACTIVE';st.tables.markets=[6,'c'];return {status:200,body:{}};}
   if(/eco-journey$/.test(p)&&/\/XR\//.test(p))return {status:200,body:journey(st)};
   if(/\/(CM|CG)\//.test(p))return {status:409,body:{}};
   if(p==='/api/admin/markets'&&m==='GET')return {status:200,body:[{code:'XR'}]};
   throw new Error('API inattendue '+m+' '+p);},
  async ecoPg(){return {policy:st.policy&&{version:st.policy.version,effectiveNotFuture:true,complete:true},opened:st.xr.lifecycle_status==='ACTIVE',openingCorrelated:st.xr.lifecycle_status==='ACTIVE',adjustment:{openedAt:st.xr.lifecycle_status==='ACTIVE'?'2026-12-20T00:00:00Z':null},validations:{}};},
  async confirm(){st.confirms++;return 'confirm';},
  ui:{channel:'fake',async approvePolicy(params){st.calls.push(['operator','UI','policy']);st.policy=params;st.gaps=st.gaps.filter(c=>c!=='NO_ECONOMIC_POLICY');st.tables.pricing_market_decision_policy_events=[1,'p1'];return {status:201};},
   async openMarket(){return io.api('admin','POST','/api/admin/markets/XR/lifecycle',{status:'ACTIVE'});}}};
 return {io,st};
}
const IDS=['DONE'];
function journey(st){const steps=Array.from({length:12},(_,i)=>({id:'ECO.'+String(i+1).padStart(2,'0'),status:st.policy?'DONE':'TODO',proof:{source:'POLICY'}}));
 return {steps,progress:{},availability:{policy_approved:Boolean(st.policy)},activation_control:{ready_for_activation:!st.gaps.some(c=>c!=='MARKET_INACTIVE'),blocker_codes:st.gaps}};}
const states=r=>Object.fromEntries(r.rows.map(x=>[x.kind,x.state]));
test('liste blanche : XR seul ; code lab refuse sans lab:true ; KM/CM/CG refuses',()=>{
 assert.equal(EOP.assertCode('XR'),'XR');
 for(const c of ['KM','CM','CG','XQ','YT'])assert.throws(()=>EOP.assertCode(c),/P16_XR_ONLY/);
 assert.equal(EOP.assertCode('XQ',{lab:true}),'XQ');assert.throws(()=>EOP.assertCode('KM',{lab:true}),/P16_XR_ONLY/);
 assert.equal(EOP.browserWriteAllowed({method:'POST',pathname:'/api/admin/markets/KM/lifecycle',armed:['XR_LIFECYCLE']}).allow,false);
 assert.equal(EOP.browserWriteAllowed({method:'POST',pathname:'/api/admin/markets/XR/lifecycle',armed:[]}).allow,false);
 assert.equal(EOP.browserWriteAllowed({method:'POST',pathname:'/api/admin/markets/XR/lifecycle',armed:['XR_LIFECYCLE']}).allow,true);
 assert.equal(EOP.browserWriteAllowed({method:'POST',pathname:'/api/admin/workspaces/pricing/market/CM/decision-policy',armed:['XR_POLICY']}).allow,false);
 assert.equal(EOP.browserWriteAllowed({method:'POST',pathname:'/api/admin/workspaces/pricing/market/XR/decision-policy',armed:['XR_POLICY']}).allow,true);
});
test('aucune ecriture hors XR : table hors liste, suppression, ligne etrangere modifiee',()=>{
 const b=snap({markets:[5,'a'],relais:[0,'r']});
 assert.equal(EOP.evaluateStep({kind:'XR_RELAIS',actor:'operator',before:b,after:snap({markets:[5,'a'],relais:[1,'r2']})}).ok,true);
 const bad=EOP.evaluateStep({kind:'XR_RELAIS',actor:'operator',before:b,after:snap({markets:[6,'b'],relais:[1,'r2']})});
 assert.equal(bad.ok,false);assert.equal(bad.violations[0].code,'TABLE_NOT_ALLOWED_FOR_STEP');
 assert.equal(EOP.evaluateStep({kind:'XR_RELAIS',actor:'admin',before:b,after:b}).ok,false);
 assert.equal(EOP.evaluateStep({kind:'XR_RELAIS',actor:'operator',before:b,after:snap({markets:[5,'a'],relais:[0,'r']})}).ok,true);
 assert.equal(EOP.evaluateStep({kind:'XR_RELAIS',actor:'operator',before:snap({relais:[2,'a']}),after:snap({relais:[1,'b']})}).ok,false);
 assert.equal(EOP.evaluateStep({kind:'AUTRE',actor:'admin',before:b,after:b}).ok,false);
 assert.equal(EOP.foreignVerdict({a:'1'},{a:'2'}).ok,false);assert.equal(EOP.foreignVerdict({a:'1'},{a:'1'}).ok,true);
});
test('sequence complete : provisionnement, prerequis natifs, refus avant politique, ECO.08, ECO.09, cloisonnement',async()=>{
 const {io,st}=fakeIo();const r=await EOP.runEcoOpenProof(io);const s=states(r);if(process.env.DBG)console.log(JSON.stringify(r.rows.map(x=>[x.kind,x.state,x.reason,x.detail])));
 assert.equal(s.XR_PROVISION,'PASS');assert.equal(s.XR_RELAIS,'PASS');assert.equal(s.XR_PRICE,'PASS');assert.equal(s.ECO09_REFUSAL,'PASS');
 assert.equal(s['ECO.08'],'PASS');assert.equal(s['ECO.09'],'PASS');assert.equal(s.ISOLATION_CM_CG,'PASS');
 const order=r.rows.map(x=>x.kind);assert.ok(order.indexOf('ECO09_REFUSAL')<order.indexOf('ECO.08')&&order.indexOf('ECO.08')<order.indexOf('ECO.09'));
 assert.equal(st.confirms,2);
 assert.deepEqual(st.provBody.lead,{email:'op@t'});assert.equal(st.provBody.business_timezone,'Indian/Comoro');assert.deepEqual(st.provBody.cash_policy,km.cash[0]);assert.deepEqual(st.provBody.financial_limits,{a:10});
 assert.ok(r.reserves.some(x=>x.reason==='P16_XR_VISIBLE_IN_GROUP_VIEWS'));assert.ok(!r.reserves.some(x=>x.reason==='P16_XR_POLICY_PARAMS_DERIVED_FROM_KM'));// copie de KM = decision proprietaire, plus une reserve
 // XR n'est jamais l'autre marche des refus : seuls CM et CG sont sondes, KM jamais ecrit
 assert.ok(!st.calls.some(c=>/\/KM\b/.test(c[2])));
 assert.ok(st.calls.filter(c=>/\/(CM|CG)\//.test(c[2])).length===4);
 assert.ok(st.calls.every(c=>!/\/(CM|CG)\//.test(c[2])||['GET','POST'].includes(c[1])));
});
test('refus ECO.09 legitime avant politique : 409, PG inchange, aucune ouverture',async()=>{
 const {io,st}=fakeIo();let n=0;const api=io.api;io.confirm=async()=>{n++;return n===1?'skip':'confirm';};
 const r=await EOP.runEcoOpenProof(io);const s=states(r);
 assert.equal(s.ECO09_REFUSAL,'PASS');assert.equal(s['ECO.08'],'NOT_EXECUTED');assert.equal(s['ECO.09'],'NOT_EXECUTED');assert.equal(st.xr.lifecycle_status,'PROVISIONING');
});
test('idempotence : XR existant relu, rien d ecrit, aucune re-ouverture ni nouveau refus',async()=>{
 const ck={};const a=fakeIo({ck});await EOP.runEcoOpenProof(a.io);
 const b=fakeIo({xrExists:true,gaps:[],ck});b.st.xr.lifecycle_status='ACTIVE';b.st.policy={version:'V1-XR'};
 const r=await EOP.runEcoOpenProof(b.io);const s=states(r);
 assert.equal(s.XR_PROVISION,'ACQUIS');assert.equal(s['ECO.08'],'ACQUIS');assert.equal(s['ECO.09'],'ACQUIS');assert.equal(b.st.confirms,0);
 assert.ok(!b.st.calls.some(c=>c[1]==='POST'&&/lifecycle|relais|local-price/.test(c[2])));
});
test('KM sans aucun plafond = BLOCKED, rien d ecrit',async()=>{
 const {io,st}=fakeIo({kmLimits:[]});const r=await EOP.runEcoOpenProof(io);
 assert.equal(states(r).XR_KM_READ,'BLOCKED');assert.equal(r.rows.find(x=>x.kind==='XR_KM_READ').reason,'P16_XR_KM_LIMITS_UNREADABLE');assert.equal(st.calls.length,0);assert.equal(r.status.ECO09,'NOT_EXECUTED');
 assert.match(r.rows.find(x=>x.kind==='XR_KM_READ').detail.source,/control-plane/);
});
test('plafond KM NULL (non configure) = 0 pour XR, trace en RESERVE',async()=>{
 const km=await EOP.readKmRefs({pg:async sql=>/capability_registry/.test(sql)?[{capability:'a',amount_bearing:true,limit_amount:null,assignment_status:'ACTIVE'}]:[{cash_enabled:true,confirmation_mode:'SINGLE'}]});
 assert.deepEqual(km.limits,{a:0});assert.deepEqual(km.zeroAssumed,['a']);
});
test('prerequis au-dela du geste natif : liste exacte, aucune politique ni ouverture',async()=>{
 const {io,st}=fakeIo({xrExists:true,gaps:['MARKET_INACTIVE','NO_PAYMENT_PROVIDER','NO_CASH_POLICY','NO_ECONOMIC_POLICY']});
 const r=await EOP.runEcoOpenProof(io);const x=r.rows.find(y=>y.kind==='XR_READINESS_PREREQ');
 assert.equal(x.state,'RESERVE');assert.deepEqual(x.detail.beyondNative,['NO_PAYMENT_PROVIDER','NO_CASH_POLICY']);
 assert.equal(r.status.ECO08,'NOT_EXECUTED');assert.ok(!st.calls.some(c=>c[1]==='UI'||/lifecycle/.test(c[2])));
});
test('XR existant mais pas la copie fictive : BLOCKED',async()=>{
 const {io,st}=fakeIo({xrExists:true});st.xr.currency='EUR';const r=await EOP.runEcoOpenProof(io);
 assert.equal(r.rows.find(x=>x.kind==='XR_PROVISION').reason,'P16_XR_EXISTS_NOT_FICTIVE_COPY');
});
test('parametres de politique : entree XR, sinon copie KM avec reserve, jamais defaultes',()=>{
 assert.equal(EOP.xrPolicyParams(file).derived,true);assert.equal(EOP.xrPolicyParams(file).params.version,'V1-XR');
 assert.equal(EOP.xrPolicyParams({...file,XR:{...file.KM,version:'X'}}).derived,false);
 assert.equal(EOP.xrPolicyParams({}).ok,false);assert.equal(EOP.xrPolicyParams(null).ok,false);
});
test('classement des ecarts de readiness',()=>{
 const c=EOP.classifyGaps(['MARKET_INACTIVE','NO_RELAIS','NO_ROUTABLE_RELAIS','NO_PREPARED_PRICE','NO_ECONOMIC_POLICY','NO_CASH_POLICY']);
 assert.deepEqual(c.native,['XR_RELAIS','XR_PRICE']);assert.equal(c.policy,true);assert.deepEqual(c.other,['NO_CASH_POLICY']);
});
test('bloc A : ECO.08/09 viennent de XR ; les lignes KM ECO.08/09 ne comptent pas ; KM jamais ouvert',()=>{
 const kmRows=[{id:'P16.4-ECO.KM.ECO.07',state:'PASS'},{id:'P16.4-ECO.KM.ECO.09',state:'RESERVE'},{id:'P16.4-ECO.KM.ECO.08',state:'RESERVE'}];
 const xrRows=[{id:'P16.4-ECO-OPEN.XR.ECO.08',state:'PASS'},{id:'P16.4-ECO-OPEN.XR.ECO.09',state:'PASS'}];
 assert.equal(EOP.combineBlockA({kmRows,xrRows}).exit,0);
 assert.equal(EOP.combineBlockA({kmRows,xrRows:[xrRows[0]]}).exit,10);
 assert.equal(EOP.combineBlockA({kmRows,xrRows:[xrRows[0],{...xrRows[1],state:'BLOCKED'}]}).exit,30);
 assert.equal(EOP.combineBlockA({kmRows:[...kmRows,{id:'P16.4-ECO.KM.ECO.12',state:'FAIL'}],xrRows}).exit,20);
});
test('isolation ECO.12 : seul XR est exempte, CM/CG/KM restent refuses',()=>{
 assert.equal(GR.isolationVerdict({selectorFound:true,marketOptions:['KM','XR'],foreignMemberships:0,exempt:['XR']}).state,'PASS');
 assert.equal(GR.isolationVerdict({selectorFound:true,marketOptions:['KM','XR'],foreignMemberships:0}).state,'FAIL');
 assert.equal(GR.isolationVerdict({selectorFound:true,marketOptions:['KM','CM'],foreignMemberships:0,exempt:['XR']}).state,'FAIL');
 assert.equal(GR.isolationVerdict({selectorFound:true,marketOptions:['KM'],foreignMemberships:1,exempt:['XR']}).state,'FAIL');
});
