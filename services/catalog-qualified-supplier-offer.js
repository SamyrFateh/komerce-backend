/** @komerce-arch-lite
 * @role catalog-qualified-supplier-offer
 * @domain catalog
 * @layer service
 * @owner backend-core
 * @purpose Qualification d'une offre fournisseur avant certification catalogue.
 * @db-read none
 * @db-write none
 * @impact-areas catalog, sourcing
 */
'use strict';
const {normalizeIdentity}=require('./suppliers/supplier-order-identity');
const {isSupportedProvider}=require('./suppliers/provider-authority');
const present=v=>typeof v==='string'&&v.trim().length>0;
function evaluateQualifiedSupplierOffer(row={}) {
  const reasons=[];
  const contract=row.normalized_source_contract||{};
  // Owned stock is not a supplier procurement offer. This function is called
  // for source-linked catalogue candidates only, not stock depletion.
  if(!row.source_supplier_id || row.source_supplier_active!==true || row.source_supplier_deleted_at!=null || row.source_supplier_system_key==='central_hub') reasons.push('qualified_supplier_required');
  const platform=String(row.source_supplier_platform||'').trim().toLowerCase();
  if(!isSupportedProvider(platform)) reasons.push('qualified_supplier_platform_required');
  // Local and WhatsApp providers have no remote purchasing preflight.
  // Use the same rich unit contract as any other supplier; the ingestion
  // mechanism does not determine the commercial qualification.
  if(!['local','whatsapp'].includes(platform)) return reasons;
  if(!present(contract.supplier_product_id)) reasons.push('qualified_supplier_product_ref_required');
  const units=Array.isArray(contract.sellable_units)?contract.sellable_units.filter(u=>u&&u.is_active!==false):[];
  if(String(contract.schema_version)!=='2'||!units.length) reasons.push('qualified_supplier_units_required');
  const refs=new Set(),skus=new Set();
  for(const u of units){
    if(!present(u.supplier_sku)||!present(u.supplier_unit_ref)) reasons.push('qualified_supplier_unit_ref_required');
    else {const sku=u.supplier_sku.trim(),ref=u.supplier_unit_ref.trim();if(skus.has(sku)||refs.has(ref)) reasons.push('qualified_supplier_unit_ambiguous');skus.add(sku);refs.add(ref);}
    try {const id=normalizeIdentity(u.supplier_order_identity,u.supplier_unit_ref);if(id.provider!==platform) reasons.push('qualified_supplier_identity_mismatch');if(id.payload.supplier_id!==row.source_supplier_id) reasons.push('qualified_supplier_identity_supplier_mismatch');}catch{reasons.push('qualified_supplier_identity_required');}
    if(typeof u.purchase_price!=='number'||!Number.isFinite(u.purchase_price)||u.purchase_price<=0) reasons.push('qualified_supplier_cost_required');
    if(!present(u.currency)||!['AED','EUR','USD','KMF','PLN','XAF'].includes(u.currency)) reasons.push('qualified_supplier_currency_required');
    if(!Number.isSafeInteger(u.stock_available)||u.stock_available<0) reasons.push('qualified_supplier_availability_required');
  }
  return [...new Set(reasons)];
}
module.exports={evaluateQualifiedSupplierOffer};
