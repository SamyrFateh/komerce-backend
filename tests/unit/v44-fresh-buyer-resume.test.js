'use strict';
/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const {SOURCE,verifySource,bind,assertPending}=require('../../scripts/recette/canonical/v44-fresh-buyer-resume');
const run=()=>({id:Number(SOURCE.run),path:SOURCE.workflow,head_sha:SOURCE.sha,event:'issues',status:'completed',conclusion:'failure',run_attempt:1,actor:{login:'SamyrFateh'},repository:{full_name:SOURCE.repo}});
const artifacts=()=>({artifacts:[{id:SOURCE.artifact,name:'g6-dynamic-fresh-buyer-cash-'+SOURCE.run,expired:false,workflow_run:{id:Number(SOURCE.run),head_sha:SOURCE.sha},digest:SOURCE.archive}]});
const pg=()=>({id:SOURCE.order,reference:SOURCE.reference,market:'KM',simulation_scope:'G6-BUYER',payment_mode:'cash_relais',status:'pending',payment_status:'pending',cash_count:0,control_count:0});
const snapshot=()=>({order:{id:SOURCE.order,status:'pending',payment_status:'pending',cash_paid_at:null,stripe_payment_id:null},parcels:[],counts:Object.fromEntries(['purchase_lines','purchase_orders','hub_allocations','hub_units','shipment_receipts','relay_receipts','shipped_scans','shipped_scan_events','shipping_history','available_history','collected_history','consumed_allocations','cash_collections'].map(k=>[k,0]))});
test('authenticates only the pinned failed source run and artifact metadata',()=>{
 expect(()=>verifySource(run(),artifacts(),'SamyrFateh')).not.toThrow();
 for(const delta of [{run_attempt:2},{conclusion:'success'},{head_sha:'0'.repeat(40)},{actor:{login:'other'}}])
  expect(()=>verifySource({...run(),...delta},artifacts(),'SamyrFateh')).toThrow('RUN_DRIFT');
 const a=artifacts();a.artifacts[0].digest='sha256:'+'0'.repeat(64);
 expect(()=>verifySource(run(),a,'SamyrFateh')).toThrow('ARTIFACT_DRIFT');
});
test('rejects altered checkpoint/report bytes without rebinding a historical proof',()=>{
 const original={stage_id:'BUYER',verdict:'PASS',source_run_id:SOURCE.run,staging_sha:SOURCE.sha,db_fingerprint:SOURCE.db,order_id:SOURCE.order,order_reference:SOURCE.reference,market:'KM',scenario_id:'M01',production_permitted:false,attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',evidence_path:SOURCE.report,evidence_sha256:SOURCE.evidence};
 expect(()=>bind(original,Buffer.from('{}'),{})).toThrow('CHECKPOINT_DRIFT');
 expect(original.staging_sha).toBe(SOURCE.sha);
});
test('only pristine same-order pending state permits cash continuation',()=>{
 expect(()=>assertPending(pg(),snapshot())).not.toThrow();
 for(const delta of [{id:'wrong'},{payment_status:'paid'},{cash_count:1},{control_count:1}])
  expect(()=>assertPending({...pg(),...delta},snapshot())).toThrow('ORDER_NOT_PRISTINE_PENDING');
 for(const k of ['purchase_lines','hub_allocations','cash_collections']){
  const s=snapshot();s.counts[k]=1;
  expect(()=>assertPending(pg(),s)).toThrow('ORDER_NOT_PRISTINE_PENDING');
 }
 const s=snapshot();s.parcels=[{}];
 expect(()=>assertPending(pg(),s)).toThrow('ORDER_NOT_PRISTINE_PENDING');
});

const {CASH,REPAIR,verifyPaidSource,assertPaid,bindCash}=require('../../scripts/recette/canonical/v44-fresh-buyer-resume');
const line=()=>({id:REPAIR.line,purchase_order_id:null,product_sku_id:REPAIR.sku,supplier_id:REPAIR.supplier,supplier_unit_ref:REPAIR.vid,supplier_sku:REPAIR.supplierSku,quantity:1,provider:'cj'});
test('paid continuation requires exact one cash, exact repaired line and zero downstream effects',()=>{
 const p={...pg(),status:'ordered',payment_status:'paid',cash_count:1,control_count:1};
 const s=snapshot();Object.assign(s.order,{status:'ordered',payment_status:'paid',cash_paid_at:'2026-12-06T11:17:37Z'});s.counts.purchase_lines=1;s.counts.cash_collections=1;
 expect(()=>assertPaid(p,s,[line()])).not.toThrow();
 for(const delta of [{cash_count:2},{control_count:0},{payment_status:'pending'}])expect(()=>assertPaid({...p,...delta},s,[line()])).toThrow('ORDER_NOT_REPAIRED_PAID');
 expect(()=>assertPaid(p,s,[{...line(),id:'other'}])).toThrow('ORDER_NOT_REPAIRED_PAID');
 expect(()=>assertPaid(p,s,[{...line(),purchase_order_id:'already-prepared'}])).toThrow('ORDER_NOT_REPAIRED_PAID');
 s.counts.hub_units=1;expect(()=>assertPaid(p,s,[line()])).toThrow('ORDER_NOT_REPAIRED_PAID');
});
test('cash artifact must be the exact original first attempt with matching archive',()=>{
 const r={...run(),id:Number(CASH.run),path:CASH.workflow,head_sha:CASH.sha,conclusion:CASH.conclusion};
 const a={artifacts:[{id:CASH.artifact,name:CASH.name,expired:false,workflow_run:{id:Number(CASH.run),head_sha:CASH.sha},digest:CASH.archive}]};
 expect(()=>verifyPaidSource(CASH,r,a,'SamyrFateh')).not.toThrow();
 expect(()=>verifyPaidSource(CASH,{...r,run_attempt:2},a,'SamyrFateh')).toThrow('PAID_RUN_DRIFT');
 expect(()=>bindCash({},Buffer.from('{}'),{})).toThrow('CASH_CHECKPOINT_DRIFT');
});

const {DRAFT,assertDraftState,bindDraft}=require('../../scripts/recette/canonical/v44-fresh-buyer-resume');
test('draft resume accepts only the existing exact PO and no new downstream effects',()=>{
 const p={...pg(),status:'ordered',payment_status:'paid',cash_count:1,control_count:1};
 const s=snapshot();Object.assign(s.order,{status:'ordered',payment_status:'paid',cash_paid_at:'2026-12-06T11:17:37Z'});s.counts.purchase_lines=1;s.counts.cash_collections=1;s.counts.purchase_orders=1;
 const l={...line(),purchase_order_id:DRAFT.po};
 expect(()=>assertPaid(p,s,[l],true)).not.toThrow();
 expect(()=>assertPaid(p,s,[l])).toThrow('ORDER_NOT_REPAIRED_PAID');
 expect(()=>assertPaid(p,s,[{...l,purchase_order_id:'wrong'}],true)).toThrow('ORDER_NOT_REPAIRED_PAID');
 s.counts.hub_units=1;expect(()=>assertPaid(p,s,[l],true)).toThrow('ORDER_NOT_REPAIRED_PAID');
 const state={id:DRAFT.po,status:'draft',trigger_mode:'manual',commitments:0,payments:0,executions:0,all_authorizations:0,peer_lines:0};
 expect(()=>assertDraftState(state)).not.toThrow();
 for(const delta of [{id:'wrong'},{status:'notified'},{trigger_mode:'auto'},{commitments:1},{payments:1},{executions:1},{all_authorizations:1},{peer_lines:1}])expect(()=>assertDraftState({...state,...delta})).toThrow('DRAFT_LIVE_STATE_DRIFT');
 expect(()=>bindDraft({},Buffer.from('{}'),{},{})).toThrow('DRAFT_CHECKPOINT_DRIFT');
});


test('snapshot counts both legacy and grouped PO links without double counting',async()=>{
 const {snapshot:readSnapshot}=require('../../scripts/recette/staging-local-stock-real-relay-cert');
 const query=jest.fn(async(sql,params)=>({rows:sql.includes('AS purchase_orders')?[{purchase_orders:1}]:[]}));
 const result=await readSnapshot({query},SOURCE.order);
 const sql=query.mock.calls.find(([statement])=>statement.includes('AS purchase_orders'))[0];
 expect(sql).toContain('FROM purchase_orders po WHERE po.order_id=$1 OR EXISTS');
 expect(sql).toContain('oi.order_id=$1 AND pl.purchase_order_id=po.id');
 expect(result.counts.purchase_orders).toBe(1);
});
