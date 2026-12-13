/** @komerce-arch-lite
 * @role g6-local-retained-n16-packing
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Resume the exact acknowledged eight-stage N16 prefix before any box write.
 * @impact-areas recette, hub, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const PIN={run:'f68d7a4f-27d5-461f-9b4c-7ad34f2f1948',po:'7ba4379f-3cbb-4a61-8b11-2a1c498b718e',sha:'92517d7e43ada372e2467b28a72750caab55974d',fp:'fe7f91d374d2cd65f0834159'};
const STAGES=require('../canonical/stage-registry').N16_STAGE_IDS;
const SHOTS=['01-buyer.png','02-cash.png','03-po.png','04-commitment.png','05-local-readiness.png','06-local-vendor.png','07-receipts.png'];
function verify({report:r,marker,context,journal,dir,identity}){
 check(identity.sha===PIN.sha&&identity.db_fingerprint===PIN.fp&&r.run_id===PIN.run&&marker.run_id===PIN.run&&r.sha===PIN.sha&&r.db_fingerprint===PIN.fp&&r.schema==='G6_LOCAL_STOCK_V1'&&r.scenario_id==='N16'&&r.market==='KM'&&r.certified===false&&r.external_effects===false&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.verdict==='BLOCKED'&&r.failure?.stage==='HUB_KOMBOX_DIRECT'&&r.failure.reason==='LOCAL_STOCK_UI_TIMEOUT'&&r.failure.ui?.operation?.includes('[data-do="new-box"]'),'LOCAL_N16_RESUME_SCOPE');
 const state=journal.inspect(path.join(dir,'journal'),context);
 check(state.pending?.stage_id==='HUB_KOMBOX_DIRECT'&&state.completed.length===8&&r.steps?.length===8&&equal(state.order,{order_id:r.order.id,order_reference:r.order.reference}),'LOCAL_N16_RESUME_JOURNAL');
 for(let i=0;i<8;i++){
  const s=r.steps[i],j=state.completed[i],b=fs.readFileSync(path.join(dir,'evidence',STAGES[i]+'.json')),e=JSON.parse(b);
  check(s.id===STAGES[i]&&j.stage_id===s.id&&s.state==='PASS'&&s.evidence_sha256===j.evidence_sha256&&hash(b)===s.evidence_sha256&&equal(e.context,context)&&equal(e.order,r.order)&&equal(e.proof,s.proof)&&e.external_effects===false&&e.full_chain_certified===false&&(!SHOTS[i]||hash(fs.readFileSync(path.join(dir,SHOTS[i])))===s.proof.screenshot),'LOCAL_N16_RESUME_EVIDENCE');
 }
 const p=r.steps[2].proof.pos;
 check(p?.length===1&&p[0].id===PIN.po&&p[0].lines?.length===1&&p[0].trigger_mode==='manual'&&r.steps[0].proof.oracle?.basket_exact===true&&equal(r.steps[1].proof.oracle,{paid:true,cash_count:1,control_count:1}),'LOCAL_N16_RESUME_PO');
 const vendor=r.steps[5].proof.pos;
 check(equal(vendor,r.vendor)&&vendor.length===1&&vendor[0].po_id===PIN.po&&vendor[0].simulated===true&&vendor[0].external_orders===0&&vendor[0].external_payments===0,'LOCAL_N16_RESUME_VENDOR');
 const receipt=r.steps[6].proof,rb=r.steps[7].proof;
 check(receipt.physical_event_simulated===true&&receipt.allocations?.length===1&&receipt.allocations[0].po_id===PIN.po&&receipt.allocations[0].receipt_contract==='LEGACY'&&rb.units===p[0].lines[0].quantity&&rb.units===receipt.allocations[0].quantity&&equal(rb.allocation_ids,receipt.allocations.map(a=>a.allocation_id))&&rb.workshops?.length===1&&rb.workshops[0].key==='KM|IT01|SEA'&&equal(rb.workshops[0].allocation_ids,rb.allocation_ids),'LOCAL_N16_RESUME_RECEIPT');
 const api='/api/purchasing/po/'+PIN.po;
 const expected=[['checkout','/api/orders',201],['cash','/api/admin/workspaces/operations/market/KM/orders/'+r.order.reference+'/confirm-cash',200],['prepare-po','/api/purchasing/po/prepare',201],['commitment',api+'/authorize-commitment',201],['internal-submit',api+'/submit',200],['sim-local-sent',api+'/sent',200],['sim-local-confirm',api+'/confirm',200],['internal-payment-auth',api+'/authorize-payment',201],['receive-'+PIN.po,'/api/scans/hub/receive',201]];
 const log=fs.readFileSync(path.join(dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 check(r.writes?.length===expected.length&&log.length===expected.length&&expected.every(([key,endpoint,http],i)=>r.writes[i].key===key&&r.writes[i].endpoint===endpoint&&r.writes[i].http===http&&r.writes[i].state==='HTTP_ACK'&&log[i].key===key&&log[i].endpoint===endpoint&&Number.isFinite(Date.parse(log[i].time))),'LOCAL_N16_RESUME_WRITE_PREFIX');
 return {pending:state.pending,stage:'HUB_KOMBOX_DIRECT',prepareCount:1,receipt:{...receipt,...rb},pos:p,vendor};
}
async function verifyPg(q,pos,r,actorId){
 const po=pos[0],quote=require('./campaign-import-vendor').quoteFor(po);
 check(pos.length===1&&po.id===PIN.po&&equal(pos,r.steps[2].proof.pos),'LOCAL_N16_RESUME_PO_DRIFT');
 const [p]=await q('SELECT status::text,supplier_id,trigger_mode,sent_at,sent_channel,sent_note,supplier_order_id FROM purchase_orders WHERE id=$1',[po.id]);
 check(p?.status==='hub_received'&&p.supplier_id===po.supplier_id&&p.trigger_mode==='manual'&&p.sent_at&&p.sent_channel==='other'&&p.sent_note?.startsWith('[SIMULATED / LOCAL ONLY]')&&p.supplier_order_id==='SIM-LOCAL-'+po.id,'LOCAL_N16_RESUME_PO_STATUS');
 const auth=await q('SELECT authorization_type,amount,currency,proof_ref,decided_by FROM purchase_order_authorizations WHERE purchase_order_id=$1',[po.id]);
 check(auth.length===2&&[['purchase_commitment','SIM-LOCAL-COMMIT-'],['supplier_payment','SIM-LOCAL-PAY-AUTH-']].every(([type,prefix])=>auth.filter(a=>a.authorization_type===type&&Number(a.amount)===quote.amount&&a.currency===quote.currency&&a.proof_ref===prefix+po.id&&a.decided_by===actorId).length===1),'LOCAL_N16_RESUME_AUTH');
 const ex=await q('SELECT purchase_line_id,quantity,amount,currency,proof_ref,recorded_by FROM manual_purchase_executions WHERE purchase_order_id=$1',[po.id]);
 check(ex.length===po.lines.length&&po.lines.every(l=>ex.some(x=>x.purchase_line_id===l.id&&Number(x.quantity)===l.quantity&&Number(x.amount)===l.unit_price*l.quantity&&x.currency===l.currency&&x.proof_ref==='SIM-LOCAL-ACHAT-'+po.id&&x.recorded_by===actorId)),'LOCAL_N16_RESUME_EXECUTION');
 const [z]=await q("SELECT (SELECT count(*)::int FROM refunds WHERE order_id=$1) refunds,(SELECT count(*)::int FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id WHERE a.order_id=$1) labels,(SELECT count(*)::int FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE a.order_id=$1 AND p.operation_type<>'RECEIVE') placements,(SELECT count(*)::int FROM supplier_execution_orders WHERE purchase_order_id=$2) external_orders,(SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$2) external_payments,(SELECT count(*)::int FROM scans WHERE order_id=$1 AND step='collected') collected",[r.order.id,po.id]);
 check(z&&Object.values(z).every(n=>n===0),'LOCAL_N16_RESUME_DOWNSTREAM');
 return r.vendor;
}
module.exports={PIN,verify,verifyPg};
