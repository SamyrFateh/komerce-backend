/** @komerce-arch-lite
 * @role v44-r4-pickup-credential
 * @domain auth-identity
 * @layer test
 * @owner backend-core
 * @purpose Issue the real V35 credential in-memory for the exact marked M01 buyer.
 * @db-read orders, users, e2e_test_accounts, otp_codes, pickup_client_sessions, parcels, parcel_items
 * @db-write-via:g6-staging-buyer-identity-guard otp_codes
 * @impact-areas staging-only, pickup, auth
 */
'use strict';
const {randomInt,createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {goldenQuantity}=require('./v44-r1-browser-controls');
const {verifyMarkedG6Buyer,preseedG6BuyerOtp}=require('../../services/g6-staging-buyer-identity-guard');
const {humanGoto,humanClick,humanFill,humanSelect}=require('./canonical/actors/human-gestures');
const BASE='https://komerce-backend-production.up.railway.app';
const check=(condition,code)=>{if(!condition)throw Error('V44_R4_PICKUP_'+code)};
// Recovery is deliberately a separate owner-selected staging operation, pinned
// to the one failed run which created a credential but did not hand over stock.
function recoveryAllowed(env,checkpoint){
 return env.R4_ISSUE_TITLE==='[staging-op] v44-r4-fresh-M01-KM pickup-recover'&&
  env.G6_V44_R4_FRESH_SOURCE_RUN==='47665642481'&&checkpoint?.order_reference==='KYJGM48';
}
function recoverablePhysical(row){
 return row.order_status==='available'&&row.parcel_status==='available'&&Number(row.qty_collected)===0&&
  row.collected_scans===0&&row.consumed_items===0&&row.session_items===0&&row.issued_sessions===1&&row.open_sessions===0;
}
function recoverableSession(rows){
 return rows.length===1&&rows[0].status==='ISSUED'&&rows[0].never_opened===true&&
  rows[0].never_closed===true&&rows[0].attempts===0&&rows[0].items===0&&rows[0].from_failed_run===true;
}
async function liveSessions(db,buyerId,relaisId){
 return (await db.query("SELECT s.id,s.status,s.opened_at IS NULL AND s.opened_by IS NULL AS never_opened,s.closed_at IS NULL AS never_closed,s.attempts,"+
  "(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id) AS items,"+
  "s.created_at BETWEEN '2026-12-06T18:21:05Z'::timestamptz AND '2026-12-06T18:22:30Z'::timestamptz AS from_failed_run "+
  "FROM pickup_client_sessions s WHERE s.user_id=$1 AND s.relais_id=$2 AND s.status IN ('ISSUED','OPEN')",[buyerId,relaisId])).rows;
}
function fixtureAllowed(env,checkpoint=null){
 const fresh=!!env.G6_V44_R4_FRESH_CHECKPOINT;
 const scenario=env.G6_CANONICAL_SCENARIO||'M01';
 const nativeM06=scenario==='M06'&&checkpoint?.scenario_id==='M06'&&checkpoint.quantity===3&&(env.R4_ISSUE_TITLE==='[staging-op] v44-r4-fresh-M06-KM pickup'||require('./v44-r4-run-phase').nativeM06Mode(env,'pickup'));
 const scoped=fresh ? (nativeM06||scenario==='M01'&&(env.R4_ISSUE_TITLE==='[staging-op] v44-r4-fresh-M01-KM pickup'||recoveryAllowed(env,checkpoint))) &&
  checkpoint?.order_id===env.G6_CANONICAL_ORDER_ID && checkpoint?.order_reference===env.G6_CANONICAL_ORDER_REFERENCE &&
  checkpoint?.po_id===env.G6_CANONICAL_PO_ID && checkpoint?.order_reference!=='KZSJS56' &&
  checkpoint?.order_id!=='7051eb1c-1949-497e-85df-ad5e00b5dbc4' && (env.GITHUB_SHA===env.E2E_EXPECTED_DEPLOY_SHA||env.G6_V44_R4_RUNTIME_EQUIVALENT==='1') :
  env.R4_ISSUE_TITLE==='[staging-op] v44-r4-M01-KZSJS56 pickup' && env.G6_CANONICAL_ORDER_ID==='7051eb1c-1949-497e-85df-ad5e00b5dbc4';
 return env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
 env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.GITHUB_RUN_ATTEMPT==='1'&&
 scoped&&
 env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
 env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&
 env.G6_V44_R4_MODE==='pickup';
}
// Keep the authenticated boutique context: use the real desktop navigation
// rather than reloading a deep link while identity restoration is in flight.
async function openWithdrawalScreen(page,relaisId,click=humanClick){
 const nav=page.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]');
 check(await nav.count()===1,'WITHDRAWAL_NAV_AMBIGUOUS');
 await nav.waitFor({state:'visible',timeout:20000});
 await click(null,nav);
 const card=page.locator('#k-track-view [data-withdrawal-relay="'+relaisId+'"]');
 await card.waitFor({state:'visible',timeout:25000});
 check(await card.count()===1,'WITHDRAWAL_CARD_AMBIGUOUS');
}
// First issue only: a missing prior code is expected, not a locator to wait on.
async function firstWithdrawalCredential(page,relaisId){
 const card=page.locator('#k-track-view [data-withdrawal-relay="'+relaisId+'"]');
 const codeEl=card.locator('[data-withdrawal-code]');
 const button=card.locator('button.k-withdrawal-action');
 check(await card.count()===1&&await codeEl.count()===0&&await button.count()===1,'WITHDRAWAL_FIRST_ISSUE_REQUIRED');
 await button.waitFor({state:'visible',timeout:15000});
 check(await button.isEnabled(),'WITHDRAWAL_BUTTON_DISABLED');
 const pending=page.waitForResponse(r=>r.url()===BASE+'/api/pickup/client-session/credential'&&r.request().method()==='POST',{timeout:30000}).catch(()=>null);
 // One native click only; never retry the issuance after an uncertain result.
 try{await button.click({timeout:15000});}catch(_){throw Error('V44_R4_PICKUP_WITHDRAWAL_CLICK_RECONCILE');}
 const response=await pending;
 check(!!response,'WITHDRAWAL_POST_NOT_OBSERVED_RECONCILE');
 // issueClientSessionCredential creates a session and returns HTTP 201.
 check(response.status()===201,'WITHDRAWAL_POST_REJECTED_RECONCILE');
 await codeEl.waitFor({state:'visible',timeout:20000}).catch(()=>{throw Error('V44_R4_PICKUP_WITHDRAWAL_CODE_NOT_VISIBLE_RECONCILE');});
 const code=await codeEl.getAttribute('data-withdrawal-code',{timeout:2000});
 const qr=card.locator('img.k-withdrawal-qr');
 await qr.waitFor({state:'visible',timeout:10000}).catch(()=>{throw Error('V44_R4_PICKUP_WITHDRAWAL_QR_NOT_VISIBLE_RECONCILE');});
 return {response,code};
}
async function issue({env,db,browser,row,checkpoint,runtime}){
 let stage='MARKED_BUYER';
 try{
 check(!!env.G6_V44_R4_FRESH_CHECKPOINT&&fixtureAllowed(env,checkpoint)&&checkpoint.order_id===env.G6_CANONICAL_ORDER_ID,'OTP_FIXTURE_GUARD');
 const buyers=(await db.query(
  "SELECT u.id,u.email,u.phone,u.role::text AS role FROM orders o JOIN users u ON u.id=o.user_id JOIN e2e_test_accounts e ON e.user_id=u.id "+
  "WHERE o.id=$1 AND o.reference=$4 AND o.simulation_scope='G6-BUYER' AND o.payment_status='paid' "+
  "AND o.status='available' AND o.relais_id=$2 AND u.id=$3 AND u.role='client'",
  [checkpoint.order_id,row.relais_id,row.user_id,checkpoint.order_reference])).rows;
 const buyer=buyers[0];
 check(buyers.length===1&&/^\+269\d{7}$/.test(buyer.phone||'')&&await verifyMarkedG6Buyer(db,buyer,env),'MARKED_BUYER_REQUIRED');
 const recovery=recoveryAllowed(env,checkpoint);
 const live=executor=>liveSessions(executor,buyer.id,row.relais_id);
 const previous=await live(db);
 check(recovery?recoverableSession(previous):previous.length===0,'EXISTING_SESSION_RECONCILE');
 const oldId=recovery?previous[0].id:null;
 const guard=async executor=>{
  const current=await live(executor);
  return recovery?recoverableSession(current)&&current[0].id===oldId:current.length===0;
 };
 await runtime();
 const otp=String(randomInt(100000,1000000));
 // The only SQL write exception is the already-established, guarded OTP test fixture.
 // It is local to this one transaction; the connection defaults remain read only.
 stage='OTP_FIXTURE_TRANSACTION';
 const connection=await db.getClient();
 try{
  const defaults=await connection.query('SHOW default_transaction_read_only');
  check(defaults.rows[0]?.default_transaction_read_only==='on','OTP_DEFAULT_READ_ONLY_REQUIRED');
  await connection.query('BEGIN READ WRITE');
  try{
   check(await guard(connection),'EXISTING_SESSION_RECONCILE');
   await preseedG6BuyerOtp(connection,{buyer,phone:buyer.phone,code:otp,env});
   await connection.query('COMMIT');
  }catch(error){await connection.query('ROLLBACK').catch(()=>{});throw error}
  const after=await connection.query('SHOW transaction_read_only');
  check(after.rows[0]?.transaction_read_only==='on','OTP_READ_ONLY_RESTORE_FAILED');
 }finally{connection.release()}
 stage='BUYER_BROWSER';
 const ctx=await browser.newContext({baseURL:BASE,viewport:{width:1440,height:900},locale:'fr-FR'});
 const page=await ctx.newPage(),blocked=[],sent=new Set();
 const payloads=new Map([
  ['/api/auth/otp/request',{phone:buyer.phone}],
  ['/api/auth/otp/verify',{phone:buyer.phone,code:otp,name:'G6 E2E'}],
  ['/api/pickup/client-session/credential',{relais_id:row.relais_id}],
 ]);
 // No trace, video, screenshot or external request in this browser context.
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===BASE&&['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
  let body;try{body=req.postDataJSON()}catch(_){}
  if(url.origin===BASE&&req.method()==='POST'&&payloads.has(url.pathname)&&
     !sent.has(url.pathname)&&isDeepStrictEqual(body,payloads.get(url.pathname))){
   sent.add(url.pathname);return route.continue();
  }
  if(!['GET','HEAD','OPTIONS'].includes(req.method()))blocked.push({method:req.method(),path:url.pathname});
  return route.abort('blockedbyclient');
 });
 try{
  stage='BUYER_IDENTITY_SCREEN';
  await humanGoto(page,'/boutique/?market=KM',{waitUntil:'domcontentloaded'});
  await humanClick(null,page.locator('.k-header-nav-btn[data-tab="komerce"]').first());
  await humanClick(null,page.locator('#k-kmc-identify'));
  await page.locator('#k-id-step-phone').waitFor({state:'visible',timeout:20000});
  await humanFill(null,page.locator('#k-id-name'),'G6');
  await humanFill(null,page.locator('#k-id-lastname'),'E2E');
  await humanSelect(null,page.locator('#k-id-phone-country'),'+269');
  await humanFill(null,page.locator('#k-id-phone'),buyer.phone.slice(4));
  stage='OTP_REQUEST';
  const pendingRequest=page.waitForResponse(r=>r.url()===BASE+'/api/auth/otp/request'&&r.request().method()==='POST',{timeout:20000});
  await humanClick(null,page.locator('#k-id-phone-cta'));
  const request=await pendingRequest,requestBody=await request.json();
  check(request.status()===200&&requestBody.success===true&&requestBody.message==='Code de recette préparé (aucun envoi externe)','OTP_REQUEST_NOT_FIXTURE');
  await page.locator('#k-id-step-otp').waitFor({state:'visible',timeout:15000});
  stage='OTP_VERIFY';
  const verifying=page.waitForResponse(r=>r.url()===BASE+'/api/auth/otp/verify'&&r.request().method()==='POST',{timeout:20000});
  for(let i=0;i<6;i++)await humanFill(null,page.locator('.k-id-otp-box').nth(i),otp[i]);
  const verified=await verifying,session=await verified.json();
  check(verified.status()===200&&session?.user?.id===buyer.id&&(await ctx.cookies()).some(x=>x.name.endsWith('kmrc_jwt')&&x.httpOnly),'OTP_SESSION_SCOPE');
  await runtime();
  stage='WITHDRAWAL_SCOPE';
  const relays=await page.request.get('/api/pickup/client-session/relays'),data=await relays.json();
  const scope=data.relays?.filter(r=>r.relais_id===row.relais_id)||[];
  check(relays.ok()&&scope.length===1&&scope[0].available===goldenQuantity(checkpoint)&&scope[0].orders===1&&await guard(db),'CLIENT_WITHDRAWAL_SCOPE');
  stage='WITHDRAWAL_NAVIGATION';
  await openWithdrawalScreen(page,row.relais_id);
  stage='WITHDRAWAL_SCREEN';
  await runtime();
  check(await guard(db),'EXISTING_SESSION_RECONCILE');
  if(recovery){const state=await require('./v44-r4-m01-checkpoint').reconcilePickup(db,checkpoint);check(recoverablePhysical(state.physical),'RECOVERY_PHYSICAL_DRIFT');}
  const {response,code}=await firstWithdrawalCredential(page,row.relais_id);
  const issued=await response.json();
  check(response.status()===201&&issued.code===code&&/^[A-HJ-NP-Z2-9]{8}$/.test(code)&&sent.size===3&&blocked.length===0,'CREDENTIAL_ISSUE_DRIFT');
  stage='CREDENTIAL_READBACK';
  const rows=(await db.query("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",
   [buyer.id,row.relais_id,createHash('sha256').update(code).digest('hex')])).rows;
  const current=await live(db);
  check(rows.length===1&&current.length===1&&current[0].id===rows[0].id&&current[0].status==='ISSUED','CREDENTIAL_PG_SCOPE');
  if(recovery){
   const old=(await db.query("SELECT status,opened_at IS NULL AND opened_by IS NULL AS never_opened,closed_at IS NOT NULL AS closed,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id) AS items FROM pickup_client_sessions s WHERE id=$1 AND user_id=$2 AND relais_id=$3",[oldId,buyer.id,row.relais_id])).rows;
   check(rows[0].id!==oldId&&old.length===1&&old[0].status==='REVOKED'&&old[0].never_opened===true&&old[0].closed===true&&old[0].items===0,'RECOVERY_REVOCATION_NOT_PROVEN');
  }
  await runtime();
  return code;
 }finally{await ctx.close()}
 }catch(error){
  const message=String(error?.message||'');
  // Never emit raw browser/SQL errors or any credential.
  if(/^V44_R4_PICKUP_[A-Z_]+$/.test(message))throw Error(message);
  throw Error('V44_R4_PICKUP_CREDENTIAL_STAGE_'+stage);
 }
}
module.exports={issue,fixtureAllowed,openWithdrawalScreen,firstWithdrawalCredential,recoveryAllowed,recoverablePhysical,recoverableSession};
