/** @komerce-arch-lite
 * @role g6-negative-n23-n24-chromium
 * @domain orders
 * @layer script
 * @owner backend-core
 * @purpose N23 (retrait sans code, 4 chiffres, codes erronés, force brute) et N24 (deux remises simultanées) au comptoir Remises du relais ; staging only, aucune écriture SQL.
 * @db-read orders, users, scans, parcels, parcel_items, pickup_collect_failures
 * @db-write none
 * @impact-areas staging-only, pickup
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {verifyMarkedG6Buyer}=require('../../services/g6-staging-buyer-identity-guard');
const {runtime}=require('./g6-hub-shipment-chromium');
const {login}=require('./g6-canonical-forwarder-chromium');
const {customer}=require('./g6-canonical-client-pickup-chromium');
const {attachDedicatedRelayByUI}=require('./g6-canonical-relay-receipt-chromium');
const {openRelayLive}=require('./canonical/relay-live-navigation');
const {observe,fullError}=require('./canonical/observability');
const {humanGoto,humanClick,humanFill}=require('./canonical/actors/human-gestures');
const V35=require('./canonical/v35-pickup-session');
const env=process.env,BASE='https://komerce-backend-production.up.railway.app';
const ID=env.G6_CANONICAL_ORDER_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE,SCEN=env.G6_CANONICAL_SCENARIO;
const PHASE={N23:'N23_WITHDRAWAL_ATTEMPTS',N24:'N24_PARALLEL_HANDOFF'}[SCEN];
const OUT=path.resolve('test-results/g6-negative-n23-n24');
const URL_COLLECT=BASE+'/api/scans/collect';
const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Seuil du verrouillage agent (services/pickup-agent-lockout.js) : 5 échecs en 15 min ; on tente au-delà.
const WRONG_BEFORE_LOCK=5,BEYOND_LOCK=2;
let OBS=null;
const report={schema:'komerce-g6-negative-n23-n24/1',scenario_id:SCEN,market:MK.code,reference:REF,order_id:ID,
 provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',steps_reached:[],attempts:[],events:[],page_events:[],
 external_supplier_calls:0,external_payment_executed:false,plaintext_pickup_code_logged:false,production_permitted:false};
const norm=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const check=(v,e)=>{if(!v)throw Error(e)};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n')};
const reach=k=>{report.steps_reached.push(k);save()};
function wrongCode(real){
 for(;;){let c='';for(let i=0;i<8;i++)c+=ALPHABET[crypto.randomInt(ALPHABET.length)];if(c!==real)return c}
}
// Garde de route : le corps normalisé doit être exactement {pickup_code:<saisi>} et n'est émis qu'une fois par attente.
function guardCollect(page,wait,blocked){
 return page.route(URL_COLLECT,route=>{
  const req=route.request();let body;try{body=req.postDataJSON()}catch(_){}
  if(req.method()==='POST'&&wait.expect&&!wait.used&&Object.keys(body||{}).length===1&&norm(body.pickup_code)===wait.expect){
   wait.used=true;return route.continue();
  }
  blocked.push({method:req.method(),path:'/api/scans/collect'});return route.abort('blockedbyclient');
 });
}
function pageEvents(page,tag){
 page.on('pageerror',e=>report.page_events.push({tag,kind:'pageerror',msg:String(e.message).slice(0,160)}));
 page.on('close',()=>report.page_events.push({tag,kind:'close'}));
}
// Comptoir réellement visible : le comptoir Remises est reconstruit après chaque réponse (cycle de rendu).
const counter=page=>page.locator('[data-manual-pickup-code]').first();
async function openCounter(page){
 return openRelayLive(page,{selector:'[data-manual-pickup-code]',timeout:30000,entry:'remises'});
}
async function bindAgent(browser,relaisId){
 const actor=await login(browser,'E2E_AGENT_RELAIS_','agent_relais');
 const me=await (await actor.page.request.get('/api/auth/me')).json();
 let {rows:[staff]}=await db.query('SELECT role::text AS role,relais_id FROM users WHERE id=$1',[me.id]);
 check(staff?.role==='agent_relais','G6_'+SCEN+'_RELAY_ACTOR_ROLE_INVALID');
 if(staff.relais_id!==relaisId){
  await attachDedicatedRelayByUI(browser,me.id,relaisId);
  ({rows:[staff]}=await db.query('SELECT role::text AS role,relais_id FROM users WHERE id=$1',[me.id]));
 }
 check(staff.relais_id===relaisId,'G6_'+SCEN+'_RELAY_ACTOR_MISMATCH');
 actor.page.on('dialog',d=>d.type()==='confirm'?d.accept():d.dismiss());
 pageEvents(actor.page,'agent');
 return {actor,agentId:me.id};
}
// Une tentative à l'écran : saisie réelle puis clic sur « Vérifier et remettre ». wait.expect = code attendu à l'émission (null = aucune requête permise).
async function attempt(page,wait,kind,typed,{expectRequest}){
 wait.expect=expectRequest?norm(typed):null;wait.used=false;
 const row={kind,request_expected:expectRequest,http:null,request_sent:false,message:null,message_visible:false,ui_blocked:false};
 const box=counter(page);
 if(!(await box.count())){row.ui_blocked=true;row.counter_absent=true;report.attempts.push(row);save();return row}
 const before=await page.locator('body').innerText().catch(()=>'');
 await humanFill(null,box.locator('[data-pickup-code-input]'),typed);
 const button=box.locator('[data-pickup-code-confirm]');
 // Bouton masqué ou remplacé : on n'agit que sur l'élément réellement visible et actif.
 if(!(await button.isVisible().catch(()=>false))||!(await button.isEnabled().catch(()=>false))){
  row.ui_blocked=true;report.attempts.push(row);save();return row;
 }
 const pending=expectRequest?page.waitForResponse(r=>r.url()===URL_COLLECT&&r.request().method()==='POST',{timeout:25000}).catch(()=>null):null;
 await humanClick(null,button);
 if(pending){
  const res=await pending;
  if(res){
   row.request_sent=true;row.http=res.status();
   const body=await res.json().catch(()=>null);
   row.message=String(body?.error||body?.message||'').slice(0,160)||null;
   // Message visible : à l'écran, hors saisie ; un refus muet reste un PASS (signal d'ergonomie).
   await page.waitForTimeout(600);
   row.message_visible=!!row.message&&(await page.locator('body').innerText().catch(()=>'')).includes(row.message);
  }
 }else{
  await page.waitForTimeout(800);
  const after=await page.locator('body').innerText().catch(()=>'');
  row.screen_message=/Code complet de 8 caract/.test(after);row.message_visible=row.screen_message;row.screen_changed=after!==before;
 }
 report.attempts.push(row);save();return row;
}
// Le message d'erreur ne doit être construit que si une tentative a été acceptée (sinon TypeError sur find() undefined).
function assertNoneAccepted(sent){
 const accepted=sent.find(a=>a.http===200);
 if(accepted)throw Error('G6_N23_PRODUCT_GAP_ACCEPTED_'+accepted.kind);
}
// V35 : N23 et N24 se jouent sur la SESSION de retrait (QR/code client x relais), pas sur le comptoir de code unique.
const refusedOpen=r=>!r.opened;
async function runN23(browser,c,relaisId){
 const {actor,agentId}=await bindAgent(browser,relaisId);
 report.agent_id=agentId;
 try{
  await V35.allowSessionWrites(actor.page);
  // 1. Justificatif valide : session ouverte ; un article inconnu est refusé EN ROUGE sans annuler la session ; puis annulation explicite.
  const token1=await V35.credentialFor(c.page,relaisId,report,MK.code);
  const open1=await V35.openSessionScreen(actor.page,token1,MK.code);
  check(open1.opened,'G6_N23_SCREEN_MISSING_SESSION_OPEN_'+open1.text);reach('SESSION_OPEN');
  const wrongArticle=await V35.scanScreen(actor.page,wrongCode(token1));
  report.attempts.push({kind:'WRONG_ARTICLE_SCAN',tone:wrongArticle.tone,message:wrongArticle.text});
  check(wrongArticle.tone==='critical','G6_N23_PRODUCT_GAP_WRONG_ARTICLE_ACCEPTED');
  check(await actor.page.locator('[data-pickup-active-zone]').isVisible(),'G6_N23_PRODUCT_GAP_WRONG_ARTICLE_CANCELLED_SESSION');
  reach('WRONG_ARTICLE_RED_SESSION_KEPT');
  await V35.cancelScreen(actor.page);reach('SESSION_CANCELLED');
  // 2. Ancien justificatif (annulé) : refusé.
  const old=await V35.openOnCurrentScreen(actor.page,token1);
  report.attempts.push({kind:'OLD_CREDENTIAL',tone:old.tone,message:old.text});
  check(refusedOpen(old),'G6_N23_PRODUCT_GAP_OLD_CREDENTIAL_REUSED');reach('OLD_CREDENTIAL_REFUSED');
  // 3. Nouveau justificatif conservé pour la tentative sous verrou ; format refusé (aucun code, 4 derniers caractères).
  const token2=await V35.credentialFor(c.page,relaisId,report,MK.code);
  const none=await V35.openOnCurrentScreen(actor.page,'');
  report.attempts.push({kind:'NO_CREDENTIAL',tone:none.tone,message:none.text});check(refusedOpen(none),'G6_N23_PRODUCT_GAP_EMPTY_CREDENTIAL_OPENED');
  const last4=await V35.openOnCurrentScreen(actor.page,token2.slice(-4));
  report.attempts.push({kind:'LAST4_ONLY',tone:last4.tone,message:last4.text});check(refusedOpen(last4),'G6_N23_PRODUCT_GAP_LAST4_OPENED');
  reach('FORMAT_REFUSALS');
  // 4. Force brute : codes erronés répétés jusqu'au verrou agent, puis le BON justificatif est refusé sous verrou.
  for(let i=0;i<WRONG_BEFORE_LOCK+BEYOND_LOCK;i++){
   const r=await V35.openOnCurrentScreen(actor.page,wrongCode(token2));
   report.attempts.push({kind:(i<WRONG_BEFORE_LOCK?'WRONG_':'BRUTE_FORCE_')+(i+1),tone:r.tone,message:r.text});
   check(refusedOpen(r),'G6_N23_PRODUCT_GAP_WRONG_CREDENTIAL_OPENED');
  }
  reach('BRUTE_FORCE_TRIED');
  const right=await V35.openOnCurrentScreen(actor.page,token2);
  report.attempts.push({kind:'RIGHT_CREDENTIAL_WHILE_LOCKED',tone:right.tone,message:right.text});
  if(right.opened){await V35.cancelScreen(actor.page).catch(()=>{});throw Error('G6_N23_PRODUCT_GAP_RIGHT_CREDENTIAL_NOT_LOCKED')}
  reach('RIGHT_CREDENTIAL_REFUSED_WHILE_LOCKED');
  report.silent_refusals=report.attempts.filter(a=>!a.message).map(a=>a.kind);
  report.ux_signal=report.silent_refusals.length?'REFUS_SANS_MESSAGE_VISIBLE':null;
  report.legit_handoff_after_lock='NOT_PLAYED_RULE_LOCKS_AGENT_15_MIN_ORDER_LEFT_AVAILABLE_FOR_CLEANUP';
  check(actor.blocked.length===0,'G6_N23_UNEXPECTED_RELAY_WRITE_'+JSON.stringify(actor.blocked));
 }finally{await actor.ctx.close()}
}
// N24 : deux onglets du même agent ouvrent le MÊME justificatif au même instant : une seule session s'ouvre (consommation atomique),
// l'autre est refusée ; la remise est ensuite confirmée une seule fois. Limite : l'écran empêche deux confirmations simultanées d'une même session
// (une session n'est ouverte que dans un onglet) ; l'atomicité de la confirmation est portée par le test PG de la session.
async function runN24(browser,c,relaisId){
 const {actor,agentId}=await bindAgent(browser,relaisId);
 report.agent_id=agentId;
 try{
  const second=await actor.ctx.newPage();pageEvents(second,'tab2');
  second.on('dialog',d=>d.accept());
  await V35.allowSessionWrites(actor.page);await V35.allowSessionWrites(second);
  const token=await V35.credentialFor(c.page,relaisId,report,MK.code);
  for(const page of [actor.page,second]){
   await humanGoto(page,'/admin/relais-live?view=execute&market='+MK.code,{waitUntil:'domcontentloaded'});
   await page.locator('[data-relay-execution-jump="collect"]').waitFor({state:'visible',timeout:25000});
   await humanClick(null,page.locator('[data-relay-execution-jump="collect"]'));
   await humanFill(null,page.getByLabel('QR ou code de retrait du client'),token);
  }
  reach('TWO_TABS_CREDENTIAL_TYPED');
  const openOf=page=>page.waitForResponse(r=>/\/api\/pickup\/client-session\/open$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST',{timeout:40000}).catch(()=>null);
  const r1=openOf(actor.page),r2=openOf(second);
  await Promise.all([humanClick(null,actor.page.getByRole('button',{name:'Ouvrir la session'})),humanClick(null,second.getByRole('button',{name:'Ouvrir la session'}))]);
  reach('BOTH_OPENED_CLICKED');
  const [a,b]=await Promise.all([r1,r2]);
  report.tabs=[{http:a?a.status():null},{http:b?b.status():null}];
  check(report.tabs.every(t=>t.http!==null),'G6_N24_SCREEN_MISSING_NO_RESPONSE');
  check(report.tabs.filter(t=>t.http===200).length===1&&report.tabs.every(t=>t.http===200||t.http>=400),'G6_N24_PRODUCT_GAP_HTTP_'+report.tabs.map(t=>t.http).join('_'));
  const winner=report.tabs[0].http===200?actor.page:second;
  check(await winner.locator('[data-pickup-active-zone]').isVisible(),'G6_N24_SCREEN_MISSING_ACTIVE_SESSION');
  const codes=await V35.scanCodesForOrder(db,ID);check(codes.length>0,'G6_N24_PREREQ_MISSING_ATTESTED_UNITS');
  for(const code of codes){const r=await V35.scanScreen(winner,code);check(r.tone==='success','G6_N24_PRODUCT_GAP_SCAN_REFUSED_'+r.text)}
  await V35.confirmScreen(winner);reach('SINGLE_CONFIRMED');
  check(actor.blocked.length===0,'G6_N24_UNEXPECTED_RELAY_WRITE');
 }finally{await actor.ctx.close()}
}
async function main(){
 let browser,clientContext;
 try{
  save();
  check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
   env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&
   env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&
   !!PHASE&&env.G6_CANONICAL_PHASE===PHASE&&env.G6_DYNAMIC_FRESH_ORDER==='1'&&env.G6_TARGET_MARKET===MK.code&&
   /^[a-f0-9-]{36}$/i.test(ID||''),'G6_'+SCEN+'_OWNER_STAGING_GUARD');
  const guard=await confirmTarget({db,env});
  check(guard.confirmed&&guard.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_'+SCEN+'_DB_FINGERPRINT_DRIFT');
  report.db_fingerprint=guard.fingerprint;report.sha=await runtime();
  const {rows:[o]}=await db.query(`SELECT o.reference,o.status::text AS status,o.payment_status::text AS payment_status,o.relais_id,o.user_id,
    (o.pickup_secret_hash IS NOT NULL) AS has_secret,u.phone,u.email,u.role::text AS role FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1`,[ID]);
  check(o&&o.reference===REF&&o.status==='available'&&o.payment_status==='paid'&&o.has_secret,'G6_'+SCEN+'_PRECONDITION_NOT_PAID_AVAILABLE');
  const buyer={id:o.user_id,email:o.email,phone:o.phone,role:o.role};
  check(await verifyMarkedG6Buyer(db,buyer,env),'G6_'+SCEN+'_EXISTING_MARKED_BUYER_REQUIRED');
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  // Justificatif de retrait : émis pour le compte du client connecté (jamais lu en base, jamais journalisé).
  const c=await customer(browser,buyer,{sessionOnly:true});clientContext=c.ctx;reach('CLIENT_SESSION_LOGGED_IN');
  if(SCEN==='N23')await runN23(browser,c,o.relais_id);else await runN24(browser,c,o.relais_id);
  await runtime();
  report.verdict='G6_'+SCEN+'_'+(SCEN==='N23'?'WITHDRAWAL_ATTEMPTS_REFUSED':'PARALLEL_HANDOFF_SINGLE')+'_CHROMIUM_PASS';save();
 }catch(e){report.error=fullError(e);save();process.exitCode=2}
 finally{if(clientContext)await clientContext.close().catch(()=>{});if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end();console.log(JSON.stringify(report))}
}
if(require.main===module)main();
module.exports={main,assertNoneAccepted,guardCollect,counter,openCounter,pageEvents,norm,check,URL_COLLECT,bindAgent};
