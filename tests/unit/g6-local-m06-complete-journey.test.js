/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {GROUPS,groupFor,assertAccounts}=require('../../scripts/recette/local/m06-complete-journey');
const {onStatus,verifiedEvidence,childEnv}=require('../../scripts/recette/local/m06-stage-checkpoint');
const journal=require('../../scripts/recette/local/recipe-journal');
const {graphFor}=require('../../scripts/recette/canonical/stage-registry');
const ids=graphFor('M06').order;
test('all 14 canonical stages bound exactly once; nine source files present',()=>{
 expect(['BUYER',...GROUPS.flatMap(g=>g.stages)]).toEqual(ids);
 expect(ids).toHaveLength(14);expect(GROUPS).toHaveLength(9);
 for(const id of ids.slice(1))expect(groupFor(id)).not.toBeNull();
 for(const g of GROUPS){
  const source=fs.readFileSync(path.join(__dirname,'../../scripts/recette/local/adapters',g.name+'.cjs'),'utf8');
  expect(source).toContain('.onStatus(input,id,state,progress)');
  expect(source).toContain('LOCAL_TECHNICAL_ONLY');
  expect(()=>new Function(source)).not.toThrow();
 }
});
test('child environment excludes all credentials and Railway variables',()=>{
 expect(childEnv({PATH:'local',KOMERCE_RECIPE_ACCOUNTS:'secret',KOMERCE_RECIPE_PG_PASSWORD:'secret',DATABASE_URL:'secret',RAILWAY_ENVIRONMENT:'staging'})).toEqual({PATH:'local',NODE_ENV:'test',KOMERCE_ENV:'test',NO_PROXY:'*'});
 expect(()=>assertAccounts({})).toThrow('LOCAL_FULL_CAMPAIGN_VAULT_REQUIRED');
});
test('stage begins with durable intent, never records a pass for an unstarted stage',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'m06-complete-')),dir=path.join(root,'journal');
 try{
  const c={scenario_id:'M06',market:'KM',run_id:'11111111-1111-4111-8111-111111111111',sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24),environment:'LOCAL_TEST_ONLY',production_permitted:false};
  const order={order_id:'22222222-2222-4222-8222-222222222222',order_reference:'KM-MO01-B7Q4X00'};
  journal.create(dir,c);const i=journal.prepare(dir,c,'BUYER');
  journal.recordReadback(dir,c,{stage_id:'BUYER',intent_id:i.intent_id,order,evidence_sha256:'c'.repeat(64)});
  const input={buyerProof:{order:{id:order.order_id,reference:order.order_reference}},journal:{dir,context:c,cache:root,name:'early',group:GROUPS[0].stages}};
  const progress={reference:order.order_reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[]};
  expect(()=>onStatus(input,'HUB_PO','PASS',progress)).toThrow('LOCAL_CHILD_PASS_WITHOUT_INTENT');
  expect(()=>onStatus(input,'RELAY_CASH','RUNNING',progress)).not.toThrow();
  expect(journal.inspect(dir,c).pending.stage_id).toBe('RELAY_CASH');
  expect(()=>onStatus(input,'RELAY_CASH','RUNNING',progress)).toThrow('LOCAL_RECONCILIATION_REQUIRED');
  expect(()=>verifiedEvidence(root,journal.inspect(dir,c))).toThrow();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('transition errors identify the stage and SQLSTATE without leaking exception messages',()=>{
 const {transitionFailure}=require('../../scripts/recette/local/m06-complete-journey');
 expect(transitionFailure(Error('LOCAL_GROUP_PROGRESS_HASH_DRIFT_early'),'VERIFY_EVIDENCE_EARLY')).toBe('LOCAL_TRANSITION_VERIFY_EVIDENCE_EARLY_LOCAL_GROUP_PROGRESS_HASH_DRIFT_EARLY');
 expect(transitionFailure(Object.assign(Error('raw secret'),{code:'42703'}),'BIND_PO_QUERY')).toBe('LOCAL_TRANSITION_BIND_PO_QUERY_42703');
 expect(transitionFailure(new TypeError('raw secret'),'BIND_ADAPTER_RECEIPT')).toBe('LOCAL_TRANSITION_BIND_ADAPTER_RECEIPT_TYPEERROR');
 expect(transitionFailure(Error('raw secret'),'ATTEST_M06_RECEIVING')).not.toContain('secret');
});

test('all eight downstream adapters use the current attested fingerprint, not a frozen instance',()=>{
 const {assertLocalDbIdentity}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const t={name:'komerce_m06_test',host:'127.0.0.1',port:5433,ro:'on'};
 const fingerprint='f'.repeat(24),fp={database:t.name,fingerprint};
 expect(()=>assertLocalDbIdentity(t,fp,fingerprint)).not.toThrow();
 expect(()=>assertLocalDbIdentity(t,fp,'b'.repeat(24))).toThrow('LOCAL_DB_IDENTITY_MISMATCH');
 expect(()=>assertLocalDbIdentity({...t,ro:'off'},fp,fingerprint)).toThrow('LOCAL_DB_IDENTITY_MISMATCH');
 expect(()=>assertLocalDbIdentity({...t,port:5432},fp,fingerprint)).toThrow('LOCAL_DB_IDENTITY_MISMATCH');
 expect(()=>assertLocalDbIdentity({...t,host:'192.0.2.1'},fp,fingerprint)).toThrow('LOCAL_DB_IDENTITY_MISMATCH');
 expect(()=>assertLocalDbIdentity(t,{...fp,database:'other'},fingerprint)).toThrow('LOCAL_DB_IDENTITY_MISMATCH');
 for(const name of ['receipt','kombox','departure','forwarder','customs','relay','pickup','sav']){
  const source=fs.readFileSync(path.join(__dirname,'../../scripts/recette/local/adapters',name+'.cjs'),'utf8');
  expect(source).toContain('assertLocalDbIdentity(t,fp,input.fingerprint)');
  expect(source).not.toMatch(/fp\.fingerprint\s*===\s*['"][a-f0-9]{24}['"]/);
 }
});

test('actor wait leaves the parent event loop responsive and does not expose stdin',async()=>{
 const {runActor}=require('../../scripts/recette/local/m06-complete-journey');
 let ticks=0;
 const t=setInterval(()=>ticks++,10);
 try{
  const result=await runActor(process.execPath,['-e','process.stdin.resume();process.stdin.on("end",()=>setTimeout(()=>process.exit(0),100));'],{input:'test-input'});
  expect(result.status).toBe(0);
  expect(ticks).toBeGreaterThan(1);
 }finally{clearInterval(t);}
});
test('transport errors report safe cause codes rather than opaque TypeError',()=>{
 const {transitionFailure}=require('../../scripts/recette/local/m06-complete-journey');
 const e=new TypeError('fetch failed',{cause:Object.assign(Error('raw secret'),{code:'UND_ERR_SOCKET'})});
 expect(transitionFailure(e,'HTTP_HEALTH')).toBe('LOCAL_TRANSITION_HTTP_HEALTH_UND_ERR_SOCKET');
});

test('departure reconciliation requires the complete original attempt and never invents HTTP success',()=>{
 const {validateDepartureArtifacts}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'m06-handoff-')),out=path.join(root,'departure'),reference='KM-MO01-B7Q4X00';
 fs.mkdirSync(out);
 const keys=['open-shipment','attach-combox','dispatch-box','scan-handover','transition-handover'],http=[201,201,200,201,200];
 const input={out,buyerProof:{order:{reference}}};
 const progress={reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[...ids.slice(0,8).map(id=>({id,state:'PASS'})),{id:ids[8],state:'RUNNING'},{id:ids[8],state:'PASS'},{id:ids[8],state:'FAIL',reason:'LOCAL_STAGE_ORACLE_FAILED_'+ids[8]}]};
 const report={reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_payment_executed:false,verdict:'LOCAL_M06_SHIPMENT_HANDOVER_PASS',events:keys.map((key,i)=>({key,http:http[i]}))};
 try{
  fs.writeFileSync(path.join(root,'m06-local-departure-'+reference+'.write-journal.json'),JSON.stringify(keys.map(key=>({key,evidence:out,time:new Date().toISOString()}))));
  for(const name of [...keys,'09-after'])fs.writeFileSync(path.join(out,name+'.png'),Buffer.from([137,80,78,71,13,10,26,10,0]));
  expect(()=>validateDepartureArtifacts(input,progress,report)).not.toThrow();
  expect(()=>validateDepartureArtifacts(input,progress,{...report,events:report.events.slice(0,4)})).toThrow('LOCAL_DEPARTURE_HTTP_PROOF_INCOMPLETE');
  expect(()=>validateDepartureArtifacts(input,{...progress,steps:progress.steps.slice(0,-1)},report)).toThrow('LOCAL_DEPARTURE_PROGRESS_NOT_RECONCILABLE');
  fs.unlinkSync(path.join(out,'09-after.png'));
  expect(()=>validateDepartureArtifacts(input,progress,report)).toThrow();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('server-assigned shipment reference is bound to the exact authenticated lineage across all downstream actors',()=>{
 const {isShipmentReference,assertShipmentBinding}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const binding={shipment_ref:'EXP-2026-0008',shipment_id:'shipment',box_id:'box',allocation_id:'allocation',parcel_id:'parcel'};
 expect(isShipmentReference('EXP-2026-0008')).toBe(true);
 expect(isShipmentReference('EXP-2027-12345')).toBe(true);
 expect(isShipmentReference('G6-M06-EXP-KM-IT01-ASNLQ00')).toBe(false);
 expect(isShipmentReference('EXP-2026-0008/transition')).toBe(false);
 expect(()=>assertShipmentBinding(binding,binding)).not.toThrow();
 for(const k of Object.keys(binding))expect(()=>assertShipmentBinding({...binding,[k]:'other'},binding)).toThrow('LOCAL_SHIPMENT_BINDING_DRIFT');
 for(const name of ['forwarder','customs','relay','pickup']){
  const source=fs.readFileSync(path.join(__dirname,'../../scripts/recette/local/adapters',name+'.cjs'),'utf8');
  expect(source).toContain('assertShipmentBinding(c,input.shipment_binding)');
  expect(source).not.toContain('G6-M06-EXP-');
 }
});

test('forwarder no-write reconciliation preserves the original intent and rejects any write marker',()=>{
 const {validateForwarderNoWrite,actorDiagnostic}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'m06-forwarder-')),out=path.join(root,'forwarder'),reference='KM-MO01-B7Q4X00';fs.mkdirSync(out);
 try{
  const state={completed:ids.slice(0,9),pending:{stage_id:ids[9],intent_id:'existing'},next_stage:ids[9],order:{order_reference:reference}};
  const p={reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[...ids.slice(0,9).map(id=>({id,state:'PASS'})),{id:ids[9],state:'RUNNING'},{id:ids[9],state:'FAIL'}]};
  fs.writeFileSync(path.join(out,'progress.json'),JSON.stringify(p));
  expect(validateForwarderNoWrite({out,reference,state}).intent_id).toBe('existing');
  const marker=path.join(root,'m06-local-forwarder-'+reference+'.write-journal.json');fs.writeFileSync(marker,'[]');
  expect(()=>validateForwarderNoWrite({out,reference,state})).toThrow('LOCAL_FORWARDER_WRITE_JOURNAL_EXISTS');fs.unlinkSync(marker);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,events:[{key:'carrier-accept'}]}));
  expect(()=>validateForwarderNoWrite({out,reference,state})).toThrow('LOCAL_FORWARDER_REPORT_HAS_WRITES');
  expect(actorDiagnostic(new ReferenceError('secret is not defined'),'OPEN_CARRIER_FORM')).toBe('LOCAL_FORWARDER_OPEN_CARRIER_FORM_UNDEFINED_SYMBOL');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('native shipment chooser selects the exact existing option and refuses wrong readonly references',async()=>{
 const {chooseExistingReference}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const value='EXP-2026-0008',page={};let observed='EXP-2026-0007';
 const control={waitFor:jest.fn(),count:async()=>1,evaluate:async()=>({tag:'SELECT',matches:1}),inputValue:async()=>observed};
 const humanSelect=jest.fn(async(_p,_c,v)=>{observed=v;}),humanFill=jest.fn();
 await chooseExistingReference(page,control,value,{humanSelect,humanFill});
 expect(humanSelect).toHaveBeenCalledWith(page,control,value);expect(humanFill).not.toHaveBeenCalled();
 control.evaluate=async()=>({tag:'SELECT',matches:0});await expect(chooseExistingReference(page,control,value,{humanSelect,humanFill})).rejects.toThrow('LOCAL_SHIPMENT_OPTION_NOT_UNIQUE_OR_MISSING');
 control.evaluate=async()=>({tag:'INPUT',readOnly:true});await chooseExistingReference(page,control,value,{humanSelect,humanFill});
 observed='EXP-2026-0007';await expect(chooseExistingReference(page,control,value,{humanSelect,humanFill})).rejects.toThrow('LOCAL_SHIPMENT_READONLY_REFERENCE_DRIFT');
});

test('generated customs reference is strict and original no-write attempt is retained',()=>{
 const {isCustomsReference,validateCustomsNoWrite}=require('../../scripts/recette/local/m06-stage-checkpoint');
 expect(isCustomsReference('CUS-20261211-ABC234')).toBe(true);expect(isCustomsReference('SIM-LOCAL-DOU-ABC')).toBe(false);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'m06-customs-')),out=path.join(root,'customs'),reference='KM-MO01-B7Q4X00';fs.mkdirSync(out);
 try{const state={completed:ids.slice(0,10),pending:{stage_id:ids[10],intent_id:'existing'},next_stage:ids[10],order:{order_reference:reference}};
 const p={reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[...ids.slice(0,10).map(id=>({id,state:'PASS'})),{id:ids[10],state:'RUNNING'},{id:ids[10],state:'FAIL'}]};
 fs.writeFileSync(path.join(out,'progress.json'),JSON.stringify(p));fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,events:[],customs:[]}));
 expect(validateCustomsNoWrite({out,reference,state}).intent_id).toBe('existing');
 fs.writeFileSync(path.join(root,'m06-local-customs-'+reference+'.write-journal.json'),'[]');expect(()=>validateCustomsNoWrite({out,reference,state})).toThrow('LOCAL_CUSTOMS_WRITE_JOURNAL_EXISTS');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('pickup V2 checks unit projections as well as exact order counts',()=>{
 const {exactPickupV2Orders,exactPickupV2Result}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const c={order_id:'id',order_reference:'KM-IT01-ASNLQ00',quantity:3},ref={isOrderReference:()=>true,orderProjection:()=>({short_reference:'ASNLQ00'}),projectUnit:(r,n)=>({article_reference:r.slice(0,-2)+'0'+n,article_short_reference:'ASNLQ0'+n})};
 const articles=[1,2,3].map(n=>({...ref.projectUnit(c.order_reference,n),local_unit:false,selected:n===1}));
 const order={id:'id',reference:c.order_reference,available:3,scanned:1,reference_version:2,short_reference:'ASNLQ00',article_references:articles};
 expect(exactPickupV2Orders([order],c,1,ref)).toBe(true);expect(exactPickupV2Orders([order],c,2,ref)).toBe(false);
 expect(exactPickupV2Result([{order_id:'id',reference:c.order_reference,units:3,order_status:'collected',partial:false,article_references:[1,2,3].map(n=>ref.projectUnit(c.order_reference,n))}],c,ref)).toBe(true);
});

test('retest permits only complete archived fixture orders and refuses unknown or uncollected orders',()=>{
 const {assertRetestOrders}=require('../../scripts/recette/local/m06-stage-checkpoint');
 const fixture={product_id:'p',sku_id:'s',supplier_id:'supplier'},acct={user_id:'u',relais_id:'r'};
 const old={state:{order:{order_id:'old',order_reference:'KM-IT01-ASNLQ00'}},buyer:{fixture}};
 const row={id:'old',reference:'KM-IT01-ASNLQ00',...acct,status:'collected',payment_status:'paid',reference_v2_unit_count:3,collected_units:3,collection_proofs:3};
 expect(()=>assertRetestOrders([row],[old],fixture,acct)).not.toThrow();
 expect(()=>assertRetestOrders([row,{...row,id:'unknown'}],[old],fixture,acct)).toThrow('LOCAL_RETEST_UNPROVEN_EXISTING_V2_ORDER');
 expect(()=>assertRetestOrders([{...row,collected_units:2}],[old],fixture,acct)).toThrow('LOCAL_RETEST_PREVIOUS_ORDER_NOT_CLOSED');
 expect(()=>assertRetestOrders([row],[old],{...fixture,sku_id:'other'},acct)).toThrow('LOCAL_RETEST_PREVIOUS_ORDER_NOT_CLOSED');
});

 test('historical retest preserves the original SHA only on the exact local database and profile',()=>{
  const {historicalRetestSha}=require('../../scripts/recette/local/m06-stage-checkpoint');
  const identity={sha:'b'.repeat(40),db_fingerprint:'c'.repeat(24)};
  const original={scenario_id:'M06',market:'KM',sha:'a'.repeat(40),db_fingerprint:identity.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
  expect(historicalRetestSha(original,identity)).toBe(original.sha);
  for(const drift of [{db_fingerprint:'d'.repeat(24)},{sha:'invalid'},{market:'CM'},{scenario_id:'M01'},{production_permitted:true},{contract:'G6-LOCAL-CANONICAL-v2'}]){
   expect(()=>historicalRetestSha({...original,...drift},identity)).toThrow('LOCAL_RETEST_HISTORY_TARGET_DRIFT');
  }
 });

test('historical M06 binds both legacy and G6-LOCAL to exact order scope and immutable assignment',async()=>{
 const {readScope,scopeSql,purchaseProof}=require('../../scripts/recette/local/m06-simulation-contract');
 const order={id:'order-1',reference:'KM-IT01-TEST000'};
 const legacy={simulation_scope:null,marked:true,wallet:0,scope_event:false};
 const local={...legacy,simulation_scope:'G6-LOCAL',scope_event:true};
 const read=async row=>readScope({query:async(sql,args)=>{
  expect(args).toEqual([order.id,order.reference]);
  expect(sql).toContain('simulation_scope_assigned');
  return {rows:[row]};
 }},order);
 await expect(read(legacy)).resolves.toBeNull();
 await expect(read(local)).resolves.toBe('G6-LOCAL');
 for(const drift of [{simulation_scope:'G6-BUYER'},{scope_event:false},{marked:false},{wallet:1}]){
  await expect(read({...local,...drift})).rejects.toThrow(/^LOCAL_M06_SIMULATION_/);
 }
 expect(scopeSql(null)).toBe('o.simulation_scope IS NULL');
 expect(scopeSql('G6-LOCAL')).toBe("o.simulation_scope = 'G6-LOCAL'");
 expect(purchaseProof(null,'po','ref')).toBe('SIMULATED-LOCAL-M06-PURCHASE-ref');
 expect(purchaseProof('G6-LOCAL','po','ref')).toBe('SIM-LOCAL-ACHAT-po');
});
