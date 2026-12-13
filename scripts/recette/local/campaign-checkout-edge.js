/** @komerce-arch-lite
 * @role g6-local-checkout-edge-contracts
 * @domain checkout
 * @layer script
 * @owner backend-core
 * @purpose Shared local checkout negative probes and exact buyer effect deltas; no staging impersonation.
 * @impact-areas recette, checkout, safety
 */
'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const check=(v,c)=>{if(!v)throw Error(c)};
const KEYS=['orders','order_items','cash_collections','allocations','purchase_lines','completed_keys'];
function checkEffects(before,after,lines){
 check([1,2].includes(lines)&&KEYS.every(k=>Number.isSafeInteger(before[k])&&before[k]>=0&&Number.isSafeInteger(after[k])&&after[k]>=before[k]),'LOCAL_CHECKOUT_EFFECT_SNAPSHOT_INVALID');
 const delta=Object.fromEntries(KEYS.map(k=>[k,after[k]-before[k]]));
 check(delta.orders===1&&delta.order_items===lines&&delta.cash_collections===0&&delta.purchase_lines===0&&delta.allocations<=lines&&delta.completed_keys===1,'LOCAL_CHECKOUT_DUPLICATE_OR_PREMATURE_EFFECT');
 return delta;
}
function replayPlan(cap,parallel=5){
 check(parallel===5&&typeof cap?.key==='string'&&cap.key.length>0&&typeof cap.body==='string','LOCAL_N08_CAPTURE_REQUIRED');
 const b=JSON.parse(cap.body);
 check(Array.isArray(b.items)&&b.items.length===1&&Number(b.items[0].quantity)===1&&b.payment_mode==='cash_relais'&&!b.use_wallet&&Number.isSafeInteger(Number(b.expected_total_kmf))&&Number(b.expected_total_kmf)>0,'LOCAL_N08_CAPTURE_SCOPE');
 const {expected_total_kmf:_,...noTotal}=b;
 const alternate='g6-n08-nt-'+cap.key.slice(-12);check(alternate!==cap.key,'LOCAL_N08_ALTERNATE_KEY_COLLISION');
 return {parallel:Array.from({length:parallel},(_,i)=>({name:'same-key-'+(i+1),key:cap.key,body:cap.body})),
  different:{name:'different-content',key:cap.key,body:JSON.stringify({...b,items:b.items.map(it=>({...it,quantity:2}))})},
  noKey:{name:'no-key',key:null,body:cap.body},
  noTotal:{name:'no-accepted-total',key:alternate,body:JSON.stringify(noTotal)}};
}
function twoLocalVariants(rows,units,signature){
 const ready=rows.filter(r=>Number(r.available)>=2&&Object.keys(r.variant_combo||{}).length>0&&units.filter(u=>u.sku_id===r.sku_id&&u.stock_status==='AVAILABLE'&&Number(u.available_quantity)>=1&&signature(u.option_values)===signature(r.variant_combo)).length===1);
 for(const a of ready)for(const b of ready){
  if(a.product_id===b.product_id&&a.stock_id===b.stock_id&&a.sku_id!==b.sku_id&&signature(a.variant_combo)!==signature(b.variant_combo)&&ready.filter(r=>r.sku_id===a.sku_id).length===1&&ready.filter(r=>r.sku_id===b.sku_id).length===1)return [a,b].map(x=>({...x,quantity:1,fulfillment_source:'LOCAL_STOCK'}));
 }
 throw Error('LOCAL_N33_PREREQ_MISSING_TWO_VARIANTS');
}
function observeResponses(responses,orderId,ref){
 check(responses.length>=1&&responses.length<=2&&responses.some(x=>x.http===201&&x.order_id===orderId)&&responses.every(x=>([200,201].includes(x.http)&&x.order_id===orderId&&x.reference===ref)||(x.http===409&&!x.order_id&&x.code==='idempotency_in_progress')),'LOCAL_N07_DOUBLE_CLICK_RESPONSE_DRIFT');
 return true;
}
module.exports={checkEffects,replayPlan,twoLocalVariants,observeResponses};
