/** @komerce-arch-lite
 * @role g6-local-exhaustive-campaign-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Guard exhaustive campaign accounting and non-replay boundaries.
 * @impact-areas recette, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {expand}=require('../../scripts/recette/local/campaign-registry');
const {readonly,expected,positive,prerequisite,safePrewrite,summary}=require('../../scripts/recette/local/campaign-sweep');
const identity={sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24)};
const cell=k=>expand().find(c=>c.key===k);
test('all 149 cells have an exact positive verdict; prefix and failed proof are not pass',()=>{
 const cells=expand();expect(cells).toHaveLength(149);for(const c of cells)expect(expected(c)).toMatch(/^LOCAL_/);
 const c=cell('M02-KM'),p={...identity,scenario_id:'M02',market:'KM',external_effects:false,verdict:expected(c)};
 expect(positive(c,p,identity)).toBe(true);
 expect(positive(c,{...p,verdict:'LOCAL_M02_PURCHASING_PREFIX_ONLY'},identity)).toBe(false);
 expect(positive(c,{...p,market:'CM'},identity)).toBe(false);
});
test('shared stock uncertainty cannot be treated as independent read-only work',()=>{
 expect(readonly(cell('N01-KM'))).toBe(true);
 expect(readonly(cell('N03-SUSPENDED-KM'))).toBe(true);
 expect(readonly(cell('N03-ROUTE_MISSING-KM'))).toBe(false);
 expect(readonly(cell('N34-KM'))).toBe(false);
 const inventory={markets:[{market:'KM',route:{facts:{market_lifecycle:'ACTIVE',route_available:true}}}]};
 expect(prerequisite(cell('N03-SUSPENDED-KM'),inventory,{flags:{}})).toBe('LOCAL_N03_ISOLATED_SUSPENDED_MARKET_REQUIRED');
 expect(prerequisite(cell('M06-C04-KM'),inventory,{flags:{}})).toBe('LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
});
test('retry only an exact prewrite report with no order, no steps and no durable intent',()=>{
 const cache=fs.mkdtempSync(path.join(os.tmpdir(),'g6-sweep-'));
 try{
  const c=cell('M02-KM'),d=path.join(cache,'g6-local-M02-example');fs.mkdirSync(d);
  const p={...identity,scenario_id:'M02',market:'KM',verdict:'BLOCKED',failure:{stage:'PREFLIGHT'},steps:[],writes:[]};
  const f=path.join(d,'journey.json');fs.writeFileSync(f,JSON.stringify(p));
  expect(safePrewrite(cache,new Set(),c,identity)).toBe(true);
  fs.writeFileSync(f,JSON.stringify({...p,writes:[{key:'checkout'}]}));expect(safePrewrite(cache,new Set(),c,identity)).toBe(false);
  fs.writeFileSync(f,JSON.stringify(p));fs.writeFileSync(path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json'),'{}');
  expect(safePrewrite(cache,new Set(),c,identity)).toBe(false);
 }finally{fs.rmSync(cache,{recursive:true,force:true});}
});
test('group all non-pass cells without counting prerequisites as executed',()=>{
 const r=summary({cells:[{key:'a',status:'PASS'},{key:'b',status:'PREREQ',reason:'LOCK'},{key:'c',status:'PREREQ',reason:'LOCK'},{key:'d',status:'REVIEW_REQUIRED',reason:'UNCERTAIN'}]});
 expect(r).toMatchObject({total:4,PASS:1,PREREQ:2,REVIEW_REQUIRED:1,causes:[{reason:'LOCK',count:2,keys:['b','c']},{reason:'UNCERTAIN',count:1,keys:['d']}]});
});

 test('mixed-SHA historical reconciliation is not counted as current PASS',()=>{const r=summary({cells:[{key:'M02-KM',status:'HISTORICAL_RECONCILED',reason:'LOCAL_M02_LEGACY_MIXED_SHA_NO_REPLAY'},{key:'N01-KM',status:'PASS'}]});expect(r).toMatchObject({total:2,PASS:1,HISTORICAL_RECONCILED:1,PREREQ:0});});

const qualification=require('../../scripts/recette/local/campaign-qualification');
test('canonical-first policy accounts for every original cell and keeps distinct obligations',()=>{
 const p=qualification.plan(expand()),get=k=>p.rows.find(x=>x.key===k);
 expect(p.total).toBe(149);expect(p.rows).toHaveLength(149);
 expect(p.planned_executions).toBe(p.total-p.counts.SHARED);
 expect(get('N07-CM')).toMatchObject({kind:'SHARED',references:['N07-KM']});
 expect(get('N08-CG')).toMatchObject({kind:'SHARED',references:['N08-KM']});
 expect(get('N03-ROUTE_MISSING-CG')).toMatchObject({kind:'SHARED',references:['N03-ROUTE_MISSING-KM']});
 expect(get('M04-C01-CM')).toMatchObject({kind:'SHARED',references:['M01-C01-KM','M04-C03-CM']});
 expect(get('M05-C03-CG').kind).toBe('INTEGRATION');
 expect(get('M02-CG').kind).toBe('INTEGRATION');
 for(const k of ['N31-CG','N39-N39F1-CG','N32-CM','N10-CM','N35-CG'])expect(get(k).kind).toBe('DIFFERENTIAL');
 expect(()=>qualification.plan(expand().filter(c=>c.key!=='N07-KM'))).toThrow('LOCAL_QUALIFICATION_CANONICAL_SIGNATURE_DRIFT');
});
test('mutualization requires direct verified positives, not history, review or inherited proof',()=>{
 const row={kind:'SHARED',references:['A','B']},digest='a'.repeat(64),verify=jest.fn();
 const ledger=[{key:'A',status:'PASS',proof_sha256:digest},{key:'B',status:'HISTORICAL_RECONCILED',proof_sha256:digest}];
 expect(qualification.shareState(row,ledger,verify).status).toBe('SHARED_PENDING');expect(verify).not.toHaveBeenCalled();
 for(const status of ['REVIEW_REQUIRED','COVERED_CANONICAL','SAFE_RETRY','PREREQ']){
  ledger[1].status=status;expect(qualification.shareState(row,ledger,verify).status).toBe('SHARED_PENDING');
 }
 ledger[1].status='PASS';expect(qualification.shareState(row,ledger,verify)).toMatchObject({status:'COVERED_CANONICAL',proofs:[{key:'A',proof_sha256:digest},{key:'B',proof_sha256:digest}]});
 expect(verify).toHaveBeenCalledTimes(2);
 expect(()=>qualification.shareState(row,ledger,()=>{throw Error('BAD_HASH');})).toThrow('BAD_HASH');
 expect(summary({cells:[{key:'A',status:'PASS'},{key:'B',status:'COVERED_CANONICAL'},{key:'C',status:'SHARED_PENDING'}]})).toMatchObject({total:3,PASS:1,COVERED_CANONICAL:1,SHARED_PENDING:1});
});

test('N10 requires runtime scope and an existing marked mobile fixture before checkout',()=>{
 const c=cell('N10-KM'),inventory={markets:[{market:'KM',provider_and_economic_fixtures:{status:'FOUND',facts:{n10_mobile_marked:0}}}]};
 expect(prerequisite(c,inventory,{flags:{}})).toBe('LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
 const v={flags:{local_recipe_configured:true}};
 expect(prerequisite(c,inventory,v)).toBe('LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 inventory.markets[0].provider_and_economic_fixtures.facts.n10_mobile_marked=1;
 expect(prerequisite(c,inventory,v)).toBeNull();
});
test('N10 exact fixture helper rejects absent and invalid provider without a writer',async()=>{
 const {readN10Fixture}=require('../../scripts/recette/local/campaign-import-final');
 const db={query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:'x',provider:'unknown',external_transaction_id:'synthetic'}]}).mockResolvedValueOnce({rows:[{id:'x',provider:'kartapay',external_transaction_id:'synthetic'}]})};
 await expect(readN10Fixture(db,'KM')).rejects.toThrow('LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 await expect(readN10Fixture(db,'KM')).rejects.toThrow('LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 await expect(readN10Fixture(db,'KM')).resolves.toMatchObject({provider:'kartapay'});
 expect(db.query.mock.calls.every(([sql,args])=>sql.startsWith('SELECT ')&&args[0]==='KM')).toBe(true);
});

test('N30 requires scope configuration before its available-order dashboard probe',()=>{
 const inventory={markets:[{market:'KM'}]};
 expect(prerequisite(cell('N30-KM'),inventory,{flags:{}})).toBe('LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
 expect(prerequisite(cell('N30-KM'),inventory,{flags:{local_recipe_configured:true}})).toBeNull();
});

const reusedSuffix=require('../../scripts/recette/local/campaign-reused-suffix');
const prefix=require('../../scripts/recette/canonical/stage-registry').STAGE_IDS;
const order={id:'11111111-1111-4111-8111-111111111111',reference:'KM-IT01-AAAAA00'};
const actorScope={user_id:'22222222-2222-4222-8222-222222222222',relais_id:'33333333-3333-4333-8333-333333333333',agent_id:'44444444-4444-4444-8444-444444444444'};
function nominal(){
 const p={...identity,schema:'G6_LOCAL_STOCK_V1',scenario_id:'M01',market:'KM',configuration:'C01',verdict:expected(cell('M01-C01-KM')),external_effects:false,order,actor_scope:actorScope,steps:prefix.map(id=>({id,state:'PASS',proof:id==='BUYER'?{order}:{},evidence_sha256:'c'.repeat(64)})),writes:[{state:'HTTP_ACK'}],pickup:{order_status:'collected',collection_scan_id:order.id},final_oracles:{finance:{},documents:[{}],eco:{}},full_chain_certified:false};
 return {key:'M01-C01-KM',sha256:'d'.repeat(64),proof:p};
}
function econResult(){
 return {...identity,execution_mode:reusedSuffix.MODE,scenario_id:'N35',market:'KM',external_effects:false,certified:false,full_chain_certified:false,verdict:expected(cell('N35-KM')),order,source:{key:'M01-C01-KM',proof_sha256:'d'.repeat(64)},reused_prefix:[...prefix],writes:[],business_writes:0,auth_posts:0,steps:[{id:'N35_ECO_ORACLE',state:'PASS',proof:{canonical_allocation_oracle:{freight_doubled:0},persisted_floor_oracle:{floor_total_equals_detail:true,n3_in_order:false}}}]};
}
test('reuse is limited to N35/N37 and direct same-market nominal cells',()=>{
 expect(reusedSuffix.sourceKeys('KM')).toEqual(['M01-C01-KM','M01-C02-KM','M01-C03-KM']);
 expect(reusedSuffix.sourceKeys('CM')).toEqual(['M04-C03-CM']);
 expect(reusedSuffix.sourceKeys('CG')).toEqual(['M05-C03-CG']);
 expect(reusedSuffix.supports('N36')).toBe(false);
 const src=nominal();expect(reusedSuffix.assertSource(src,identity,'KM')).toBe(src.proof);
 expect(()=>reusedSuffix.assertSource(src,identity,'CM')).toThrow('LOCAL_SUFFIX_SOURCE_REFERENCE_DRIFT');
 expect(()=>reusedSuffix.assertSource({...src,proof:{...src.proof,steps:src.proof.steps.slice(0,-1)}},identity,'KM')).toThrow('LOCAL_SUFFIX_SOURCE_PREFIX_NOT_PROVEN');
 expect(()=>reusedSuffix.assertSource({...src,proof:{...src.proof,writes:[{state:'SENT'}]}},identity,'KM')).toThrow('LOCAL_SUFFIX_SOURCE_WRITE_UNCERTAIN');
});
test('N35 suffix requires fresh economic oracle and exact linked nominal proof, no copied prefix or writes',()=>{
 const c=cell('N35-KM'),p=econResult(),src=nominal();
 expect(positive(c,p,identity)).toBe(true);
 expect(reusedSuffix.assertLink(c,p,src,identity)).toBe(true);
 for(const q of [{...p,business_writes:1},{...p,reused_prefix:[]},{...p,steps:[]},{...p,auth_posts:1},{...p,steps:[{...p.steps[0],proof:{canonical_allocation_oracle:{freight_doubled:1},persisted_floor_oracle:{floor_total_equals_detail:true,n3_in_order:false}}}]}])expect(positive(c,q,identity)).toBe(false);
 expect(()=>reusedSuffix.assertLink(c,{...p,source:{...p.source,proof_sha256:'e'.repeat(64)}},src,identity)).toThrow('LOCAL_SUFFIX_RESULT_REFERENCE_DRIFT');
 expect(()=>reusedSuffix.assertLink(c,{...p,order:{...order,id:actorScope.user_id}},src,identity)).toThrow('LOCAL_SUFFIX_RESULT_REFERENCE_DRIFT');
});
test('N37 suffix requires real three-actor document access and no foreign disclosure',()=>{
 const c=cell('N37-KM'),d=[{type:'invoice',http:200,pdf:true},{type:'pickup_proof',http:200,pdf:true}];
 const foreign=[1,2].map(()=>({list_http:200,count:0,downloads:d.map(x=>({...x,http:403,pdf:false}))}));
 const a={owner:{list_http:200,downloads:d},foreign,anonymous:d.map(x=>({type:x.type,http:401})),external_effects:false};
 const p={...econResult(),scenario_id:'N37',verdict:expected(c),auth_posts:3,steps:[{id:'N37_DOCUMENT_ACCESS',state:'PASS',proof:a},{id:'N37_DOCUMENTS_ORACLE',state:'PASS',proof:{documents:[{invoices:1,handoffs:1,pickup_proofs:1,duplicate_documents:0,real_sends:0}],finance:{}}}]};
 expect(positive(c,p,identity)).toBe(true);
 expect(positive(c,{...p,auth_posts:0},identity)).toBe(false);
 expect(positive(c,{...p,steps:[{...p.steps[0],proof:{...a,foreign:[{...foreign[0],count:1},foreign[1]]}},p.steps[1]]},identity)).toBe(false);
});

const inline=require('../../scripts/recette/local/campaign-inline-refusals');
test('only unresolved supported KM obligations can be added to a fresh nominal chain',()=>{
 expect(inline.eligible([{key:'N11-KM',status:'PREREQ'},{key:'N12-KM',status:'REVIEW_REQUIRED'}])).toEqual(['N11']);
 expect(inline.eligible([{key:'N11-KM',status:'PASS'},{key:'N12-KM',status:'SAFE_RETRY'}])).toEqual(['N12']);
 expect(inline.eligible([{key:'N11-CM',status:'PREREQ'}])).toEqual([]);
});
test('N11 inline proof is bound to the exact draft PO and three refusals before commitment',()=>{
 const src=nominal(),p=src.proof,po=actorScope.agent_id;
 p.steps.find(x=>x.id==='HUB_PO').proof={pos:[{id:po}]};
 const attempts=[{tail:'submit',http:409,code:'PURCHASE_COMMITMENT_NOT_AUTHORIZED'},{tail:'sent',http:409,code:'PURCHASE_ORDER_NOT_SUBMITTED'},{tail:'confirm',http:409,code:'G6_SUPPLIER_SIMULATED_CONFIRMATION_PROOF_INVALID'}];
 const writes=attempts.map(a=>({key:'negative-N11-'+a.tail,endpoint:'/api/purchasing/po/'+po+'/'+a.tail,state:'HTTP_ACK',http:a.http}));
 p.writes=[{key:'prepare-po',state:'HTTP_ACK'},...writes,{key:'commitment',state:'HTTP_ACK'}];
 const b={status:'PASS',profile:'N11',order,po_id:po,pending:null,write_start:1,write_end:4,writes,steps:[{id:inline.STAGES.N11[0],state:'PASS',proof:{screen:[],attempts,screenshot:'a'.repeat(64)}},{id:inline.STAGES.N11[1],state:'PASS',proof:{finance:{},external_supplier_orders:0,oracle:{po_status:'draft',commitments:0,payment_authorizations:0,manual_executions:0,supplier_payments:0,hub_units:0}}}]};
 p.checkpoint_refusals={N11:b};
 const r=inline.makeResult('N11',src,identity);expect(positive(cell('N11-KM'),r,identity)).toBe(true);
 expect(inline.assertLink(cell('N11-KM'),r,src,identity)).toBe(true);
 expect(()=>inline.assertLink(cell('N11-KM'),{...r,source:{...r.source,proof_sha256:'e'.repeat(64)}},src,identity)).toThrow('LOCAL_INLINE_REFUSAL_LINK_DRIFT');
 expect(()=>inline.validateCheckpoint('N11',{...p,writes:[...p.writes.slice(0,4),{key:'internal-payment-auth'}]},b)).toThrow('LOCAL_INLINE_REFUSAL_CHECKPOINT_ORDER');
 expect(()=>inline.validateCheckpoint('N11',p,{...b,pending:'N11_NO_ENGAGEMENT_ORACLE'})).toThrow('LOCAL_INLINE_REFUSAL_STAGES');
});

test('uncertain nominal source holds requested side probes without invalidating existing passes',()=>{
 const ledger=[{key:'N11-KM',status:'PREREQ',reason:'OLD'},{key:'N12-KM',status:'PASS'}];
 expect(inline.holdUncertain(ledger,['N11','N12'],'SAFE_RETRY')).toEqual([]);
 expect(inline.holdUncertain(ledger,['N11','N12'],'REVIEW_REQUIRED')).toEqual(['N11-KM']);
 expect(ledger[0]).toMatchObject({status:'REVIEW_REQUIRED',reason:'LOCAL_INLINE_REFUSAL_SOURCE_UNCERTAIN',prior_classification:{status:'PREREQ',reason:'OLD'}});
 expect(ledger[1].status).toBe('PASS');expect(inline.eligible(ledger)).toEqual([]);
});

test('N16 nominal logistics checkpoint requires five refused writes around the real dispatch and handover',()=>{
 const src=nominal(),p=src.proof,box=actorScope.agent_id,ref='EXP-2026-1234',boxRef='KOM-BOX-TEST';
 const attempts=['early-handover','detach','fill','close','advance'].map(label=>({label,http:409,code:'REFUSED',via:'AUTHENTICATED_API_PROBE'}));
 const writes=attempts.map((a,j)=>({key:'n16-'+(j?a.label:'early'),endpoint:j?'/api/admin/workspaces/operations/market/KM/boxes/'+box+'/'+a.label:'/api/admin/workspaces/shipping-customs/market/KM/international/'+ref+'/transition',state:'HTTP_ACK',http:409}));
 const ack=key=>({key,state:'HTTP_ACK'});p.writes=[ack('attach-'+box),writes[0],ack('dispatch-'+box),ack('handover-'+box),...writes.slice(1),ack('forwarder')];
 p.steps.find(x=>x.id==='HUB_SHIPMENT').proof={shipments:[{box_id:box,box_ref:boxRef,shipment_ref:ref,stage:'handed_over'}]};
 const before={box_state:'PACKED',shipment_stage:'hub_ready',forwarder:null,parcel_shipped:0},baseline={box_state:'DISPATCHED',shipment_stage:'handed_over',forwarder:'SIM'},custody=[{event_type:'HUB_HANDOVER'}];
 const b={profile:'N16',status:'PASS',order,box_id:box,box_ref:boxRef,shipment_ref:ref,early_index:1,late_start:4,writes,early:{before,after:{...before},custody_before:[],custody_after:[],attempt:attempts[0]},late:{attempts,baseline,oracle:{...baseline},custody_before:custody,custody_after:custody,screenshot:'a'.repeat(64)}};
 p.checkpoint_refusals={N16:b};const result=inline.makeResult('N16',src,identity);expect(positive(cell('N16-KM'),result,identity)).toBe(true);expect(inline.assertLink(cell('N16-KM'),result,src,identity)).toBe(true);
 expect(()=>inline.validateCheckpoint('N16',p,{...b,late_start:3})).toThrow('LOCAL_INLINE_N16_WRITE_ORDER');
 expect(()=>inline.validateCheckpoint('N16',p,{...b,early:{...b.early,after:{...before,parcel_shipped:1}}})).toThrow('LOCAL_INLINE_N16_EARLY_ORACLE');
 expect(()=>inline.validateCheckpoint('N16',p,{...b,late:{...b.late,oracle:{...baseline,box_state:'PACKED'}}})).toThrow('LOCAL_INLINE_N16_FROZEN_ORACLE');
 expect(inline.eligible([{key:'N16-KM',status:'NOT_RUN'},{key:'N16-CM',status:'NOT_RUN'}])).toEqual(['N16']);
});

test('N17 binds nine denied actor/market probes before the first nominal carrier scan',()=>{
 const src=nominal(),p=src.proof,box=actorScope.user_id,shipment='55555555-5555-4555-8555-555555555555',held='66666666-6666-4666-8666-666666666666',ref='EXP-2026-1234',heldRef='DOUANE-TEST';
 const actors={carrier:actorScope.relais_id,hub:actorScope.user_id,relay:actorScope.agent_id};
 const prefix='/api/admin/workspaces/shipping-customs/market/',km=prefix+'KM/international/'+ref,other=prefix+'CM/international/'+ref;
 const cases=[['release-hold',prefix+'KM/customs/shipments/'+heldRef+'/release',actors.carrier],['release-stage',km+'/transition',actors.carrier],['link',km+'/link-customs',actors.carrier],['amount',km+'/customs-amount',actors.carrier],['cost',km+'/costs',actors.carrier],['other-market',other+'/transition',actors.carrier],['hub-forwarder',km+'/transition',actors.hub],['hub-tracking',km+'/tracking',actors.hub],['relay-forwarder',km+'/transition',actors.relay]];
 const attempts=cases.map(([label,endpoint,actor_id])=>({label,actor_id,http:label==='other-market'?404:403,via:'AUTHENTICATED_API_PROBE'}));
 const writes=cases.map(([label,endpoint],j)=>({key:'n17-'+label,endpoint,state:'HTTP_ACK',http:attempts[j].http}));
 p.writes=[{key:'handover-'+box,state:'HTTP_ACK'},...writes,{key:'carrier-'+shipment+'-carrier-accepted',state:'HTTP_ACK'}];
 p.steps.find(x=>x.id==='HUB_SHIPMENT').proof={shipments:[{shipment_id:shipment,shipment_ref:ref,box_id:box,stage:'handed_over',actor_id:actors.hub}]};
 const baseline={stage:'handed_over',customs_shipment_id:null,tracking_reference:null,charges:0,receipts:0,events:1},holds=[{status:'held'}];
 const b={profile:'N17',status:'PASS',order,shipment_id:shipment,shipment_ref:ref,box_id:box,held_fixture_id:held,held_fixture_ref:heldRef,actors,baseline,after:{...baseline},holds_before:holds,holds_after:holds,write_start:1,write_end:10,writes,evidence:{attempts,tasks:['Suivre'],positive_read:true,held_fixture_id:held,screenshot:'a'.repeat(64)},oracle:{stage:'handed_over',events:1,charges:0,customs_linked:false,tracking:false}};
 p.checkpoint_refusals={N17:b};const c=cell('N17-KM'),res=inline.makeResult('N17',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(()=>inline.validateCheckpoint('N17',p,{...b,holds_after:[{status:'released'}]})).toThrow('LOCAL_INLINE_N17_ORACLE');
 expect(()=>inline.validateCheckpoint('N17',p,{...b,evidence:{...b.evidence,attempts:attempts.map((z,j)=>j===8?{...z,actor_id:actors.carrier}:z)}})).toThrow('LOCAL_INLINE_N17_WRITE_SCOPE');
 expect(()=>inline.validateCheckpoint('N17',p,{...b,evidence:{...b.evidence,tasks:['Mainlevée']}})).toThrow('LOCAL_INLINE_N17_UI');
 expect(()=>inline.validateCheckpoint('N17',p,{...b,write_end:9})).toThrow('LOCAL_INLINE_N17_WRITE_ORDER');
 expect(inline.eligible([{key:'N17-KM',status:'NOT_RUN'},{key:'N17-CM',status:'NOT_RUN'}])).toEqual(['N17']);
});

test('N18 preserves the actual hold and authorized release, with two refused writes before normal customs progression',()=>{
 const src=nominal(),p=src.proof,shipment='55555555-5555-4555-8555-555555555555',customs='66666666-6666-4666-8666-666666666666',admin=actorScope.agent_id,ref='EXP-2026-1234',customsRef='DOUANE-TEST',reason='SIM-LOCAL-N18-HOLD-'+ref;
 const prefix='/api/admin/workspaces/shipping-customs/market/KM',c=prefix+'/customs/shipments/'+customsRef,j=prefix+'/international/'+ref,key='customs-'+shipment+'-';
 const writes=[['hold',c+'/hold',200],['customs-amount',j+'/customs-amount',409],['transition',j+'/transition',409],['release-hold',c+'/release',200]].map(([label,endpoint,http])=>({key:'n18-'+label,endpoint,http,state:'HTTP_ACK'}));
 const ack=x=>({key:key+x,state:'HTTP_ACK'});p.writes=[ack('customs-link'),...writes,ack('customs-amount'),ack('customs-release'),ack('local-delivery')];
 p.steps.find(x=>x.id==='CUSTOMS').proof={shipments:[{shipment_id:shipment,shipment_ref:ref,customs_id:customs,customs_reference:customsRef,customs_actor_id:admin,stage:'local_delivery'}]};
 const baseline={stage:'arrived',customs_shipment_id:customs,receipts:0},before={stage:'arrived',record:{id:customs,status:'pending',holds:0,customs_paid_kmf:null}},held=[{status:'held',held_by:admin,released_by:null,reason}],released=[{...held[0],status:'released',released_by:admin}];
 const b={profile:'N18',status:'PASS',order,shipment_id:shipment,shipment_ref:ref,customs_id:customs,customs_reference:customsRef,admin_id:admin,reason,write_start:1,write_end:5,writes,released_proof:{held,released,baseline,after:{...baseline},before,restored:before,screenshot:'a'.repeat(64),attempts:['customs-amount','transition'].map(label=>({label,http:409,via:'AUTHENTICATED_API_PROBE'}))},oracle:{held_by_role:'admin',events_during_hold:0,stage:'customs_released',customs_paid_kmf:0}};
 p.checkpoint_refusals={N18:b};const cell18=cell('N18-KM'),res=inline.makeResult('N18',src,identity);expect(positive(cell18,res,identity)).toBe(true);expect(inline.assertLink(cell18,res,src,identity)).toBe(true);
 expect(res).toMatchObject({refusal_posts:2,committed_business_effects:2,authorized_hold_and_release_posts:2,refusal_business_effects:0});
 expect(positive(cell18,{...res,committed_business_effects:0},identity)).toBe(false);
 expect(()=>inline.validateCheckpoint('N18',p,{...b,oracle:{...b.oracle,events_during_hold:1}})).toThrow('LOCAL_INLINE_N18_ORACLE');
 expect(()=>inline.validateCheckpoint('N18',p,{...b,released_proof:{...b.released_proof,released:[{...released[0],released_by:actorScope.user_id}]}})).toThrow('LOCAL_INLINE_N18_HOLD_ACTORS');
 expect(()=>inline.validateCheckpoint('N18',p,{...b,write_end:4})).toThrow('LOCAL_INLINE_N18_WRITE_ORDER');
});

test('N19/N20 skip only duplicate ready census, never fresh runtime admission or another scenario',()=>{
 const {reuseRelayAdmission}=require('../../scripts/recette/local/campaign-sweep'),{requiresPickupClient}=require('../../scripts/recette/local/campaign-import-relay');
 for(const profile of ['N19','N20']){
  const c=cell(profile+'-KM'),row={key:c.key,status:'READY',reason:null,legs:[{status:'READY',verdict:'LOCAL_ADMISSION_READY_NOT_EXECUTED'}]};
  expect(reuseRelayAdmission(c,[row])).toBe(true);
  for(const rows of [[],[row,row],[{...row,status:'BLOCKED'}],[{...row,reason:'STALE'}],[{...row,legs:[]}],[{...row,key:profile+'-CM'}],[{...row,legs:[{status:'READY',verdict:'PASS'}]}]])expect(reuseRelayAdmission(c,rows)).toBe(false);
  expect(requiresPickupClient(profile)).toBe(false);
 }
 expect(reuseRelayAdmission(cell('M01-C01-KM'),[{key:'M01-C01-KM',status:'READY',reason:null,legs:[{status:'READY',verdict:'LOCAL_ADMISSION_READY_NOT_EXECUTED'}]}])).toBe(false);
 for(const p of ['M01','M03','M06','N36','N37','N38'])expect(requiresPickupClient(p)).toBe(true);
});

test('N29 uses only N21 direct same-market evidence and two real refusals before its authorized open',()=>{
 const source={key:'N21-KM',sha256:'d'.repeat(64),proof:{...identity,schema:'G6_LOCAL_STOCK_V1',scenario_id:'N21',market:'KM',order,actor_scope:actorScope,external_effects:false,full_chain_certified:false,verdict:expected(cell('N21-KM'))}};
 const p=source.proof,sid='55555555-5555-4555-8555-555555555555',root='/api/pickup/client-session';
 p.steps=require('../../scripts/recette/canonical/stage-registry').N21_STAGE_IDS.map(id=>({id,state:'PASS',proof:id==='BUYER'?{order}:id==='N21_CROSS_RELAY_ORACLE'?{order_status:'available',collected_scans:0,session_status:'CANCELLED'}:{},evidence_sha256:'a'.repeat(64)}));
 const attempts=[{label:'wrong-role',http:403,code:null,via:'API_PROBE'},{label:'session-expired',http:401,code:null,via:'API_PROBE'}];
 const writes=attempts.map(z=>({key:'edge-'+z.label,endpoint:root+'/open',state:'HTTP_ACK',http:z.http}));
 p.writes=[{key:'credential',state:'HTTP_ACK'},...writes,{key:'edge-foreign-valid-credential',state:'HTTP_ACK'},{key:'edge-cleanup',endpoint:root+'/'+sid+'/cancel',state:'HTTP_ACK',http:200}];
 const b={profile:'N29',status:'PASS',order,session_id:sid,agent_id:actorScope.agent_id,client_id:actorScope.user_id,write_start:1,write_end:3,writes,screenshot:'a'.repeat(64),evidence:{attempts,credential_recorded:false},oracle:{order_status:'available',collected_scans:0,session_status:'ISSUED',attempts:attempts.map(({label,http,code})=>({label,http,code}))}};
 p.checkpoint_refusals={N29:b};const c=cell('N29-KM'),res=inline.makeResult('N29',source,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,source,identity)).toBe(true);
 expect(()=>inline.validateCheckpoint('N29',p,{...b,oracle:{...b.oracle,session_status:'OPEN'}})).toThrow('LOCAL_INLINE_N29_ORACLE');
 expect(()=>inline.validateCheckpoint('N29',p,{...b,session_id:actorScope.agent_id})).toThrow('LOCAL_INLINE_N29_WRITE_SCOPE');
 expect(()=>inline.makeResult('N29',{...source,key:'M01-C01-KM'},identity)).toThrow('LOCAL_INLINE_N29_SOURCE');
 expect(inline.eligible([{key:'N29-KM',status:'NOT_RUN'}],'N21-KM')).toEqual(['N29']);
 expect(inline.eligible([{key:'N29-KM',status:'NOT_RUN'}])).toEqual([]);
});

test('N22 precedes N21 without reindexing persisted cells and requests N21/N29 only when pending',()=>{
 const {executionIndices}=require('../../scripts/recette/local/campaign-sweep');
 const cells=[cell('N21-KM'),cell('N21-CM'),cell('N22-KM'),cell('N29-KM')];
 expect(executionIndices(cells)).toEqual([2,0,1,3]);expect(cells[0].key).toBe('N21-KM');
 expect(inline.eligible([{key:'N21-KM',status:'NOT_RUN'},{key:'N29-KM',status:'PREREQ'}],'N22-KM')).toEqual(['N21','N29']);
 expect(inline.eligible([{key:'N21-KM',status:'PASS'},{key:'N29-KM',status:'REVIEW_REQUIRED'}],'N22-KM')).toEqual([]);
 const ledger=[{key:'N21-KM',status:'NOT_RUN'},{key:'N29-KM',status:'NOT_RUN'}];expect(inline.holdUncertain(ledger,['N21','N29'],'REVIEW_REQUIRED','N22-KM')).toEqual(['N21-KM','N29-KM']);expect(ledger.every(x=>x.source_reference.key==='N22-KM')).toBe(true);
});
test('N21 qualifies only the proven forward portion of direct N22 with exact session and nonmutating order',()=>{
 const sid='55555555-5555-4555-8555-555555555555',foreign='66666666-6666-4666-8666-666666666666',otherRelay='77777777-7777-4777-8777-777777777777',second='88888888-8888-4888-8888-888888888888',root='/api/pickup/client-session';
 const labels=['foreign-valid-credential','foreign-session-read','order_by_id','order_by_ref','parcels','relay_list','foreign-scan','foreign-confirm','cleanup'];
 const attempts=labels.map((label,j)=>({label,http:j===8?200:403,via:j>=1&&j<=5?'API_GET':'API_PROBE'}));
 const ack=(key,endpoint,http)=>({key,endpoint,http,state:'HTTP_ACK'}),writes=[ack('edge-foreign-valid-credential',root+'/open',403),ack('open',root+'/open',200),ack('edge-foreign-scan',root+'/'+sid+'/scan',403),ack('edge-foreign-confirm',root+'/'+sid+'/confirm',403),ack('edge-cleanup',root+'/'+sid+'/cancel',200)];
 const before={status:'available',collected_scans:0,qty_collected:0},evidence={attempts,credential_recorded:false,legitimate_session_read:true,legitimate_order_read:true,session_id:sid,foreign_agent_id:foreign,foreign_relais_id:otherRelay};
 const b={profile:'N21',status:'PASS',order,session_id:sid,agent_id:actorScope.agent_id,foreign_agent_id:foreign,foreign_relais_id:otherRelay,evidence,oracle:{order_status:'available',collected_scans:0,session_status:'CANCELLED',selected:0,before,after:{...before}},screenshot:'a'.repeat(64),write_start:1,write_end:6,writes};
 const p={...identity,schema:'G6_LOCAL_STOCK_V1',scenario_id:'N22',market:'KM',order,actor_scope:actorScope,external_effects:false,full_chain_certified:false,verdict:expected(cell('N22-KM')),writes:[ack('credential',root+'/credential',201),...writes,ack('edge-b-credential',root+'/credential',201)],checkpoint_refusals:{N21:b}};
 p.steps=require('../../scripts/recette/canonical/stage-registry').N22_STAGE_IDS.map(id=>({id,state:'PASS',evidence_sha256:'a'.repeat(64),proof:id==='BUYER'?{order}:id==='N22_TWO_RELAYS_ATTEMPTS'?{bidirectional:true,second_order_id:second,attempts}:id==='N22_TWO_RELAYS_ORACLE'?{order_status:'available',collected_scans:0,session_status:'CANCELLED'}:{}}));
 const src={key:'N22-KM',sha256:'d'.repeat(64),proof:p},c=cell('N21-KM'),res=inline.makeResult('N21',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(res).toMatchObject({refusal_posts:3,authorized_session_open_and_cancel_posts:2});
 expect(()=>inline.validateCheckpoint('N21',p,{...b,oracle:{...b.oracle,after:{...before,qty_collected:1}}})).toThrow('LOCAL_INLINE_N21_ORACLE');
 expect(()=>inline.validateCheckpoint('N21',p,{...b,foreign_relais_id:actorScope.relais_id})).toThrow('LOCAL_INLINE_N21_SCOPE');
 expect(()=>inline.validateCheckpoint('N21',p,{...b,write_end:5})).toThrow('LOCAL_INLINE_N21_WRITE_ORDER');
});

test('N25 uses the exact N26b intake checkpoint before administrative wallet credit',()=>{
 const request='55555555-5555-4555-8555-555555555555',item='66666666-6666-4666-8666-666666666666',wallet='77777777-7777-4777-8777-777777777777',root='/api/relay/returns';
 const attempts=[{label:'sav-duplicate-dossier',http:409,replayed:false},{label:'sav-replay-intake',http:200,replayed:true},{label:'sav-altered-intake',http:409,replayed:false}];
 const ack=(key,endpoint,http)=>({key,endpoint,http,state:'HTTP_ACK'}),writes=[ack('sav-create',root,201),ack('sav-intake',root+'/intake',201),...attempts.map((z,j)=>ack(z.label,j===0?root:root+'/intake',z.http))];
 const oracle={dossiers:1,physical_receipts:1,compensations:0,wallet_credits:0,refunds:0,stock_unchanged:true,dossier_status:'open'};
 const b={profile:'N25',status:'PASS',order,request_id:request,item_id:item,relay_id:actorScope.relais_id,receipt:{request_id:request,relay_id:actorScope.relais_id,quantity:1},stock_before:4,attempts,oracle,finance:{},screenshot:'a'.repeat(64),write_start:1,write_end:6,writes};
 const decision={request_id:request,movement:'wallet_credit',currency:'KMF',wallet_transaction_id:wallet};
 const final={dossiers:1,physical_receipts:1,wallet_receipts:1,wallet_transaction_id:wallet,payer_matches_order:true,refunds:0,psp_intents:0,stock_unchanged:true};
 const p={...identity,schema:'G6_LOCAL_STOCK_V1',scenario_id:'N26b',market:'KM',order,actor_scope:actorScope,external_effects:false,full_chain_certified:false,certified:false,verdict:'LOCAL_N26b_SAV_TECHNICAL_ONLY',writes:[ack('confirm','/api/pickup/client-session/x/confirm',200),...writes,ack('sav-wallet',root+'/'+request+'/compensation',201)],checkpoint_refusals:{N25:b}};
 p.steps=require('../../scripts/recette/canonical/stage-registry').N26B_STAGE_IDS.map(id=>({id,state:'PASS',evidence_sha256:'a'.repeat(64),proof:id==='BUYER'?{order}:id==='N26B_SAV_COMPENSATION_DECISION'?{request_id:request,stock_before:4,attempts,decision}:id==='N26B_SAV_COMPENSATION_ORACLE'?{oracle:final}:{}}));
 const src={key:'N26-N26b-KM',sha256:'d'.repeat(64),proof:p},c=cell('N25-KM'),res=inline.makeResult('N25',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(res).toMatchObject({refusal_posts:2,committed_business_effects:2,authorized_dossier_and_intake_posts:2,idempotent_replays:1,automatic_compensations:0});
 expect(()=>inline.validateCheckpoint('N25',p,{...b,oracle:{...oracle,wallet_credits:1}})).toThrow('LOCAL_INLINE_N25_ORACLE');
 expect(()=>inline.validateCheckpoint('N25',p,{...b,attempts:attempts.map((z,j)=>j===1?{...z,replayed:false}:z)})).toThrow('LOCAL_INLINE_N25_ATTEMPTS');
 expect(()=>inline.validateCheckpoint('N25',p,{...b,write_end:5})).toThrow('LOCAL_INLINE_N25_WRITE_ORDER');
 expect(inline.eligible([{key:'N25-KM',status:'NOT_RUN'}],'N26-N26b-KM')).toEqual(['N25']);
 expect(require('../../scripts/recette/local/campaign-sweep').executionIndices([c,cell('N26-N26b-KM')])).toEqual([1,0]);
});

test('N24 and N28 retain distinct effect proofs and skip only redundant ready admissions',()=>{
 const {validatePickupEffectProof,reuseRelayAdmission}=require('../../scripts/recette/local/campaign-sweep'),stages=require('../../scripts/recette/canonical/stage-registry');
 const root='/api/pickup/client-session/',sid='55555555-5555-4555-8555-555555555555',url=root+sid;
 const ack=(key,endpoint,http,state='HTTP_ACK')=>({key,endpoint,http,state});
 const pg=committed=>({unit_count:1,order_status:committed?'collected':'available',session_status:committed?'CONSUMED':'OPEN',scans:committed?1:0,collected_units:committed?1:0});
 const read=status=>({http:200,status,via:'NATIVE_VERIFY_CODE_GET'});
 const make=(profile,action,oracle,confirm)=>({schema:'G6_LOCAL_STOCK_V1',...identity,scenario_id:profile,market:'KM',order,certified:false,full_chain_certified:false,external_effects:false,verdict:expected(cell(profile+'-KM')),steps:stages[profile+'_STAGE_IDS'].map((id,j,all)=>({id,state:'PASS',evidence_sha256:'a'.repeat(64),proof:j===0?{order}:j===all.length-2?action:j===all.length-1?oracle:{}})),writes:[ack('attest-unit',url+'/scan',200),...confirm]});
 const a24={credential_recorded:false,collection_scan_id:sid,attempts:[{label:'confirm-1',http:409,code:'PICKUP_SESSION_NOT_OPEN',via:'API_PROBE'},{label:'confirm-0',http:200,via:'API_PROBE'}]};
 const o24={status:'collected',collected_scans:1,qty_collected:1};
 const p24=make('N24',a24,o24,[ack('edge-confirm-0',url+'/confirm',200),ack('edge-confirm-1',url+'/confirm',409)]);
 const a28={attempts:['HTTP500','RESPONSE_LOST'].map((kind,j)=>({kind,request_seen:true,client_saw_failure:true,screen_claims_success:false,server_http:j?200:null,screenshot:'a'.repeat(64)})),after_http500:pg(false),after_lost_response:pg(true),retry_before_commit:read('OPEN'),reconcile_after_commit:read('CONSUMED'),committed_before_retry:true,actual_confirm_posts:1};
 const o28={oracle:{...o24,committed_before_retry:true},final_session:pg(true)};
 const p28=make('N28',a28,o28,[ack('n28-http500',url+'/confirm',500,'SIMULATED_NO_SERVER_REQUEST'),ack('n28-response_lost',url+'/confirm',200,'SERVER_RESPONSE_LOST_TO_UI')]);
 for(const [profile,p] of [['N24',p24],['N28',p28]]){
  const c=cell(profile+'-KM'),row={key:c.key,status:'READY',reason:null,legs:[{status:'READY',verdict:'LOCAL_ADMISSION_READY_NOT_EXECUTED'}]};
  expect(positive(c,p,identity)).toBe(true);expect(reuseRelayAdmission(c,[row])).toBe(true);
  expect(reuseRelayAdmission(c,[{...row,status:'BLOCKED'}])).toBe(false);
  expect(positive(c,{...p,writes:[...p.writes,ack('extra',url+'/confirm',200)]},identity)).toBe(false);
  expect(validatePickupEffectProof(c,{...p,steps:p.steps.slice(0,-1)})).toBe(false);
 }
 expect(validatePickupEffectProof(cell('N24-KM'),p28)).toBe(false);
 expect(validatePickupEffectProof(cell('N28-KM'),p24)).toBe(false);
 expect(positive(cell('N28-KM'),{...p28,writes:p28.writes.map(w=>({...w,state:'HTTP_ACK'}))},identity)).toBe(false);
});

test('N30 qualifies actual zero-write dashboard reads on the exact N32 available order',()=>{
 const b0={...order,user_id:actorScope.user_id,relais_id:actorScope.relais_id,market:'KM',status:'available',payment_status:'paid',fulfillment_source:'LOCAL_STOCK',quantity:1,simulation_scope:'G6-LOCAL',total_kmf:1000};
 const reads={via:'AUTHENTICATED_CHROMIUM_CONTEXT_GET_NOT_UI',order360:{http:200,status:'available',payment_status:'paid',total_kmf:1000,simulation_scope:'G6-LOCAL',items:1,quantity:1,parcels:1},commerce:{http:200,ca_value:2000,from:'2026-12-01T00:00:00Z',to:'2026-12-12T00:00:00Z'}};
 const oracle={order_360_matches_pg:true,kpi_ca_pg:2000,kpi_ca_api:2000,scoped_fixtures_excluded_kmf:1000,order_in_window:true,order_simulation_scope:'G6-LOCAL'};
 const b={profile:'N30',status:'PASS',order,admin_id:'55555555-5555-4555-8555-555555555555',before:b0,after:{...b0},reads,oracle,write_start:1,write_end:1,writes:[]};
 const p={...identity,schema:'G6_LOCAL_STOCK_V1',scenario_id:'N32',market:'KM',order,actor_scope:actorScope,external_effects:false,full_chain_certified:false,certified:false,verdict:expected(cell('N32-KM')),writes:[{key:'local-receipt',endpoint:'/api/orders/'+order.id+'/local-relay-receipt',state:'HTTP_ACK',http:200},{key:'n32-client-role',state:'HTTP_ACK',http:403}],checkpoint_refusals:{N30:b}};
 p.steps=require('../../scripts/recette/canonical/stage-registry').N32_STAGE_IDS.map(id=>({id,state:'PASS',evidence_sha256:'a'.repeat(64),proof:id==='BUYER'?{order}:id==='N32_NO_MUTATION_ORACLE'?{oracle:{status:'available',collected_scans:0,qty_collected:0},before:{codes:1},after:{codes:1}}:{}}));
 const src={key:'N32-KM',sha256:'d'.repeat(64),proof:p},c=cell('N30-KM'),res=inline.makeResult('N30',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(res).toMatchObject({refusal_posts:0,committed_business_effects:0});
 expect(()=>inline.validateCheckpoint('N30',p,{...b,oracle:{...oracle,kpi_ca_api:3000}})).toThrow('LOCAL_INLINE_N30_ORACLE');
 expect(()=>inline.validateCheckpoint('N30',p,{...b,write_end:2})).toThrow('LOCAL_INLINE_N30_WRITE_ORDER');
 expect(()=>inline.validateCheckpoint('N30',p,{...b,after:{...b0,status:'collected'}})).toThrow('LOCAL_INLINE_N30_SCOPE');
 expect(require('../../scripts/recette/local/campaign-sweep').executionIndices([c,cell('N32-KM')])).toEqual([1,0]);
});

test('N38 links an independently verified isolated PDF recovery and one nominal dry-run, never claims same-order fault',()=>{
 const src=nominal(),p=src.proof,admin='55555555-5555-4555-8555-555555555555';
 const isolated={scope:'DEDICATED_LOCAL_POSTGRES_INTEGRATION_FIXTURE',profile:'N38',market:'KM',sha:identity.sha,database:'komerce_n38_test',passed_tests:1,source_sha256:'a'.repeat(64),report_sha256:'b'.repeat(64),failure_leg:'PDF_WRITE_FAILURE_AFTER_COMMIT_RECOVERED_IDEMPOTENTLY',same_campaign_order:false,external_effects:false};
 const dry_run={via:'API_PROBE_NO_SCREEN_GESTURE',http:200,dry_run:true,issued:0,failed:0,families:{invoice:{missing:0},pickup_proof:{missing:0}}};
 const oracle={handoffs:1,invoices:1,invoice_pdf:1,pickup_proofs:1,duplicate_documents:0,pickup_proof_duplicates:0,real_sends:0,failure_leg:'NOT_PROVEN_NO_FAULT_INJECTION_ON_STAGING',missing_for_order:{invoice:0,pickup_proof:0},resume_detects_missing:false,dry_run_global_missing:{invoice:0,pickup_proof:0}};
 const w={key:'n38-reconcile-dry-run',endpoint:'/api/admin/documents/reconcile',state:'HTTP_ACK',http:200};p.writes.push(w);
 const b={profile:'N38',status:'PASS',order,admin_id:admin,collection_scan_id:p.pickup.collection_scan_id,isolated_failure_and_recovery:isolated,same_campaign_order:false,full_postcommit_failure_certification:false,dry_run,oracle,finance:{},write_start:1,write_end:2,writes:[w]};
 p.checkpoint_refusals={N38:b};const c=cell('N38-KM'),res=inline.makeResult('N38',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(res).toMatchObject({refusal_posts:0,committed_business_effects:0,authorized_dry_run_posts:1,same_campaign_order:false});
 expect(()=>inline.validateCheckpoint('N38',p,{...b,isolated_failure_and_recovery:{...isolated,passed_tests:0}})).toThrow('LOCAL_INLINE_N38_SCOPE');
 expect(()=>inline.validateCheckpoint('N38',p,{...b,dry_run:{...dry_run,issued:1}})).toThrow('LOCAL_INLINE_N38_DRY_RUN');
 expect(()=>inline.validateCheckpoint('N38',p,{...b,oracle:{...oracle,duplicate_documents:1}})).toThrow('LOCAL_INLINE_N38_ORACLE');
 expect(()=>inline.validateCheckpoint('N38',p,{...b,write_end:3})).toThrow('LOCAL_INLINE_N38_WRITE_SCOPE');
});
test('N33 skips duplicate census only with both exact variant admissions; N36/N38 keep runtime admission',()=>{
 const {reuseRelayAdmission}=require('../../scripts/recette/local/campaign-sweep'),ready=variant_mode=>({variant_mode,status:'READY',verdict:'LOCAL_ADMISSION_READY_NOT_EXECUTED'});
 const c=cell('N33-KM'),row={key:c.key,status:'READY',reason:null,legs:[ready('LOCAL_STOCK'),ready('IMPORT')]};
 expect(reuseRelayAdmission(c,[row])).toBe(true);
 expect(reuseRelayAdmission(c,[{...row,legs:[ready('IMPORT'),ready('LOCAL_STOCK')]}])).toBe(false);
 expect(reuseRelayAdmission(c,[{...row,legs:[ready('LOCAL_STOCK')]}])).toBe(false);
 for(const profile of ['N36','N38']){const c=cell(profile+'-KM');expect(reuseRelayAdmission(c,[{key:c.key,status:'READY',reason:null,legs:[ready(null)]}])).toBe(true);}
});

test('F2/F3 split keys and N40 are planned only from unresolved KM nominal checkpoints',()=>{
 const rows=['N39-N39F2-KM','N39-N39F3-KM','N40-KM'].map(key=>({key,status:'NOT_RUN'}));
 expect(inline.eligible(rows)).toEqual(['N39F2','N39F3','N40']);
 expect(inline.holdUncertain(rows,['N39F2','N39F3','N40'],'REVIEW_REQUIRED')).toEqual(rows.map(x=>x.key));
 expect(inline.eligible(rows)).toEqual([]);
 expect(inline.eligible([{key:'N39-N39F1-KM',status:'NOT_RUN'},{key:'N39-N39F2-CM',status:'NOT_RUN'}])).toEqual([]);
});
test('N39F2 must prove the real refusal at commitment before supplier sent, without wallet or PO changes',()=>{
 const src=nominal(),p=src.proof,po='55555555-5555-4555-8555-555555555555';
 const before={status:'paid',credits:0,refunds:0,psp_intents:0,commitments:1,active_lines:1};
 const attempt={button_visible:true,request_sent:true,message_visible:true,http:403},w={key:'cancel-N39F2',endpoint:'/api/orders/'+order.id+'/cancel',state:'HTTP_ACK',http:403};
 const b={profile:'N39F2',status:'PASS',order,client_id:actorScope.user_id,pending:null,write_start:1,write_end:2,writes:[w],steps:[{id:'N39F2_CLIENT_CANCEL_ATTEMPT',state:'PASS',proof:{attempt,before,after:{...before},screenshot:'a'.repeat(64)}},{id:'N39F2_CANCEL_EFFECTS_ORACLE',state:'PASS',proof:{oracle:{status:'paid',wallet_credits:0,refunds:0,commitments:1,client_http:403},finance:{},fx_snapshot_unchanged:true}}]};
 p.steps.find(z=>z.id==='HUB_COMMITMENT').proof={pos:[{po_id:po}]};
 p.writes=[{key:'internal-submit',state:'HTTP_ACK'},w,{key:'sim-local-sent',state:'HTTP_ACK'}];p.checkpoint_refusals={N39F2:b};
 const c=cell('N39-N39F2-KM'),res=inline.makeResult('N39F2',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(()=>inline.validateCheckpoint('N39F2',p,{...b,steps:[{...b.steps[0],proof:{...b.steps[0].proof,after:{...before,credits:1}}},b.steps[1]]})).toThrow('LOCAL_INLINE_N39_ORACLE');
 p.writes[2].key='sim-local-confirm';expect(()=>inline.validateCheckpoint('N39F2',p,b)).toThrow('LOCAL_INLINE_N39_F2_BOUNDARY');
});
test('N40 requires exact price variance refusal and unchanged PO before normal confirmation',()=>{
 const src=nominal(),p=src.proof,po='55555555-5555-4555-8555-555555555555',line='66666666-6666-4666-8666-666666666666';
 const before={header:{status:'notified'},lines:[{id:line,confirmed_quantity:null,confirmed_unit_price:null}],commitments:1,payment_authorizations:0,manual_executions:0,external_orders:0,external_payments:0,hub_units:0,hub_allocations:0};
 const w={key:'negative-N40-confirm',endpoint:'/api/purchasing/po/'+po+'/confirm',state:'HTTP_ACK',http:409};
 const b={profile:'N40',status:'PASS',order,po_id:po,line_id:line,quoted:100,typed_quantity:1,typed_price:110.01,confirm:{http:409},via:'AUTHENTICATED_API_PROBE',screenshot:'a'.repeat(64),before,after:JSON.parse(JSON.stringify(before)),oracle:{po_status:'notified',quoted:100,confirmed_price:null,client_http:409,payments:0},finance:{},write_start:1,write_end:2,writes:[w]};
 p.steps.find(z=>z.id==='HUB_PO').proof={pos:[{id:po,lines:[{id:line,quantity:1,unit_price:100}]}]};p.writes=[{key:'sim-local-sent',state:'HTTP_ACK'},w,{key:'sim-local-confirm',state:'HTTP_ACK'}];p.checkpoint_refusals={N40:b};
 const c=cell('N40-KM'),res=inline.makeResult('N40',src,identity);expect(positive(c,res,identity)).toBe(true);expect(inline.assertLink(c,res,src,identity)).toBe(true);
 expect(()=>inline.validateCheckpoint('N40',p,{...b,typed_price:100})).toThrow('LOCAL_INLINE_N40_SCOPE');
 expect(()=>inline.validateCheckpoint('N40',p,{...b,after:{...before,manual_executions:1}})).toThrow('LOCAL_INLINE_N40_ORACLE');
});

test('optimization count is derived from all 149 obligations, not a measured runtime speedup',()=>{
 const {optimizationPlan}=require('../../scripts/recette/local/campaign-sweep'),p=optimizationPlan(expand());
 expect(p).toMatchObject({total_cells:149,shared_cells:72,independent_before_checkpoint_reuse:77,targeted_suffix_cells:6,conditional_checkpoint_cells:13,minimum_independent_cells_if_all_reuse_succeeds:58,measured:false});
 expect(new Set([...p.conditional_checkpoint_keys,...p.targeted_suffix_keys]).size).toBe(19);
});
test('N39F3 remains between handover and the first N17 probe or carrier acceptance',()=>{
 const src=nominal(),p=src.proof,box=actorScope.agent_id,sh='55555555-5555-4555-8555-555555555555',ref='EXP-2026-1234';
 const before={status:'shipped',credits:0,refunds:0,psp_intents:0,commitments:1,active_lines:1},shipment={stage:'handed_over',events:1};
 const attempt={button_visible:true,request_sent:true,message_visible:true,http:403},w={key:'cancel-N39F3',endpoint:'/api/orders/'+order.id+'/cancel',state:'HTTP_ACK',http:403};
 const b={profile:'N39F3',status:'PASS',order,client_id:actorScope.user_id,pending:null,write_start:1,write_end:2,writes:[w],shipment_id:sh,shipment_ref:ref,shipment_before:shipment,shipment_after:{...shipment},steps:[{id:'N39F3_CLIENT_CANCEL_ATTEMPT',state:'PASS',proof:{attempt,before,after:{...before},screenshot:'a'.repeat(64)}},{id:'N39F3_CANCEL_EFFECTS_ORACLE',state:'PASS',proof:{oracle:{status:'shipped',wallet_credits:0,refunds:0,client_http:403},finance:{},fx_snapshot_unchanged:true}}]};
 p.steps.find(z=>z.id==='HUB_SHIPMENT').proof={shipments:[{shipment_id:sh,shipment_ref:ref,box_id:box,stage:'handed_over'}]};
 p.writes=[{key:'handover-'+box,state:'HTTP_ACK'},w,{key:'carrier-'+sh+'-carrier-accepted',state:'HTTP_ACK'}];p.checkpoint_refusals={N39F3:b};
 const c=cell('N39-N39F3-KM'),res=inline.makeResult('N39F3',src,identity);expect(positive(c,res,identity)).toBe(true);
 expect(()=>inline.validateCheckpoint('N39F3',p,{...b,shipment_after:{...shipment,stage:'carrier_accepted'}})).toThrow('LOCAL_INLINE_N39_F3_BOUNDARY');
 p.writes[2].key='n17-release-hold';p.checkpoint_refusals.N17={write_start:2};expect(inline.validateCheckpoint('N39F3',p,b)).toBe(true);
});

test('native PO market substitution never shadows the Chromium market locator',async()=>{
 const {dossierFactory}=require('../../scripts/recette/local/campaign-import-vendor');
 const root=path.resolve(__dirname,'../..'),poId='55555555-5555-4555-8555-555555555555';
 const check=(v,c)=>{if(!v)throw Error(c);};
 for(const marketCode of ['KM','CM','CG']){
  const locator={isVisible:async()=>true,inputValue:async()=>marketCode==='KM'?'CM':'KM'};
  const select=jest.fn().mockResolvedValue(undefined),navigate=jest.fn().mockResolvedValue({headers:()=>({'x-admin-generation':'v44-r0'})});
  const board={purchase_orders:[{id:poId,market:marketCode,reference:'PO-EXACT'},{id:'other',market:marketCode,reference:'PO-OTHER'}]};
  const role={getByRole:()=>role};
  const page={locator:()=>locator,getByRole:()=>role,request:{get:async()=>({ok:()=>true,json:async()=>board})},frameLocator:()=>{throw Error('BOARD_IDENTITY_ACCEPTED');}};
  const open=dossierFactory(root,marketCode,poId,order.id,check,navigate,async()=>{},async()=>{},select);
  await expect(open(page)).rejects.toThrow('BOARD_IDENTITY_ACCEPTED');
  expect(select).toHaveBeenCalledWith(page,locator,marketCode);
  board.purchase_orders[0].market=marketCode==='KM'?'CM':'KM';
  await expect(open(page)).rejects.toThrow('G6_V44_COMMITMENT_PO_SCOPE');
 }
});

test('diagnostic quarantine releases only the seven never-started dependent checkpoints',()=>{
 const {PIN,releaseUnstarted}=require('../../scripts/recette/local/campaign-quarantine');
 const src={key:'M01-C01-KM',status:'REVIEW_REQUIRED',reason:PIN.failure};
 const make=key=>({key,status:'REVIEW_REQUIRED',reason:'LOCAL_INLINE_REFUSAL_SOURCE_UNCERTAIN',source_reference:{key:src.key}});
 const n11=make('N11-KM'),n12=make('N12-KM'),f3=make('N39-N39F3-KM'),other={...make('N18-KM'),source_reference:{key:'OTHER'}},done={key:'N16-KM',status:'PASS'};
 const rows=[src,n11,n12,f3,other,done];
 expect(releaseUnstarted(rows)).toEqual(['N12-KM','N39-N39F3-KM']);
 expect(src.status).toBe('REVIEW_REQUIRED');expect(n11.status).toBe('REVIEW_REQUIRED');
 expect(n12.status).toBe('PREREQ');expect(f3.status).toBe('PREREQ');expect(other.status).toBe('REVIEW_REQUIRED');expect(done.status).toBe('PASS');
 expect(releaseUnstarted(rows)).toEqual([]);
 expect(()=>releaseUnstarted([{...src,reason:'UNKNOWN'}])).toThrow('LOCAL_QUARANTINE_LEDGER_SCOPE');
});
test('quarantine accepts exact acknowledged prefix but not a fourth write or changed PO',()=>{
 const {PIN,validatePrefix}=require('../../scripts/recette/local/campaign-quarantine'),order={id:PIN.order_id,reference:PIN.reference};
 const po={id:PIN.po_id,supplier_id:PIN.supplier_id,trigger_mode:'manual',line_ids:[PIN.line_id],lines:[{id:PIN.line_id,quantity:1,unit_price:3.35,currency:'USD'}]};
 const writes=['checkout','cash','prepare-po'].map((key,j)=>({key,endpoint:['/api/orders','/api/admin/workspaces/operations/market/KM/orders/'+PIN.reference+'/confirm-cash','/api/purchasing/po/prepare'][j],state:'HTTP_ACK',http:[201,200,201][j]}));
 const log=writes.map((w,j)=>({key:w.key,endpoint:w.endpoint,time:new Date(1000*(j+1)).toISOString()}));
 const p={schema:'G6_LOCAL_STOCK_V1',scenario_id:'M01',market:'KM',configuration:'C01',run_id:PIN.run_id,sha:PIN.sha,db_fingerprint:PIN.db_fingerprint,external_effects:false,certified:false,verdict:'BLOCKED',failure:{stage:'HUB_COMMITMENT',reason:PIN.failure},order,actor_scope:{user_id:PIN.user_id,relais_id:PIN.relais_id,agent_id:PIN.agent_id},steps:['BUYER','RELAY_CASH','HUB_PO'].map((id,j)=>({id,state:'PASS',proof:{screenshot:'a'.repeat(64),...[{order,oracle:{basket_exact:true,v2_ordinals:[1]}},{oracle:{paid:true,cash_count:1,control_count:1}},{pos:[po]}][j]},evidence_sha256:'b'.repeat(64)})),basket:[{product_id:PIN.product_id,sku_id:PIN.sku_id,supplier_id:PIN.supplier_id,quantity:1,supplier_unit_price:3.35,supplier_currency:'USD',fulfillment_source:'IMPORT'}],writes,checkpoint_refusals:{N11:{profile:'N11',status:'RUNNING',order,po_id:PIN.po_id,steps:[],pending:'N11_PO_NO_COMMITMENT_ATTEMPT',write_start:3}}};
 expect(validatePrefix(p,log)).toBe(true);
 expect(()=>validatePrefix({...p,writes:[...writes,{key:'commitment',state:'SENT'}]},log)).toThrow('LOCAL_QUARANTINE_WRITE_UNCERTAIN');
 expect(()=>validatePrefix(p,[...log,log[2]])).toThrow('LOCAL_QUARANTINE_WRITE_UNCERTAIN');
 expect(()=>validatePrefix({...p,checkpoint_refusals:{N11:{...p.checkpoint_refusals.N11,write_start:4}}},log)).toThrow('LOCAL_QUARANTINE_CHECKPOINT_UNCERTAIN');
 po.lines[0].unit_price=4;expect(()=>validatePrefix(p,log)).toThrow('LOCAL_QUARANTINE_PO_PROOF');
});

test('generic pre-receipt fence rejects unacknowledged writes, foreign scope and all side effects',()=>{
 const {validatePrefix}=require('../../scripts/recette/local/campaign-diagnostic-fence');
 const src=nominal(),p=src.proof,id='55555555-5555-4555-8555-555555555555',sku='66666666-6666-4666-8666-666666666666',supplier='77777777-7777-4777-8777-777777777777',line='88888888-8888-4888-8888-888888888888';
 const po={id,supplier_id:supplier,trigger_mode:'manual',line_ids:[line],lines:[{id:line,quantity:1,unit_price:3.35,currency:'USD'}]},money={amount:3.35,currency:'USD'};
 const finish=[{po_id:id,units:1,money,simulated:true,external_orders:0,external_payments:0,live_preflight_performed:false}];
 const steps=['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION'].map((id,j)=>({id,state:'PASS',evidence_sha256:'a'.repeat(64),proof:{screenshot:'a'.repeat(64),...[{order,oracle:{basket_exact:true,v2_ordinals:[1]}},{oracle:{paid:true,cash_count:1,control_count:1}},{pos:[po]},{pos:[{po_id:po.id,...money,internal_only:true}]},{pos:[{po_id:po.id,local_simulation_action_visible:true,live_supplier_readiness_certified:false}]},{pos:finish}][j]}}));
 const writes=[['checkout','/api/orders',201],['cash','/api/admin/workspaces/operations/market/KM/orders/'+order.reference+'/confirm-cash',200],['prepare-po','/api/purchasing/po/prepare',201],...['authorize-commitment','submit','sent','confirm','authorize-payment'].map((suffix,j)=>[['commitment','internal-submit','sim-local-sent','sim-local-confirm','internal-payment-auth'][j],'/api/purchasing/po/'+id+'/'+suffix,[201,200,200,200,201][j]])].map(([key,endpoint,http])=>({key,endpoint,http,state:'HTTP_ACK'}));
 const log=writes.map((w,j)=>({key:w.key,endpoint:w.endpoint,time:new Date(j*1000).toISOString()}));
 const report={...p,...identity,schema:'G6_LOCAL_STOCK_V1',environment:'LOCAL_TECHNICAL_ONLY',scenario_id:'M01',market:'KM',configuration:'C01',run_id:sku,certified:false,external_effects:false,verdict:'BLOCKED',failure:{stage:'HUB_RECEIVING',reason:'LOCAL_STOCK_UI_TIMEOUT'},actor_scope:actorScope,order,steps,writes,vendor:finish,basket:[{product_id:sku,sku_id:sku,supplier_id:supplier,quantity:1,fulfillment_source:'IMPORT'}]};
 expect(validatePrefix(report,log,identity).cell.key).toBe('M01-C01-KM');
 expect(()=>validatePrefix({...report,writes:[...writes,{key:'receive-'+id,state:'SENT'}]},log,identity)).toThrow('LOCAL_DIAGNOSTIC_WRITE_UNCERTAIN');
 expect(()=>validatePrefix({...report,market:'XX'},log,identity)).toThrow('LOCAL_DIAGNOSTIC_RECEIPT_SCOPE');
 expect(()=>validatePrefix({...report,checkpoint_refusals:{N11:{status:'RUNNING'}}},log,identity)).toThrow('LOCAL_DIAGNOSTIC_SIDE_EFFECTS_REQUIRE_REVIEW');
 expect(()=>validatePrefix({...report,steps:steps.slice(0,5)},log,identity)).toThrow('LOCAL_DIAGNOSTIC_PREFIX_PROOF');
 // Same confirmed prefix, but N12 and N14 must have only commitment authorization.
 // Match the JSON-on-disk loader, not a native structuredClone from outside Jest's realm.
 const beforePayment=JSON.parse(JSON.stringify(report));beforePayment.scenario_id='N12';beforePayment.configuration=null;beforePayment.failure.stage='N12_PAYMENT_SINGLE_VALIDATOR';delete beforePayment.vendor;beforePayment.steps[5].proof.pos[0].payment_authorization_skipped=true;beforePayment.writes.pop();
 expect(validatePrefix(beforePayment,log.slice(0,-1),identity).rule.authCount).toBe(1);
 expect(()=>validatePrefix({...beforePayment,writes},log,identity)).toThrow('LOCAL_DIAGNOSTIC_WRITE_UNCERTAIN');
 expect(()=>validatePrefix({...beforePayment,failure:{stage:'N12_NO_PAYMENT_ORACLE',reason:'LOCAL_STOCK_UI_TIMEOUT'}},log.slice(0,-1),identity)).toThrow('LOCAL_DIAGNOSTIC_RECEIPT_SCOPE');
 const beforeReceipt=JSON.parse(JSON.stringify(beforePayment));beforeReceipt.scenario_id='N14';beforeReceipt.failure.stage='N14_RECEIVING_QTY_ATTEMPTS';beforeReceipt.vendor={pos:beforeReceipt.steps[5].proof.pos,receiptEdge:true};
 expect(validatePrefix(beforeReceipt,log.slice(0,-1),identity).rule.authCount).toBe(1);
 expect(()=>validatePrefix({...beforeReceipt,vendor:beforeReceipt.steps[5].proof.pos},log.slice(0,-1),identity)).toThrow('LOCAL_DIAGNOSTIC_VENDOR_PROOF');
 expect(()=>validatePrefix({...beforeReceipt,writes:[...beforeReceipt.writes,{key:'n14-excess',state:'SENT'}]},log.slice(0,-1),identity)).toThrow('LOCAL_DIAGNOSTIC_WRITE_UNCERTAIN');
});

test('progress separates cells traversed from independently or canonically proven cells',()=>{
 const {progress}=require('../../scripts/recette/local/campaign-sweep');
 const r={cells:[{key:'a',status:'PASS'},{key:'b',status:'COVERED_CANONICAL'},{key:'c',status:'HISTORICAL_RECONCILED'},{key:'d',status:'PREREQ'},{key:'e',status:'REVIEW_REQUIRED'},{key:'f',status:'SHARED_PENDING'}]};
 expect(progress(r,4)).toEqual({visited:4,total:6,remaining_to_visit:2,covered:2,remaining_to_prove:4,coverage_pct:33.3,review:1,prereq:1,shared_pending:1,historical:1});
 expect(()=>progress(r,7)).toThrow('LOCAL_SWEEP_PROGRESS_INVALID');
});
test('interruption recovery is pre-dispatch only and refuses an active durable fence',()=>{
 const {interruptionCandidate}=require('../../scripts/recette/local/campaign-sweep');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g6-resume-'));
 try{
  const a={started_at:'2026-12-12T11:12:47.131Z',dispatch_state:'VERIFYING_FROZEN'},x={key:'N06-KM',status:'PREREQ',attempts:[a]},r={completed_pass:false,safety_hold:false,pending_cell:x.key,cells:[x]};
  expect(interruptionCandidate(r,dir,identity,'dry-run').legacy).toBe(false);
  a.dispatch_state='ADAPTER_ENTERED';expect(()=>interruptionCandidate(r,dir,identity,'dry-run')).toThrow('LOCAL_SWEEP_INTERRUPTED_LEGACY_UNPROVEN');
  a.dispatch_state='VERIFYING_FROZEN';fs.writeFileSync(path.join(dir,'g6-local-M02-pending-'+identity.db_fingerprint+'.json'),'{}');
  expect(()=>interruptionCandidate(r,dir,identity,'dry-run')).toThrow('LOCAL_SWEEP_INTERRUPTED_RECONCILE_FIRST');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('price recovery recognizes only the exact committed event and inverse audit event',()=>{
 const {PIN,originalEvent,restoredEvent}=require('../../scripts/recette/local/campaign-price-recovery');
 const event={id:PIN.event,action:'SET',old_amount:'3990.0000',new_amount:'3991.0000',old_status:'LOCAL_ACTIVE',new_status:'LOCAL_ACTIVE',actor_id:PIN.actor,source:'market_catalog_atomic_reprice',created_at:PIN.committed};
 expect(originalEvent(event)).toBe(true);
 expect(originalEvent({...event,actor_id:'other'})).toBe(false);
 expect(originalEvent({...event,created_at:'2026-12-12T11:21:10Z'})).toBe(false);
 const intent={started_at:'2026-12-12T11:23:00Z'},inverse={...event,id:'new',old_amount:'3991',new_amount:'3990',created_at:'2026-12-12T11:23:01Z'};
 expect(restoredEvent(inverse,intent)).toBe(true);
 expect(restoredEvent({...inverse,new_amount:3992},intent)).toBe(false);
 expect(restoredEvent({...inverse,created_at:PIN.committed},intent)).toBe(false);
});

test('archived price recovery awaits the PostgreSQL proof before closing its connection',()=>{
 const source=fs.readFileSync(require.resolve('../../scripts/recette/local/campaign-price-recovery'),'utf8');
 expect(source).toMatch(/if\(archived\)\{[^\n]*return await validateProof\(read\(f\.proof\)\);\}/);
});
