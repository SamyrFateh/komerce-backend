/**
 * @komerce-arch-lite
 * @role catalog-sheet-revision-media
 * @domain catalog
 * @layer service
 * @owner catalog
 * @purpose Private image staging and promotion during an explicitly qualified product revision.
 * @db-read catalog_sheet_revision_media, catalog_media, product_skus
 * @db-write catalog_sheet_revision_media, catalog_media, product_sku_media
 * @db-txn caller-owned
 * @impact-areas catalog, sourcing
 */
'use strict';
const {createHash,randomUUID}=require('node:crypto');
const storage=require('./product-media-storage');
const {recordVisualFrReview}=require('./catalog-visual-fr-human-review-write');
const fail=(code,message,status=422)=>Object.assign(new Error(message),{code,status});
const TYPES=new Set(['image/jpeg','image/png','image/webp','image/gif']),MAX=5;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const same=(a,b)=>{const x=a||{},y=b||{};return Object.keys(x).length===Object.keys(y).length&&Object.keys(x).every(k=>Object.hasOwn(y,k)&&x[k]===y[k]);};
async function list(q,draftId,includeContent=false){
  if(!draftId)return [];
  return (await q.query(`SELECT id,sku_id,option_values,mime_type,file_name,sha256${includeContent?',content':''}
    FROM catalog_sheet_revision_media WHERE revision_id=$1 AND content IS NOT NULL ORDER BY created_at,id`,[draftId])).rows;
}
async function stage(q,{draftId,productId,skuId,file,actorId}){
  if(!file||!Buffer.isBuffer(file.buffer)||file.buffer.length<1||file.buffer.length>5242880||!TYPES.has(file.detectedMimeType))throw fail('revision_photo_invalid','Image contrôlée requise (5 Mo maximum)');
  const hash=createHash('sha256').update(file.buffer).digest('hex'),existing=await list(q,draftId);
  if(existing.length>=MAX)throw fail('revision_photo_limit','Cinq nouvelles photos maximum par révision');
  if(existing.some(m=>m.sha256===hash))throw fail('revision_photo_duplicate','Cette photo est déjà dans le brouillon',409);
  let combo={};
  if(skuId&&!uuid.test(skuId))throw fail('revision_photo_sku_invalid','Variante inconnue ou inactive',404);
  if(skuId){const {rows:[sku]}=await q.query('SELECT variant_combo FROM product_skus WHERE id=$1 AND product_id=$2 AND is_active=TRUE FOR UPDATE',[skuId,productId]);
    if(!sku)throw fail('revision_photo_sku_invalid','Variante inconnue ou inactive',404);combo=sku.variant_combo||{};}
  const id=randomUUID();
  await q.query(`INSERT INTO catalog_sheet_revision_media (id,revision_id,sku_id,option_values,mime_type,file_name,sha256,content,uploaded_by)
    VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9)`,[id,draftId,skuId||null,JSON.stringify(combo),file.detectedMimeType,String(file.originalname||'photo').slice(0,120),hash,file.buffer,actorId]);
  return {id};
}
async function read(q,draftId,id){
  if(!uuid.test(String(id||'')))throw fail('revision_photo_not_found','Photo privée introuvable',404);
  const {rows:[r]}=await q.query('SELECT mime_type,content FROM catalog_sheet_revision_media WHERE revision_id=$1 AND id=$2 AND content IS NOT NULL',[draftId,id]);
  if(!r)throw fail('revision_photo_not_found','Photo privée introuvable',404);
  return r;
}
async function publish(q,{productId,draftId,photos,name,actorId,uploaded}){
  if(!photos.length)return;
  if(!draftId||photos.length>MAX)throw fail('revision_photo_limit','Révision média invalide');
  for(const p of photos){
    if(!Buffer.isBuffer(p.content)||!TYPES.has(p.mime_type)||createHash('sha256').update(p.content).digest('hex')!==p.sha256)throw fail('revision_photo_drift','Photo privée altérée',409);
    if(p.sku_id){const {rows:[sku]}=await q.query('SELECT variant_combo FROM product_skus WHERE id=$1 AND product_id=$2 AND is_active=TRUE FOR UPDATE',[p.sku_id,productId]);
      if(!sku||!same(sku.variant_combo,p.option_values))throw fail('revision_photo_sku_drift','La variante liée à la photo a changé',409);}
  }
  for(const p of photos){
    const saved=await storage.uploadProductImage({buffer:p.content,detectedMimeType:p.mime_type,originalname:p.file_name},productId);
    uploaded.push(saved);
    const sourceId='manual-revision:'+p.id;
    await q.query(`INSERT INTO catalog_media (id,product_id,source_media_id,url,role,alt,option_values,display_order)
      VALUES ($1,$2,$3,$4,'PRODUCT',$5,$6::jsonb,COALESCE((SELECT MAX(display_order)+1 FROM catalog_media WHERE product_id=$2),0))`,
      [p.id,productId,sourceId,saved.url,name,JSON.stringify(p.option_values||{})]);
    if(p.sku_id)await q.query('INSERT INTO product_sku_media (sku_id,media_id) VALUES ($1,$2)',[p.sku_id,p.id]);
    const review=await recordVisualFrReview(q,{productId,mediaId:p.id,reviewerId:actorId,review:{source_media_id:sourceId,source_url:saved.url,option_values:p.option_values||{},text_presence:'NONE'}});
    if(review.status!==200)throw fail(review.code,'Qualification visuelle de la nouvelle photo refusée',review.status);
    await q.query('UPDATE catalog_sheet_revision_media SET published_media_id=$2 WHERE revision_id=$1 AND id=$2',[draftId,p.id]);
  }
}
/** Photo d'une fiche encore inactive : média ordinaire, à relire comme les autres avant la validation. */
async function attachToDraft(q,{productId,sourceId,url,alt}){
  const {rows:[media]}=await q.query(`INSERT INTO catalog_media (product_id,source_media_id,url,role,alt,option_values,display_order)
    VALUES ($1,$2,$3,'PRODUCT',$4,'{}'::jsonb,COALESCE((SELECT MAX(display_order)+1 FROM catalog_media WHERE product_id=$1),0)) RETURNING id`,[productId,sourceId,url,alt]);
  return media.id;
}
async function finish(q,draftId){if(draftId)await q.query('UPDATE catalog_sheet_revision_media SET content=NULL WHERE revision_id=$1',[draftId]);}
async function cleanup(uploaded){
  for(const item of uploaded)if(item.fileId)try{await storage.deleteProductImage(item.fileId);}catch(err){console.warn('Nettoyage média de révision impossible',item.fileId,err.message);}
}
// Only the confirmed, local factory reset may remove private revision records.
async function purgeLocalFactoryRevisionMedia(q,{mode,actor}={}){
  const {env}=require('../middleware/require-non-production').resolveRuntimeEnvironment();
  if(mode!=='factory'||actor?.role!=='admin'||!uuid.test(String(actor.id||''))||
    actor.id==='00000000-0000-0000-0000-000000000000'||!['development','test'].includes(env)||
    process.env.RAILWAY_ENVIRONMENT_ID||process.env.RAILWAY_ENVIRONMENT_NAME)
    throw fail('LOCAL_FACTORY_RESET_REQUIRED','Remise à zéro locale uniquement',403);
  return (await q.query('DELETE FROM catalog_sheet_revision_media')).rowCount;
}
module.exports={attachToDraft,list,stage,read,publish,finish,cleanup,purgeLocalFactoryRevisionMedia};
