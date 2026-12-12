/** @komerce-arch-lite
 * @role g6-local-c04-resume
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Reconcile only the C04 HUB_PO intent after acknowledged writes, retaining the original journal.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
function verify({report:r,marker,context,journal,dir,identity}){
 check(r.schema==='G6_LOCAL_STOCK_V1'&&r.scenario_id==='M06'&&r.market==='KM'&&r.configuration==='C04'&&r.run_id===marker.run_id&&r.sha===identity.sha&&r.db_fingerprint===identity.db_fingerprint&&r.verdict==='BLOCKED'&&['HUB_PO','HUB_COMMITMENT'].includes(r.failure?.stage)&&r.certified===false&&r.external_effects===false&&r.environment==='LOCAL_TECHNICAL_ONLY','LOCAL_C04_RESUME_REPORT');
 const state=journal.inspect(path.join(dir,'journal'),context);
 const stage=r.failure.stage,completed=stage==='HUB_PO'?['BUYER','RELAY_CASH']:['BUYER','RELAY_CASH','HUB_PO'];
 check(state.pending?.stage_id===stage&&equal(state.completed.map(x=>x.stage_id),completed)&&equal(state.order,{order_id:r.order.id,order_reference:r.order.reference})&&r.steps?.length===completed.length,'LOCAL_C04_RESUME_JOURNAL');
 for(let i=0;i<completed.length;i++){const s=r.steps[i],c=state.completed[i],bytes=fs.readFileSync(path.join(dir,'evidence',c.stage_id+'.json')),e=JSON.parse(bytes);check(s.id===c.stage_id&&s.state==='PASS'&&s.evidence_sha256===c.evidence_sha256&&hash(bytes)===c.evidence_sha256&&equal(e.context,context)&&equal(e.order,r.order)&&equal(e.proof,s.proof)&&hash(fs.readFileSync(path.join(dir,['01-buyer.png','02-cash.png','03-po.png'][i])))===s.proof.screenshot,'LOCAL_C04_RESUME_EVIDENCE');}
 check(r.steps[0].proof.oracle?.basket_exact===true&&equal(r.steps[1].proof.oracle,{paid:true,cash_count:1,control_count:1}),'LOCAL_C04_RESUME_PREFIX');
 const w=r.writes,log=fs.readFileSync(path.join(dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 check(Array.isArray(w)&&w.length>=2&&w.length<=5&&log.length===w.length&&w.every((x,i)=>x.state==='HTTP_ACK'&&x.key===(i===0?'checkout':i===1?'cash':'prepare-po')&&x.endpoint===(i===0?'/api/orders':i===1?'/api/admin/workspaces/operations/market/KM/orders/'+r.order.reference+'/confirm-cash':'/api/purchasing/po/prepare')&&(i===1?[200,201].includes(x.http):x.http===201)&&log[i].key===x.key&&log[i].endpoint===x.endpoint&&Number.isFinite(Date.parse(log[i].time))),'LOCAL_C04_RESUME_UNCERTAIN_WRITE');
 if(stage==='HUB_COMMITMENT')check(w.length===5&&r.steps[2].proof?.pos?.length===3&&new Set(r.steps[2].proof.pos.map(p=>p.id)).size===3,'LOCAL_C04_RESUME_COMMITMENT_PREFIX');
 return {pending:state.pending,prepareCount:w.length-2,stage};
}
async function assertNoDownstream(q,id){
 const [z]=await q(`SELECT
 (SELECT count(*)::int FROM refunds WHERE order_id=$1) refunds,
 (SELECT count(*)::int FROM hub_purchase_allocations WHERE order_id=$1) allocations,
 (SELECT count(*)::int FROM order_reference_unit_receipts WHERE order_id=$1) receipts,
 (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) authorizations,
 (SELECT count(*)::int FROM manual_purchase_executions WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) executions,
 (SELECT count(*)::int FROM supplier_execution_orders WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) external_orders,
 (SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) external_payments`,[id]);
 check(z&&Object.values(z).every(n=>n===0),'LOCAL_C04_RESUME_DOWNSTREAM_EFFECT');
}
module.exports={verify,assertNoDownstream};
