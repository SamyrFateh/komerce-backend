#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role g6-canonical-hub-receiving-chromium
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Continue same M01 simulated vendor PO to a single human-UI Hub receipt.
 * @impact-areas hub, purchasing, staging-only
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {login}=require('./g6-hub-commitment-chromium');
const env=process.env;
const ROOT=path.resolve(__dirname,'../..');
const OUT=path.join(ROOT,'test-results/g6-hub-receiving');
const {observe,fullError}=require("./canonical/observability");let OBS=null;
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck,humanPress}=require('./canonical/actors/human-gestures');
const ORDER=env.G6_CANONICAL_ORDER_ID||'';
const PO=env.G6_CANONICAL_PO_ID||'';
const REF=env.G6_CANONICAL_ORDER_REFERENCE||'';
const SHA=/^[a-f0-9]{40}$/i;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const report={schema:'komerce-g6-hub-receiving/1',scenario_id:'M01',market:MK.code,
  reference:REF,order_id:ORDER,po_id:PO,verdict:'BLOCKED',
  provenance:'SIMULATED / STAGING ONLY',physical_receipt_certified:false,
  external_supplier_calls:0,external_payment_executed:false};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');};
function check(ok,code){if(!ok)throw Error(code);}
async function runtimeSha(initial){
 const r=await fetch(env.STAGING_BASE_URL.replace(/\/$/,'')+'/health/version');
 check(r.status===200,'G6_RECEIPT_HEALTH_'+r.status);
 const sha=String((await r.json()).commit||'');
 check(SHA.test(sha),'G6_RECEIPT_RUNTIME_SHA_INVALID');
 // Runtime equivalence is established ONLY by the workflow's authenticated
 // preflight / ancestry proof; do not assume any changed application files.
 if(env.G6_DYNAMIC_FRESH_ORDER==='1'){
  check(sha===env.E2E_EXPECTED_DEPLOY_SHA,'G6_RECEIPT_DYNAMIC_RUNTIME_SHA_DRIFT');
  if(initial)check(sha===initial,'G6_RECEIPT_SHA_CHANGED_DURING_RUN');
  return sha;
 }
 const p=JSON.parse(fs.readFileSync(path.join(ROOT,'test-results/staging-chromium/deployment-preflight.json'),'utf8'));
 check((p.status==='DEPLOY_SHA_MATCHED'&&sha===env.E2E_EXPECTED_DEPLOY_SHA)||
   (p.status==='DEPLOY_RUNTIME_EQUIVALENT'&&p.observed_sha===sha&&
    p.observed_sha===env.E2E_EXPECTED_DEPLOY_SHA&&SHA.test(p.expected_sha)&&Array.isArray(p.tooling_diff)&&
    p.tooling_diff.length>0), 'G6_RECEIPT_RUNTIME_DRIFT');
 if(initial)check(sha===initial,'G6_RECEIPT_SHA_CHANGED_DURING_RUN');
 return sha;
}
async function state(){
 const {rows}=await db.query([
  'SELECT po.id po_id,po.status::text po_status,o.id order_id,o.reference,',
  'o.simulation_scope,o.payment_status::text payment_status,',
  'pl.id line_id,pl.quantity,pl.confirmed_quantity,pl.product_sku_id,',
  '(SELECT COUNT(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type=',"'supplier_payment') AS payment_authorizations,",
  '(SELECT COUNT(*)::int FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id) AS manual_executions',
  'FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL',
  'JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id',
  'WHERE po.id=$1 AND o.id=$2 AND o.reference=$3'
 ].join(' '),[PO,ORDER,REF]);
 check(rows.length===1,'G6_RECEIPT_PO_LINE_COUNT_NOT_ONE');
 return rows[0];
}
function base(s,allowedStatuses=['confirmed']){
 check(s.po_id===PO&&s.order_id===ORDER&&s.reference===REF&&
   s.simulation_scope==='G6-BUYER'&&s.payment_status==='paid'&&
   allowedStatuses.includes(s.po_status)&&Number(s.confirmed_quantity)===Number(s.quantity)&&
   Number(s.quantity)===1&&Number(s.manual_executions)===1&&
   Number(s.payment_authorizations)===(env.G6_V44_M01_NATIVE==='1'?1:0)&&!!s.product_sku_id,
   'G6_RECEIPT_SIMULATED_VENDOR_PROVENANCE_INVALID');
}
async function physical(reference){
 const r=await db.query('SELECT id,reference,unit_type::text unit_type,state::text state FROM hub_physical_units WHERE reference=$1',[reference]);
 return r.rows;
}
async function fillV44ReceiptQuantity(page,panel,quantity){
 check(Number.isSafeInteger(quantity)&&quantity>0,'G6_RECEIPT_V44_QUANTITY_INVALID');
 const row=panel.locator('[data-quality-row="0"]');
 check(await row.count()===1,'G6_RECEIPT_V44_UI_LINE_COUNT');
 if(quantity===1){
  const radio=row.locator('input[value="good"]');
  check(await radio.count()===1,'G6_RECEIPT_V44_SINGLE_QUALITY_CONTROL');
  await humanCheck(page,radio);
  check(await radio.isChecked(),'G6_RECEIPT_V44_SINGLE_QUALITY_DRIFT');
 }else{
  const good=row.locator('[data-quality-good]'),bad=row.locator('[data-quality-bad]');
  const confirmed=panel.locator('[data-quality-proof="0"] [data-quality-confirmed]');
  check(await good.count()===1&&await bad.count()===1&&await confirmed.count()===1,'G6_RECEIPT_V44_MULTI_QUALITY_CONTROL');
  await humanFill(page,good,String(quantity));
  await humanFill(page,bad,'0');
  await humanCheck(page,confirmed);
  check(await good.inputValue()===String(quantity)&&await bad.inputValue()==='0'&&await confirmed.isChecked(),'G6_RECEIPT_V44_MULTI_QUALITY_DRIFT');
 }
}
// M01/M06 is exercised against frozen V44, never the legacy Hub page.
async function openV44Receipt(page,before,proof,reference,{quantity=1,onPreflight=()=>{}}={}){
 check(Number.isSafeInteger(quantity)&&quantity>0,'G6_RECEIPT_V44_QUANTITY_INVALID');
 const response=await humanGoto(page,'/admin',{waitUntil:'domcontentloaded'});
 check(response?.headers()['x-admin-generation']==='v44-r0','G6_RECEIPT_V44_GENERATION_REQUIRED');

 const markets=page.locator('#market');
 // A single authorized market is implicit in V44; do not reveal or mutate a hidden select.
 const capsResponse=await page.request.get('/api/market-delegation/session/capabilities');
 check(capsResponse.ok(),'G6_RECEIPT_V44_CAPABILITIES_HTTP');
 const caps=await capsResponse.json();
 const scopes=[...new Set((caps.markets||[]).map(x=>x.market_code).filter(x=>x&&x!=='ALL'))];
 check(caps.role==='agent_hub'&&scopes.includes(MK.code)&&caps.destinations?.includes('hub'),'G6_RECEIPT_V44_MARKET_SCOPE');
 // V44_RECEIPT_POST_NAVIGATION
 await page.locator('#v44-r0-curtain').waitFor({state:'detached',timeout:25000});
 await page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]').waitFor({state:'visible',timeout:25000});
 console.log('[VERT] RECEPTION - poste Hub accessible');
 await markets.waitFor({state:'attached',timeout:25000});
 if(await markets.isVisible()){
   if(await markets.inputValue()!==MK.code)await humanSelect(page,markets,MK.code);
 }else check(scopes.length===1&&scopes[0]===MK.code,'G6_RECEIPT_V44_IMPLICIT_MARKET_NOT_UNIQUE');
 const board=await page.request.get('/api/hub/board?view=po');
 check(board.status()===200,'G6_RECEIPT_V44_BOARD_HTTP_'+board.status());
 const matches=(await board.json()).purchase_orders.filter(p=>p.id===PO&&p.market===MK.code);
 check(matches.length===1&&/^[A-Za-z0-9_.:-]+$/.test(matches[0].reference),'G6_RECEIPT_V44_PO_IDENTITY');
 const poRef=matches[0].reference;
 const available=await page.request.get('/api/scans/hub/receivable');
 check(available.status()===200,'G6_RECEIPT_V44_RECEIVABLE_HTTP_'+available.status());
 const pos=(await available.json()).purchase_orders;
 check(Array.isArray(pos),'G6_RECEIPT_V44_RECEIVABLE_SHAPE');
 const candidates=pos.filter(p=>p.purchase_order_id===PO);
 const lines=candidates.length===1&&Array.isArray(candidates[0].lines)?candidates[0].lines.filter(l=>l.remaining_quantity>0):[];
 check(lines.length===1&&lines[0].product_sku_id===before.product_sku_id&&lines[0].remaining_quantity===quantity,'G6_RECEIPT_V44_RECEIVABLE_LINE_MISMATCH');
 await humanClick(page,page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]'));
 const frame=page.frameLocator('iframe:visible');
 await frame.locator('#app .board').waitFor({state:'visible',timeout:25000});
 console.log('[VERT] RECEPTION - tableau Hub ouvert, PO '+poRef);
 const nav=frame.getByRole('navigation',{name:'Dossiers ouverts'});
 const card=frame.locator('#app .board .ticket[data-do="open"][data-id='+JSON.stringify(poRef)+']');
 await card.waitFor({state:'visible',timeout:30000});
 check(await card.count()===1,'G6_RECEIPT_V44_PO_CARD_AMBIGUOUS');
 await humanClick(page,card);
 console.log('[VERT] RECEPTION - dossier PO ouvert');
 await nav.locator('[data-do="hub-tab-focus"][aria-current="page"][data-id='+JSON.stringify(poRef)+']').waitFor();
 const panel=frame.locator('.receipt-work');
 const button=panel.locator('[data-do="receive-legacy"][data-id='+JSON.stringify(poRef)+']');
 await button.waitFor({state:'visible',timeout:25000});
 check(await panel.locator('[data-quality-row]').count()===1,'G6_RECEIPT_V44_UI_LINE_COUNT');
 await humanFill(page,panel.locator('[data-quality-reference]'),reference);
 await fillV44ReceiptQuantity(page,panel,quantity);
 await humanSelect(page,panel.locator('[data-quality-mode]'),'MANUAL');
 await humanFill(page,panel.locator('[data-quality-code]'),proof);
 await humanCheck(page,panel.locator('[data-quality-physical]'));
 onPreflight({purchase_order_id:PO,po_reference:poRef,product_sku_id:before.product_sku_id,remaining:quantity});
 return button;
}
async function main(){
 let browser;
 try {
  save();
  check(env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&
    env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.NODE_ENV==='test'&&
    env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
    env.G6_CANONICAL_PHASE==='HUB_RECEIVING'&&['M01','M03'].includes(env.G6_CANONICAL_SCENARIO)&&
    env.G6_TARGET_MARKET===MK.code&&(REF==='KL1WGP6'||(env.G6_DYNAMIC_FRESH_ORDER==='1'&&/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(REF)))&&UUID.test(PO)&&UUID.test(ORDER)&&
    SHA.test(env.E2E_EXPECTED_DEPLOY_SHA||'')&&!!env.DATABASE_URL&&
    env.STAGING_BASE_URL==='https://komerce-backend-production.up.railway.app',
    'G6_RECEIPT_OWNER_STAGING_GUARD');
  const t=await confirmTarget({db,env});
  check(t.confirmed&&t.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,
    'G6_RECEIPT_DATABASE_MISMATCH');
  report.db_fingerprint=t.fingerprint;
  report.sha=await runtimeSha();
  const before=await state();base(before);
  const progress=await db.query(
    'SELECT COALESCE(SUM(GREATEST(v.effective_quantity-v.received_quantity,0)),0)::int remaining FROM v_purchase_line_progress v JOIN purchase_lines pl ON pl.id=v.line_id WHERE pl.purchase_order_id=$1 AND NOT v.cancelled',[PO]);
  check(progress.rows[0]?.remaining===1,'G6_RECEIPT_ALREADY_RECEIVED_OR_WRONG_REMAINING');
  report.before={po_status:before.po_status,expected:1,remaining:1,physical_received:false};
  save();
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  // Allow precisely one real UI receipt write, never a direct test request or external transport.
  const actor=await login(browser,'E2E_AGENT_HUB_',{readOnly:true});
  try {
   const useV44=env.G6_V44_R1_ONLY==='1'&&env.G6_CANONICAL_SCENARIO==='M01'&&MK.code==='KM';
   const proof='[SIMULATED / STAGING ONLY] G6-M01-RECEPTION-'+REF;
   const reference=useV44?'SUPPLIER_PACKAGE-'+PO:'SIM-STAGING-RECEPTION-'+REF;
   if(useV44)check((await physical(reference)).length===0,'G6_RECEIPT_V44_REFERENCE_ALREADY_EXISTS');
   let sent=0,button;
   await actor.page.route('**/api/scans/hub/receive',async route=>{
     const req=route.request();
     let exact=req.method()==='POST'&&new URL(req.url()).origin===env.STAGING_BASE_URL&&sent===0;
     if(exact&&useV44){
       let body;try{body=req.postDataJSON()}catch(_){body=null;}
       const c=body?.contents;
       exact=body?.reference===reference&&Array.isArray(c)&&c.length===1&&
         c[0].purchase_order_id===PO&&c[0].product_sku_id===before.product_sku_id&&
         c[0].quantity===1&&c[0].evidence_method==='MANUAL'&&c[0].evidence_ref===proof;
     }
     if(exact){sent++;return route.continue();}
     actor.blocked.push({method:req.method(),path:new URL(req.url()).pathname});
     return route.abort('blockedbyclient');
   });
   if(useV44){
     button=await openV44Receipt(actor.page,before,proof,reference,{quantity:1,onPreflight:proof=>{report.ui_generation='v44-r0';report.v44_preflight=proof;save();}});
   }else{
     await humanGoto(actor.page,'/admin/hub-live?view=execute&market='+MK.code+'',{waitUntil:'domcontentloaded'});
     await humanClick(null,actor.page.getByRole('tab',{name:'Réceptions'}));
     const card=actor.page.locator('[data-receive-po="'+PO+'"]');
     await card.waitFor({state:'visible',timeout:25000});
     await humanCheck(null,card.locator('[data-receive-manual-toggle]'));
     await humanFill(null,card.locator('[data-receive-manual-proof]'),proof);
     await humanFill(null,card.locator('[data-receive-line="0"]'),'1');
     await humanFill(null,card.locator('.kmc-workspace-receive-tracking'),reference);
     button=card.locator('[data-workspace-action="receive-supplier"]');
   }
   check(await button.isEnabled(),'G6_RECEIPT_UI_ACTION_DISABLED');
   const responsePromise=actor.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/scans/hub/receive'&&r.request().method()==='POST',{timeout:30000});
   const refreshed=useV44?actor.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/hub/board'&&r.request().method()==='GET'&&r.ok(),{timeout:30000}).catch(()=>null):null;
   await humanClick(actor.page,button);
   const response=await responsePromise;
   const json=await response.json().catch(()=>({}));
   check(response.status()===200||response.status()===201,'G6_RECEIPT_UI_HTTP_'+response.status()+'_'+(json.code||''));
   check(useV44?json.unit?.reference===reference&&UUID.test(json.unit?.id||'')&&json.quarantined===false:json.unit?.reference?.startsWith('SUPPLIER_PACKAGE-'),'G6_RECEIPT_PHYSICAL_REFERENCE_ABSENT');
   report.receipt={http:response.status(),reference:json.unit.reference,...(useV44?{unit_id:json.unit.id}:{}),
    unit_type:json.unit.unit_type,quarantined:json.quarantined||false,
    gesture:'Chromium button click',evidence_method:'MANUAL',evidence_ref:proof};
   save();
   check(sent===1,'G6_RECEIPT_POST_COUNT');
   if(useV44){
     check(await refreshed,'G6_RECEIPT_V44_UI_READBACK_ABSENT');
     const reread=await actor.page.request.get('/api/scans/hub/receivable');
     check(reread.status()===200,'G6_RECEIPT_V44_API_READBACK_HTTP_'+reread.status());
     const remaining=(await reread.json()).purchase_orders;
     check(Array.isArray(remaining)&&remaining.filter(p=>p.purchase_order_id===PO).every(p=>Array.isArray(p.lines)&&p.lines.every(l=>Number.isSafeInteger(l.remaining_quantity)&&l.remaining_quantity===0)),'G6_RECEIPT_V44_API_REMAINING');
     report.api_readback={purchase_order_id:PO,remaining:0,hub_board_http:200,receivable_http:reread.status()};
     save();
   }
   await actor.page.screenshot({path:path.join(OUT,'hub-receipt-simulated.png'),fullPage:true});
   check(actor.blocked.length===0,'G6_RECEIPT_UNEXPECTED_UI_WRITES');
  }finally{await actor.ctx.close();}
  const after=await state();base(after,['hub_received']);
  const physicalUnits=await physical(report.receipt.reference);
  check(physicalUnits.length===1&&physicalUnits[0].unit_type==='SUPPLIER_PACKAGE',
    'G6_RECEIPT_PHYSICAL_UNIT_NOT_UNIQUE');
  const endProgress=await db.query(
    'SELECT COALESCE(SUM(GREATEST(v.effective_quantity-v.received_quantity,0)),0)::int remaining FROM v_purchase_line_progress v JOIN purchase_lines pl ON pl.id=v.line_id WHERE pl.purchase_order_id=$1 AND NOT v.cancelled',[PO]);
  check(endProgress.rows[0]?.remaining===0,'G6_RECEIPT_PO_NOT_SOLD_OUT');
  if(report.ui_generation==='v44-r0'){
   check(physicalUnits[0].id===report.receipt.unit_id,'G6_RECEIPT_V44_PHYSICAL_UUID_MISMATCH');
   const placement=(await db.query("SELECT a.order_id,a.purchase_order_id,a.purchase_line_id,p.quantity,p.operation_type::text operation_type,p.evidence_method::text evidence_method,p.evidence_ref FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL",[physicalUnits[0].id])).rows;
   check(placement.length===1&&placement[0].order_id===ORDER&&placement[0].purchase_order_id===PO&&placement[0].purchase_line_id===before.line_id&&Number(placement[0].quantity)===1&&placement[0].operation_type==='RECEIVE'&&placement[0].evidence_method==='MANUAL'&&placement[0].evidence_ref==='[SIMULATED / STAGING ONLY] G6-M01-RECEPTION-'+REF,'G6_RECEIPT_V44_PG_LINEAGE');
   report.pg_readback={order_id:ORDER,purchase_order_id:PO,purchase_line_id:before.line_id,unit_id:physicalUnits[0].id,remaining:0};
  }
  await runtimeSha(report.sha);
  report.after={remaining:0,physical_units:1,unit_state:physicalUnits[0].state,
    external_payment_authorizations:after.payment_authorizations};
  report.physical_receipt_certified=true;
  report.next_stage='KOM_BOX';
  report.verdict='G6_HUB_RECEIPT_SIMULATED_CHROMIUM_PASS_NOT_KOM_BOX_GO';
  save();
 } catch(e){
  report.verdict='BLOCKED';report.error=fullError(e);
  if(browser){try{const pages=browser.contexts().flatMap(c=>c.pages());if(pages.length)await pages[0].screenshot({path:path.join(OUT,'blocked.png')});}catch(_){}}
  save();process.exitCode=2;
 }finally{if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end().catch(()=>{});console.log(JSON.stringify(report));}
}
if(require.main===module)main();
module.exports={base,openV44Receipt};
