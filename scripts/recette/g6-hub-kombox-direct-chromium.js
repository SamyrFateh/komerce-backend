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
const {login}=require('./g6-hub-commitment-chromium');
const {marketProfile}=require('./canonical/market-profile');
const {observe,fullError}=require('./canonical/observability');
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck}=require('./canonical/actors/human-gestures');
const env=process.env,MK=marketProfile(process.env),BASE=env.STAGING_BASE_URL;
const ORDER=env.G6_CANONICAL_ORDER_ID,PO=env.G6_CANONICAL_PO_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE;
const OUT=path.resolve('test-results/g6-hub-kombox-direct');
const API='/api/admin/workspaces/operations/market/'+MK.code;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,SHA=/^[a-f0-9]{40}$/i;
const BOXREF='G6-KOMBOX-'+String(REF||'').replace(/[^A-Z0-9-]/g,'-');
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
 const labels=(await db.query(`SELECT l.short_alias,l.qr_value,l.allocation_id FROM hub_scan_labels l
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
  await humanClick(null,button,{timeout:15000});
  const response=await pending,json=await response.json().catch(()=>({}));
  report.events.push({key,http:response.status(),code:json.code||null});save();
  await actor.page.screenshot({path:path.join(OUT,key+'.png')});
  check(count===1&&response.status()>=200&&response.status()<300,'G6_KOMBOX_DIRECT_HTTP_'+key+'_'+response.status()+'_'+(json.code||''));
  check(actor.blocked.length===0,'G6_KOMBOX_DIRECT_UNEXPECTED_UI_WRITE');
  return json;
 }finally{await actor.page.unroute(url,handler);}
}
async function printLabels(actor,link,endpoint,key,expected){
 const http=actor.page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='GET',{timeout:30000});
 const popup=actor.page.waitForEvent('popup',{timeout:30000});
 await humanClick(null,link);
 const [preview,response]=await Promise.all([popup,http]);
 try{
  check(response.status()===200,'G6_KOMBOX_DIRECT_PRINT_HTTP_'+key);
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
  const before=await readState();
  check(before.allocations.length>=1&&before.allocations.every(a=>a.receipt_state==='RECEIVED'&&a.receipt_removed_at==null&&a.quantity>=1)&&
   before.box.length===0&&before.direct.length===0&&before.bags===0&&before.parcels.length===1&&UUID.test(before.parcels[0].id),
   'G6_KOMBOX_DIRECT_PRECONDITION_INVALID');
  check(env.G6_CANONICAL_SCENARIO!=='M03'||before.allocations.length>=3,'G6_KOMBOX_DIRECT_M03_ALLOCATIONS_BELOW_3');
  const plan=before.allocations,totalUnits=plan.reduce((n,a)=>n+a.quantity,0);
  report.parcel_id=before.parcels[0].id;report.allocation_ids=plan.map(a=>a.allocation_id);report.allocation_id=plan[0].allocation_id;
  report.before={allocations:plan.length,units:totalUnits,bags:before.bags,read_only:true};save();
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  const actor=await login(browser,'E2E_AGENT_HUB_',{readOnly:true});
  try{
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
module.exports={main,readState};
