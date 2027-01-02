/** @komerce-arch-lite
 * @role purchasing-qualified-manual-preflight
 * @domain purchasing
 * @layer service
 * @owner backend-core
 * @purpose Contrôle de la préparation des groupes manuels contre leur identité et prix.
 * @db-read none
 * @db-write none
 * @impact-areas purchasing
 */
'use strict';
const {normalizeIdentity,identitiesMatch}=require('./suppliers/supplier-order-identity');
const isHumanProvider=provider=>['local','whatsapp'].includes(provider);
const fail=reason=>({ready:false,status:'MANUAL_QUALIFIED_PRECHECK_REFUSED',reason});
async function checkQualifiedManualGroups({groups,supplierId,evaluate}) {
  const results=[];
  for(const g of groups){
    const verdict=r=>({...r,supplier_unit_ref:g.supplier_unit_ref,provider:g.identity?.provider,quantity:g.quantity});
    if(g.snapshot_conflict){results.push(verdict(fail('MANUAL_PO_SNAPSHOT_CONFLICT')));continue;}
    if(!isHumanProvider(g.identity?.provider)) continue;
    if(!g.product_sku_id||!g.supplier_unit_ref||!g.supplier_sku||g.identity?.payload?.supplier_id!==supplierId){results.push(verdict(fail('MANUAL_SUPPLIER_IDENTITY_MISMATCH')));continue;}
    const price=Number(g.supplier_unit_price),currency=g.supplier_currency;
    if(!Number.isFinite(price)||price<=0||typeof currency!=='string'||!['AED','EUR','USD','KMF','PLN','XAF'].includes(currency)){results.push(verdict(fail('MANUAL_PO_PRICE_UNKNOWN')));continue;}
    let r;
    try{r=await evaluate(g);}catch{results.push(verdict(fail('MANUAL_READINESS_UNAVAILABLE')));continue;}
    if(!r?.ready){results.push(verdict(fail(r?.reason||r?.status||'MANUAL_READINESS_UNAVAILABLE')));continue;}
    try{if(r.supplier_unit_ref!==g.supplier_unit_ref||!identitiesMatch(normalizeIdentity(r.identity,r.supplier_unit_ref),normalizeIdentity(g.identity,g.supplier_unit_ref))){results.push(verdict(fail('MANUAL_UNIT_IDENTITY_CHANGED')));continue;}}catch{results.push(verdict(fail('MANUAL_UNIT_IDENTITY_CHANGED')));continue;}
    if(Number(r.money?.unit_price)!==price||r.money?.currency!==currency){results.push(verdict(fail('MANUAL_PRICE_REVIEW_REQUIRED')));continue;}
    results.push(verdict({ready:true,status:'MANUAL_QUALIFIED_PRECHECK_READY',reason:null}));
  }
  return results;
}
function snapshotConflicts(group,line){
  if(!isHumanProvider(group.identity?.provider)&&!isHumanProvider(line.supplier_order_identity?.provider))return false;
  return group.product_sku_id!==line.product_sku_id||group.supplier_sku!==line.supplier_sku||group.supplier_unit_ref!==line.supplier_unit_ref||Number(group.supplier_unit_price)!==Number(line.supplier_unit_price)||group.supplier_currency!==line.supplier_currency||!identitiesMatch(group.identity,line.supplier_order_identity);
}
module.exports={checkQualifiedManualGroups,snapshotConflicts};
