/** @komerce-arch-lite
 * @role g6-local-m06-synthetic-media
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Prepare and serve only the exact synthetic M06 source asset; no fake visual review.
 * @impact-areas recette, catalog
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const REF='E2E-M06-DUO1-LOCAL',SOURCE_REF='E2E-M06-DUO1-SP';
const MEDIA_ID='E2E-M06-DUO1-LOCAL-MEDIA-1';
const URL='https://m06-fixture.invalid/product.svg';
const ASSET=path.join(__dirname,'fixtures','m06-product.svg');
const sha256=b=>createHash('sha256').update(b).digest('hex');
const check=(condition,code)=>{if(!condition)throw Error(code)};
const mediaEntry=()=>({supplier_media_id:MEDIA_ID,url:URL,role:'PRODUCT',alt:'Illustration synthetique de recette M06',option_values:{},display_order:0});
function buildContract(contract,assetHash){
 check(contract?.schema_version==='2'&&contract.supplier_product_id===SOURCE_REF&&
 contract.supplier_name==='E2E-M06-DUO1-SUPPLIER (fixture locale)'&&
 contract.sellable_units?.length===1&&contract.sellable_units[0].supplier_unit_ref==='E2E-M06-DUO1-REF-U','LOCAL_MEDIA_SOURCE_CONTRACT_MISMATCH');
 const marker={fixture:'M06-LOCAL',simulated:true,asset_sha256:assetHash,source_url:URL};
 if(contract.media?.length){
  check(contract.media.length===1&&JSON.stringify(contract.media[0])===JSON.stringify(mediaEntry())||
    contract.media.length===1&&Object.entries(mediaEntry()).every(([k,v])=>k==='option_values'?Object.keys(contract.media[0][k]||{}).length===0:contract.media[0][k]===v),'LOCAL_MEDIA_EXISTING_CONFLICT');
  check(contract.local_fixture_media?.asset_sha256===assetHash&&contract.local_fixture_media?.fixture==='M06-LOCAL'&&contract.local_fixture_media?.simulated===true&&contract.local_fixture_media?.source_url===URL,'LOCAL_MEDIA_PROVENANCE_MISMATCH');
  return contract;
 }
 check(!contract.local_fixture_media,'LOCAL_MEDIA_INCOMPLETE_CONTRACT');
 return {...contract,media:[mediaEntry()],local_fixture_media:marker};
}
async function seedMedia({db,productId,assetHash,promotion,assertRuntime}){
 await assertRuntime();
 await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 try{
  await db.query("SELECT pg_advisory_xact_lock(hashtext('komerce:local:m06:fixture'))");
  const {rows}=await db.query(`SELECT p.id,p.product_ref,p.image_url,p.images,sc.id AS candidate_id,sc.normalized_source_contract,
    i.supplier_name,i.source_type,i.notes
    FROM products p JOIN sourcing_candidates sc ON sc.product_id=p.id AND sc.state='imported_to_catalog'
    JOIN supplier_catalog_imports i ON i.id=sc.import_id
    WHERE p.id=$1 AND p.product_ref=$2 AND p.lifecycle_status='active'
    AND p.is_active AND p.is_available AND sc.supplier_product_id=$3
    AND sc.supplier_name='E2E-M06-DUO1-SUPPLIER (fixture locale)' FOR UPDATE OF p,sc`,[productId,REF,SOURCE_REF]);
  check(rows.length===1,'LOCAL_MEDIA_FIXTURE_NOT_UNIQUE');const r=rows[0];
  check(r.supplier_name==='E2E-M06-DUO1-SUPPLIER (fixture locale)'&&r.source_type==='manual'&&r.notes==='M06 fixture locale simulee','LOCAL_MEDIA_IMPORT_NOT_SYNTHETIC');
  const {rows:prior}=await db.query('SELECT 1 FROM orders o JOIN order_items i ON i.order_id=o.id WHERE i.product_id=$1 AND o.reference_v2_unit_count IS NOT NULL LIMIT 1',[productId]);
  check(prior.length===0,'LOCAL_EXISTING_V2_ORDER_RECONCILE_FIRST');
  const {rows:existing}=await db.query('SELECT id,source_media_id,url,role,option_values,is_active FROM catalog_media WHERE product_id=$1 FOR UPDATE',[productId]);
  const contract=buildContract(r.normalized_source_contract,assetHash);
  let media;
  if(existing.length){
   check(existing.length===1&&existing[0].source_media_id===MEDIA_ID&&existing[0].url===URL&&existing[0].role==='PRODUCT'&&existing[0].is_active===true&&Object.keys(existing[0].option_values||{}).length===0&&contract===r.normalized_source_contract,'LOCAL_MEDIA_EXISTING_CONFLICT');
   media=existing[0];
  }else{
   check(contract!==r.normalized_source_contract&&!String(r.image_url||'').trim()&&(!r.images||Array.isArray(r.images)&&r.images.length===0),'LOCAL_MEDIA_NONEMPTY_OR_PARTIAL_SEED');
   const result=await db.query('UPDATE sourcing_candidates SET normalized_source_contract=$2::jsonb WHERE id=$1 AND product_id=$3 RETURNING id',[r.candidate_id,JSON.stringify(contract),productId]);
   check(result.rows.length===1,'LOCAL_MEDIA_SOURCE_APPEND_FAILED');
   const restored=await promotion.restoreSourceMediaOnly(db,productId,contract);
   check(restored.length===1&&restored[0]===MEDIA_ID,'LOCAL_MEDIA_CANONICAL_WRITER_FAILED');
   const {rows:after}=await db.query('SELECT id,source_media_id,url,role,option_values,is_active FROM catalog_media WHERE product_id=$1',[productId]);
   check(after.length===1&&after[0].source_media_id===MEDIA_ID&&after[0].url===URL&&after[0].is_active===true,'LOCAL_MEDIA_CANONICAL_READBACK_FAILED');
   media=after[0];
  }
  await assertRuntime();await db.query('COMMIT');
  return {product_id:productId,media_id:media.id,source_media_id:MEDIA_ID,source_url:URL,asset_sha256:assetHash,created:existing.length===0,simulated:true};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
}
// Intercept only this reserved HTTPS URL; no DNS/TLS/provider network access.
// Other requests must still be handled by the existing local browser guard.
async function fulfillSyntheticMedia(route){
 const req=route.request();
 if(req.url()!==URL||req.method()!=='GET'||req.resourceType()!=='image')return false;
 await route.fulfill({status:200,contentType:'image/svg+xml',body:fs.readFileSync(ASSET)});
 return true;
}
module.exports={ASSET,URL,MEDIA_ID,sha256,buildContract,seedMedia,fulfillSyntheticMedia};
