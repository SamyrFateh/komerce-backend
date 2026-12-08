/** @komerce-arch-lite
 * @role g6-real-buyer-cash-bound-adapters
 * @domain orders
 * @layer script
 * @owner backend-core
 * @purpose Execute only BUYER and RELAY_CASH on a fresh staging order via existing Chromium scripts.
 * @impact-areas staging-only
 */
'use strict';
const {marketProfile,PROFILES}=require('./market-profile');
const {SCENARIO_STAGE_IDS}=require('./stage-registry');
const {createM03ImportStages}=require('./m03-import-stages');
const multiPo=require('./multi-po');
const oracles=require('./local-stock-oracles');
const m03=require('./m03-oracles');
const {readSellable,selectMixedBasket}=require('./m03-prereq');
const {isCentralHubOnOrderSku}=require('../../../services/central-hub-on-order');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {confirmTarget}=require('../target-guard');
const {attestHealthVersion,fetchHealthReadOnly}=require('./health-read-only-retry');
const {redact}=require('./observability');
const ROOT=path.resolve(__dirname,'../../..');
const BASE='https://komerce-backend-production.up.railway.app';
const REPORT_PATH=Object.freeze({
 BUYER:'test-results/g6-p2-buyer-order/report.json',
 RELAY_CASH:'test-results/g6-a-relay-cash/report.json',
 HUB_PO:'test-results/g6-p3-kuyiyuk/evidence.json',
 HUB_COMMITMENT:'test-results/g6-hub-commitment/report.json',
 HUB_VENDOR_READINESS:'test-results/g6-hub-vendor-readiness/report.json',
 HUB_VENDOR_SIMULATION:'test-results/g6-hub-vendor-simulation/report.json',
 HUB_RECEIVING:'test-results/g6-hub-receiving/report.json',
 HUB_RECEIVING_READBACK:'test-results/g6-hub-receiving-readback/report.json',
 HUB_KOMBOX_DIRECT:'test-results/g6-hub-kombox-direct/report.json',
 HUB_SHIPMENT:'test-results/g6-hub-shipment/report.json',
 FORWARDER:'test-results/g6-canonical-forwarder/report.json',
 CUSTOMS:'test-results/g6-canonical-customs/report.json',
 RELAY_RECEIPT:'test-results/g6-canonical-relay-receipt/report.json',
 CLIENT_PICKUP:'test-results/g6-canonical-client-pickup/report.json',
 M06_FORWARDER:'test-results/g6-canonical-forwarder/report.json',
 M06_CUSTOMS:'test-results/g6-canonical-customs/report.json',
 M06_RELAY_RECEIPT:'test-results/g6-canonical-relay-receipt/report.json',
 M06_CLIENT_PICKUP:'test-results/g6-canonical-client-pickup/report.json',
 LOCAL_RELAY_AVAILABLE:'test-results/g6-local-relay-available/report.json',
 LOCAL_CLIENT_PICKUP:'test-results/g6-local-client-pickup/report.json',
 M03_NOT_COLLECTED:'test-results/g6-m03-not-collected/report.json',
 M03_COLLECTED_FINAL:'test-results/g6-m03-collected-final/report.json',
 M06_MANUAL_PURCHASE:'test-results/g6-m06-manual-purchase/report.json',
 M06_PAYMENT_AUTHORIZATION:'test-results/g6-m06-supplier-payment-authorization/report.json',
 M06_RECEIVING:'test-results/g6-m06-receiving/report.json',
 M06_DIRECT_COMBOX:'test-results/g6-m06-direct-combox/report.json',
 M06_SHIPMENT_HANDOVER:'test-results/g6-m06-shipment-handover/report.json',

 M06_SAV_ORACLE:'test-results/g6-m06-sav-ui-oracle/report.json'
});
const SCRIPTS=Object.freeze({
 BUYER:'scripts/recette/g6-p2-buyer-order-real-chromium.js',
 RELAY_CASH:'scripts/recette/g6-a-relay-cash-real-chromium.js',
 HUB_PO:'tests/staging-clicks/g6-p3-kuyiyuk.spec.js',
 HUB_COMMITMENT:'scripts/recette/g6-hub-commitment-chromium.js',
 HUB_VENDOR_READINESS:'scripts/recette/g6-hub-vendor-readiness-chromium.js',
 HUB_VENDOR_SIMULATION:'scripts/recette/g6-hub-vendor-simulation-chromium.js',
 HUB_RECEIVING:'scripts/recette/g6-hub-receiving-chromium.js',
 HUB_RECEIVING_READBACK:'scripts/recette/g6-hub-receiving-readback.js',
 HUB_KOMBOX_DIRECT:'scripts/recette/g6-hub-kombox-direct-chromium.js',
 HUB_SHIPMENT:'scripts/recette/g6-hub-shipment-chromium.js',
 FORWARDER:'scripts/recette/g6-canonical-forwarder-chromium.js',
 CUSTOMS:'scripts/recette/g6-canonical-customs-chromium.js',
 RELAY_RECEIPT:'scripts/recette/g6-canonical-relay-receipt-chromium.js',
 CLIENT_PICKUP:'scripts/recette/g6-canonical-client-pickup-chromium.js',
 M06_FORWARDER:'scripts/recette/g6-canonical-forwarder-chromium.js',
 M06_CUSTOMS:'scripts/recette/g6-canonical-customs-chromium.js',
 M06_RELAY_RECEIPT:'scripts/recette/g6-canonical-relay-receipt-chromium.js',
 M06_CLIENT_PICKUP:'scripts/recette/g6-canonical-client-pickup-chromium.js',
 LOCAL_RELAY_AVAILABLE:'scripts/recette/g6-local-relay-available-chromium.js',
 LOCAL_CLIENT_PICKUP:'scripts/recette/g6-local-client-pickup-chromium.js',
 M06_MANUAL_PURCHASE:'scripts/recette/g6-m06-manual-purchase-chromium.js',
 M06_PAYMENT_AUTHORIZATION:'scripts/recette/g6-m06-supplier-payment-authorization-chromium.js',
 M06_RECEIVING:'scripts/recette/g6-m06-receiving-chromium.js',
 M06_DIRECT_COMBOX:'scripts/recette/g6-m06-direct-combox-chromium.js',
 M06_SHIPMENT_HANDOVER:'scripts/recette/g6-m06-shipment-handover-chromium.js',

 M06_SAV_ORACLE:'scripts/recette/g6-m06-sav-ui-oracle-chromium.js'
});
const DOWNSTREAM_M01=Object.freeze(['RELAY_CASH','HUB_PO','HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION','HUB_RECEIVING','HUB_RECEIVING_READBACK','HUB_KOMBOX_DIRECT','HUB_SHIPMENT','FORWARDER','CUSTOMS','RELAY_RECEIPT','CLIENT_PICKUP']);
const M06_STAGES=Object.freeze(['M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_RELAY_RECEIPT','M06_CLIENT_PICKUP','M06_SAV_ORACLE']);
const M06_PREP_STAGES=Object.freeze(M06_STAGES.slice(0,5));
const M06_FINAL_STAGES=Object.freeze(M06_STAGES.slice(5));
// Same R4 driver as the certified nominal flow; the M06 registry groups the
// physical steps into its existing scenario milestones.
const M06_R4_MODES=Object.freeze({
 M06_SHIPMENT_HANDOVER:['qualify','scan-handover','transition-handover'],
 M06_FORWARDER:['carrier-accept','forwarder-received','tracking','carrier-loaded','carrier-departed','in-transit','arrived'],
 M06_CUSTOMS:['customs-create','customs-link','customs-amount','customs-release','local-delivery'],
 M06_RELAY_RECEIPT:['relay-receipt'],
 M06_CLIENT_PICKUP:['pickup']
});
const M02_STAGES=Object.freeze(['LOCAL_RELAY_AVAILABLE','LOCAL_CLIENT_PICKUP']);
// G6-G4B : N23/N24 réutilisent le parcours M02 (achat, cash, mise à disposition) ; le geste négatif est joué ensuite par le runner.
const LOCAL_FLOW=Object.freeze(['M02','M03','N23','N24','N21','N22','N29','N28','N32','N30','N31','N25','N26b']);
const LOCAL_PG_FLOW=Object.freeze(['M02','N23','N24','N21','N22','N29','N28','N32','N30','N31','N25','N26b']);
const M03_ORACLE_STAGES=Object.freeze(['M03_NOT_COLLECTED','M03_COLLECTED_FINAL']);
// M03 : branche locale = étapes M02 ; oracles M03 en lecture seule ; branche import (HUB_PO..CLIENT_PICKUP) = boucle par PO (m03-import-stages).
const M03_IMPORT_STAGES=Object.freeze(DOWNSTREAM_M01.filter(x=>x!=='RELAY_CASH'));
const SHA=/^[a-f0-9]{40}$/;
const REF=/^[A-Z0-9][A-Z0-9-]{5,63}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const same=(c,p)=>p?.order_id===c.order_id&&p?.order_reference===c.order_reference&&
 p?.staging_sha===c.staging_sha&&p?.db_fingerprint===c.db_fingerprint&&
 p?.market===c.market&&p?.scenario_id===c.scenario_id&&p?.production_permitted===false;
function guard(env){
 if(env.GITHUB_EVENT_NAME!=='issues'||env.GITHUB_ACTOR!==env.GITHUB_REPOSITORY_OWNER||
    env.GITHUB_REPOSITORY!=='SamyrFateh/komerce-backend'||
    env.NODE_ENV!=='test'||env.KOMERCE_ENV!=='staging'||env.KOMERCE_TARGET_ENV!=='staging'||
    env.EXPECTED_RAILWAY_ENVIRONMENT!=='staging'||env.STAGING_BASE_URL!==BASE||
    !Object.hasOwn(SCENARIO_STAGE_IDS,String(env.G6_CANONICAL_SCENARIO))||!Object.hasOwn(PROFILES,env.G6_TARGET_MARKET)||
    !SHA.test(String(env.E2E_EXPECTED_DEPLOY_SHA||''))||
    !/^\d{8,}$/.test(String(env.GITHUB_RUN_ID||''))||
    !env.DATABASE_URL||!env.E2E_ADMIN_EMAIL||!env.E2E_ADMIN_PASSWORD)
  throw Error('G6_REAL_BUYER_CASH_OWNER_STAGING_GUARD');
}
function report(stage){
 const rel=REPORT_PATH[stage];
 if(!rel)throw Error('G6_REAL_BUYER_CASH_STAGE_NOT_IMPLEMENTED_'+stage);
 const full=path.join(ROOT,rel);
 const bytes=fs.readFileSync(full);
 return {data:JSON.parse(bytes.toString('utf8')),digest:crypto.createHash('sha256').update(bytes).digest('hex'),rel};
}
async function uniquePoId(db,orderId){
 const {rows}=await db.query(`
  SELECT COUNT(DISTINCT pl.id)::int AS line_count,
    COUNT(DISTINCT pl.purchase_order_id)::int AS po_count,
    MIN(pl.purchase_order_id::text) AS po_id
  FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id
  WHERE oi.order_id=$1 AND pl.cancelled_at IS NULL
 `,[orderId]);
 const item=rows[0];
 if(rows.length!==1||Number(item.line_count)!==1||
    Number(item.po_count)!==1||!UUID.test(String(item.po_id||'')))
  throw Error('G6_DYNAMIC_HUB_PO_ID_NOT_UNIQUE');
 return item.po_id;
}
async function poState(db,context,poId){
 const id=poId||await uniquePoId(db,context.order_id);
 const {rows}=await db.query(`
 SELECT po.status::text AS status, po.trigger_mode,
   (SELECT count(*)::int FROM purchase_order_authorizations a
    WHERE a.purchase_order_id=po.id AND a.authorization_type='purchase_commitment') AS commitments,
   (SELECT count(*)::int FROM purchase_order_authorizations a
    WHERE a.purchase_order_id=po.id AND a.authorization_type='supplier_payment') AS payments,
   (SELECT count(*)::int FROM manual_purchase_executions e
    WHERE e.purchase_order_id=po.id) AS executions
 FROM purchase_orders po WHERE po.id=$1
 `,[id]);
 if(rows.length!==1||rows[0].trigger_mode==='auto')
  throw Error('G6_DYNAMIC_HUB_PO_STATE_INVALID');
 return {id,...rows[0]};
}
async function finalMileIdentity(db,context,{beforeShipment=false,m03=false,m06=false}={}){
 if(m06){
  const packed=report('M06_DIRECT_COMBOX').data,handed=report('M06_SHIPMENT_HANDOVER').data;
  const parcel=handed.parcel_id,box=packed.box_id,allocation=packed.after?.allocation_id;
  if(!UUID.test(String(parcel||''))||!UUID.test(String(box||''))||!UUID.test(String(allocation||''))||
     !UUID.test(String(handed.shipment_id||'')))throw Error('G6_DYNAMIC_M06_FINAL_MILE_IDENTITY_INVALID');
  const items=await db.query('SELECT id FROM order_items WHERE order_id=$1',[context.order_id]);
  if(items.rows.length!==1||!UUID.test(String(items.rows[0].id||'')))throw Error('G6_DYNAMIC_M06_ORDER_ITEM_NOT_UNIQUE');
  return {shipment_id:handed.shipment_id,shipment_ref:handed.shipment_reference,order_item_id:items.rows[0].id,
   parcel_id:parcel,box_id:box,allocation_id:allocation,po_id:await uniquePoId(db,context.order_id)};
 }
 const packed=report('HUB_KOMBOX_DIRECT').data;
 const parcel=packed.parcel_id,box=packed.box_id;
 if(!UUID.test(String(parcel||''))||!UUID.test(String(box||''))||
    !UUID.test(String(packed.allocation_id||''))||packed.after?.bags!==0)
  throw Error('G6_DYNAMIC_FINAL_MILE_BOX_DRIFT');
 // M03 : toutes les lignes IMPORT (une par PO) voyagent dans l'unique colis ; M01 : l'unique ligne de la commande.
 const items=await db.query('SELECT id FROM order_items WHERE order_id=$1'+(m03?" AND fulfillment_source='IMPORT' ORDER BY created_at,id":''),[context.order_id]);
 if(m03?items.rows.length<multiPo.MIN_IMPORT_POS||items.rows.some(r=>!UUID.test(String(r.id||''))):(items.rows.length!==1||!UUID.test(String(items.rows[0].id||''))))
  throw Error('G6_DYNAMIC_FINAL_MILE_ORDER_ITEM_NOT_UNIQUE');
 const shipment=await db.query(`
  SELECT s.id,s.reference FROM international_shipments s
  JOIN international_shipment_hub_units h ON h.shipment_id=s.id
  WHERE h.physical_unit_id=$1 ORDER BY s.id
 `,[box]);
 if(shipment.rows.length!==(beforeShipment?0:1)||
    (!beforeShipment&&(!UUID.test(String(shipment.rows[0].id||''))||
      !REF.test(String(shipment.rows[0].reference||'')))))
  throw Error('G6_DYNAMIC_FINAL_MILE_SHIPMENT_NOT_UNIQUE');
 return {shipment_id:shipment.rows[0]?.id||null,
  shipment_ref:shipment.rows[0]?.reference||null,
  order_item_id:items.rows[0].id,parcel_id:parcel,box_id:box,
  allocation_id:packed.allocation_id,...(packed.ui_generation==='v44-r0'?{box_ref:packed.box_ref}:{})};
}
async function orderPg(db,context){
 const {rows}=await db.query(`
 SELECT o.id,o.reference,o.status::text AS status,o.payment_status::text AS payment_status,
  o.payment_mode::text AS payment_mode,o.simulation_scope,m.code AS market,
  (SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) AS cash_count,
  (SELECT count(*)::int FROM cash_confirmation_controls c WHERE c.order_id=o.id AND c.state='CONFIRMED') AS control_count
 FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1 AND o.reference=$2
 `,[context.order_id,context.order_reference]);
 if(rows.length!==1||rows[0].market!==context.market||rows[0].simulation_scope!=='G6-BUYER'||
   rows[0].payment_mode!=='cash_relais')throw Error('G6_DYNAMIC_ORDER_PG_IDENTITY_INVALID');
 return rows[0];
}
async function m06BuyerOracle(db,orderId){
 const {rows:items}=await db.query(`SELECT i.id,i.product_id,i.quantity,i.sku_id,i.procure_on_order,
    i.fulfillment_source::text AS fulfillment_source,p.product_ref
   FROM order_items i JOIN products p ON p.id=i.product_id
   WHERE i.order_id=$1 ORDER BY i.id`,[orderId]);
 if(items.length!==1||Number(items[0].quantity)!==3||items[0].procure_on_order!==true||
    items[0].fulfillment_source!=='IMPORT'||items[0].product_ref!=='KPR-000255'||
    !await isCentralHubOnOrderSku(db,items[0].product_id,items[0].sku_id))
  throw Error('G6_M06_BUYER_ON_ORDER_ORACLE_INVALID');
 const {rows:allocations}=await db.query('SELECT 1 FROM local_stock_allocations WHERE order_id=$1 LIMIT 1',[orderId]);
 if(allocations.length)throw Error('G6_M06_BUYER_LOCAL_STOCK_ALLOCATION_EXISTS');
 return {order_item_id:items[0].id,product_ref:items[0].product_ref,quantity:3,
  fulfillment_source:items[0].fulfillment_source,procure_on_order:true,
  central_hub_on_order:true,local_stock_allocations:0,read_only:true};
}
function execute(script,env){
 const r=spawnSync(process.execPath,[path.join(ROOT,script)],{
  cwd:ROOT,env,stdio:'inherit',timeout:12*60*1000
 });
 if(r.error||r.status!==0){
  // Full, redacted child error (no truncation) plus where trace/screenshot/network journal live.
  const stage=Object.keys(SCRIPTS).find(k=>SCRIPTS[k]===script);
  let detail='';
  try{
   const rel=REPORT_PATH[stage];
   const child=JSON.parse(fs.readFileSync(path.join(ROOT,rel),'utf8'));
   detail=' | child_error='+redact(child.error||child.verdict||'')+' | artifacts='+path.dirname(rel);
  }catch(_){}
  throw Error('G6_DYNAMIC_CHROMIUM_STAGE_FAILED_'+script+' status='+r.status+
   ' signal='+r.signal+(r.error?' spawn_error='+redact(r.error.message):'')+detail);
 }
}
// Pur : paramètre effectif de preuve du remplissage KOMBOX par profil.
function komboxEvidenceMethod(scenario,env={}){
 return scenario==='N36'||env.G6_KOMBOX_EVIDENCE_METHOD==='MANUAL'?'MANUAL':'SCAN';
}
function createRealBuyerCashAdapters({db,env=process.env,fetchImpl=fetch}={}){
 if(!db||typeof db.query!=='function')throw Error('G6_DYNAMIC_DATABASE_REQUIRED');
 guard(env);
 const SCENARIO=env.G6_CANONICAL_SCENARIO;
 const nativeM06=SCENARIO==='M06'&&env.G6_V44_M06_NATIVE==='1';
 if(nativeM06){require('./m06-staging-rehearsal-inputs').assertRehearsalInputs(env);if(env.G6_V44_M01_NATIVE!=='1'||env.GITHUB_SHA!==env.E2E_EXPECTED_DEPLOY_SHA)throw Error('G6_M06_NATIVE_RUNTIME_GUARD');}
 // V35 : preuve du remplissage KOMBOX. SCAN nominal ; MANUAL seulement pour N36 ou sur demande explicite de la variable.
 env={...env,G6_KOMBOX_EVIDENCE_METHOD:komboxEvidenceMethod(SCENARIO,env)};
 // N20, N11 à N16 : chaîne import identique à M01 ; les scripts enfants (Hub, transitaire, douane) tournent sous l'alias M01, jamais modifiés.
 if(['N20','N11','N12','N13','N14','N15','N16','N17','N18','N19','N35','N36','N37','N38','N39F1','N39F2','N39F3','N40','N26a','N27'].includes(SCENARIO))env={...env,G6_CANONICAL_SCENARIO:'M01'};
 let issuedBuyer=null;
 let importedFreshBuyer=null;
 let importedFreshCash=null;
 let importedFreshDraft=null;
 const importedSent=new Map();
 const m06ReceiptResume=nativeM06&&env.G6_V44_M06_RESUME_RUN==='47927116608'&&env.G6_V44_M06_RECEIPT_RESUME_RUN==='48111383578';
 const resumeConfirmed=Boolean(env.G6_V44_RESUME_CONFIRMED_RUN);
 let runtimePin=null;
 const stageProofs=new Map();
 async function health(){
  // Railway/Actions can intermittently drop a connection at a checkpoint.
  // Only the GET health attestation is retried: no POST, checkpoint or
  // business transition is ever replayed by the network safeguard.
  await attestHealthVersion({
   fetchImpl,url:BASE+'/health/version',expectedSha:env.E2E_EXPECTED_DEPLOY_SHA
  });
 }
 async function target(){
  await health();
  // Target identity is also read via GET /health after /health/version.
  // Retry transport only; confirmTarget still compares the authoritative PG
  // fingerprint and expected Railway environment on EVERY checkpoint.
  const confirmed=await confirmTarget({
   db,env,fetchImpl:(url)=>fetchHealthReadOnly({fetchImpl,url})
  });
  if(!confirmed.confirmed||!confirmed.fingerprint)
   throw Error('G6_DYNAMIC_PG_TARGET_UNVERIFIED');
  return confirmed.fingerprint;
 }
 async function attestedRuntime(context){
  const fingerprint=await target();
  if(context&&(context.db_fingerprint!==fingerprint||
    context.staging_sha!==env.E2E_EXPECTED_DEPLOY_SHA))
   throw Error('G6_DYNAMIC_RUNTIME_CONTEXT_DRIFT');
  return {scenario_id:SCENARIO,market:marketProfile(env).code,environment:'staging',
   staging_sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:fingerprint,
   production_permitted:false,attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',
   ...(context?{order_id:context.order_id,order_reference:context.order_reference}:{})};
 }
 const nativeDir=path.join(ROOT,'test-results/g6-m06-native-r4');
 const departureRecord=path.join(nativeDir,'departure-checkpoint.json');
 const departureReport=path.join(ROOT,REPORT_PATH.HUB_SHIPMENT);
 const writeNew=(file,value)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
 };
 const readProof=file=>{const bytes=fs.readFileSync(file);return {data:JSON.parse(bytes.toString('utf8')),sha256:crypto.createHash('sha256').update(bytes).digest('hex')};};
 function nativeScope(context){
  const record=readProof(departureRecord).data,departure=readProof(departureReport);
  const checkpoint=require('../v44-r4-m01-checkpoint').checkpointFromFreshHub(record,{scenario_id:'M06',
   sha:context.staging_sha,db_fingerprint:context.db_fingerprint,run_id:String(env.GITHUB_RUN_ID),evidence_sha256:departure.sha256});
  if(!same(context,record)||departure.data.ui_generation!=='v44-r0'||departure.data.api_readback?.shipment_id!==checkpoint.shipment_id||
   departure.data.api_readback?.box_id!==checkpoint.box_id)throw Error('G6_M06_NATIVE_DEPARTURE_PROOF_DRIFT');
  return {checkpoint,db_fingerprint:context.db_fingerprint};
 }
 async function startNativeDeparture(context,poId){
  const packed=report('M06_DIRECT_COMBOX').data;
  const allocation=packed.after?.allocation_id,box=packed.box_id,boxRef=packed.box_reference;
  const parcels=(await db.query("SELECT id FROM parcels WHERE order_id=$1 AND status='preparation' AND cancelled_at IS NULL",[context.order_id])).rows;
  if(packed.ui_generation!=='v44-r0'||!UUID.test(allocation||'')||!UUID.test(box||'')||!boxRef||parcels.length!==1||fs.existsSync(departureRecord)||fs.existsSync(departureReport))
   throw Error('G6_M06_NATIVE_DEPARTURE_PREREQUISITE');
  execute(SCRIPTS.HUB_SHIPMENT,{...env,G6_V44_R1_ONLY:'1',G6_DYNAMIC_FRESH_ORDER:'1',G6_CANONICAL_PHASE:'HUB_SHIPMENT',
   G6_CANONICAL_ORDER_ID:context.order_id,G6_CANONICAL_ORDER_REFERENCE:context.order_reference,G6_CANONICAL_PO_ID:poId,
   G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint,G6_CANONICAL_BOX_ID:box,G6_CANONICAL_BOX_REF:boxRef,
   G6_CANONICAL_PARCEL_ID:parcels[0].id,G6_CANONICAL_ALLOCATION_ID:allocation,G6_CANONICAL_IMPORT_ITEMS:'1',G6_CANONICAL_IMPORT_UNITS:'3'});
  const dep=readProof(departureReport),r=dep.data;
  if(r.verdict!=='G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER'||r.ui_generation!=='v44-r0'||r.sha!==context.staging_sha||
   r.db_fingerprint!==context.db_fingerprint||r.order_id!==context.order_id||r.po_id!==poId||r.box_id!==box||r.api_readback?.box_ref!==boxRef||
   r.api_readback?.stage!=='hub_ready'||r.api_readback?.state!=='DISPATCHED'||r.api_readback?.shipment_id!==r.shipment_id)
   throw Error('G6_M06_NATIVE_DEPARTURE_PROOF_INVALID');
  const checkpoint={scenario_id:'M06',quantity:3,order_id:context.order_id,order_reference:context.order_reference,po_id:poId,
   parcel_id:parcels[0].id,allocation_id:allocation,box_id:box,box_ref:boxRef,shipment_id:r.shipment_id,shipment_ref:r.shipment_ref,stage:'hub_ready',box_state:'DISPATCHED'};
  await require('../v44-r4-m01-checkpoint').qualifyPostgres(db,checkpoint);
  writeNew(departureRecord,{...context,environment:'staging',stage_id:'HUB_SHIPMENT',source_run_id:String(env.GITHUB_RUN_ID),
   verdict:'PASS',attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',evidence_sha256:dep.sha256,r4_checkpoint:checkpoint});
 }
 async function nativeR4(stageId,context){
  const scope=nativeScope(context),c=scope.checkpoint;
  const prefix='SIM-STAGING-R4-'+c.order_reference;
  const date=new Date().toISOString().slice(0,10);
  const phase=require('../v44-r4-run-phase'),modes=M06_R4_MODES[stageId],steps=[];
  const childEnv={...env,PGOPTIONS:'-c default_transaction_read_only=on',R4_ISSUE_TITLE:require('./m06-staging-rehearsal-inputs').NATIVE_TITLE,
   G6_V44_R4_FRESH_CHECKPOINT:departureRecord,G6_V44_R4_FRESH_DEPARTURE_REPORT:departureReport,G6_V44_R4_FRESH_SOURCE_RUN:String(env.GITHUB_RUN_ID),
   G6_CANONICAL_ORDER_ID:c.order_id,G6_CANONICAL_ORDER_REFERENCE:c.order_reference,G6_CANONICAL_PO_ID:c.po_id,G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint,
   G6_V44_R4_FORWARDER:env.G6_M06_FORWARDER_NAME,G6_V44_R4_TRANSPORT_MODE:env.G6_M06_TRANSPORT_MODE,
   G6_V44_R4_CUSTOMS_DATE:date,G6_V44_R4_SCAN_PROOF_REF:prefix+'-HUB-HANDOVER',G6_V44_R4_HANDOFF_PROOF_REF:prefix+'-HANDOFF',
   G6_V44_R4_ACCEPTED_PROOF_REF:prefix+'-CARRIER-ACCEPTED'};
  const dateFile=path.join(nativeDir,'customs-date.json');
  if(!fs.existsSync(dateFile))writeNew(dateFile,{date});
  childEnv.G6_V44_R4_CUSTOMS_DATE=readProof(dateFile).data.date;
  for(const mode of modes){
   await attestedRuntime(context);
   const file=path.join(nativeDir,mode+'.json'),started=path.join(nativeDir,mode+'.started.json');
   // A previous attempt (even without a response) is never replayed automatically.
   if(fs.existsSync(file)||fs.existsSync(started))throw Error('G6_M06_NATIVE_R4_RECONCILE_REQUIRED_'+mode);
   writeNew(started,{mode,run_id:String(env.GITHUB_RUN_ID),order_id:c.order_id,sha:context.staging_sha});
   const proofRef={'scan-handover':childEnv.G6_V44_R4_SCAN_PROOF_REF,'transition-handover':childEnv.G6_V44_R4_HANDOFF_PROOF_REF,'carrier-accept':childEnv.G6_V44_R4_ACCEPTED_PROOF_REF}[mode]||'';
   const child=spawnSync(process.execPath,[path.join(__dirname,'../v44-r4-m01-checkpoint.js')],{cwd:ROOT,
    env:{...childEnv,G6_V44_R4_MODE:mode,G6_V44_R4_PROOF_REF:proofRef},encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
   if(child.error||child.status!==0)throw Error('G6_M06_NATIVE_R4_STOP_RECONCILE_'+mode+' '+(String(child.stderr||'').split('\n').find(x=>/^V44_R4_[A-Z0-9_]+$/.test(x))||''));
   let proof=null;
   for(const line of String(child.stdout||'').trim().split('\n').reverse()){try{const x=JSON.parse(line);if(x.verdict){proof=x;break}}catch(_){}}
   phase.validateProof(proof,mode,childEnv,scope);
   if(mode==='pickup'&&(proof.credential_recorded!==false||proof.collected_units!==3||Object.keys(proof).some(k=>/^(credential|otp|token|code|code_hash)$/i.test(k))))throw Error('G6_M06_NATIVE_PICKUP_PROOF_INVALID');
   writeNew(file,proof);steps.push({mode,sha256:readProof(file).sha256});console.log('M06 V44 '+mode+' : proof persisted');
  }
  const last=readProof(path.join(nativeDir,modes.at(-1)+'.json')).data;
  const result={schema:'g6-m06-native-r4-stage/1',scenario_id:'M06',market:'KM',ui_generation:'v44-r0',order_id:c.order_id,reference:c.order_reference,po_id:c.po_id,
   box_id:c.box_id,box_reference:c.box_ref,parcel_id:c.parcel_id,shipment_id:c.shipment_id,shipment_reference:c.shipment_ref,
   sha:context.staging_sha,db_fingerprint:context.db_fingerprint,external_supplier_calls:0,external_payment_executed:false,production_permitted:false,
   steps,verdict:'G6_M06_NATIVE_V44_'+stageId+'_PASS',...(stageId==='M06_CLIENT_PICKUP'?{plaintext_pickup_code_logged:false,collected_units:last.collected_units}:{})};
  writeNew(path.join(ROOT,REPORT_PATH[stageId]),result);
  return result;
 }
 function verifyNativeR4(stageId,context,data){
  const scope=nativeScope(context),c=scope.checkpoint,modes=M06_R4_MODES[stageId];
  if(data.verdict!=='G6_M06_NATIVE_V44_'+stageId+'_PASS'||data.ui_generation!=='v44-r0'||data.shipment_id!==c.shipment_id||data.box_id!==c.box_id||
   data.parcel_id!==c.parcel_id||data.steps?.length!==modes.length)throw Error('G6_M06_NATIVE_R4_PROOF_DRIFT_'+stageId);
  for(const [i,mode] of modes.entries()){
   const proof=readProof(path.join(nativeDir,mode+'.json'));
   if(data.steps[i].mode!==mode||data.steps[i].sha256!==proof.sha256)throw Error('G6_M06_NATIVE_R4_BYTES_DRIFT_'+mode);
   require('../v44-r4-run-phase').validateProof(proof.data,mode,{E2E_EXPECTED_DEPLOY_SHA:context.staging_sha},scope);
  }
 }
 async function verifyStage(stageId,context){
  await attestedRuntime(context);
  const {data,digest}=report(stageId);
  let r4Checkpoint;
  if(env.G6_V44_M01_NATIVE==='1'){
   if(stageId==='BUYER'&&(data.ui_generation!=='boutique'||data.order?.payment_mode!=='cash_relais'))
    throw Error('G6_V44_BUYER_PROOF_REQUIRED');
   if(stageId==='RELAY_CASH'&&(data.ui_generation!=='v44-r0'||data.api_readback?.order_id!==context.order_id||
    data.api_readback?.reference!==context.order_reference||data.api_readback?.payment_status!=='paid'))
    throw Error('G6_V44_CASH_PROOF_REQUIRED');
   if(stageId==='HUB_PO'&&(data.ui_generation!=='v44-r0'||data.po_preparation_scope!=='ORDER_ONLY'))
    throw Error('G6_V44_HUB_PO_PROOF_REQUIRED');
   if(['HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION'].includes(stageId)&&data.ui_generation!=='v44-r0')
    throw Error('G6_V44_HUB_COMMITMENT_PROOF_REQUIRED');
  }
  if(stageId==='BUYER'){
   if(importedFreshBuyer && (!same(context,importedFreshBuyer)||digest!==importedFreshBuyer.evidence_sha256))
    throw Error('V44_FRESH_RESUME_BUYER_PROOF_DRIFT');
   if(data.verdict!=='G6_P2_REAL_OTP_CHROMIUM_ORDER_CREATED_NO_EXTERNAL_EFFECTS'||
    data.runtime_sha!==(importedFreshBuyer?.source_staging_sha||context.staging_sha)||data.db_fingerprint!==context.db_fingerprint||
    data.order?.id!==context.order_id||data.order?.reference!==context.order_reference||
    data.payment_real!==false||data.supplier_order_real!==false||
    data.blocked_requests?.length)throw Error('G6_DYNAMIC_BUYER_UI_PROOF_INVALID');
   const pg=await orderPg(db,context);
   // BUYER's original proof remains valid after legitimate cash payment.
   // A checkpoint authenticated on a later stage must not require cash
   // to still be pending, but must reject duplicate or unconfirmed cash.
   if(!['pending','confirmed','ordered'].includes(pg.status)||
      !['pending','paid'].includes(pg.payment_status)||
      ((pg.payment_status==='pending')&&(pg.cash_count!==0||pg.control_count!==0))||
      ((pg.payment_status==='paid')&&(pg.cash_count!==1||pg.control_count!==1)))
    throw Error('G6_DYNAMIC_BUYER_PG_READBACK_INVALID');
   if(SCENARIO==='M06')await m06BuyerOracle(db,context.order_id);
   if(LOCAL_PG_FLOW.includes(SCENARIO))await oracles.assertNoHubOrTransport(db,context.order_id,'any');
   if(SCENARIO==='M03')await m03.assertMixedPhase(db,context.order_id,'structure');
  }else if(stageId==='RELAY_CASH'){
   const matches=(data.steps||[]).filter(s=>s.name==='CASH_UI_PAID'&&s.market===marketProfile(env).code);
   const pre=(data.steps||[]).find(s=>s.name==='PRECHECK_TARGET_CASH_ORDERS');
   if(data.verdict!=='G6_A_RELAY_UI_ASSIGNMENT_AND_CASH_CHROMIUM_PG_PASS_NOT_PICKUP_GO'||
      data.sha!==(importedFreshCash?.source_staging_sha||context.staging_sha)||data.db_fingerprint!==context.db_fingerprint||
      (importedFreshCash&&(!same(context,importedFreshCash)||digest!==importedFreshCash.evidence_sha256))||
      data.real_external_payment!==false||matches.length!==1||
      pre?.references?.[marketProfile(env).code]!==context.order_reference||
      matches[0].reference!==context.order_reference||matches[0].http!==200||
      matches[0].payment_status!=='paid'||matches[0].cash_collection_count!==1||
      matches[0].cash_control_confirmed_count!==1)
    throw Error('G6_DYNAMIC_CASH_UI_PROOF_INVALID');
   const pg=await orderPg(db,context);
   if(pg.payment_status!=='paid'||pg.cash_count!==1||pg.control_count!==1)
    throw Error('G6_DYNAMIC_CASH_PG_READBACK_INVALID');
   if(LOCAL_PG_FLOW.includes(SCENARIO))await oracles.assertNoHubOrTransport(db,context.order_id,'any');
   if(SCENARIO==='M03')await m03.assertMixedPhase(db,context.order_id,'structure');
  }else if(SCENARIO==='M06'&&M06_PREP_STAGES.includes(stageId)){
   if(nativeM06&&data.ui_generation!=='v44-r0')throw Error('G6_M06_NATIVE_UI_REQUIRED_'+stageId);
   const expected={M06_MANUAL_PURCHASE:'G6_M06_MANUAL_PURCHASE_CAPTURE_CHROMIUM_PG_PASS',
    M06_PAYMENT_AUTHORIZATION:'G6_M06_SEPARATE_PAYMENT_AUTHORIZATION_CHROMIUM_PG_PASS',
    M06_RECEIVING:'G6_M06_PHYSICAL_RECEIPT_CHROMIUM_PG_PASS',
    M06_DIRECT_COMBOX:'G6_M06_DIRECT_COMBOX_CHROMIUM_PG_PASS',
    M06_SHIPMENT_HANDOVER:nativeM06?'G6_M06_NATIVE_V44_M06_SHIPMENT_HANDOVER_PASS':'G6_M06_HUB_SHIPMENT_HANDOVER_CHROMIUM_PG_PASS'}[stageId];
   const po=await uniquePoId(db,context.order_id);
   if(data.verdict!==expected||data.scenario_id!=='M06'||data.market!=='KM'||
      data.order_id!==context.order_id||data.reference!==context.order_reference||data.po_id!==po||
      data.sha!==(importedSent.get(stageId)?.source_staging_sha||context.staging_sha)||data.db_fingerprint!==context.db_fingerprint||
      (importedSent.has(stageId)&&digest!==importedSent.get(stageId).evidence_sha256)||
      data.external_supplier_calls!==0||data.external_payment_executed!==false||
      data.production_permitted!==false)
    throw Error('G6_DYNAMIC_M06_PROVENANCE_INVALID_'+stageId);
   const state=await poState(db,context,po);
   const invariants={
    M06_MANUAL_PURCHASE:()=>data.after?.po_status==='confirmed'&&Number(data.after?.execution_count)>=2&&
      Number(data.after?.payment_authorization_count)===0&&state.status==='confirmed'&&state.payments===(m06ReceiptResume&&importedSent.has(stageId)?1:0),
    M06_PAYMENT_AUTHORIZATION:()=>Number(data.after?.payment_authorization_count)===1&&
      Number(data.after?.external_payment_rows)===0&&Number(data.after?.settlement_rows)===0&&state.payments===1,
    M06_RECEIVING:()=>data.physical_receipt_certified===true&&data.after?.po_status==='hub_received'&&
      Number(data.after?.received_quantity)===3&&Number(data.after?.local_stock_allocations_count)===0&&state.status==='hub_received',
    M06_DIRECT_COMBOX:()=>data.direct_combox_certified===true&&data.after?.state==='PACKED'&&
      Number(data.after?.quantity)===3&&Number(data.after?.label_scan_count)===3&&Number(data.after?.external_payment_rows)===0,
    M06_SHIPMENT_HANDOVER:()=>nativeM06||data.shipment_handover_certified===true&&data.after?.shipment_stage==='handed_over'&&
      data.after?.box_state==='DISPATCHED'&&data.after?.parcel_status==='shipped'&&Number(data.after?.parcel_qty_shipped)===3&&Number(data.after?.handover_scan_count)===1&&
      Number(data.after?.external_payment_rows)===0
   }[stageId];
   if(!invariants())throw Error('G6_DYNAMIC_M06_PG_ORACLE_INVALID_'+stageId);
   if(stageId==='M06_SHIPMENT_HANDOVER'){
    if(nativeM06)verifyNativeR4(stageId,context,data);
    // A shipment has no order_id: derive the exact customer order from the
    // physical COMBOX placement and its immutable economic allocation.
    const physical=await finalMileIdentity(db,context,{m06:true});
    const {rows}=await db.query(`SELECT s.stage::text AS stage,p.status::text AS parcel_status,
       sum(ep.quantity)::int AS boxed_quantity
      FROM international_shipments s
      JOIN international_shipment_hub_units h ON h.shipment_id=s.id
      JOIN hub_box_effective_placements ep ON ep.box_unit_id=h.physical_unit_id
      JOIN hub_purchase_allocations a ON a.id=ep.allocation_id
      JOIN parcels p ON p.order_id=a.order_id
      WHERE s.id=$1 AND s.reference=$6 AND h.physical_unit_id=$2
       AND ep.bag_unit_id IS NULL AND a.id=$3 AND a.order_id=$4 AND p.id=$5
      GROUP BY s.stage,p.status`,
     [physical.shipment_id,physical.box_id,physical.allocation_id,context.order_id,
      physical.parcel_id,physical.shipment_ref]);
    if(rows.length!==1||rows[0].stage!=='handed_over'||
       rows[0].parcel_status!=='shipped'||Number(rows[0].boxed_quantity)!==3)
     throw Error('G6_DYNAMIC_M06_HANDOVER_READBACK_INVALID');
   }
  }else if(SCENARIO==='M06'&&M06_FINAL_STAGES.includes(stageId)){
   const identity=await finalMileIdentity(db,context,{m06:true});
   if(nativeM06&&data.ui_generation!=='v44-r0')throw Error('G6_M06_NATIVE_UI_REQUIRED_'+stageId);
   if(data.order_id!==context.order_id||data.db_fingerprint!==context.db_fingerprint||
      data.external_supplier_calls!==0||data.external_payment_executed!==false||data.sha!==context.staging_sha)
    throw Error('G6_DYNAMIC_M06_FINAL_PROVENANCE_INVALID_'+stageId);
   const expected={M06_FORWARDER:'G6_FORWARDER_SIMULATED_CHROMIUM_PG_PASS_ARRIVED',
    M06_CUSTOMS:'G6_CUSTOMS_LOCAL_SIMULATED_CHROMIUM_PG_PASS',
    M06_RELAY_RECEIPT:'G6_RELAY_RECEIPT_SIMULATED_CHROMIUM_PG_PASS_AVAILABLE',
    M06_CLIENT_PICKUP:'G6_CLIENT_PICKUP_SIMULATED_CHROMIUM_PG_PASS_COLLECTED'};
   if(stageId==='M06_SAV_ORACLE'){
    if(data.verdict!=='G6_M06_PICKUP_SAV_UI_ORACLES_CHROMIUM_PG_PASS'||
       data.order_id!==context.order_id||data.reference!==context.order_reference||
       data.read_only!==true||data.sav_create_post_count!==0||data.pickup_scan_count!==1)
     throw Error('G6_DYNAMIC_M06_SAV_ORACLE_INVALID');
   }else{
    if(nativeM06)verifyNativeR4(stageId,context,data);
    if((!nativeM06&&data.verdict!==expected[stageId])||data.shipment_id!==identity.shipment_id||
       (data.parcel_id&&data.parcel_id!==identity.parcel_id))
     throw Error('G6_DYNAMIC_M06_FINAL_UI_MISMATCH_'+stageId);
    // Reception at Relais transitions local_delivery -> relay_received; pickup
    // retains relay_received. Match the canonical M01/M03 custody checkpoints.
    const stages={M06_FORWARDER:'arrived',M06_CUSTOMS:'local_delivery',
     M06_RELAY_RECEIPT:'relay_received',M06_CLIENT_PICKUP:'relay_received'};
    const {rows}=await db.query('SELECT stage::text AS stage FROM international_shipments WHERE id=$1',[identity.shipment_id]);
    if(rows.length!==1||rows[0].stage!==stages[stageId])throw Error('G6_DYNAMIC_M06_FINAL_PG_STAGE_INVALID_'+stageId);
    if(stageId==='M06_CLIENT_PICKUP'){
     const pg=await orderPg(db,context);
     const scans=await db.query("SELECT COUNT(*)::int AS n FROM scans WHERE order_id=$1 AND step='collected'",[context.order_id]);
     if(pg.status!=='collected'||scans.rows[0]?.n!==1||data.plaintext_pickup_code_logged!==false)
      throw Error('G6_DYNAMIC_M06_PICKUP_READBACK_INVALID');
    }
   }
  }else if(M03_ORACLE_STAGES.includes(stageId)){
   if(SCENARIO!=='M03'||data.order_id!==context.order_id||data.oracle_verdict!=='PASS')
    throw Error('G6_M03_ORACLE_PROOF_INVALID_'+stageId);
  }else if(M02_STAGES.includes(stageId)){
   if(!LOCAL_FLOW.includes(SCENARIO))throw Error('G6_REAL_BUYER_CASH_STAGE_NOT_IMPLEMENTED_'+stageId);
   const expected={LOCAL_RELAY_AVAILABLE:'G6_LOCAL_RELAY_AVAILABLE_SIMULATED_CHROMIUM_PG_PASS',
    LOCAL_CLIENT_PICKUP:'G6_LOCAL_CLIENT_PICKUP_SIMULATED_CHROMIUM_PG_PASS_COLLECTED'}[stageId];
   if(data.verdict!==expected||data.db_fingerprint!==context.db_fingerprint||
      data.sha!==context.staging_sha||data.order_id!==context.order_id||
      data.reference!==context.order_reference||data.external_supplier_calls!==0||
      data.external_payment_executed!==false||data.plaintext_pickup_code_logged===true)
    throw Error('G6_M02_UI_PROOF_INVALID_'+stageId);
   const phase=stageId==='LOCAL_RELAY_AVAILABLE'?'available':'collected';
   const negative=SCENARIO==='M03'?await m03.assertMixedPhase(db,context.order_id,phase==='available'?'local_available':'local_collected')
    :await oracles.assertNoHubOrTransport(db,context.order_id,phase);
   if(stageId==='LOCAL_CLIENT_PICKUP'){
    const {rows:[scan]}=await db.query(
     "SELECT id FROM scans WHERE order_id=$1 AND step='collected' AND pickup_method='PICKUP_CODE'",[context.order_id]);
    if(!scan)throw Error('G6_M02_PICKUP_SCAN_MISSING');
    const proof=SCENARIO==='M03'?{negative,o_fin:await oracles.financeOracle(db,{orderId:context.order_id,reference:context.order_reference}),
     o_notif:await oracles.notificationOracle(db,{orderId:context.order_id,reference:context.order_reference})}
     :{negative,o_fin:await oracles.financeOracle(db,{orderId:context.order_id,reference:context.order_reference}),
     o_doc:await oracles.documentOracle(db,{orderId:context.order_id,scanId:scan.id}),
     o_notif:await oracles.notificationOracle(db,{orderId:context.order_id,reference:context.order_reference})};
    const out=path.join(ROOT,'test-results/g6-local-client-pickup/oracles.json');
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,JSON.stringify({scenario_id:SCENARIO,market:context.market,order_id:context.order_id,...proof},null,2)+'\n');
   }
  }else if(SCENARIO==='M03'&&M03_IMPORT_STAGES.includes(stageId)&&
    ['HUB_PO','HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION','HUB_RECEIVING','HUB_RECEIVING_READBACK','HUB_KOMBOX_DIRECT'].includes(stageId)){
   // M03 : preuves par PO / sac consolidé (m03-import-stages) ; l'oracle PG reste indépendant du script.
   await m03import.verify(stageId,context,data,digest);
  }else if(stageId==='HUB_PO'){
   if(importedFreshDraft&&(!same(context,importedFreshDraft)||digest!==importedFreshDraft.evidence_sha256))throw Error('V44_FRESH_RESUME_DRAFT_BYTES_CHANGED');
   const cash=stageProofs.get('RELAY_CASH');
   if(!cash||cash.order_id!==context.order_id||cash.order_reference!==context.order_reference)
    throw Error('G6_DYNAMIC_HUB_CASH_CHECKPOINT_INVALID');
   if(data.verdict!=='G6_P3_MANUAL_LINE_AND_DRAFT_PO_CHROMIUM_PASS'||
      data.reference!==context.order_reference||
      data.db_fingerprint!==context.db_fingerprint||
      data.external_supplier_calls!==0||data.external_payment_executed!==false||
      data.final?.order_id!==context.order_id||
      data.final?.payment_status!=='paid'||
      Number(data.final?.line_count)!==1||Number(data.final?.po_count)!==1||
      Number(data.final?.cash_collection_count)!==1||
      Number(data.final?.cash_control_confirmed_count)!==1)
    throw Error('G6_DYNAMIC_HUB_UI_PROOF_INVALID');
   const poIds=(data.gestures||[]).filter(x=>x.key==='prepare-draft-po'&&x.verdict==='PASS')
     .map(x=>x.purchase_order_id);
   if(poIds.length!==1||!UUID.test(String(poIds[0]||'')))
    throw Error('G6_DYNAMIC_HUB_PO_NOT_UNIQUE');
   const pg=await orderPg(db,context);
   if(pg.payment_status!=='paid'||pg.cash_count!==1||pg.control_count!==1)
    throw Error('G6_DYNAMIC_HUB_PG_CASH_INVALID');
   const {rows}=await db.query(`
    SELECT COUNT(DISTINCT pl.id)::int AS line_count,
      COUNT(DISTINCT pl.purchase_order_id)::int AS po_count,
      MIN(pl.purchase_order_id::text) AS po_id
    FROM purchase_lines pl
    JOIN order_items oi ON oi.id=pl.order_item_id
    WHERE oi.order_id=$1 AND pl.cancelled_at IS NULL
   `,[context.order_id]);
   if(rows.length!==1||rows[0].line_count!==1||rows[0].po_count!==1||
      rows[0].po_id!==poIds[0])
    throw Error('G6_DYNAMIC_HUB_PG_PO_MISMATCH');
  }else if(['HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION'].includes(stageId)){
   const po=await poState(db,context);
   if(data.reference!==context.order_reference||data.po_id!==po.id||
      data.db_fingerprint!==context.db_fingerprint||
      data.external_supplier_calls!==0||data.external_payment_executed!==false||
      data.sha!==(importedSent.get(stageId)?.source_staging_sha||context.staging_sha)||
      (importedSent.has(stageId)&&digest!==importedSent.get(stageId).evidence_sha256))
    throw Error('G6_DYNAMIC_HUB_STAGE_PROVENANCE_INVALID_'+stageId);
   if(stageId==='HUB_COMMITMENT'){
    if(data.verdict!=='G6_HUB_COMMITMENT_AND_INTERNAL_SUBMIT_CHROMIUM_PASS_NOT_VENDOR_OR_RECEIPT_GO'||
     data.commitment?.http!==201||data.commitment?.pdf_generated!==true||
     data.after?.po_status!=='notified'||data.after?.commitment_count!==1||
     data.after?.payment_authorization_count!==0||
     po.status!==((resumeConfirmed||m06ReceiptResume)?'confirmed':'notified')||po.commitments!==1||po.payments!==(m06ReceiptResume?1:0)||po.executions!==(m06ReceiptResume?2:resumeConfirmed?1:0))
     throw Error('G6_DYNAMIC_HUB_COMMITMENT_PG_INVALID');
   }else if(stageId==='HUB_VENDOR_READINESS'){
    if(data.verdict!=='G6_VENDOR_SEND_UI_READY_BUT_EXTERNAL_EVENT_NOT_PROVEN'||
     data.supplier_send_certified!==false||
     data.supplier_confirmation_certified!==false||
     data.physical_receipt_certified!==false||
     data.screen?.external_send_form_not_submitted!==true||
     po.status!==(resumeConfirmed?'confirmed':'notified')||po.commitments!==1||po.payments!==0||po.executions!==(resumeConfirmed?1:0))
     throw Error('G6_DYNAMIC_HUB_VENDOR_READINESS_INVALID');
   }else{
    if(data.verdict!=='G6_VENDOR_SIMULATED_SEND_AND_CONFIRM_CHROMIUM_PASS_NOT_RECEIPT_GO'||
     data.provenance!=='SIMULATED / STAGING ONLY'||
     data.after?.po_status!=='confirmed'||data.after?.simulation_marker!==true||
     data.after?.manual_executions!==1||Number(data.after?.payment_authorizations)!==(env.G6_V44_M01_NATIVE==='1'?1:0)||
     (env.G6_V44_M01_NATIVE==='1'&&(data.payment?.http!==201||data.payment?.external_rows!==0||data.payment?.settlement_rows!==0))||
     po.status!=='confirmed'||po.commitments!==1||po.payments!==(env.G6_V44_M01_NATIVE==='1'?1:0)||po.executions!==1)
     throw Error('G6_DYNAMIC_HUB_VENDOR_SIMULATION_INVALID');
   }
  }else if(['HUB_RECEIVING','HUB_RECEIVING_READBACK','HUB_KOMBOX_DIRECT'].includes(stageId)){
   const po=await poState(db,context);
   const receipt=stageId==='HUB_RECEIVING' ? data : report('HUB_RECEIVING').data;
   const source=receipt?.receipt?.reference;
   if(data.reference!==context.order_reference||
      data.po_id!==po.id||data.db_fingerprint!==context.db_fingerprint||
      data.external_supplier_calls!==0||data.external_payment_executed!==false||
      (data.sha&&data.sha!==context.staging_sha)||
      !/^SUPPLIER_PACKAGE-[A-Z0-9-]{8,}$/i.test(String(source||''))||
      po.payments!==(env.G6_V44_M01_NATIVE==='1'?1:0)||po.executions!==1)
    throw Error('G6_DYNAMIC_PHYSICAL_PROVENANCE_INVALID_'+stageId);
   if(env.G6_V44_M01_NATIVE==='1'&&(receipt.ui_generation!=='v44-r0'||
    (stageId==='HUB_KOMBOX_DIRECT'&&data.ui_generation!=='v44-r0')))
    throw Error('G6_V44_PHYSICAL_UI_PROOF_REQUIRED_'+stageId);
   const receiptState=await db.query(
    'SELECT COUNT(*)::int AS n FROM hub_physical_units WHERE reference=$1 AND unit_type=$2',
    [source,'SUPPLIER_PACKAGE']);
   if(receiptState.rows[0]?.n!==1||po.status!=='hub_received')
    throw Error('G6_DYNAMIC_PHYSICAL_RECEIPT_PG_INVALID');
   if(stageId==='HUB_RECEIVING'){
    if(data.verdict!=='G6_HUB_RECEIPT_SIMULATED_CHROMIUM_PASS_NOT_KOM_BOX_GO'||
       data.physical_receipt_certified!==true||
       data.receipt?.gesture!=='Chromium button click'||data.after?.remaining!==0||
       data.after?.physical_units!==1||Number(data.after?.external_payment_authorizations)!==(env.G6_V44_M01_NATIVE==='1'?1:0))
      throw Error('G6_DYNAMIC_RECEIVING_UI_PG_INVALID');
   }else if(stageId==='HUB_RECEIVING_READBACK'){
    if(data.verdict!=='G6_HUB_RECEIPT_SIMULATED_CHROMIUM_HISTORICAL_UI_PG_READBACK_PASS'||
       data.physical_ref!==source||data.read_only!==true||
       data.readback?.remaining!==0||data.readback?.placements?.length!==1||
       data.readback.placements[0].reference!==source||
       data.readback.placements[0].evidence_method!=='MANUAL')
      throw Error('G6_DYNAMIC_RECEIVING_READBACK_INVALID');
   }else{
    // V35 : KOMBOX directe (QR des la creation, remplissage unite par unite par scan, poids, aucun sac).
    const boxState=await db.query(
     "SELECT state::text AS state,unit_type::text AS unit_type,gross_weight_kg FROM hub_physical_units WHERE id=$1",[data.box_id]);
    const bags=await db.query("SELECT COUNT(*)::int AS n FROM hub_physical_units WHERE order_id=$1 AND unit_type='HANDLING_UNIT'",[context.order_id]);
    if(data.verdict!=='G6_HUB_KOMBOX_DIRECT_CHROMIUM_PG_PASS'||data.direct_combox_certified!==true||
       !UUID.test(String(data.box_id||''))||!UUID.test(String(data.parcel_id||''))||
       data.after?.state!=='PACKED'||data.after?.bags!==0||Number(data.after?.units)<1||
       Number(data.after?.label_scan_count)!==Number(data.after?.units)||
       !(Number(data.after?.gross_weight_kg)>0)||
       boxState.rows.length!==1||boxState.rows[0].state!=='PACKED'||boxState.rows[0].unit_type!=='MARKET_PARCEL'||
       !(Number(boxState.rows[0].gross_weight_kg)>0)||bags.rows[0].n!==0)
      throw Error('G6_DYNAMIC_KOMBOX_DIRECT_INVALID');
   }
  }else if(['HUB_SHIPMENT','FORWARDER','CUSTOMS','RELAY_RECEIPT','CLIENT_PICKUP'].includes(stageId)){
   const ids=await finalMileIdentity(db,context,{m03:SCENARIO==='M03'});
   if(data.db_fingerprint!==context.db_fingerprint||
      data.sha!==context.staging_sha||
      data.external_supplier_calls!==0||data.external_payment_executed!==false||
      data.order_id!==context.order_id)
    throw Error('G6_DYNAMIC_FINAL_MILE_PROVENANCE_INVALID_'+stageId);
   const expected={
    HUB_SHIPMENT:env.G6_V44_M01_NATIVE==='1'?'G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER':
      'G6_HUB_SHIPMENT_SIMULATED_CHROMIUM_PG_PASS_HANDED_OVER',
    FORWARDER:'G6_FORWARDER_SIMULATED_CHROMIUM_PG_PASS_ARRIVED',
    M06_CUSTOMS:'G6_CUSTOMS_LOCAL_SIMULATED_CHROMIUM_PG_PASS',
    M06_RELAY_RECEIPT:'G6_RELAY_RECEIPT_SIMULATED_CHROMIUM_PG_PASS_AVAILABLE',
    M06_CLIENT_PICKUP:'G6_CLIENT_PICKUP_SIMULATED_CHROMIUM_PG_PASS_COLLECTED'
   };
   if(data.verdict!==expected[stageId]||
      (data.shipment_id&&data.shipment_id!==ids.shipment_id)||
      (data.parcel_id&&data.parcel_id!==ids.parcel_id))
    throw Error('G6_DYNAMIC_FINAL_MILE_UI_MISMATCH_'+stageId);
   const expectedStage={
    HUB_SHIPMENT:env.G6_V44_M01_NATIVE==='1'?'hub_ready':'handed_over',FORWARDER:'arrived',CUSTOMS:'local_delivery',
    RELAY_RECEIPT:'relay_received',CLIENT_PICKUP:'relay_received'
   }[stageId];
   const {rows}=await db.query(
    'SELECT stage::text stage FROM international_shipments WHERE id=$1',[ids.shipment_id]);
   if(rows.length!==1||rows[0].stage!==expectedStage)
    throw Error('G6_DYNAMIC_FINAL_MILE_PG_STAGE_INVALID_'+stageId);
   if(stageId==='HUB_SHIPMENT'&&env.G6_V44_M01_NATIVE==='1'){
    const proof=data.api_readback;
    if(data.ui_generation!=='v44-r0'||proof?.box_id!==ids.box_id||proof?.shipment_id!==ids.shipment_id||
       proof?.shipment_ref!==ids.shipment_ref||proof?.stage!=='hub_ready'||proof?.state!=='DISPATCHED'||
       data.after?.box?.length!==1||data.after.box[0].state!=='DISPATCHED')
     throw Error('G6_V44_HUB_DEPARTURE_EVIDENCE_INVALID');
    r4Checkpoint={order_id:context.order_id,order_reference:context.order_reference,po_id:ids.po_id,
     parcel_id:ids.parcel_id,allocation_id:ids.allocation_id,box_id:ids.box_id,box_ref:ids.box_ref,
     shipment_id:ids.shipment_id,shipment_ref:ids.shipment_ref,stage:'hub_ready',box_state:'DISPATCHED'};
   }
   if(stageId==='CLIENT_PICKUP'){
    const pg=await orderPg(db,context);
    const checks=await db.query(
     "SELECT COUNT(*)::int AS n FROM scans WHERE order_id=$1 AND step='collected'",
     [context.order_id]);
    // M03 : la remise locale a déjà laissé 1 scan « collected » ; la remise import en ajoute exactement 1.
    if(pg.status!=='collected'||checks.rows[0]?.n!==(SCENARIO==='M03'?2:1)||
       data.plaintext_pickup_code_logged!==false)
     throw Error('G6_DYNAMIC_PICKUP_ANTI_DOUBLE_INVALID');
   }
  }else throw Error('G6_REAL_BUYER_CASH_STAGE_NOT_IMPLEMENTED_'+stageId);
  return {...context,stage_id:stageId,
   attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',
   evidence_sha256:digest,external_supplier_calls:0,external_payment_executed:false,
   ...(r4Checkpoint?{r4_checkpoint:r4Checkpoint}:{})};
 }
 async function persistEvidence({stageId,attestation,context}){
  const {rel,digest}=report(stageId);
  if(!same(context,attestation)||attestation.stage_id!==stageId||
     digest!==attestation.evidence_sha256)
   throw Error('G6_DYNAMIC_EVIDENCE_CHANGED_BEFORE_PERSIST');
  const dest=path.join(ROOT,'test-results/g6-dynamic-checkpoints',stageId+'.json');
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  const record={...context,environment:'staging',stage_id:stageId,source_run_id:String(env.GITHUB_RUN_ID),
   evidence_path:rel,verdict:'PASS',evidence_sha256:digest,
   attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',
   ...(attestation.r4_checkpoint?{r4_checkpoint:attestation.r4_checkpoint}:{})};
  const temp=dest+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
  fs.renameSync(temp,dest);
  const stored=JSON.parse(fs.readFileSync(dest,'utf8'));
  if(stored.evidence_sha256!==digest)throw Error('G6_DYNAMIC_EVIDENCE_PERSISTENCE_FAILED');
  stageProofs.set(stageId,stored);
  return {...stored,persisted:true};
 }
 const m03import=createM03ImportStages({db,env,ROOT,REPORT_PATH,SCRIPTS,execute,report,stageProofs,verifyStage,orderPg,poState,marketProfile});
 return {
  attestRuntimeBeforeBuyer:async()=>{runtimePin=await attestedRuntime();return runtimePin;},
  resolveLocalStockProduct:async()=>{
   const {rows}=await db.query(`
    SELECT p.id,p.product_ref,d.amount
    FROM local_stock ls
    JOIN markets m ON m.id=ls.market_id AND m.code=$1
    JOIN products p ON p.id=ls.product_id
    JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE'
    JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id
    WHERE ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED'
      AND ls.qty_physical-COALESCE((SELECT SUM(a.quantity) FROM local_stock_allocations a
        WHERE a.local_stock_id=ls.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0)>=1
      AND p.lifecycle_status='active' AND p.is_active=TRUE AND p.is_available=TRUE
      AND e.commercial_exposure='ENABLED'
      AND EXISTS (SELECT 1 FROM product_skus sku WHERE sku.product_id=p.id AND sku.is_active=TRUE)
      AND p.product_ref<>$2
    ORDER BY p.product_ref LIMIT 1`,[marketProfile(env).code,require('./scenario-profile').M01_PRODUCT_REF]);
   // Prérequis catalogue/stock (déclaré par l'écran W3), jamais créé ici : absent = bloqué.
   if(rows.length!==1)throw Error('G6_M02_LOCAL_STOCK_PRODUCT_MISSING_'+marketProfile(env).code);
   return {id:rows[0].id,product_ref:rows[0].product_ref,price:Number(rows[0].amount)};
  },
  // M03 : panier mixte choisi en lecture seule (1 local != KPR-000165 + imports de >=3 sources distinctes), jamais créé ici.
  resolveMixedBasket:async()=>{
   const market=marketProfile(env).code;
   let basket;
   try{basket=selectMixedBasket(await readSellable(db,market))}
   catch(e){throw Error(String(e.message).replace(/^G6_M03_/,'G6_M03_PRODUCT_GAP_'+market+'_'))}
   const line=p=>({product_ref:p.product_ref,price:p.price,source_key:p.source_key});
   return {basket:{local:line(basket.local),imports:basket.imports.map(line)}};
  },
  resolveM06HubProduct:async()=>{
   const m=require('./manifest-loader').loadManifest('M06');
   const ref=m.fixture_plan.product.product_ref;
   const product=(await readSellable(db,marketProfile(env).code)).find(p=>p.product_ref===ref);
   if(!product||product.source_key!=='central_hub'||product.local_available!==0||!product.import_ready)
    throw Error('G6_M06_CENTRAL_HUB_PRODUCT_GAP_'+marketProfile(env).code);
   const {rows:skus}=await db.query(`SELECT id,stock,source,supplier_order_identity
    FROM product_skus WHERE product_id=$1 AND is_active=TRUE ORDER BY id`,[product.id]);
   if(skus.length!==1||Number(skus[0].stock)!==0||skus[0].source!=='MANUAL'||
     skus[0].supplier_order_identity!==null||!await isCentralHubOnOrderSku(db,product.id,skus[0].id))
    throw Error('G6_M06_CENTRAL_HUB_ON_ORDER_PRODUCT_INVALID');
   return {id:product.id,product_ref:product.product_ref,price:product.price,
    quantity:m.fixture_plan.buyer_order.quantity,fulfillment:'IMPORT',source_key:'central_hub'};
  },
  // N33 : produit à >= 2 SKU distincts, choisi en lecture seule, jamais créé ici.
  resolveMultiSkuProduct:async()=>require('./negative-scenarios').resolveMultiSku(db,marketProfile(env).code),
  executeBuyerChromium:async({product,basket,variants}={})=>{
   if(!runtimePin)throw Error('G6_DYNAMIC_RUNTIME_ATTESTATION_REQUIRED');
   fs.rmSync(path.join(ROOT,REPORT_PATH.BUYER),{force:true});
   const buyerEnv={...env,G6_CANONICAL_DB_FINGERPRINT:runtimePin.db_fingerprint};
   execute(SCRIPTS.BUYER,basket?{...buyerEnv,G6_M03_BASKET:JSON.stringify(basket)}:variants?{...buyerEnv,G6_N33_VARIANTS:JSON.stringify({product_ref:variants.product_ref,price:variants.price,skus:variants.skus})}:product?{...buyerEnv,G6_BUYER_PRODUCT_REF:product.product_ref,
    G6_BUYER_EXPECTED_PRICE:String(product.price)}:buyerEnv);
   issuedBuyer=report('BUYER').data;
   return issuedBuyer;
  },
  verifyBuyerIndependently:async({buyer,context})=>{
   if(buyer!==issuedBuyer)throw Error('G6_DYNAMIC_BUYER_NOT_FROM_CHROMIUM');
   return verifyStage('BUYER',context);
  },
  attestRuntime:async({context})=>attestedRuntime(context),
  importV44M06ManualPurchase:async()=>{
   if(!nativeM06||env.G6_V44_M06_RESUME_RUN!=='47927116608'||env.GITHUB_RUN_ATTEMPT!=='1'||SCENARIO!=='M06'||marketProfile(env).code!=='KM')
    throw Error('V44_M06_RESUME_ADAPTER_GUARD');
   const runtime=await attestedRuntime(),sourceSha='ae0c31befccd7f817881392c26732397569513c3',sourceRun='47927116608';
   const context={...runtime,order_id:'4a366669-f64d-44dc-a351-aeb59de0bff9',order_reference:'KUUIL5C'};
   if(runtime.db_fingerprint!=='8acbf99fef010c23eac7d252')throw Error('V44_M06_RESUME_DB_DRIFT');
   const pinned={"BUYER":["288f0429853032968d2935572667d0f5fd9cc5595b3db6f92321b1a9c82959d7","e2d43c39832657a32b0732d0b07ed78d46454ef702574909a5af7ea70e0eba6d"],"RELAY_CASH":["1c01a94d2ea6b641201b0cd1ac50c40812d574eab84b584a4b850e77dd7cf7f1","d3d7632dd5a947f33e42a76632e763fcfdbb5b17a07770ab048546b8ceff4519"],"HUB_PO":["5e48935268c06bb52aed985d8f1ab47ec01beacbc27e26b2460dd20f24d93071","02cce15af736da28f813279115fb923bcdace798fdc6d7b163c2d0dc484f5320"],"HUB_COMMITMENT":["d61d2bfc28f448ad98137f11a4bd6cd689e80210e0a268f59939a40b1b1d960a","b24942aded35203a06a2322db2ad2cda2b912d7ae8a22cdaff903b80415da65c"]};
   const prior=[];
   for(const [stage,[checkpointHash,evidenceHash]] of Object.entries(pinned)){
    const original=readProof(path.join(ROOT,'test-results/v44-m06-resume-import',stage+'.json'));
    const record=original.data;
    const evidence=report(stage);
    if(original.sha256!==checkpointHash||evidence.digest!==evidenceHash||record.evidence_sha256!==evidenceHash||
      !same({...context,staging_sha:sourceSha},record)||record.stage_id!==stage||record.source_run_id!==sourceRun||
      record.verdict!=='PASS'||record.environment!=='staging'||record.attestation_origin!=='INDEPENDENT_CHROMIUM_POSTGRESQL'||
      record.evidence_path!==REPORT_PATH[stage])throw Error('V44_M06_RESUME_SOURCE_DRIFT_'+stage);
    prior.push(Object.freeze({...record,source_staging_sha:sourceSha,staging_sha:runtime.staging_sha}));
   }
   const po=await poState(db,context);
   const pg=await orderPg(db,context);
   const {rows:[extra]}=await db.query(`SELECT
    (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1) AS authorizations,
    (SELECT count(*)::int FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id WHERE l.purchase_order_id=$1 AND l.cancelled_at IS NULL AND i.order_id<>$2) AS peers`,[po.id,context.order_id]);
   if(po.id!=='61827ab8-dba3-40a1-8a6d-a3e84c0ab9ef'||po.status!==(m06ReceiptResume?'confirmed':'notified')||po.trigger_mode!=='manual'||
    po.commitments!==1||po.payments!==(m06ReceiptResume?1:0)||po.executions!==(m06ReceiptResume?2:0)||extra.authorizations!==(m06ReceiptResume?2:1)||extra.peers!==0||
    pg.payment_status!=='paid'||pg.cash_count!==1||pg.control_count!==1)throw Error('V44_M06_RESUME_LIVE_STATE_DRIFT');

   if(m06ReceiptResume){
    const paidRun='48111383578',paidSha='2a266f1c0202b2eed70a8a76da284a484f3e01f5';
    const originalInputs=require('./m06-staging-rehearsal-inputs').buildM06RehearsalInputs(paidRun);
    const expected=JSON.parse(originalInputs.G6_M06_ACTUAL_PURCHASE_CAPTURE).allocations;
    const executions=(await db.query('SELECT seller_label,quantity,amount::text AS amount,currency,proof_ref FROM manual_purchase_executions WHERE purchase_order_id=$1',[po.id])).rows;
    const norm=x=>JSON.stringify([x.seller_label,Number(x.quantity),Number(x.amount),x.currency,x.proof_ref]);
    if(JSON.stringify(executions.map(norm).sort())!==JSON.stringify(expected.map(norm).sort()))throw Error('V44_M06_RESUME_MANUAL_EXECUTION_DRIFT');
    const authorization=(await db.query("SELECT amount::text AS amount,currency,proof_ref FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment'",[po.id])).rows;
    if(authorization.length!==1||Number(authorization[0].amount)!==30||authorization[0].currency!=='EUR'||authorization[0].proof_ref!==originalInputs.G6_M06_PAYMENT_AUTHORIZATION_PROOF)
     throw Error('V44_M06_RESUME_PAYMENT_AUTHORIZATION_DRIFT');
    // The pinned archive is downloaded and hash-checked by the owner-only workflow.
    // The receipt child additionally verifies zero physical allocations and external payments before any UI write.
    const paidPins={
     M06_MANUAL_PURCHASE:['5306dc2ba5912514ffb2aca11e8a0afdea9798b56b29cbc2d558194b627460ef','eaf73d93b7cf2784402d0ce9303aba43313504f17c8c9e4214cfbc1a4c27e2e6'],
     M06_PAYMENT_AUTHORIZATION:['a3cf4444aadc88849edd33dfbb12ce257e67c8c8911d80ab568c1bd2f37772ef','adad256027f25ccfe35664af3701cc76afa63d919df19d173c3dee5a60a01fd8']
    };
    for(const [stage,[checkpointHash,evidenceHash]] of Object.entries(paidPins)){
     const original=readProof(path.join(ROOT,'test-results/v44-m06-resume-import',stage+'.json'));
     const record=original.data;
     const evidence=report(stage);
     if(original.sha256!==checkpointHash||evidence.digest!==evidenceHash||
       !same({...context,staging_sha:paidSha},record)||record.stage_id!==stage||record.source_run_id!==paidRun||
       record.verdict!=='PASS'||record.environment!=='staging'||record.attestation_origin!=='INDEPENDENT_CHROMIUM_POSTGRESQL'||
       record.evidence_path!==REPORT_PATH[stage]||record.evidence_sha256!==evidence.digest)
      throw Error('V44_M06_RECEIPT_RESUME_SOURCE_DRIFT_'+stage);
     const cp=Object.freeze({...record,source_staging_sha:paidSha,staging_sha:runtime.staging_sha});
     importedSent.set(stage,cp);prior.push(cp);
    }
   }
   importedFreshBuyer=prior[0];importedFreshCash=prior[1];importedFreshDraft=prior[2];importedSent.set('HUB_COMMITMENT',prior[3]);
   for(const cp of prior){
    const proof=await verifyStage(cp.stage_id,context);
    if(proof.evidence_sha256!==cp.evidence_sha256)throw Error('V44_M06_RESUME_PROOF_DRIFT_'+cp.stage_id);
    stageProofs.set(cp.stage_id,cp);
    writeNew(path.join(ROOT,'test-results/g6-dynamic-checkpoints',cp.stage_id+'.json'),cp);
   }
   return {context,checkpoints:prior};
  },
  importV44FreshBuyer:async()=>{
   if(env.G6_V44_RESUME_SOURCE_RUN!=='47635359144'||env.G6_V44_M01_NATIVE!=='1'||env.GITHUB_RUN_ATTEMPT!=='1'||SCENARIO!=='M01'||marketProfile(env).code!=='KM')
    throw Error('V44_FRESH_RESUME_ADAPTER_GUARD');
   const resume=require('./v44-fresh-buyer-resume');
   const runtime=await attestedRuntime();
   const {context,checkpoint}=resume.load({root:ROOT,runtime,env});
   const pg=await orderPg(db,context);
   const snapshot=await require('../staging-local-stock-real-relay-cert').snapshot(db,context.order_id);
   if(env.G6_V44_RESUME_PAID_RUN){
    importedFreshCash=resume.loadPaid({root:ROOT,context,env});
    const {rows:lines}=await db.query("SELECT l.id,l.purchase_order_id,l.product_sku_id,l.supplier_id,l.supplier_sku,l.supplier_unit_ref,l.quantity,l.supplier_order_identity->>'provider' AS provider FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id WHERE i.order_id=$1 AND l.cancelled_at IS NULL",[context.order_id]);
    if(env.G6_V44_RESUME_DRAFT_RUN){
     importedFreshDraft=resume.loadDraft({root:ROOT,context,env});
     resume.assertPaid(pg,snapshot,lines,true);
     const po=await poState(db,context,await uniquePoId(db,context.order_id));
     const {rows:[extra]}=await db.query(`SELECT (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1) AS all_authorizations,
      (SELECT count(*)::int FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id WHERE l.purchase_order_id=$1 AND l.cancelled_at IS NULL AND i.order_id<>$2) AS peer_lines`,[po.id,context.order_id]);
     if(env.G6_V44_RESUME_SENT_RUN){
      for(const cp of resume.loadSent({root:ROOT,context,env}))importedSent.set(cp.stage_id,cp);
      if(resumeConfirmed)resume.loadConfirmed({root:ROOT,env});
      if(po.id!==resume.DRAFT.po||po.status!==(resumeConfirmed?'confirmed':'notified')||po.commitments!==1||po.payments!==0||
        po.executions!==(resumeConfirmed?1:0)||extra.all_authorizations!==1||extra.peer_lines!==0)
       throw Error('V44_SENT_LIVE_STATE_DRIFT');
     }else resume.assertDraftState({...po,...extra});
    }else resume.assertPaid(pg,snapshot,lines);
   }else resume.assertPending(pg,snapshot);
   importedFreshBuyer=checkpoint;
   const proof=await verifyStage('BUYER',context);
   if(proof.evidence_sha256!==checkpoint.evidence_sha256)throw Error('V44_FRESH_RESUME_BUYER_BYTES_CHANGED');
   stageProofs.set('BUYER',checkpoint);
   const dest=path.join(ROOT,'test-results/g6-dynamic-checkpoints/BUYER.json');
   fs.mkdirSync(path.dirname(dest),{recursive:true});
   fs.writeFileSync(dest,JSON.stringify(checkpoint,null,2)+'\n',{flag:'wx',mode:0o600});
   if(importedFreshCash){
    const cashProof=await verifyStage('RELAY_CASH',context);
    if(cashProof.evidence_sha256!==importedFreshCash.evidence_sha256)throw Error('V44_FRESH_RESUME_CASH_BYTES_CHANGED');
    stageProofs.set('RELAY_CASH',importedFreshCash);
    fs.writeFileSync(path.join(ROOT,'test-results/g6-dynamic-checkpoints/RELAY_CASH.json'),JSON.stringify(importedFreshCash,null,2)+'\n',{flag:'wx',mode:0o600});
   }
   if(importedFreshDraft){
    const proof=await verifyStage('HUB_PO',context);
    if(proof.evidence_sha256!==importedFreshDraft.evidence_sha256)throw Error('V44_FRESH_RESUME_DRAFT_BYTES_CHANGED');
    stageProofs.set('HUB_PO',importedFreshDraft);
    fs.writeFileSync(path.join(ROOT,'test-results/g6-dynamic-checkpoints/HUB_PO.json'),JSON.stringify(importedFreshDraft,null,2)+'\n',{flag:'wx',mode:0o600});
   }
   for(const [stage,cp] of importedSent){
    await verifyStage(stage,context);
    stageProofs.set(stage,cp);
    fs.writeFileSync(path.join(ROOT,'test-results/g6-dynamic-checkpoints',stage+'.json'),JSON.stringify(cp,null,2)+'\n',{flag:'wx',mode:0o600});
   }
   return {context,checkpoint,cashCheckpoint:importedFreshCash,draftCheckpoint:importedFreshDraft,sentCheckpoints:[...importedSent.values()]};
  },
  // Import only the authenticated, immutable failed-run artifact for this R1 continuation.
  importV44R1Checkpoint:async({checkpoint,context})=>{
   const pinned={BUYER:'86d0f9cc13ef3e828e5e1b6c08ae88189eb27d05cd0a7b89c9acedaad2cdf0fb',RELAY_CASH:'fcb7c800937204e7cbcdc6158521629fe805512d0f7b2f05c325a199771e5593',HUB_PO:'51dc33d7ae19ebd223dbbef87ae9b58403e51145e18908eba3770b8ab639d552'};
   const sourceRun=checkpoint.stage_id==='HUB_PO'?'47517625428':'47515746093';
   if(env.G6_V44_RESUME_SOURCE_RUN!=='47515746093'||SCENARIO!=='M01'||context.market!=='KM'||
     context.order_id!=='7051eb1c-1949-497e-85df-ad5e00b5dbc4'||context.order_reference!=='KZSJS56'||
     context.staging_sha!=='7a942f25e08abcbaa678fee0aa1423a0e5470970'||context.db_fingerprint!=='8acbf99fef010c23eac7d252'||
     !same(context,checkpoint)||checkpoint.source_run_id!==sourceRun||checkpoint.verdict!=='PASS'||
     checkpoint.attestation_origin!=='INDEPENDENT_CHROMIUM_POSTGRESQL'||!Object.hasOwn(pinned,checkpoint.stage_id)||
     checkpoint.evidence_path!==REPORT_PATH[checkpoint.stage_id]||checkpoint.evidence_sha256!==pinned[checkpoint.stage_id])
    throw Error('V44_R1_IMPORTED_CHECKPOINT_INVALID');
   const verified=await verifyStage(checkpoint.stage_id,context);
   if(verified.evidence_sha256!==pinned[checkpoint.stage_id])throw Error('V44_R1_IMPORTED_BYTES_CHANGED');
   stageProofs.set(checkpoint.stage_id,Object.freeze({...checkpoint}));
   return verified;
  },
  authenticateCheckpoint:async({checkpoint,context})=>{
   if(!['BUYER',...DOWNSTREAM_M01.slice(0,-1),...(LOCAL_FLOW.includes(SCENARIO)?M02_STAGES:[]),...(SCENARIO==='M03'?M03_ORACLE_STAGES:[]),...(SCENARIO==='M06'?M06_STAGES:[])].includes(checkpoint.stage_id)||
     (checkpoint.source_run_id!==String(env.GITHUB_RUN_ID)&&importedSent.get(checkpoint.stage_id)!==checkpoint&&!(importedFreshBuyer&&checkpoint.stage_id==='BUYER'&&checkpoint.source_run_id===importedFreshBuyer.source_run_id&&checkpoint.source_staging_sha===importedFreshBuyer.source_staging_sha)&&!(importedFreshCash&&checkpoint.stage_id==='RELAY_CASH'&&checkpoint.source_run_id===importedFreshCash.source_run_id&&checkpoint.source_staging_sha===importedFreshCash.source_staging_sha)&&!(importedFreshDraft&&checkpoint.stage_id==='HUB_PO'&&checkpoint.source_run_id===importedFreshDraft.source_run_id&&checkpoint.source_staging_sha===importedFreshDraft.source_staging_sha)&&!(env.G6_V44_RESUME_SOURCE_RUN==='47515746093'&&((checkpoint.source_run_id==='47515746093'&&['BUYER','RELAY_CASH'].includes(checkpoint.stage_id))||(checkpoint.source_run_id==='47517625428'&&checkpoint.stage_id==='HUB_PO'))))||
     checkpoint.evidence_path!==REPORT_PATH[checkpoint.stage_id])
    throw Error('G6_DYNAMIC_CROSS_RUN_REQUIRES_AUTHENTICATED_GITHUB_ARTIFACT');
   const saved=stageProofs.get(checkpoint.stage_id);
   if(!saved||!same(context,saved)||saved.source_run_id!==checkpoint.source_run_id||saved.evidence_sha256!==checkpoint.evidence_sha256)
    throw Error('G6_DYNAMIC_CHECKPOINT_NOT_PERSISTED_LOCALLY');
   return verifyStage(checkpoint.stage_id,context);
  },
  executeStage:async({stageId,context})=>{
   if(![...DOWNSTREAM_M01,...(LOCAL_FLOW.includes(SCENARIO)?M02_STAGES:[]),...(SCENARIO==='M03'?M03_ORACLE_STAGES:[]),...(SCENARIO==='M06'?M06_STAGES:[])].includes(stageId))
    throw Error('G6_DYNAMIC_DOWNSTREAM_STAGE_NOT_MIGRATED_'+stageId);
   if(env.G6_V44_M01_NATIVE==='1'&&!(nativeM06&&M06_STAGES.includes(stageId))&&!['RELAY_CASH','HUB_PO','HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION','HUB_RECEIVING','HUB_RECEIVING_READBACK','HUB_KOMBOX_DIRECT','HUB_SHIPMENT'].includes(stageId))
    throw Error('G6_V44_STAGE_NOT_YET_NATIVE_'+stageId);
   if(m06ReceiptResume&&['M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION'].includes(stageId))throw Error('V44_M06_RECEIPT_PREDECESSOR_REPLAY_FORBIDDEN');
   if(importedSent.size&&['RELAY_CASH','HUB_PO','HUB_COMMITMENT','HUB_VENDOR_READINESS'].includes(stageId))
    throw Error('V44_SENT_PREDECESSOR_REPLAY_FORBIDDEN');
   if(!stageProofs.has('BUYER'))throw Error('G6_DYNAMIC_BUYER_CHECKPOINT_MISSING');
   await attestedRuntime(context);
   if(SCENARIO==='M03'&&M03_IMPORT_STAGES.includes(stageId))
    return m03import.execute(stageId,context,finalMileIdentity);
   if(stageId==='RELAY_CASH'){
    if(importedFreshCash||env.G6_V44_RESUME_PAID_RUN)throw Error('V44_PAID_RESUME_CASH_REPLAY_FORBIDDEN');
    await verifyStage('BUYER',context);
    if(importedFreshBuyer)require('./v44-fresh-buyer-resume').assertPending(await orderPg(db,context),await require('../staging-local-stock-real-relay-cert').snapshot(db,context.order_id));
    fs.rmSync(path.join(ROOT,REPORT_PATH.RELAY_CASH),{force:true});
    execute(SCRIPTS.RELAY_CASH,{
     ...env,G6_CANONICAL_MARKET:marketProfile(env).code,G6_DYNAMIC_FRESH_BUYER:'1',
     G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
     G6_CANONICAL_ORDER_ID:context.order_id,G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint
    });
    return report('RELAY_CASH').data;
   }
   if(M03_ORACLE_STAGES.includes(stageId)){
    // Oracle clé M03 (lecture seule PG) : jamais collected avant la remise des lignes import.
    const predecessor=stageId==='M03_NOT_COLLECTED'?'LOCAL_CLIENT_PICKUP':'CLIENT_PICKUP';
    if(!stageProofs.has(predecessor))throw Error('G6_M03_PREDECESSOR_MISSING_'+predecessor);
    await verifyStage(predecessor,context);
    const phase=stageId==='M03_NOT_COLLECTED'?'local_collected':'final';
    const oracle=await m03.assertMixedPhase(db,context.order_id,phase);
    const out=path.join(ROOT,REPORT_PATH[stageId]);
    fs.mkdirSync(path.dirname(out),{recursive:true});
    const rec={schema:'komerce-g6-m03-oracle/1',scenario_id:'M03',market:context.market,order_id:context.order_id,
     reference:context.order_reference,oracle_verdict:'PASS',oracle,db_fingerprint:context.db_fingerprint,sha:context.staging_sha,
     external_supplier_calls:0,external_payment_executed:false,production_permitted:false};
    if(stageId==='M03_COLLECTED_FINAL')rec.o_fin=await oracles.financeOracle(db,{orderId:context.order_id,reference:context.order_reference});
    fs.writeFileSync(out,JSON.stringify(rec,null,2)+'\n');
    return report(stageId).data;
   }
   if(M02_STAGES.includes(stageId)){
    const predecessor=stageId==='LOCAL_RELAY_AVAILABLE'?'RELAY_CASH':'LOCAL_RELAY_AVAILABLE';
    if(!LOCAL_FLOW.includes(SCENARIO)||!stageProofs.has(predecessor))
     throw Error('G6_M02_PREDECESSOR_MISSING_'+predecessor);
    await verifyStage(predecessor,context);
    fs.rmSync(path.join(ROOT,REPORT_PATH[stageId]),{force:true});
    execute(SCRIPTS[stageId],{
     ...env,G6_DYNAMIC_FRESH_ORDER:'1',G6_CANONICAL_PHASE:stageId.replace(/^M06_/,''),
     G6_CANONICAL_ORDER_ID:context.order_id,
     G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
     G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint
    });
    return report(stageId).data;
   }
   if(SCENARIO==='M06'&&M06_FINAL_STAGES.includes(stageId)){
    const predecessor={M06_FORWARDER:'M06_SHIPMENT_HANDOVER',M06_CUSTOMS:'M06_FORWARDER',
     M06_RELAY_RECEIPT:'M06_CUSTOMS',M06_CLIENT_PICKUP:'M06_RELAY_RECEIPT',M06_SAV_ORACLE:'M06_CLIENT_PICKUP'}[stageId];
    if(!stageProofs.has(predecessor))throw Error('G6_DYNAMIC_M06_FINAL_PREDECESSOR_MISSING_'+predecessor);
    await verifyStage(predecessor,context);
    const ids=await finalMileIdentity(db,context,{m06:true});
    if(stageId==='M06_SAV_ORACLE'){
     fs.rmSync(path.join(ROOT,REPORT_PATH[stageId]),{force:true});
     execute(SCRIPTS[stageId],{...env,...(nativeM06?{G6_V44_R1_ONLY:'1'}:{}),G6_DYNAMIC_FRESH_ORDER:'1',G6_CANONICAL_PHASE:stageId,
      G6_CANONICAL_ORDER_ID:context.order_id,G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
      G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint,G6_CANONICAL_ORDER_ITEM_ID:ids.order_item_id});
     return report(stageId).data;
    }
    if(nativeM06)return nativeR4(stageId,context);
    const orderLine=(await db.query('SELECT quantity FROM order_items WHERE id=$1',[ids.order_item_id])).rows[0];
    const lineCount=Number(orderLine?.quantity||0);
    if(lineCount!==3)throw Error('G6_DYNAMIC_M06_IMPORT_QUANTITY_DRIFT');
    fs.rmSync(path.join(ROOT,REPORT_PATH[stageId]),{force:true});
    execute(SCRIPTS[stageId],{...env,G6_DYNAMIC_FRESH_ORDER:'1',G6_CANONICAL_PHASE:stageId,
     G6_CANONICAL_ORDER_ID:context.order_id,G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
     G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint,
     G6_CANONICAL_PO_ID:ids.po_id,G6_CANONICAL_PO_IDS:JSON.stringify([ids.po_id]),
     G6_CANONICAL_SHIPMENT_ID:ids.shipment_id,G6_CANONICAL_SHIPMENT_REF:ids.shipment_ref,
     G6_CANONICAL_PARCEL_ID:ids.parcel_id,G6_CANONICAL_BOX_ID:ids.box_id,
     G6_CANONICAL_ALLOCATION_ID:ids.allocation_id,G6_CANONICAL_ORDER_ITEM_ID:ids.order_item_id,
     G6_CANONICAL_IMPORT_ITEMS:'1',G6_CANONICAL_IMPORT_UNITS:String(lineCount),
     G6_CANONICAL_IMPORT_ITEM_IDS:JSON.stringify([ids.order_item_id]),
     G6_CANONICAL_ALLOCATION_IDS:JSON.stringify([ids.allocation_id]),
     G6_CANONICAL_RECEIPT_REFERENCES:JSON.stringify([report('M06_RECEIVING').data.receipt.reference]),
     G6_CANONICAL_PHASE:stageId.replace(/^M06_/,''),G6_TARGET_MARKET:'KM'});
    return report(stageId).data;
   }
   if(SCENARIO==='M06'&&M06_PREP_STAGES.includes(stageId)){
    const predecessor={M06_MANUAL_PURCHASE:'HUB_COMMITMENT',
     M06_PAYMENT_AUTHORIZATION:'M06_MANUAL_PURCHASE',M06_RECEIVING:'M06_PAYMENT_AUTHORIZATION',
     M06_DIRECT_COMBOX:'M06_RECEIVING',M06_SHIPMENT_HANDOVER:'M06_DIRECT_COMBOX'}[stageId];
    if(!stageProofs.has(predecessor))throw Error('G6_DYNAMIC_M06_PREDECESSOR_MISSING_'+predecessor);
    await verifyStage(predecessor,context);
    const poId=await uniquePoId(db,context.order_id);
    const prior=report('HUB_PO').data;
    const draftPo=(prior.gestures||[]).find(x=>x.key==='prepare-draft-po'&&x.verdict==='PASS');
    if(draftPo?.purchase_order_id!==poId)throw Error('G6_DYNAMIC_M06_PO_IDENTITY_DRIFT');
    if(nativeM06&&stageId==='M06_SHIPMENT_HANDOVER'){await startNativeDeparture(context,poId);return nativeR4(stageId,context);}
    const extra={
     M06_MANUAL_PURCHASE:{G6_CANONICAL_PHASE:'M06_MANUAL_PURCHASE',G6_M06_ACTUAL_PURCHASE_CAPTURE:env.G6_M06_ACTUAL_PURCHASE_CAPTURE},
     M06_PAYMENT_AUTHORIZATION:{G6_CANONICAL_PHASE:'M06_SUPPLIER_PAYMENT_AUTHORIZATION',G6_M06_PAYMENT_AUTHORIZATION_PROOF:env.G6_M06_PAYMENT_AUTHORIZATION_PROOF},
     M06_RECEIVING:{G6_CANONICAL_PHASE:'M06_HUB_RECEIVING',G6_M06_RECEIPT_PROOF_REF:env.G6_M06_RECEIPT_PROOF_REF},
     M06_DIRECT_COMBOX:{G6_CANONICAL_PHASE:'M06_DIRECT_COMBOX',G6_M06_COMBOX_PROOF_REF:env.G6_M06_COMBOX_PROOF_REF},
     M06_SHIPMENT_HANDOVER:{G6_CANONICAL_PHASE:'M06_HUB_SHIPMENT_HANDOVER',G6_M06_FORWARDER_NAME:env.G6_M06_FORWARDER_NAME,
      G6_M06_TRANSPORT_MODE:env.G6_M06_TRANSPORT_MODE,G6_M06_HANDOVER_PROOF_REF:env.G6_M06_HANDOVER_PROOF_REF}
    }[stageId];
    fs.rmSync(path.join(ROOT,REPORT_PATH[stageId]),{force:true});
    execute(SCRIPTS[stageId],{...env,...extra,...(nativeM06?{G6_V44_R1_ONLY:'1'}:{}),G6_DYNAMIC_FRESH_ORDER:'1',
     G6_CANONICAL_ORDER_ID:context.order_id,G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
     G6_CANONICAL_PO_ID:poId,G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint,G6_TARGET_MARKET:'KM'});
    return report(stageId).data;
   }
   if(stageId!=='HUB_PO'){
    const predecessor={
     HUB_COMMITMENT:'HUB_PO',
     HUB_VENDOR_READINESS:'HUB_COMMITMENT',
     HUB_VENDOR_SIMULATION:'HUB_VENDOR_READINESS',
     HUB_RECEIVING:'HUB_VENDOR_SIMULATION',
     HUB_RECEIVING_READBACK:'HUB_RECEIVING',
     HUB_KOMBOX_DIRECT:'HUB_RECEIVING_READBACK',
     HUB_SHIPMENT:'HUB_KOMBOX_DIRECT',FORWARDER:'HUB_SHIPMENT',
     CUSTOMS:'FORWARDER',RELAY_RECEIPT:'CUSTOMS',CLIENT_PICKUP:'RELAY_RECEIPT'
    }[stageId];
    if(!stageProofs.has(predecessor))
     throw Error('G6_DYNAMIC_HUB_PREDECESSOR_MISSING_'+predecessor);
    await verifyStage(predecessor,context);
    const poId=await uniquePoId(db,context.order_id);
    const record=report('HUB_PO').data;
    const draftPo=(record.gestures||[]).find(x=>x.key==='prepare-draft-po'&&x.verdict==='PASS');
    if(draftPo?.purchase_order_id!==poId)
     throw Error('G6_DYNAMIC_HUB_PO_IDENTITY_DRIFT');
    // The physical supplier package does not exist during director commitment
    // or supplier readiness. Read it only after a successful HUB_RECEIVING.
    const needsReceipt=['HUB_RECEIVING_READBACK','HUB_KOMBOX_DIRECT',
     'HUB_SHIPMENT','FORWARDER','CUSTOMS',
     'RELAY_RECEIPT','CLIENT_PICKUP'].includes(stageId);
    const receipt=needsReceipt?report('HUB_RECEIVING').data:null;
    const source=receipt?.receipt?.reference||'';
    if(stageId!=='HUB_RECEIVING'&&['HUB_RECEIVING_READBACK','HUB_KOMBOX_DIRECT'].includes(stageId)&&
      !/^SUPPLIER_PACKAGE-[A-Z0-9-]{8,}$/i.test(source))
     throw Error('G6_DYNAMIC_PHYSICAL_RECEIPT_REFERENCE_MISSING');
    const finalStages=['HUB_SHIPMENT','FORWARDER','CUSTOMS','RELAY_RECEIPT','CLIENT_PICKUP'];
    const finalIds=finalStages.includes(stageId)?await finalMileIdentity(db,context,{beforeShipment:stageId==='HUB_SHIPMENT'}):null;
    fs.rmSync(path.join(ROOT,REPORT_PATH[stageId]),{force:true});
    execute(SCRIPTS[stageId],{
     ...env,G6_DYNAMIC_FRESH_ORDER:'1',G6_CANONICAL_PHASE:stageId,
     ...(env.G6_V44_M01_NATIVE==='1'?{G6_V44_R1_ONLY:'1'}:{}),
     G6_CANONICAL_ORDER_ID:context.order_id,
     G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
     G6_CANONICAL_PO_ID:poId,G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint,
     G6_CANONICAL_RECEIPT_REFERENCE:source,
     ...(finalIds?Object.fromEntries(Object.entries(finalIds).map(([k,v])=>['G6_CANONICAL_'+k.toUpperCase(),v])):{})
    });
    return report(stageId).data;
   }
   if(importedFreshDraft||env.G6_V44_RESUME_DRAFT_RUN)throw Error('V44_DRAFT_RESUME_PO_REPLAY_FORBIDDEN');
   if(!stageProofs.has('RELAY_CASH'))
    throw Error('G6_DYNAMIC_CASH_CHECKPOINT_MISSING');
   await verifyStage('RELAY_CASH',context);
   const buyer=report('BUYER').data;
   if(!UUID.test(String(buyer.buyer_id||''))||
      buyer.order?.id!==context.order_id||
      !env.E2E_AGENT_HUB_EMAIL||!env.E2E_AGENT_HUB_PASSWORD||
      !env.E2E_AGENT_RELAIS_EMAIL||!env.E2E_AGENT_RELAIS_PASSWORD)
    throw Error('G6_DYNAMIC_HUB_IDENTITY_NOT_BOUND');
   fs.rmSync(path.join(ROOT,REPORT_PATH.HUB_PO),{force:true});
   const runner=spawnSync(process.platform==='win32'?'npx.cmd':'npx',[
    'playwright','test','--config=playwright.hub-v1-clicks.config.js',
    SCRIPTS.HUB_PO
   ],{cwd:ROOT,env:{...env,PGOPTIONS:'-c default_transaction_read_only=on',
    E2E_CLICKS_BASE_URL:BASE,G6_CANONICAL_HUB_STAGE:'1',
    G6_CANONICAL_ORDER_REFERENCE:context.order_reference,
    G6_CANONICAL_ORDER_ID:context.order_id,
    G6_CANONICAL_BUYER_ID:buyer.buyer_id,G6_CANONICAL_DB_FINGERPRINT:context.db_fingerprint
   },stdio:'inherit',timeout:16*60*1000});
   if(runner.error||runner.status!==0)
    throw Error('G6_DYNAMIC_HUB_CHROMIUM_FAILED');
   return report('HUB_PO').data;
  },
  verifyStageProof:async({stageId,proof,context})=>{
   if(![...DOWNSTREAM_M01,...(LOCAL_FLOW.includes(SCENARIO)?M02_STAGES:[]),...(SCENARIO==='M03'?M03_ORACLE_STAGES:[]),...(SCENARIO==='M06'?M06_STAGES:[])].includes(stageId)||
      JSON.stringify(proof)!==JSON.stringify(report(stageId).data))
    throw Error('G6_DYNAMIC_STAGE_PROOF_MISMATCH');
   return verifyStage(stageId,context);
  },
  persistEvidence
 };
}
module.exports={createRealBuyerCashAdapters,komboxEvidenceMethod};
