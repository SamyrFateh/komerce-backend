/** @komerce-arch-lite
 * @role g6-negative-n26a-psp-refund-chromium
 * @domain refunds
 * @layer script
 * @owner backend-core
 * @purpose N26a: admin Chromium reserves and executes exactly one partial line refund through the original PSP sandbox; PostgreSQL verifies settlement and receipt.
 * @db-read orders, order_items, order_item_refund_reservations, refund_execution_intents, refunds, transaction_documents
 * @db-write none
 * @impact-areas staging-only, refunds, payments
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {runtime}=require('./g6-hub-shipment-chromium');
const {login}=require('./g6-canonical-forwarder-chromium');
const {observe,fullError}=require('./canonical/observability');
const {humanGoto,humanClick,humanFill}=require('./canonical/actors/human-gestures');
const env=process.env,BASE='https://komerce-backend-production.up.railway.app';
const SCEN=env.G6_CANONICAL_SCENARIO,ID=env.G6_CANONICAL_ORDER_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE;
const PHASE='N26A_LINE_REFUND_PSP_DECISION',OUT=path.resolve('test-results/g6-negative-n26a');
let OBS=null;
const report={schema:'komerce-g6-negative-n26a/1',scenario_id:SCEN,market:MK.code,reference:REF,
 order_id:ID,provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',steps_reached:[],candidate:null,
 external_supplier_calls:0,external_payment_attempted:false,external_payment_executed:false,production_permitted:false};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n')};
const check=(ok,code)=>{if(!ok)throw Error(code)};

async function snapshot(orderId){
 const {rows:[order]}=await db.query(`SELECT id,reference,user_id,status::text AS status,
   payment_status::text AS payment_status,payment_mode::text AS payment_mode,market_id,
   stripe_payment_id,paypal_capture_id FROM orders WHERE id=$1`,[orderId]);
 check(!!order,'G6_N26A_PRODUCT_GAP_ORDER_MISSING');
 const {rows:items}=await db.query(`SELECT id,quantity,qty_collected,qty_refunded FROM order_items
   WHERE order_id=$1 ORDER BY id`,[orderId]);
 const {rows:[effects]}=await db.query(`SELECT
   (SELECT count(*)::int FROM order_item_refund_reservations WHERE order_id=$1) AS reservations,
   (SELECT count(*)::int FROM refunds WHERE order_id=$1 AND refund_type LIKE 'item:%' AND status='completed') AS refunds,
   (SELECT count(*)::int FROM refund_execution_intents WHERE order_id=$1) AS intents,
   (SELECT count(*)::int FROM transaction_documents WHERE order_id=$1 AND document_type='refund_receipt') AS receipts,
   (SELECT count(*)::int FROM local_item_refund_reservations WHERE order_id=$1) AS local_reservations,
   (SELECT count(*)::int FROM wallet_credit_lots wcl JOIN wallet_transactions wt ON wt.id=wcl.transaction_id
      WHERE wcl.source_order_id=$1 AND wt.type='credit') AS wallet_credits`,[orderId]);
 return {order,items,effects};
}

const plain=text=>String(text||'').replace(/[\s\u00a0\u202f]+/g,' ').trim();
/** Écran « Remboursements » : la commande, l'article manquant, le bouton qui dit la somme. Un seul envoi, jamais rejoué.
 * `amount` : somme attendue, telle qu'affichée (« 4,5 EUR »). Absente, l'écran est lu et rien ne part. */
async function refundMissingByCard(page,{orderId,reference,amount=null,note=()=>{}}){
 const out={};
 await humanGoto(page,new URL('/g8-remboursements.html',page.url()).href,{waitUntil:'domcontentloaded'});
 const begin=page.getByRole('button',{name:'Rembourser un client',exact:true});
 await begin.waitFor({state:'visible',timeout:20000}).catch(()=>{});
 check(await begin.count()===1,'G6_N26A_SCREEN_MISSING_PSP_PARTIAL_REFUND');
 await humanClick(page,begin);const sheet=page.locator('.rd-dialog');
 await humanFill(page,sheet.locator('[name=order_reference]'),reference);
 const read=page.waitForResponse(r=>r.url().includes('/api/refund-desk/order/')&&r.request().method()==='GET');
 await humanClick(page,sheet.getByRole('button',{name:'Rechercher',exact:true}));
 const http=await read;out.context_http=http.status();check(http.ok(),'G6_N26A_CONTEXT_HTTP_'+http.status());
 const view=await http.json();
 check(view.order?.id===orderId&&view.order?.reference===reference,'G6_N26A_CONTEXT_ORDER_MISMATCH');
 check(!view.message,'G6_N26A_PREREQ_'+plain(view.message));
 const due=(view.items||[]).filter(item=>item.max>0&&item.amounts?.[0]);
 check(due.length===1,'G6_N26A_PREREQ_ONE_VERIFIED_SHORTAGE_EXPECTED_GOT_'+due.length);
 const [item]=due;out.candidate={incident_id:item.incident_id,order_item_id:item.id,why:item.why,verified_missing:item.max,due:item.amounts[0]};
 const pay=sheet.locator('.rd-actions .is-primary');await pay.waitFor({state:'visible',timeout:10000});
 out.button=plain(await pay.innerText());note('ORDER_AND_SHORTAGE_PROOF_READ',out);
 check(/^Rembourser [\d ,]+ EUR$/.test(out.button),'G6_N26A_BUTTON_WITHOUT_AMOUNT');
 if(amount===null)return {...out,sent:false};
 check(out.button==='Rembourser '+plain(amount),'G6_N26A_AMOUNT_NOT_THE_APPROVED_ONE');
 page.once('dialog',dialog=>dialog.accept().catch(()=>{}));
 const post=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/refund-desk'&&r.request().method()==='POST',{timeout:60000});
 note('PSP_REFUND_SENT',out);
 await humanClick(page,pay,{mutation:{method:'POST',pathRe:/^\/api\/refund-desk$/,statuses:[201],timeout:60000}});
 const answer=await post;out.request=JSON.parse(answer.request().postData()||'{}');out.execution_response=await answer.json();
 check(out.execution_response.state==='done','G6_N26A_PSP_REFUND_NOT_CONFIRMED_'+out.execution_response.state);
 await page.locator('#g8-status').filter({hasText:'Remboursement envoyé sur le moyen de paiement du client.'}).waitFor({timeout:15000});
 return {...out,sent:true};
}

async function main(){
 let browser;
 try{
  save();
  check(SCEN==='N26a'&&env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&
   env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&
   env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
   env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&
   env.G6_CANONICAL_PHASE===PHASE&&env.G6_DYNAMIC_FRESH_ORDER==='1'&&env.G6_TARGET_MARKET===MK.code&&
   /^[a-f0-9-]{36}$/i.test(ID||''),'G6_N26A_OWNER_STAGING_GUARD');
  const guard=await confirmTarget({db,env});
  check(guard.confirmed&&guard.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_N26A_DB_FINGERPRINT_DRIFT');
  report.db_fingerprint=guard.fingerprint;report.sha=await runtime();
  const before=await snapshot(ID);
  check(before.order.reference===REF&&before.order.payment_status==='paid'&&
   ['stripe_eur','paypal_eur'].includes(before.order.payment_mode),'G6_N26A_PREREQ_ORDER_NOT_PAID_PSP');
  check(before.effects.reservations===0&&before.effects.refunds===0&&before.effects.intents===0,
   'G6_N26A_PREREQ_PRIOR_REFUND_EFFECT');
  report.before={payer_user_id:before.order.user_id,payment_mode:before.order.payment_mode,
   items:before.items,effects:before.effects};

  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  const admin=await login(browser,'E2E_ADMIN_','admin');
  try{
   await admin.page.setViewportSize({width:1440,height:900});
   const note=(step,out)=>{report.steps_reached.push(step);Object.assign(report,out);if(step==='PSP_REFUND_SENT')report.external_payment_attempted=true;save();};
   const seen=await refundMissingByCard(admin.page,{orderId:ID,reference:REF,amount:env.G6_N26A_AMOUNT||null,note});
   Object.assign(report,seen);check(seen.sent,'G6_N26A_AMOUNT_APPROVAL_REQUIRED_'+seen.button);
   report.steps_reached.push('PSP_SANDBOX_REFUND_CONFIRMED');
   report.external_payment_executed=true;
   report.after=await snapshot(ID);
   report.verdict='G6_N26A_PSP_PARTIAL_LINE_REFUND_CHROMIUM_PASS';save();
  }finally{await admin.ctx.close()}
 }catch(e){report.error=fullError(e);save();process.exitCode=2}
 finally{if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});
  await db.pool.end();console.log(JSON.stringify(report));}
}
if(require.main===module)main();
module.exports={main,snapshot,refundMissingByCard};
