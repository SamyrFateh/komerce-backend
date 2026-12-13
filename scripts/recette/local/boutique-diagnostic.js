/** @komerce-arch-lite
 * @role g6-local-boutique-diagnostic
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Read-only M06 fixture visibility diagnosis against the pinned catalog SQL and actual HTTP endpoints.
 * @impact-areas recette, catalog
 */
'use strict';
const REF='E2E-M06-DUO1-LOCAL',SKU='E2E-M06-DUO1-SKU',MARKET='KM';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function evaluate(row,list,detail){
 const reasons=[];
 if(!row)return ['FIXTURE_MISSING'];
 if(row.lifecycle_status!=='active')reasons.push('FIXTURE_LIFECYCLE_NOT_ACTIVE');
 if(row.is_active!==true)reasons.push('PRODUCT_INACTIVE');
 if(row.is_available!==true)reasons.push('PRODUCT_UNAVAILABLE');
 if(row.sale_hold!==false)reasons.push('PRODUCT_SALE_HOLD');
 if(row.has_image!==true)reasons.push('CANONICAL_MEDIA_MISSING');
 if(row.sellable!==true)reasons.push('CATALOG_UNIT_NOT_SELLABLE');
 if(row.exposed!==true)reasons.push('MARKET_EXPOSURE_NOT_ENABLED');
 if(row.price_active!==true)reasons.push('MARKET_PRICE_NOT_ACTIVE');
 if(row.sku_active!==true||Number(row.sku_stock)<3)reasons.push('EXACT_SKU_STOCK_UNAVAILABLE');
 if(row.visible!==true)reasons.push('CANONICAL_VISIBILITY_REFUSED');
 if(row.visible===true&&list?.found!==true)reasons.push('PUBLIC_LIST_PRODUCT_MISSING');
 if(row.visible===true&&detail?.status!==200)reasons.push('PUBLIC_DETAIL_UNAVAILABLE');
 if(row.visible===true&&detail?.status===200&&detail.exact_unit!==true)reasons.push('PUBLIC_DETAIL_EXACT_SKU_MISSING');
 if(row.visible===true&&detail?.status===200&&detail.unit_available!==true)reasons.push('PUBLIC_DETAIL_UNIT_UNAVAILABLE');
 return reasons;
}
async function diagnose({db,catalog,getJson}){
 const {canonicalProductImageSql,sellableCatalogUnitSql,publicCatalogVisibilitySql}=catalog;
 const {rows}=await db.query(`SELECT p.id,p.product_ref,p.name,p.lifecycle_status,p.is_active,p.is_available,
  (${canonicalProductImageSql('p')} IS NOT NULL) AS has_image,
  (${sellableCatalogUnitSql('p')}) AS sellable,
  (${publicCatalogVisibilitySql('p',{marketCodeParamIndex:3})}) AS visible,
  EXISTS(SELECT 1 FROM catalog_product_sale_holds h WHERE h.product_id=p.id AND h.released_at IS NULL) AS sale_hold,
  EXISTS(SELECT 1 FROM product_market_exposure e JOIN markets m ON m.id=e.market_id
    WHERE e.product_id=p.id AND m.code=$3 AND m.is_active AND e.commercial_exposure='ENABLED') AS exposed,
  EXISTS(SELECT 1 FROM product_market_price_drafts d JOIN markets m ON m.id=d.market_id
    WHERE d.product_id=p.id AND m.code=$3 AND m.is_active AND d.status='LOCAL_ACTIVE') AS price_active,
  k.id AS sku_id,k.is_active AS sku_active,k.stock AS sku_stock
  FROM products p LEFT JOIN product_skus k ON k.product_id=p.id AND k.sku=$2
  WHERE p.product_ref=$1`,[REF,SKU,MARKET]);
 if(rows.length>1)throw Error('LOCAL_FIXTURE_AMBIGUOUS');
 const row=rows[0];
 let list=null,detail=null;
 if(row){
  if(!UUID.test(row.id)||typeof row.name!=='string'||!row.name.trim())throw Error('LOCAL_FIXTURE_ID_INVALID');
  // Name, not SKU: the actual boutique search matches name/category/description.
  const qs=new URLSearchParams({market:MARKET,search:row.name,limit:'1000'});
  const l=await getJson('/api/products?'+qs.toString());
  list={status:l.status,found:l.status===200&&Array.isArray(l.body?.products)&&l.body.products.some(p=>p.id===row.id&&p.product_ref===REF)};
  const d=await getJson('/api/products/'+row.id+'/detail?market='+MARKET);
  const u=Array.isArray(d.body?.sellable_units)?d.body.sellable_units.find(s=>s.sku_id===row.sku_id):null;
  detail={status:d.status,exact_unit:!!u,unit_available:u?.stock_status==='AVAILABLE'};
 }
 const reasons=evaluate(row,list,detail);
 // A successful HTTP/SQL diagnostic is not a Chromium gesture, supplier proof or checkout.
 return {mode:'LOCAL_BOUTIQUE_DIAGNOSTIC',scenario_id:'M06',market:MARKET,product_ref:REF,sku:SKU,
  checks:row?{lifecycle_status:row.lifecycle_status,active:row.is_active,available:row.is_available,
   has_image:row.has_image,sellable:row.sellable,visible:row.visible,sale_hold:row.sale_hold,
   exposed:row.exposed,price_active:row.price_active,sku_active:row.sku_active,sku_stock:row.sku_stock}:null,
  list,detail,reasons,visibility_ready:reasons.length===0,execution_authorized:false,verdict:'NOT_PROVEN'};
}
module.exports={evaluate,diagnose};
