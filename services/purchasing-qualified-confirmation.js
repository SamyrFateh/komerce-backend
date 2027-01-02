/** @komerce-arch-lite
 * @role purchasing-qualified-confirmation
 * @domain purchasing
 * @layer service
 * @owner backend-core
 * @purpose Contrôle des confirmations manuelles contre les conditions de la PO.
 * @db-read none
 * @db-write none
 * @impact-areas purchasing
 */
'use strict';
const human = p => ['local','whatsapp'].includes(p);
const channels = new Set(['in_person','phone','whatsapp','email','other']);
const money4 = n => Math.round(Number(n)*10000)/10000;
const refusal = reason => ({ok:false,reason});
function validateQualifiedConfirmation({po,supplier,lines,byId,body,manualExecutions}) {
  if(po.trigger_mode==='auto') return {ok:true,scoped:false};
  if(!supplier) return refusal('MANUAL_CONFIRM_SUPPLIER_MISSING');
  if(supplier.system_key==='central_hub') return refusal('MANUAL_CONFIRM_CENTRAL_HUB_FORBIDDEN');
  const active=lines.filter(l=>byId.get(l.id)?.confirmedQuantity>0);
  if(!human(supplier.platform)&&!active.some(l=>human(l.supplier_order_identity?.provider))) return {ok:true,scoped:false};
  if(!active.length) return {ok:true,scoped:true};
  if(!human(supplier.platform)||supplier.id!==po.supplier_id) return refusal('MANUAL_CONFIRM_SUPPLIER_MISMATCH');
  const expected=new Map();
  for(const l of active){
    const c=byId.get(l.id),price=Number(l.supplier_unit_price),currency=l.supplier_currency;
    if(l.supplier_id!==po.supplier_id||l.supplier_order_identity?.provider!==supplier.platform||l.supplier_order_identity?.payload?.supplier_id!==po.supplier_id||!l.supplier_unit_ref||!l.supplier_sku||!l.product_sku_id) return refusal('MANUAL_CONFIRM_IDENTITY_MISMATCH');
    if(!Number.isFinite(price)||price<=0||!['AED','EUR','USD','KMF','PLN','XAF'].includes(currency)) return refusal('MANUAL_CONFIRM_PRICE_UNKNOWN');
    if((c.price!=null&&Number(c.price)!==price)||(c.currency!=null&&c.currency!==currency)) return refusal('MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED');
    expected.set(l.id,{price,currency,quantity:c.confirmedQuantity});
  }
  const declared=body.executions;
  if(declared==null){if(!channels.has(body.channel)) return refusal('MANUAL_CONFIRM_CHANNEL_REQUIRED');}
  else if(!Array.isArray(declared)||declared.some(e=>!channels.has(e?.channel))) return refusal('MANUAL_CONFIRM_CHANNEL_REQUIRED');
  const totals=new Map();
  if(!Array.isArray(manualExecutions?.execs)||!manualExecutions.execs.length) return refusal('MANUAL_CONFIRM_PROOF_REQUIRED');
  for(const e of manualExecutions.execs){
    const want=expected.get(e.lineId);
    if(!want||e.sid!==po.supplier_id) return refusal('MANUAL_CONFIRM_SELLER_MISMATCH');
    if(!channels.has(e.channel)||typeof e.proof!=='string'||e.proof.trim().length<4) return refusal('MANUAL_CONFIRM_PROOF_REQUIRED');
    if(e.currency!==want.currency||!Number.isSafeInteger(e.quantity)||e.quantity<1||!Number.isFinite(e.amount)||money4(e.amount)!==money4(e.quantity*want.price)) return refusal('MANUAL_CONFIRM_AMOUNT_REVIEW_REQUIRED');
    totals.set(e.lineId,(totals.get(e.lineId)||0)+e.quantity);
  }
  for(const [id,want] of expected) if(totals.get(id)!==want.quantity) return refusal('MANUAL_CONFIRM_QUANTITY_MISMATCH');
  if(manualExecutions.varianceReason) return refusal('MANUAL_CONFIRM_AMOUNT_REVIEW_REQUIRED');
  return {ok:true,scoped:true};
}
module.exports={validateQualifiedConfirmation};
