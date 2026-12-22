/** @komerce-arch-lite
 * @role g6-local-reused-nominal-suffix
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Execute N35/N37 on a verified same-market nominal order, without replaying its transactional prefix.
 * @impact-areas recette, finance, documents, safety
 */
'use strict';
const path=require('node:path');
const {createRequire}=require('node:module');
const {STAGE_IDS}=require('../canonical/stage-registry');
const suffix=require('./campaign-import-final');
const check=(v,c)=>{if(!v)throw Error(c);};
const BASE='http://127.0.0.1:3917';
const MODE='REUSED_NOMINAL_PREFIX_V1';
const UUID=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const HASH=/^[a-f0-9]{64}$/;
const supports=p=>['N35','N37'].includes(p);
function sourceKeys(market){
 if(market==='KM')return ['M01-C01-KM','M01-C02-KM','M01-C03-KM'];
 if(market==='CM')return ['M04-C03-CM'];
 if(market==='CG')return ['M05-C03-CG'];
 return [];
}
function assertSource({key,sha256,proof:p},identity,market){
 check(sourceKeys(market).includes(key)&&HASH.test(sha256||''),'LOCAL_SUFFIX_SOURCE_REFERENCE_DRIFT');
 check(p?.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id==='M01'&&p.market===market&&p.sha===identity.sha&&p.db_fingerprint===identity.db_fingerprint&&p.external_effects===false&&p.verdict==='LOCAL_IMPORT_NOMINAL_WITH_FINAL_ORACLES_TECHNICAL_ONLY'&&key.split('-')[1]===p.configuration,'LOCAL_SUFFIX_SOURCE_SCOPE');
 check(UUID.test(p.order?.id||'')&&typeof p.order.reference==='string'&&p.order.reference.startsWith(market+'-')&&['user_id','relais_id','agent_id'].every(k=>UUID.test(p.actor_scope?.[k]||'')),'LOCAL_SUFFIX_SOURCE_ORDER_SCOPE');
 check(p.steps?.length===STAGE_IDS.length&&p.steps.every((x,i)=>x.id===STAGE_IDS[i]&&x.state==='PASS'&&HASH.test(x.evidence_sha256||''))&&p.steps[0].proof?.order?.id===p.order.id&&p.steps[0].proof?.order?.reference===p.order.reference,'LOCAL_SUFFIX_SOURCE_PREFIX_NOT_PROVEN');
 check(p.pickup?.order_status==='collected'&&UUID.test(p.pickup.collection_scan_id||'')&&p.final_oracles?.finance&&Array.isArray(p.final_oracles.documents)&&p.final_oracles.documents.length>0&&p.final_oracles.eco&&p.full_chain_certified===false,'LOCAL_SUFFIX_SOURCE_FINAL_NOT_PROVEN');
 check(Array.isArray(p.writes)&&p.writes.length>0&&p.writes.every(w=>w.state==='HTTP_ACK'),'LOCAL_SUFFIX_SOURCE_WRITE_UNCERTAIN');
 return p;
}
function assertResult(c,p){
 if(!supports(c.profile)||p?.execution_mode!==MODE||!sourceKeys(c.market).includes(p.source?.key)||!HASH.test(p.source?.proof_sha256||'')||!UUID.test(p.order?.id||'')||typeof p.order.reference!=='string'||!p.order.reference.startsWith(c.market+'-')||JSON.stringify(p.reused_prefix)!==JSON.stringify(STAGE_IDS)||p.business_writes!==0||p.writes?.length!==0||p.full_chain_certified!==false||p.certified!==false)return false;
 try{
  if(c.profile==='N35'){
   const x=p.steps?.[0]?.proof;
   return p.auth_posts===0&&p.steps.length===1&&p.steps[0].id==='N35_ECO_ORACLE'&&p.steps[0].state==='PASS'&&x?.canonical_allocation_oracle?.freight_doubled===0&&x.persisted_floor_oracle?.floor_total_equals_detail===true&&x.persisted_floor_oracle?.n3_in_order===false;
  }
  if(p.auth_posts!==3||p.steps?.length!==2||p.steps[0].id!=='N37_DOCUMENT_ACCESS'||p.steps[1].id!=='N37_DOCUMENTS_ORACLE'||p.steps.some(x=>x.state!=='PASS'))return false;
  const a=p.steps[0].proof,b=p.steps[1].proof;
  suffix.assertDocumentAccess(a.owner,a.foreign,a.anonymous);
  return a.external_effects===false&&Array.isArray(b?.documents)&&b.documents.length>0&&b.documents.every(x=>x.invoices===1&&x.handoffs===1&&x.pickup_proofs===1&&x.duplicate_documents===0&&x.real_sends===0)&&Boolean(b.finance);
 }catch{return false;}
}
function assertLink(c,result,source,identity){
 const p=assertSource(source,identity,c.market);
 check(assertResult(c,result)&&result.source.key===source.key&&result.source.proof_sha256===source.sha256&&result.order.id===p.order.id&&result.order.reference===p.order.reference,'LOCAL_SUFFIX_RESULT_REFERENCE_DRIFT');
 return true;
}
async function run({env,identity,getHealth,cell:c,source}){
 const p=assertSource(source,identity,c.market);
 check(supports(c.profile)&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='test'&&!Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&env[k]),'LOCAL_SUFFIX_TEST_SCOPE_REQUIRED');
 const req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 db.on('error',()=>{});
 const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const contexts=[];
 const attest=async()=>{
  const v=await getHealth('/health/version'),h=await getHealth('/health'),f=await req('./services/target-identity').computeDbFingerprint(db);
  const [socket]=await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(socket,f,identity.db_fingerprint);
  check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_SUFFIX_TARGET_DRIFT');
 };
 const result={schema:'G6_LOCAL_REUSED_SUFFIX_V1',execution_mode:MODE,scenario_id:c.profile,market:c.market,sha:identity.sha,db_fingerprint:identity.db_fingerprint,certified:false,full_chain_certified:false,external_effects:false,order:{...p.order},source:{key:source.key,proof_sha256:source.sha256},reused_prefix:[...STAGE_IDS],steps:[],writes:[],business_writes:0,auth_posts:0,verdict:'NOT_PROVEN'};
 const pass=(id,proof)=>result.steps.push({id,state:'PASS',proof});
 try{
  await db.connect();await attest();
  const readOrder=async()=>{
   const [o]=await q(`SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.simulation_scope,m.code market,
    (SELECT count(*)::int FROM cash_collections k WHERE k.order_id=o.id) cash_count,
    (SELECT count(*)::int FROM scans s WHERE s.order_id=o.id AND s.step='collected') collected_scans,
    EXISTS(SELECT 1 FROM scans s WHERE s.id=$3 AND s.order_id=o.id AND s.step='collected') exact_scan,
    EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.fulfillment_source='IMPORT') import_lane,
    NOT EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.fulfillment_source IS DISTINCT FROM 'IMPORT') all_import
    FROM orders o JOIN markets m ON m.id=o.market_id JOIN e2e_test_accounts t ON t.user_id=o.user_id
    WHERE o.id=$1 AND o.reference=$2`,[p.order.id,p.order.reference,p.pickup.collection_scan_id]);
   check(o?.market===c.market&&o.user_id===p.actor_scope.user_id&&o.relais_id===p.actor_scope.relais_id&&o.status==='collected'&&o.payment_status==='paid'&&o.simulation_scope==='G6-LOCAL'&&o.cash_count===1&&o.collected_scans===1&&o.exact_scan===true&&o.import_lane===true&&o.all_import===true,'LOCAL_SUFFIX_SOURCE_PG_DRIFT');
   return o;
  };
  const initial=await readOrder();
  const negative=req('./scripts/recette/canonical/negative-scenarios');
  if(c.profile==='N35'){
   const eco=await negative.oracleN35(db,{orderId:p.order.id});
   const snapshot=await suffix.economicSnapshot({db,order:p.order,classify:req('./services/cost-allocation/cost-types').classifyOrderAllocationCostType});
   check(snapshot.floor_total_equals_detail===true&&snapshot.n3_in_order===false,'LOCAL_N35_INCOMPLETE_ECO_ORACLE');
   pass('N35_ECO_ORACLE',{canonical_allocation_oracle:eco,persisted_floor_oracle:snapshot,canonical_legacy_limits_superseded:['floor_total_equals_detail','n3_separated'],full_economic_certification:false});
  }else{
   const defaults=JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'null'),vault=Object.assign(Object.create(null),JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}'));
   for(const a of Object.values(defaults||{}))if(a?.email&&a.password)vault[a.email]=a;
   const exact=await q(`SELECT u.id,u.email,u.role::text,u.relais_id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.id=ANY($1::uuid[]) ORDER BY u.id`,[[p.actor_scope.user_id,p.actor_scope.agent_id]]);
   const owner=exact.find(x=>x.id===initial.user_id&&x.role==='client'),relay=exact.find(x=>x.id===p.actor_scope.agent_id&&x.role==='agent_relais'&&x.relais_id===initial.relais_id);
   const others=await q(`SELECT u.id,u.email,u.role::text,u.relais_id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN relais r ON r.id=u.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id WHERE u.role='agent_relais' AND m.code<>$1 AND u.email=ANY($2::text[]) ORDER BY u.email`,[c.market,Object.keys(vault)]);
   const foreign=others.find(x=>vault[x.email]?.password&&x.id!==owner?.id&&x.id!==relay?.id);
   check(owner&&relay&&foreign&&[owner,relay,foreign].every(x=>vault[x.email]?.password),'LOCAL_SUFFIX_PREREQ_MARKED_DOCUMENT_ACTORS');
   const {request}=req('playwright');
   const login=async a=>{
    await attest();const ctx=await request.newContext({baseURL:BASE,extraHTTPHeaders:{origin:BASE},timeout:20000});contexts.push(ctx);
    const res=await ctx.post(BASE+'/api/auth/login',{data:{email:a.email,password:vault[a.email].password},maxRedirects:0,maxRetries:0});result.auth_posts++;
    check(res.status()===200,'LOCAL_SUFFIX_AUTH_HTTP_'+res.status());
    const me=await ctx.get(BASE+'/api/auth/me',{maxRedirects:0,maxRetries:0});const data=await me.json(),user=data.user||data;
    check(me.status()===200&&user.id===a.id&&user.role===a.role&&user.email===a.email&&(a.role!=='agent_relais'||user.relais_id===a.relais_id),'LOCAL_SUFFIX_AUTH_IDENTITY_DRIFT');
    return {identity:user,page:{request:ctx}};
   };
   const ownerActor=await login(owner),relayActor=await login(relay),foreignActor=await login(foreign);
   const access=await suffix.documentAccess({owner:ownerActor,relay:relayActor,foreign:foreignActor,order:p.order,attest});
   pass('N37_DOCUMENT_ACCESS',access);
   const po=await q(`SELECT DISTINCT pl.purchase_order_id id FROM purchase_lines pl JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.purchase_order_id`,[p.order.id]);
   check(po.length===p.final_oracles.documents.length&&po.every(x=>UUID.test(x.id||'')),'LOCAL_SUFFIX_SOURCE_PO_DRIFT');
   const documents=[];for(const x of po)documents.push(await negative.oracleN37(db,{orderId:p.order.id,reference:p.order.reference,poId:x.id}));
   const finance=await req('./scripts/recette/canonical/local-stock-oracles').financeOracle(db,{orderId:p.order.id,reference:p.order.reference});
   pass('N37_DOCUMENTS_ORACLE',{documents,finance});
  }
  check(JSON.stringify(initial)===JSON.stringify(await readOrder()),'LOCAL_SUFFIX_SOURCE_CHANGED_DURING_READ');
  await attest();result.verdict='LOCAL_'+c.profile+'_SUFFIX_TECHNICAL_ONLY';
  result.limits=['Prefix linked to direct same-market nominal proof; never executed again by this suffix','Fresh independent suffix oracles; authentication/read probes only; no business writes or external effects','Technical qualification, not full certification'];
  assertLink(c,result,source,identity);return result;
 }finally{for(const ctx of contexts)await ctx.dispose().catch(()=>{});await db.end().catch(()=>{});}
}
module.exports={MODE,supports,sourceKeys,assertSource,assertResult,assertLink,run};
