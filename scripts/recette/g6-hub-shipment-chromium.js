#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role g6-canonical-shipment-handover-chromium
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Open and hand over the exact packed M01 KOM-BOX via guarded Chromium, simulated staging only.
 * @impact-areas hub, logistics, staging-only
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {checkM06UnitScanCustody,checkM06UnitScanLineage}=require('./canonical/m06-unit-scan-custody');
const {login}=require('./g6-hub-commitment-chromium');
const env=process.env;
const M06=env.G6_CANONICAL_SCENARIO==='M06';
// V35 : tout parcours dynamique M01/M03 remplit la KOMBOX directement (HUB_KOMBOX_DIRECT), sans sac ni lien sac-KOMBOX.
const DIRECT=!M06&&env.G6_DYNAMIC_FRESH_ORDER==='1';
const OUT=path.resolve('test-results/g6-hub-shipment');
const {observe,fullError}=require("./canonical/observability");let OBS=null;
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck,humanPress}=require('./canonical/actors/human-gestures');
const ORDER=env.G6_CANONICAL_ORDER_ID,PO=env.G6_CANONICAL_PO_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE;
const BAG=env.G6_CANONICAL_BAG_ID,BAGREF=env.G6_CANONICAL_BAG_REF,PARCEL=env.G6_CANONICAL_PARCEL_ID;
const ALLOCATION=env.G6_CANONICAL_ALLOCATION_ID;
// Multi-PO (M03) : un seul sac consolidé / KOM-BOX / colis / expédition, N lignes ; défauts = chemin historique.
const SC=require('./canonical/multi-po').importScope(env,{po:PO,allocation:ALLOCATION});
const sameSet=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const placementIdsOf=s=>s.placement.map(p=>p.placement_id);
const V44=env.G6_V44_R1_ONLY==='1'&&MK.code==='KM'&&(DIRECT&&env.G6_CANONICAL_SCENARIO==='M01'||M06&&env.G6_DYNAMIC_FRESH_ORDER==='1');
const BOXREF=V44?env.G6_CANONICAL_BOX_REF:M06?'G6-M06-COMBOX-'+REF:DIRECT?'G6-KOMBOX-'+REF:'KOM-BOX-SIM-STAGING-'+REF;
const BOX=env.G6_CANONICAL_BOX_ID;
let SHIPMENT=M06?'G6-M06-EXP-'+REF:'SIM-STAGING-EXP-'+REF;
const HANDOVER_PROOF='[SIMULATED / STAGING ONLY] G6-M01-REMISE-TRANSITAIRE-'+REF;
const FORWARDER='SIMULATED-STAGING-TRANSITAIRE-'+REF;
const PROOF='[SIMULATED / STAGING ONLY] G6-M01-KOM-BOX-'+REF;
const API='/api/admin/workspaces/operations/market/'+MK.code;
const report={schema:'komerce-g6-hub-shipment/1',reference:REF,order_id:ORDER,po_id:PO,bag_id:BAG,bag_ref:BAGREF,
 parcel_id:PARCEL,allocation_id:ALLOCATION,box_ref:BOXREF,box_id:BOX,shipment_ref:SHIPMENT,scenario_id:M06?'M06':'M01',market:MK.code,
 provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',events:[],external_supplier_calls:0,external_payment_executed:false};
function save(){fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');}
function check(ok,code){if(!ok)throw Error(code);}
async function runtime(){
 const r=await fetch(env.STAGING_BASE_URL+'/health/version',{redirect:'error'});
 check(r.status===200,'G6_BOX_HEALTH_HTTP_'+r.status);
 const sha=(await r.json()).commit;
 check(sha===env.E2E_EXPECTED_DEPLOY_SHA&&/^[a-f0-9]{40}$/.test(sha),'G6_BOX_RUNTIME_SHA_DRIFT');
 return sha;
}
async function readback(){
 const order=(await db.query(
  "SELECT o.id,o.reference,o.simulation_scope,o.payment_status::text payment_status,po.status::text po_status,"
  +"po.sent_note,(SELECT COUNT(*)::int FROM purchase_order_authorizations x WHERE x.purchase_order_id=po.id AND x.authorization_type='supplier_payment') payment_authorizations "
  +"FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN purchase_lines pl ON pl.order_item_id=oi.id "
  +"JOIN purchase_orders po ON po.id=pl.purchase_order_id WHERE o.id=$1 AND po.id=ANY($2::uuid[]) AND pl.cancelled_at IS NULL",[ORDER,SC.pos])).rows;
 const bag=(await db.query("SELECT id,reference,order_id,state::text state,unit_type::text unit_type,bag_plan FROM hub_physical_units WHERE order_id=$1 AND unit_type='HANDLING_UNIT'",[ORDER])).rows;
 const placement=(await db.query(
  "SELECT p.id placement_id,p.allocation_id,p.physical_unit_id,p.quantity,p.operation_type,p.evidence_method,p.evidence_ref,p.created_by "
  +"FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id "
  +"WHERE a.order_id=$1 AND p.removed_at IS NULL",[ORDER])).rows;
 const parcels=(await db.query(
  "SELECT DISTINCT p.id,p.reference,p.status::text status FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id JOIN order_items oi ON oi.id=pi.order_item_id "
  +"WHERE p.order_id=$1 AND oi.order_id=$1 AND oi.fulfillment_source='IMPORT' AND p.status<>'cancelled' ORDER BY p.id",[ORDER])).rows;
 const box=(await db.query('SELECT id,reference,state::text state,unit_type::text unit_type,market_id,order_id FROM hub_physical_units WHERE reference=$1',[BOXREF])).rows;
 const links=(await db.query(
  'SELECT l.bag_unit_id,l.box_unit_id,l.parcel_id,l.linked_by,l.evidence_method,l.evidence_ref,l.bag_reference_scan,l.box_reference_scan '
  +'FROM hub_box_bags l JOIN hub_physical_units u ON u.id=l.bag_unit_id JOIN hub_physical_units b ON b.id=l.box_unit_id '
  +'WHERE u.order_id=$1 OR b.reference=$2',[ORDER,BOXREF])).rows;
 const effective=(await db.query(
  'SELECT p.placement_id,p.box_unit_id,p.bag_unit_id,p.allocation_id,p.quantity FROM hub_box_effective_placements p '
  +'JOIN hub_physical_units b ON b.id=p.box_unit_id WHERE b.reference=$1',[BOXREF])).rows;
 const custody=(await db.query(
  'SELECT e.event_type,e.from_state,e.to_state,e.actor_id,e.details FROM hub_custody_events e '
  +'JOIN hub_physical_units b ON b.id=e.physical_unit_id WHERE b.reference=$1 ORDER BY e.created_at,e.id',[BOXREF])).rows;
 const shipments=(await db.query(
  'SELECT s.id,s.reference,s.stage,s.hub_draft,s.forwarder_name,s.transport_mode,s.market_id FROM international_shipments s WHERE s.reference=$1 OR EXISTS (SELECT 1 FROM international_shipment_hub_units h WHERE h.shipment_id=s.id AND h.physical_unit_id=$2)',[SHIPMENT,BOX])).rows;
 const shipmentLinks=(await db.query(
  'SELECT h.shipment_id,h.physical_unit_id,u.reference FROM international_shipment_hub_units h JOIN hub_physical_units u ON u.id=h.physical_unit_id JOIN international_shipments s ON s.id=h.shipment_id WHERE s.reference=$1 OR h.physical_unit_id=$2',[SHIPMENT,BOX])).rows;
 const shipmentEvents=(await db.query(
  'SELECT e.event_type,e.from_stage,e.to_stage,e.proof_ref,e.actor_id,e.payload FROM international_shipment_events e JOIN international_shipments s ON s.id=e.shipment_id WHERE s.reference=$1 ORDER BY e.occurred_at,e.id',[SHIPMENT])).rows;
 const parcelItems=(await db.query('SELECT id,order_item_id,quantity,qty_shipped FROM parcel_items WHERE parcel_id=$1 ORDER BY id',[PARCEL])).rows;
 const parcelEvents=(await db.query("SELECT event_type,actor_id,metadata FROM parcel_events WHERE parcel_id=$1 AND event_type='shipped' ORDER BY id",[PARCEL])).rows;
 return {order,bag,placement,parcels,box,links,effective,custody,shipments,shipmentLinks,shipmentEvents,parcelItems,parcelEvents};
}
function checkBase(s){
 if(M06){
  // M06 puts the physical allocation directly in its COMBOX: there is no
  // customer bag or hub_box_bags link. Never synthesize one for the oracle.
  check(s.order.length===1&&s.order[0].id===ORDER&&s.order[0].reference===REF&&
   s.order[0].simulation_scope==='G6-BUYER'&&s.order[0].payment_status==='paid'&&
   s.order[0].po_status==='hub_received'&&Number(s.order[0].payment_authorizations)===1,
   'G6_M06_BOX_ORDER_SCOPE_INVALID');
  check(s.bag.length===0&&SC.items===1&&SC.units===3&&
   s.parcels.length===1&&s.parcels[0].id===PARCEL,
   'G6_M06_DIRECT_BOX_CUSTODY_INVALID');
  // Article labels are scanned one by one: 3 distinct placement rows × 1 unit.
  // No legacy aggregate MANUAL placement may satisfy the M06 custody oracle.
  checkM06UnitScanCustody(s,{boxId:BOX,allocationId:ALLOCATION,units:SC.units});
  return;
 }
 check(s.order.length===SC.pos.length&&s.order.every(o=>o.id===ORDER&&o.reference===REF&&
  o.simulation_scope==='G6-BUYER'&&o.payment_status==='paid'&&
  o.po_status==='hub_received'&&o.sent_note?.startsWith('[SIMULATED / STAGING ONLY]')&&
  Number(o.payment_authorizations)===(env.G6_V44_M01_NATIVE==='1'?1:0)),'G6_BOX_ORDER_SCOPE_INVALID');
 if(DIRECT){
  // Aucun sac : chaque placement actif de la commande est un REPACK par SCAN d'une unité dans la KOMBOX.
  check(s.bag.length===0&&s.parcels.length===1&&s.parcels[0].id===PARCEL&&s.placement.length>=SC.items&&
   s.placement.every(p=>p.physical_unit_id===BOX&&Number(p.quantity)===1&&p.operation_type==='REPACK'&&
    (p.evidence_method==='SCAN'||(p.evidence_method==='MANUAL'&&String(p.evidence_ref||'').trim().length>=6))&&
    typeof p.created_by==='string'&&p.created_by.length>0)&&
   new Set(s.placement.map(p=>p.placement_id)).size===s.placement.length,
   'G6_KOMBOX_DIRECT_CUSTODY_INVALID');
  return;
 }
 check(s.bag.length===1&&s.bag[0].id===BAG&&s.bag[0].reference===BAGREF&&s.bag[0].state==='PACKED'&&
  s.placement.length===SC.items&&sameSet(s.placement.map(p=>p.allocation_id),SC.allocations)&&
  s.placement.every(p=>p.physical_unit_id===BAG&&Number(p.quantity)===1&&p.operation_type==='REPACK'&&
  p.evidence_method==='MANUAL'&&
  p.evidence_ref==='[SIMULATED / STAGING ONLY] G6-M01-DEPOT-SAC-'+REF),
  'G6_BOX_BAG_PHYSICAL_CONTENT_CHANGED');
 check(s.parcels.length===1&&s.parcels[0].id===PARCEL&&/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(String(s.parcels[0].reference||'')),
  'G6_BOX_CLIENT_PARCEL_NOT_UNIQUE');
}
function checkLink(s,boxId,placementIds){
 checkBase(s);
 if(M06){
  check(s.box.length===1&&s.box[0].id===boxId&&s.box[0].unit_type==='MARKET_PARCEL'&&
   s.links.length===0&&sameSet(placementIdsOf(s),placementIds),
   'G6_M06_DIRECT_BOX_LINEAGE_INVALID');
  // Each persisted effective row must reference exactly one scanned placement.
  checkM06UnitScanLineage(s,{boxId,allocationId:ALLOCATION,units:SC.units,placementIds});
  return;
 }
 if(DIRECT){
  check(s.box.length===1&&s.box[0].id===boxId&&s.box[0].unit_type==='MARKET_PARCEL'&&s.links.length===0&&
   sameSet(placementIdsOf(s),placementIds)&&s.effective.length===s.placement.length&&
   s.effective.every(e=>e.box_unit_id===boxId&&e.bag_unit_id===null&&Number(e.quantity)===1)&&
   sameSet(s.effective.map(e=>e.placement_id),placementIds),'G6_KOMBOX_DIRECT_LINEAGE_INVALID');
  return;
 }
 check(s.box.length===1&&s.box[0].id===boxId&&s.box[0].unit_type==='MARKET_PARCEL'&&
  s.links.length===1&&s.links[0].box_unit_id===boxId&&s.links[0].bag_unit_id===BAG&&s.links[0].parcel_id===PARCEL&&
  s.links[0].linked_by&&s.links[0].evidence_method==='MANUAL'&&s.links[0].evidence_ref===PROOF&&
  s.links[0].bag_reference_scan===BAGREF&&s.links[0].box_reference_scan===BOXREF&&
  s.effective.length===SC.items&&sameSet(s.effective.map(e=>e.placement_id),placementIds)&&
  s.effective.every(e=>e.bag_unit_id===BAG&&Number(e.quantity)===1)&&
  sameSet(s.effective.map(e=>e.allocation_id),SC.allocations)&&
  sameSet(placementIdsOf(s),placementIds),'G6_BOX_LINK_OR_SINGLE_PLACEMENT_INVALID');
}
async function openDetails(page){
 await humanGoto(page,'/admin/hub-live?view=execute&market='+MK.code+'',{waitUntil:'domcontentloaded'});
 const tab=page.getByRole('tab',{name:'Dossiers'});
 await tab.waitFor({state:'visible',timeout:25000});await humanClick(null,tab);
 const details=page.locator('[data-hub-physical-details]');
 await details.waitFor({state:'attached',timeout:25000});
 if(!await details.evaluate(x=>x.open))await humanClick(null,details.locator('summary').first());
 const section=page.locator('[data-supply-boxes]');
 await section.waitFor({state:'visible',timeout:25000});
 return section;
}
function boxRow(section,page){return section.locator('tr').filter({has:page.getByText(BOXREF,{exact:true})});}
async function gesture(actor,key,endpoint,button,validatePayload){
 let count=0;
 const url=env.STAGING_BASE_URL+endpoint;
 const handler=async route=>{
  const req=route.request();
  if(req.method()!=='POST')return route.fallback();
  let b;try{b=req.postDataJSON();}catch(_){b=null;}
  if(count===0&&validatePayload(b,req)){
   count++;return route.continue();
  }
  actor.blocked.push({method:req.method(),path:new URL(req.url()).pathname});
  return route.abort('blockedbyclient');
 };
 await runtime();
 await actor.page.route(url,handler);
 try{
  await button.waitFor({state:'visible',timeout:20000});
  check(await button.isEnabled(),'G6_BOX_UI_DISABLED_'+key);
  if(key==='handover-forwarder'){
   // HTML constraint validation may suppress the submit event entirely:
   // inspect the genuine UI before assuming a network fault.
   const form=button.locator('xpath=ancestor::form[1]');
   const inspect=()=>form.evaluate(el=>({
    valid:el.checkValidity(),
    invalid:Array.from(el.elements).filter(x=>x.willValidate&&!x.validity.valid)
     .map(x=>({name:x.name||x.tagName,required:x.required,valid:false}))
   }));
   let eligibility=await inspect(),refillAttempts=0;
   const initial=eligibility;
   if(!eligibility.valid){
    // A cockpit reload can recreate the form *after* Playwright filled it.
    // Only refill known mandatory controls through the real Chromium inputs,
    // and only if the physical shipment is still untouched in PostgreSQL.
    check(eligibility.invalid.length>0&&eligibility.invalid.every(x=>
     ['forwarder_name','transport_mode','proof_ref'].includes(x.name))&&
     count===0&&actor.blocked.length===0,
     'G6_HANDOVER_INVALID_FORM_UNSAFE_TO_REPAIR');
    const current=await readback();
    check(current.shipments.length===1&&current.shipments[0].id===report.shipment_id&&
     current.shipments[0].stage==='hub_ready'&&current.parcelEvents.length===0&&
     current.shipmentEvents.length===1&&current.shipmentEvents[0].event_type==='opened',
     'G6_HANDOVER_REFILL_PG_ALREADY_MUTATED');
    for(let attempt=0;attempt<3&&!eligibility.valid;attempt++){
     const details=form.locator('xpath=ancestor::details[1]');
     if(await details.count()===1&&!await details.evaluate(el=>el.open))
      await humanClick(null,details.locator('summary').first());
     await humanFill(null,form.locator('[name="forwarder_name"]'),FORWARDER);
     await humanSelect(null,form.locator('[name="transport_mode"]'),'sea');
     await humanFill(null,form.locator('[name="proof_ref"]'),HANDOVER_PROOF);
     refillAttempts++;
     eligibility=await inspect();
    }
   }
   report.handover_form_preflight={
    original:initial,final:eligibility,refill_attempts:refillAttempts,
    refill_gesture:refillAttempts?'Chromium_UI_fill_only':null
   };save();
   check(eligibility.valid,'G6_HANDOVER_FORM_INVALID');
  }
  const waitResponse=timeout=>actor.page.waitForResponse(
   r=>r.url()===url&&r.request().method()==='POST',{timeout}
  ).catch(()=>null);
  let pending=waitResponse(key==='handover-forwarder'?12000:30000);
  await humanClick(actor.page,button,{timeout:15000});
  let response=await pending;
  if(!response&&key==='handover-forwarder'&&count===0&&actor.blocked.length===0){
   // Never retry if PG recorded any transition, or a POST has been seen.
   // The only fallback is a genuine Enter key on the same valid UI form.
   const current=await readback();
   const unchanged=current.shipments.length===1&&
    current.shipments[0].id===report.shipment_id&&
    current.shipments[0].stage==='hub_ready'&&
    current.parcelEvents.length===0&&
    current.shipmentEvents.length===1&&
    current.shipmentEvents[0].event_type==='opened';
   report.handover_retry_preflight={
    original_post_count:count,unexpected_writes:actor.blocked.length,
    pg_unmodified:unchanged,button_enabled:await button.isEnabled()
   };save();
   check(unchanged&&report.handover_retry_preflight.button_enabled,
    'G6_HANDOVER_RETRY_NOT_SAFE');
   await button.locator('xpath=ancestor::form[1]').evaluate(el=>{
    if(!el.checkValidity())throw Error('G6_HANDOVER_FORM_BECAME_INVALID');
   });
   pending=waitResponse(15000);
   await humanPress(null,button,'Enter',{timeout:10000});
   response=await pending;
   report.handover_retry_preflight.keyboard_enter_attempted=true;save();
  }
  if(!response){
   report.handover_network_diagnostic={expected_path:endpoint,observed_post_count:count,
    unexpected_writes:actor.blocked.map(x=>x.path),button_enabled:await button.isEnabled().catch(()=>null)};
   save();await actor.page.screenshot({path:path.join(OUT,key+'-no-response.png')}).catch(()=>{});
   throw Error(count?'G6_HANDOVER_POST_WITHOUT_RESPONSE':'G6_HANDOVER_UI_POST_NOT_EMITTED_'+key);
  }
  const b=await response.json().catch(()=>({}));
  report.events.push({key,http:response.status(),code:b.code||null,unit_id:b.physical_unit?.id||b.unit?.id||null});
  save();await actor.page.screenshot({path:path.join(OUT,key+'.png')});
  check(count===1&&response.status()>=200&&response.status()<300,'G6_BOX_HTTP_'+key+'_'+response.status()+'_'+(b.code||''));
  check(actor.blocked.length===0,'G6_BOX_UNEXPECTED_UI_WRITE');
  return b;
 }finally{await actor.page.unroute(url,handler);}
}
function checkShipment(s,shipmentId,stage){
 checkLink(s,BOX,placementIdsOf(s));
 check(s.shipments.length===1&&s.shipments[0].id===shipmentId&&s.shipments[0].reference===SHIPMENT&&
  s.shipments[0].stage===stage&&s.shipments[0].market_id===s.box[0].market_id&&
  s.shipmentLinks.length===1&&s.shipmentLinks[0].shipment_id===shipmentId&&
  s.shipmentLinks[0].physical_unit_id===BOX,'G6_SHIPMENT_LINEAGE_INVALID');
}
async function openTransport(page){
 await humanGoto(page,'/admin/workspaces/shipping-customs?market='+MK.code+'',{waitUntil:'domcontentloaded'});
 await page.locator('[data-international-journey]').first().waitFor({state:'visible',timeout:25000});
 const tab=page.locator('.kmc-journey-tab').filter({hasText:'Transport & fret'});
 await humanClick(null,tab);
 const row=page.locator('tr').filter({has:page.getByText(SHIPMENT,{exact:true})});
 await row.waitFor({state:'visible',timeout:25000});
 const open=row.getByRole('button',{name:'Consulter',exact:true});
 if(await open.count())await humanClick(null,open);
 const task=page.locator('details.kmc-journey-task').filter({has:page.locator('summary',{hasText:'Confirmer : Remis au transitaire'})});
 await task.waitFor({state:'visible',timeout:25000});
 // The primary handover action is visible by default in the product.
 // Do not toggle the disclosure closed or force a hidden control.
 await task.locator('button[type="submit"]').waitFor({state:'visible',timeout:25000});
 return task;
}
// R1 ends at the constituted Hub departure. R4 owns physical handover.
async function nativeDeparture(actor,before,placementIds){
 const {nativeHub,dossier,manualScan,nativePack,nativeDossier}=require('./g6-hub-kombox-direct-chromium');
 const page=actor.page,frame=await nativeHub(page);
 const d=await dossier(page),boxes=d.boxes.filter(x=>x.unit_id===BOX&&x.reference===BOXREF&&x.state==='PACKED');
 check(boxes.length===1&&!boxes[0].shipment_ref&&boxes[0].contents?.length>=1,'G6_SHIPMENT_V44_API_BOX_PRECONDITION');
 const line=boxes[0].contents[0],relay=line.relais_code,rail=line.effective_transport_rail;
 check(rail===require('../../services/hub-combox-destination-guard').effectiveRail(line.requested_transport_rail),'G6_SHIPMENT_V44_EFFECTIVE_RAIL_MISMATCH');
 const mode={SEA_STANDARD:'SEA',AIR_EXPRESS:'AIR'}[rail];
 check(boxes[0].contents.every(x=>x.allocation_id===ALLOCATION&&x.relais_code===relay&&x.effective_transport_rail===rail&&Number(x.qty)>0)&&boxes[0].contents.reduce((sum,x)=>sum+Number(x.qty),0)===(M06?3:1)&&!!mode&&/^[A-Z0-9_-]+$/i.test(relay||''),'G6_SHIPMENT_V44_GROUP_LINEAGE');
 const group=[MK.code,relay,mode].join('|');
 const labels=(await db.query("SELECT qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[BOX])).rows;
 check(labels.length===1&&/^KQ1_[A-F0-9]{32}$/.test(labels[0].qr_value||''),'G6_SHIPMENT_V44_FINAL_LABEL');
 const qr=labels[0].qr_value;
 await nativeDossier(frame,page,'ship:'+group);
 check(await frame.locator('[data-c14-reference]').count()===0,'G6_SHIPMENT_V44_NO_REFERENCE_FIELD');
 const result=await gesture(actor,'open-shipment',API+'/boxes/shipment',frame.locator('[data-c14="shipment-open"]'),
  b=>b&&b.reference===undefined&&Array.isArray(b.hub_unit_ids)&&b.hub_unit_ids.length===0&&Object.keys(b).length===1);
 // La référence est générée par le serveur : lue dans la réponse, puis utilisée pour toute la suite.
 SHIPMENT=String(result.result?.reference||'');
 check(/^EXP-\d{4}-\d{4,}$/.test(SHIPMENT)&&result.result?.stage==='hub_ready'&&result.result?.hub_units===0,'G6_SHIPMENT_V44_OPEN_RESPONSE');
 const opened=await readback();report.after_open=opened;save();checkLink(opened,BOX,placementIds);
 check(opened.shipments.length===1&&opened.shipments[0].reference===SHIPMENT&&opened.shipments[0].stage==='hub_ready'&&opened.shipments[0].hub_draft===true&&opened.shipments[0].market_id===before.box[0].market_id&&opened.shipmentLinks.length===0&&opened.box[0].state==='PACKED'&&opened.shipmentEvents.length===1&&opened.shipmentEvents[0].event_type==='opened'&&opened.shipmentEvents[0].actor_id&&opened.shipmentEvents[0].payload?.hub_units?.length===0&&opened.parcelEvents.length===0,'G6_SHIPMENT_V44_EMPTY_OPEN_PG');
 const shipmentId=opened.shipments[0].id;report.shipment_id=shipmentId;report.ui_generation='v44-r0';save();
 const selected=frame.locator('[data-c14-select]');
 await selected.locator('option[value='+JSON.stringify(SHIPMENT)+']').waitFor({state:'attached'});
 if(await selected.inputValue()!==SHIPMENT)await humanSelect(page,selected,SHIPMENT);
 await humanFill(page,frame.locator('[data-c14-scan]'),qr);
 const attached=await gesture(actor,'attach-combox',API+'/boxes/'+BOX+'/shipment',frame.locator('[data-c14="shipment-attach"]'),
  b=>b?.shipment_reference===SHIPMENT&&Object.keys(b).length===1);
 check(attached.unit_id===BOX&&attached.shipment_id===shipmentId&&attached.shipment_reference===SHIPMENT&&attached.already_attached===false,'G6_SHIPMENT_V44_ATTACH_RESPONSE');
 const linked=await readback();report.after_attach=linked;save();checkShipment(linked,shipmentId,'hub_ready');
 checkLink(linked,BOX,placementIds);
 check(linked.box[0].state==='PACKED'&&linked.shipmentEvents.length===2&&linked.shipmentEvents.some(e=>e.event_type==='box_attached'&&e.actor_id&&e.payload?.unit_id===BOX)&&linked.parcelEvents.length===0,'G6_SHIPMENT_V44_ATTACH_PG');
 const linkedApi=await dossier(page);
 check(linkedApi.boxes.filter(b=>b.unit_id===BOX&&b.reference===BOXREF&&b.shipment_ref===SHIPMENT&&b.shipment_stage==='hub_ready').length===1,'G6_SHIPMENT_V44_ATTACH_API');
 await frame.locator('.dispatch-panel').first().getByText(BOXREF,{exact:true}).waitFor({state:'visible',timeout:20000});
 // After packing, a group can disappear from the board's open-box lane. The all-workshops tile remains native and includes sealed boxes.
 await nativeDossier(frame,page,'pack:all');
 await manualScan(frame,page);
 await humanFill(page,frame.locator('#boxScan'),qr);
 await gesture(actor,'dispatch-box',API+'/boxes/'+BOX+'/advance',frame.locator('[data-do="verify-box"][data-id='+JSON.stringify(BOXREF)+']'),
  b=>b?.to_state==='DISPATCHED'&&b.box_qr_scan===qr&&b.label_applied_confirmed===true&&Object.keys(b).length===3);
 const dispatched=await readback();report.after_dispatch=dispatched;save();checkShipment(dispatched,shipmentId,'hub_ready');checkLink(dispatched,BOX,placementIds);
 check(dispatched.box[0].state==='DISPATCHED'&&dispatched.parcels[0].status==='preparation'&&dispatched.parcelItems.every(i=>Number(i.qty_shipped)===0)&&dispatched.parcelEvents.length===0&&dispatched.shipmentEvents.length===2&&dispatched.shipments[0].forwarder_name===null&&dispatched.shipments[0].transport_mode===null&&dispatched.custody.some(e=>e.event_type==='STATE_TRANSITION'&&e.from_state==='PACKED'&&e.to_state==='DISPATCHED'&&e.actor_id),'G6_SHIPMENT_V44_DISPATCH_PG');
 const final=await dossier(page);
 check(final.boxes.filter(b=>b.unit_id===BOX&&b.reference===BOXREF&&b.shipment_ref===SHIPMENT&&b.shipment_stage==='hub_ready'&&b.state==='DISPATCHED').length===1,'G6_SHIPMENT_V44_DISPATCH_API');
 report.api_readback={box_id:BOX,box_ref:BOXREF,shipment_id:shipmentId,shipment_ref:SHIPMENT,stage:'hub_ready',state:'DISPATCHED'};
 report.after=dispatched;await runtime();report.next_stage='R4_HANDOVER';report.verdict='G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER';save();
}
async function main(){
 let browser;
 try{
  save();
  check(env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&
   env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.NODE_ENV==='test'&&
   env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&
   env.STAGING_BASE_URL==='https://komerce-backend-production.up.railway.app'&&
   env.G6_CANONICAL_PHASE==='HUB_SHIPMENT'&&(['M01','M03'].includes(env.G6_CANONICAL_SCENARIO)||M06&&V44&&env.GITHUB_RUN_ATTEMPT==='1')&&env.G6_TARGET_MARKET===MK.code&&
   ((REF==='KL1WGP6'&&ORDER==='56adad65-d1fa-4e80-8d69-c25e0fe92a76'&&PO==='8353f1a3-f2a5-4c5e-b01c-95b4cb2004e3'&&
     BAG==='bcf810c9-33b2-438a-b4c3-857b024e2247'&&BAGREF==='KOM-ITEM-178D0AEA488AA4B5B9'&&
     PARCEL==='95045ede-d5b8-405b-b65f-d9dbdddb4756'&&ALLOCATION==='3b430dcf-8662-44b4-a29f-27e38df19253'&&
     BOX==='6ca614e5-869c-40ab-80d7-3684974092fe')||
    (env.G6_DYNAMIC_FRESH_ORDER==='1'&&/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(REF||'')&&
     [ORDER,PO,PARCEL,ALLOCATION,BOX,...SC.pos,...SC.allocations].every(x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(x||'')))&&
     SC.pos[0]===PO&&SC.allocations[0]===ALLOCATION&&SC.pos.length===SC.items&&SC.allocations.length===SC.items&&(M06?SC.items===1&&SC.units===3:SC.units===SC.items)))&&!!env.DATABASE_URL,'G6_SHIPMENT_OWNER_STAGING_GUARD');
  const target=await confirmTarget({db,env});
  check(target.confirmed&&target.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_SHIPMENT_DB_MISMATCH');
  report.db_fingerprint=target.fingerprint;report.sha=await runtime();
  if(V44)check(/^[A-Za-z0-9_.:-]{3,128}$/.test(BOXREF||''),'G6_SHIPMENT_V44_BOX_REFERENCE_REQUIRED');
  const before=await readback();checkLink(before,BOX,placementIdsOf(before));
  report.before=before;save();
  const partialId=env.G6_CANONICAL_PARTIAL_SHIPMENT_ID;
  const partialPath=env.G6_CANONICAL_PARTIAL_SHIPMENT_REPORT;
  let shipmentId;
  if(env.G6_DYNAMIC_FRESH_ORDER==='1'&&(partialId||partialPath))
   throw Error('G6_DYNAMIC_PARTIAL_SHIPMENT_NEEDS_INDEPENDENT_RECONCILIATION');
  if(partialId||partialPath){
   check(partialId==='ff8591fc-78bb-49a4-b154-247508368d16'&&env.G6_CANONICAL_RESUME_RUN_ID==='44203777890'&&
    partialPath===path.resolve('test-results/g6-canonical-resume/g6-hub-shipment/report.json'),'G6_SHIPMENT_PARTIAL_BINDING_INVALID');
   const prior=JSON.parse(fs.readFileSync(partialPath,'utf8'));
   check(require('node:util').isDeepStrictEqual(before,prior.failure_readback)&&
    require('node:util').isDeepStrictEqual(before,prior.after_dispatch),'G6_SHIPMENT_PARTIAL_LIVE_DRIFT');
   checkShipment(before,partialId,'hub_ready');
   check(before.box[0].state==='DISPATCHED'&&before.shipments[0].hub_draft===true&&
    before.shipments[0].forwarder_name===null&&before.shipments[0].transport_mode===null&&
    before.parcels[0].status==='preparation'&&before.parcelItems.length===SC.items&&
    before.parcelItems.every(i=>Number(i.qty_shipped)===0&&Number(i.quantity)===1)&&
    before.parcelEvents.length===0&&before.shipmentEvents.length===1&&before.shipmentEvents[0].event_type==='opened'&&
    prior.events?.length===2&&prior.events[0].key==='open-shipment'&&prior.events[0].http===201&&
    prior.events[1].key==='dispatch-box'&&prior.events[1].http===200,'G6_SHIPMENT_PARTIAL_NOT_READY');
   shipmentId=partialId;report.shipment_id=shipmentId;report.resumed_from_run_id='44203777890';
   report.events=prior.events.map(e=>({...e,source_run_id:'44203777890'}));
   report.after_open=prior.after_open;report.after_dispatch=prior.after_dispatch;save();
  }else check(before.box[0].state==='PACKED'&&before.shipments.length===0&&before.shipmentLinks.length===0&&
    before.parcels[0].status==='preparation'&&before.parcelItems.length===SC.items&&
    before.parcelItems.every(i=>Number(i.quantity)===(M06?3:1)&&Number(i.qty_shipped)===0)&&
    before.parcelEvents.length===0,'G6_SHIPMENT_ALREADY_STARTED_OR_INVALID');
  const placementIds=placementIdsOf(before);
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  const actor=await login(browser,'E2E_AGENT_HUB_',{readOnly:true});
  try{
   if(V44){check(!partialId&&!partialPath,'G6_SHIPMENT_V44_PARTIAL_RECONCILIATION_REQUIRED');await nativeDeparture(actor,before,placementIds);return;}
   if(!partialId){
   let section=await openDetails(actor.page);
   let row=boxRow(section,actor.page);
   await row.waitFor({state:'visible',timeout:25000});
   await humanFill(null,section.getByRole('textbox',{name:'Référence de la nouvelle expédition'}),SHIPMENT);
   await humanCheck(null,row.getByRole('checkbox',{name:'Inclure '+BOXREF}));
   await gesture(actor,'open-shipment',API+'/boxes/shipment',section.locator('[data-workspace-action="create-shipment-from-boxes"]'),
    b=>b?.reference===SHIPMENT&&b.hub_unit_ids?.length===1&&b.hub_unit_ids[0]===BOX&&Object.keys(b).length===2);
   const opened=await readback();report.after_open=opened;save();
   check(opened.shipments.length===1,'G6_SHIPMENT_NOT_CREATED');
   shipmentId=opened.shipments[0].id;
   report.shipment_id=shipmentId;save();
   checkShipment(opened,shipmentId,'hub_ready');
   check(opened.box[0].state==='PACKED'&&opened.shipments[0].hub_draft===true&&
    opened.parcels[0].status==='preparation'&&opened.parcelItems.every(i=>Number(i.qty_shipped)===0)&&
    opened.shipmentEvents.length===1&&opened.shipmentEvents[0].event_type==='opened'&&
    opened.shipmentEvents[0].proof_ref===null&&opened.shipmentEvents[0].actor_id,'G6_SHIPMENT_OPEN_PG_INVALID');
   section=await openDetails(actor.page);row=boxRow(section,actor.page);
   await row.waitFor({state:'visible',timeout:25000});
   await gesture(actor,'dispatch-box',API+'/boxes/'+BOX+'/advance',row.locator('[data-workspace-action="advance-box"]'),
    b=>b?.to_state==='DISPATCHED'&&Object.keys(b).length===1);
   const dispatched=await readback();report.after_dispatch=dispatched;save();
   checkShipment(dispatched,shipmentId,'hub_ready');
   check(dispatched.box[0].state==='DISPATCHED'&&dispatched.parcels[0].status==='preparation'&&
    sameSet(placementIdsOf(dispatched),placementIds)&&dispatched.custody.some(e=>e.event_type==='STATE_TRANSITION'&&
      e.from_state==='PACKED'&&e.to_state==='DISPATCHED'&&e.actor_id),'G6_SHIPMENT_DISPATCH_PG_INVALID');
   }
   const task=await openTransport(actor.page);
   await humanFill(null,task.locator('[name="forwarder_name"]'),FORWARDER);
   await humanSelect(null,task.locator('[name="transport_mode"]'),'sea');
   await humanFill(null,task.locator('[name="proof_ref"]'),HANDOVER_PROOF);
   await gesture(actor,'handover-forwarder','/api/admin/workspaces/shipping-customs/market/'+MK.code+'/international/'+SHIPMENT+'/transition',
    task.locator('button[type="submit"]'),b=>b?.to_stage==='handed_over'&&b.forwarder_name===FORWARDER&&
      b.transport_mode==='sea'&&b.proof_ref===HANDOVER_PROOF&&Object.keys(b).length===4);
   const after=await readback();report.after=after;save();checkShipment(after,shipmentId,'handed_over');
   check(after.box[0].state==='DISPATCHED'&&sameSet(placementIdsOf(after),placementIds)&&
    after.shipments[0].forwarder_name===FORWARDER&&after.shipments[0].transport_mode==='sea'&&
    after.parcels[0].status==='shipped'&&after.parcelItems.length===SC.items&&after.parcelItems.every(i=>Number(i.qty_shipped)===1)&&
    after.shipmentEvents.length===2&&after.shipmentEvents.some(e=>e.event_type==='stage_changed'&&
    e.from_stage==='hub_ready'&&e.to_stage==='handed_over'&&e.proof_ref===HANDOVER_PROOF&&e.actor_id)&&
    after.parcelEvents.length===1&&after.parcelEvents[0].actor_id&&
    after.parcelEvents[0].metadata?.shipment_id===shipmentId&&after.parcelEvents[0].metadata?.proof_ref===HANDOVER_PROOF,
    'G6_SHIPMENT_HANDOVER_PG_INVALID');
   await runtime();report.next_stage='FORWARDER_RECEIPT';report.verdict='G6_HUB_SHIPMENT_SIMULATED_CHROMIUM_PG_PASS_HANDED_OVER';save();
  }finally{await actor.ctx.close();}
 }catch(e){report.error=fullError(e);report.verdict='BLOCKED';
  try{if(report.db_fingerprint)report.failure_readback=await readback();}catch(_){}
  save();process.exitCode=2;
 }finally{if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end().catch(()=>{});console.log(JSON.stringify(report));}
}
if(require.main===module)main();
module.exports={readback,checkShipment,runtime,SC,sameSet,placementIdsOf};
