#!/usr/bin/env node
/** @komerce-arch-lite
 * @role g6-hub-kombox-direct-chromium
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose V35 HUB_KOMBOX_DIRECT (M01, M03, N16, N20, N36): create the KOMBOX (QR from creation), fill it unit by unit by SCAN straight from the received units, weigh and close it through Hub UI; no bag, no client parcel step.
 * @db-read orders, order_items, parcels, parcel_items, purchase_orders, purchase_lines, hub_purchase_allocations, hub_physical_units, hub_physical_unit_placements, hub_box_effective_placements, hub_box_bags, hub_custody_events, hub_scan_labels, hub_scan_label_box_scans
 * @db-write none
 * @impact-areas staging-only, hub, logistics
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {effectiveRail}=require('../../services/hub-combox-destination-guard');
const {login}=require('./g6-hub-commitment-chromium');
const {marketProfile}=require('./canonical/market-profile');
const {observe,fullError}=require('./canonical/observability');
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck}=require('./canonical/actors/human-gestures');
const env=process.env,MK=marketProfile(process.env),BASE=env.STAGING_BASE_URL;
const ORDER=env.G6_CANONICAL_ORDER_ID,PO=env.G6_CANONICAL_PO_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE;
const OUT=path.resolve(env.G6_CANONICAL_SCENARIO==='M06'?'test-results/g6-m06-direct-combox/native':'test-results/g6-hub-kombox-direct');
const API='/api/admin/workspaces/operations/market/'+MK.code;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,SHA=/^[a-f0-9]{40}$/i;
const V44=env.G6_V44_R1_ONLY==='1'&&['M01','M06'].includes(env.G6_CANONICAL_SCENARIO)&&MK.code==='KM';
let BOXREF='G6-KOMBOX-'+String(REF||'').replace(/[^A-Z0-9-]/g,'-');
const RESUME=env.G6_V44_RESUME_CREATED==='1';
const LABELLED=env.G6_V44_RESUME_LABELLED==='1', LABEL_ALIAS='ZTLE32R2';
const EXISTING=Object.freeze({id:'9056224a-b533-4246-8cb6-20cf9a5274b2',reference:'KOM-BOX-F3CC53A186D8D7573E',
 order:'7051eb1c-1949-497e-85df-ad5e00b5dbc4',po:'030d87e1-ff8d-499d-9242-1def598a659c',
 allocation:'71d47f7e-96a8-4d3a-9b6a-a9e6e1111aae',unit:'81f6a8e7-34f5-4897-8cc6-b252f596e2f9',
 parcel:'6fcc6121-5f36-4604-afcb-26c31264e372',db:'8acbf99fef010c23eac7d252'});
const WEIGHT_KG='1.5';
// V35 : nominal = SCAN (QR de l'étiquette lu via la saisie clavier du lecteur). MANUAL (alias tapé + preuve) seulement pour le profil N36,
// ou si G6_KOMBOX_EVIDENCE_METHOD=MANUAL est explicitement demandé : la sélection est faite par l'adaptateur, jamais ici par défaut.
const METHOD=env.G6_KOMBOX_EVIDENCE_METHOD==='MANUAL'?'MANUAL':'SCAN';
const PROOF='[SIMULATED / STAGING ONLY] G6-KOMBOX-ALIAS-'+REF;
let OBS=null;
const report={schema:'komerce-g6-hub-kombox-direct/1',reference:REF||null,order_id:ORDER||null,po_id:PO||null,
 scenario_id:env.G6_CANONICAL_SCENARIO||null,market:MK.code,box_ref:BOXREF,box_id:null,parcel_id:null,allocation_id:null,
 allocation_ids:[],evidence_method:METHOD,provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',direct_combox_certified:false,events:[],
 external_supplier_calls:0,external_payment_executed:false,production_permitted:false};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');};
const check=(ok,code)=>{if(!ok)throw Error(code);};
async function runtime(){
 const r=await fetch(BASE+'/health/version',{redirect:'error'});
 check(r.status===200,'G6_KOMBOX_DIRECT_HEALTH_HTTP_'+r.status);
 const sha=String((await r.json()).commit||'');
 check(SHA.test(sha)&&sha===env.E2E_EXPECTED_DEPLOY_SHA,'G6_KOMBOX_DIRECT_RUNTIME_SHA_DRIFT');
 return sha;
}
// Lecture seule : réceptions Hub par allocation, contenu de la KOMBOX, colis client et absence de tout sac.
async function readState(){
 const allocations=(await db.query(`SELECT a.id AS allocation_id,a.quantity::int AS quantity,a.order_item_id,
   u.id AS receipt_unit_id,u.reference AS receipt_reference,u.state::text AS receipt_state,p0.removed_at AS receipt_removed_at
  FROM hub_purchase_allocations a
  JOIN hub_physical_unit_placements p0 ON p0.allocation_id=a.id AND p0.operation_type='RECEIVE'
  JOIN hub_physical_units u ON u.id=p0.physical_unit_id
  WHERE a.order_id=$1 ORDER BY a.id`,[ORDER])).rows;
 const direct=(await db.query(`SELECT box.id AS box_id,box.state::text AS state,box.unit_type::text AS unit_type,
   p.id AS placement_id,p.allocation_id,p.quantity,p.operation_type::text AS operation_type,p.evidence_method::text AS evidence_method,p.evidence_ref,p.created_by
  FROM hub_physical_units box JOIN hub_physical_unit_placements p ON p.physical_unit_id=box.id AND p.removed_at IS NULL
  WHERE box.reference=$1 AND box.unit_type='MARKET_PARCEL' ORDER BY p.id`,[BOXREF])).rows;
 const box=(await db.query('SELECT id,state::text AS state,unit_type::text AS unit_type,gross_weight_kg FROM hub_physical_units WHERE reference=$1',[BOXREF])).rows;
 const effective=(await db.query(`SELECT e.placement_id,e.box_unit_id,e.bag_unit_id,e.allocation_id,e.quantity
  FROM hub_box_effective_placements e JOIN hub_physical_units b ON b.id=e.box_unit_id WHERE b.reference=$1`,[BOXREF])).rows;
 const scans=(await db.query(`SELECT s.label_id,s.allocation_id,s.box_unit_id FROM hub_scan_label_box_scans s
  JOIN hub_physical_units b ON b.id=s.box_unit_id WHERE b.reference=$1 AND s.removed_at IS NULL`,[BOXREF])).rows;
 const labels=(await db.query(`SELECT l.id::text AS label_id,l.short_alias,l.qr_value,l.allocation_id FROM hub_scan_labels l
  JOIN hub_purchase_allocations a ON a.id=l.allocation_id WHERE a.order_id=$1 AND l.target_type='ARTICLE' ORDER BY l.allocation_id,l.unit_number`,[ORDER])).rows;
 const boxLabel=(await db.query(`SELECT count(*)::int AS n FROM hub_scan_labels l JOIN hub_physical_units b ON b.id=l.physical_unit_id
  WHERE b.reference=$1 AND l.target_type='COMBOX'`,[BOXREF])).rows[0].n;
 const custody=(await db.query(`SELECT e.event_type,e.from_state::text AS from_state,e.to_state::text AS to_state,e.actor_id
  FROM hub_custody_events e JOIN hub_physical_units b ON b.id=e.physical_unit_id WHERE b.reference=$1 ORDER BY e.created_at,e.id`,[BOXREF])).rows;
 const parcels=(await db.query(`SELECT DISTINCT p.id FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id
  JOIN order_items oi ON oi.id=pi.order_item_id WHERE p.order_id=$1 AND oi.fulfillment_source='IMPORT' AND p.status<>'cancelled' ORDER BY p.id`,[ORDER])).rows;
 const bags=(await db.query("SELECT count(*)::int AS n FROM hub_physical_units WHERE order_id=$1 AND unit_type='HANDLING_UNIT'",[ORDER])).rows[0].n;
 const bagLinks=(await db.query('SELECT count(*)::int AS n FROM hub_box_bags l JOIN hub_physical_units b ON b.id=l.box_unit_id WHERE b.reference=$1',[BOXREF])).rows[0].n;
 return {allocations,direct,box,effective,scans,labels,boxLabel,custody,parcels,bags:Number(bags),bagLinks:Number(bagLinks)};
}
function emptyCreated(s){
 return s.box.length===1&&s.box[0].id===EXISTING.id&&s.box[0].state==='RECEIVED'&&s.box[0].unit_type==='MARKET_PARCEL'&&
 s.box[0].gross_weight_kg==null&&s.direct.length===0&&s.effective.length===0&&s.scans.length===0&&(LABELLED?s.labels.length===1&&s.labels[0].allocation_id===EXISTING.allocation&&s.labels[0].short_alias===LABEL_ALIAS&&/^KQ1_[A-F0-9]{32}$/.test(s.labels[0].qr_value||''):s.labels.length===0)&&
 s.boxLabel===1&&s.bags===0&&s.bagLinks===0&&s.allocations.length===1&&s.allocations[0].allocation_id===EXISTING.allocation&&
 s.allocations[0].receipt_unit_id===EXISTING.unit&&s.allocations[0].quantity===1&&s.allocations[0].receipt_state==='RECEIVED'&&
 s.allocations[0].receipt_removed_at==null&&s.parcels.length===1&&s.parcels[0].id===EXISTING.parcel&&
 s.custody.filter(x=>x.event_type==='STATE_TRANSITION').length===1&&
 s.custody.some(x=>x.event_type==='STATE_TRANSITION'&&x.from_state==null&&x.to_state==='RECEIVED');
}
async function openBoxes(page){
 await humanGoto(page,BASE+'/admin/hub-live?view=execute&market='+MK.code,{waitUntil:'domcontentloaded'});
 const tab=page.getByRole('tab',{name:'Dossiers'});
 await tab.waitFor({state:'visible',timeout:25000});await humanClick(null,tab);
 const details=page.locator('[data-hub-physical-details]');
 await details.waitFor({state:'attached',timeout:25000});
 if(!await details.evaluate(x=>x.open))await humanClick(null,details.locator('summary').first());
 const section=page.locator('[data-supply-boxes]');
 await section.waitFor({state:'visible',timeout:25000});
 return section;
}
const rowFor=(section,page)=>section.locator('tr').filter({has:page.getByText(BOXREF,{exact:true})});
async function gesture(actor,key,endpoint,button,validate){
 const url=BASE+endpoint;let count=0;
 const handler=async route=>{
  const req=route.request();if(req.method()!=='POST')return route.fallback();
  let body;try{body=req.postDataJSON()}catch(_){body=null;}
  if(count===0&&validate(body,req)){count++;return route.continue();}
  actor.blocked.push({method:req.method(),path:new URL(req.url()).pathname});
  return route.abort('blockedbyclient');
 };
 await runtime();
 await actor.page.route(url,handler);
 try{
  await button.waitFor({state:'visible',timeout:20000});
  check(await button.isEnabled(),'G6_KOMBOX_DIRECT_UI_DISABLED_'+key);
  const pending=actor.page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST',{timeout:30000});
  await humanClick(actor.page,button,{timeout:15000});
  const response=await pending,json=await response.json().catch(()=>({}));
  report.events.push({key,http:response.status(),code:json.code||null});save();
  await actor.page.screenshot({path:path.join(OUT,key+'.png')});
  check(count===1&&response.status()>=200&&response.status()<300,'G6_KOMBOX_DIRECT_HTTP_'+key+'_'+response.status()+'_'+(json.code||''));
  check(actor.blocked.length===0,'G6_KOMBOX_DIRECT_UNEXPECTED_UI_WRITE');
  return json;
 }finally{await actor.page.unroute(url,handler);}
}
async function printLabels(actor,link,endpoint,key,expected){
 const match=r=>r.url()===BASE+endpoint&&r.request().method()==='GET';
 const http=V44?actor.ctx.waitForEvent('response',{predicate:match,timeout:30000}):actor.page.waitForResponse(match,{timeout:30000});
 const popup=V44?actor.ctx.waitForEvent('page',{timeout:30000}):actor.page.waitForEvent('popup',{timeout:30000});
 await humanClick(actor.page,link);
 const [preview,response]=await Promise.all([popup,http]);
 try{
  check(response.status()===200,'G6_KOMBOX_DIRECT_PRINT_HTTP_'+key);
  if(V44){await preview.waitForLoadState('domcontentloaded');check(preview.url()===BASE+endpoint,'G6_KOMBOX_V44_PRINT_IDENTITY');}
  await preview.locator('.ticket').first().waitFor({state:'visible',timeout:30000});
  const aliases=await preview.locator('.ticket .alias').allTextContents();
  check(aliases.length===expected.length&&new Set(aliases).size===expected.length&&expected.every(x=>aliases.includes(x)),'G6_KOMBOX_DIRECT_PRINT_ALIAS_MISMATCH_'+key);
  const qr=await preview.locator('.ticket img.qr').evaluateAll(images=>images.map(img=>img.getAttribute('src')));
  check(qr.length===expected.length&&qr.every(s=>typeof s==='string'&&s.startsWith('data:image/png;base64,'))&&new Set(qr).size===expected.length,
   'G6_KOMBOX_DIRECT_PRINT_QR_INVALID_'+key);
  check(!(await preview.locator('body').innerText()).includes(REF),'G6_KOMBOX_DIRECT_PRINT_COMMERCIAL_REFERENCE_EXPOSED_'+key);
  report.events.push({key,http:response.status(),ticket_count:aliases.length});report.hardware_status='HARDWARE_NOT_PROVEN';save();
  return aliases;
 }finally{await preview.close();}
}
// Real native V44 controls only; API reads are independent witnesses.
async function nativeHub(page){
 const response=await humanGoto(page,'/admin',{waitUntil:'domcontentloaded'});
 check(response?.headers()['x-admin-generation']==='v44-r0','G6_KOMBOX_V44_GENERATION');
 const market=page.locator('#market');
 // A single authorized market is implicit in V44; do not reveal or mutate a hidden select.
 const capsResponse=await page.request.get('/api/market-delegation/session/capabilities');
 check(capsResponse.ok(),'G6_KOMBOX_V44_CAPABILITIES_HTTP');
 const caps=await capsResponse.json();
 const scopes=[...new Set((caps.markets||[]).map(x=>x.market_code).filter(x=>x&&x!=='ALL'))];
 check(caps.role==='agent_hub'&&scopes.includes(MK.code)&&caps.destinations?.includes('hub'),'G6_KOMBOX_V44_MARKET_SCOPE');
 // V44_KOMBOX_POST_NAVIGATION
 await page.locator('#v44-r0-curtain').waitFor({state:'detached',timeout:25000});
 await page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]').waitFor({state:'visible',timeout:25000});
 await market.waitFor({state:'attached',timeout:25000});
 if(await market.isVisible()){
   if(await market.inputValue()!==MK.code)await humanSelect(page,market,MK.code);
 }else check(scopes.length===1&&scopes[0]===MK.code,'G6_KOMBOX_V44_IMPLICIT_MARKET_NOT_UNIQUE');
 await humanClick(page,page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]'));
 console.log('[VERT] KOMBOX / EXPEDITION - Mon poste Hub');
 const frame=page.frameLocator('iframe:visible');
 // V44_KOMBOX_KANBAN_CONTROL: the visible label is now Kanban; observe the real board.
 await frame.locator('#app .board').waitFor({state:'visible',timeout:25000});
 console.log('[VERT] KOMBOX / EXPEDITION - Kanban visible');
 return frame;
}
async function dossier(page){
 const r=await page.request.get('/api/hub/dossier?market='+MK.code);
 check(r.ok(),'G6_KOMBOX_V44_DOSSIER_HTTP_'+r.status());
 const d=await r.json();check(Array.isArray(d.boxes)&&Array.isArray(d.fillable),'G6_KOMBOX_V44_DOSSIER_SHAPE');return d;
}
const {manualScan,nativeDossier,nativePack,articleScanPlan}=require('./v44-r1-browser-controls');
async function nativeKombox(actor,plan,onCheckpoint=()=>{}){
 const m06=env.G6_CANONICAL_SCENARIO==='M06',quantity=m06?3:1;
 check(V44&&METHOD==='SCAN'&&plan.length===1&&Number(plan[0].quantity)===quantity&&
  (!m06||(!RESUME&&!LABELLED)),'G6_KOMBOX_V44_SCENARIO_SCAN_PLAN_REQUIRED');
 const page=actor.page,alloc=plan[0],frame=await nativeHub(page);
 const d=await dossier(page),matches=d.fillable.filter(x=>x.allocation_id===alloc.allocation_id&&x.purchase_order_id===PO&&x.from_unit_id===alloc.receipt_unit_id);
 check(matches.length===1&&Number(matches[0].quantity)===quantity,'G6_KOMBOX_V44_ALLOCATION_API_PG_MISMATCH');
 const f=matches[0],rail=f.effective_transport_rail,mode={SEA_STANDARD:'SEA',AIR_EXPRESS:'AIR'}[rail],relay=f.relais_code;
 check(rail===effectiveRail(f.requested_transport_rail),'G6_KOMBOX_V44_EFFECTIVE_RAIL_MISMATCH');
 check(!!mode&&/^[A-Z0-9_-]+$/i.test(relay||''),'G6_KOMBOX_V44_WORKSHOP_NOT_PROJECTED');
 check(!LABELLED||Number(f.issued_label_count)===1,'G6_KOMBOX_V44_RESUME_LABEL_API_COUNT');
 const group=[MK.code,relay,mode].join('|');
 const board=await page.request.get('/api/hub/board?view=po');
 check(board.ok(),'G6_KOMBOX_V44_BOARD_HTTP');
 const pos=(await board.json()).purchase_orders.filter(x=>x.id===PO&&x.market===MK.code);
 check(pos.length===1&&/^[A-Za-z0-9_.:-]+$/.test(pos[0].reference),'G6_KOMBOX_V44_PO_ID');
 const poRef=pos[0].reference;
 console.log('[RUNNING] KOMBOX - atelier '+group+' / '+poRef);
 await nativePack(frame,page,group);
 console.log('[VERT] KOMBOX - atelier exact ouvert, creation disponible');
 let created;
 if(RESUME){
  const found=d.boxes.filter(x=>x.unit_id===EXISTING.id||x.reference===EXISTING.reference);
  check(relay==='IT01'&&rail==='SEA_STANDARD'&&found.length===1&&found[0].unit_id===EXISTING.id&&found[0].reference===EXISTING.reference&&
   found[0].state==='RECEIVED'&&found[0].shipment_ref==null&&found[0].gross_weight_kg==null&&Array.isArray(found[0].contents)&&
   found[0].contents.length===0&&found[0].workshop?.relay===relay&&found[0].workshop?.rail===rail&&emptyCreated(await readState()),'G6_KOMBOX_V44_RESUME_API_PG_INVALID');
  created={id:EXISTING.id,reference:EXISTING.reference};
  report.imported_creation={run:47543273753,artifact:15942542358,box_id:created.id,box_ref:created.reference,http:201,api_pg_reconciled:true};save();
 }else{
  const createdResponse=await gesture(actor,'create-combox',API+'/boxes',frame.locator('[data-do="new-box"]'),
   (b,req)=>Object.keys(b||{}).length===1&&b.workshop?.relay===relay&&b.workshop?.rail===rail&&!!req.headers()['idempotency-key']);
  created=createdResponse.physical_unit;
  check(UUID.test(created?.id||'')&&/^[A-Za-z0-9_.:-]{3,128}$/.test(created?.reference||'')&&!d.boxes.some(x=>x.unit_id===created.id||x.reference===created.reference),'G6_KOMBOX_V44_CREATE_IDENTITY');
 }
 BOXREF=created.reference;report.box_ref=BOXREF;report.box_id=created.id;report.ui_generation='v44-r0';report.workshop={relay,rail};save();onCheckpoint({box_id:created.id,box_reference:BOXREF,ui_generation:'v44-r0',phase:'CREATED'});
 const actual=await readState(),afterCreate=await dossier(page);
 check(actual.box.length===1&&actual.box[0].id===created.id&&actual.box[0].unit_type==='MARKET_PARCEL'&&actual.direct.length===0&&actual.bags===0&&
   afterCreate.boxes.filter(x=>x.unit_id===created.id&&x.reference===BOXREF).length===1,'G6_KOMBOX_V44_CREATE_READBACK');
 const boxLabels=(await db.query("SELECT short_alias,qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[created.id])).rows;
 check(boxLabels.length===1&&/^KQ1_[A-F0-9]{32}$/.test(boxLabels[0].qr_value||''),'G6_KOMBOX_V44_CREATION_QR');
 const boxQr=boxLabels[0].qr_value;
 let scans;
 if(LABELLED){
  // The immutable run proved both prints and the only label issue.
  // Never navigate back to a PO which has left the board after labelling.
  const fresh=await readState();
  check(emptyCreated(fresh),'G6_KOMBOX_V44_LABELLED_STATE_DRIFT');
  scans=articleScanPlan({quantity,allocationId:alloc.allocation_id,aliases:[LABEL_ALIAS],labels:fresh.labels});
  report.imported_label={run:47558103265,artifact:15948821146,allocation_id:alloc.allocation_id,http:201,print_http:200,api_pg_reconciled:true};save();
 }else{
 // V44_KOMBOX_PRINT_CONTEXTUAL_ACTOR: print the exact existing box directly in its workshop.
 console.log('[RUNNING] KOMBOX - ouverture atelier pour etiquette '+created.reference);
 const printDiag=async label=>{
  const info=await frame.locator('#app').evaluate((app,id)=>{
   const shown=n=>!!(n&&n.getClientRects().length);
   return {dossier:app.dataset.v44HubDossier||null,view:app.dataset.v44MockView||null,
    board:shown(app.querySelector('.board')),cards:app.querySelectorAll('.workspace-box').length,
    exactPrint:[...app.querySelectorAll('[data-v44-print-kombox]')].filter(n=>n.dataset.v44PrintKombox===id).map(n=>({visible:shown(n),disabled:n.disabled})),
    controls:[...app.querySelectorAll('[data-v44-hub-dossier-tasks] button')].map(n=>({task:n.dataset.hubTask,active:n.getAttribute('aria-pressed')}))};
  },created.id).catch(()=>({frameUnavailable:true}));
  console.log('[DIAG KOMBOX '+label+'] '+JSON.stringify(info));
 };
 try{
  await nativePack(frame,page,group);
  await printDiag('ATELIER');
  const print=frame.locator('[data-v44-print-kombox='+JSON.stringify(created.id)+']');
  await print.first().waitFor({state:'attached',timeout:12000});
  if(!await print.first().isVisible()){
   const details=frame.locator('details:not([open])').filter({has:print});
   for(let i=0;i<4&&await details.count();i++){
    const disclosure=details.first();
    const summary=disclosure.locator(':scope > summary');
    if(await summary.count()!==1||!await summary.isVisible())break;
    await humanClick(page,summary);
   }
  }
  const visiblePrint=frame.locator('[data-v44-print-kombox='+JSON.stringify(created.id)+']:visible');
  await visiblePrint.first().waitFor({state:'visible',timeout:12000});
  check(await visiblePrint.count()===1,'G6_KOMBOX_CONTEXTUAL_PRINT_AMBIGUOUS');
  console.log('[VERT] KOMBOX - impression sur le dossier exact');
  await printLabels(actor,visiblePrint,API+'/labels/boxes/'+created.id+'/print','print-combox-at-creation',[boxLabels[0].short_alias]);
  console.log('[VERT] KOMBOX - etiquette serveur et QR verifies');
 }catch(e){await printDiag('ECHEC');throw e;}
 // The article labels belong to the purchase dossier, not the general print register.
 await humanClick(page,page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]'));
 await frame.locator('#app .board').waitFor({state:'visible',timeout:25000});
 console.log('[VERT] KOMBOX - retour Kanban pour etiquettes articles');
 const card=frame.locator('#app .board .ticket[data-do="open"][data-id='+JSON.stringify(poRef)+']');
 await card.waitFor({state:'visible',timeout:20000});check(await card.count()===1,'G6_KOMBOX_V44_PO_CARD_AMBIGUOUS');
 await humanClick(page,card);
  const row=frame.locator('[data-c10="article-issue"][data-allocation='+JSON.stringify(alloc.allocation_id)+']');
  // The new PO dossier shows one task at a time; make the label task visible.
  const labelTask=frame.locator('[data-v44-hub-dossier-tasks] [data-hub-task="labels"]');
  if(!await row.isVisible()){
   await labelTask.waitFor({state:'visible',timeout:15000});
   check(await labelTask.count()===1,'G6_KOMBOX_PO_LABEL_TASK_AMBIGUOUS');
   await humanClick(page,labelTask);
  }
  await row.waitFor({state:'visible',timeout:20000});
  console.log('[VERT] KOMBOX - tache etiquetage PO ouverte');
  const issued=await gesture(actor,'issue-article-labels-'+alloc.allocation_id.slice(0,8),API+'/labels/articles/'+alloc.allocation_id+'/issue',row,b=>b&&Object.keys(b).length===0);
  const aliases=(issued.labels||[]).map(x=>x.alias);
  check(issued.type==='ARTICLE'&&issued.count===quantity,'G6_KOMBOX_V44_ARTICLE_LABEL_COUNT');
  scans=articleScanPlan({quantity,allocationId:alloc.allocation_id,aliases,labels:(await readState()).labels});
  const articlePrint=frame.locator('[data-c10="article-print"][data-allocation='+JSON.stringify(alloc.allocation_id)+']');
  if(!await articlePrint.isVisible()&&await labelTask.isVisible())await humanClick(page,labelTask);
  await articlePrint.waitFor({state:'visible',timeout:20000});
  await printLabels(actor,articlePrint,API+'/labels/articles/'+alloc.allocation_id+'/print?format=thermal','print-article-labels-'+alloc.allocation_id.slice(0,8),aliases);
  console.log('[VERT] KOMBOX - trois etiquettes articles verifiees');
 }
 report.fill_checkpoints=[];onCheckpoint({phase:'LABELS_PRINTED',quantity});
 await nativePack(frame,page,group);
 for(const [index,scan] of scans.entries()){
  await manualScan(frame,page);
  await humanFill(page,frame.locator('#boxScan'),boxQr);
  await humanClick(page,frame.locator('[data-do="identify-box"]'));
  await frame.locator('#toast').filter({hasText:'KOMBOX reconnue'}).waitFor({state:'visible',timeout:15000});
  await manualScan(frame,page,'#unitScan');
  await humanFill(page,frame.locator('#unitScan'),scan.qr);
  const fillButton=frame.locator('[data-do="scan-unit"][data-id='+JSON.stringify(BOXREF)+']');
  check(await fillButton.count()===1,'G6_KOMBOX_V44_FILL_CONTROL_AMBIGUOUS');
  await gesture(actor,'fill-combox-'+(index+1),API+'/boxes/'+created.id+'/fill',fillButton,
    b=>b?.from_unit_id===alloc.receipt_unit_id&&b.allocation_id===alloc.allocation_id&&Number(b.quantity)===1&&b.box_reference_scan===boxQr&&b.evidence_method==='SCAN'&&b.evidence_code===scan.qr&&Object.keys(b).length===6);
  const filled=await readState(),filledApi=await dossier(page),count=index+1;
  const box=filledApi.boxes.filter(x=>x.unit_id===created.id&&x.reference===BOXREF);
  const expected=scans.slice(0,count).map(x=>x.label_id);
  check(filled.direct.length===count&&filled.direct.every(x=>x.box_id===created.id&&x.allocation_id===alloc.allocation_id&&x.operation_type==='REPACK'&&x.evidence_method==='SCAN'&&Number(x.quantity)===1)&&
   filled.scans.length===count&&new Set(filled.scans.map(x=>x.label_id)).size===count&&filled.scans.every(x=>expected.includes(x.label_id)&&x.allocation_id===alloc.allocation_id&&x.box_unit_id===created.id)&&
   filled.bags===0&&filled.bagLinks===0&&box.length===1&&(box[0].contents||[]).filter(c=>c.allocation_id===alloc.allocation_id).reduce((sum,c)=>sum+Number(c.qty),0)===count&&
   (count!==quantity||filled.allocations.every(a=>a.receipt_state==='SUPERSEDED'&&!!a.receipt_removed_at)),'G6_KOMBOX_V44_FILL_READBACK');
  const current=filled.scans.find(x=>x.label_id===scan.label_id);
  const previous=new Set(report.fill_checkpoints.map(x=>x.placement_id));
  const placements=filled.direct.filter(x=>!previous.has(x.placement_id));
  check(placements.length===1,'G6_KOMBOX_V44_NEW_PLACEMENT_NOT_UNIQUE');
  report.fill_checkpoint={box_id:created.id,allocation_id:alloc.allocation_id,placement_id:placements[0].placement_id,label_id:current.label_id,api_pg_reconciled:true};
  report.fill_checkpoints.push(report.fill_checkpoint);save();
  onCheckpoint({phase:'ARTICLE_SCANNED',scanned:count,quantity,checkpoint:report.fill_checkpoint});
  await frame.locator('#toast').filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:20000});
 }
 await manualScan(frame,page);
 await humanFill(page,frame.locator('#boxScan'),boxQr);
 await humanClick(page,frame.locator('[data-do="identify-box"]'));
 await frame.locator('#toast').filter({hasText:'KOMBOX reconnue'}).waitFor({state:'visible',timeout:15000});
 await humanFill(page,frame.locator('#weight'),WEIGHT_KG);
 await humanCheck(page,frame.locator('#sealChecked'));
 const sealButton=frame.locator('[data-do="seal"][data-id='+JSON.stringify(BOXREF)+']');
 check(await sealButton.count()===1,'G6_KOMBOX_V44_SEAL_CONTROL_AMBIGUOUS');
 const closed=await gesture(actor,'close-combox',API+'/boxes/'+created.id+'/close',sealButton,
  b=>b?.box_reference_scan===boxQr&&Number(b.weight_kg)===Number(WEIGHT_KG)&&Object.keys(b).length===2);
 check(closed.state==='PACKED','G6_KOMBOX_V44_CLOSE_RESPONSE');
 const closedApi=await dossier(page);
 check(closedApi.boxes.filter(x=>x.unit_id===created.id&&x.reference===BOXREF&&x.state==='PACKED'&&Number(x.gross_weight_kg)===Number(WEIGHT_KG)).length===1,'G6_KOMBOX_V44_CLOSE_READBACK');
 report.api_readback={box_id:created.id,box_ref:BOXREF,allocation_id:alloc.allocation_id,state:'PACKED'};save();
 onCheckpoint({phase:'PACKED',box_id:created.id,box_reference:BOXREF,ui_generation:'v44-r0'});
 return {box_id:created.id,box_reference:BOXREF,ui_generation:'v44-r0',events:report.events,fill_checkpoints:report.fill_checkpoints};
}
async function main(){
 let browser;
 try{
  save();
  check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
   env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&
   env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&
   env.STAGING_BASE_URL==='https://komerce-backend-production.up.railway.app'&&
   env.G6_CANONICAL_PHASE==='HUB_KOMBOX_DIRECT'&&['M01','M03'].includes(env.G6_CANONICAL_SCENARIO)&&
   env.G6_TARGET_MARKET===MK.code&&env.G6_DYNAMIC_FRESH_ORDER==='1'&&UUID.test(ORDER||'')&&UUID.test(PO||'')&&
   /^[A-Z0-9][A-Z0-9-]{5,63}$/.test(REF||'')&&SHA.test(env.E2E_EXPECTED_DEPLOY_SHA||'')&&
   !!env.G6_CANONICAL_DB_FINGERPRINT&&!!env.DATABASE_URL,'G6_KOMBOX_DIRECT_OWNER_STAGING_GUARD');
  const target=await confirmTarget({db,env});
  check(target.confirmed&&target.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_KOMBOX_DIRECT_DB_TARGET_MISMATCH');
  report.db_fingerprint=target.fingerprint;report.sha=await runtime();
  check(!LABELLED||RESUME,'G6_KOMBOX_V44_LABELLED_SCOPE');
  if(RESUME){
   check(V44&&ORDER===EXISTING.order&&PO===EXISTING.po&&REF==='KZSJS56'&&target.fingerprint===EXISTING.db&&
    env.G6_CANONICAL_BOX_ID===EXISTING.id&&env.G6_CANONICAL_BOX_REF===EXISTING.reference,'G6_KOMBOX_V44_RESUME_SCOPE');
   BOXREF=EXISTING.reference;report.box_ref=BOXREF;report.box_id=EXISTING.id;save();
  }
  const before=await readState();
  check(before.allocations.length>=1&&before.allocations.every(a=>a.receipt_state==='RECEIVED'&&a.receipt_removed_at==null&&a.quantity>=1)&&
   (RESUME?emptyCreated(before):before.box.length===0)&&before.direct.length===0&&before.bags===0&&before.parcels.length===1&&UUID.test(before.parcels[0].id),
   'G6_KOMBOX_DIRECT_PRECONDITION_INVALID');
  check(env.G6_CANONICAL_SCENARIO!=='M03'||before.allocations.length>=3,'G6_KOMBOX_DIRECT_M03_ALLOCATIONS_BELOW_3');
  const plan=before.allocations,totalUnits=plan.reduce((n,a)=>n+a.quantity,0);
  report.parcel_id=before.parcels[0].id;report.allocation_ids=plan.map(a=>a.allocation_id);report.allocation_id=plan[0].allocation_id;
  report.before={allocations:plan.length,units:totalUnits,bags:before.bags,read_only:true};save();
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  const actor=await login(browser,'E2E_AGENT_HUB_',{readOnly:true});
  try{
   if(V44){await nativeKombox(actor,plan);}else{
   let section=await openBoxes(actor.page);
   await humanFill(null,section.getByRole('textbox',{name:'Référence de la nouvelle COMBOX'}),BOXREF);
   await gesture(actor,'create-combox',API+'/boxes',section.locator('[data-workspace-action="create-box"]'),
    (b,req)=>b&&Object.keys(b).length===1&&b.reference===BOXREF&&!!req.headers()['idempotency-key']);
   const created=await readState();
   check(created.box.length===1&&created.box[0].unit_type==='MARKET_PARCEL'&&created.direct.length===0&&created.bags===0&&
    created.allocations.every(a=>a.receipt_state==='RECEIVED'&&a.receipt_removed_at==null),'G6_KOMBOX_DIRECT_CREATE_PG_INVALID');
   const boxId=created.box[0].id;check(UUID.test(boxId),'G6_KOMBOX_DIRECT_CREATED_UNIT_MISSING');
   report.box_id=boxId;save();
   // Le QR de la KOMBOX existe dès la création : impression avant tout remplissage.
   section=await openBoxes(actor.page);
   const boxAliases=(await db.query("SELECT short_alias FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[boxId])).rows.map(x=>x.short_alias);
   check(boxAliases.length===1,'G6_KOMBOX_DIRECT_BOX_QR_NOT_AT_CREATION');
   const boxPrint=rowFor(section,actor.page).locator('[data-hub-print-box]').first();
   await boxPrint.waitFor({state:'visible',timeout:25000});
   const earlyBoxAlias=await printLabels(actor,boxPrint,API+'/labels/boxes/'+boxId+'/print?format=thermal','print-combox-at-creation',boxAliases);
   check(earlyBoxAlias.length===1,'G6_KOMBOX_DIRECT_BOX_QR_NOT_AT_CREATION');
   const issuedAliases={};let sequence=0;
   for(const alloc of plan){
    section=await openBoxes(actor.page);
    const articleBase=API+'/labels/articles/'+alloc.allocation_id;
    const labelRow=section.locator('[data-hub-label-printing] .kmc-workspace-receive-footer').filter({
     has:actor.page.locator('a[href="'+articleBase+'/print?format=thermal"]')});
    await labelRow.waitFor({state:'visible',timeout:25000});
    const issued=await gesture(actor,'issue-article-labels-'+alloc.allocation_id.slice(0,8),articleBase+'/issue',
     labelRow.locator('[data-workspace-action="issue-article-labels"]'),b=>b&&Object.keys(b).length===0);
    const aliases=(issued.labels||[]).map(x=>x.alias);
    check(issued.type==='ARTICLE'&&issued.count===alloc.quantity&&aliases.length===alloc.quantity&&new Set(aliases).size===alloc.quantity,'G6_KOMBOX_DIRECT_ARTICLE_LABEL_COUNT');
    await printLabels(actor,labelRow.locator('[data-hub-print-article]'),articleBase+'/print?format=thermal','print-article-labels-'+alloc.allocation_id.slice(0,8),aliases);
    issuedAliases[alloc.allocation_id]=aliases;
   }
   for(const alloc of plan){
    for(const [index,alias] of issuedAliases[alloc.allocation_id].entries()){
     section=await openBoxes(actor.page);const row=rowFor(section,actor.page);
     await row.waitFor({state:'visible',timeout:25000});
     await humanFill(null,row.locator('[data-hub-box-scan]'),BOXREF);
     const item=row.getByRole('combobox',{name:'Article réceptionné à placer dans '+BOXREF});
     await item.waitFor({state:'visible',timeout:15000});
     const matches=[];for(const opt of await item.locator('option').all()){
      if(((await opt.textContent())||'').includes(alloc.receipt_reference))matches.push(await opt.getAttribute('value'));
     }
     check(matches.length===1,'G6_KOMBOX_DIRECT_FILLABLE_UNIT_NOT_UNIQUE');
     await humanSelect(null,item,matches[0]);
     await humanSelect(null,row.getByRole('combobox',{name:'Mode de preuve du scan article dans '+BOXREF}),METHOD);
     const qr=(await readState()).labels.find(l=>l.short_alias===alias&&l.allocation_id===alloc.allocation_id)?.qr_value;
     check(/^KQ1_[A-F0-9]{32}$/.test(qr||''),'G6_KOMBOX_DIRECT_LABEL_QR_MISSING');
     const typed=METHOD==='SCAN'?qr:alias;
     await humanFill(null,row.getByRole('textbox',{name:'Code physique de l’article à placer dans '+BOXREF}),typed);
     if(METHOD==='MANUAL')await humanFill(null,row.getByRole('textbox',{name:'Preuve du constat manuel pour '+BOXREF}),PROOF);
     await humanFill(null,row.getByRole('spinbutton',{name:'Quantité de cet article à placer dans '+BOXREF}),'1');
     sequence++;
     await gesture(actor,'fill-combox-'+sequence,API+'/boxes/'+boxId+'/fill',row.locator('[data-workspace-action="fill-box"]'),
      b=>b&&b.from_unit_id===alloc.receipt_unit_id&&b.allocation_id===alloc.allocation_id&&Number(b.quantity)===1&&
       b.box_reference_scan===BOXREF&&b.evidence_method===METHOD&&b.evidence_code===typed&&
       (METHOD==='MANUAL'?b.evidence_ref===PROOF&&Object.keys(b).length===7:Object.keys(b).length===6));
     const now=await readState();
     check(now.direct.length===sequence&&now.scans.length===sequence&&now.bags===0&&now.bagLinks===0&&
      now.direct.every(x=>x.box_id===boxId&&x.operation_type==='REPACK'&&x.evidence_method===METHOD&&Number(x.quantity)===1)&&
      now.direct.filter(x=>x.allocation_id===alloc.allocation_id).length===index+1,'G6_KOMBOX_DIRECT_FILL_PG_INVALID');
    }
   }
   const filled=await readState();
   check(filled.allocations.every(a=>a.receipt_state==='SUPERSEDED'&&!!a.receipt_removed_at)&&
    new Set(filled.scans.map(x=>x.label_id)).size===totalUnits,'G6_KOMBOX_DIRECT_SOURCE_PG_INVALID');
   section=await openBoxes(actor.page);const closeRow=rowFor(section,actor.page);
   await closeRow.waitFor({state:'visible',timeout:25000});
   await humanFill(null,closeRow.locator('[data-hub-box-scan]'),BOXREF);
   await humanFill(null,closeRow.locator('[data-hub-box-weight]'),WEIGHT_KG);
   await humanCheck(null,closeRow.locator('[data-hub-box-physical-control]'));
   const closed=await gesture(actor,'close-combox',API+'/boxes/'+boxId+'/close',closeRow.locator('[data-workspace-action="close-box"]'),
    b=>b&&b.box_reference_scan===BOXREF&&Number(b.weight_kg)===Number(WEIGHT_KG)&&Object.keys(b).length===2);
   check(closed.state==='PACKED','G6_KOMBOX_DIRECT_CLOSE_RESPONSE_INVALID');
   }
  }finally{await actor.ctx.close();}
  await runtime();
  const after=await readState();
  const steps=['IDENTIFIED','QUALITY_CHECKED','LOCATED','ALLOCATED','PICKED','PACKED'];
  const transitions=after.custody.filter(e=>e.event_type==='STATE_TRANSITION').map(e=>[e.from_state,e.to_state]);
  check(after.box[0].state==='PACKED'&&Number(after.box[0].gross_weight_kg)===Number(WEIGHT_KG)&&after.direct.length===totalUnits&&
   after.effective.length===totalUnits&&after.effective.every(e=>e.bag_unit_id===null&&e.box_unit_id===report.box_id)&&
   after.bags===0&&after.bagLinks===0&&after.parcels.length===1&&after.parcels[0].id===report.parcel_id&&
   steps.every((s,i)=>transitions.some(t=>t[0]===(i===0?'RECEIVED':steps[i-1])&&t[1]===s)),'G6_KOMBOX_DIRECT_POSTGRES_CUSTODY_INVALID');
  report.after={box_id:report.box_id,state:after.box[0].state,gross_weight_kg:Number(after.box[0].gross_weight_kg),units:after.direct.length,
   allocations:plan.length,label_scan_count:after.scans.length,bags:after.bags,custody_transitions:transitions,read_only:true};
  report.direct_combox_certified=true;report.verdict='G6_HUB_KOMBOX_DIRECT_CHROMIUM_PG_PASS';report.next_stage='HUB_SHIPMENT';save();
 }catch(e){report.error=fullError(e);report.verdict='BLOCKED';process.exitCode=2;}
 finally{save();if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});
  await db.pool.end().catch(()=>{});console.log(JSON.stringify({verdict:report.verdict,error:report.error||null,reference:REF||null,box_reference:BOXREF}));}
}
if(require.main===module)main();
module.exports={main,readState,nativeHub,dossier,manualScan,nativePack,nativeDossier,nativeKombox};
