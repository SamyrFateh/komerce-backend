/** @komerce-arch-lite
 * @role g6-local-campaign-preflight
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Shared three-market fixture and actor inventory; read-only, no execution verdict.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const check=(v,c)=>{if(!v)throw Error(c)};
const clean=e=>/^[A-Z0-9_]+$/.test(String(e?.message||''))?e.message:'LOCAL_PREFLIGHT_QUERY_FAILED';
async function run({env,identity,getHealth,plan}){
 const root=env.KOMERCE_RECIPE_RUNTIME;check(path.isAbsolute(root),'LOCAL_RUNTIME_PATH_REQUIRED');
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg');
 const {computeDbFingerprint}=req('./services/target-identity');
 const {readSellable,classify,selectMixedBasket}=req('./scripts/recette/canonical/m03-prereq');
 const {M01_PRODUCT_REF}=req('./scripts/recette/canonical/scenario-profile');
 const {readRouteAvailability}=req('./scripts/recette/canonical/g5a-negative-branches');
 const {resolveMultiSku}=req('./scripts/recette/canonical/negative-scenarios');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 db.on('error',()=>{});
 const q=async(s,p=[])=>(await db.query(s,p)).rows;
 const attest=async()=>{
  const v=await getHealth('/health/version'),h=await getHealth('/health'),f=await computeDbFingerprint(db);
  const [t]=await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t,f,identity.db_fingerprint);
  check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_CAMPAIGN_TARGET_DRIFT');
 };
 const probe=async(fn)=>{try{return {status:'FOUND',facts:await fn()};}catch(e){return {status:'NOT_READY',reason:clean(e)};}};
 try{
  await db.connect();await attest();
  const result={mode:'LOCAL_46_PREFLIGHT_READ_ONLY',sha:identity.sha,db_fingerprint:identity.db_fingerprint,markets:[],execution_authorized:false,verdict:'NOT_PROVEN'};
  for(const market of ['KM','CM','CG']){
   const route=await probe(()=>readRouteAvailability(db,market));
   const candidates=await probe(async()=>{
    const p=await readSellable(db,market),c=classify(p);
    const importProduct=p.find(x=>x.product_ref===M01_PRODUCT_REF);
    const local=p.filter(x=>x.local_available>=1&&x.product_ref!==M01_PRODUCT_REF);
    let mixed;try{const b=selectMixedBasket(p);mixed={local:b.local.product_ref,imports:b.imports.map(x=>({ref:x.product_ref,source:x.source_key}))};}catch(e){mixed={reason:clean(e)};}
    return {sellable_count:c.sellable_count,import_source_count:c.import_sources.length,M01:{ref:M01_PRODUCT_REF,found:!!importProduct,import_ready:importProduct?.import_ready===true,local_available:importProduct?.local_available??null},M02:{candidates:local.length,first:local[0]?.product_ref||null,available:local[0]?.local_available||0},M03:mixed};
   });
   const variants=await probe(async()=>{const p=await resolveMultiSku(db,market);check(p?.product_ref&&p.skus?.length>=2,'LOCAL_N33_FIXTURE_MISSING');return {ref:p.product_ref,sku_count:p.skus.length};});
   const relayActors=await probe(async()=>q("SELECT count(DISTINCT r.id)::int AS marked_relays,count(DISTINCT u.id)::int AS marked_agents FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN relais r ON r.id=u.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id WHERE u.role='agent_relais' AND m.code=$1",[market]).then(x=>x[0]));
   const negative=await probe(async()=>q(`SELECT
    count(*) FILTER(WHERE p.lifecycle_status='active' AND p.is_active AND e.commercial_exposure='ENABLED' AND NOT EXISTS(SELECT 1 FROM product_market_price_drafts d WHERE d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE') AND EXISTS(SELECT 1 FROM product_skus k WHERE k.product_id=p.id AND k.is_active AND k.stock>0))::int n01,
    count(*) FILTER(WHERE p.lifecycle_status='active' AND p.is_active AND e.commercial_exposure='DISABLED' AND EXISTS(SELECT 1 FROM product_market_price_drafts d WHERE d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE'))::int n02,
    count(*) FILTER(WHERE p.lifecycle_status='candidate' AND NOT EXISTS(SELECT 1 FROM product_skus k WHERE k.product_id=p.id AND k.source='SUPPLIER' AND k.is_active))::int n05_no_active_sku,
    count(*) FILTER(WHERE p.lifecycle_status='candidate' AND EXISTS(SELECT 1 FROM product_skus k WHERE k.product_id=p.id AND k.source='SUPPLIER' AND k.is_active AND k.stock>0 AND (NULLIF(BTRIM(k.supplier_unit_ref),'') IS NULL OR k.supplier_order_identity IS NULL OR jsonb_typeof(k.supplier_order_identity)<>'object' OR k.supplier_order_identity='{}'::jsonb)))::int n05_soi_incomplete
    FROM products p CROSS JOIN markets m LEFT JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id WHERE m.code=$1`,[market]).then(x=>x[0]));
   const qualifiedC04=market==='KM'?await probe(()=>require('./campaign-import-basket').inspectQualifiedC04({db,req,market})):null;
   const syntheticC04=market==='KM'?await probe(()=>require('./c04-fixture-admission').inspect({db,req,env,identity})):null;
   const providerFixtures=await probe(async()=>{
    const [x]=await q(`SELECT
      (SELECT count(*)::int FROM mobile_money_transactions tx JOIN orders o ON o.id=tx.order_id JOIN e2e_test_accounts t ON t.user_id=o.user_id WHERE o.market_id=m.id AND o.simulation_scope='G6-LOCAL' AND tx.external_transaction_id IS NOT NULL AND tx.provider IN ('orange_money','mtn_momo','kartapay')) n10_mobile_marked,
      (SELECT count(*)::int FROM orders o JOIN e2e_test_accounts t ON t.user_id=o.user_id WHERE o.market_id=m.id AND o.simulation_scope='G6-LOCAL' AND o.payment_status='paid' AND o.payment_mode IN ('stripe_eur','paypal_eur') AND (o.stripe_payment_id IS NOT NULL OR o.paypal_capture_id IS NOT NULL)) n26a_existing_capture_rows,
      (SELECT count(*)::int FROM orders o WHERE o.market_id=m.id AND o.simulation_scope='G6-LOCAL' AND EXISTS (SELECT 1 FROM order_item_cost_imputations p WHERE p.order_id=o.id AND p.estimated_business_variable_cost_kmf IS NOT NULL AND p.estimated_fixed_overhead_kmf IS NULL)) n35_snapshot_rows
      FROM markets m WHERE m.code=$1`,[market]);
    check(x,'LOCAL_CAMPAIGN_MARKET_MISSING');return {...x,provider_capture_authorized:false,inventory_only:true};
   });
   result.markets.push({market,route,candidates,variants,relayActors,negative_candidates:negative,qualified_C04:qualifiedC04,synthetic_C04_admission:syntheticC04,provider_and_economic_fixtures:providerFixtures});
   console.log('[INFO] '+market+' — prévol données terminé');
  }
  result.marked_accounts=await q("SELECT u.role::text AS role,count(*)::int AS marked FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id GROUP BY u.role ORDER BY u.role");
  result.n38_isolated_fixture=await probe(()=>require('./campaign-n38-integration').inspect({env,identity}));
  result.n34_source_fixture=await probe(()=>require('./campaign-n34-source').inspectFixture({db,req,env,identity}));
  result.closure=require('./campaign-registry').closureReport();
  result.plan=plan.scenarios.map(s=>({id:s.id,markets:s.markets,profiles:s.profiles.map(p=>({profile:p.profile,adapter:p.adapter,canonical_stage_count:p.stages.length}))}));
  await attest();
  result.limits=['Inventory only; no fixture creation, no credential check, no Chromium execution','FOUND is not scenario PASS; supplier qualification, actor vault and exact branch still required','N03 suspended/route absent cannot be manufactured on shared active markets','N06 price changes and PSP variants require isolated controlled fixtures'];
  return result;
 }finally{await db.end().catch(()=>{});}
}
module.exports={run};
