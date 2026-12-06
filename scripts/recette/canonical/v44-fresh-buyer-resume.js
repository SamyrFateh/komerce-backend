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
// The previously interrupted journey persisted CASH before opening the Hub.
// Archives are downloaded by the owner-only workflow and verified byte-for-byte.
const CASH=Object.freeze({
 run:'47642962389',artifact:15985365333,sha:'3e19417907d84025cc32c69b96b569347eb0db78',
 archive:'sha256:14b8f7b39058c53a7e741739b1200cc27768a3febad25ec5b10a7a681759fc3c',
 name:'g6-dynamic-fresh-buyer-cash-47642962389',workflow:SOURCE.workflow,
 conclusion:'failure',report:'test-results/g6-a-relay-cash/report.json'
});
const REPAIR=Object.freeze({
 run:'47655038307',artifact:15990072500,sha:'772e3ca70eda3d64d58214179fcb9d23904d55e6',
 archive:'sha256:e7abc31d51045dd8334b0a85bd28dfe1d29e5c2bfc8c00929ccccd3ebba5543c',
 name:'g6-kyjgm48-repair-47655038307',workflow:'.github/workflows/staging-g6-kyjgm48-repair-purchasing.yml',
 conclusion:'success',line:'b6c73445-04ba-4091-b38e-0d5e0d0eb25c',
 sku:'58fad274-8c09-4055-8a04-1e4eebd389ec',supplier:'542b8514-95a9-426c-a200-e0f63faf0d0a',
 vid:'0C97BC56-1C97-46F8-99DD-CD1B437187BA',supplierSku:'CJNSSYLY03870-Green-XL'
});
function verifyPaidSource(source,run,list,owner){
 check(owner==='SamyrFateh'&&String(run?.id)===source.run&&run.path===source.workflow&&run.head_sha===source.sha&&run.event==='issues'&&run.status==='completed'&&run.conclusion===source.conclusion&&run.run_attempt===1&&run.actor?.login===owner&&run.repository?.full_name===SOURCE.repo,'PAID_RUN_DRIFT');
 const matches=(list?.artifacts||[]).filter(a=>a.name===source.name);
 const a=matches[0];
 check(matches.length===1&&a.id===source.artifact&&!a.expired&&String(a.workflow_run?.id)===source.run&&a.workflow_run.head_sha===source.sha&&a.digest===source.archive,'PAID_ARTIFACT_DRIFT');
}
function bindCash(original,bytes,context){
 check(original?.stage_id==='RELAY_CASH'&&original.verdict==='PASS'&&original.source_run_id===CASH.run&&original.staging_sha===CASH.sha&&original.db_fingerprint===SOURCE.db&&original.order_id===SOURCE.order&&original.order_reference===SOURCE.reference&&original.market==='KM'&&original.scenario_id==='M01'&&original.production_permitted===false&&original.attestation_origin==='INDEPENDENT_CHROMIUM_POSTGRESQL'&&original.evidence_path===CASH.report&&original.evidence_sha256===hash(bytes),'CASH_CHECKPOINT_DRIFT');
 const data=JSON.parse(bytes.toString('utf8'));
 const paid=(data.steps||[]).filter(s=>s.name==='CASH_UI_PAID'&&s.market==='KM');
 const pre=(data.steps||[]).find(s=>s.name==='PRECHECK_TARGET_CASH_ORDERS');
 check(String(data.run_id)===CASH.run&&data.verdict==='G6_A_RELAY_UI_ASSIGNMENT_AND_CASH_CHROMIUM_PG_PASS_NOT_PICKUP_GO'&&data.ui_generation==='v44-r0'&&data.sha===CASH.sha&&data.db_fingerprint===SOURCE.db&&data.real_external_payment===false&&data.api_readback?.order_id===SOURCE.order&&data.api_readback.reference===SOURCE.reference&&data.api_readback.payment_status==='paid'&&pre?.references?.KM===SOURCE.reference&&paid.length===1&&paid[0].reference===SOURCE.reference&&paid[0].http===200&&paid[0].payment_status==='paid'&&paid[0].cash_collection_count===1&&paid[0].cash_control_confirmed_count===1,'CASH_PROOF_DRIFT');
 check(context?.order_id===SOURCE.order&&context.order_reference===SOURCE.reference&&context.db_fingerprint===SOURCE.db&&context.market==='KM'&&context.scenario_id==='M01'&&context.production_permitted===false&&/^[a-f0-9]{40}$/.test(context.staging_sha||''),'PAID_RUNTIME_DRIFT');
 return Object.freeze({...original,...context,source_staging_sha:CASH.sha,source_artifact_id:CASH.artifact,source_archive_sha256:CASH.archive,resumed_without_cash_replay:true});
}
const DRAFT=Object.freeze({
 run:'47656918574',artifact:15991165767,sha:'291ad089a757cceefe00e0b86f756b4f9675e9b9',
 archive:'sha256:d3da9db0f4ed4d02459102b5b5325d6691a8f67a6b93e63b04f17b5cb18d1d74',
 name:'g6-dynamic-fresh-buyer-cash-47656918574',workflow:SOURCE.workflow,conclusion:'failure',
 po:'f6ba67e5-ada1-4152-816a-f6a615e21b32',report:'test-results/g6-p3-kuyiyuk/evidence.json'
});
function exactLine(l,po=null){
 return l?.id===REPAIR.line&&l.purchase_order_id===po&&l.product_sku_id===REPAIR.sku&&l.supplier_id===REPAIR.supplier&&l.supplier_unit_ref===REPAIR.vid&&l.supplier_sku===REPAIR.supplierSku&&Number(l.quantity)===1&&l.provider==='cj';
}
function verifyRepair(r){
 const before=r?.before,after=r?.after;
 const order=o=>o?.id===SOURCE.order&&o.reference===SOURCE.reference&&o.status==='ordered'&&o.payment_status==='paid'&&o.payment_mode==='cash_relais'&&o.simulation_scope==='G6-BUYER'&&o.market==='KM'&&o.item_count===1&&o.cash_count===1&&o.cash_control_count===1;
 const candidate=r?.dry_run?.candidates?.[0],entry=r?.repair?.entries?.[0];
 check(String(r?.run_id)===REPAIR.run&&r.verdict==='KYJGM48_EXACT_RUNTIME_PURCHASING_REPAIR_PASS_NOT_HUB_PO'&&r.reference===SOURCE.reference&&r.order_id===SOURCE.order&&r.db_fingerprint===SOURCE.db&&r.served_sha===REPAIR.sha&&r.cash_replayed===false&&r.buyer_replayed===false&&r.supplier_order_placed===false&&r.read_only_db===true&&order(before?.order)&&order(after?.order)&&before?.lines?.length===0&&after?.lines?.length===1&&exactLine(after.lines[0])&&r.dry_run.http===200&&r.dry_run.count===1&&r.dry_run.candidates.length===1&&candidate.id===SOURCE.order&&candidate.reference===SOURCE.reference&&r.repair.http===200&&r.repair.scanned===1&&r.repair.repaired_count===1&&r.repair.failed_count===0&&r.repair.entries.length===1&&entry.id===SOURCE.order&&entry.reference===SOURCE.reference&&entry.statuses?.length===1&&entry.statuses[0].status==='line_opened'&&entry.statuses[0].purchase_line_id===REPAIR.line,'REPAIR_PROOF_DRIFT');
}
function assertPaid(pg,snapshot,lines,draft=false){
 const c=snapshot?.counts;
 check(pg?.id===SOURCE.order&&pg.reference===SOURCE.reference&&pg.market==='KM'&&pg.simulation_scope==='G6-BUYER'&&pg.payment_mode==='cash_relais'&&pg.status==='ordered'&&pg.payment_status==='paid'&&pg.cash_count===1&&pg.control_count===1&&snapshot?.order?.id===SOURCE.order&&snapshot.order.status==='ordered'&&snapshot.order.payment_status==='paid'&&snapshot.order.cash_paid_at&&!snapshot.order.stripe_payment_id&&Array.isArray(snapshot.parcels)&&snapshot.parcels.length===0&&c&&c.purchase_lines===1&&c.cash_collections===1&&c.purchase_orders===(draft?1:0)&&['hub_allocations','hub_units','shipment_receipts','relay_receipts','shipped_scans','shipped_scan_events','shipping_history','available_history','collected_history','consumed_allocations'].every(k=>c[k]===0)&&Array.isArray(lines)&&lines.length===1&&exactLine(lines[0],draft?DRAFT.po:null),'ORDER_NOT_REPAIRED_PAID');
}
function loadPaid({root,context,env}){
 check(env.G6_V44_RESUME_PAID_RUN===CASH.run&&env.G6_V44_RESUME_SOURCE_RUN===SOURCE.run&&env.GITHUB_RUN_ATTEMPT==='1','PAID_OWNER_GUARD');
 const dir=path.join(root,'test-results/v44-fresh-buyer-import');
 const json=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
 verifyPaidSource(CASH,json('cash-run.json'),json('cash-artifacts.json'),env.GITHUB_REPOSITORY_OWNER);
 verifyPaidSource(REPAIR,json('repair-run.json'),json('repair-artifacts.json'),env.GITHUB_REPOSITORY_OWNER);
 verifyRepair(json('repair-report.json'));
 return bindCash(json('cash-checkpoint.json'),fs.readFileSync(path.join(root,CASH.report)),context);
}
function bindDraft(original,bytes,context,blocked){
 check(original?.stage_id==='HUB_PO'&&original.verdict==='PASS'&&original.source_run_id===DRAFT.run&&original.staging_sha===DRAFT.sha&&original.db_fingerprint===SOURCE.db&&original.order_id===SOURCE.order&&original.order_reference===SOURCE.reference&&original.market==='KM'&&original.scenario_id==='M01'&&original.production_permitted===false&&original.attestation_origin==='INDEPENDENT_CHROMIUM_POSTGRESQL'&&original.evidence_path===DRAFT.report&&original.evidence_sha256===hash(bytes),'DRAFT_CHECKPOINT_DRIFT');
 const data=JSON.parse(bytes.toString('utf8'));
 const prepared=(data.gestures||[]).filter(g=>g.key==='prepare-draft-po'&&g.verdict==='PASS');
 check(data.verdict==='G6_P3_MANUAL_LINE_AND_DRAFT_PO_CHROMIUM_PASS'&&data.ui_generation==='v44-r0'&&data.po_preparation_scope==='ORDER_ONLY'&&data.reference===SOURCE.reference&&data.db_fingerprint===SOURCE.db&&data.external_supplier_calls===0&&data.external_payment_executed===false&&data.final?.order_id===SOURCE.order&&data.final.payment_status==='paid'&&Number(data.final.line_count)===1&&Number(data.final.po_count)===1&&Number(data.final.cash_collection_count)===1&&Number(data.final.cash_control_confirmed_count)===1&&prepared.length===1&&prepared[0].http===201&&prepared[0].purchase_order_id===DRAFT.po,'DRAFT_PROOF_DRIFT');
 check(blocked?.verdict==='BLOCKED'&&blocked.stage==='PREFLIGHT'&&blocked.po_id===DRAFT.po&&blocked.reference===SOURCE.reference&&blocked.sha===DRAFT.sha&&blocked.db_fingerprint===SOURCE.db&&blocked.external_supplier_calls===0&&blocked.external_payment_executed===false&&blocked.events?.length===0&&blocked.before?.po_status==='draft'&&blocked.before.payment_status==='paid'&&blocked.before.scope==='G6-BUYER'&&blocked.before.purchase_lines===1&&blocked.before.authorization_types?.length===0&&blocked.peer_lines?.other_lines===0&&blocked.peer_lines?.non_test_lines===0&&String(blocked.error).startsWith('Error: G6_V44_COMMITMENT_PO_SCOPE'),'DRAFT_STOP_DRIFT');
 check(context?.order_id===SOURCE.order&&context.order_reference===SOURCE.reference&&context.db_fingerprint===SOURCE.db&&context.market==='KM'&&context.scenario_id==='M01'&&context.production_permitted===false&&/^[a-f0-9]{40}$/.test(context.staging_sha||'')&&context.staging_sha!==DRAFT.sha,'DRAFT_RUNTIME_DRIFT');
 return Object.freeze({...original,...context,source_staging_sha:DRAFT.sha,source_artifact_id:DRAFT.artifact,source_archive_sha256:DRAFT.archive,resumed_without_po_replay:true});
}
function assertDraftState(state){
 check(state?.id===DRAFT.po&&state.status==='draft'&&state.trigger_mode!=='auto'&&state.commitments===0&&state.payments===0&&state.executions===0&&state.all_authorizations===0&&state.peer_lines===0,'DRAFT_LIVE_STATE_DRIFT');
}
function loadDraft({root,context,env}){
 check(env.G6_V44_RESUME_DRAFT_RUN===DRAFT.run&&env.G6_V44_RESUME_PAID_RUN===CASH.run&&env.GITHUB_RUN_ATTEMPT==='1','DRAFT_OWNER_GUARD');
 const dir=path.join(root,'test-results/v44-fresh-buyer-import');
 const json=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
 verifyPaidSource(DRAFT,json('draft-run.json'),json('draft-artifacts.json'),env.GITHUB_REPOSITORY_OWNER);
 return bindDraft(json('draft-checkpoint.json'),fs.readFileSync(path.join(root,DRAFT.report)),context,json('draft-blocked.json'));
}
const SENT=Object.freeze({
 run:'47662943899',sha:'c36ea39146b5b45b8d025f2558c25d0f569c46d2',artifact:15993208714,archive:'sha256:416b66a3cb1604834755bd05b80e9ef5d47b4aae82368d73c35f24beeaf15ef6',
 name:'g6-dynamic-fresh-buyer-cash-47662943899',workflow:SOURCE.workflow,conclusion:'failure'
});
const CONFIRMED=Object.freeze({
 run:'47663994845',sha:'f4393fefa8824a6473b73142d6f492168725b869',artifact:15993896978,archive:'sha256:041633674066dd5291402cca9262eb2e6762de59aa614d93e2848833553c0152',
 name:'g6-dynamic-fresh-buyer-cash-47663994845',workflow:SOURCE.workflow,conclusion:'failure'
});
function loadConfirmed({root,env}){
 check(env.G6_V44_RESUME_CONFIRMED_RUN===CONFIRMED.run&&env.G6_V44_RESUME_SENT_RUN===SENT.run&&
  env.GITHUB_RUN_ATTEMPT==='1','CONFIRMED_OWNER_GUARD');
 const dir=path.join(root,'test-results/v44-fresh-buyer-import');
 const json=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
 verifyPaidSource(CONFIRMED,json('confirmed-run.json'),json('confirmed-artifacts.json'),env.GITHUB_REPOSITORY_OWNER);
 const r=json('confirmed-blocked.json');
 check(r.verdict==='BLOCKED'&&r.sha===CONFIRMED.sha&&r.db_fingerprint===SOURCE.db&&r.ui_generation==='v44-r0'&&
  r.reference===SOURCE.reference&&r.order_id===SOURCE.order&&r.po_id===DRAFT.po&&r.market==='KM'&&r.scenario_id==='M01'&&
  r.simulation_reference_po===DRAFT.po&&r.po_foreign_lines===0&&r.provenance==='SIMULATED / STAGING ONLY'&&
  r.external_supplier_calls===0&&r.external_payment_executed===false&&r.send?.source_run_id===SENT.run&&
  r.send.http===200&&r.send.reference==='SIM-STAGING-'+DRAFT.po&&r.before?.po_status==='notified'&&r.before.sent_at&&
  r.confirm_http?.http===200&&r.confirmation?.http===200&&r.confirmation.proof==='SIM-STAGING-ACHAT-'+DRAFT.po&&
  r.confirmation.seller==='SIMULATED-STAGING-FOURNISSEUR-'+DRAFT.po&&!r.payment&&
  String(r.error).startsWith('Error: G6_V44_VENDOR_PAYMENT_TOTAL'),'CONFIRMED_PROOF_DRIFT');
 return r;
}
const sentStages=Object.freeze({
 HUB_COMMITMENT:'test-results/g6-hub-commitment/report.json',
 HUB_VENDOR_READINESS:'test-results/g6-hub-vendor-readiness/report.json'
});
function loadSent({root,context,env}){
 check(env.G6_V44_RESUME_SENT_RUN===SENT.run&&env.G6_V44_RESUME_DRAFT_RUN===DRAFT.run&&
  env.GITHUB_RUN_ATTEMPT==='1','SENT_OWNER_GUARD');
 const dir=path.join(root,'test-results/v44-fresh-buyer-import');
 const json=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
 const run=json('sent-run.json');
 verifyPaidSource(SENT,run,json('sent-artifacts.json'),env.GITHUB_REPOSITORY_OWNER);
 const sent=json('sent-blocked.json');
 check(sent.verdict==='BLOCKED'&&sent.reference===SOURCE.reference&&sent.order_id===SOURCE.order&&
  sent.po_id===DRAFT.po&&sent.simulation_reference_po===DRAFT.po&&sent.sha===SENT.sha&&
  sent.db_fingerprint===SOURCE.db&&sent.market==='KM'&&sent.scenario_id==='M01'&&sent.ui_generation==='v44-r0'&&
  sent.external_supplier_calls===0&&sent.external_payment_executed===false&&
  sent.before?.po_status==='notified'&&sent.before.sent_at===null&&sent.send?.http===200&&
  sent.send.channel==='other'&&sent.send.reference==='SIM-STAGING-'+DRAFT.po&&!sent.confirm_http&&!sent.confirmation,
  'SENT_PROOF_DRIFT');
 return Object.entries(sentStages).map(([stage,report])=>{
  const cp=json(stage+'.json');
  check(cp.stage_id===stage&&cp.source_run_id===SENT.run&&cp.staging_sha===SENT.sha&&cp.evidence_path===report&&
   cp.verdict==='PASS'&&cp.attestation_origin==='INDEPENDENT_CHROMIUM_POSTGRESQL'&&cp.production_permitted===false&&
   cp.order_id===context.order_id&&cp.order_reference===context.order_reference&&cp.market===context.market&&
   cp.scenario_id===context.scenario_id&&cp.db_fingerprint===context.db_fingerprint&&
   cp.evidence_sha256===hash(fs.readFileSync(path.join(root,report))),'SENT_PREDECESSOR_DRIFT_'+stage);
  return Object.freeze({...cp,...context,source_staging_sha:SENT.sha,source_artifact_id:SENT.artifact});
 });
}
module.exports={SENT,loadSent,loadConfirmed,SOURCE,CASH,REPAIR,DRAFT,bindDraft,assertDraftState,loadDraft,verifySource,bind,assertPending,load,verifyPaidSource,bindCash,verifyRepair,assertPaid,loadPaid};
