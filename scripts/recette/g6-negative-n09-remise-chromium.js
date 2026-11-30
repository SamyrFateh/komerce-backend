/** @komerce-arch-lite
 * @role g6-negative-n09-remise-chromium
 * @domain orders
 * @layer script
 * @owner backend-core
 * @purpose N09 (staging only) : cash non encaissé (RELAY_CASH sauté), commande impayée absente de la session de retrait V35 ; refus attendu à l'ouverture, aucune écriture SQL.
 * @db-read orders, users, cash_collections, scans
 * @db-write none
 * @impact-areas staging-only, pickup
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {verifyMarkedG6Buyer}=require('../../services/g6-staging-buyer-identity-guard');
const {runtime}=require('./g6-hub-shipment-chromium');
const {login}=require('./g6-canonical-forwarder-chromium');
const {customer}=require('./g6-canonical-client-pickup-chromium');
const V35=require('./canonical/v35-pickup-session');
const {attachDedicatedRelayByUI}=require('./g6-canonical-relay-receipt-chromium');
const {observe,fullError}=require('./canonical/observability');
const env=process.env,BASE='https://komerce-backend-production.up.railway.app';
const ID=env.G6_CANONICAL_ORDER_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE;
const OUT=path.resolve('test-results/g6-negative-n09');
let OBS=null;
const report={schema:'komerce-g6-negative-n09/1',scenario_id:'N09',market:MK.code,reference:REF,order_id:ID,
 provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',refusal_point:null,refusal_visible:false,events:[],
 external_supplier_calls:0,external_payment_executed:false,plaintext_pickup_code_logged:false,production_permitted:false};
const check=(v,e)=>{if(!v)throw Error(e)};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n')};
async function main(){
 let browser,clientContext;
 try{
  save();
  check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
   env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&
   env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&
   env.G6_CANONICAL_PHASE==='N09_REMISE_REFUSED'&&env.G6_CANONICAL_SCENARIO==='N09'&&
   env.G6_DYNAMIC_FRESH_ORDER==='1'&&env.G6_TARGET_MARKET===MK.code&&/^[a-f0-9-]{36}$/i.test(ID||''),
   'G6_N09_OWNER_STAGING_GUARD');
  const guard=await confirmTarget({db,env});
  check(guard.confirmed&&guard.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_N09_DB_FINGERPRINT_DRIFT');
  report.db_fingerprint=guard.fingerprint;report.sha=await runtime();
  const {rows:[o]}=await db.query(`SELECT o.reference,o.status::text AS status,o.payment_status::text AS payment_status,o.relais_id,o.user_id,
    u.phone,u.email,u.role::text AS role,(SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) AS cash_count
    FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1`,[ID]);
  check(o&&o.reference===REF&&o.status==='pending'&&o.payment_status==='pending'&&o.cash_count===0,'G6_N09_PRECONDITION_CASH_NOT_PENDING');
  const buyer={id:o.user_id,email:o.email,phone:o.phone,role:o.role};
  check(await verifyMarkedG6Buyer(db,buyer,env),'G6_N09_EXISTING_MARKED_BUYER_REQUIRED');
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  // V35 : commande impayée = aucune unité éligible. Côté client, aucun justificatif de retrait n'est émis ; côté relais, aucune session ne s'ouvre.
  const c=await customer(browser,buyer,{sessionOnly:true});clientContext=c.ctx;
  let credential=null;
  try{credential=await V35.credentialFor(c.page,o.relais_id,report,MK.code)}
  catch(e){report.refusal_point='CLIENT_CREDENTIAL_REFUSED_'+String(e.message).split('_').pop();report.refusal_visible=true}
  save();
  report.client_credential_offered=!!credential;
  report.events.push({key:'client-credential-attempt',offered:!!credential,refusal_point:report.refusal_point||null});save();
  const actor=await login(browser,'E2E_AGENT_RELAIS_','agent_relais');
  try{
   const me=await (await actor.page.request.get('/api/auth/me')).json();
   let {rows:[staff]}=await db.query('SELECT role::text AS role,relais_id FROM users WHERE id=$1',[me.id]);
   check(staff?.role==='agent_relais','G6_N09_RELAY_ACTOR_ROLE_INVALID');
   if(staff.relais_id!==o.relais_id){
    await attachDedicatedRelayByUI(browser,me.id,o.relais_id);
    ({rows:[staff]}=await db.query('SELECT role::text AS role,relais_id FROM users WHERE id=$1',[me.id]));
   }
   check(staff.relais_id===o.relais_id,'G6_N09_RELAY_ACTOR_MISMATCH');
   await V35.allowSessionWrites(actor.page);
   actor.page.on('dialog',d=>d.accept());
   // Écran de session : on tente d'ouvrir avec le justificatif s'il existe (alors aucun article éligible), sinon avec la référence de la commande impayée.
   report.typed_kind=credential?'CLIENT_CREDENTIAL':'ORDER_REFERENCE';
   const open=await V35.openSessionScreen(actor.page,credential||REF,MK.code);
   report.session_opened=open.opened;report.open_feedback=open.text;
   check(!open.opened,'G6_N09_PRODUCT_GAP_SESSION_OPENED_FOR_UNPAID_ORDER');
   report.refusal_point=report.refusal_point||('RELAY_SESSION_REFUSED_'+(open.tone||'NO_TONE'));
   report.refusal_visible=report.refusal_visible||!!open.text;
   const {rows:[after]}=await db.query(`SELECT (SELECT count(*)::int FROM scans WHERE order_id=$1 AND step='collected') AS collected_scans,
     (SELECT status::text FROM orders WHERE id=$1) AS status`,[ID]);
   check(after.collected_scans===0&&after.status==='pending'&&actor.blocked.length===0,'G6_N09_PRODUCT_GAP_UNPAID_ORDER_HANDED_OFF');
   report.events.push({key:'relay-session-attempt',refusal_point:report.refusal_point});save();
   await actor.page.screenshot({path:path.join(OUT,'n09-session.png')}).catch(()=>{});
  }finally{await actor.ctx.close()}
  check(!!report.refusal_point,'G6_N09_SCREEN_MISSING_NO_REFUSAL_OBSERVED');
  await runtime();
  report.verdict='G6_N09_REMISE_REFUSED_CHROMIUM_PASS';save();
 }catch(e){report.error=fullError(e);save();process.exitCode=2}
 finally{if(clientContext)await clientContext.close().catch(()=>{});if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end();console.log(JSON.stringify(report))}
}
if(require.main===module)main();
module.exports={main};
