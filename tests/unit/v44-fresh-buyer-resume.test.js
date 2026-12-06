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
