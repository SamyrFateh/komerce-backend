#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role g6-canonical-vendor-simulation-chromium
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Continue exact M01/KM PO with simulated vendor send + simulated vendor confirmation by human UI clicks, never external transport.
 * @impact-areas purchasing, hub, staging-only
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {login,openPo}=require('./g6-hub-commitment-chromium');
const {loadIndicativeBudget}=require('./canonical/g6-manual-hub-staging-budget');
const env=process.env;
const OUT=path.resolve('test-results/g6-hub-vendor-simulation');
const {observe,fullError}=require("./canonical/observability");let OBS=null;
const {humanClick,humanFill,humanSelect,humanCheck,humanPress}=require('./canonical/actors/human-gestures');
const V44=env.G6_V44_M01_NATIVE==='1';
const REF=env.G6_CANONICAL_ORDER_REFERENCE||'';
const RESUME_SENT=Boolean(env.G6_V44_RESUME_SENT_RUN);
const RESUME_CONFIRMED=Boolean(env.G6_V44_RESUME_CONFIRMED_RUN);
let simulationPoId=null; // référence simulée propre au PO (#4609), lue aussi après le bloc navigateur

const PO=env.G6_CANONICAL_PO_ID||'';
const ORDER=env.G6_CANONICAL_ORDER_ID||'';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SHA=/^[a-f0-9]{40}$/i;
const report={schema:'komerce-g6-vendor-simulation/1',scenario_id:'M01',market:MK.code,
 reference:REF,po_id:PO,order_id:ORDER,verdict:'BLOCKED',
 supplier_send_certified:false,supplier_confirmation_certified:false,physical_receipt_certified:false,
 external_supplier_calls:0,external_payment_executed:false,provenance:'SIMULATED / STAGING ONLY'};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');};
function check(ok,code){if(!ok)throw Error(code);}
// Match the canonical workflow preflight: the deployed business runtime may
// retain the earlier SHA when ONLY this test-only Chromium script has changed.
// Exact source identity, ancestry (workflow preflight) and same-SHA before/after
// remain mandatory; no runtime/business code difference is tolerated.
async function checkedRuntimeSha(initial=null){
 const url=String(env.STAGING_BASE_URL||'').replace(/[/]$/,'')+'/health/version';
 check(url.startsWith('https://'),'G6_SIM_STAGING_ORIGIN_REQUIRED');
 const r=await fetch(url);
 check(r.status===200,'G6_SIM_HEALTH_HTTP_'+r.status);
 const v=await r.json();
 const actual=String(v.commit||'');
 check(SHA.test(actual),'G6_SIM_HEALTH_SHA_INVALID');
 const expected=env.E2E_EXPECTED_DEPLOY_SHA;
 if(actual!==expected){
  const preflight=JSON.parse(fs.readFileSync(path.resolve('test-results/staging-chromium/deployment-preflight.json'),'utf8'));
  check(preflight.status==='DEPLOY_RUNTIME_EQUIVALENT'&&
    preflight.expected_sha===expected&&preflight.observed_sha===actual&&
    Array.isArray(preflight.tooling_diff)&&preflight.tooling_diff.length===1&&
    preflight.tooling_diff[0]==='scripts/recette/g6-hub-vendor-simulation-chromium.js',
    'G6_SIM_UNVERIFIED_RUNTIME_SHA_DIFFERENCE');
 }
 if(initial)check(actual===initial,'G6_SIM_SHA_DEPLOY_DRIFT');
 return actual;
}

async function state(){
 const {rows}=await db.query(`
   SELECT po.id AS po_id,po.status::text AS po_status,po.sent_at,po.sent_channel,
          po.sent_by,po.sent_note,po.supplier_order_id,po.trigger_mode,
          o.id AS order_id,o.reference,o.simulation_scope,o.payment_status::text AS payment_status,
          pl.id AS line_id,pl.quantity,pl.confirmed_quantity,pl.confirmed_unit_price,pl.confirmed_currency,pl.supplier_unit_price,pl.supplier_currency,
          (SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type='purchase_commitment') AS commitments,
          (SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type='supplier_payment') AS payment_authorizations,
          (SELECT count(*)::int FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id AND e.purchase_line_id=pl.id) AS manual_executions,
          (SELECT max(e.seller_label) FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id AND e.purchase_line_id=pl.id) AS seller_label,
          (SELECT max(e.proof_ref) FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id AND e.purchase_line_id=pl.id) AS proof_ref,
          (SELECT count(*)::int FROM purchase_lines x WHERE x.purchase_order_id=po.id AND x.cancelled_at IS NULL AND x.id<>pl.id) AS foreign_lines
     FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL
     JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id
    WHERE po.id=$1 AND o.id=$2 AND o.reference=$3
    ORDER BY pl.id`,[PO,ORDER,REF]);
 check(rows.length===1,'G6_SIM_NOT_EXACTLY_ONE_LINE_PO');
 return rows[0];
}
function verifyBase(s){
 check(s.po_id===PO&&s.order_id===ORDER&&s.reference===REF&&s.simulation_scope==='G6-BUYER'&&
   s.payment_status==='paid'&&s.trigger_mode!=='auto'&&Number(s.commitments)===1&&
   Number(s.payment_authorizations)===0,'G6_SIM_ORDER_PO_COMMITMENT_DRIFT');
}
// Prefer pointer clicks. If the repeatedly repainted cockpit never gives
// Playwright a stable pointer target, use the actual keyboard action on the
// SAME visible/enabled button (not a request or a DOM .click() shortcut).
// Missing or disabled controls remain BLOCKED, never bypassed.
async function openByChromiumGesture(page, action, kind) {
 const btn=page.locator('[data-hlc-action="'+action+'"]');
 const form=page.locator('form[data-hlc-form="'+kind+'"]');
 await btn.waitFor({state:'visible',timeout:18000});
 check(await btn.isEnabled(),'G6_SIM_'+action+'_ACTION_DISABLED');
 let gesture='pointer';
 try { await humanClick(null,btn,{timeout:7000}); }
 catch (err) {
  if (err&&err.verdict==='BLOCKED')throw err;
  if (!(await form.isVisible().catch(()=>false))) {
    // Keyboard Enter is an accessible operator action, unlike force:true.
    await humanPress(null,btn,'Enter',{timeout:7000});
    gesture='keyboard-enter';
  }
 }
 await form.waitFor({state:'visible',timeout:14000});
 (report.gestures=report.gestures||[]).push({action,gesture});save();
 return form;
}

async function authorizeV44Payment(browser,confirmed){
 const amount=Number((Number(confirmed.confirmed_unit_price??confirmed.supplier_unit_price)*Number(confirmed.confirmed_quantity)).toFixed(4));
 const currency=confirmed.confirmed_currency??confirmed.supplier_currency;
 check(amount>0&&/^[A-Z]{3}$/.test(currency),'G6_V44_VENDOR_PAYMENT_TOTAL');
 const proof='SIM-STAGING-REGLEMENT-'+PO;
 const read=async()=> (await db.query(`
  SELECT (SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_rows,
    (SELECT count(*)::int FROM supplier_payment_settlements s JOIN supplier_execution_payments p
      ON p.id=s.supplier_execution_payment_id WHERE p.purchase_order_id=$1) AS settlement_rows,
    (SELECT jsonb_agg(jsonb_build_object('amount',amount,'currency',currency,'proof_ref',proof_ref,'actor',decided_by))
      FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment') AS authorizations
 `,[PO])).rows[0];
 const before=await read();
 check(before.external_rows===0&&before.settlement_rows===0&&before.authorizations===null,'G6_V44_VENDOR_PAYMENT_NOT_FRESH');
 const director=await login(browser,'E2E_HUB_DIRECTOR_',{allowedWrites:['authorize-payment']});
 try{
  const panel=await openPo(director.page,{payment:true});
  const grant=await director.page.request.get('/api/hub/administration');
  check(grant.ok()&&(await grant.json()).viewer_grants?.supplier_payment===true,'G6_V44_VENDOR_PAYMENT_GRANT');
  const me=await director.page.request.get('/api/auth/me');
  check(me.ok(),'G6_V44_VENDOR_PAYMENT_IDENTITY');
  const actor=(await me.json()).id;
  await humanFill(director.page,panel.locator('#v11PayAmount'),String(amount));
  await humanFill(director.page,panel.locator('#v11PayProof'),proof);
  const path='/api/purchasing/po/'+PO+'/authorize-payment';
  const pending=director.page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST',{timeout:25000});
  await humanClick(director.page,panel.locator('[data-do="v11-pay"]'),{mutation:{path,statuses:[201]}});
  const response=await pending;
  check(response.status()===201&&director.blocked.length===0,'G6_V44_VENDOR_PAYMENT_HTTP');
  const result=await read(),auth=result.authorizations?.[0];
  check(result.external_rows===0&&result.settlement_rows===0&&result.authorizations?.length===1&&
    Number(auth.amount)===amount&&auth.currency===currency&&auth.proof_ref===proof&&auth.actor===actor,
    'G6_V44_VENDOR_PAYMENT_READBACK');
  const api=await director.page.request.get('/api/purchasing/po/'+PO);
  check(api.ok(),'G6_V44_VENDOR_PAYMENT_DOSSIER_HTTP');
  const dossier=await api.json();
  check(dossier.purchase_order?.id===PO&&dossier.purchase_order.status==='confirmed'&&dossier.lines?.length===1&&
    dossier.lines[0].order_id===ORDER,'G6_V44_VENDOR_PAYMENT_DOSSIER_SCOPE');
  return {http:201,count:1,external_rows:0,settlement_rows:0};
 }finally{await director.ctx.close();}
}

async function main(){
 let browser;
 try{
  save();
  check(env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&
    env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.NODE_ENV==='test'&&
    env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
    env.G6_CANONICAL_PHASE==='HUB_VENDOR_SIMULATION'&&['M01','M03'].includes(env.G6_CANONICAL_SCENARIO)&&env.G6_TARGET_MARKET===MK.code&&
    env.G6_CANONICAL_DB_FINGERPRINT&&(env.G6_CANONICAL_ORDER_REFERENCE==='KL1WGP6'||
    (env.G6_DYNAMIC_FRESH_ORDER==='1'&&
     /^[A-Z0-9][A-Z0-9-]{5,63}$/.test(env.G6_CANONICAL_ORDER_REFERENCE||'')&&
     env.STAGING_BASE_URL==='https://komerce-backend-production.up.railway.app'))&&
    UUID.test(PO)&&UUID.test(ORDER)&&SHA.test(env.E2E_EXPECTED_DEPLOY_SHA||'')&&!!env.DATABASE_URL,
    'G6_VENDOR_SIMULATION_STAGING_OWNER_GUARD');
  if(V44)check(env.GITHUB_RUN_ATTEMPT==='1'&&env.G6_CANONICAL_SCENARIO==='M01'&&MK.code==='KM'&&REF!=='KZSJS56','G6_V44_VENDOR_FIRST_ATTEMPT_REQUIRED');
  if(RESUME_SENT){
   const {SOURCE,DRAFT,SENT}=require('./canonical/v44-fresh-buyer-resume');
   check(V44&&env.G6_V44_RESUME_SENT_RUN===SENT.run&&env.G6_V44_RESUME_DRAFT_RUN===DRAFT.run&&
     ORDER===SOURCE.order&&REF===SOURCE.reference&&PO===DRAFT.po,'G6_SIM_SENT_RESUME_IDENTITY');
  }
  const t=await confirmTarget({db,env});
  check(t.confirmed&&t.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_SIM_DB_TARGET_MISMATCH');
  report.sha=await checkedRuntimeSha();report.db_fingerprint=t.fingerprint;
  const before=await state();verifyBase(before);
  // Pour M03, une confirmation simulée ne doit JAMAIS englober une ligne
  // d'une autre commande, même quand le cockpit les groupe par fournisseur/SKU.
  report.po_foreign_lines=Number(before.foreign_lines);
  check((!V44&&env.G6_CANONICAL_SCENARIO!=='M03')||report.po_foreign_lines===0,
    'G6_M03_PO_CROSS_ORDER_SCOPE_DRIFT');
  const assertSent=row=>check(row.po_status==='notified'&&!!row.sent_at&&row.sent_channel==='other'&&
    row.sent_note?.startsWith('[SIMULATED / STAGING ONLY]')&&
    row.supplier_order_id==='SIM-STAGING-'+PO&&row.confirmed_quantity===null&&Number(row.manual_executions)===0,
    'G6_SIM_SEND_PG_ORACLE_FAILED');
  if(RESUME_CONFIRMED){
   const resume=require('./canonical/v44-fresh-buyer-resume');
   const original=resume.loadConfirmed({root:process.cwd(),env});
   check(before.line_id===resume.REPAIR.line&&before.po_status==='confirmed'&&
     new Date(before.sent_at).toISOString()===original.before.sent_at,'G6_SIM_CONFIRMED_STATE_DRIFT');
   simulationPoId=PO;
   report.ui_generation='v44-r0';
   report.simulation_reference_po=PO;
   report.send=original.send;
   report.confirmation={...original.confirmation,source_run_id:env.G6_V44_RESUME_CONFIRMED_RUN};
  }else if(RESUME_SENT){
   check(before.line_id===require('./canonical/v44-fresh-buyer-resume').REPAIR.line,'G6_SIM_SENT_LINE_DRIFT');
   assertSent(before);
  }else check(before.po_status==='notified'&&!before.sent_at&&!before.sent_channel&&!before.sent_note&&
    !before.supplier_order_id&&before.confirmed_quantity===null&&Number(before.manual_executions)===0,
    'G6_SIM_EXPECT_PRIOR_READONLY_CHECKPOINT');
  report.before={po_status:before.po_status,sent_at:before.sent_at,confirmed_quantity:before.confirmed_quantity,manual_executions:before.manual_executions};save();
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  if(!RESUME_CONFIRMED){
   const actor=await login(browser,'E2E_AGENT_HUB_',{allowedWrites:RESUME_SENT?['confirm']:['sent','confirm']});
   try{
    const panel=await openPo(actor.page);
    simulationPoId=before.po_id;
    if(RESUME_SENT){
     report.ui_generation='v44-r0';
     report.simulation_reference_po=simulationPoId;
     report.send={http:200,channel:'other',reference:'SIM-STAGING-'+simulationPoId,source_run_id:env.G6_V44_RESUME_SENT_RUN};
     save();
    }else{
     let sendButton;
     if(V44){
      sendButton=panel.locator('[data-v44-vendor-simulation="sent"]');
      await sendButton.waitFor({state:'visible',timeout:20000});
      report.ui_generation='v44-r0';
     }else{
      const form=await openByChromiumGesture(actor.page,'record-sent','sent');
      check((await form.locator('select option').evaluateAll(x=>x.map(i=>i.value))).join(',')==='other',
        'G6_SIM_EXTERNAL_CHANNEL_PRESENT');
      check(await form.locator('[name="supplier_order_id"]').inputValue()==='SIM-STAGING-'+simulationPoId,'G6_SIM_REFERENCE_INCORRECT');
      sendButton=form.locator('[data-hlc-action="submit-sent"]');
     }
     report.simulation_reference_po=simulationPoId;
     const sentPath='/api/purchasing/po/'+PO+'/sent';
     const sentResp=actor.page.waitForResponse(x=>new URL(x.url()).pathname===sentPath&&x.request().method()==='POST');
     await humanClick(actor.page,sendButton,{mutation:{path:sentPath,statuses:[200]}});
     const sent=await sentResp;
     check(sent.status()===200,'G6_SIM_SEND_HTTP_'+sent.status());
     const sentJson=await sent.json();
     check(sentJson.simulated===true,'G6_SIM_SEND_RESPONSE_UNLABELLED');
     report.send={http:sent.status(),channel:'other',reference:'SIM-STAGING-'+simulationPoId};
     const afterSend=await state();verifyBase(afterSend);
     assertSent(afterSend);
     await actor.page.screenshot({path:path.join(OUT,'sent-simulated.png')});
    }
    // The V44 bridge rereads the dossier in the active tab after recording the send.
    // The transmitted PO can leave the board lane while that tab remains open.
    if(!V44)await openPo(actor.page);
    const cf=V44?panel:await openByChromiumGesture(actor.page,'confirm-po','confirm');
    if(V44)await cf.locator('[data-v44-vendor-simulation="confirm"]').waitFor({state:'visible',timeout:20000});
    else check(await cf.locator('[name="supplier_order_id"]').inputValue()==='SIM-STAGING-'+simulationPoId&&
      await cf.locator('[name="purchase_proof_ref"]').inputValue()==='SIM-STAGING-ACHAT-'+simulationPoId&&
      await cf.locator('[name="seller_label"]').inputValue()==='SIMULATED-STAGING-FOURNISSEUR-'+simulationPoId,
      'G6_SIM_CONFIRM_FORM_PROVENANCE_MISSING');
    const price=cf.locator('[data-hlc-confirmed-price]');
    const priceFields=await price.count();
    report.price_scope={fields:priceFields,scenario:env.G6_CANONICAL_SCENARIO,
      foreign_lines:report.po_foreign_lines,
      quoted_unit_present:before.supplier_unit_price!==null,
      quoted_currency_present:before.supplier_currency!==null};save();
    let simulatedMoney=null;
    if(priceFields) {
      check(env.G6_CANONICAL_SCENARIO==='M03'&&priceFields===1&&
        before.supplier_unit_price===null&&before.supplier_currency===null,
        'G6_SIM_MANUAL_PRICE_UNEXPECTED_SCOPE');
      const indicative=await loadIndicativeBudget(db,PO,ORDER);
      const currency=cf.locator('[data-hlc-confirmed-currency]');
      check(await price.isEditable()&&await currency.count()===1&&await currency.isEditable(),
        'G6_SIM_CONFIRM_SCREEN_MISSING_EXPLICIT_MONEY_FIELDS');
      await humanFill(null,price,String(indicative.unit_amount));
      await humanFill(null,currency,indicative.currency);
      check(Number(await price.inputValue())===indicative.unit_amount&&
        (await currency.inputValue()).trim().toUpperCase()===indicative.currency,
        'G6_SIM_CONFIRM_MONEY_NOT_STABLE');
      simulatedMoney={unit_price:indicative.unit_amount,currency:indicative.currency,
        source_candidate_ref:indicative.candidate_ref,scope:'SIMULATED_STAGING_CONFIRMED_ONLY',
        real_supplier_quote:false};
      report.simulated_confirmed_money=simulatedMoney;save();
    }
    const confirmResp=actor.page.waitForResponse(x=>new URL(x.url()).pathname==='/api/purchasing/po/'+PO+'/confirm'&&x.request().method()==='POST');
    await humanClick(actor.page,cf.locator(V44?'[data-v44-vendor-simulation="confirm"]':'[data-hlc-action="submit-confirm"]'),
     {mutation:{path:'/api/purchasing/po/'+PO+'/confirm',statuses:[200]}});
    const confirmed=await confirmResp;
    const confirmedJson=await confirmed.json().catch(()=>({}));
    report.confirm_http={http:confirmed.status(),code:confirmedJson.code||null,
       error:String(confirmedJson.error||'').slice(0,180)||null};
    save();
    check(confirmed.status()===200,'G6_SIM_CONFIRM_HTTP_'+confirmed.status()+'_'+(confirmedJson.code||'UNKNOWN'));
    report.confirmation={http:confirmed.status(),proof:'SIM-STAGING-ACHAT-'+simulationPoId,
      seller:'SIMULATED-STAGING-FOURNISSEUR-'+simulationPoId};
    check(actor.blocked.length===0,'G6_SIM_UNEXPECTED_BROWSER_WRITE');
    await actor.page.screenshot({path:path.join(OUT,'confirmed-simulated.png')});
   }finally{await actor.ctx.close();}
  }
  const after=await state();verifyBase(after);
  check(after.po_status==='confirmed'&&after.sent_channel==='other'&&
    after.sent_note?.startsWith('[SIMULATED / STAGING ONLY]')&&
    after.supplier_order_id==='SIM-STAGING-'+simulationPoId&&
    Number(after.confirmed_quantity)===Number(after.quantity)&&
    Number(after.manual_executions)===1&&
    after.seller_label==='SIMULATED-STAGING-FOURNISSEUR-'+simulationPoId&&
    after.proof_ref==='SIM-STAGING-ACHAT-'+simulationPoId&&
    (!report.simulated_confirmed_money||
      (Number(after.confirmed_unit_price)===report.simulated_confirmed_money.unit_price&&
       after.confirmed_currency===report.simulated_confirmed_money.currency&&
       after.supplier_currency===null&&after.supplier_unit_price===null)),
    'G6_SIM_CONFIRM_PG_ORACLE_FAILED');
  if(V44)report.payment=await authorizeV44Payment(browser,after);
  await checkedRuntimeSha(report.sha);
  report.after={po_status:after.po_status,sent_channel:after.sent_channel,
    simulation_marker:true,confirmed_quantity:Number(after.confirmed_quantity),
    manual_executions:after.manual_executions,payment_authorizations:V44?report.payment.count:after.payment_authorizations};
  report.supplier_send_certified=true;report.supplier_confirmation_certified=true;
  report.next_stage='HUB_RECEIVING';
  report.verdict='G6_VENDOR_SIMULATED_SEND_AND_CONFIRM_CHROMIUM_PASS_NOT_RECEIPT_GO';
  save();
 }catch(e){report.verdict='BLOCKED';report.error=fullError(e);if(browser){try{const pages=browser.contexts().flatMap(c=>c.pages());if(pages.length)await pages[0].screenshot({path:path.join(OUT,'blocked-screen.png')});}catch(_){}}save();process.exitCode=2;}
 finally{if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end().catch(()=>{});console.log(JSON.stringify(report));}
}
if(require.main===module)main();
module.exports={verifyBase};
