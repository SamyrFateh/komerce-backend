/** @komerce-arch-lite
 * @role v44-fresh-buyer-resume
 * @domain orders
 * @layer test
 * @owner backend-core
 * @purpose Authenticate one immutable BUYER checkpoint across a corrective staging deploy, without replay.
 * @impact-areas staging-only
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const SOURCE=Object.freeze({
 run:'47635359144',artifact:15981617638,sha:'2bdcee137a1010d60f687a2118efc906ed21e8ac',
 archive:'sha256:ca1934f15de3630b195315b0529af1dd47c4219c551a0858e5247fbca5ca72d9',
 evidence:'ef903d495097d7338fa53600268a386094b6a89726d89c5fe7c415483174cb28',
 order:'d2fca501-eb2f-4a17-ad6c-41655923063b',reference:'KYJGM48',db:'8acbf99fef010c23eac7d252',
 repo:'SamyrFateh/komerce-backend',workflow:'.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml',
 report:'test-results/g6-p2-buyer-order/report.json'
});
const check=(condition,code)=>{if(!condition)throw Error('V44_FRESH_RESUME_'+code)};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function verifySource(run,list,owner){
 check(owner==='SamyrFateh'&&String(run?.id)===SOURCE.run&&run.path===SOURCE.workflow&&run.head_sha===SOURCE.sha&&run.event==='issues'&&run.status==='completed'&&run.conclusion==='failure'&&run.run_attempt===1&&run.actor?.login===owner&&run.repository?.full_name===SOURCE.repo,'RUN_DRIFT');
 const matches=(list?.artifacts||[]).filter(a=>a.name==='g6-dynamic-fresh-buyer-cash-'+SOURCE.run);
 const a=matches[0];
 check(matches.length===1&&a.id===SOURCE.artifact&&!a.expired&&String(a.workflow_run?.id)===SOURCE.run&&a.workflow_run.head_sha===SOURCE.sha&&a.digest===SOURCE.archive,'ARTIFACT_DRIFT');
}
function bind(original,bytes,runtime){
 check(original?.stage_id==='BUYER'&&original.verdict==='PASS'&&original.source_run_id===SOURCE.run&&original.staging_sha===SOURCE.sha&&original.db_fingerprint===SOURCE.db&&original.order_id===SOURCE.order&&original.order_reference===SOURCE.reference&&original.market==='KM'&&original.scenario_id==='M01'&&original.production_permitted===false&&original.attestation_origin==='INDEPENDENT_CHROMIUM_POSTGRESQL'&&original.evidence_path===SOURCE.report&&original.evidence_sha256===SOURCE.evidence&&hash(bytes)===SOURCE.evidence,'CHECKPOINT_DRIFT');
 const buyer=JSON.parse(bytes.toString('utf8'));
 check(String(buyer.run_id)===SOURCE.run&&buyer.runtime_sha===SOURCE.sha&&buyer.db_fingerprint===SOURCE.db&&buyer.market==='KM'&&buyer.ui_generation==='boutique'&&buyer.verdict==='G6_P2_REAL_OTP_CHROMIUM_ORDER_CREATED_NO_EXTERNAL_EFFECTS'&&buyer.order?.id===SOURCE.order&&buyer.order.reference===SOURCE.reference&&buyer.order.market==='KM'&&buyer.order.scope==='G6-BUYER'&&buyer.order.status==='pending'&&buyer.order.payment_status==='pending'&&buyer.order.payment_mode==='cash_relais'&&buyer.payment_real===false&&buyer.supplier_order_real===false&&Array.isArray(buyer.blocked_requests)&&buyer.blocked_requests.length===0,'BUYER_DRIFT');
 check(runtime?.environment==='staging'&&runtime.scenario_id==='M01'&&runtime.market==='KM'&&runtime.db_fingerprint===SOURCE.db&&runtime.production_permitted===false&&runtime.attestation_origin==='INDEPENDENT_CHROMIUM_POSTGRESQL'&&/^[a-f0-9]{40}$/.test(runtime.staging_sha||'')&&runtime.staging_sha!==SOURCE.sha,'RUNTIME_DRIFT');
 const context=Object.freeze({scenario_id:'M01',market:'KM',order_id:SOURCE.order,order_reference:SOURCE.reference,db_fingerprint:SOURCE.db,staging_sha:runtime.staging_sha,production_permitted:false});
 // The imported JSON and buyer report remain byte-identical. This distinct checkpoint
 // records the current runtime binding without claiming BUYER was executed again.
 const checkpoint=Object.freeze({...original,...context,source_staging_sha:SOURCE.sha,source_artifact_id:SOURCE.artifact,source_archive_sha256:SOURCE.archive,resumed_without_buyer_replay:true});
 return {context,checkpoint};
}
function assertPending(pg,snapshot){
 const c=snapshot?.counts;
 check(pg?.id===SOURCE.order&&pg.reference===SOURCE.reference&&pg.market==='KM'&&pg.simulation_scope==='G6-BUYER'&&pg.payment_mode==='cash_relais'&&pg.status==='pending'&&pg.payment_status==='pending'&&pg.cash_count===0&&pg.control_count===0&&snapshot?.order?.id===SOURCE.order&&snapshot.order.status==='pending'&&snapshot.order.payment_status==='pending'&&!snapshot.order.cash_paid_at&&!snapshot.order.stripe_payment_id&&Array.isArray(snapshot.parcels)&&snapshot.parcels.length===0&&c&&['purchase_lines','purchase_orders','hub_allocations','hub_units','shipment_receipts','relay_receipts','shipped_scans','shipped_scan_events','shipping_history','available_history','collected_history','consumed_allocations','cash_collections'].every(k=>c[k]===0),'ORDER_NOT_PRISTINE_PENDING');
}
function load({root,runtime,env}){
 check(env.GITHUB_REPOSITORY===SOURCE.repo&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.GITHUB_RUN_ATTEMPT==='1'&&env.G6_V44_RESUME_SOURCE_RUN===SOURCE.run&&env.G6_V44_M01_NATIVE==='1','OWNER_GUARD');
 const dir=path.join(root,'test-results/v44-fresh-buyer-import');
 const json=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
 verifySource(json('source-run.json'),json('source-artifacts.json'),env.GITHUB_REPOSITORY_OWNER);
 return bind(json('original-checkpoint.json'),fs.readFileSync(path.join(root,SOURCE.report)),runtime);
}
module.exports={SOURCE,verifySource,bind,assertPending,load};
