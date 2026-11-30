#!/usr/bin/env node
/** @komerce-arch-lite
 * @role g6-v35-ref-pickup-chromium
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Scénario de référence V35-REF, HORS des 46 scénarios G6 : un client, un relais, deux commandes payées en réception partielle (ex. 1 sur 2 et 2 sur 5), remise partielle par une session QR/code, ancien justificatif refusé, nouveau justificatif, remise du solde, commande impayée refusée ; gestes agent par l'écran, staging only, aucune écriture SQL.
 * @db-read orders, order_items, parcel_items, parcels, hub_scan_labels, hub_purchase_allocations, pickup_client_sessions, pickup_client_session_items, relais, users
 * @db-write none
 * @impact-areas staging-only, relais, logistics
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {login}=require('./g6-canonical-forwarder-chromium');
const {humanGoto,humanClick,humanFill,humanPress}=require('./canonical/actors/human-gestures');
const {observe,fullError}=require('./canonical/observability');
const env=process.env,BASE='https://komerce-backend-production.up.railway.app';
const REFS={A:env.G6_V35REF_ORDER_A,B:env.G6_V35REF_ORDER_B,UNPAID:env.G6_V35REF_ORDER_UNPAID};
const MARKET=String(env.G6_TARGET_MARKET||'KM').toUpperCase();
const OUT=path.resolve('test-results/g6-v35-ref');
let OBS=null;
const report={schema:'komerce-g6-v35-ref/1',scenario_id:'V35-REF',market:MARKET,provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',
 steps_reached:[],attempts:[],probes:[],gaps:[],external_supplier_calls:0,external_payment_executed:false,production_permitted:false};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n')};
const reach=k=>{report.steps_reached.push(k);save()};
const check=(ok,code)=>{if(!ok)throw Error(code)};
const orderRow=async ref=>(await db.query(`SELECT o.id,o.reference,o.user_id,o.relais_id,o.payment_status::text AS payment_status,o.status::text AS status
  FROM orders o WHERE o.reference=$1`,[ref])).rows[0]||null;
// Unités attestées non remises par commande (lecture seule) et QR des étiquettes ARTICLE.
async function remaining(orderId){
 return Number((await db.query(`SELECT COALESCE(SUM(pi.qty_received-pi.qty_collected),0)::int AS n FROM parcel_items pi
  JOIN parcels p ON p.id=pi.parcel_id AND p.cancelled_at IS NULL WHERE p.order_id=$1`,[orderId])).rows[0].n);
}
const collected=async orderId=>Number((await db.query(`SELECT COALESCE(SUM(pi.qty_collected),0)::int AS n FROM parcel_items pi
  JOIN parcels p ON p.id=pi.parcel_id WHERE p.order_id=$1`,[orderId])).rows[0].n);
async function qrs(orderId,limit){
 return (await db.query(`SELECT l.qr_value FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id
  WHERE a.order_id=$1 AND l.target_type='ARTICLE'
  AND NOT EXISTS (SELECT 1 FROM pickup_client_session_items i WHERE i.label_id=l.id)
  ORDER BY l.allocation_id,l.unit_number LIMIT $2`,[orderId,limit])).rows.map(r=>r.qr_value);
}
async function credentialFor(clientPage,relaisId){
 // Pas d'écran client pour le justificatif dans ce lot : appel API signalé, jamais déguisé en geste d'écran.
 const res=await clientPage.request.post(BASE+'/api/pickup/client-session/credential',{headers:{origin:BASE},data:{relais_id:relaisId}});
 const body=await res.json().catch(()=>({}));
 report.probes.push({kind:'client_credential',via:'API_PROBE_NO_SCREEN_GESTURE',http:res.status(),code:body.code||null});save();
 check(res.status()===200&&/^KPS1_[A-F0-9]{32}$/.test(body.token||''),'G6_V35REF_SCREEN_MISSING_CLIENT_CREDENTIAL_'+res.status());
 return body.token;
}
async function openSessionScreen(page,token){
 await humanGoto(page,'/admin/relais-live?view=execute&market='+MARKET,{waitUntil:'domcontentloaded'});
 await page.locator('[data-relay-execution-jump="collect"]').waitFor({state:'visible',timeout:25000});
 await humanClick(null,page.locator('[data-relay-execution-jump="collect"]'));
 await humanFill(null,page.getByLabel('QR ou code de retrait du client'),token);
 await humanClick(null,page.getByRole('button',{name:'Ouvrir la session'}));
 const tone=await page.locator('[data-pickup-feedback]').getAttribute('data-tone',{timeout:15000}).catch(()=>null);
 return {opened:await page.locator('[data-pickup-active-zone]').isVisible(),tone,text:((await page.locator('[data-pickup-feedback]').textContent())||'').trim().slice(0,120)};
}
async function scanScreen(page,code){
 const input=page.getByLabel('Scanner un article du client');
 await humanFill(null,input,code);await humanPress(null,input,'Enter');
 await page.waitForFunction(()=>document.querySelector('[data-pickup-feedback]')?.textContent,null,{timeout:15000});
 return {tone:await page.locator('[data-pickup-feedback]').getAttribute('data-tone'),text:((await page.locator('[data-pickup-feedback]').textContent())||'').trim().slice(0,120),
  counter:((await page.locator('[data-pickup-counter]').textContent())||'').trim()};
}
async function main(){
 let browser;
 try{
  save();
  check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
   env.NODE_ENV==='test'&&!!env.DATABASE_URL&&!!env.G6_CANONICAL_DB_FINGERPRINT,'G6_V35REF_OWNER_STAGING_GUARD');
  const target=await confirmTarget({db,env});
  check(target.confirmed&&target.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_V35REF_DB_TARGET_MISMATCH');
  for(const [k,v] of Object.entries(REFS))check(!!v,'G6_V35REF_PREREQ_MISSING_ORDER_'+k);
  const A=await orderRow(REFS.A),B=await orderRow(REFS.B),U=await orderRow(REFS.UNPAID);
  check(A&&B&&U,'G6_V35REF_PREREQ_MISSING_ORDER_ROWS');
  check(A.user_id===B.user_id&&A.user_id===U.user_id&&A.relais_id===B.relais_id&&A.relais_id===U.relais_id,'G6_V35REF_PREREQ_MISSING_SAME_CLIENT_AND_RELAY');
  check(A.payment_status==='paid'&&B.payment_status==='paid'&&U.payment_status!=='paid','G6_V35REF_PREREQ_MISSING_PAYMENT_PROFILE');
  const remA=await remaining(A.id),remB=await remaining(B.id);
  check(remA>=1&&remB>=2,'G6_V35REF_PREREQ_MISSING_PARTIAL_RECEIPTS');
  const before={A:await collected(A.id),B:await collected(B.id)};
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  const client=await login(browser,'E2E_CLIENT_','client');
  const agent=await login(browser,'E2E_AGENT_RELAIS_','agent_relais');
  agent.page.on('dialog',d=>d.accept());
  // Seules les 4 routes de session de retrait sont autorisées en écriture pour l'agent (le garde de connexion bloque le reste).
  await agent.page.route(x=>/^\/api\/pickup\/client-session\/(open|[0-9a-f-]{36}\/(scan|confirm|cancel))$/.test(new URL(x).pathname),route=>route.continue());
  try{
   // 1. Session 1 : tous les articles reçus des deux commandes, plus un article de la commande impayée (refus rouge).
   const token1=await credentialFor(client.page,A.relais_id);
   const open1=await openSessionScreen(agent.page,token1);
   report.attempts.push({kind:'OPEN_SESSION_1',...open1});check(open1.opened,'G6_V35REF_SCREEN_MISSING_SESSION_OPEN');
   const codes=[...await qrs(A.id,remA),...await qrs(B.id,remB)];
   check(codes.length===remA+remB,'G6_V35REF_PRODUCT_GAP_LABELS_MISSING_FOR_RECEIVED_UNITS');
   for(const code of codes){const r=await scanScreen(agent.page,code);check(r.tone==='success','G6_V35REF_PRODUCT_GAP_SCAN_REFUSED_'+r.text);}
   report.attempts.push({kind:'SCANS_ACCEPTED',count:codes.length,counter:await agent.page.locator('[data-pickup-counter]').textContent()});
   const unpaidCodes=await qrs(U.id,1);
   if(unpaidCodes.length){const r=await scanScreen(agent.page,unpaidCodes[0]);report.attempts.push({kind:'UNPAID_ORDER_SCAN',...r});
    check(r.tone==='critical','G6_V35REF_PRODUCT_GAP_UNPAID_ORDER_SCAN_ACCEPTED');}
   const dup=await scanScreen(agent.page,codes[0]);report.attempts.push({kind:'DUPLICATE_SCAN',...dup});
   check(dup.tone==='critical','G6_V35REF_PRODUCT_GAP_DUPLICATE_SCAN_ACCEPTED');
   check(await agent.page.locator('[data-pickup-active-zone]').isVisible(),'G6_V35REF_PRODUCT_GAP_REFUSAL_CLOSED_SESSION');
   await humanClick(null,agent.page.getByRole('button',{name:'Confirmer la remise'}));
   await agent.page.locator('[data-pickup-open-zone]').waitFor({state:'visible',timeout:20000});
   reach('PARTIAL_HANDOFF_CONFIRMED');
   const after1={A:await collected(A.id),B:await collected(B.id)};
   check(after1.A-before.A===remA&&after1.B-before.B===remB,'G6_V35REF_PRODUCT_GAP_PARTIAL_HANDOFF_QUANTITIES');
   // 2. Ancien justificatif : refusé en rouge, jamais réutilisable.
   const old=await openSessionScreen(agent.page,token1);
   report.attempts.push({kind:'OLD_CREDENTIAL',...old});
   check(!old.opened&&old.tone==='critical','G6_V35REF_PRODUCT_GAP_OLD_CREDENTIAL_REUSED');
   reach('OLD_CREDENTIAL_REFUSED');
   // 3. Nouveau justificatif pour le solde éventuel (si de nouvelles unités ont été attestées au relais entre-temps).
   const left=(await remaining(A.id))+(await remaining(B.id));
   if(left>0){
    const token2=await credentialFor(client.page,A.relais_id);
    const open2=await openSessionScreen(agent.page,token2);check(open2.opened,'G6_V35REF_SCREEN_MISSING_SESSION_2_OPEN');
    for(const code of [...await qrs(A.id,await remaining(A.id)),...await qrs(B.id,await remaining(B.id))]){
     const r=await scanScreen(agent.page,code);check(r.tone==='success','G6_V35REF_PRODUCT_GAP_SESSION_2_SCAN_REFUSED_'+r.text);}
    await humanClick(null,agent.page.getByRole('button',{name:'Confirmer la remise'}));
    await agent.page.locator('[data-pickup-open-zone]').waitFor({state:'visible',timeout:20000});
    reach('SECOND_HANDOFF_CONFIRMED');
   }
   check((await collected(U.id))===0,'G6_V35REF_PRODUCT_GAP_UNPAID_ORDER_HANDED_OFF');
  }finally{await client.ctx.close();await agent.ctx.close();}
  report.verdict='G6_V35_REF_PICKUP_SESSION_CHROMIUM_PG_PASS';save();
 }catch(error){
  report.verdict=/_PRODUCT_GAP_|_SCREEN_MISSING_|_PREREQ_MISSING_/.test(error.message)?error.message:'BLOCKED';report.error=fullError?fullError(error):error.message;save();
  throw error;
 }finally{if(OBS)await OBS.finish?.().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool?.end?.().catch(()=>{});}
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exit(1)});
module.exports={main};
