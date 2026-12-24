/** @komerce-arch-lite
 * @role c04-guided-native-admission
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Idempotent admission of the GOLDEN_LOCAL products through the existing authenticated routes only (supplier, manual import, category, promotion, mapping, human qualification, continuity, French content, approval, local price, exposure); each effect is read back before the next one, never SQL writes, never a relaxed gate.
 * @impact-areas recette, sourcing, catalog, pricing
 */
'use strict';
const crypto=require('node:crypto');
const {products,BASE_PRICE_KMF,need,err}=require('./model.cjs');
const oracles=require('./oracles.cjs');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
function session(base,account,log=()=>{},fetchImpl=fetch){
 let cookie='';const token=crypto.randomUUID();
 const call=async(method,path,body,{accept=[]}={})=>{
  const form=body instanceof FormData;
  const r=await fetchImpl(base+path,{method,redirect:'error',headers:{origin:base,cookie,'X-Hub-Task-Session':token,...(body&&!form?{'content-type':'application/json'}:{})},body:form?body:body?JSON.stringify(body):undefined});
  const text=await r.text();let json;try{json=JSON.parse(text);}catch{json={};}
  log({method,path:path.split('?')[0],status:r.status,role:account.role});
  if(!r.ok&&!accept.includes(json.code))throw Object.assign(err('C04_PREPARATION_REFUSEE'),{detail:`${method} ${path.split('?')[0]} -> ${r.status} ${json.code||''} ${String(json.error||'').slice(0,160)} ${(json.reasons||[]).join(',')}`.trim()});
  return {status:r.status,ok:r.ok,json,headers:r.headers};
 };
 return {account,call,login:async()=>{const r=await call('POST','/api/auth/login',{email:account.email,password:account.password});cookie=r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');need(cookie,'C04_LOGIN');}};
}
async function prepareProduct({db,p,admin,pricers,gate,say=()=>{}}){
 const q=async(s,v)=>(await db.query(s,v)).rows;
 const enc=encodeURIComponent,W='/api/admin/workspaces';
 const before=await oracles.product(db,p,gate);if(before.ok)return {...before,reused:true};
 // 1. fournisseur local réel de la recette
 const supplier=async()=>q('SELECT id,name FROM suppliers WHERE name=$1 AND deleted_at IS NULL',[p.supplier]);
 let s=await supplier();if(!s.length){await admin.call('POST','/api/purchasing/suppliers',{name:p.supplier,platform:'local',auto_order:false});s=await supplier();}
 need(s.length===1,'C04_FOURNISSEUR_NON_UNIQUE');const sup=s[0];
 // 2. import manuel de l'offre
 const candidate=async()=>q(`SELECT candidate_ref,state,product_id,komerce_category,scan_result->>'sourcing_decision' decision FROM sourcing_candidates WHERE supplier_product_id=$1 AND supplier_name=$2`,[p.supplier_product_id,p.supplier]);
 let c=await candidate();
 if(!c.length){
  const image='https://ik.imagekit.io/recette-locale-fictive/'+p.tag.toLowerCase()+'.png';
  await admin.call('POST','/api/admin/sourcing/catalogs/import',{source_type:'manual',supplier_id:sup.id,supplier_name:sup.name,notes:'GOLDEN_LOCAL '+p.tag,items:[{schema_version:'2',supplier_product_id:p.supplier_product_id,product_name:p.source_name,description:'Synthetic household article '+p.tag+' for local rehearsal only, delivered with a short user guide.',supplier_category:'Home',purchase_price:p.cost,currency:p.cost_currency,stock_available:p.stock,weight_kg:0.4,image_url:image,media:[{url:image,role:'PRODUCT',supplier_media_id:p.tag+'-IMG'}],option_axes:[],
   sellable_units:[{supplier_sku:p.supplier_sku,supplier_unit_ref:p.unit_ref,supplier_order_identity:{provider:'local',version:1,payload:{supplier_id:sup.id,supplier_unit_ref:p.unit_ref}},option_values:{},stock_available:p.stock,purchase_price:p.cost,currency:p.cost_currency,is_active:true}]}]});
  c=await candidate();
 }
 need(c.length===1,'C04_CANDIDAT_NON_UNIQUE');let k=c[0];const cand=W+'/sourcing/candidates/'+enc(k.candidate_ref);
 // 3. catégories (référentiels existants), analyse, brouillon catalogue
 if(!k.product_id){
  if(!k.komerce_category){const o=(await admin.call('GET',cand+'/category-options')).json,list=[...(o.suggestions||[]),...(o.categories||[])],cat=list.find(x=>x.key==='maison')||list[0];need(cat,'C04_CATEGORIE_DOUANE_ABSENTE');say('catégorie de calcul '+cat.key);await admin.call('POST',cand+'/resolve-category',{category_key:cat.key});}
  await admin.call('POST',cand+'/scan',{});
  const o=(await admin.call('GET',cand+'/boutique-category-options')).json.categories||[],b=o.find(x=>x.category==='maison')||o[0];need(b,'C04_CATEGORIE_BOUTIQUE_ABSENTE');say('rayon '+b.category+'/'+b.subcategory);
  await admin.call('POST',cand+'/confirm-boutique-category',{category:b.category,subcategory:b.subcategory});
  k=(await candidate())[0];if(!k.product_id){await admin.call('POST',cand+'/promote',{},{accept:['candidate_already_promoted']});k=(await candidate())[0];}
 }
 need(k.product_id,'C04_BROUILLON_ABSENT');
 const read=async()=>(await q(`SELECT p.id,p.product_ref,p.lifecycle_status,p.is_active,p.price_kmf::float price,p.content_source,p.needs_review,k.id sku_id,k.sku,k.supplier_unit_ref,(SELECT count(*)::int FROM product_suppliers x WHERE x.product_id=p.id AND x.supplier_id=$2 AND x.is_active AND x.deleted_at IS NULL) mapped FROM products p JOIN product_skus k ON k.product_id=p.id AND k.supplier_unit_ref=$3 WHERE p.id=$1`,[k.product_id,sup.id,p.unit_ref]))[0];
 let x=await read();need(x,'C04_SKU_ABSENT');
 // 4. code SKU (laissé vide par la promotion), fournisseur de l'article
 if(!x.sku)await admin.call('POST','/api/products/'+x.id+'/skus',{sku:p.unit_ref,stock:p.stock,is_active:true});
 if(!x.mapped)await admin.call('POST','/api/purchasing/suppliers/'+sup.id+'/map',{product_id:x.id,supplier_sku:p.supplier_sku,supplier_price_aed:p.cost});
 x=await read();
 // 5. contenu français, prix de référence, approbation catalogue
 if(x.lifecycle_status!=='active'||!x.is_active){
  const ap=W+'/catalog/approval/'+enc(x.product_ref);
  await admin.call('POST',ap+'/prepare-fr',{name:p.name,description:p.name+' avec une finition soignée et une notice en français. Article fictif réservé à la recette locale.'});
  if(!(x.price>0))await admin.call('PUT','/api/products/'+x.id,{price_kmf:BASE_PRICE_KMF});
  // Revue visuelle : chaque image active de la fixture est attestée par le geste natif, jamais sautée.
  for(const g of await q(`SELECT g.id,g.source_media_id,g.url,g.option_values FROM catalog_media g WHERE g.product_id=$1 AND g.is_active AND NOT EXISTS(SELECT 1 FROM catalog_media_visual_fr_reviews v WHERE v.media_id=g.id)`,[x.id]))
   await admin.call('POST','/api/admin/catalog/approval-queue/'+x.id+'/media/'+g.id+'/visual-fr-review',{source_media_id:g.source_media_id,source_url:g.url,option_values:g.option_values||{},text_presence:'NONE'});
  await admin.call('POST',ap+'/approve',{});
 }
 // 6. qualification du fournisseur humain (preuve fictive), puis politique et approbation de continuité
 const oc=W+'/sourcing/offer-continuity/'+enc(x.product_ref)+'/'+enc(x.sku);
 let review=(await admin.call('GET',oc)).json;
 if(!review.approved_current_observation||!review.continuity?.sellable){
  const fd=new FormData();for(const [a,b] of Object.entries({supplier_id:sup.id,product_ref:x.product_ref,sku:x.sku,supplier_price:p.cost,currency:p.cost_currency,stock_available:p.stock,note:'GOLDEN_LOCAL '+p.tag}))fd.set(a,String(b));
  fd.set('proof',new Blob([PNG],{type:'image/png'}),'preuve-fictive.png');
  await admin.call('POST',W+'/sourcing/human-supplier-qualifications',fd);
  const lease=()=>admin.call('POST',oc+'/task-lease',{operation:'claim'});
  if(!review.policy){await lease();await admin.call('POST',oc+'/policy',{max_age_ms:7*86400000,renew_before_ms:86400000});}
  review=(await admin.call('GET',oc)).json;await lease();await admin.call('POST',oc+'/approve',{review_token:review.review_token});
 }
 // Certification Chromium : le prix et l'exposition sont des gestes métier, ils restent à jouer à l'écran.
 if(!pricers)return {...await oracles.product(db,p,gate),reused:false};
 // 7. prix local décidé par le moteur, exposition du marché
 const px=W+'/pricing/market/'+p.market+'/products/'+enc(x.product_ref)+'/local-price';let last=null,done=false;
 const status=async()=>(await q('SELECT d.status,d.amount::float amount FROM product_market_price_drafts d JOIN markets m ON m.id=d.market_id WHERE d.product_id=$1 AND m.code=$2',[x.id,p.market]))[0];
 for(const u of pricers){
  try{
   const d=await status();
   if(!d)await u.call('POST',px,{amount:p.price,reason:'GOLDEN_LOCAL '+p.tag});
   if((await status())?.status!=='LOCAL_ACTIVE')await u.call('POST',px+'/activate',{reason:'GOLDEN_LOCAL '+p.tag});
   await u.call('PUT','/api/market-delegation/markets/'+p.market+'/catalog/exposure/'+x.id,{commercial_exposure:'ENABLED'});done=true;break;
  }catch(e){last=e;}
 }
 if(!done)throw last||err('C04_AUCUN_DECIDEUR_PRIX');
 return {...await oracles.product(db,p,gate),reused:false};
}
module.exports={session,prepareProduct};
