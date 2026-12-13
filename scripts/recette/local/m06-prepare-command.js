/** @komerce-arch-lite
 * @role g6-local-m06-prepare-command
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Attest loopback target, prepare synthetic fixture and record explicitly confirmed visual review via canonical HTTP route.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const {prepareSynthetic}=require('./m06-fixture-preparation');
const media=require('./m06-synthetic-media');
const BASE='http://127.0.0.1:3917';
const check=(v,code)=>{if(!v)throw Error(code)};
async function prepare({env,identity,getHealth,refreshOnly=false}){
 const assetHash=media.sha256(fs.readFileSync(media.ASSET));
 if(!refreshOnly){
  check(env.KOMERCE_RECIPE_HUMAN_REVIEW==='M06-NONE'&&env.KOMERCE_RECIPE_ADMIN_PASSWORD,'LOCAL_EXPLICIT_VISUAL_REVIEW_REQUIRED');
  check(assetHash===env.KOMERCE_RECIPE_REVIEWED_ASSET_SHA,'LOCAL_REVIEWED_MEDIA_HASH_MISMATCH');
 }
 const root=env.KOMERCE_RECIPE_RUNTIME;
 check(path.isAbsolute(root)&&path.basename(root)==='komerce-runtime-main-'+identity.sha.slice(0,9),'LOCAL_PINNED_RUNTIME_REQUIRED');
 const cache=env.KOMERCE_RECIPE_CACHE;
 check(path.isAbsolute(cache)&&!fs.existsSync(path.join(cache,'m06-v2-checkout-'+identity.db_fingerprint+'.json')),'LOCAL_EXISTING_V2_LEDGER_RECONCILE_FIRST');
 const req=createRequire(path.join(root,'package.json'));
 // Any pinned service requiring db.js is confined to this exact local DB.
 const dbUrl=new URL('postgresql://postgres@127.0.0.1:5433/komerce_m06_test');
 dbUrl.password=env.KOMERCE_RECIPE_PG_PASSWORD;process.env.DATABASE_URL=dbUrl.toString();
 process.env.KOMERCE_DISABLE_CRONS='true';process.env.KOMERCE_SKIP_STARTUP_MIGRATIONS='true';process.env.KOMERCE_SKIP_BOOT_ENSURE='true';
 const {Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,application_name:'komerce_permanent_m06_prepare'});
 const {computeDbFingerprint}=req('./services/target-identity');
 const assertRuntime=async()=>{
  const [v,h,local,t]=await Promise.all([getHealth('/health/version'),getHealth('/health'),computeDbFingerprint(db),db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port")]);
  check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment&&h.target.db_fingerprint===identity.db_fingerprint&&local.fingerprint===identity.db_fingerprint&&t.rows[0]?.name==='komerce_m06_test'&&t.rows[0].host==='127.0.0.1'&&Number(t.rows[0].port)===5433,'LOCAL_WRITE_TARGET_DRIFT');
 };
 const call=async(method,pathname,body,cookie)=>{
  const response=await fetch(BASE+pathname,{method,redirect:'error',signal:AbortSignal.timeout(10000),headers:{origin:BASE,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,body:await response.json().catch(()=>null),cookies:response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')};
 };
 let proof=null;
 try{
  await db.connect();await assertRuntime();
  if(refreshOnly){
   const services={continuity:req('./services/sourcing-qualified-continuity-write'),identitiesMatch:req('./services/suppliers/supplier-order-identity').identitiesMatch,
    checkQualifiedCheckout:req('./services/checkout-qualified-supplier-guard').checkQualifiedCheckout};
   const fixture=await prepareSynthetic({db,services,assertRuntime,historical:{cache,identity}});
   return {fixture,media_mutated:false,execution_authorized:false,verdict:'NOT_PROVEN'};
  }
  const login=await call('POST','/api/auth/login',{email:'admin@komerce.km',password:env.KOMERCE_RECIPE_ADMIN_PASSWORD});
  delete process.env.KOMERCE_RECIPE_ADMIN_PASSWORD;
  check(login.status===200&&login.cookies,'LOCAL_ADMIN_AUTH_FAILED');
  const me=await call('GET','/api/auth/me',null,login.cookies);
  const admin=me.body?.user||me.body;
  check(me.status===200&&admin?.id&&admin.role==='admin'&&admin.email==='admin@komerce.km','LOCAL_ADMIN_IDENTITY_MISMATCH');
  const {rows:[p]}=await db.query("SELECT id FROM products WHERE product_ref='E2E-M06-DUO1-LOCAL'");
  check(p?.id,'LOCAL_FIXTURE_MISSING');
  const authority=await call('GET','/api/admin/catalog/approval-queue/'+p.id+'/visual-fr-proof',null,login.cookies);
  check(authority.status===200,'LOCAL_CATALOG_REVIEW_AUTHORITY_REQUIRED_'+authority.status);
  const services={continuity:req('./services/sourcing-qualified-continuity-write'),identitiesMatch:req('./services/suppliers/supplier-order-identity').identitiesMatch,
   checkQualifiedCheckout:req('./services/checkout-qualified-supplier-guard').checkQualifiedCheckout};
  const fixture=await prepareSynthetic({db,services,assertRuntime});
  check(fixture.product_id===p.id,'LOCAL_FIXTURE_ID_DRIFT');
  proof=await media.seedMedia({db,productId:p.id,assetHash,promotion:req('./services/catalog-promotion'),assertRuntime});
  const {rows:reviews}=await db.query('SELECT source_media_id,source_url,option_values,text_presence,reviewed_by,reviewed_at FROM catalog_media_visual_fr_reviews WHERE media_id=$1',[proof.media_id]);
  if(reviews.length){
   const r=reviews[0];
   check(reviews.length===1&&r.source_media_id===media.MEDIA_ID&&r.source_url===media.URL&&r.text_presence==='NONE'&&r.reviewed_by===admin.id&&r.reviewed_at&&Object.keys(r.option_values||{}).length===0,'LOCAL_MEDIA_EXISTING_REVIEW_CONFLICT');
  }else{
   await assertRuntime();
   const reviewed=await call('POST','/api/admin/catalog/approval-queue/'+p.id+'/media/'+proof.media_id+'/visual-fr-review',
    {source_media_id:media.MEDIA_ID,source_url:media.URL,option_values:{},text_presence:'NONE',execution_mode:'HUMAN'},login.cookies);
   check(reviewed.status===200&&reviewed.body?.ready===true&&reviewed.body?.human_attestation===true,'LOCAL_CANONICAL_VISUAL_REVIEW_REFUSED_'+reviewed.status);
  }
  await assertRuntime();
  const {rows:[readback]}=await db.query('SELECT source_media_id,source_url,text_presence,reviewed_by,reviewed_at FROM catalog_media_visual_fr_reviews WHERE media_id=$1',[proof.media_id]);
  check(readback?.source_media_id===media.MEDIA_ID&&readback.source_url===media.URL&&readback.text_presence==='NONE'&&readback.reviewed_by===admin.id&&readback.reviewed_at,'LOCAL_VISUAL_REVIEW_READBACK_FAILED');
  return {fixture,media:{...proof,visual_review:'HUMAN_CONFIRMED_LOCAL_SYNTHETIC_ONLY',reviewed_at:readback.reviewed_at},execution_authorized:false,verdict:'NOT_PROVEN'};
 }finally{delete process.env.KOMERCE_RECIPE_ADMIN_PASSWORD;await db.end().catch(()=>{});}
}
module.exports={prepare};
