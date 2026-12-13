/** @komerce-arch-lite
 * @role g6-local-stock-campaign
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Shared fresh local stock path, V44 gestures and independent PostgreSQL proofs, no staging bypass.
 * @impact-areas recette, checkout, relais, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{randomUUID,createHash}=require('node:crypto'),{isDeepStrictEqual:deep}=require('node:util');
const BASE='http://127.0.0.1:3917';
const importBasket=require('./campaign-import-basket');
const checkoutEdge=require('./campaign-checkout-edge');
const relayEdges=require('./campaign-relay-edges');
const STOCK_REFS=Object.freeze({KM:'KPR-000241',CM:'KPR-000166',CG:'KPR-000235'});
const ZERO_REF='E2E-G6-5812-N04-ZERO';
const ZERO_MARKER='G6-LOCAL-SYNTHETIC-5812-N04-ZERO';
function exactLocalPickupOrders(r,order,art,n){
 const o=r?.orders?.[0],u=o?.article_references?.[0];
 return r?.orders?.length===1&&o.id===order.id&&o.reference===order.reference&&o.available===1&&o.scanned===n&&o.article_references?.length===1&&u.article_reference===art.article_reference&&u.article_short_reference===art.article_short_reference&&u.local_unit===true&&u.selected===(n===1);
}
function exactLocalScan(r,order,art){return r?.refused===false&&r.scanned===1&&exactLocalPickupOrders(r,order,art,1);}
function pickActorScope(rows,vault,market){
 const eligible=rows.filter(r=>vault[r.client_email]?.password&&vault[r.agent_email]?.password);
 const unique=new Map(eligible.map(r=>[r.user_id+'|'+r.relais_id+'|'+r.agent_id,r]));
 // Deterministic scope, only if a real marked buyer and relay agent are paired by prior orders.
 const choices=[...unique.values()].sort((a,b)=>(a.client_email+'|'+a.agent_email+'|'+a.relais_id).localeCompare(b.client_email+'|'+b.agent_email+'|'+b.relais_id));
 check(choices.length>0,'LOCAL_STOCK_VAULT_PAIR_MISSING_'+market);
 if(market==='KM'){const known=choices.find(x=>x.client_email==='g6-e2e-60bc319d@komerce.test'&&x.agent_email==='e2emt4sbc7iea41-collect-9249@komerce.test');if(known)return known;}
 return choices[0];
}

const check=(v,c)=>{if(!v)throw Error(c)};
const hash=b=>createHash('sha256').update(b).digest('hex');
const norm=s=>String(s||'').trim().replace(/\s+\d{10,}(?:-[a-z0-9-]+)?$/i,'').toLowerCase();
function safe(e){return /^[A-Z0-9_]+$/.test(String(e?.message||''))?e.message:e?.name==='TimeoutError'?'LOCAL_STOCK_UI_TIMEOUT':'LOCAL_STOCK_EXECUTION_FAILURE';}
function optionSignature(v){return JSON.stringify(Object.entries(v||{}).filter(([,x])=>x!=null).map(([k,x])=>[k,String(x)]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));}
function selectStockSku(rows,units){
 check(Array.isArray(rows)&&rows.length>0,'LOCAL_STOCK_PRODUCT_OR_STOCK_MISSING');
 check(Array.isArray(units),'LOCAL_STOCK_PUBLIC_UNITS_MISSING');
 check(new Set(rows.map(r=>r.product_id)).size===1,'LOCAL_STOCK_PRODUCT_AMBIGUOUS');
 const ready=rows.filter(r=>Number(r.available)>=1&&units.filter(u=>u.sku_id===r.sku_id&&u.stock_status==='AVAILABLE'&&Number(u.available_quantity)>=1&&optionSignature(u.option_values)===optionSignature(r.variant_combo)).length===1);
 check(ready.length>0,'LOCAL_STOCK_NO_PUBLIC_AVAILABLE_SKU');
 const selected=ready[0];
 check(ready.filter(r=>r.sku_id===selected.sku_id).length===1,'LOCAL_STOCK_SELECTED_SKU_AMBIGUOUS');
 return selected;
}
function matchesCheckout(b,f,relay,quote){
 const i=b?.items?.[0];
 return b?.items?.length===1&&i.product_id===f.product_id&&Number(i.quantity)===1&&deep(Object.entries(i.variant_combo||{}).sort(),Object.entries(f.variant_combo||{}).sort())&&b.payment_mode==='cash_relais'&&!b.use_wallet&&(relay===undefined||b.relais_id===relay)&&(quote===undefined||Number(b.expected_total_kmf)===quote);
}
function assertN28State(state,committed){
 check(state?.unit_count===1&&state.order_status===(committed?'collected':'available')&&state.session_status===(committed?'CONSUMED':'OPEN')&&state.scans===(committed?1:0)&&state.collected_units===(committed?1:0),'LOCAL_N28_PG_STATE_DRIFT');
 return true;
}
function projectDashboardTruth(detail,dashboard,scope){
 const o=detail?.order,s=detail?.summary,p=dashboard?.period_definition;
 const numeric=x=>(typeof x==='number'||typeof x==='string'&&x.trim()!=='')&&Number.isFinite(Number(x));
 check(typeof scope==='string'&&scope.trim()&&o?.simulation_scope===scope,'LOCAL_N30_SIMULATION_SCOPE_DRIFT');
 check(o.status==='available'&&o.payment?.status==='paid'&&numeric(o.payment.total_kmf)&&Number(o.payment.total_kmf)>0&&[s?.items,s?.quantity,s?.parcels].every(x=>Number.isSafeInteger(x)&&x>=0)&&s.items===1&&s.quantity===1,'LOCAL_N30_ORDER_360_SHAPE');
 const candidates=Array.isArray(dashboard?.kpis)?dashboard.kpis.filter(k=>k?.key==='ca_encaisse'):[];
 check(candidates.length===1&&numeric(candidates[0].value)&&Number(candidates[0].value)>=0,'LOCAL_N30_COMMERCIAL_KPI_MISSING_OR_AMBIGUOUS');
 check(typeof p?.from==='string'&&typeof p?.to==='string'&&Number.isFinite(Date.parse(p.from))&&Number.isFinite(Date.parse(p.to))&&Date.parse(p.from)<Date.parse(p.to),'LOCAL_N30_KPI_WINDOW_INVALID');
 return {order360:{http:200,status:o.status,payment_status:o.payment.status,total_kmf:o.payment.total_kmf,simulation_scope:scope,items:s.items,quantity:s.quantity,parcels:s.parcels},commerce:{http:200,ca_value:candidates[0].value,from:p.from,to:p.to}};
}
async function admission(args){
 const inputs=args.scenario==='N33'?['LOCAL_STOCK','IMPORT']:[null],legs=[];
 for(const variantMode of inputs){try{const p=await runLeg({...args,env:{...args.env},admissionOnly:true,variantMode});legs.push({variant_mode:variantMode,status:'READY',verdict:p.verdict});}catch(e){legs.push({variant_mode:variantMode,status:'BLOCKED',reason:safe(e)});}}
 return {ready:legs.every(x=>x.status==='READY'),legs};
}
async function run(args){
 if(args.scenario==='N26a'){
  const isolatedN26a=args.retainedIsolatedProof||await require('./campaign-n38-integration').run({env:args.env,identity:args.identity,getHealth:args.getHealth,market:args.market||'KM',profile:'N26a'});
  return runLeg({...args,isolatedN26a});
 }
 if(args.scenario==='N27'){
  const isolatedN27=args.retainedIsolatedProof||await require('./campaign-n38-integration').run({env:args.env,identity:args.identity,getHealth:args.getHealth,market:args.market||'KM',profile:'N27'});
  return runLeg({...args,isolatedN27});
 }
 if(args.scenario==='N38'){
  const isolatedN38=args.retainedIsolatedProof||await require('./campaign-n38-integration').run({env:args.env,identity:args.identity,getHealth:args.getHealth,market:args.market||'KM'});
  return runLeg({...args,isolatedN38});
 }
 if(args.scenario==='N31'){
  // Keep the canonical local-stock available snapshot leg. Reuse F1's independently
  // executed cancellation on the original paid import order, never refund the local
  // snapshot order just to manufacture evidence.
  const local=await runLeg({...args,env:{...args.env}});
  const refund=args.sharedRefundProof||await runLeg({...args,env:{...args.env},scenario:'N39F1',configuration:null,importPrefix:true});
  const proof=require('./campaign-import-final').joinFxRefundProof(local,refund,args.identity,args.market||'KM');
  return {...local,verdict:'LOCAL_N31_DISPLAY_AND_ORIGINAL_REFUND_SNAPSHOT_TECHNICAL_ONLY',refund_proof:proof,refund_leg_sha256:hash(JSON.stringify(refund)),limits:['Fixed KMF/XAF snapshot on paid local order plus original snapshot preserved on paid F1 cancellation; no floating FX or external PSP; two orders distinguished'],full_chain_certified:false};
 }
 if(args.scenario!=='N33')return runLeg(args);
 const ready=await admission(args);check(ready.ready,ready.legs.find(x=>x.status==='BLOCKED')?.reason||'LOCAL_N33_ADMISSION_REQUIRED');
 const local=await runLeg({...args,env:{...args.env},variantMode:'LOCAL_STOCK'});
 // Both legs must return their own real order and independent oracle; never retry a failed leg.
 check(local.verdict==='LOCAL_N33_CHECKOUT_TECHNICAL_ONLY'&&local.variant_mode==='LOCAL_STOCK'&&local.order?.id,'LOCAL_N33_LOCAL_LEG_INCOMPLETE');
 const imported=await runLeg({...args,env:{...args.env},variantMode:'IMPORT'});
 check(imported.verdict==='LOCAL_N33_CHECKOUT_TECHNICAL_ONLY'&&imported.variant_mode==='IMPORT'&&imported.order?.id&&imported.order.id!==local.order.id&&imported.sha===local.sha&&imported.db_fingerprint===local.db_fingerprint,'LOCAL_N33_IMPORT_LEG_INCOMPLETE');
 return {...imported,verdict:'LOCAL_N33_TWO_VARIANT_PATHS_TECHNICAL_ONLY',variant_mode:'BOTH',variant_legs:[local,imported],full_chain_certified:false};
}
async function runLeg({env,identity,getHealth,market='KM',scenario='M02',configuration=null,importPrefix=false,variantMode=null,isolatedN38=null,isolatedN27=null,isolatedN26a=null,admissionOnly=false,inlineRefusals=[],inlineIsolatedN38=null,resumeC04=false,resumeN16=false}){
 const resuming=resumeC04||resumeN16;
 const inline=require('./campaign-inline-refusals');
 check(Array.isArray(inlineRefusals)&&inlineRefusals.every(p=>inline.PROFILES.includes(p))&&new Set(inlineRefusals).size===inlineRefusals.length&&(!inlineRefusals.length||market==='KM'&&!admissionOnly&&(scenario==='M01'&&configuration==='C01'&&importPrefix&&inlineRefusals.every(p=>inline.sourceKey(p)===inline.SOURCE)||['N21','N22'].includes(scenario)&&!importPrefix&&inlineRefusals.every(p=>inline.sourceKeys(p).includes(scenario+'-KM'))||scenario==='N26b'&&!importPrefix&&inlineRefusals.every(p=>p==='N25')||scenario==='N32'&&!importPrefix&&inlineRefusals.every(p=>p==='N30'))),'LOCAL_INLINE_REFUSAL_ADMISSION_SCOPE');
 check(!inlineRefusals.includes('N38')||inline.validIsolatedN38(inlineIsolatedN38,identity,market),'LOCAL_INLINE_N38_ISOLATED_REQUIRED');
 const activeInline=[...inlineRefusals];let inlineRestricted=null;
 const vendorEdge=['N11','N12','N13','N14','N27','N40'].includes(scenario),logisticsEdge=['N15','N16','N17','N18','N19','N20'].includes(scenario),finalEdge=['N35','N36','N37','N38'].includes(scenario),cancelEdge=['N39F1','N39F2','N39F3'].includes(scenario),importEdge=vendorEdge||logisticsEdge||finalEdge||cancelEdge;
 const relayV2=['N21','N22','N23','N24','N29'].includes(scenario),crossMarket=scenario==='N32',savEdge=['N25','N26b'].includes(scenario);
 const c04=importPrefix===true&&scenario==='M06'&&market==='KM'&&configuration==='C04';
 const MARKET=market,mixed=importPrefix===true&&scenario==='M03'&&market==='KM'&&configuration==='C05',importing=importPrefix===true&&(scenario==='M01'||mixed||importEdge||c04),REF=importing&&!mixed?'KPR-000165':STOCK_REFS[MARKET];check(STOCK_REFS[MARKET]&&(['M02','N04','N06','N28','N30','N31','N09','N07','N08','N33','N10','N26a'].includes(scenario)||relayV2||crossMarket||savEdge||mixed||c04||importing&&(['C01','C02','C03'].includes(configuration)||importEdge&&configuration===null)),'LOCAL_STOCK_PROFILE_INVALID');
 const edge=['N07','N08','N33'].includes(scenario),multi= scenario==='N33',stockEdge=scenario==='N04',priceEdge=scenario==='N06',importVariant=multi&&variantMode==='IMPORT';
 check(!variantMode||multi&&['LOCAL_STOCK','IMPORT'].includes(variantMode),'LOCAL_N33_VARIANT_MODE_INVALID');
 const root=env.KOMERCE_RECIPE_RUNTIME,cache=env.KOMERCE_RECIPE_CACHE,chrome=env.KOMERCE_RECIPE_CHROME;
 check([root,cache,chrome].every(x=>typeof x==='string'&&path.isAbsolute(x)),'LOCAL_STOCK_CONFIG_INVALID');
 const defaults=JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'null');delete env.KOMERCE_RECIPE_ACCOUNTS;
 const extras=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');delete env.KOMERCE_RECIPE_MARKET_VAULT;
 const vault=Object.assign(Object.create(null),extras);
 for(const a of Object.values(defaults||{}))if(a?.email&&a.password)vault[a.email]=a;
 const accounts={};
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg'),{chromium}=req('playwright');
 const {computeDbFingerprint}=req('./services/target-identity'),refs=req('./services/order-reference-v2');
 const {humanGoto,humanFill,humanClick,humanCheck,humanSelect,humanPress,humanDoubleClickOnce}=req('./scripts/recette/canonical/actors/human-gestures');
 const {v44CashAction}=require('../canonical/actors/v44-relay-cash');
 const oracles=req('./scripts/recette/canonical/local-stock-oracles');
 const mixedOracle=mixed?req('./scripts/recette/canonical/m03-oracles'):null;
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 db.on('error',()=>{});
 const q=async(s,p=[])=>(await db.query(s,p)).rows;
 const lock=path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json');
 check(!resumeC04||c04&&!admissionOnly&&!inlineRefusals.length,'LOCAL_C04_RESUME_SCOPE');
 check(!resumeN16||!resumeC04&&scenario==='N16'&&market==='KM'&&importPrefix&&!admissionOnly&&!inlineRefusals.length,'LOCAL_N16_RESUME_SCOPE');
 check(resuming?fs.existsSync(lock):admissionOnly||!fs.existsSync(lock),'LOCAL_M02_PREVIOUS_INTENT_RECONCILE_FIRST');
 const marker=resuming?JSON.parse(fs.readFileSync(lock,'utf8')):null;
 if(marker)check(/^[a-f0-9-]{36}$/.test(marker.run_id)&&marker.sha===identity.sha&&marker.db_fingerprint===identity.db_fingerprint&&path.resolve(marker.report)===path.join(cache,'g6-local-'+scenario+'-'+marker.run_id,'journey.json'),'LOCAL_C04_RESUME_MARKER');
 const runId=marker?.run_id||randomUUID(),out=path.join(cache,(admissionOnly?'g6-admission-':'g6-local-')+scenario+'-'+runId);
 if(!marker)fs.mkdirSync(out);const report=marker?JSON.parse(fs.readFileSync(marker.report,'utf8')):{schema:'G6_LOCAL_STOCK_V1',scenario_id:scenario,market:MARKET,run_id:runId,sha:identity.sha,db_fingerprint:identity.db_fingerprint,environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_effects:false,steps:[],writes:[],verdict:'NOT_PROVEN',...(multi?{variant_mode:variantMode}:{})};
 let resumeReady=!resuming;
 const save=()=>{if(resumeReady)fs.writeFileSync(path.join(out,'journey.json'),JSON.stringify(report,null,2));};
 const journal=require('./recipe-journal'),{graphFor}=require('../canonical/stage-registry');
 const context={contract:'G6-LOCAL-CANONICAL-v2',cell_key:c04?'M06-C04-KM':['N26a','N26b'].includes(scenario)?'N26-'+scenario+'-'+MARKET:cancelEdge?'N39-'+scenario+'-'+MARKET:importEdge?scenario+'-'+MARKET:mixed?'M03-C05-KM':importing?[(MARKET==='KM'?'M01':MARKET==='CM'?'M04':'M05'),configuration,MARKET].join('-'):scenario+'-'+MARKET,scenario_id:scenario,market:MARKET,run_id:runId,sha:identity.sha,db_fingerprint:identity.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
 const journalDir=path.join(out,'journal'),evidenceDir=path.join(out,'evidence');
 if(!resuming){if(!stockEdge&&!priceEdge)journal.create(journalDir,context);fs.mkdirSync(evidenceDir);}
 let browser,order,phase='PREFLIGHT',fixture,scope,lockHeld=resuming,intent=null,basket=null,secondOrder=null,foreignOrder=null,foreignArticle=null,heldCustoms=null,zeroStock=null,n04Baseline=null;
 const retained=resuming?require(resumeN16?'./campaign-n16-resume':'./campaign-c04-resume').verify({report,marker,context,journal,dir:out,identity}):null;
 const hubOverlay=env.KOMERCE_RECIPE_HUB_OVERLAY_SHA256||null;
 check(!hubOverlay||(resumeC04&&retained?.stage==='M06_SHIPMENT_HANDOVER'||resumeN16&&retained?.stage==='HUB_KOMBOX_DIRECT')&&/^[a-f0-9]{64}$/.test(hubOverlay),'LOCAL_KOMBOX_OVERLAY_SCOPE');
 const qrOverlay=env.KOMERCE_RECIPE_HUB_QR_OVERLAY_SHA256||null;
 check(!qrOverlay||hubOverlay&&/^[a-f0-9]{64}$/.test(qrOverlay),'LOCAL_KOMBOX_QR_OVERLAY_SCOPE');
 const overlayProof=hubOverlay?{base_sha:identity.sha,fix_sha:'414ed7ce72d1c44c4b4e1adb1ab098738f32e74d',previous_fix_sha:'9c2a127c9ddcb48859795c5e98aa0f854f69d1ba',asset:'/dashboards/v43/hub/v42-adapter.js',sha256:hubOverlay,...(qrOverlay?{qr_fix:{fix_sha:'f012165cb057a840c74b7b7dd2977a2371ea06f5',asset:'/dashboards/v44/bridge/hub.js',sha256:qrOverlay}}:{})}:null;
 if(retained){order=report.order;intent=retained.pending;phase=retained.stage;}
 const matches=(b,relay,quote,partial=false)=>(importing||multi)?importBasket.matchesBasket(b,basket,relay,quote,{partial}):matchesCheckout(b,fixture,relay,quote);
 const stageId=id=>c04?({HUB_SHIPMENT:'M06_SHIPMENT_HANDOVER',FORWARDER:'M06_FORWARDER',CUSTOMS:'M06_CUSTOMS',RELAY_RECEIPT:'M06_RELAY_RECEIPT',CLIENT_PICKUP:'M06_CLIENT_PICKUP'}[id]||id):id;
 const stage=(raw)=>{const id=stageId(raw);phase=id;if(!(retained?.stage===id&&intent?.stage_id===id&&['HUB_COMMITMENT','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_SAV_ORACLE','HUB_KOMBOX_DIRECT'].includes(id)))intent=journal.prepare(journalDir,context,id);console.log('[RUNNING] '+id);};
 const pass=(raw,proof)=>{const id=stageId(raw);
  check(intent?.stage_id===id&&order?.id&&order.reference,'LOCAL_STOCK_STAGE_PROOF_SCOPE');
  if(overlayProof)proof={...proof,runtime_overlay:overlayProof};
  const data={context,stage_id:id,order,proof,external_effects:false,full_chain_certified:false};
  const bytes=Buffer.from(JSON.stringify(data,null,2)),digest=hash(bytes),file=path.join(evidenceDir,id+'.json');
  const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const state=journal.recordReadback(journalDir,context,{stage_id:id,intent_id:intent.intent_id,order:{order_id:order.id,order_reference:order.reference},evidence_sha256:digest});
  intent=null;report.steps.push({id,state:'PASS',proof,evidence_sha256:digest});save();
  console.log('[VERT] '+state.completed.length+'/'+graphFor(scenario).order.length+' '+id);
 };
 const assertFinished=()=>{const state=journal.inspect(journalDir,context);check(!state.pending&&state.next_stage===null&&state.completed.length===graphFor(scenario).order.length,'LOCAL_STOCK_JOURNEY_INCOMPLETE');};
 const attest=async()=>{
  const v=await getHealth('/health/version'),h=await getHealth('/health'),f=await computeDbFingerprint(db);
  if(importing||priceEdge||importVariant||['N10','N30'].includes(scenario))check(v.flags?.local_recipe_configured===true,'LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
  if(c04){require('./c04-qualified-fixtures').configuredSkuIds(env);check(v.flags?.local_recipe_configured===true,'LOCAL_C04_LOCAL_SCOPE_REQUIRED');}
  const [t]=await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t,f,identity.db_fingerprint);
  check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_STOCK_TARGET_DRIFT');return v;
 };
 const persistIntent=(key,endpoint)=>{
  if(!lockHeld){fs.writeFileSync(lock,JSON.stringify({run_id:runId,report:path.join(out,'journey.json'),sha:identity.sha,db_fingerprint:identity.db_fingerprint}),{flag:'wx'});lockHeld=true;}
  const fd=fs.openSync(path.join(out,'writes.jsonl'),'a');
  try{fs.writeFileSync(fd,JSON.stringify({key,endpoint,time:new Date().toISOString()})+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  report.writes.push({key,endpoint,state:'SENT'});save();
 };
 const shot=async(actor,name)=>{const file=path.join(out,name+'.png');await actor.page.screenshot({path:file,animations:'disabled',timeout:10000});return hash(fs.readFileSync(file));};
 async function actor(role){
  const ac=accounts[role],ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
  const o={ctx,page:null,ticket:null,blocked:[],quote:null};let login=true;
  await ctx.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(await require('./m06-synthetic-media').fulfillSyntheticMedia(route))return;
   if(u.origin!==BASE)return route.abort();
   if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
   let b;try{b=r.postDataJSON()}catch{}
   if(login&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&b?.email===ac.email&&b.password===ac.password){login=false;return route.continue();}
   if(!login&&role==='client'&&phase==='BUYER'&&r.method()==='POST'&&u.pathname==='/api/orders/preview'&&matches(b,undefined,undefined,true))return route.continue();
   const t=o.ticket;
   if(t&&t.count<(t.max||1)&&r.method()==='POST'&&u.pathname===t.endpoint&&!u.search&&t.validate(b,r)){
    try{persistIntent(t.max===2?t.key+'-'+(t.count+1):t.key,t.endpoint);}catch(e){o.blocked.push({path:u.pathname,reason:'journal'});return route.abort();}
    t.count++;
    if(t.fault){
     check(scenario==='N28'&&role==='relay'&&/^\/api\/pickup\/client-session\/[a-f0-9-]{36}\/confirm$/.test(t.endpoint)&&t.count===1&&deep(b,{}),'LOCAL_N28_FAULT_SCOPE');
     const w=report.writes.at(-1);
     if(t.fault==='HTTP500'){
      w.state='SIMULATED_NO_SERVER_REQUEST';w.http=500;save();
      return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'Erreur serveur simulée'})});
     }
     if(t.fault==='RESPONSE_LOST'){
      try{
       const res=await route.fetch({maxRedirects:0,maxRetries:0,timeout:30000});
       t.serverHttp=res.status();w.state='SERVER_RESPONSE_LOST_TO_UI';w.http=t.serverHttp;save();
       const payload=await res.json().catch(()=>null);
       t.serverConfirmed=t.serverHttp===200&&payload?.success===true&&payload.orders?.length===1&&payload.orders[0].order_id===order.id&&payload.orders[0].units===1&&payload.orders[0].order_status==='collected';
      }catch{t.serverConfirmed=false;w.state='SERVER_RESULT_UNCERTAIN';save();}
      return route.abort('connectionreset');
     }
     throw Error('LOCAL_N28_UNKNOWN_FAULT');
    }
    return route.continue();
   }
   o.blocked.push({method:r.method(),path:u.pathname});return route.abort();
  });
  const page=o.page=await ctx.newPage();page.setDefaultTimeout(20000);
  page.on('response',async r=>{try{if(role==='client'&&phase==='BUYER'&&r.url()===BASE+'/api/orders/preview'&&r.request().method()==='POST'&&r.ok()&&matches(r.request().postDataJSON(),scope.relais_id)){o.quote=await r.json();if(stockEdge)o.quoteBody=r.request().postDataJSON();}}catch{}});
  await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent(['client','client2'].includes(role)?'/boutique/?market='+MARKET:'/admin'));
  await humanFill(null,page.locator('#email'),ac.email);await humanFill(null,page.locator('#password'),ac.password);
  const p=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
  await humanClick(null,page.locator('#btn-submit'));check((await p).status()===200&&!login,'LOCAL_STOCK_LOGIN_FAILED');
  await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
  const me=await page.request.get('/api/auth/me'),data=await me.json();o.identity=data.user||data;
  check(me.ok()&&o.identity.email===ac.email&&o.identity.role===(['client','client2'].includes(role)?'client':['relay','foreign','agent2'].includes(role)?'agent_relais':role==='forwarder'?'agent_transitaire':role==='admin'?'admin':role==='pricing'?'market_operator':'agent_hub')&&(role==='client'?o.identity.id===scope.user_id:role==='relay'?o.identity.id===scope.agent_id:ac.id===o.identity.id),'LOCAL_STOCK_ACTOR_DRIFT');
  if(['foreign','agent2'].includes(role))check(o.identity.relais_id===ac.relais_id,'LOCAL_RELAY_EDGE_ACTOR_RELAY_DRIFT');
  return o;
 }
 async function post(a,key,endpoint,validate,gesture,statuses){
  await attest();check(!a.ticket&&a.blocked.length===0,'LOCAL_STOCK_WRITE_SCOPE_DRIFT');
  const t={key,endpoint,validate,count:0};a.ticket=t;
  try{
   console.log('[RUNNING] '+key);
   const [r]=await Promise.all([a.page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='POST',{timeout:35000}),gesture()]);
   check(t.count===1&&statuses.includes(r.status())&&a.blocked.length===0,'LOCAL_STOCK_HTTP_'+r.status());
   report.writes.at(-1).state='HTTP_ACK';report.writes.at(-1).http=r.status();save();
   console.log('[PASS] HTTP '+r.status()+' / '+key);
   return await r.json();
  }finally{a.ticket=null;}
 }
 async function orderRead(){
  const rows=await q("SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.payment_mode::text,o.total_kmf,o.simulation_scope,o.reference_v2_unit_count,m.code AS market,i.id item_id,i.product_id,i.sku_id,i.quantity,i.fulfillment_source::text,(SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) cash_count,(SELECT count(*)::int FROM cash_confirmation_controls c WHERE c.order_id=o.id AND c.state='CONFIRMED') control_count FROM orders o JOIN markets m ON m.id=o.market_id JOIN order_items i ON i.order_id=o.id WHERE o.id=$1 AND o.reference=$2",[order.id,order.reference]);
  if(multi){importBasket.assertBasketOrder(rows,basket);const o=rows[0];check(rows.every(r=>r.id===order.id&&r.reference===order.reference&&r.user_id===scope.user_id&&r.relais_id===scope.relais_id&&r.market===MARKET&&r.payment_mode==='cash_relais'&&(!importVariant||r.simulation_scope==='G6-LOCAL')&&Number(r.reference_v2_unit_count)===2)&&refs.isOrderReference(o.reference),'LOCAL_N33_ORDER_SCOPE');return o;}
  if(importing){importBasket.assertBasketOrder(rows,basket);const o=rows[0];check(rows.every(r=>r.id===order.id&&r.reference===order.reference&&r.user_id===scope.user_id&&r.relais_id===scope.relais_id&&r.market===MARKET&&r.payment_mode==='cash_relais'&&r.simulation_scope==='G6-LOCAL'&&Number(r.reference_v2_unit_count)===basket.reduce((n,b)=>n+b.quantity,0))&&refs.isOrderReference(o.reference),'LOCAL_IMPORT_ORDER_SCOPE');return o;}
  check(rows.length===1,'LOCAL_STOCK_ORDER_NOT_UNIQUE');const o=rows[0];
  check(o.user_id===scope.user_id&&o.relais_id===scope.relais_id&&o.market===MARKET&&o.payment_mode==='cash_relais'&&o.product_id===fixture.product_id&&o.sku_id===fixture.sku_id&&Number(o.quantity)===1&&o.fulfillment_source==='LOCAL_STOCK'&&Number(o.reference_v2_unit_count)===1&&refs.isOrderReference(o.reference),'LOCAL_STOCK_ORDER_DRIFT');
  return o;
 }
 async function waitRefresh(frame,previous){
  await previous.waitForElementState('hidden',{timeout:30000});
  await frame.locator('#toast').filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:30000});
 }
 async function uiPost(a,frame,button,key,endpoint,body,statuses=[200]){
  await button.waitFor({state:'visible',timeout:25000});check(await button.count()===1&&await button.isEnabled(),'LOCAL_STOCK_ACTION_NOT_READY');
  const old=await button.elementHandle();check(old,'LOCAL_STOCK_ACTION_HANDLE');
  try{const response=await post(a,key,endpoint,b=>deep(b,body),()=>humanClick(a.page,button),statuses);await waitRefresh(frame,old);return response;}finally{await old.dispose().catch(()=>{});}
 }
 try{
  save();await db.connect();const version=await attest();
  const allowed=String(env.KOMERCE_RECIPE_BUYER_IDS||'').split(',').filter(Boolean);
  if(version.flags?.local_recipe_configured===true)check(allowed.length>0&&allowed.every(x=>/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)),'LOCAL_RECIPE_BUYER_SCOPE_REQUIRED');
  const allPairs=await q(`SELECT DISTINCT o.user_id,o.relais_id,r.name AS relay_name,a.id agent_id,u.email client_email,a.email agent_email
    FROM orders o JOIN users u ON u.id=o.user_id AND u.role='client' JOIN e2e_test_accounts t ON t.user_id=u.id
    JOIN relais r ON r.id=o.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id AND m.code=$1
    JOIN users a ON a.relais_id=r.id AND a.role='agent_relais' JOIN e2e_test_accounts at ON at.user_id=a.id
    WHERE u.email=ANY($2::text[]) AND a.email=ANY($2::text[])
    AND NOT EXISTS (SELECT 1 FROM pickup_client_sessions s WHERE s.user_id=u.id AND s.relais_id=r.id AND s.status IN ('OPEN','ISSUED'))
    AND NOT EXISTS (SELECT 1 FROM orders pending WHERE pending.user_id=u.id AND pending.relais_id=r.id AND pending.payment_status='paid' AND pending.status='available')
    ORDER BY u.email,a.email,o.relais_id`,[MARKET,Object.keys(vault)]);
  const accountsPg=version.flags?.local_recipe_configured===true?allPairs.filter(x=>allowed.includes(x.user_id)&&/@komerce\.test$/i.test(x.client_email)):allPairs;
  let eligiblePairs=accountsPg;
  if(relayV2||crossMarket){
   const marked=await q("SELECT u.id,u.email,u.relais_id,m.code market FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN relais r ON r.id=u.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id WHERE u.role='agent_relais' AND u.email=ANY($1::text[]) AND lower(u.email) LIKE '%@komerce.test' ORDER BY u.email",[Object.keys(vault)]);
   const recent=await q("SELECT agent_id,count(*)::int n FROM pickup_collect_failures WHERE created_at>now()-interval '15 minutes' GROUP BY agent_id");
   const clean=id=>!recent.some(r=>r.agent_id===id&&r.n>0);
   const second=scenario==='N22'?await q(`SELECT o.id,o.reference,o.user_id,o.relais_id,u.email client_email,r.name relay_name,ord.ordinal
    FROM orders o JOIN users u ON u.id=o.user_id AND u.role='client' JOIN e2e_test_accounts t ON t.user_id=u.id
    JOIN relais r ON r.id=o.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id AND m.code=$1
    JOIN order_reference_unit_receipts ord ON ord.order_id=o.id AND ord.local_scan_id IS NOT NULL AND ord.shipment_receipt_id IS NULL
    WHERE o.payment_status='paid' AND o.status='available' AND o.simulation_scope IS NOT NULL
    AND o.reference_v2_unit_count=1 AND u.email=ANY($2::text[]) AND lower(u.email) LIKE '%@komerce.test'
    AND NOT EXISTS (SELECT 1 FROM pickup_client_sessions s WHERE s.user_id=o.user_id AND s.relais_id=o.relais_id AND s.status IN ('OPEN','ISSUED'))
    AND NOT EXISTS (SELECT 1 FROM orders p WHERE p.user_id=o.user_id AND p.relais_id=o.relais_id AND p.id<>o.id AND p.payment_status='paid' AND p.status='available')
    ORDER BY o.id`,[MARKET,Object.keys(vault)]):[];
   const secondFor=x=>second.find(b=>b.user_id!==x.user_id&&b.relais_id!==x.relais_id&&refs.isOrderReference(b.reference)&&marked.some(m=>m.relais_id===b.relais_id&&m.market===MARKET&&clean(m.id)));
   eligiblePairs=accountsPg.filter(x=>marked.some(m=>m.id===x.agent_id)&&clean(x.agent_id)&&((scenario==='N21'||scenario==='N24')?marked.some(m=>m.id!==x.agent_id&&m.market===MARKET&&clean(m.id)&&(scenario==='N21'?m.relais_id!==x.relais_id:m.relais_id===x.relais_id)):true)&& (scenario!=='N22'||secondFor(x)));
   if(scenario==='N22')check(eligiblePairs.length>0,'LOCAL_N22_PREREQ_SECOND_AVAILABLE_MARKED_ORDER');
   scope=pickActorScope(eligiblePairs,vault,MARKET);
   if(['N21','N22','N24'].includes(scenario)){
    if(scenario==='N22'){secondOrder=secondFor(scope);check(secondOrder,'LOCAL_N22_SECOND_ORDER_REQUIRED');accounts.client2={...vault[secondOrder.client_email],id:secondOrder.user_id};}
    const other=marked.find(m=>m.id!==scope.agent_id&&m.market===MARKET&&clean(m.id)&&(scenario==='N22'?m.relais_id===secondOrder.relais_id:scenario==='N21'?m.relais_id!==scope.relais_id:m.relais_id===scope.relais_id));
    check(other,'LOCAL_RELAY_EDGE_SECOND_AGENT_REQUIRED');accounts[scenario==='N24'?'agent2':'foreign']={...vault[other.email],id:other.id,relais_id:other.relais_id};
   }
   if(crossMarket){
    const foreign=await q(`SELECT DISTINCT o.id,o.reference,o.user_id,o.market_id,po.id po_id,pl.product_sku_id sku_id,m.code market_code
      FROM orders o JOIN e2e_test_accounts t ON t.user_id=o.user_id JOIN markets m ON m.id=o.market_id
      JOIN order_items oi ON oi.order_id=o.id JOIN purchase_lines pl ON pl.order_item_id=oi.id AND pl.cancelled_at IS NULL
      JOIN purchase_orders po ON po.id=pl.purchase_order_id AND po.status NOT IN ('draft','cancelled')
      WHERE m.code<>$1 AND o.user_id<>$2 AND o.simulation_scope IS NOT NULL AND pl.product_sku_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM v_purchase_line_market v WHERE v.purchase_order_id=po.id AND v.market_id=o.market_id AND NOT v.cancelled)
      ORDER BY o.id,o.reference,o.user_id,o.market_id,po.id,pl.product_sku_id,m.code`,[MARKET,scope.user_id]);
    foreignOrder=foreign[0];check(foreignOrder,'LOCAL_N32_PREREQ_MARKED_FOREIGN_PO');
    const hubs=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='agent_hub' AND u.email=ANY($1::text[]) ORDER BY u.email",[Object.keys(vault)]);
    const [ownMarket]=await q('SELECT id FROM markets WHERE code=$1',[MARKET]);
    const {listAuthorizedMarketsForCapability}=req('./services/market-delegation-service');
    for(const hub of hubs){
     const grants=await listAuthorizedMarketsForCapability(db,{userId:hub.id,requiredCapability:'operations.read'});
     if(grants.length===1&&grants[0].market_id===ownMarket.id){accounts.hub={...vault[hub.email],id:hub.id};break;}
    }
    check(accounts.hub,'LOCAL_N32_PREREQ_RESTRICTED_HUB');
   }
  }else scope=pickActorScope(resuming?eligiblePairs.filter(x=>['user_id','relais_id','agent_id'].every(k=>x[k]===report.actor_scope[k])):eligiblePairs,vault,MARKET);
  accounts.client=vault[scope.client_email];accounts.relay=vault[scope.agent_email];
  if(savEdge){
   check(/@komerce\.test$/i.test(scope.client_email)&&/@komerce\.test$/i.test(scope.agent_email),'LOCAL_SAV_MARKED_ACTORS_REQUIRED');
   if(scenario==='N26b'){
    const admins=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='admin' AND u.email=ANY($1::text[]) ORDER BY u.email",[Object.keys(vault)]);
    const admin=admins.find(x=>vault[x.email]?.password);
    check(admin,'LOCAL_N26B_PREREQ_MARKED_ADMIN');accounts.admin={...vault[admin.email],id:admin.id};
   }
  }
  if(scenario==='N30'||scenario==='N26a'||activeInline.includes('N30')){
   const admins=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='admin' AND u.email=ANY($1::text[]) ORDER BY u.email",[Object.keys(vault)]);
   const admin=admins.find(x=>vault[x.email]?.password&&x.id!==scope.user_id&&x.id!==scope.agent_id);
   if(activeInline.includes('N30')&&(!admin||version.flags?.local_recipe_configured!==true)){activeInline.splice(activeInline.indexOf('N30'),1);(report.inline_skipped??={}).N30='LOCAL_N30_PREREQ_MARKED_ADMIN_OR_RUNTIME';save();}
   else{check(admin,'LOCAL_'+scenario.toUpperCase()+'_PREREQ_MARKED_ADMIN');accounts.admin={...vault[admin.email],id:admin.id};}
  }
  if(scenario==='N37'){
   const foreign=await q("SELECT u.id,u.email,u.relais_id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN relais r ON r.id=u.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id WHERE u.role='agent_relais' AND m.code<>$1 AND u.email=ANY($2::text[]) ORDER BY u.email",[MARKET,Object.keys(vault)]);
   const other=foreign.find(x=>vault[x.email]?.password&&x.id!==scope.agent_id&&x.id!==scope.user_id);
   check(other,'LOCAL_N37_PREREQ_MARKED_OTHER_MARKET_RELAY');accounts.foreign={...vault[other.email],id:other.id,relais_id:other.relais_id};
  }
  if(priceEdge){
   const operators=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='market_operator' AND lower(u.email) LIKE '%@komerce.test' AND u.email=ANY($1::text[]) ORDER BY u.email",[Object.keys(vault)]);
   const {listAuthorizedMarketsForCapability}=req('./services/market-delegation-service');
   for(const candidate of operators){
    if(!vault[candidate.email]?.password||candidate.id===scope.user_id||candidate.id===scope.agent_id)continue;
    let valid=true;for(const capability of ['pricing.read','pricing.decide','pricing.activate','catalog.expose']){
     const grants=await listAuthorizedMarketsForCapability(db,{userId:candidate.id,requiredCapability:capability});
     if(!grants.some(g=>g.market_code===MARKET)){valid=false;break;}
    }
    if(valid){accounts.pricing={...vault[candidate.email],id:candidate.id};break;}
   }
   check(accounts.pricing,'LOCAL_N06_PREREQ_MARKED_MARKET_PRICE_OPERATOR');
  }
  report.actor_scope={user_id:scope.user_id,relais_id:scope.relais_id,agent_id:scope.agent_id};save();
  if(scenario==='N10')await require('./campaign-import-final').readN10Fixture(db,MARKET);
  if(importing){
   // A previous unfinished M02 writer remains an absolute block for this
   // shared market/account engine; do not create a replacement order.
   check((await q("SELECT 1 FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[scope.user_id,scope.relais_id])).length===0,'LOCAL_IMPORT_ACTIVE_PICKUP_SESSION');
   if(c04){
    const fixtureService=require('./c04-qualified-fixtures'),units=await fixtureService.readTriplet(db,env);
    check((await q("SELECT 1 FROM orders WHERE user_id=$1 AND relais_id=$2 AND status='available' AND payment_status='paid'",[scope.user_id,scope.relais_id])).length===0,'LOCAL_C04_OTHER_AVAILABLE_ORDER');
    check((await q("SELECT 1 FROM orders o JOIN order_items i ON i.order_id=o.id WHERE i.sku_id=ANY($1::uuid[]) AND o.status NOT IN ('cancelled','collected') AND ($2::uuid IS NULL OR o.id<>$2::uuid) LIMIT 1",[units.map(u=>u.sku_id),resumeC04?order.id:null])).length===0,'LOCAL_C04_EXISTING_ORDER_RECONCILE_FIRST');
    basket=[];
    for(const u of units){
     const response=await fetch(BASE+'/api/products/'+u.product_id+'/detail?market=KM',{redirect:'error'});check(response.ok,'LOCAL_C04_PUBLIC_DETAIL_HTTP');
     const detail=await response.json(),available=detail.sellable_units?.filter(x=>x.sku_id===u.sku_id&&x.stock_status==='AVAILABLE'&&Number(x.available_quantity)>=2&&optionSignature(x.option_values)===optionSignature(u.variant_combo));
     check(available?.length===1,'LOCAL_C04_PUBLIC_UNIT_OR_STOCK_BUFFER');
     basket.push({product_id:u.product_id,product_ref:u.product_ref,name:u.name,sku_id:u.sku_id,variant_combo:u.variant_combo,supplier_id:u.supplier_id,supplier_name:u.supplier_name,supplier_platform:u.supplier_platform,supplier_unit_ref:u.supplier_unit_ref,unit_price:u.market_price,supplier_unit_price:Number(u.unit_price),supplier_currency:u.currency,quantity:1,available:Number(available[0].available_quantity),fulfillment_source:'IMPORT'});
    }
    check(basket.length===3&&new Set(basket.map(x=>x.supplier_id)).size===3,'LOCAL_C04_EXACT_BASKET');
    if(resumeC04){const shape=b=>b.map(({available,...rest})=>rest).sort((a,b)=>a.sku_id.localeCompare(b.sku_id));check(deep(shape(basket),shape(report.basket)),'LOCAL_C04_RESUME_BASKET_DRIFT');basket=report.basket;}
   }else if(resumeN16){basket=report.basket;check(Array.isArray(basket)&&basket.length===1&&basket[0].fulfillment_source==='IMPORT','LOCAL_N16_RESUME_BASKET');}else{basket=await importBasket.resolveImportBasket({db,req,market:MARKET,config:importEdge?'C01':configuration,quantity:['N15','N20'].includes(scenario)?2:1,getDetail:async id=>{const response=await fetch(BASE+'/api/products/'+id+'/detail?market='+MARKET,{redirect:'error'});check(response.ok,'LOCAL_IMPORT_PUBLIC_DETAIL_HTTP');return response.json();}});}
   if(scenario==='N15'){
    const rows=await q(`SELECT a.id allocation_id,a.order_id,u.id receipt_unit_id,l.id label_id,l.qr_value,o.relais_id
      FROM hub_purchase_allocations a JOIN orders o ON o.id=a.order_id
      JOIN e2e_test_accounts t ON t.user_id=o.user_id JOIN markets m ON m.id=o.market_id
      JOIN hub_physical_unit_placements p ON p.allocation_id=a.id AND p.operation_type='RECEIVE' AND p.removed_at IS NULL
      JOIN hub_physical_units u ON u.id=p.physical_unit_id
      JOIN hub_scan_labels l ON l.allocation_id=a.id AND l.target_type='ARTICLE'
      WHERE o.simulation_scope='G6-LOCAL' AND o.payment_status='paid' AND o.relais_id<>$1 AND m.code=$2
      AND u.state IN ('RECEIVED','QUALITY_CHECKED')
      AND NOT EXISTS (SELECT 1 FROM hub_scan_label_box_scans x WHERE x.label_id=l.id AND x.removed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM hub_box_effective_placements x WHERE x.allocation_id=a.id)
      ORDER BY a.id,l.id`,[scope.relais_id,MARKET]);
    foreignArticle=rows.find(x=>/^KQ1_[A-F0-9]{32}$/.test(x.qr_value||''));check(foreignArticle,'LOCAL_N15_PREREQ_MARKED_OTHER_RELAY_RECEIVED_LABEL');
   }
   if(scenario==='N17'||activeInline.includes('N17')){
    const rows=await q(`SELECT DISTINCT c.id,c.reference FROM customs_shipments c JOIN markets m ON m.id=c.market_id
      JOIN customs_shipment_holds h ON h.shipment_id=c.id AND h.status='held'
      JOIN international_shipments s ON s.customs_shipment_id=c.id
      JOIN international_shipment_hub_units hu ON hu.shipment_id=s.id
      JOIN hub_box_effective_placements p ON p.box_unit_id=hu.physical_unit_id
      JOIN hub_purchase_allocations a ON a.id=p.allocation_id JOIN orders o ON o.id=a.order_id
      JOIN e2e_test_accounts t ON t.user_id=o.user_id
      WHERE m.code=$1 AND o.simulation_scope='G6-LOCAL'
      AND NOT EXISTS (SELECT 1 FROM international_shipments sx JOIN international_shipment_hub_units hx ON hx.shipment_id=sx.id JOIN hub_box_effective_placements px ON px.box_unit_id=hx.physical_unit_id JOIN hub_purchase_allocations ax ON ax.id=px.allocation_id JOIN orders ox ON ox.id=ax.order_id WHERE sx.customs_shipment_id=c.id AND ox.simulation_scope IS DISTINCT FROM 'G6-LOCAL')
      ORDER BY c.id`,[MARKET]);
    heldCustoms=rows.find(x=>/^[A-Za-z0-9_-]+$/.test(x.reference||''));
    if(scenario==='N17')check(heldCustoms,'LOCAL_N17_PREREQ_MARKED_HELD_CUSTOMS');
    else if(!heldCustoms){activeInline.splice(activeInline.indexOf('N17'),1);(report.inline_skipped??={}).N17='LOCAL_N17_PREREQ_MARKED_HELD_CUSTOMS';save();}
   }
   const directors=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='agent_hub' AND u.email=$1",[defaults?.director?.email]);
   check(directors.length===1&&defaults.director.password,'LOCAL_IMPORT_DIRECTOR_MARKED_REQUIRED');accounts.director={...defaults.director,id:directors[0].id};
   if(c04||scenario==='N16'||scenario==='N12'||activeInline.includes('N12')){
    const restricted=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='agent_hub' AND u.email=$1",[defaults?.hub?.email]);
    const valid=restricted.length===1&&defaults?.hub?.password&&restricted[0].id!==directors[0].id;
    if(c04||scenario==='N16')check(valid,'LOCAL_PACKING_AGENT_MARKED_REQUIRED');
    if(scenario==='N12')check(valid,'LOCAL_N12_PREREQ_MISSING_RESTRICTED_HUB');
    if(valid)accounts.hub={...defaults.hub,id:restricted[0].id};else if(activeInline.includes('N12')){activeInline.splice(activeInline.indexOf('N12'),1);(report.inline_skipped??={}).N12='LOCAL_N12_PREREQ_MISSING_RESTRICTED_HUB';save();}
   }
   if(scenario==='N27'){
    const admins=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='admin' AND u.email=ANY($1::text[]) ORDER BY u.email",[Object.keys(vault)]);
    const chosen=admins.find(x=>vault[x.email]?.password&&![directors[0].id,scope.user_id,scope.agent_id].includes(x.id));check(chosen,'LOCAL_N27_MARKED_ADMIN_REQUIRED');accounts.admin={...vault[chosen.email],email:chosen.email,id:chosen.id};
   }
   if(!vendorEdge){
   const carriers=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='agent_transitaire' AND u.email=$1",[defaults?.forwarder?.email]);
   check(carriers.length===1&&defaults.forwarder.password&&carriers[0].id!==directors[0].id,'LOCAL_IMPORT_CARRIER_MARKED_REQUIRED');accounts.forwarder={...defaults.forwarder,id:carriers[0].id};
   check(defaults?.admin?.email==='admin@komerce.km'&&defaults.admin.password,'LOCAL_IMPORT_ADMIN_VAULT_REQUIRED');
   const admins=await q("SELECT id,email FROM users WHERE role='admin' AND email=$1",[defaults.admin.email]);check(admins.length===1&&![directors[0].id,carriers[0].id,scope.user_id,scope.agent_id].includes(admins[0].id),'LOCAL_IMPORT_ADMIN_SCOPE');accounts.admin={...defaults.admin,id:admins[0].id};
   }
   report.basket=basket;report.configuration=configuration;save();
  }
  if(importVariant){
   basket=await importBasket.resolveImportBasket({db,req,market:MARKET,config:'C33',getDetail:async id=>{await attest();const response=await fetch(BASE+'/api/products/'+id+'/detail?market='+MARKET,{redirect:'error'});check(response.ok,'LOCAL_N33_IMPORT_DETAIL_HTTP');return response.json();}});
   fixture=basket[0];report.basket=basket;save();
  }
  if(!importVariant&&(!importing||mixed)){
  const candidates=await q(`SELECT p.id product_id,p.name,p.product_ref,k.id sku_id,k.variant_combo,k.stock sku_stock,d.amount,ls.id stock_id,ls.qty_physical-COALESCE((SELECT SUM(a.quantity) FROM local_stock_allocations a WHERE a.local_stock_id=ls.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0) available
    FROM products p JOIN product_skus k ON k.product_id=p.id AND k.is_active JOIN markets m ON m.code=$2 AND m.is_active JOIN local_stock ls ON ls.product_id=p.id AND ls.market_id=m.id AND ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED'
    JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE' JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id AND e.commercial_exposure='ENABLED'
    WHERE p.product_ref=$1 AND p.lifecycle_status='active' AND p.is_active AND p.is_available ORDER BY k.id`,[REF,MARKET]);
  report.preflight={sql_candidates:candidates.length,active_skus:new Set(candidates.map(x=>x.sku_id)).size,stock_rows:new Set(candidates.map(x=>x.stock_id)).size,positive_stock_skus:new Set(candidates.filter(x=>Number(x.available)>=1).map(x=>x.sku_id)).size};save();
  check(candidates.length>0&&new Set(candidates.map(x=>x.product_id)).size===1,'LOCAL_STOCK_PRODUCT_OR_STOCK_MISSING');
  await attest();
  const detailResponse=await fetch(BASE+'/api/products/'+candidates[0].product_id+'/detail?market='+MARKET,{redirect:'error'});
  const detail=await detailResponse.json();
  check(detailResponse.ok&&Array.isArray(detail.sellable_units),'LOCAL_STOCK_PUBLIC_DETAIL_INVALID');
  report.preflight.public_units=detail.sellable_units.length;report.preflight.public_available=detail.sellable_units.filter(x=>x.stock_status==='AVAILABLE'&&Number(x.available_quantity)>0).length;save();
  fixture=selectStockSku(candidates,detail.sellable_units);
  console.log('[VERT] SKU sélectionné parmi '+report.preflight.active_skus+' actifs / '+report.preflight.public_available+' disponibles');
  check((await q("SELECT 1 FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[scope.user_id,scope.relais_id])).length===0,'LOCAL_STOCK_ACTIVE_PICKUP_SESSION');
  // Do not open a credential for a cohort that includes a different eligible order.
  check((await q("SELECT 1 FROM orders WHERE user_id=$1 AND relais_id=$2 AND status='available' AND payment_status='paid'",[scope.user_id,scope.relais_id])).length===0,'LOCAL_STOCK_OTHER_AVAILABLE_ORDER');
  report.fixture={product_ref:REF,product_id:fixture.product_id,sku_id:fixture.sku_id,available_before:Number(fixture.available),quantity:1};save();
  if(stockEdge){
   check(Number.isSafeInteger(Number(fixture.available))&&Number(fixture.available)>=1&&Number(fixture.available)<=40,'LOCAL_N04_PREREQ_AVAILABLE_RANGE');
   const zeros=await q(`SELECT p.id product_id,p.product_ref,k.id sku_id,k.variant_combo,k.stock sku_stock,ls.id stock_id
     FROM products p JOIN product_skus k ON k.product_id=p.id AND k.is_active JOIN markets m ON m.code=$2 AND m.is_active
     JOIN local_stock ls ON ls.product_id=p.id AND ls.market_id=m.id AND ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED'
     JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE'
     JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id AND e.commercial_exposure='ENABLED'
     WHERE (p.product_ref=ANY($1::text[]) OR (p.product_ref=$4 AND p.supplier_notes=$5)) AND p.id<>$3 AND p.lifecycle_status='active' AND p.is_active AND p.is_available
     AND ls.qty_physical=COALESCE((SELECT SUM(a.quantity) FROM local_stock_allocations a WHERE a.local_stock_id=ls.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0)
     ORDER BY p.product_ref,k.id`,[Object.values(STOCK_REFS),MARKET,fixture.product_id,ZERO_REF,ZERO_MARKER]);
   zeroStock=zeros.find(z=>zeros.filter(x=>x.product_id===z.product_id&&optionSignature(x.variant_combo)===optionSignature(z.variant_combo)).length===1);
   check(zeroStock,'LOCAL_N04_PREREQ_MISSING_ZERO_STOCK_FIXTURE');
   report.zero_fixture={product_ref:zeroStock.product_ref,sku_id:zeroStock.sku_id,stock_id:zeroStock.stock_id};save();
  }
  const local={...fixture,quantity:1,fulfillment_source:'LOCAL_STOCK'};
  if(mixed){check(basket.length===3&&new Set(basket.map(x=>x.supplier_id)).size===3&&basket.every(x=>x.product_id!==local.product_id),'LOCAL_M03_MIXED_BASKET_SCOPE');basket=[local,...basket];report.basket=basket;report.configuration='C05';save();}else if(multi){basket=checkoutEdge.twoLocalVariants(candidates,detail.sellable_units,optionSignature);fixture=basket[0];}else basket=[local];}
  if(admissionOnly){await attest();check(report.writes.length===0&&report.steps.length===0&&!order&&!lockHeld,'LOCAL_ADMISSION_UNEXPECTED_EFFECT');report.verdict='LOCAL_ADMISSION_READY_NOT_EXECUTED';report.execution_authorized=false;save();return report;}
  const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PATH','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData'].some(n=>n.toLowerCase()===k.toLowerCase())));
  browser=await chromium.launch({executablePath:chrome,headless:env.KOMERCE_RECIPE_HEADLESS==='1',slowMo:env.KOMERCE_RECIPE_HEADLESS==='1'?0:450,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
  if(resuming){
   const o=await orderRead();
   check((resumeN16?['ordered','preparation'].includes(o.status):retained.stage==='M06_SAV_ORACLE'?o.status==='collected':['M06_FORWARDER','M06_CUSTOMS'].includes(retained.stage)?['ordered','preparation','shipped','in_transit'].includes(o.status):['M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER'].includes(retained.stage)?['ordered','preparation'].includes(o.status):o.status==='ordered')&&o.payment_status==='paid'&&o.cash_count===1&&o.control_count===1,'LOCAL_C04_RESUME_PAYMENT_DRIFT');
   if(!resumeN16)await require('./campaign-c04-resume').assertNoDownstream(q,order.id,retained.stage);
   return await runImport(null);
  }
  if(activeInline.includes('N12')){
   try{inlineRestricted=await actor('hub');const gr=await inlineRestricted.page.request.get('/api/hub/administration',{maxRedirects:0}),data=await gr.json();check(gr.ok()&&data.viewer_grants&&data.viewer_grants.supplier_payment!==true,'LOCAL_N12_PREREQ_MISSING_RESTRICTED_HUB');}
   catch(e){if(inlineRestricted)await inlineRestricted.ctx.close().catch(()=>{});inlineRestricted=null;activeInline.splice(activeInline.indexOf('N12'),1);(report.inline_skipped??={}).N12=safe(e);save();}
  }
  if(scenario==='N12'){
   const restricted=await actor('hub');try{const gr=await restricted.page.request.get('/api/hub/administration',{maxRedirects:0}),data=await gr.json();check(gr.ok()&&data.viewer_grants&&data.viewer_grants.supplier_payment!==true,'LOCAL_N12_PREREQ_MISSING_RESTRICTED_HUB');}finally{await restricted.ctx.close();}
  }
  if(relayV2&&['N21','N22','N24'].includes(scenario)){const witness=await actor(scenario==='N24'?'agent2':'foreign');await witness.ctx.close();}
  if(scenario==='N22'){const witness=await actor('client2');const {relays}=await (await witness.page.request.get('/api/pickup/client-session/relays')).json();check(relays?.filter(x=>x.relais_id===secondOrder.relais_id&&x.available===1&&x.orders===1).length===1,'LOCAL_N22_SECOND_ELIGIBILITY');await witness.ctx.close();}
  if(crossMarket){const witness=await actor('hub');await witness.ctx.close();}
  if(scenario==='N37'){const witness=await actor('foreign');await witness.ctx.close();}
  if(['N26b','N30'].includes(scenario)){const admin=await actor('admin');await admin.ctx.close();}
  if(activeInline.includes('N30')){let witness;try{witness=await actor('admin');}catch(e){activeInline.splice(activeInline.indexOf('N30'),1);(report.inline_skipped??={}).N30=safe(e);save();}finally{if(witness)await witness.ctx.close();}}
  const n04Snapshot=async()=>{
   const facts=await req('./scripts/recette/canonical/g5a-checkout-negative-oracles').snapshotBuyerEffects(db,scope.user_id);
   const [keys]=await q('SELECT count(*)::int AS completed_keys FROM order_checkout_idempotency WHERE user_id=$1 AND response_snapshot IS NOT NULL',[scope.user_id]);
   const stocks=await q(`SELECT l.id,l.commercial_exposure,l.qty_physical::int physical,COALESCE((SELECT sum(a.quantity) FROM local_stock_allocations a WHERE a.local_stock_id=l.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0)::int reserved FROM local_stock l WHERE l.id=ANY($1::uuid[]) ORDER BY l.id`,[[fixture.stock_id,zeroStock.stock_id]]);
   check(stocks.length===2&&stocks.every(x=>x.commercial_exposure==='ENABLED'&&Number.isSafeInteger(x.physical)&&Number.isSafeInteger(x.reserved)&&x.physical>=x.reserved&&x.reserved>=0),'LOCAL_N04_STOCK_SNAPSHOT_INVALID');
   return {effects:{...facts,...keys},stocks};
  };
  if(stockEdge){
   await attest();n04Baseline=await n04Snapshot();
   check(n04Baseline.stocks.find(x=>x.id===fixture.stock_id).physical-n04Baseline.stocks.find(x=>x.id===fixture.stock_id).reserved===Number(fixture.available)&&n04Baseline.stocks.find(x=>x.id===zeroStock.stock_id).physical===n04Baseline.stocks.find(x=>x.id===zeroStock.stock_id).reserved,'LOCAL_N04_PREREQ_STOCK_DRIFT');
   report.before=n04Baseline;save();phase='BUYER';
  }else if(priceEdge)phase='BUYER';else stage('BUYER');
  const buyer=await actor('client'),p=buyer.page;
  await humanGoto(p,BASE+'/boutique/?market='+MARKET,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>{const e=document.getElementById('k-hero-count');return e&&!e.hidden&&/[1-9]/.test(e.textContent||'')},{},{timeout:30000});
  for(const selected of basket){
  const fixture=selected;
  await humanFill(null,p.locator('#k-search-input'),'');
  await p.locator('#k-search-dropdown').waitFor({state:'hidden',timeout:10000});
  await humanFill(null,p.locator('#k-search-input'),fixture.name);
  const item=p.locator('#k-search-dropdown .k-search-item[data-id="'+fixture.product_id+'"]');await item.waitFor({state:'visible',timeout:25000});await humanClick(null,item);
  await p.locator('#k-modal-name').waitFor({state:'visible'});await p.locator('#k-modal-variants [data-pdc5-root]').waitFor({state:'attached'});
  const axes=p.locator('#k-modal-variants [data-axis-key]'),combo=fixture.variant_combo||{};
  check(await axes.count()===Object.keys(combo).length,'LOCAL_STOCK_VARIANT_DRIFT');
  for(let i=0;i<await axes.count();i++){
   const a=axes.nth(i),key=await a.getAttribute('data-axis-key'),k=Object.keys(combo).find(z=>z.toLowerCase()===key.toLowerCase());check(k!==undefined,'LOCAL_STOCK_VARIANT_AXIS');
   const choices=a.locator('button[data-option-state="AVAILABLE"][data-option-value]');let chosen=null;
   for(let j=0;j<await choices.count();j++)if(await choices.nth(j).getAttribute('data-option-value')===String(combo[k]))chosen=choices.nth(j);
   check(chosen,'LOCAL_STOCK_VARIANT_UNAVAILABLE');if(await chosen.getAttribute('aria-pressed')!=='true')await humanClick(null,chosen);
  }
  const add=p.locator('#k-add-cart-btn'),badge=p.locator('#k-modal-cart-badge');const prior=Number(await badge.innerText().catch(()=> '0'))||0;check(await add.isEnabled()&&(importing||multi||prior===0),'LOCAL_STOCK_CART_NOT_EMPTY_OR_DISABLED');
  for(let n=0;n<fixture.quantity;n++){const previous=Number(await badge.innerText().catch(()=> '0'))||0;await humanClick(null,add);await p.waitForFunction(v=>Number(document.querySelector('#k-modal-cart-badge')?.textContent||0)>v,previous);}
  if(stockEdge){
   const count=async()=>Number(await badge.innerText()),plus=p.locator('#k-qty-plus'),minus=p.locator('#k-qty-minus'),target=Number(fixture.available)+1;
   let current=await count();check(current===1,'LOCAL_N04_INITIAL_CART_SCOPE');let attempted=0,capped=false;
   while(current<target){
    if(!(await plus.isVisible())||!(await plus.isEnabled())){capped=true;break;}
    attempted++;await humanClick(null,plus);
    const moved=await p.waitForFunction(v=>Number(document.querySelector('#k-modal-cart-badge')?.textContent||0)>v,current,{timeout:3000}).then(()=>true,e=>{if(e.name!=='TimeoutError')throw e;return false;});
    if(!moved){capped=true;break;}
    const next=await count();check(next===current+1,'LOCAL_N04_CART_QUANTITY_DRIFT');current=next;
   }
   report.n04_ui={target,quantity_observed:current,plus_clicks:attempted,capped,screenshot:await shot(buyer,'n04-overstock-ui')};save();
   check(current===target||capped,'LOCAL_N04_UI_ATTEMPT_MISSING');
   // Restore only the browser cart; do not touch the actual stock or create a nominal order.
   while(current>1){check(await minus.isVisible()&&await minus.isEnabled(),'LOCAL_N04_CART_RESET_MISSING');await humanClick(null,minus);await p.waitForFunction(v=>Number(document.querySelector('#k-modal-cart-badge')?.textContent||0)===v,current-1,{timeout:5000});current--;}
  }
  await humanClick(null,p.locator('#k-modal-close'));
  }await p.locator('#k-side-cart.has-items').waitFor({state:'visible'});await humanClick(null,p.locator('#k-sc-checkout'));await p.locator('#k-order-modal.open').waitFor({state:'visible'});
  const summary=p.locator('#ck-relais-summary');await summary.waitFor({state:'visible'});
  if(!norm(await summary.locator('.ck-step-header-text').innerText().catch(()=>summary.innerText())).includes(norm(scope.relay_name))){
   await humanClick(null,summary);const picker=p.locator('.ck-relais-overlay.is-open');await picker.waitFor({state:'visible'});
   const match=async()=>norm(await picker.locator('.ck-relais-auto-name').innerText().catch(()=>''))===norm(scope.relay_name);
   for(const island of await picker.locator('button[data-ile]').allTextContents()){if(await match())break;await humanClick(null,picker.locator('button[data-ile]').filter({hasText:island}).first());}
   check(await match(),'LOCAL_STOCK_RELAY_NOT_SELECTABLE');await humanClick(null,picker.locator('.ck-relais-sheet-cta'));
  }
  const cash=p.locator('input[name="payment_mode"][value="cash_relais"]');if(await cash.count()&&!(await cash.isChecked()))await humanCheck(null,cash);
  const confirm=p.locator('#btn-confirm-order');await confirm.waitFor({state:'visible'});await p.waitForFunction(()=>{const e=document.getElementById('btn-confirm-order');return e&&!e.disabled});
  for(let t=0;t<40&&!buyer.quote;t++)await new Promise(r=>setTimeout(r,250));
  const quote=Number(buyer.quote?.total_kmf);check(Number.isSafeInteger(quote)&&quote>0,'LOCAL_STOCK_QUOTE_REQUIRED');
  const before=(await q('SELECT id FROM orders WHERE user_id=$1',[scope.user_id])).map(r=>r.id);
  const effectSnapshot=async()=>{
   const base=await req('./scripts/recette/canonical/g5a-checkout-negative-oracles').snapshotBuyerEffects(db,scope.user_id);
   const [key]=await q('SELECT count(*)::int AS completed_keys FROM order_checkout_idempotency WHERE user_id=$1 AND response_snapshot IS NOT NULL',[scope.user_id]);
   return {...base,...key};
  };
  const stockSnapshot=async()=>{
   if(importVariant){
    const rows=await q("SELECT id,stock::int FROM product_skus WHERE id=ANY($1::uuid[]) AND is_active ORDER BY id",[basket.map(x=>x.sku_id)]);
    const exposed=await q("SELECT 1 FROM local_stock ls JOIN markets m ON m.id=ls.market_id WHERE ls.product_id=$1 AND m.code=$2 AND ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED'",[fixture.product_id,MARKET]);
    check(rows.length===2&&rows.every(x=>Number.isSafeInteger(x.stock)&&x.stock>=0)&&!exposed.length,'LOCAL_N33_IMPORT_STOCK_DRIFT');return {sku_stock:rows,local_lane:false};
   }
   const [r]=await q("SELECT l.qty_physical::int physical,COALESCE((SELECT sum(a.quantity) FROM local_stock_allocations a WHERE a.local_stock_id=l.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0)::int reserved FROM local_stock l WHERE l.id=$1",[fixture.stock_id]);
   check(r&&Number.isSafeInteger(r.physical)&&Number.isSafeInteger(r.reserved),'LOCAL_CHECKOUT_STOCK_SNAPSHOT_INVALID');return r;
  };
  if(stockEdge){
   phase='N04_QTY_OVER_STOCK';await attest();
   const body=buyer.quoteBody;
   check(matchesCheckout(body,fixture,scope.relais_id)&&buyer.identity.id===scope.user_id&&!buyer.ticket&&buyer.blocked.length===0,'LOCAL_N04_NOMINAL_QUOTE_SCOPE');
   const assertStable=async()=>{const current=await n04Snapshot();checkoutEdge.assertN04NoEffects(n04Baseline,current);return current;};
   const projection=async(f,qty,want)=>{
    await attest();const url=BASE+'/api/local-stock/checkout-preview?'+new URLSearchParams({relais_id:scope.relais_id,product_id:f.product_id,quantity:String(qty)}).toString();
    const res=await p.request.get(url,{maxRedirects:0,maxRetries:0,timeout:30000}),j=await res.json();
    check(res.status()===200&&j.preview===true&&j.relais_id===scope.relais_id&&j.items?.length===1&&j.items[0].product_id===f.product_id&&j.items[0].state===want,'LOCAL_N04_FULFILLMENT_PROJECTION_DRIFT');return want;
   };
   await projection(fixture,1,'LOCAL_STOCK');await assertStable();
   const proofs=[];
   for(const [kind,f,qty] of [['overstock',fixture,Number(fixture.available)+1],['zero',zeroStock,1]]){
    await assertStable();const state=await projection(f,qty,'REVIEW_REQUIRED');
    const probeBody=checkoutEdge.n04Body(body,fixture,f,scope.relais_id,qty,quote);
    const preview=await p.request.post(BASE+'/api/orders/preview',{headers:{origin:BASE,'content-type':'application/json'},data:probeBody,maxRedirects:0,maxRetries:0,timeout:30000});
    const pj=await preview.json();const previewReason=checkoutEdge.n04Refusal(preview.status(),pj,f,qty);await assertStable();
    // One scoped refusal probe, not a human checkout and never a blind retry.
    await attest();check(buyer.blocked.length===0&&!buyer.ticket,'LOCAL_N04_PROBE_SCOPE');
    persistIntent('n04-'+kind,'/api/orders');const w=report.writes.at(-1);
    const response=await p.request.post(BASE+'/api/orders',{headers:{origin:BASE,'content-type':'application/json','idempotency-key':'g6-n04-'+runId+'-'+kind},data:probeBody,maxRedirects:0,maxRetries:0,timeout:30000});
    const result=await response.json();w.state='HTTP_ACK';w.http=response.status();save();
    const reason=checkoutEdge.n04Refusal(response.status(),result,f,qty);await assertStable();
    proofs.push({kind,product_ref:f.product_ref,sku_id:f.sku_id,quantity:qty,projection:state,preview_http:preview.status(),preview_reason:previewReason,order_http:response.status(),order_reason:reason,via:'AUTHENTICATED_API_PROBE_NO_SCREEN_GESTURE'});
    report.n04_attempts=proofs;save();
   }
   check(proofs.length===2&&buyer.blocked.length===0,'LOCAL_N04_PROOF_INCOMPLETE');
   report.steps.push({id:'N04_QTY_OVER_STOCK',state:'PASS',proof:{ui:report.n04_ui,attempts:proofs}});
   phase='N04_NO_EFFECT_ORACLE';report.after=await assertStable();await attest();
   report.steps.push({id:phase,state:'PASS',proof:{no_order_delta:true,no_reservation_delta:true,no_negative_stock:true}});
   report.verdict='LOCAL_N04_STOCK_REFUSALS_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Existing marked buyer; no-order proof uses exact before/after deltas, not fresh staging identity; two stock refusal API probes explicitly distinguished from PDP gesture; pre-existing zero-stock fixture required'];save();
   if(lockHeld){fs.unlinkSync(lock);lockHeld=false;}return report;
  }
  if(priceEdge){
   const initialEffects=await effectSnapshot(),initialStock=await stockSnapshot();
   const pricing=await actor('pricing'),ref=fixture.product_ref;
   const readPrice=async()=>{
    const [state]=await q(`SELECT d.amount,d.currency,d.status,d.decided_by,d.updated_at,e.commercial_exposure,
     (SELECT count(*)::int FROM product_market_price_draft_events x WHERE x.market_id=m.id AND x.product_id=d.product_id) event_count,
     (SELECT jsonb_build_object('id',x.id,'action',x.action,'old_amount',x.old_amount,'new_amount',x.new_amount,'old_status',x.old_status,'new_status',x.new_status,'actor_id',x.actor_id,'source',x.source) FROM product_market_price_draft_events x WHERE x.market_id=m.id AND x.product_id=d.product_id ORDER BY x.created_at DESC,x.id DESC LIMIT 1) last_event
     FROM product_market_price_drafts d JOIN markets m ON m.id=d.market_id JOIN product_market_exposure e ON e.market_id=m.id AND e.product_id=d.product_id WHERE m.code=$1 AND d.product_id=$2`,[MARKET,fixture.product_id]);
    check(state&&state.status==='LOCAL_ACTIVE'&&state.commercial_exposure==='ENABLED'&&Number.isSafeInteger(Number(state.amount))&&Number(state.amount)>0,'LOCAL_N06_PREREQ_ACTIVE_EXPOSED_PRICE');return state;
   };
   const readDisplay=async()=>{const v=Number((await p.locator('#ck-final-total-amount').innerText()).replace(/[^0-9]/g,''));check(Number.isSafeInteger(v)&&v>0,'LOCAL_N06_CHECKOUT_DISPLAY_MISSING');return v;};
   const pathPrice='/api/admin/workspaces/pricing/market/'+MARKET+'/products/'+encodeURIComponent(ref)+'/local-price/';
   const uiPrice=async(from,to,label)=>{
    await attest();check(deep(await readPrice(),from)&&pricing.blocked.length===0&&!pricing.ticket,'LOCAL_N06_PRICE_PREWRITE_DRIFT');
    const page=pricing.page;
    await humanGoto(page,BASE+'/dashboards/canonical/market-catalog.html?market='+MARKET+'&price_search='+encodeURIComponent(ref)+'&product_ref='+encodeURIComponent(ref),{waitUntil:'domcontentloaded'});
    const row=page.locator('[data-market-price-catalog] tr[data-product-ref='+JSON.stringify(ref)+']'),input=row.locator('input[type="number"]'),button=row.locator('button.kmc-price-action-button');
    await row.waitFor({state:'visible',timeout:30000});check(await row.count()===1&&Number(await input.inputValue())===Number(from.amount),'LOCAL_N06_PRICE_UI_STALE');
    const preview=await post(pricing,'n06-'+label+'-preview',pathPrice+'price-preview',b=>deep(b,{amount:to}),()=>humanFill(null,input,String(to)),[200]);
    check(preview.can_proceed===true&&typeof preview.requires_acknowledgement==='boolean','LOCAL_N06_PRICE_PREVIEW_REFUSED');
    await button.waitFor({state:'visible',timeout:20000});check(await button.isEnabled(),'LOCAL_N06_PRICE_CHANGE_DISABLED');
    if(preview.requires_acknowledgement){await humanClick(null,button);check(await button.isEnabled()&&deep(await readPrice(),from),'LOCAL_N06_ACK_MUTATED_PRICE');}
    check(deep(await readPrice(),from),'LOCAL_N06_PRICE_DRIFT_BEFORE_COMMIT');
    await post(pricing,'n06-'+label,pathPrice+'change-active',b=>deep(b,{amount:to,expected_amount:Number(from.amount),acknowledged_risk:preview.requires_acknowledgement}),()=>humanClick(null,button),[200]);
    const after=await readPrice();checkoutEdge.assertN06PriceTransition(from,after,to,pricing.identity.id);
    return after;
   };
   const original=await readPrice(),newAmount=Number(original.amount)+1,oldDisplay=await readDisplay();
   check(Number(original.amount)===Number(fixture.amount)&&Number.isSafeInteger(newAmount)&&oldDisplay===Number(buyer.quote.total_market_amount)&&buyer.quote.market_code===MARKET,'LOCAL_N06_ORIGINAL_PRICE_OR_QUOTE_DRIFT');
   report.n06={price_before:Number(original.amount),quote_before:quote,display_before:oldDisplay,restore:{required:false,success:false},attempts:[],screens:[await shot(buyer,'n06-before')]};save();
   // Check both price candidates against the read-only authority before entering the write leg.
   for(const amount of [Number(original.amount),newAmount]){
    await attest();const response=await pricing.page.request.post(BASE+pathPrice+'price-preview',{headers:{origin:BASE,'content-type':'application/json'},data:{amount},maxRedirects:0,maxRetries:0,timeout:30000}),j=await response.json();
    check(response.status()===200&&j.can_proceed===true,'LOCAL_N06_PREREQ_PRICE_PREVIEW_REFUSED');
   }
   check(deep(await readPrice(),original)&&deep(await effectSnapshot(),initialEffects)&&deep(await stockSnapshot(),initialStock),'LOCAL_N06_PREVIEW_MUTATED_STATE');
   let changed=null,restored=null,firstKey=null,secondKey=null,created=null,finance=null,afterQuote=null,newDisplay=null;
   try{
    report.n06.restore.required=true;save();changed=await uiPrice(original,newAmount,'change');
    report.n06.changed_price={amount:Number(changed.amount),event_id:changed.last_event.id};save();
    check(deep(await effectSnapshot(),initialEffects)&&deep(await stockSnapshot(),initialStock)&&await readDisplay()===oldDisplay,'LOCAL_N06_STALE_QUOTE_PRECONDITION_LOST');
    buyer.quote=null;
    const rejected=await post(buyer,'n06-stale-checkout','/api/orders',(b,request)=>{const key=request.headers()['idempotency-key'];if(!key||!matchesCheckout(b,fixture,scope.relais_id,quote))return false;firstKey=key;return true;},()=>humanClick(null,confirm),[409]);
    check(rejected.code==='price_changed'&&!rejected.order?.id&&Number(rejected.expected_total_kmf)===quote&&Number.isSafeInteger(Number(rejected.current_total_kmf))&&Number(rejected.current_total_kmf)!==quote,'LOCAL_N06_WRONG_STALE_PRICE_REFUSAL');
    report.n06.attempts.push({http:409,code:'price_changed'});save();
    check(deep(await effectSnapshot(),initialEffects)&&deep(await stockSnapshot(),initialStock),'LOCAL_N06_STALE_CHECKOUT_MUTATED_STATE');
    await p.waitForFunction(old=>{const el=document.querySelector('#ck-final-total-amount');return !!el&&Number((el.textContent||'').replace(/[^0-9]/g,''))!==old;},oldDisplay,{timeout:20000});
    for(let i=0;i<40&&!buyer.quote;i++)await new Promise(r=>setTimeout(r,250));
    afterQuote=Number(buyer.quote?.total_kmf);newDisplay=await readDisplay();
    check(afterQuote===Number(rejected.current_total_kmf)&&afterQuote!==quote&&newDisplay!==oldDisplay&&newDisplay===Number(buyer.quote.total_market_amount)&&buyer.quote.market_code===MARKET&&await confirm.isEnabled(),'LOCAL_N06_NEW_QUOTE_NOT_EXPLICITLY_PRESENTED');
    report.n06.quote_after=afterQuote;report.n06.display_after=newDisplay;report.n06.screens.push(await shot(buyer,'n06-reconfirm'));save();
    // A second human click is the only permitted new checkout; no reuse of the refused attempt key.
    const accepted=await post(buyer,'n06-explicit-reconfirm','/api/orders',(b,request)=>{const key=request.headers()['idempotency-key'];if(!key||key===firstKey||!matchesCheckout(b,fixture,scope.relais_id,afterQuote))return false;secondKey=key;return true;},()=>humanClick(null,confirm),[201]);
    check(secondKey&&accepted.order?.id&&accepted.order.reference,'LOCAL_N06_SECOND_CHECKOUT_RESPONSE');
    order={id:accepted.order.id,reference:accepted.order.reference};report.order=order;report.n06.attempts.push({http:201,order_id:order.id});save();
    const o=await orderRead(),newOrders=(await q('SELECT id FROM orders WHERE user_id=$1',[scope.user_id])).filter(x=>!before.includes(x.id));
    const [display]=await q('SELECT display_total_amount,display_currency FROM orders WHERE id=$1 AND user_id=$2',[order.id,scope.user_id]);
    check(newOrders.length===1&&newOrders[0].id===order.id&&o.status==='pending'&&o.payment_status==='pending'&&Number(o.total_kmf)===afterQuote&&o.simulation_scope==='G6-LOCAL'&&Number(display?.display_total_amount)===newDisplay&&display.display_currency===original.currency,'LOCAL_N06_ORDER_PRICE_SNAPSHOT_DRIFT');
    created=order;const delta=checkoutEdge.checkEffects(initialEffects,await effectSnapshot(),1),stock=await stockSnapshot();
    check(stock.physical===initialStock.physical&&stock.reserved-initialStock.reserved===delta.allocations,'LOCAL_N06_STOCK_DELTA_DRIFT');
    finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
    report.n06.delta=delta;report.n06.screens.push(await shot(buyer,'n06-order-created'));save();
   }finally{
    // Restore only a price change for which the exact writer and event are proved.
    // Unknown write, concurrent edit or economic refusal remains blocked with the durable lock.
    try{
     if(changed){
      check(deep(await readPrice(),changed),'LOCAL_N06_RESTORE_CONCURRENT_PRICE_DRIFT');
      restored=await uiPrice(changed,Number(original.amount),'restore');
      check(Number(restored.amount)===Number(original.amount)&&restored.currency===original.currency&&restored.commercial_exposure===original.commercial_exposure,'LOCAL_N06_RESTORE_PRICE_DRIFT');
      report.n06.restore={required:true,success:true,event_id:restored.last_event.id,amount:Number(restored.amount)};
     }else{
      const current=await readPrice();
      check(deep(current,original),'LOCAL_N06_RESTORE_UNCERTAIN_WRITER');
      report.n06.restore={required:false,success:true,unchanged:true};
     }
    }catch(e){report.n06.restore={required:true,success:false,reason:safe(e)};save();throw Error('LOCAL_N06_PRICE_RESTORE_REQUIRES_RECONCILIATION');}
    finally{save();await pricing.ctx.close();}
   }
   await attest();check(created&&restored&&report.n06.restore.success&&report.n06.attempts.length===2&&deep(await readPrice(),restored)&&buyer.blocked.length===0,'LOCAL_N06_FINAL_PROOF_INCOMPLETE');
   report.n06.finance=finance;report.verdict='LOCAL_N06_EXPLICIT_RECONFIRMATION_RESTORED_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Real local Catalogue pays and buyer gestures; two append-only price decisions remain in audit; existing marked buyer; no PSP or staging action'];save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  const edgeBefore=edge?await effectSnapshot():null,stockBefore=edge?await stockSnapshot():null;
  let captured=null,res;
  const capture=(b,r)=>{
   const key=r.headers()['idempotency-key'];if(!matches(b,scope.relais_id,quote)||!key)return false;
   if(scenario==='N08')captured={key,body:r.postData()};
   return true;
  };
  if(scenario==='N07'){
   await attest();check(!buyer.ticket&&buyer.blocked.length===0,'LOCAL_N07_WRITE_SCOPE');
   const ticket={key:'double-click',endpoint:'/api/orders',validate:capture,count:0,max:2},responses=[],pending=[];
   const onResponse=r=>{if(r.url()===BASE+'/api/orders'&&r.request().method()==='POST')pending.push((async()=>({http:r.status(),body:await r.json()}))().catch(()=>({http:null,body:null})));};
   p.on('response',onResponse);buyer.ticket=ticket;
   try{
    await humanDoubleClickOnce(null,confirm,{allowedFor:'N07',scenario:'N07'});
    // Same bounded observation window as the canonical N07 gesture; no reclick.
    await p.waitForTimeout(6000);
    responses.push(...await Promise.all(pending));
    check(ticket.count===responses.length&&ticket.count>=1&&buyer.blocked.length===0,'LOCAL_N07_UNCERTAIN_RESPONSE');
    const chosen=responses.find(x=>x.http===201);check(chosen?.body?.order?.id,'LOCAL_N07_NO_CREATED_ORDER');
    res=chosen.body;
    report.n07=responses.map(x=>({http:x.http,order_id:x.body?.order?.id||null,reference:x.body?.order?.reference||null,code:x.body?.code||x.body?.error?.code||null}));
    checkoutEdge.observeResponses(report.n07,res.order.id,res.order.reference);
    for(const w of report.writes.filter(w=>w.key.startsWith('double-click-')))w.state='HTTP_OBSERVED';
    save();
   }finally{buyer.ticket=null;p.off('response',onResponse);}
  }else res=await post(buyer,'checkout','/api/orders',capture,()=>humanClick(null,confirm),[201]);
  check(res.order?.id&&res.order.reference,'LOCAL_STOCK_CHECKOUT_RESPONSE');order={id:res.order.id,reference:res.order.reference};report.order=order;save();
  const added=(await q('SELECT id FROM orders WHERE user_id=$1',[scope.user_id])).filter(r=>!before.includes(r.id));
  let o=await orderRead();check(added.length===1&&added[0].id===order.id&&o.status==='pending'&&o.payment_status==='pending'&&Number(o.total_kmf)===quote,'LOCAL_STOCK_CHECKOUT_PG_DRIFT');
  const units=await q('SELECT ordinal,item_ordinal FROM order_reference_units WHERE order_id=$1 ORDER BY ordinal',[order.id]);check(units.length===basket.reduce((n,b)=>n+b.quantity,0)&&units.every((u,i)=>Number(u.ordinal)===i+1&&(['N15','N20'].includes(scenario)?Number(u.item_ordinal)===i+1:Number(u.item_ordinal)===1)),'LOCAL_STOCK_V2_LINEAGE_DRIFT');
  pass('BUYER',{order,oracle:mixed?await mixedOracle.assertMixedPhase(db,order.id,'basket'):(importing||importVariant)?{basket_exact:true,v2_ordinals:units.map(u=>u.ordinal)}:await oracles.assertNoHubOrTransport(db,order.id,'any'),screenshot:await shot(buyer,'01-buyer')});
  if(scenario==='N26a'){
   check(isolatedN26a?.profile==='N26a'&&isolatedN26a.market===MARKET&&isolatedN26a.sha===identity.sha&&isolatedN26a.passed_tests===1&&isolatedN26a.executor_contract?.passed_tests===1&&isolatedN26a.external_effects===false,'LOCAL_N26A_ISOLATED_PROOF_REQUIRED');
   await buyer.ctx.close();stage('N26A_LINE_REFUND_PSP_DECISION');const admin=await actor('admin');
   try{
    await attest();const before=await orderRead();
    check(before.payment_mode==='cash_relais'&&before.payment_status==='pending'&&before.cash_count===0&&before.control_count===0,'LOCAL_N26A_BROWSER_ORDER_NOT_PENDING');
    const facts=()=>q("SELECT (SELECT count(*)::int FROM refunds WHERE order_id=$1) refunds,(SELECT count(*)::int FROM refund_execution_intents WHERE order_id=$1) intents,(SELECT count(*)::int FROM order_item_refund_reservations WHERE order_id=$1) reservations,(SELECT coalesce(sum(qty_collected),0)::int FROM order_items WHERE order_id=$1) collected,(SELECT coalesce(sum(qty_refunded),0)::int FROM order_items WHERE order_id=$1) refunded",[order.id]);
    const initial=await facts();check(initial.length===1&&Object.values(initial[0]).every(x=>x===0),'LOCAL_N26A_BROWSER_EFFECTS_ALREADY_EXIST');
    const ready=await admin.page.request.get(BASE+'/api/admin/orders/item-refund-readiness',{maxRedirects:0,maxRetries:0});check(ready.ok()&&(await ready.json()).enabled===false,'LOCAL_N26A_ROUTE_GATE_DRIFT');
    const context=await admin.page.request.get(BASE+'/api/admin/orders/'+encodeURIComponent(order.reference)+'/item-refund-context',{maxRedirects:0,maxRetries:0});
    check(context.status()===409&&(await context.json()).code==='E7_SANDBOX_PSP_DISABLED','LOCAL_N26A_ROUTE_NOT_CLOSED');
    const url='/admin/orders/'+encodeURIComponent(order.reference);
    await humanGoto(admin.page,BASE+url,{waitUntil:'domcontentloaded'});
    check(new URL(admin.page.url()).origin===BASE&&new URL(admin.page.url()).pathname===url&&admin.blocked.length===0,'LOCAL_N26A_ADMIN_SCREEN_SCOPE');
    check(JSON.stringify(await orderRead())===JSON.stringify(before)&&JSON.stringify(await facts())===JSON.stringify(initial),'LOCAL_N26A_BROWSER_MUTATION');
    const proof={browser_order:order,browser_payment_mode:'cash_relais',browser_psp_checkout_proven:false,staging_gate_refused:true,isolated_psp_contract:isolatedN26a,same_campaign_order:false,screenshot:await shot(admin,'N26a-order-360')};
    pass('N26A_LINE_REFUND_PSP_DECISION',proof);assertFinished();report.n26a=proof;report.verdict='LOCAL_N26A_COMPLEMENTARY_TECHNICAL_LEGS_ONLY';report.next_stage=null;report.full_chain_certified=false;report.limits=['Pending local cash checkout and read-only admin gate proof on campaign order; separate synthetic PSP capture in isolated PG test and existing mocked executor unit contract. No PSP checkout, provider network, actual refund or native refund click on campaign order'];save();fs.unlinkSync(lock);lockHeld=false;return report;
   }finally{await admin.ctx.close();}
  }
  if(scenario==='N10'){
   await buyer.ctx.close();
   const proof=await require('./campaign-import-final').webhookRefusals({db,order,scope,market:MARKET,stage,pass,attest,persistIntent,report,save,negative:req('./scripts/recette/canonical/negative-scenarios'),oracles});
   report.webhook=proof;assertFinished();await attest();
   report.verdict='LOCAL_N10_UNSIGNED_DUPLICATE_REFUSED_API_PG_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Invalid-signature duplicate probes only; genuine signed duplicates require dedicated PSP fixture; no secret or external call; webhook Chromium not applicable'];save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  if(edge){
   const stageId={N07:'N07_NO_DOUBLE_EFFECT',N08:'N08_IDEMPOTENCY_ORACLE',N33:'N33_SKU_ORACLE'}[scenario];stage(stageId);
   let replay=null,variantProof=null;
   if(scenario==='N08'){
    const {judgeN08,PARALLEL}=req('./scripts/recette/canonical/n08-replay');
    const probes=checkoutEdge.replayPlan(captured,PARALLEL);
    // APIRequestContext is not intercepted by browser routing: only these exact
    // same-origin, bounded, journaled canonical probes are permitted here.
    const probe=async x=>{
     await attest();check(buyer.identity.id===scope.user_id&&!buyer.ticket&&buyer.blocked.length===0,'LOCAL_N08_PROBE_SCOPE');
     persistIntent(x.name,'/api/orders');const w=report.writes.at(-1);
     const response=await p.request.post(BASE+'/api/orders',{headers:{origin:BASE,'content-type':'application/json',...(x.key?{'idempotency-key':x.key}:{})},data:x.body,maxRedirects:0,maxRetries:0,timeout:30000});
     const b=await response.json();w.state='HTTP_ACK';w.http=response.status();save();
     return {http:response.status(),code:String(b.code||b.error?.code||'').slice(0,60)||null,order_id:b.order?.id||null};
    };
    const parallel=await Promise.allSettled(probes.parallel.map(probe));check(parallel.every(x=>x.status==='fulfilled'),'LOCAL_N08_UNCERTAIN_PROBE');
    const same=parallel.map(x=>x.value);check(same.every(x=>(([200,201].includes(x.http)&&x.order_id===order.id)||(x.http===409&&x.code==='idempotency_in_progress'))),'LOCAL_N08_SAME_KEY_GAP');
    const assertDelta=async()=>checkoutEdge.checkEffects(edgeBefore,await effectSnapshot(),1);
    await assertDelta();
    const different=await probe(probes.different);check(different.http===409&&different.code==='idempotency_key_reused'&&!different.order_id,'LOCAL_N08_DIFFERENT_CONTENT_GAP');await assertDelta();
    const noKey=await probe(probes.noKey);check([400,428].includes(noKey.http)&&!noKey.order_id,'LOCAL_N08_NO_KEY_GAP');await assertDelta();
    const noTotal=await probe(probes.noTotal);check(noTotal.http===428&&!noTotal.order_id,'LOCAL_N08_NO_TOTAL_GAP');await assertDelta();
    replay={parallel_same_key:same,different_content:different,no_key:noKey,no_accepted_total:noTotal,via:'API_PROBE_NO_SCREEN_GESTURE'};
    check(judgeN08(replay,order.id).length===0,'LOCAL_N08_CANONICAL_RESPONSE_GAP');captured=null;
   }
   if(multi)variantProof=await req('./scripts/recette/canonical/negative-scenarios').oracleN33(db,{orderId:order.id,variants:basket,market:MARKET});
   const after=await effectSnapshot(),stockAfter=await stockSnapshot(),delta=checkoutEdge.checkEffects(edgeBefore,after,basket.length);
   if(importVariant)check(deep(stockBefore,stockAfter)&&delta.allocations===0,'LOCAL_N33_IMPORT_STOCK_DELTA_DRIFT');
   else check(stockAfter.physical===stockBefore.physical&&stockAfter.reserved-stockBefore.reserved===delta.allocations,'LOCAL_CHECKOUT_STOCK_DELTA_DRIFT');
   const newIds=(await q('SELECT id FROM orders WHERE user_id=$1',[scope.user_id])).filter(r=>!before.includes(r.id));
   check(newIds.length===1&&newIds[0].id===order.id&&buyer.blocked.length===0,'LOCAL_CHECKOUT_ORDER_DELTA_DRIFT');
   const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
   pass(stageId,{delta,stock_before:stockBefore,stock_after:stockAfter,finance,variantProof,replay,double_click:report.n07||null,screenshot:await shot(buyer,'02-checkout-edge')});
   assertFinished();await attest();report.verdict='LOCAL_'+scenario+'_CHECKOUT_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Existing marked buyer; scoped before/after delta, not staging fresh-buyer certification; unpaid order retained',...(multi?[variantMode+' pair; separate leg report and independent PG oracle']:[])];save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  if(scenario==='N09'){
   stage('N09_REMISE_REFUSED');
   const sessionsBefore=await q("SELECT id,status,attempts FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 ORDER BY id",[scope.user_id,scope.relais_id]);
   await humanGoto(p,BASE+'/boutique/?market='+MARKET,{waitUntil:'domcontentloaded'});
   const track=p.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]');
   await track.waitFor({state:'visible',timeout:20000});check(await track.count()===1,'LOCAL_N09_TRACK_NAV');
   const eligibilityPromise=p.waitForResponse(r=>r.url()===BASE+'/api/pickup/client-session/relays'&&r.request().method()==='GET',{timeout:30000});
   await humanClick(p,track);
   const eligibility=await eligibilityPromise,data=await eligibility.json();
   check(eligibility.ok()&&Array.isArray(data.relays)&&!data.relays.some(x=>x.relais_id===scope.relais_id),'LOCAL_N09_UNPAID_ELIGIBLE');
   const own=p.locator('#k-track-orders-panel-wrap .k-myorder-card[data-ref='+JSON.stringify(order.reference)+']');
   await own.waitFor({state:'visible',timeout:25000});check(await own.count()===1&&await own.getAttribute('data-action-required')==='false','LOCAL_N09_ORDER_SCREEN_DRIFT');
   check(await p.locator('#k-track-orders-panel-wrap [data-withdrawal-relay='+JSON.stringify(scope.relais_id)+']').count()===0&&buyer.blocked.length===0,'LOCAL_N09_CREDENTIAL_VISIBLE');
   const clientShot=await shot(buyer,'02-no-credential');await buyer.ctx.close();
   const r=await actor('relay');
   // Positive witness: the exact unpaid order is present in the cash queue, so absence
   // of a pickup action is not confused with an empty/unloaded dashboard.
   const cash=await v44CashAction(r.page,{base:BASE,order:o,actor:r.identity,resume:true,market:MARKET});
   check(await cash.isVisible()&&await cash.isEnabled(),'LOCAL_N09_CASH_POSITIVE_CONTROL');
   const frame=r.page.frameLocator('#integrated-host iframe:visible'),app=frame.locator('#app');
   const tab=app.locator('[data-do="v43-tab"][data-id="pickup"]');await tab.waitFor({state:'visible',timeout:25000});
   check(await tab.count()===1,'LOCAL_N09_PICKUP_TAB');await humanClick(r.page,tab);
   const heading=app.getByRole('heading',{name:'Remise client',exact:true});await heading.waitFor({state:'visible',timeout:30000});
   const card=app.locator('.relay-order-card').filter({has:frame.getByRole('heading',{name:order.reference,exact:true})});
   check(await card.count()===0&&await app.locator('#pickupActive').count()===0&&r.blocked.length===0,'LOCAL_N09_PICKUP_ACTION_VISIBLE');
   const relayShot=await shot(r,'03-no-pickup-action');
   const sessionsAfter=await q("SELECT id,status,attempts FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 ORDER BY id",[scope.user_id,scope.relais_id]);
   check(deep(sessionsBefore,sessionsAfter)&&report.writes.length===1&&report.writes[0].key==='checkout','LOCAL_N09_UNEXPECTED_SESSION_OR_WRITE');
   pass('N09_REMISE_REFUSED',{refusal_point:'V44_CLIENT_CREDENTIAL_AND_RELAY_ACTION_ABSENT',eligible:false,unpaid_order_visible_in_cash:true,client_screenshot:clientShot,relay_screenshot:relayShot});
   stage('N09_NOT_COLLECTED_ORACLE');
   const oracle=await req('./scripts/recette/canonical/negative-scenarios').oracleN09(db,{orderId:order.id,assertNoHubOrTransport:oracles.assertNoHubOrTransport});
   pass('N09_NOT_COLLECTED_ORACLE',{oracle});assertFinished();await attest();
   report.verdict='LOCAL_N09_UNPAID_UI_GATE_3_OF_3';report.full_chain_certified=false;
   report.limits=['V44 refuses through absence of eligible credential/action; no fabricated POST or bypass; unpaid order retained; O-FIN full suite not executed'];save();
   fs.unlinkSync(lock);lockHeld=false;return report;
  }
  await buyer.ctx.close();
  stage('RELAY_CASH');const relay=await actor('relay');
  const button=await v44CashAction(relay.page,{base:BASE,order:o,actor:relay.identity,resume:true,market:MARKET});
  await post(relay,'cash','/api/admin/workspaces/operations/market/'+MARKET+'/orders/'+order.reference+'/confirm-cash',()=>true,()=>humanClick(null,button),[200,201]);
  o=await orderRead();check(o.payment_status==='paid'&&o.cash_count===1&&o.control_count===1,'LOCAL_STOCK_CASH_PG_DRIFT');
  pass('RELAY_CASH',{oracle:mixed?await mixedOracle.assertMixedPhase(db,order.id,'structure'):importing?{paid:true,cash_count:o.cash_count,control_count:o.control_count}:await oracles.assertNoHubOrTransport(db,order.id,'cash'),screenshot:await shot(relay,'02-cash')});
  const cancelAt=async()=>{
   const customer=await actor('client');
   try{
    report.cancellation=await require('./campaign-import-final').cancelAt({scenario,db,order,scope,customer,market:MARKET,stage,pass,post,attest,shot,humanGoto,humanClick,report,negative:req('./scripts/recette/canonical/negative-scenarios'),oracles});
    assertFinished();await attest();report.verdict='LOCAL_'+scenario+'_CANCEL_TECHNICAL_ONLY';report.next_stage=null;report.full_chain_certified=false;report.limits=['Real local customer cancellation, exact canonical phase and wallet/PO readback; no external payment or staging certification'];save();fs.unlinkSync(lock);lockHeld=false;return report;
   }finally{await customer.ctx.close();}
  };
  const inlineCancel=async(profile,shipment=null)=>{
   if(!activeInline.includes(profile))return;
   check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&lockHeld&&!intent&&['N39F2','N39F3'].includes(profile),'LOCAL_INLINE_N39_RUNTIME_SCOPE');
   const customer=await actor('client');
   try{
    const negative=req('./scripts/recette/canonical/negative-scenarios'),all=(report.checkpoint_refusals??={});
    check(!all[profile],'LOCAL_INLINE_N39_ALREADY_RUN');
    const b=all[profile]={profile,status:'RUNNING',order:{...order},client_id:customer.identity.id,steps:[],pending:null,write_start:report.writes.length};
    if(profile==='N39F3'){check(shipment?.stage==='handed_over','LOCAL_INLINE_N39_SHIPMENT_SCOPE');b.shipment_id=shipment.shipment_id;b.shipment_ref=shipment.shipment_ref;b.shipment_before=await negative.snapJourney(db,b.shipment_ref);}
    save();
    const begin=id=>{check(!b.pending&&id===profile+(b.steps.length?'_CANCEL_EFFECTS_ORACLE':'_CLIENT_CANCEL_ATTEMPT'),'LOCAL_INLINE_N39_STAGE_ORDER');b.pending=id;save();};
    const done=(id,proof)=>{check(b.pending===id,'LOCAL_INLINE_N39_STAGE_DRIFT');b.steps.push({id,state:'PASS',proof});b.pending=null;save();};
    await require('./campaign-import-final').cancelAt({scenario:profile,db,order,scope,customer,market:MARKET,stage:begin,pass:done,post,attest,shot,humanGoto,humanClick,report,negative,oracles});
    check(b.steps.length===2&&!b.pending&&deep(b.steps[0].proof.before,b.steps[0].proof.after),'LOCAL_INLINE_N39_MUTATION');
    if(shipment){b.shipment_after=await negative.snapJourney(db,b.shipment_ref);check(deep(b.shipment_before,b.shipment_after),'LOCAL_INLINE_N39_SHIPMENT_MUTATION');}
    b.write_end=report.writes.length;b.writes=report.writes.slice(b.write_start,b.write_end);check(b.writes.length===1,'LOCAL_INLINE_N39_WRITE_RANGE');b.status='PASS';save();
   }finally{await customer.ctx.close();}
  };
  if(scenario==='N39F1'){await relay.ctx.close();return await cancelAt();}
  async function runImport(relay,mixedCheckpoint=null){
   check(mixed===Boolean(mixedCheckpoint),'LOCAL_IMPORT_MIXED_CHECKPOINT_SCOPE');
   const importItems=basket.filter(b=>b.fulfillment_source==='IMPORT');
   check(importItems.length>0&&(mixed?importItems.length===3&&basket.length===4:importItems.length===basket.length),'LOCAL_IMPORT_BASKET_SCOPE');
   if(!resuming){await relay.ctx.close();stage('HUB_PO');}else check(intent?.stage_id===retained.stage,'LOCAL_C04_RESUME_INTENT');
   let director=await actor('director');const assertGrant=async a=>{const grants=await a.page.request.get('/api/hub/administration');check(grants.ok()&&(await grants.json()).viewer_grants?.purchase_commitment===true,'LOCAL_IMPORT_DIRECTOR_GRANT');};await assertGrant(director);
   const readLines=()=>q(`SELECT pl.id,pl.purchase_order_id,pl.supplier_id,pl.procurement_hub_ref,pl.product_sku_id,pl.quantity,pl.supplier_unit_ref,pl.supplier_unit_price,pl.supplier_currency,oi.order_id,m.code market FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id JOIN markets m ON m.id=o.market_id WHERE o.id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.id`,[order.id]);
   let lines=[];for(let i=0;i<60;i++){lines=await readLines();if(lines.length>=importItems.length)break;await new Promise(r=>setTimeout(r,500));}
   const groups=importBasket.groupPurchaseLines(resuming?lines.map(x=>({...x,purchase_order_id:null})):lines,importItems,order.id,MARKET),pos=[];
   check(lines.every(l=>importItems.some(b=>b.sku_id===l.product_sku_id&&Number(l.supplier_unit_price)===b.supplier_unit_price&&l.supplier_currency===b.supplier_currency)),'LOCAL_IMPORT_CANONICAL_MONEY_DRIFT');
   const existing=new Map();
   if(resuming){
    for(const g of groups){const ids=[...new Set(lines.filter(x=>g.line_ids.includes(x.id)).map(x=>x.purchase_order_id))];check(ids.length===1,'LOCAL_C04_RESUME_GROUP_SPLIT');if(ids[0])existing.set(g.supplier_id,ids[0]);}
    check(existing.size===retained.prepareCount&&new Set(existing.values()).size===existing.size,'LOCAL_C04_RESUME_ACK_DRIFT');
   }
   const readDraft=async(g,po,status='draft')=>{
    const detail=await director.page.request.get('/api/purchasing/po/'+po),d=await detail.json();check(detail.ok()&&d.purchase_order?.id===po&&d.purchase_order.status===status&&d.purchase_order.supplier_id===g.supplier_id&&d.lines?.every(x=>x.order_id===order.id)&&deep(d.lines.map(x=>x.line_id).sort(),g.line_ids),'LOCAL_IMPORT_PO_API_DRIFT');
    const dbLines=(await readLines()).filter(x=>x.purchase_order_id===po);const header=await q('SELECT id,supplier_id,procurement_hub_ref,trigger_mode,status::text FROM purchase_orders WHERE id=$1',[po]);check(deep(dbLines.map(x=>x.id).sort(),g.line_ids)&&header.length===1&&header[0].status===status&&header[0].trigger_mode==='manual'&&header[0].supplier_id===g.supplier_id&&header[0].procurement_hub_ref===g.procurement_hub_ref,'LOCAL_IMPORT_PO_PG_DRIFT');
    return {id:po,supplier_id:g.supplier_id,line_ids:g.line_ids,trigger_mode:header[0].trigger_mode,lines:g.lines.map(l=>({id:l.id,quantity:Number(l.quantity),unit_price:Number(l.supplier_unit_price),currency:l.supplier_currency}))};
   };
   let retainedVendor=null;
   if(resuming){
    for(const g of groups.filter(g=>existing.has(g.supplier_id)))pos.push(await readDraft(g,existing.get(g.supplier_id),['M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_SAV_ORACLE','HUB_KOMBOX_DIRECT'].includes(retained.stage)?'hub_received':retained.stage==='M06_RECEIVING'?'confirmed':'draft'));
    if(retained.stage!=='HUB_PO'){const ordered=x=>[...x].sort((a,b)=>a.id.localeCompare(b.id));check(deep(ordered(pos),ordered(report.steps[2].proof.pos)),'LOCAL_C04_RESUME_PO_EVIDENCE_DRIFT');}
    if(resumeN16)retainedVendor=await require('./campaign-n16-resume').verifyPg(q,pos,report,director.identity.id);
    else if(['M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_SAV_ORACLE'].includes(retained.stage))retainedVendor=await require('./campaign-c04-resume').verifyPurchased(q,pos,report,director.identity.id,{received:['M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_SAV_ORACLE'].includes(retained.stage)});
    await attest();
    const archived=path.join(out,'journey-before-resume-'+randomUUID()+'.json');fs.copyFileSync(marker.report,archived,fs.constants.COPYFILE_EXCL);
    (report.resume_history??=[]).push({archive:path.basename(archived),failure:report.failure,at:new Date().toISOString(),reused_po_ids:pos.map(p=>p.id)});
    if(overlayProof)(report.runtime_overlays??=[]).push({...overlayProof,from_stage:retained.stage,at:new Date().toISOString()});
    delete report.failure;report.verdict='NOT_PROVEN';resumeReady=true;save();console.log('[VERT] REPRISE '+retained.stage+' : '+pos.length+' PO conservees ; checkout et paiement non rejoues');
   }
   for(const g of groups){
    if(existing.has(g.supplier_id))continue;
    if(c04){await director.ctx.close();director=await actor('director');await assertGrant(director);}
    const nav=await humanGoto(director.page,BASE+'/admin',{waitUntil:'domcontentloaded'});check(nav?.headers()['x-admin-generation']==='v44-r0','LOCAL_IMPORT_HUB_GENERATION');
    const mk=director.page.locator('#market');if(await mk.isVisible()&&await mk.inputValue()!==MARKET)await humanSelect(director.page,mk,MARKET);
    await humanClick(director.page,director.page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}));await humanClick(director.page,director.page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}));
    const panel=director.page.frameLocator('iframe:visible').locator('[data-v44-purchase-preparation]');await panel.locator('summary').waitFor({state:'visible',timeout:25000});if(!await panel.evaluate(e=>e.open))await humanClick(director.page,panel.locator('summary'));
    const button=panel.locator('.list-row').filter({hasText:g.supplier_name}).locator('[data-v44-prepare-order='+JSON.stringify(order.id)+']');await button.waitFor({state:'visible',timeout:25000});check(await button.count()===1,'LOCAL_IMPORT_PREPARE_BUTTON_AMBIGUOUS');
    const result=await post(director,'prepare-po','/api/purchasing/po/prepare',b=>b?.supplier_id===g.supplier_id&&b.procurement_hub_ref===g.procurement_hub_ref&&deep([...b.line_ids].sort(),g.line_ids)&&!b.execution_mode,()=>humanClick(director.page,button),[201]);
    const po=result.purchase_order?.id;check(po,'LOCAL_IMPORT_PO_ID');
    const confirmed=await readDraft(g,po);
    await button.waitFor({state:'hidden',timeout:30000});pos.push(confirmed);
   }
   check(pos.length===groups.length&&new Set(pos.map(x=>x.id)).size===pos.length,'LOCAL_IMPORT_PO_COUNT');
   if(c04)check(pos.length===3&&new Set(pos.map(x=>x.supplier_id)).size===3&&pos.every(p=>p.lines.length===1&&p.lines[0].quantity===1),'LOCAL_C04_THREE_PO_SCOPE');
   if(!retained||retained.stage==='HUB_PO')pass('HUB_PO',{pos,screenshot:await shot(director,'03-po')});
   const vendor=require('./campaign-import-vendor');
   const negative=require('./campaign-import-purchasing-edge');
   let inlineActive=null;
   const probe=async(a,key,endpoint,body)=>{
    await attest();const tails=['submit','sent','confirm','authorize-payment'].map(t=>'/api/purchasing/po/'+pos[0]?.id+'/'+t);const receiptEndpoints=['/api/scans/hub/receive','/api/admin/workspaces/operations/market/'+MARKET+'/supply/receipt-checks'];check((vendorEdge||inlineActive!==null)&&!a.ticket&&a.blocked.length===0&&pos.length===1&&(tails.includes(endpoint)||scenario==='N14'&&receiptEndpoints.includes(endpoint)),'LOCAL_PURCHASING_PROBE_SCOPE');
    persistIntent(key,endpoint);const w=report.writes.at(-1);
    const r=await a.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:body,maxRedirects:0,maxRetries:0,timeout:30000});
    const b=await r.json();w.state='HTTP_ACK';w.http=r.status();save();return {http:r.status(),code:b.code||b.error?.code||null,quarantined:b.quarantined===true};
   };
   const checkpoint=async(profile,{po,open,read})=>{
    if(!activeInline.includes(profile))return;
    check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&pos.length===1&&pos[0].id===po.id&&lockHeld&&!inlineActive,'LOCAL_INLINE_REFUSAL_CHECKPOINT_SCOPE');
    check(!report.checkpoint_refusals?.[profile],'LOCAL_INLINE_REFUSAL_ALREADY_RUN');
    const stages=inline.STAGES[profile],b={profile,status:'RUNNING',order:{...order},po_id:po.id,steps:[],pending:null,write_start:report.writes.length};
    (report.checkpoint_refusals??={})[profile]=b;inlineActive=profile;save();
    const begin=id=>{check(!b.pending&&id===stages[b.steps.length],'LOCAL_INLINE_REFUSAL_STAGE_ORDER');b.pending=id;save();console.log('[RUNNING CHECKPOINT] '+id);};
    const done=(id,proof)=>{check(b.pending===id,'LOCAL_INLINE_REFUSAL_STAGE_DRIFT');b.steps.push({id,state:'PASS',proof});b.pending=null;save();};
    try{
     await negative.run({scenario:profile,req,db,order,pos,director,restricted:inlineRestricted,open,read,stage:begin,pass:done,probe,post,attest,shot,humanClick,oracles});
     check(b.pending===null&&b.steps.length===2,'LOCAL_INLINE_REFUSAL_INCOMPLETE');
     b.write_end=report.writes.length;b.writes=report.writes.slice(b.write_start,b.write_end);b.status='PASS';save();console.log('[VERT CHECKPOINT] '+profile);
    }finally{inlineActive=null;}
   };
   const onPriceGap=activeInline.includes('N40')?async(po,read)=>{
    check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&pos.length===1&&po.id===pos[0].id&&po.lines.length===1&&lockHeld&&!inlineActive,'LOCAL_INLINE_N40_RUNTIME_SCOPE');
    const all=(report.checkpoint_refusals??={});check(!all.N40,'LOCAL_INLINE_N40_ALREADY_RUN');
    const line=po.lines[0],typedPrice=Math.round(line.unit_price*1.1*100)/100+0.01;
    const snap=async()=>{
     const [z]=await q(`SELECT to_jsonb(p) header,
      (SELECT jsonb_agg(to_jsonb(pl) ORDER BY pl.id) FROM purchase_lines pl WHERE pl.purchase_order_id=p.id) lines,
      (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=p.id AND authorization_type='purchase_commitment') commitments,
      (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=p.id AND authorization_type='supplier_payment') payment_authorizations,
      (SELECT count(*)::int FROM manual_purchase_executions WHERE purchase_order_id=p.id) manual_executions,
      (SELECT count(*)::int FROM supplier_execution_orders WHERE purchase_order_id=p.id) external_orders,
      (SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=p.id) external_payments,
      (SELECT count(*)::int FROM hub_physical_units WHERE order_id=$2) hub_units,
      (SELECT count(*)::int FROM hub_purchase_allocations WHERE order_id=$2) hub_allocations
      FROM purchase_orders p WHERE p.id=$1`,[po.id,order.id]);check(z?.header?.status==='notified','LOCAL_INLINE_N40_PO_STATUS');return z;
    };
    const b=all.N40={profile:'N40',status:'RUNNING',order:{...order},po_id:po.id,line_id:line.id,quoted:line.unit_price,typed_quantity:line.quantity,typed_price:typedPrice,write_start:report.writes.length,before:await snap()};save();inlineActive='N40';
    try{
     const body=vendor.simulatedPayload(po,true);body.lines[0].confirmed_unit_price=typedPrice;
     const confirm=await probe(director,'negative-N40-confirm','/api/purchasing/po/'+po.id+'/confirm',body);
     check([400,409,422].includes(confirm.http),'LOCAL_INLINE_N40_PRICE_VARIANCE_NOT_REFUSED');await read(po,'notified');
     const oracle=await req('./scripts/recette/canonical/negative-scenarios').oracleN40(db,{orderId:order.id,poId:po.id,confirm,quoted:line.unit_price});
     const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference}),after=await snap();
     check(deep(b.before,after)&&report.writes.length===b.write_start+1,'LOCAL_INLINE_N40_MUTATION');
     Object.assign(b,{confirm,oracle,finance,after,via:'AUTHENTICATED_API_PROBE',screenshot:await shot(director,'n40-price-gap'),write_end:report.writes.length,writes:report.writes.slice(b.write_start),status:'PASS'});save();
    }finally{inlineActive=null;}
   }:null;
   const result=retainedVendor||await vendor.run({root,req,db,market:MARKET,order,pos,director,freshDirector:c04?async()=>{await director.ctx.close();director=await actor('director');await assertGrant(director);return director;}:null,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,check,scenario,restricted:scenario==='N12'?await actor('hub'):null,probe,oracles,checkpoint:activeInline.length?checkpoint:null,onCommitted:activeInline.includes('N39F2')?()=>inlineCancel('N39F2'):null,onPriceGap});
   if(inlineRestricted){await inlineRestricted.ctx.close();inlineRestricted=null;}
   if(scenario==='N39F2'){check(result?.commitment_only===true,'LOCAL_N39F2_COMMITMENT_CHECKPOINT');await director.ctx.close();return await cancelAt();}
   if(scenario==='N27'){
    check(result?.readiness_only===true&&isolatedN27?.profile==='N27'&&isolatedN27.market===MARKET&&isolatedN27.sha===identity.sha&&isolatedN27.passed_tests===1,'LOCAL_N27_ISOLATED_PROOF_REQUIRED');
    stage('N27_REMNANT_CANCEL_SCREEN_PROBE');await director.ctx.close();const admin=await actor('admin');
    try{
     await attest();const before=await orderRead();const readiness=await admin.page.request.get(BASE+'/api/admin/orders/n27-remnant-readiness',{maxRedirects:0,maxRetries:0});check(readiness.ok()&&(await readiness.json()).enabled===false,'LOCAL_N27_ROUTE_GATE_DRIFT');
     const guarded=await admin.page.request.get(BASE+'/api/admin/orders/'+encodeURIComponent(order.reference)+'/n27-remnant-context',{maxRedirects:0,maxRetries:0});check(guarded.status()===409&&(await guarded.json()).code==='N27_RESERVATIONS_NOT_CERTIFIED','LOCAL_N27_ROUTE_NOT_CLOSED');
     const screens=[];for(const [name,url] of [['order-360','/admin/orders/'+encodeURIComponent(order.reference)],['purchasing','/admin/workspaces/purchasing']]){await humanGoto(admin.page,BASE+url,{waitUntil:'domcontentloaded'});check(new URL(admin.page.url()).origin===BASE&&new URL(admin.page.url()).pathname===url,'LOCAL_N27_SCREEN_SCOPE');screens.push({name,screenshot:await shot(admin,'N27-'+name)});}
     check(deep(await orderRead(),before)&&admin.blocked.length===0,'LOCAL_N27_SCREEN_MUTATION');
     pass('N27_REMNANT_CANCEL_SCREEN_PROBE',{screens,staging_gate_refused:true,isolated_service_proof:isolatedN27,same_campaign_order:false});
     assertFinished();report.n27={isolated_service_proof:isolatedN27,screen_probe:screens,staging_gate_refused:true};report.verdict='LOCAL_N27_TWO_LEG_TECHNICAL_ONLY';report.next_stage=null;report.full_chain_certified=false;report.limits=['Real local screen probe; separate isolated PostgreSQL service contract for a distinct collected item and remaining item; synthetic capture/phase facts; not a browser cancellation or payout'];save();fs.unlinkSync(lock);lockHeld=false;return report;
    }finally{await admin.ctx.close();}
   }
   if(vendorEdge){
    report.vendor=result;save();await attest();
    if(scenario==='N14'){report.receipt=await require('./campaign-import-physical').run({root,req,db,market:MARKET,order,pos,director,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,humanCheck,scenario,probe});save();}
    if(['N11','N12','N13','N14','N40'].includes(scenario)){
     assertFinished();report.verdict='LOCAL_'+scenario+'_PURCHASING_REFUSAL_TECHNICAL_ONLY';report.next_stage=null;report.full_chain_certified=false;report.limits=['G6-LOCAL runtime qualification required; exact canonical refusal oracle, simulated supplier scope'];save();fs.unlinkSync(lock);lockHeld=false;return report;
    }
    report.verdict='LOCAL_'+scenario+'_PURCHASING_PREFIX_ONLY';report.next_stage=journal.inspect(journalDir,context).next_stage;report.full_chain_certified=false;report.limits=['Negative gesture not yet connected; checkpoint retained, no PASS'];save();return report;
   }
   report.vendor=result;save();
   const finishLogistics=async proof=>{report.logistics_edge=proof;assertFinished();await attest();report.verdict='LOCAL_'+scenario+'_LOGISTICS_TECHNICAL_ONLY';report.next_stage=null;report.full_chain_certified=false;report.limits=['Real local routes; simulated physical events; no staging execution'];save();fs.unlinkSync(lock);lockHeld=false;return report;};
   const logProbe=async(a,key,endpoint,body)=>{
    await attest();check((logisticsEdge||activeInline.includes('N16')&&report.checkpoint_refusals?.N16?.status==='RUNNING'&&/^n16-(?:early|detach|fill|close|advance)$/.test(key)||activeInline.includes('N17')&&report.checkpoint_refusals?.N17?.status==='RUNNING'&&/^n17-(?:release-hold|release-stage|link|amount|cost|other-market|hub-forwarder|hub-tracking|relay-forwarder)$/.test(key)||activeInline.includes('N18')&&report.checkpoint_refusals?.N18?.status==='RUNNING'&&/^n18-(?:customs-amount|transition)$/.test(key))&&!a.ticket&&a.blocked.length===0&&/^\/api\/admin\/workspaces\/(?:operations|shipping-customs)\/market\/(?:KM|CM|CG)\/(?:boxes\/(?:shipment|[a-f0-9-]{36}\/(?:detach|fill|close|advance|shipment))|international\/EXP-\d{4}-\d{4,}\/(?:transition|link-customs|customs-amount|costs|tracking)|customs\/shipments\/[^/?]+\/release)$/.test(endpoint),'LOCAL_LOGISTICS_PROBE_SCOPE');
    persistIntent(key,endpoint);const w=report.writes.at(-1),r=await a.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:body,maxRedirects:0,maxRetries:0,timeout:30000}),b=await r.json().catch(()=>({}));w.state='HTTP_ACK';w.http=r.status();save();return {http:r.status(),code:b.code||b.error?.code||null};
   };
   const canonicalNegative=req('./scripts/recette/canonical/negative-scenarios');
   const packingActor=(c04||scenario==='N16')?async()=>{
    const prior=director;const agent=await actor('hub');
    const gr=await agent.page.request.get('/api/hub/administration',{maxRedirects:0}),data=await gr.json();
    check(gr.ok()&&data.viewer_grants&&data.viewer_grants.purchase_commitment!==true&&data.viewer_grants.supplier_payment!==true&&agent.identity.id!==prior.identity.id,'LOCAL_C04_PACKING_AGENT_SCOPE');
    await prior.ctx.close();director=agent;return agent;
   }:null;
   if(retained?.shipment&&!retained.departure){await packingActor();console.log('[VERT] REPRISE : KOMBOX '+(retained.shipment.dispatched?'dispatchée':'fermée')+' et expédition conservées, aucune création rejouée');}
   const physical=retained?.shipment?retained.shipment.physical:await require('./campaign-import-physical').run({root,req,db,market:MARKET,order,pos,director,freshDirector:c04?async()=>{await director.ctx.close();director=await actor('director');await assertGrant(director);return director;}:null,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,humanCheck,scenario,probe:logProbe,foreignArticle,mixedCheckpoint,retainedReceipt:retained?.receipt||null,packingActor});
   if(scenario==='N15')return await finishLogistics(physical);
   report.physical=physical;save();
   const onN16=activeInline.includes('N16')?(event,proof)=>{
    check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&lockHeld,'LOCAL_INLINE_N16_SCOPE');
    const all=(report.checkpoint_refusals??={});
    if(event==='begin'){check(!all.N16,'LOCAL_INLINE_N16_ALREADY_RUN');all.N16={profile:'N16',status:'RUNNING',order:{...order},...proof,early_index:report.writes.length};}
    else{const b=all.N16;check(b?.status==='RUNNING','LOCAL_INLINE_N16_NOT_RUNNING');
     if(event==='early'){check(!b.early&&report.writes.length===b.early_index+1,'LOCAL_INLINE_N16_EARLY_RANGE');b.early=proof;}
     else{check(event==='finish'&&b.early&&!b.late,'LOCAL_INLINE_N16_EVENT');b.late=proof;b.late_start=report.writes.length-4;b.writes=[report.writes[b.early_index],...report.writes.slice(b.late_start)];b.status='PASS';}
    }save();
   }:null;
   const departure=retained?.departure||await require('./campaign-import-departure').run({root,req,db,market:MARKET,order,physical,director,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,humanCheck,scenario,probe:logProbe,onN16,retainedShipment:retained?.shipment||null,overlayProof});
   if(scenario==='N16')return await finishLogistics(departure);
   if(c04)check(departure.shipments.length===1&&physical.boxes.length===1&&physical.units===3,'LOCAL_C04_ONE_CONSOLIDATED_SHIPMENT_REQUIRED');
   report.departure=departure;save();await director.ctx.close();
   if(scenario==='N39F3')return await cancelAt();
   if(activeInline.includes('N39F3')){check(departure.shipments.length===1,'LOCAL_INLINE_N39_SHIPMENT_COUNT');await inlineCancel('N39F3',departure.shipments[0]);}
   const carrier=retained?.transport?null:await actor('forwarder');
   if(scenario==='N17'||activeInline.includes('N17')){
    const inlineN17=scenario!=='N17';
    if(inlineN17)check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&lockHeld&&heldCustoms,'LOCAL_INLINE_N17_SCOPE');
    const hub=await actor('director'),localRelay=await actor('relay');
    try{
     check(departure.shipments.length===1,'LOCAL_N17_SCOPE');const sh=departure.shipments[0],ref=sh.shipment_ref,base=await canonicalNegative.snapJourney(db,ref);
     check(base.stage==='handed_over'&&carrier.identity.role==='agent_transitaire','LOCAL_N17_PRECONDITION');
     const other=['KM','CM','CG'].find(m=>m!==MARKET),prefix=m=>'/api/admin/workspaces/shipping-customs/market/'+m+'/international/'+encodeURIComponent(ref),p=prefix(MARKET),proof='SIM-LOCAL-N17-'+ref;
     const action='N17_FORWARDER_ROLE_MARKET_ATTEMPTS';if(!inlineN17)stage(action);const attempts=[];
     const actors={carrier:carrier.identity.id,hub:hub.identity.id,relay:localRelay.identity.id};
     check(new Set(Object.values(actors)).size===3&&hub.identity.role==='agent_hub'&&localRelay.identity.role==='agent_relais','LOCAL_N17_ACTORS');
     const read=await carrier.page.request.get(BASE+p,{maxRedirects:0});check(read.ok()&&(await read.json()).shipment?.reference===ref,'LOCAL_N17_POSITIVE_CONTROL');
     const carrierPage=carrier.page;
     await humanGoto(carrierPage,BASE+'/admin/workspaces/shipping-customs?market='+MARKET,{waitUntil:'domcontentloaded'});
     await carrierPage.locator('[data-international-journey]').first().waitFor({state:'visible',timeout:20000});
     const row=carrierPage.locator('tr').filter({has:carrierPage.getByText(ref,{exact:true})});await row.waitFor({state:'visible',timeout:15000});
     const consult=row.getByRole('button',{name:'Consulter',exact:true});if(await consult.count()===1)await humanClick(null,consult);
     const tasks=await carrierPage.locator('details.kmc-journey-task summary').allInnerTexts();check(tasks.length>0,'LOCAL_N17_TASK_SURVEY_EMPTY');
     check(!tasks.some(t=>/Mainlevée|Lier le dossier douane|Constater les droits/i.test(t)),'LOCAL_N17_ADMIN_TASK_OFFERED');
     const holds=()=>q('SELECT status,held_by,released_by,released_at FROM customs_shipment_holds WHERE shipment_id=$1 ORDER BY held_at',[heldCustoms.id]);const heldBefore=await holds();check(heldBefore.some(h=>h.status==='held'),'LOCAL_N17_HELD_FIXTURE_DRIFT');
     const tests=[[carrier,'release-hold','/api/admin/workspaces/shipping-customs/market/'+MARKET+'/customs/shipments/'+encodeURIComponent(heldCustoms.reference)+'/release',{},[403]],[carrier,'release-stage',p+'/transition',{to_stage:'customs_released',proof_ref:proof},[403]],[carrier,'link',p+'/link-customs',{customs_reference:'SIM-LOCAL-N17-'+ref,proof_ref:proof},[403]],[carrier,'amount',p+'/customs-amount',{amount_kmf:'0',proof_ref:proof},[403]],[carrier,'cost',p+'/costs',{fee_type:'other',amount_kmf:'1',proof_ref:proof},[403]],[carrier,'other-market',prefix(other)+'/transition',{to_stage:'forwarder_received',proof_ref:proof},[403,404]],[hub,'hub-forwarder',p+'/transition',{to_stage:'forwarder_received',proof_ref:proof},[403]],[hub,'hub-tracking',p+'/tracking',{tracking_reference:proof,proof_ref:proof},[403]],[localRelay,'relay-forwarder',p+'/transition',{to_stage:'forwarder_received',proof_ref:proof},[403]]];
     let b=null;
     if(inlineN17){
      const all=(report.checkpoint_refusals??={});check(!all.N17,'LOCAL_INLINE_N17_ALREADY_RUN');
      b=all.N17={profile:'N17',status:'RUNNING',order:{...order},shipment_id:sh.shipment_id,shipment_ref:ref,box_id:sh.box_id,held_fixture_id:heldCustoms.id,held_fixture_ref:heldCustoms.reference,actors,baseline:base,holds_before:heldBefore,write_start:report.writes.length};save();
     }
     for(const [a,key,endpoint,body,allowed] of tests){const r=await logProbe(a,'n17-'+key,endpoint,body);check(allowed.includes(r.http),'LOCAL_N17_WRONG_REFUSAL');check(deep(await holds(),heldBefore),'LOCAL_N17_FOREIGN_HOLD_MUTATED');await canonicalNegative.oracleN17(db,{orderId:order.id,shipmentRef:ref,baseline:base});attempts.push({label:key,http:r.http,code:r.code,via:'AUTHENTICATED_API_PROBE',actor_id:a.identity.id});}
     const evidence={attempts,tasks,positive_read:true,held_fixture_id:heldCustoms.id,screenshot:await shot(carrier,'n17-role-scope')};
     if(!inlineN17){pass(action,evidence);stage('N17_NO_TRANSITION_ORACLE');}
     const oracle=await canonicalNegative.oracleN17(db,{orderId:order.id,shipmentRef:ref,baseline:base});
     if(!inlineN17){pass('N17_NO_TRANSITION_ORACLE',{oracle});return await finishLogistics({scenario,attempts,oracle});}
     b.evidence=evidence;b.oracle=oracle;b.after=await canonicalNegative.snapJourney(db,ref);b.holds_after=await holds();
     check(deep(b.after,base)&&deep(b.holds_after,heldBefore),'LOCAL_INLINE_N17_FINAL_DRIFT');
     b.write_end=report.writes.length;b.writes=report.writes.slice(b.write_start,b.write_end);b.status='PASS';save();console.log('[VERT CHECKPOINT] N17');
    }finally{await hub.ctx.close();await localRelay.ctx.close();if(!inlineN17)await carrier.ctx.close();}
   }
   const transport=retained?.transport||await require('./campaign-import-forwarder').run({root,db,market:MARKET,order,physical,departure,forwarder:carrier,stage,pass,post,attest,shot,humanClick,humanFill,humanSelect,humanCheck});
   report.transport=transport;save();if(carrier)await carrier.ctx.close();
   const administrator=retained?.customs?null:await actor('admin'),hub=retained?.customs?null:await actor(c04?'hub':'director');
   if(c04&&hub)check(transport.shipments.every(x=>x.actor_id===hub.identity.id),'LOCAL_C04_CUSTOMS_HUB_ACTOR_DRIFT');
   const onN18=activeInline.includes('N18')?(event,proof)=>{
    check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&lockHeld,'LOCAL_INLINE_N18_SCOPE');
    const all=(report.checkpoint_refusals??={});
    if(event==='begin'){check(!all.N18,'LOCAL_INLINE_N18_ALREADY_RUN');all.N18={profile:'N18',status:'RUNNING',order:{...order},...proof,write_start:report.writes.length};}
    else{const b=all.N18;check(b?.status==='RUNNING','LOCAL_INLINE_N18_NOT_RUNNING');
     if(event==='released'){check(!b.released_proof&&report.writes.length===b.write_start+4,'LOCAL_INLINE_N18_WRITE_RANGE');b.released_proof=proof;b.write_end=report.writes.length;b.writes=report.writes.slice(b.write_start,b.write_end);}
     else{check(event==='finish'&&b.released_proof&&report.writes.length===b.write_end+2,'LOCAL_INLINE_N18_EVENT');b.oracle=proof.oracle;b.status='PASS';console.log('[VERT CHECKPOINT] N18');}
    }save();
   }:null;
   const customs=retained?.customs||await require('./campaign-import-customs').run({root,db,market:MARKET,order,physical,transport,admin:administrator,hub,stage,pass,post,attest,shot,humanClick,humanFill,humanSelect,scenario,probe:logProbe,negative:canonicalNegative,humanGoto,onN18});
   if(scenario==='N18')return await finishLogistics(customs);
   report.customs=customs;save();if(administrator)await administrator.ctx.close();if(hub)await hub.ctx.close();
   const relayAdapter=require('./campaign-import-relay'),receivingRelay=retained?.pickup?null:await actor('relay');
   const pickupClient=!retained?.pickup&&relayAdapter.requiresPickupClient(scenario)?await actor('client'):null;
   const pickup=retained?.pickup||await relayAdapter.run({req,db,market:MARKET,order,physical,customs,scope,relay:receivingRelay,client:pickupClient,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanPress,humanCheck,scenario,mixedCheckpoint});
   if(['N19','N20'].includes(scenario))return await finishLogistics(pickup);
   const suffix=require('./campaign-import-final');
   report.pickup=pickup;save();
   const poIds=pos.map(x=>x.id);
   if(c04){
    stage('M06_SAV_ORACLE');await attest();
    const snapshot=async()=>({
     items:await q("SELECT i.id,i.sku_id,i.quantity,i.qty_collected,i.qty_refunded,o.status::text,o.payment_status::text,o.simulation_scope FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.id=$1 ORDER BY i.id",[order.id]),
     disputes:await q("SELECT id FROM disputes WHERE order_id=$1 ORDER BY id",[order.id]),
     scans:await q("SELECT id,scanned_by,pickup_method FROM scans WHERE order_id=$1 AND step='collected' ORDER BY id",[order.id])});
    const before=await snapshot();
    if(retained?.pickup){
     const sid=retained.shipment.pickup_session_id;
     const sessions=await q("SELECT id,status,user_id,relais_id,opened_by FROM pickup_client_sessions WHERE id=$1",[sid]);
     const units=await q("SELECT order_id,order_item_id,reference_ordinal,collection_scan_id,scanned_by FROM pickup_client_session_items WHERE session_id=$1 ORDER BY reference_ordinal",[sid]);
     const [sh]=await q("SELECT stage,customs_shipment_id FROM international_shipments WHERE id=$1",[customs.shipments[0].shipment_id]);
     check(sessions.length===1&&sessions[0].status==='CONSUMED'&&sessions[0].user_id===scope.user_id&&sessions[0].relais_id===scope.relais_id&&sessions[0].opened_by===scope.agent_id&&units.length===3&&units.every((u,i)=>u.order_id===order.id&&Number(u.reference_ordinal)===i+1&&u.collection_scan_id===pickup.collection_scan_id&&u.scanned_by===scope.agent_id&&before.items.some(x=>x.id===u.order_item_id))&&new Set(units.map(u=>u.order_item_id)).size===3&&sh?.stage==='relay_received'&&sh.customs_shipment_id===customs.shipments[0].customs_id,'LOCAL_C04_RESUME_COLLECTED_PG_DRIFT');
     console.log('[VERT] REPRISE SAV : 13 checkpoints, session consommee, 3 articles remis ; aucune mutation rejouee');
    }
    check(before.items.length===3&&before.items.every(i=>i.status==='collected'&&i.payment_status==='paid'&&i.simulation_scope==='G6-LOCAL'&&Number(i.quantity)===1&&Number(i.qty_collected)===1&&Number(i.qty_refunded)===0)&&before.disputes.length===0&&before.scans.length===1&&before.scans[0].id===pickup.collection_scan_id,'LOCAL_C04_SAV_BASELINE');
    const savActor=await actor('relay');
    try{
     const pg=savActor.page,nav=await humanGoto(pg,BASE+'/admin',{waitUntil:'domcontentloaded'});
     check(nav?.status()===200&&nav.headers()['x-admin-generation']==='v44-r0','LOCAL_C04_SAV_NATIVE_REQUIRED');
     const frame=pg.frameLocator('#integrated-host iframe:visible'),tab=frame.locator('[data-do="v43-tab"][data-id="sav"]');
     await tab.waitFor({state:'visible',timeout:25000});check(await tab.count()===1,'LOCAL_C04_SAV_TAB_SCOPE');await humanClick(pg,tab);
     const section=frame.locator('[data-relay-return-requests]');await section.waitFor({state:'visible',timeout:25000});
     const lookup=section.locator('form[data-relay-return-lookup]');
     await humanFill(null,lookup.locator('[data-relay-return-reference]'),order.reference);
     const pending=pg.waitForResponse(r=>new URL(r.url()).origin===BASE&&new URL(r.url()).pathname==='/api/relay/returns/eligible'&&r.request().method()==='GET',{timeout:20000});
     const [api]=await Promise.all([pending,humanClick(null,lookup.locator('[data-relay-return-search]'))]);
     check(api.ok()&&new URL(api.url()).searchParams.get('reference')===order.reference,'LOCAL_C04_SAV_HTTP');
     const data=await api.json(),items=(data.items||[]).filter(i=>Number(i.remaining_returnable)>0);
     check(data.order?.reference===order.reference&&items.length===3&&items.every(i=>Number(i.remaining_returnable)===1&&before.items.some(r=>r.id===i.id))&&new Set(items.map(i=>i.id)).size===3,'LOCAL_C04_SAV_THREE_ITEMS_REQUIRED');
     const form=section.locator('form[data-relay-return-create]');await form.waitFor({state:'visible',timeout:20000});
     const product=form.locator('[data-relay-return-product]');const selectedItem=await product.inputValue();check(before.items.some(i=>i.id===selectedItem),'LOCAL_C04_SAV_FORM_ITEM');
     const qty=form.locator('input[aria-label="Quantité concernée"]');check(await qty.inputValue()==='1'&&Number(await qty.getAttribute('max'))===1,'LOCAL_C04_SAV_FORM_QUANTITY');
     check(savActor.blocked.length===0&&!savActor.ticket&&deep(await snapshot(),before),'LOCAL_C04_SAV_READ_MUTATION');
     report.final_oracles=await suffix.finalReadback({db,order,poIds,pickup,negative:canonicalNegative,oracles,attest,operationalOnly:true});
     if(report.final_oracles.eco.n35_pass===false)report.unproven=[...new Set([...(report.unproven||[]),'O-ECO / N35 : coûts constatés non rapprochés ; aucune rentabilité réelle attestée'])];
     pass('M06_SAV_ORACLE',{eligible_items:items.map(i=>({id:i.id,remaining:1})),no_dossier_created:true,independent_pg_readback:true,final_oracles:report.final_oracles,screenshot:await shot(savActor,'15-c04-sav')});
    }finally{await savActor.ctx.close();}
   }else if(scenario==='N37'){
    stage('N37_DOCUMENT_ACCESS');
    const customer=await actor('client'),other=await actor('foreign'),sameRelay=await actor('relay');
    try{const access=await suffix.documentAccess({owner:customer,relay:sameRelay,foreign:other,order,attest});pass('N37_DOCUMENT_ACCESS',access);}
    finally{await customer.ctx.close();await other.ctx.close();await sameRelay.ctx.close();}
    stage('N37_DOCUMENTS_ORACLE');const documents=[];
    for(const poId of poIds)documents.push(await canonicalNegative.oracleN37(db,{orderId:order.id,reference:order.reference,poId}));
    const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
    pass('N37_DOCUMENTS_ORACLE',{documents,finance});
   }else if(scenario==='N36'){
    stage('N36_MANUAL_PROVENANCE_ORACLE');const oracle=await canonicalNegative.oracleN36(db,{orderId:order.id});
    const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
    pass('N36_MANUAL_PROVENANCE_ORACLE',{oracle,finance,typed_aliases_only:true,canonical_manual_fill:true,hardware_scanner_used:false});
   }else if(scenario==='N35'){
    stage('N35_ECO_ORACLE');const eco=await canonicalNegative.oracleN35(db,{orderId:order.id});
    const snapshot=await suffix.economicSnapshot({db,order,classify:req('./services/cost-allocation/cost-types').classifyOrderAllocationCostType});
    check(snapshot.floor_total_equals_detail===true&&snapshot.n3_in_order===false,'LOCAL_N35_INCOMPLETE_ECO_ORACLE');
    pass('N35_ECO_ORACLE',{canonical_allocation_oracle:eco,persisted_floor_oracle:snapshot,canonical_legacy_limits_superseded:['floor_total_equals_detail','n3_separated'],full_economic_certification:false});
   }else if(scenario==='N38'){
    check(isolatedN38?.scope==='DEDICATED_LOCAL_POSTGRES_INTEGRATION_FIXTURE'&&isolatedN38.sha===identity.sha&&isolatedN38.market===MARKET&&isolatedN38.passed_tests===1&&isolatedN38.external_effects===false,'LOCAL_N38_ISOLATED_PROOF_REQUIRED');
    stage('N38_RESUME_DRY_RUN');const admin=await actor('admin');let dryRun;
    try{dryRun=await suffix.dryRun({admin,order,attest,persistIntent,report,save,db,negative:canonicalNegative});}finally{await admin.ctx.close();}
    pass('N38_RESUME_DRY_RUN',dryRun);stage('N38_POSTCOMMIT_ORACLE');
    const oracle=await canonicalNegative.oracleN38(db,{orderId:order.id,reference:order.reference,dryRun});
    const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
    pass('N38_POSTCOMMIT_ORACLE',{oracle,finance,isolated_failure_and_recovery:isolatedN38,same_campaign_order:false,full_postcommit_failure_certification:false});
    report.n38={isolated_failure_and_recovery:isolatedN38,campaign_dry_run:dryRun,proof_scope:'TWO_COMPLEMENTARY_LOCAL_LEGS_NOT_STAGING_CERTIFICATION'};
   }else{
    if(mixed){
     stage('M03_COLLECTED_FINAL');
     const oracle=await mixedOracle.assertMixedPhase(db,order.id,'final');
     const isolation=await mixedCheckpoint.isolation();
     report.final_oracles=await suffix.finalReadback({db,order,poIds,pickup,negative:canonicalNegative,oracles,attest,expectedHandoffs:2});
     pass('M03_COLLECTED_FINAL',{oracle,isolation,first_collection_scan_id:mixedCheckpoint.collection_scan_id,second_collection_scan_id:pickup.collection_scan_id,ordinals:pickup.ordinals,final_oracles:report.final_oracles});
    }else report.final_oracles=await suffix.finalReadback({db,order,poIds,pickup,negative:canonicalNegative,oracles,attest});
   }
   if(activeInline.includes('N38')){
    check(scenario==='M01'&&MARKET==='KM'&&configuration==='C01'&&lockHeld&&report.final_oracles&&pickup.order_status==='collected','LOCAL_INLINE_N38_RUNTIME_SCOPE');assertFinished();
    const admin=await actor('admin');try{
     const all=(report.checkpoint_refusals??={});check(!all.N38,'LOCAL_INLINE_N38_ALREADY_RUN');
     const b=all.N38={profile:'N38',status:'RUNNING',order:{...order},collection_scan_id:pickup.collection_scan_id,admin_id:admin.identity.id,isolated_failure_and_recovery:inlineIsolatedN38,same_campaign_order:false,full_postcommit_failure_certification:false,write_start:report.writes.length};save();
     const dryRun=await suffix.dryRun({admin,order,attest,persistIntent,report,save,db,negative:canonicalNegative});
     const oracle=await canonicalNegative.oracleN38(db,{orderId:order.id,reference:order.reference,dryRun}),finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
     check(report.writes.length===b.write_start+1&&admin.blocked.length===0,'LOCAL_INLINE_N38_WRITE_RANGE');
     Object.assign(b,{dry_run:dryRun,oracle,finance,write_end:report.writes.length,writes:report.writes.slice(b.write_start),status:'PASS'});save();console.log('[VERT CHECKPOINT] N38');
    }finally{await admin.ctx.close();}
   }
   assertFinished();await attest();report.verdict=c04?'LOCAL_M06_C04_THREE_PO_SINGLE_BOX_TECHNICAL_ONLY':mixed?'LOCAL_M03_TWO_PICKUPS_SAME_ORDER_TECHNICAL_ONLY':finalEdge?'LOCAL_'+scenario+'_SUFFIX_TECHNICAL_ONLY':'LOCAL_IMPORT_NOMINAL_WITH_FINAL_ORACLES_TECHNICAL_ONLY';report.next_stage=null;report.full_chain_certified=false;report.limits=[c04?'Exact qualified synthetic C04; supplier and physical events simulated; no external payment or full certification':'Fixed-quote local scope; simulated physical and supplier events; no hardware proof; no full certification',...(report.unproven||[]),...(!finalEdge?['Economic reconciliation remains a separate obligation; no actual profitability certification']:[])];save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  if(importing&&!mixed)return await runImport(relay);
  stage('LOCAL_RELAY_AVAILABLE');
  const frame=relay.page.frameLocator('#integrated-host iframe:visible'),app=frame.locator('#app');
  const tab=app.locator('[data-do="v43-tab"][data-id="tri"]');await tab.waitFor({state:'visible',timeout:25000});check(await tab.count()===1,'LOCAL_STOCK_RECEIPT_TAB_AMBIGUOUS');await humanClick(relay.page,tab);
  const card=app.locator('[data-v44-local-receipt='+JSON.stringify(order.reference)+']');await card.waitFor({state:'visible',timeout:30000});check(await card.count()===1,'LOCAL_STOCK_RECEIPT_CARD_AMBIGUOUS');
  const note='SIMULATED-LOCAL-M02-'+order.reference;await humanCheck(null,card.locator('[data-local-proof]'));await humanFill(null,card.locator('[data-local-note]'),note);
  await uiPost(relay,frame,card.locator('[data-do="relay-local-receipt"]'),'local-receipt','/api/orders/'+order.id+'/local-relay-receipt',{physical_received:true,note});
  await card.waitFor({state:'detached',timeout:25000});o=await orderRead();check(mixed?o.status!=='collected':o.status==='available','LOCAL_STOCK_RECEIPT_STATUS');
  const receipts=await q('SELECT r.ordinal,r.local_scan_id,r.shipment_receipt_id,i.fulfillment_source::text,i.sku_id FROM order_reference_unit_receipts r JOIN order_items i ON i.id=r.order_item_id WHERE r.order_id=$1',[order.id]);
  check(receipts.length===1&&Number.isSafeInteger(Number(receipts[0].ordinal))&&Number(receipts[0].ordinal)>0&&(mixed||Number(receipts[0].ordinal)===1)&&receipts[0].local_scan_id&&!receipts[0].shipment_receipt_id&&receipts[0].fulfillment_source==='LOCAL_STOCK'&&receipts[0].sku_id===fixture.sku_id,'LOCAL_STOCK_RECEIPT_V2_DRIFT');
  const localOrdinal=Number(receipts[0].ordinal);
  const localIsolation=async()=>{
   const facts=await q("SELECT (SELECT count(*)::int FROM purchase_lines p JOIN order_items i ON i.id=p.order_item_id WHERE i.order_id=$1 AND i.fulfillment_source='LOCAL_STOCK') po,(SELECT count(*)::int FROM hub_purchase_allocations a JOIN order_items i ON i.id=a.order_item_id WHERE i.order_id=$1 AND i.fulfillment_source='LOCAL_STOCK') hub,(SELECT count(*)::int FROM international_shipment_relay_receipts r JOIN order_items i ON i.id=r.order_item_id WHERE i.order_id=$1 AND i.fulfillment_source='LOCAL_STOCK') transport,(SELECT count(*)::int FROM local_stock_allocations a WHERE a.order_id=$1 AND a.consumed_at IS NOT NULL AND a.released_at IS NULL) consumed",[order.id]);
   check(facts.length===1&&facts[0].po===0&&facts[0].hub===0&&facts[0].transport===0&&facts[0].consumed===1,'LOCAL_M03_LOCAL_LANE_DRIFT');return facts[0];
  };
  pass('LOCAL_RELAY_AVAILABLE',{oracle:mixed?{...(await mixedOracle.assertMixedPhase(db,order.id,'local_available')),isolation:await localIsolation()}:await oracles.assertNoHubOrTransport(db,order.id,'available'),screenshot:await shot(relay,'03-receipt')});
  if(scenario==='N30'||activeInline.includes('N30')){
   const inlineN30=scenario!=='N30';
   const admin=await actor('admin');
   try{
    await attest();if(!inlineN30)stage('N30_TRUTH_COMPARE');
    const before=await orderRead(),writes=report.writes.length;
    check(typeof before.simulation_scope==='string'&&before.simulation_scope.length>0,'LOCAL_N30_PREREQ_SIMULATION_SCOPE');
    let b=null;if(inlineN30){check(scenario==='N32'&&MARKET==='KM'&&lockHeld,'LOCAL_INLINE_N30_RUNTIME_SCOPE');const all=(report.checkpoint_refusals??={});check(!all.N30,'LOCAL_INLINE_N30_ALREADY_RUN');b=all.N30={profile:'N30',status:'RUNNING',order:{...order},admin_id:admin.identity.id,before,write_start:writes};save();}
    const get=async endpoint=>{check(!admin.ticket&&admin.blocked.length===0,'LOCAL_N30_READ_SCOPE');const response=await admin.page.request.get(BASE+endpoint,{maxRedirects:0,maxRetries:0,timeout:30000});check(response.status()===200,'LOCAL_N30_READ_HTTP_'+response.status());return response.json();};
    const detail=await get('/api/admin/entities/orders/'+encodeURIComponent(order.reference));
    const dashboard=await get('/api/admin/dashboard/commerce?period=7');
    const reads=projectDashboardTruth(detail,dashboard,before.simulation_scope);
    check(admin.blocked.length===0&&writes===report.writes.length&&deep(before,await orderRead()),'LOCAL_N30_READ_MUTATION_OR_SCOPE_DRIFT');
    const evidence={...reads,via:'AUTHENTICATED_CHROMIUM_CONTEXT_GET_NOT_UI'};
    if(!inlineN30){pass('N30_TRUTH_COMPARE',evidence);stage('N30_TRUTH_ORACLE');}await attest();
    const oracle=await req('./scripts/recette/canonical/negative-scenarios').oracleN30(db,{orderId:order.id,...reads});
    check(oracle.order_360_matches_pg===true&&oracle.order_in_window===true&&oracle.order_simulation_scope===before.simulation_scope&&Number(oracle.scoped_fixtures_excluded_kmf)>0,'LOCAL_N30_CANONICAL_ORACLE_INCOMPLETE');
    check(admin.blocked.length===0&&writes===report.writes.length&&deep(before,await orderRead()),'LOCAL_N30_ORDER_MUTATED_DURING_ORACLE');
    if(inlineN30){Object.assign(b,{reads:evidence,oracle,after:await orderRead(),write_end:report.writes.length,writes:[],status:'PASS'});check(deep(b.before,b.after),'LOCAL_INLINE_N30_FINAL_DRIFT');save();console.log('[VERT CHECKPOINT] N30');}
    else{pass('N30_TRUTH_ORACLE',{oracle});assertFinished();await attest();report.verdict='LOCAL_N30_DASHBOARD_TRUTH_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Authenticated GET through Chromium context, not dashboard UI navigation proof; available simulated order retained; marked admin and quiet window required'];save();fs.unlinkSync(lock);lockHeld=false;return report;}
   }finally{await admin.ctx.close();}
  }
  if(crossMarket){
   const customer=await actor('client'),hub=await actor('hub');
   report.cross_market=await relayEdges.crossMarket({db,order,foreign:foreignOrder,scope,market:MARKET,BASE,relay,customer,hub,stage,pass,attest,persistIntent,report,save,humanGoto,negative:req('./scripts/recette/canonical/negative-scenarios'),oracles});
   await customer.ctx.close();await hub.ctx.close();assertFinished();await attest();report.verdict='LOCAL_N32_CROSS_MARKET_TECHNICAL_ONLY';report.full_chain_certified=false;save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  if(scenario==='N31'){
   stage('N31_FX_SNAPSHOT_ORACLE');
   const fx=await req('./scripts/recette/canonical/negative-scenarios').oracleN31(db,{orderId:order.id,market:MARKET});
   pass('N31_FX_SNAPSHOT_ORACLE',{oracle:fx});
   assertFinished();await attest();report.verdict='LOCAL_N31_DISPLAY_SNAPSHOT_4_OF_4';report.full_chain_certified=false;
   report.limits=['Display snapshot and fixed parity only; refund not exercised; separate available order retained'];save();
   fs.unlinkSync(lock);lockHeld=false;return report;
  }
  const edgeStage=relayV2?relayEdges.CELLS[scenario].stages[0]:scenario==='N28'?'N28_NETWORK_FAILURE_RETRY':'LOCAL_CLIENT_PICKUP';stage(edgeStage);const pickupCard=await require('./m06-stage-checkpoint').waitPickupOrderCard(relay.page,app,frame,order.reference,humanClick);
  const c=await actor('client'),cp=c.page;await humanGoto(cp,BASE+'/boutique/?market='+MARKET,{waitUntil:'domcontentloaded'});
  const eligible=await cp.request.get('/api/pickup/client-session/relays'),data=await eligible.json(),available=data.relays?.filter(x=>x.relais_id===scope.relais_id)||[];
  check(eligible.ok()&&available.length===1&&available[0].available===1&&available[0].orders===1,'LOCAL_STOCK_PICKUP_SCOPE');
  const nav=cp.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]');await nav.waitFor({state:'visible',timeout:20000});check(await nav.count()===1,'LOCAL_STOCK_TRACK_NAV');await humanClick(cp,nav);
  const withdrawal=cp.locator('#k-track-view [data-withdrawal-relay='+JSON.stringify(scope.relais_id)+']');await withdrawal.waitFor({state:'visible',timeout:25000});
  const codeEl=withdrawal.locator('[data-withdrawal-code]'),issue=withdrawal.locator('button.k-withdrawal-action');
  check(await withdrawal.count()===1&&await codeEl.count()===0&&await issue.count()===1&&await issue.isEnabled(),'LOCAL_STOCK_CREDENTIAL_CONTROL');
  const issued=await post(c,'credential','/api/pickup/client-session/credential',b=>deep(b,{relais_id:scope.relais_id}),()=>humanClick(null,issue),[201]);
  await codeEl.waitFor({state:'visible',timeout:20000});await withdrawal.locator('img.k-withdrawal-qr').waitFor({state:'visible',timeout:10000});
  const code=await codeEl.getAttribute('data-withdrawal-code');check(/^[A-HJ-NP-Z2-9]{8}$/.test(code||'')&&issued.code===code,'LOCAL_STOCK_CREDENTIAL_DRIFT');
  const sessionRows=await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",[scope.user_id,scope.relais_id,hash(code)]);
  check(sessionRows.length===1,'LOCAL_STOCK_CREDENTIAL_PG');const sid=sessionRows[0].id;
  // Use the very same V44 credential and local fixture for each edge. No legacy collect endpoint.
  const onForwardProof=activeInline.includes('N21')?async(evidence,oracle)=>{
   check(scenario==='N22'&&MARKET==='KM'&&lockHeld,'LOCAL_INLINE_N21_RUNTIME_SCOPE');
   const b=report.checkpoint_refusals?.N21;check(b?.status==='RUNNING'&&evidence.session_id===sid,'LOCAL_INLINE_N21_NOT_RUNNING');
   b.foreign_agent_id=evidence.foreign_agent_id;b.foreign_relais_id=evidence.foreign_relais_id;b.evidence=evidence;b.oracle=oracle;
   b.screenshot=await shot(relay,'n21-inline-forward');b.write_end=report.writes.length;b.writes=report.writes.slice(b.write_start,b.write_end);check(b.writes.length===5,'LOCAL_INLINE_N21_WRITE_RANGE');b.status='PASS';save();
  }:null;
  const v2edge=relayV2?await relayEdges.v2({scenario,db,order,scope,sid,code,relay,client:c,actor,attest,persistIntent,report,save,BASE,oracles,secondOrder,refs,negative:req('./scripts/recette/canonical/negative-scenarios'),onForwardProof}):null;
  if(activeInline.includes('N29')){
   check(['N21','N22'].includes(scenario)&&MARKET==='KM'&&lockHeld&&v2edge,'LOCAL_INLINE_N29_RUNTIME_SCOPE');
   const expiredRelay=await actor('relay');
   try{
    check(expiredRelay.ctx!==relay.ctx&&expiredRelay.identity.id===scope.agent_id,'LOCAL_INLINE_N29_CONTEXT_SCOPE');
    const all=(report.checkpoint_refusals??={});check(!all.N29,'LOCAL_INLINE_N29_ALREADY_RUN');
    const b=all.N29={profile:'N29',status:'RUNNING',order:{...order},session_id:sid,agent_id:scope.agent_id,client_id:scope.user_id,write_start:report.writes.length};save();
    const edge=await relayEdges.v2({scenario:'N29',db,order,scope,sid,code,relay:expiredRelay,client:c,actor,attest,persistIntent,report,save,BASE,oracles,secondOrder,refs,negative:req('./scripts/recette/canonical/negative-scenarios')});
    b.evidence=await edge.beforeOpen();b.oracle=await edge.oracle();b.screenshot=await shot(relay,'n29-inline-refusals');
    b.write_end=report.writes.length;b.writes=report.writes.slice(b.write_start,b.write_end);check(b.writes.length===2,'LOCAL_INLINE_N29_WRITE_RANGE');b.status='PASS';save();
   }finally{await expiredRelay.ctx.close();}
  }
  if(scenario!=='N29')await c.ctx.close();
  const finishEdge=async(proof)=>{
   pass(edgeStage,proof);const oracleId=relayEdges.CELLS[scenario].stages[1];stage(oracleId);
   const facts=await v2edge.oracle();pass(oracleId,facts);assertFinished();await attest();report.verdict='LOCAL_'+scenario+'_V2_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Real V44 local candidate; no external effects; qualification by global campaign remains required'];save();fs.unlinkSync(lock);lockHeld=false;return report;
  };
  if(v2edge&&['N23','N29'].includes(scenario))return await finishEdge(await v2edge.beforeOpen());
  if(onForwardProof){const all=(report.checkpoint_refusals??={});check(!all.N21,'LOCAL_INLINE_N21_ALREADY_RUN');all.N21={profile:'N21',status:'RUNNING',order:{...order},session_id:sid,agent_id:scope.agent_id,write_start:report.writes.length};save();}
  if(v2edge&&['N21','N22'].includes(scenario))await v2edge.beforeOpen();
  await humanClick(relay.page,pickupCard.locator('[data-do="pickup-open"]'));const field=frame.locator('#pickupCode');check(await field.getAttribute('type')==='password','LOCAL_STOCK_CODE_NOT_MASKED');await humanFill(relay.page,field,code);
  const opened=await uiPost(relay,frame,frame.locator('[data-do="pickup-auth"]'),'open','/api/pickup/client-session/open',{credential:code});
  const art=refs.projectUnit(order.reference,localOrdinal);
  check(opened.sessionId===sid&&exactLocalPickupOrders(opened,order,art,0),'LOCAL_STOCK_OPEN_SCOPE');
  const active=frame.locator('#pickupActive');await active.getByRole('heading',{name:'Retrait autorisé',exact:true}).waitFor({state:'visible',timeout:25000});await active.getByText('0 / 1 scanné(s)',{exact:true}).waitFor({state:'visible',timeout:25000});
  if(v2edge&&['N21','N22'].includes(scenario))return await finishEdge(await v2edge.afterOpen(art));
  const scan=await uiPost(relay,frame,active.locator('[data-do="pickup-attest-local"][data-id='+JSON.stringify(art.article_reference)+']'),'attest-unit','/api/pickup/client-session/'+sid+'/scan',{code:'ARTICLE:'+art.article_reference});
  check(exactLocalScan(scan,order,art),'LOCAL_STOCK_SCAN_SCOPE');
  await active.getByText('1 / 1 scanné(s)',{exact:true}).waitFor({state:'visible',timeout:25000});
  const selected=await q('SELECT reference_ordinal,collection_scan_id FROM pickup_client_session_items WHERE session_id=$1 AND order_id=$2',[sid,order.id]);check(selected.length===1&&Number(selected[0].reference_ordinal)===localOrdinal&&!selected[0].collection_scan_id,'LOCAL_STOCK_SCAN_PG_DRIFT');
  if(mixed){await mixedOracle.assertMixedPhase(db,order.id,'local_available');await localIsolation();}else await oracles.assertNoHubOrTransport(db,order.id,'available');
  if(v2edge&&scenario==='N24')return await finishEdge(await v2edge.concurrentConfirm(art));
  if(scenario==='N28'){
   const endpoint='/api/pickup/client-session/'+sid,finish=active.locator('[data-do="pickup-finish"]'),toast=frame.locator('#toast');
   const pgState=async()=>{
    const [state]=await q("SELECT o.status::text AS order_status,s.status::text AS session_status,(SELECT count(*)::int FROM scans x WHERE x.order_id=o.id AND x.step='collected') scans,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id AND i.order_id=o.id AND i.reference_ordinal=$3) unit_count,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id AND i.order_id=o.id AND i.reference_ordinal=$3 AND i.collection_scan_id IS NOT NULL) collected_units FROM orders o CROSS JOIN pickup_client_sessions s WHERE o.id=$1 AND s.id=$2 AND s.user_id=o.user_id AND s.relais_id=o.relais_id",[order.id,sid,localOrdinal]);return state;
   };
   const reconcile=async expected=>{
    await attest();check(!relay.ticket&&relay.blocked.length===0,'LOCAL_N28_RECONCILE_SCOPE');
    const beforeWrites=report.writes.length,read=relay.page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='GET',{timeout:30000});
    const verify=active.locator('[data-do="pickup-auth"]');
    check(await verify.count()===1&&await verify.isEnabled(),'LOCAL_N28_RECONCILE_CONTROL_MISSING');
    check(await active.locator('#pickupCode').inputValue()==='','LOCAL_N28_RECONCILE_REQUIRES_NEW_CREDENTIAL');
    await humanClick(relay.page,verify);
    const response=await read,body=await response.json();check(response.status()===200&&body.sessionId===sid&&body.status===expected,'LOCAL_N28_SESSION_READBACK_DRIFT');
    if(expected==='OPEN'){
     check(exactLocalPickupOrders(body,order,art,1),'LOCAL_N28_OPEN_READBACK_UNIT_DRIFT');
     await finish.waitFor({state:'visible',timeout:20000});await active.getByText('1 / 1 scanné(s)',{exact:true}).waitFor({state:'visible',timeout:20000});
    }else await active.waitFor({state:'detached',timeout:20000});
    await toast.filter({hasText:'Session relue par le serveur.'}).waitFor({state:'visible',timeout:20000});
    check(relay.blocked.length===0&&report.writes.length===beforeWrites,'LOCAL_N28_RECONCILE_MUST_BE_READ_ONLY');
    return {http:200,status:expected,via:'NATIVE_VERIFY_CODE_GET'};
   };
   const fault=async kind=>{
    await attest();check(!relay.ticket&&relay.blocked.length===0&&await finish.count()===1&&await finish.isEnabled(),'LOCAL_N28_CONFIRM_NOT_READY');
    const ticket={key:'n28-'+kind.toLowerCase(),endpoint:endpoint+'/confirm',validate:b=>deep(b,{}),count:0,fault:kind};relay.ticket=ticket;
    try{
     const event=kind==='HTTP500'?relay.page.waitForResponse(r=>r.url()===BASE+ticket.endpoint&&r.request().method()==='POST',{timeout:35000}):relay.page.waitForEvent('requestfailed',{predicate:r=>r.url()===BASE+ticket.endpoint&&r.method()==='POST',timeout:35000});
     await humanClick(relay.page,finish);const response=await event;
     if(kind==='HTTP500')check(response.status()===500,'LOCAL_N28_EXPECTED_HTTP500');
     else check(ticket.serverConfirmed===true&&ticket.serverHttp===200,'LOCAL_N28_LOST_SERVER_COMMIT_UNCERTAIN');
     await toast.filter({hasText:'Résultat non confirmé.'}).waitFor({state:'visible',timeout:20000});
     await finish.waitFor({state:'detached',timeout:20000});check(ticket.count===1&&relay.blocked.length===0,'LOCAL_N28_UNEXPECTED_REPLAY');
     return {kind,request_seen:true,client_saw_failure:true,screen_claims_success:false,server_http:kind==='HTTP500'?null:ticket.serverHttp,screenshot:await shot(relay,'n28-'+kind.toLowerCase())};
    }finally{relay.ticket=null;}
   };
   assertN28State(await pgState(),false);
   const http500=await fault('HTTP500');const after500=await pgState();assertN28State(after500,false);
   await oracles.assertNoHubOrTransport(db,order.id,'available');
   const beforeRetry=await reconcile('OPEN');assertN28State(await pgState(),false);
   const lost=await fault('RESPONSE_LOST');const afterLost=await pgState();assertN28State(afterLost,true);
   const afterRetry=await reconcile('CONSUMED');const final=await pgState();assertN28State(final,true);check(deep(final,afterLost),'LOCAL_N28_DUPLICATE_EFFECT_AFTER_RECONCILE');
   const writes=report.writes.filter(w=>w.endpoint===endpoint+'/confirm');
   check(writes.length===2&&writes[0].state==='SIMULATED_NO_SERVER_REQUEST'&&writes[1].state==='SERVER_RESPONSE_LOST_TO_UI','LOCAL_N28_CONFIRM_COUNT_DRIFT');
   pass(edgeStage,{attempts:[http500,lost],after_http500:after500,after_lost_response:afterLost,retry_before_commit:beforeRetry,reconcile_after_commit:afterRetry,committed_before_retry:true,actual_confirm_posts:1});
   stage('N28_SINGLE_EFFECT_ORACLE');await attest();
   const oracle=await req('./scripts/recette/canonical/negative-scenarios').oracleN28(db,{orderId:order.id,committedBeforeRetry:true,assertNoHubOrTransport:oracles.assertNoHubOrTransport});
   pass('N28_SINGLE_EFFECT_ORACLE',{oracle,final_session:final});assertFinished();await attest();
   report.verdict='LOCAL_N28_NATIVE_RECONCILIATION_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Injected browser transport faults; one real confirm and two native GET reconciliations; no blind POST replay after commit'];save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  const result=await uiPost(relay,frame,active.locator('[data-do="pickup-finish"]'),'confirm','/api/pickup/client-session/'+sid+'/confirm',{});
  check(result.success===true&&result.orders?.length===1&&result.orders[0].order_id===order.id&&result.orders[0].units===1&&(mixed?result.orders[0].order_status!=='collected'&&result.orders[0].partial===true&&result.needs_new_credential===true&&deep(result.orders[0].article_references,[art]):result.orders[0].order_status==='collected'),'LOCAL_STOCK_CONFIRM_SCOPE');
  await active.waitFor({state:'detached',timeout:25000});
  const final=await q("SELECT s.status,i.reference_ordinal,i.collection_scan_id FROM pickup_client_sessions s JOIN pickup_client_session_items i ON i.session_id=s.id WHERE s.id=$1 AND i.order_id=$2",[sid,order.id]);
  check(final.length===1&&final[0].status==='CONSUMED'&&Number(final[0].reference_ordinal)===localOrdinal&&final[0].collection_scan_id,'LOCAL_STOCK_FINAL_SESSION_DRIFT');
  const oracle=mixed?{...(await mixedOracle.assertMixedPhase(db,order.id,'local_collected')),isolation:await localIsolation()}:await oracles.assertNoHubOrTransport(db,order.id,'collected');
  pass('LOCAL_CLIENT_PICKUP',{oracle,screenshot:await shot(relay,'04-pickup'),manual_v2_attestation:true});
  if(savEdge){
   let onN25=null;
   if(activeInline.includes('N25')){
    check(scenario==='N26b'&&MARKET==='KM'&&lockHeld,'LOCAL_INLINE_N25_RUNTIME_SCOPE');
    const all=(report.checkpoint_refusals??={});check(!all.N25,'LOCAL_INLINE_N25_ALREADY_RUN');
    const b=all.N25={profile:'N25',status:'RUNNING',order:{...order},relay_id:scope.relais_id,write_start:report.writes.length};save();
    onN25=proof=>{check(b.status==='RUNNING'&&report.writes.length===b.write_start+5,'LOCAL_INLINE_N25_WRITE_RANGE');Object.assign(b,proof,{write_end:report.writes.length,writes:report.writes.slice(b.write_start),status:'PASS'});save();console.log('[VERT CHECKPOINT] N25');};
   }
   report.sav=await relayEdges.sav({scenario,db,order,scope,relay,actor,market:MARKET,BASE,stage,pass,post,attest,persistIntent,report,save,shot,humanGoto,humanFill,humanClick,humanSelect,negative:req('./scripts/recette/canonical/negative-scenarios'),oracles,onN25});
   assertFinished();await attest();report.verdict='LOCAL_'+scenario+'_SAV_TECHNICAL_ONLY';report.full_chain_certified=false;report.limits=['Native SAV and internal wallet only; no external payment; not yet executed in global campaign'];save();fs.unlinkSync(lock);lockHeld=false;return report;
  }
  if(mixed){
   stage('M03_NOT_COLLECTED');
   const fact=await mixedOracle.assertMixedPhase(db,order.id,'local_collected');
   const scan=await q("SELECT id,scanned_by,pickup_method,pickup_relais_id FROM scans WHERE order_id=$1 AND step='collected'",[order.id]);
   check(scan.length===1&&scan[0].id===final[0].collection_scan_id&&scan[0].scanned_by===scope.agent_id&&scan[0].pickup_method==='PICKUP_CODE'&&scan[0].pickup_relais_id===scope.relais_id,'LOCAL_M03_PARTIAL_PROOF_DRIFT');
   check((await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[scope.user_id,scope.relais_id])).length===0,'LOCAL_M03_PARTIAL_CREDENTIAL_NOT_CONSUMED');
   pass('M03_NOT_COLLECTED',{oracle:fact,local_ordinal:localOrdinal,collection_scan_id:scan[0].id,isolation:await localIsolation(),needs_new_credential:true});
   await attest();report.mixed_first_pickup={local_ordinal:localOrdinal,collection_scan_id:scan[0].id,session_id:sid};save();
   return await runImport(relay,{local_ordinal:localOrdinal,collection_scan_id:scan[0].id,session_id:sid,isolation:localIsolation});
  }
  assertFinished();await attest();report.verdict='LOCAL_M02_TECHNICAL_4_OF_4';report.full_chain_certified=false;report.limits=['One local unit; native V2 manual attestation; finance/doc/notification full certification not yet run'];save();
  fs.unlinkSync(lock);lockHeld=false;console.log('RAPPORT '+path.join(out,'journey.json'));return report;
 }catch(e){report.failure={stage:phase,reason:safe(e)};if(browser&&(e?.name==='TimeoutError'||phase==='M06_FORWARDER')){try{const pages=browser.contexts().flatMap(c=>c.pages());const local=pages.filter(p=>{try{const u=new URL(p.url());return u.origin===BASE&&/^\/(?:admin|dashboards)(?:\/|$)/.test(u.pathname);}catch{return false;}});const captures=[];for(const [i,page] of local.slice(0,5).entries()){try{const file=path.join(out,'failure-ui-'+(i+1)+'.png');await page.screenshot({path:file,animations:'disabled',timeout:3000});captures.push({path:new URL(page.url()).pathname,file:path.basename(file),screenshot:hash(fs.readFileSync(file))});}catch{}}if(captures.length)report.failure.ui={captures,operation:String(e.message||'').replace(/KQ1_[A-F0-9]{32}/gi,'[QR masqué]').slice(0,2400)};}catch{}}report.verdict='BLOCKED';save();console.log('[ROUGE] '+phase+' '+report.failure.reason);console.log('RAPPORT '+path.join(out,'journey.json'));throw Error(report.failure.reason);}
 finally{if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});save();}
}
module.exports={matchesCheckout,selectStockSku,exactLocalPickupOrders,exactLocalScan,pickActorScope,projectDashboardTruth,assertN28State,STOCK_REFS,run,admission};
