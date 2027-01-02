/** @komerce-arch-lite
 * @role checkout-qualified-supplier-guard
 * @domain orders
 * @layer service
 * @owner backend-core
 * @purpose Contrôle préalable des offres manuelles avant écriture de commande.
 * @db-read products, product_skus, suppliers, supplier_local_offers
 * @db-write none
 * @impact-areas checkout, purchasing
 */
'use strict';
const {resolveSupplierSource,SOURCE_STATUS}=require('./supplier-source-resolution');
const {evaluateCanonicalProcurementReadiness}=require('./suppliers/canonical-unit-purchasing-gate');
const {readQualifiedContinuity}=require('./sourcing-qualified-continuity-read');
const {identitiesMatch}=require('./suppliers/supplier-order-identity');
const human=p=>['local','whatsapp'].includes(p);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const refusal=(reason,productId)=>({ok:false,status:409,body:{code:'qualified_supplier_offer_unavailable',error:'Offre temporairement indisponible : conditions fournisseur à revalider.',reason,product_id:productId}});
async function checkQualifiedCheckout({client,items,resolve=resolveSupplierSource,evaluate=evaluateCanonicalProcurementReadiness,readContinuity=readQualifiedContinuity}){
 const groups=new Map();
 for(const item of items){
  if(item._fulfillment_source==='LOCAL_STOCK')continue;
  if(item._fulfillment_source!=='IMPORT')return refusal('FULFILLMENT_UNRESOLVED',item.product_id);
  const key=JSON.stringify([item.product_id,item._resolved_sku_id||null]);
  const q=parseInt(item.quantity,10)||1;
  const prior=groups.get(key);
  const quantity=(prior?.quantity||0)+q;
  if(!Number.isSafeInteger(quantity)||q<1)return refusal('QUANTITY_INVALID',item.product_id);
  groups.set(key,{productId:item.product_id,skuId:item._resolved_sku_id||null,quantity});
 }
 for(const {productId,skuId,quantity} of groups.values()){
  const {rows:[row]}=await client.query(`SELECT p.id AS product_id,p.procurement_supplier_id,s.platform AS assigned_platform,s.system_key AS assigned_system_key,
     k.id AS sku_id,k.supplier_sku,k.supplier_unit_ref,k.supplier_order_identity
     FROM products p LEFT JOIN suppliers s ON s.id=p.procurement_supplier_id
     LEFT JOIN product_skus k ON k.product_id=p.id AND k.id=$2::uuid AND k.is_active=TRUE
     WHERE p.id=$1`,[productId,skuId]);
  if(!row)return refusal('PRODUCT_NOT_FOUND',productId);
  const identity=row.supplier_order_identity;
  if(!human(identity?.provider)){
   if(!identity&&human(row.assigned_platform))return refusal('MANUAL_SUPPLIER_IDENTITY_REQUIRED',productId);
   // Pas de vente importée sans vrai fournisseur (#5427) ; le central Hub n'en est pas un.
   const real=await resolve(client,{productId,provider:identity?.provider||null,assignedSupplierId:row.procurement_supplier_id||null});
   if(real.status===SOURCE_STATUS.RESOLVED&&real.mapping?.system_key!=='central_hub')continue;
   const {rows:[offer]}=await client.query(`SELECT 1 FROM supplier_local_offers o JOIN suppliers ls ON ls.id=o.supplier_id
     WHERE o.product_id=$1 AND ($2::uuid IS NULL OR o.sku_id=$2::uuid) AND o.status='APPROVED' AND ls.is_active=TRUE AND ls.deleted_at IS NULL LIMIT 1`,[productId,row.sku_id||null]);
   if(!offer)return refusal('SUPPLIER_SOURCE_REQUIRED',productId);
   continue; // API providers keep their existing route.
  }
  const supplierId=identity.payload?.supplier_id;
  if(!row.sku_id||!row.supplier_sku||!row.supplier_unit_ref||!uuid(supplierId))return refusal('MANUAL_SUPPLIER_IDENTITY_REQUIRED',productId);
  const source=await resolve(client,{productId,provider:identity.provider,requiredSupplierId:supplierId});
  if(source.status!==SOURCE_STATUS.RESOLVED||source.mapping?.supplier_id!==supplierId||source.mapping?.system_key==='central_hub')return refusal('MANUAL_SUPPLIER_MAPPING_REQUIRED',productId);
  const readiness=await evaluate({productSkuId:row.sku_id,quantity,soldIdentity:identity,query:client.query.bind(client),adapters:{}});
  if(!readiness?.ready)return refusal(readiness?.reason||readiness?.status||'READINESS_UNAVAILABLE',productId);
  if(readiness.supplier_unit_ref!==row.supplier_unit_ref||!identitiesMatch(readiness.identity,identity))return refusal('MANUAL_UNIT_IDENTITY_CHANGED',productId);
  const group={product_sku_id:row.sku_id,supplier_unit_ref:row.supplier_unit_ref,identity,quantity,supplier_unit_price:readiness.money?.unit_price,supplier_currency:readiness.money?.currency};
  const continuity=await readContinuity({query:client.query.bind(client),group,supplierId,canonicalUnitId:readiness.canonical_unit_id});
  if(!continuity?.sellable)return refusal(continuity?.reason||'CONTINUITY_UNAVAILABLE',productId);
 }
 return {ok:true};
}
module.exports={checkQualifiedCheckout};
