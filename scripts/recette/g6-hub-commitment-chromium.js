#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role g6-canonical-hub-director-commitment-chromium-adapter
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Continue SAME G6 order from draft PO through director commitment and internal submit by real Chromium UI.
 * @impact-areas hub, purchasing, staging-only
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db'),{confirmTarget}=require('./target-guard');
const ORIGIN='https://komerce-backend-production.up.railway.app';
const OUT=path.resolve('test-results/g6-hub-commitment');
const {observe,fullError}=require("./canonical/observability");let OBS=null;
const {startTraceAfterAuth}=require('./canonical/observability');
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck,humanPress}=require('./canonical/actors/human-gestures');
const env=process.env;
const V44=env.G6_V44_M01_NATIVE==='1';
const {loadIndicativeBudget}=require('./canonical/g6-manual-hub-staging-budget');
const {loadManifest}=require('./canonical/manifest-loader');
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SHA=/^[0-9a-f]{40}$/i;
const report={schema:'komerce-g6-hub-commitment/1',scenario_id:env.G6_CANONICAL_SCENARIO||'M01',market:MK.code,
 reference:env.G6_CANONICAL_ORDER_REFERENCE||null,po_id:env.G6_CANONICAL_PO_ID||null,
 verdict:'BLOCKED',external_supplier_calls:0,external_payment_executed:false,events:[],stage:'PREFLIGHT'};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');};
function check(ok,code){if(!ok)throw Error(code);}
async function getState(){
 const {rows}=await db.query([
  'SELECT po.id AS po_id, po.status::text AS po_status, o.id AS order_id,',
  'o.reference AS order_reference, o.payment_status::text AS payment_status,',
  'o.simulation_scope, po.trigger_mode, COUNT(DISTINCT pl.id)::int AS purchase_lines',
  'FROM purchase_orders po',
  'JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL',
  'JOIN order_items oi ON oi.id=pl.order_item_id',
  'JOIN orders o ON o.id=oi.order_id',
  'WHERE po.id=$1 AND o.id=$2 AND o.reference=$3',
  'GROUP BY po.id,po.status,o.id,o.reference,o.payment_status,o.simulation_scope,po.trigger_mode'
 ].join(' '),[env.G6_CANONICAL_PO_ID,env.G6_CANONICAL_ORDER_ID,env.G6_CANONICAL_ORDER_REFERENCE]);
 const decisions=(await db.query([
  'SELECT authorization_type,decided_by,proof_ref,amount::text AS amount,currency,',
  'COALESCE(octet_length(commitment_pdf),0) AS pdf_bytes',
  'FROM purchase_order_authorizations WHERE purchase_order_id=$1 ORDER BY authorization_type'
 ].join(' '),[env.G6_CANONICAL_PO_ID])).rows;
 // PO groupé par le Hub (mêmes fournisseur, SKU et marché) : les autres lignes doivent toutes
 // appartenir à des commandes de recette staging (simulation_scope), jamais à une commande réelle.
 const peers=await loadPeers();
 return {order:rows[0]||null,decisions,peers};
}
async function loadPeers(){
 return (await db.query([
  'SELECT COUNT(*)::int AS other_lines,',
  'COUNT(*) FILTER (WHERE o.simulation_scope IS NULL)::int AS non_test_lines',
  'FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id',
  'WHERE pl.purchase_order_id=$1 AND pl.cancelled_at IS NULL AND o.id<>$2'
 ].join(' '),[env.G6_CANONICAL_PO_ID,env.G6_CANONICAL_ORDER_ID])).rows[0];
}
async function stableSha(){
 const r=await fetch(ORIGIN+'/health/version');
 check(r.status===200,'G6_COMMITMENT_HEALTH_HTTP_'+r.status);
 const v=await r.json();
 check(v.commit===env.E2E_EXPECTED_DEPLOY_SHA,'G6_COMMITMENT_SHA_CHANGED');
 return v.commit;
}
async function login(browser,prefix,{readOnly=false,allowedWrites=['authorize-commitment','submit']}={}){
 const email=env[prefix+'EMAIL'],password=env[prefix+'PASSWORD'];
 check(email&&password,'G6_COMMITMENT_IDENTITY_MISSING_'+prefix);
 const ctx=await browser.newContext({viewport:{width:1440,height:900},baseURL:ORIGIN});
 const page=await ctx.newPage(),blocked=[];
 const sent=new Set();
 page.on('dialog',dialog=>dialog.accept());
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
  const allowed=url.origin===ORIGIN&&req.method()==='POST'&&(
   url.pathname==='/api/auth/login'||
   (!readOnly&&allowedWrites.some(action=>url.pathname==='/api/purchasing/po/'+env.G6_CANONICAL_PO_ID+'/'+action)));
  if(allowed&&(!V44||!sent.has(url.pathname))){
   sent.add(url.pathname);
   return route.continue();
  }
  blocked.push({method:req.method(),path:url.pathname});
  return route.abort('blockedbyclient');
 });
 await humanGoto(page,'/login.html?next='+encodeURIComponent(V44?'/admin':'/admin/hub-live?view=execute&market='+MK.code));
 await humanFill(null,page.locator('#email'),email);
 await humanFill(null,page.locator('#password'),password);
 const promise=page.waitForResponse(x=>new URL(x.url()).pathname==='/api/auth/login'&&x.request().method()==='POST');
 await humanClick(null,page.locator('#btn-submit'));
 const auth=await promise;
 check(auth.status()===200,'G6_COMMITMENT_LOGIN_'+prefix+'_'+auth.status());
 await page.waitForURL(x=>x.pathname!=='/login.html',{timeout:15000});
 const me=await page.request.get('/api/auth/me');
 check(me.status()===200&&(await me.json()).role==='agent_hub','G6_COMMITMENT_ROLE_'+prefix);
 await startTraceAfterAuth(ctx);
 return {ctx,page,blocked};
}
async function nativePo(page,{readOnly=false,payment=false}={}){
 const response=await humanGoto(page,'/admin',{waitUntil:'domcontentloaded'});
 check(response?.headers()['x-admin-generation']==='v44-r0','G6_V44_COMMITMENT_GENERATION');
 const market=page.locator('#market');
 if(await market.isVisible()&&await market.inputValue()!=='KM')await humanSelect(page,market,'KM');
 await humanClick(page,page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}));
 await humanClick(page,page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}));
 const boardResponse=await page.request.get('/api/hub/board?view=po');
 check(boardResponse.ok(),'G6_V44_COMMITMENT_BOARD_READ_FAILED');
 const board=await boardResponse.json();
 const rows=(board.purchase_orders||[]).filter(po=>po.id===env.G6_CANONICAL_PO_ID&&po.market==='KM');
 check(rows.length===1&&/^[A-Za-z0-9_.:-]+$/.test(rows[0].reference),'G6_V44_COMMITMENT_PO_SCOPE');
 const frame=page.frameLocator('iframe:visible');
 const id=JSON.stringify(rows[0].reference);
 const tile=frame.locator('#app .board .ticket[data-do="open"][data-id='+id+']');
 const tab=frame.locator('[data-do="hub-tab-focus"][data-id='+id+']');
 await tab.or(tile).first().waitFor({state:'visible',timeout:25000});
 if(await tab.isVisible()){
  check(await tab.count()===1,'G6_V44_COMMITMENT_PO_AMBIGUOUS');
  if(await tab.getAttribute('aria-current')!=='page')await humanClick(page,tab);
 }else{
  check(await tile.count()===1,'G6_V44_COMMITMENT_PO_AMBIGUOUS');
  await humanClick(page,tile);
 }
 await frame.locator('[data-do="hub-tab-focus"][aria-current="page"][data-id='+id+']').waitFor();
 if(readOnly)await frame.locator('#app').getByRole('heading',{name:rows[0].reference+' · Dossier PO',exact:true}).waitFor();
 if(payment){
  const purchase=frame.locator('#app [data-do="v14-purchase"][data-id='+id+']')
   .and(frame.getByRole('button',{name:'Achat · règlement à autoriser',exact:true}));
  await purchase.waitFor({state:'visible',timeout:20000});
  check(await purchase.count()===1,'G6_V44_PAYMENT_NAVIGATION_AMBIGUOUS');
  await humanClick(page,purchase);
  await frame.locator('[data-do="hub-tab-focus"][aria-current="page"][data-id='+id+']').waitFor();
 }
 const panel=frame.locator('#app [data-r1="purchase"]');
 await panel.waitFor({state:'visible',timeout:20000});
 report.ui_generation='v44-r0';
 return panel;
}
async function nativePoStatus(page,status){
 const response=await page.request.get('/api/purchasing/po/'+env.G6_CANONICAL_PO_ID);
 check(response.ok(),'G6_V44_COMMITMENT_PO_RELOAD_FAILED');
 const detail=await response.json();
 check(detail.purchase_order?.id===env.G6_CANONICAL_PO_ID&&detail.purchase_order.status===status&&
   detail.lines?.length===1&&detail.lines[0].order_id===env.G6_CANONICAL_ORDER_ID,'G6_V44_COMMITMENT_PO_READBACK_DRIFT');
}
async function openPo(page,options){
 if(V44)return nativePo(page,options);
 await humanGoto(page,'/admin/hub-live?view=execute&market='+MK.code+'',{waitUntil:'domcontentloaded'});
 const sel=page.locator('select').first();
 await sel.waitFor({timeout:20000});
 // Le marché est déjà porté par l'URL : ne le resélectionner que s'il diffère. Un changement de marché
 // remonte l'espace de travail de façon asynchrone et efface la sélection faite entre-temps.
 const wanted=await require('./canonical/market-profile').marketOption(MK,sel);
 if(await sel.inputValue()!==wanted.value)await humanSelect(null,sel,wanted);
 const dq=page.locator('[data-hub-director-state]');
 if(await dq.count())await page.locator('[data-hub-director-state="ready"]').first().waitFor({timeout:20000}).catch(()=>{});
 await page.locator('[data-hub-cockpit][data-hlc-ready="true"]').first().waitFor({timeout:20000}).catch(()=>{});
 const po=page.locator('[data-hlc-po="'+env.G6_CANONICAL_PO_ID+'"]');
 await po.waitFor({state:'visible',timeout:25000});
 const shown=await po.locator('[data-hlc-po-line]').count();
 // Relu à chaque ouverture (openPo est réutilisé par les étapes fournisseur, hors main de cette étape).
 const peers=await loadPeers();
 check(Number(peers.non_test_lines)===0,'G6_COMMITMENT_PO_GROUPS_NON_TEST_ORDER');
 check(shown>=1&&shown===1+Number(peers.other_lines),'G6_COMMITMENT_PO_LINES_UI_PG_MISMATCH');
 check(await po.locator('[data-hlc-line-order="'+env.G6_CANONICAL_ORDER_ID+'"]').count()===1,
  'G6_COMMITMENT_UI_ORDER_MISMATCH');
 // Clic humain sur la référence du PO (titre de la carte) : le centre de la carte peut tomber sur le
 // lien commande d'une ligne (stopPropagation → sélection de la commande, pas du PO).
 await humanClick(null,po.locator('.hlc-ref').first());
 await po.and(page.locator('.is-selected')).waitFor({state:'visible',timeout:10000})
  .catch(()=>{throw Error('G6_COMMITMENT_PO_NOT_SELECTED');});
}
async function main(){
 let browser;
 try{
  save();
  check(env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&
   env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.NODE_ENV==='test'&&
   env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
   env.STAGING_BASE_URL===ORIGIN&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&
   ['M01','M03','M06'].includes(env.G6_CANONICAL_SCENARIO)&&env.G6_TARGET_MARKET===MK.code&&
    (env.G6_CANONICAL_SCENARIO!=='M06'||MK.code==='KM')&&
   env.G6_CANONICAL_PHASE==='HUB_COMMITMENT'&&SHA.test(env.E2E_EXPECTED_DEPLOY_SHA||'')&&
   UUID.test(env.G6_CANONICAL_PO_ID||'')&&UUID.test(env.G6_CANONICAL_ORDER_ID||'')&&
   /^[A-Z0-9-]{6,64}$/.test(env.G6_CANONICAL_ORDER_REFERENCE||'')&&
   !!env.DATABASE_URL,'G6_COMMITMENT_OWNER_STAGING_GUARD');
  if(V44)check(env.GITHUB_RUN_ATTEMPT==='1'&&['M01','M06'].includes(env.G6_CANONICAL_SCENARIO)&&MK.code==='KM'&&
   env.G6_CANONICAL_ORDER_REFERENCE!=='KZSJS56','G6_V44_COMMITMENT_FIRST_ATTEMPT_M01_KM_REQUIRED');
  const target=await confirmTarget({db,env});
  check(target.confirmed&&target.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,
   'G6_COMMITMENT_DATABASE_NOT_SAME_AS_PO');
  report.db_fingerprint=target.fingerprint;report.sha=await stableSha();
  const before=await getState();

  report.peer_lines=before.peers;
  check(Number(before.peers.non_test_lines)===0&&(!V44||Number(before.peers.other_lines)===0),'G6_COMMITMENT_PO_GROUPS_NON_TEST_ORDER');
  report.before={po_status:before.order?.po_status,order_reference:before.order?.order_reference,
   payment_status:before.order?.payment_status,scope:before.order?.simulation_scope,
   purchase_lines:before.order?.purchase_lines,authorization_types:before.decisions.map(x=>x.authorization_type)};
  save();
  check(before.order&&before.order.payment_status==='paid'&&
   before.order.simulation_scope==='G6-BUYER'&&before.order.po_status==='draft'&&
   before.order.purchase_lines===1&&before.decisions.length===0,
   'G6_COMMITMENT_EXISTING_DRAFT_PRECONDITION_FAILED');
  check(before.order.trigger_mode!=='auto','G6_COMMITMENT_AUTO_PROVIDER_FORBIDDEN');
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  const agent=await login(browser,'E2E_AGENT_HUB_',V44?{readOnly:true}:undefined);
  try{
   const panel=V44?await nativePo(agent.page,{readOnly:true}):await openPo(agent.page);
   check(V44?await panel.locator('[data-do="engage"]').count()===0:
    await agent.page.locator('[data-hlc-action="authorize-commitment"]').isDisabled(),
    'G6_COMMITMENT_ORDINARY_AGENT_UNEXPECTEDLY_ENABLED');
   check(agent.blocked.length===0,'G6_COMMITMENT_UNEXPECTED_ORDINARY_BROWSER_WRITE');
   report.events.push({name:'ORDINARY_AGENT_COMMITMENT_DISABLED',verdict:'PASS'});
  }finally{await agent.ctx.close();}
  report.stage='DIRECTOR';save();
  const director=await login(browser,'E2E_HUB_DIRECTOR_',V44?{allowedWrites:['authorize-commitment']}:undefined);
  try{
   const grants=await director.page.request.get('/api/hub/administration');
   check(grants.status()===200,'G6_COMMITMENT_DIRECTOR_RIGHTS_HTTP_'+grants.status());
   const data=await grants.json();
   check(data.viewer_grants?.purchase_commitment===true,'G6_COMMITMENT_DIRECTOR_GRANT_MISSING');
   let form;
   if(V44){
    form=await openPo(director.page);
    await nativePoStatus(director.page,'draft');
   }else{
    await openPo(director.page);
    const button=director.page.locator('[data-hlc-action="authorize-commitment"]');
    // Avant toute mutation : si un rendu tardif a perdu la sélection, la refaire une fois (geste humain).
    if(!await button.count()){await openPo(director.page);}
    check(await button.isEnabled(),'G6_COMMITMENT_DIRECTOR_ACTION_DISABLED');
    await humanClick(null,button);
    // La première action ouvre la surface Direction, sans mutation financière.
    // Canonical Hub now redirects the old direction URL to the operations PO dossier.
    await director.page.waitForURL(u=>u.pathname==='/admin/hub'&&
     u.searchParams.get('branch')==='operations'&&u.searchParams.get('sel')==='po:'+env.G6_CANONICAL_PO_ID&&
     u.searchParams.get('decision')==='review'&&u.searchParams.get('market')===MK.code,{timeout:20000});
    await director.page.locator('[data-hub-po-v8]').waitFor({state:'visible',timeout:20000});
    await director.page.locator('[data-hlc-purchase-only]').waitFor({state:'visible',timeout:20000});
    check(await director.page.locator('[data-hlc-form="commitment"]').count()===0&&
     await director.page.locator('[data-hlc-action="detach-line"]').count()===0,
     'G6_COMMITMENT_DIRECTION_SURFACE_SCOPE');
    const decisionBefore=await getState();
    check(decisionBefore.order?.po_id===env.G6_CANONICAL_PO_ID&&decisionBefore.order?.po_status==='draft'&&
     decisionBefore.decisions.length===0,'G6_COMMITMENT_OPEN_IS_READ_ONLY');
    await button.waitFor({state:'visible',timeout:20000});
    check(await button.isEnabled(),'G6_COMMITMENT_DIRECTION_ACTION_DISABLED');
    await humanClick(null,button);
    form=director.page.locator('form[data-hlc-form="commitment"]');
    await form.waitFor({state:'visible',timeout:14000});
   }
   // Un produit MANUAL du Hub n'a pas de prix fournisseur confirmé : le
   // montant demandé par l'écran est un BUDGET indicatif de recette. Sa source
   // doit exister sur le candidat Sourcing EXACT, liée à cette PO et commande.
   // La Directrice le saisit sur le vrai formulaire Chromium ; on ne remplit
   // jamais purchase_lines.supplier_unit_price, ni la confirmation, ni le paiement.
   const amountField=form.locator('input[name="amount"]');
   let indicativeBudget=null;
   const amountFieldCount=await amountField.count();
   if(env.G6_CANONICAL_SCENARIO==='M06')check(amountFieldCount===1,
     'G6_M06_INDICATIVE_BUDGET_FORM_MISSING');
   if(amountFieldCount){
    check(amountFieldCount===1&&['M03','M06'].includes(env.G6_CANONICAL_SCENARIO),
     'G6_COMMITMENT_UNEXPECTED_UNPRICED_PURCHASE_ORDER');
    indicativeBudget=await loadIndicativeBudget(db,env.G6_CANONICAL_PO_ID,env.G6_CANONICAL_ORDER_ID);
    if(env.G6_CANONICAL_SCENARIO==='M06'){
     const plan=loadManifest('M06').fixture_plan;
     check(indicativeBudget.product_ref===plan.product.product_ref&&
      indicativeBudget.amount===plan.commitment.amount&&
      indicativeBudget.currency===plan.commitment.currency&&
      indicativeBudget.quantity===plan.buyer_order.quantity,
      'G6_M06_INDICATIVE_COMMITMENT_FIXTURE_MISMATCH');
    }
    const currencyField=form.locator('input[name="currency"]');
    check(await amountField.isEditable()&&await currencyField.isEditable(),
     'G6_COMMITMENT_INDICATIVE_BUDGET_FIELDS_UNAVAILABLE');
    await humanFill(null,amountField,String(indicativeBudget.amount));
    await humanFill(null,currencyField,indicativeBudget.currency);
    check(Number(await amountField.inputValue())===indicativeBudget.amount&&
      (await currencyField.inputValue()).trim().toUpperCase()===indicativeBudget.currency,
     'G6_COMMITMENT_INDICATIVE_BUDGET_INPUT_NOT_STABLE');
    report.indicative_budget=indicativeBudget;save();
   }
   const proof=indicativeBudget
    ? 'SIMULATED-STAGING-BUDGET-'+indicativeBudget.candidate_ref+'-'+env.G6_CANONICAL_ORDER_REFERENCE
    : 'E2E-STAGING-ENGAGEMENT-'+env.G6_CANONICAL_ORDER_REFERENCE;
   check(proof.length<=240,'G6_COMMITMENT_INDICATIVE_BUDGET_PROOF_TOO_LONG');
   const proofField=form.locator(V44?'#proof':'input[name="proof_ref"]');
   check(await proofField.isVisible()&&await proofField.isEnabled()&&
     await proofField.isEditable(),'G6_COMMITMENT_PROOF_FIELD_NOT_EDITABLE');
   let inputGesture='playwright-fill';
   try{
     // The live Hub cockpit may repaint the form during Playwright fill.
     // Make a bounded attempt before an actual pointer+keyboard gesture.
     await humanFill(null,proofField,proof,{timeout:6500});
   }catch(fillError){
     if(fillError&&fillError.verdict==='BLOCKED')throw fillError;
     inputGesture='pointer-keyboard';
     try{
       await humanClick(null,proofField,{timeout:6500});
       await director.page.keyboard.press('ControlOrMeta+A');
       await director.page.keyboard.type(proof,{delay:0});
     }catch(keyboardError){
       report.proof_input_diagnostic={gesture:inputGesture,
         visible:await proofField.isVisible().catch(()=>false),
         enabled:await proofField.isEnabled().catch(()=>false),
         editable:await proofField.isEditable().catch(()=>false),
         fill_error:fullError(fillError),
         keyboard_error:fullError(keyboardError)};
       save();
       await director.page.screenshot({path:path.join(OUT,'director-proof-input-blocked.png')}).catch(()=>{});
       throw Error('G6_COMMITMENT_REAL_CHROMIUM_PROOF_INPUT_BLOCKED');
     }
   }
   check(await proofField.inputValue()===proof,
     'G6_COMMITMENT_PROOF_INPUT_VALUE_NOT_STABLE');
   report.proof_input_diagnostic={gesture:inputGesture,stable:true};
   save();
   const response=director.page.waitForResponse(x=>new URL(x.url()).pathname===
    '/api/purchasing/po/'+env.G6_CANONICAL_PO_ID+'/authorize-commitment'&&
    x.request().method()==='POST',{timeout:30000});
   await humanClick(null,form.locator(V44?'[data-do="engage"]':'[data-hlc-action="submit-commitment"]'));
   const actual=await response;
   report.events.push({name:'DIRECTOR_COMMITMENT_UI',http:actual.status()});
   check(actual.status()===201,'G6_COMMITMENT_DIRECTOR_HTTP_'+actual.status());
   if(V44)await nativePoStatus(director.page,'draft');
   const after=await getState();
   const entry=after.decisions.find(x=>x.authorization_type==='purchase_commitment');
   const me=await director.page.request.get('/api/auth/me'),identity=await me.json();
   check(after.decisions.length===1&&entry&&entry.decided_by===identity.id&&
    entry.proof_ref===proof&&Number(entry.amount)>0&&/^[A-Z]{3}$/.test(entry.currency)&&
    (!indicativeBudget||(Math.abs(Number(entry.amount)-indicativeBudget.amount)<0.001&&
      entry.currency===indicativeBudget.currency))&&
    Number(entry.pdf_bytes)>500&&after.order.po_status==='draft',
    'G6_COMMITMENT_PG_AUTHORIZATION_OR_PDF_MISMATCH');
   // L'autorisation peut figer un budget, mais elle ne doit jamais transformer
   // le prix indicatif Sourcing en prix fournisseur confirmé sur la ligne.
   if(indicativeBudget){
    const sourceAfter=await loadIndicativeBudget(db,env.G6_CANONICAL_PO_ID,env.G6_CANONICAL_ORDER_ID);
    check(sourceAfter.candidate_ref===indicativeBudget.candidate_ref&&
      sourceAfter.amount===indicativeBudget.amount&&sourceAfter.currency===indicativeBudget.currency,
     'G6_COMMITMENT_INDICATIVE_SOURCE_CHANGED_OR_SUPPLIER_PRICE_INJECTED');
   }
   report.commitment={http:actual.status(),authorization_count:1,pdf_generated:true,proof_ref:proof,
    money_basis:indicativeBudget?'INDICATIVE_STAGING_SOURCING_BUDGET':'PRICED_PO'};
   check(director.blocked.length===0,'G6_COMMITMENT_UNEXPECTED_DIRECTOR_BROWSER_WRITE');
  }finally{await director.ctx.close();}
  report.stage='SUBMIT';save();
  const hub=await login(browser,'E2E_AGENT_HUB_',V44?{allowedWrites:['submit']}:undefined);
  try{
   const panel=await openPo(hub.page);
   const button=V44?panel.locator('[data-do="v4-launch"]'):hub.page.locator('[data-hlc-action="submit-po"]');
   check(await button.isEnabled(),'G6_COMMITMENT_SUBMIT_BUTTON_DISABLED');
   const response=hub.page.waitForResponse(x=>new URL(x.url()).pathname===
    '/api/purchasing/po/'+env.G6_CANONICAL_PO_ID+'/submit'&&
    x.request().method()==='POST',{timeout:30000});
   await humanClick(null,button);
   const actual=await response;
   report.events.push({name:'HUB_SUBMIT_UI',http:actual.status()});
   check(actual.status()===200,'G6_COMMITMENT_SUBMIT_HTTP_'+actual.status());
   if(V44)await nativePoStatus(hub.page,'notified');
   check(hub.blocked.length===0,'G6_COMMITMENT_UNEXPECTED_SUBMIT_BROWSER_WRITE');
  }finally{await hub.ctx.close();}
  const final=await getState();
  check(final.order?.po_status==='notified'&&final.order?.purchase_lines===1&&
   final.decisions.length===1&&final.decisions[0].authorization_type==='purchase_commitment',
   'G6_COMMITMENT_FINAL_PO_STATE_UNEXPECTED');
  report.after={po_status:final.order.po_status,commitment_count:1,payment_authorization_count:0};
  await stableSha();
  report.stage='VENDOR_PROOF_PENDING';
  report.verdict='G6_HUB_COMMITMENT_AND_INTERNAL_SUBMIT_CHROMIUM_PASS_NOT_VENDOR_OR_RECEIPT_GO';
  save();
 }catch(e){report.error=fullError(e);report.verdict='BLOCKED';save();process.exitCode=2;}
 finally{if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end().catch(()=>{});console.log(JSON.stringify(report));}
}
if(require.main===module)main();
module.exports={login,openPo,nativePo,stableSha};