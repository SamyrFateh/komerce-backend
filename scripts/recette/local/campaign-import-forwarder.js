/** @komerce-arch-lite
 * @role g6-local-import-forwarder
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose Native R4 carrier progression with independent exact multi-PO custody and event readback.
 * @impact-areas recette, logistics, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentSignature,bindBoxes}=require('./campaign-import-departure');
const {chooseExistingReference}=require('./m06-stage-checkpoint');
const check=(v,c)=>{if(!v)throw Error(c)};
const STEPS=Object.freeze([
 {key:'carrier-accepted',verb:'box-scan',type:'CARRIER_ACCEPTED',from:'handed_over',to:'handed_over'},
 {key:'forwarder-received',verb:'transition',type:'stage_changed',from:'handed_over',to:'forwarder_received'},
 {key:'tracking',verb:'tracking',type:'tracking_updated',from:'forwarder_received',to:'forwarder_received'},
 {key:'carrier-loaded',verb:'box-scan',type:'CARRIER_LOADED',from:'forwarder_received',to:'forwarder_received'},
 {key:'carrier-departed',verb:'box-scan',type:'CARRIER_DEPARTED',from:'forwarder_received',to:'forwarder_received'},
 {key:'in-transit',verb:'transition',type:'stage_changed',from:'forwarder_received',to:'in_transit'},
 {key:'arrived',verb:'transition',type:'stage_changed',from:'in_transit',to:'arrived'}
].map(Object.freeze));
function trackingFor(c){
 check(['sea','air'].includes(c.transport_mode),'LOCAL_FORWARDER_MODE_INVALID');
 return {tracking_reference:'SIM-LOCAL-TRK-'+c.shipment_ref,container_reference:c.transport_mode==='sea'?'SIM-LOCAL-CONT-'+c.shipment_ref:null,bill_of_lading_ref:'SIM-LOCAL-BL-'+c.shipment_ref};
}
const proofFor=(c,key)=>'SIM-LOCAL-R4-'+c.shipment_ref+'-'+key;
function bodyFor(c,step,alias){
 check(STEPS.includes(step),'LOCAL_FORWARDER_STEP_INVALID');
 const proof_ref=proofFor(c,step.key);
 if(step.verb==='transition')return {to_stage:step.to,proof_ref};
 if(step.verb==='tracking'){const t=trackingFor(c);return {...Object.fromEntries(Object.entries(t).filter(([,v])=>v!==null)),proof_ref};}
 check(/^[A-HJ-NP-Z2-9]{8}$/.test(alias||''),'LOCAL_FORWARDER_ALIAS_INVALID');
 return {event_type:step.type,qr_code:alias,confirmed:true,proof_ref,...(step.type==='CARRIER_DEPARTED'&&c.transport_mode==='sea'?{container_sealed:true}:{})};
}
function expectedHistory(c,actorId,completed){
 check(Number.isInteger(completed)&&completed>=0&&completed<=STEPS.length&&actorId&&actorId!==c.actor_id,'LOCAL_FORWARDER_HISTORY_SCOPE');
 const prior=STEPS.slice(0,completed);
 return {stage:prior.at(-1)?.to||'handed_over',scans:[{event_type:'HUB_HANDOVER',actor_id:c.actor_id,proof_ref:c.hub_proof},...prior.filter(s=>s.verb==='box-scan').map(s=>({event_type:s.type,actor_id:actorId,proof_ref:proofFor(c,s.key)}))],
 events:[{event_type:'stage_changed',from_stage:'hub_ready',to_stage:'handed_over',actor_id:c.actor_id,proof_ref:c.handoff_proof},...prior.filter(s=>s.verb!=='box-scan').map(s=>({event_type:s.type,from_stage:s.from,to_stage:s.to,actor_id:actorId,proof_ref:proofFor(c,s.key)}))]};
}
async function run({root,db,market,order,physical,departure,forwarder,stage,pass,post,attest,shot,humanClick,humanFill,humanSelect,humanCheck}){
 const page=forwarder.page,BASE='http://127.0.0.1:3917',R4='/api/admin/workspaces/shipping-customs/market/'+market+'/international';
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const plans=bindBoxes(physical,market);
 check(departure.shipments.length===plans.length&&new Set(departure.shipments.map(s=>s.shipment_id)).size===plans.length,'LOCAL_FORWARDER_SHIPMENT_COUNT');
 const bindings=departure.shipments.map(c=>{
  const b=plans.find(p=>p.id===c.box_id);
  check(b&&c.market===market&&c.stage==='handed_over'&&c.box_ref===b.reference&&c.transport_mode===b.mode&&c.units===b.units&&equal([...c.allocations].sort(),[...b.allocations].sort())&&equal(c.ordinals,b.ordinals)&&c.actor_id!==forwarder.identity.id,'LOCAL_FORWARDER_BINDING_DRIFT');
  return {c,b};
 });
 const raw=fs.readFileSync(path.join(root,'scripts/recette/v44-r4-m01-checkpoint.js'),'utf8');
 function section(start,end){const i=raw.indexOf(start),j=raw.indexOf(end,i+start.length);check(i>=0&&j>i,'LOCAL_FORWARDER_SOURCE_ANCHOR');return raw.slice(i,j);}
 // Only browser navigation and read-only form selection are reused. The staging
 // execution guards and single-line SQL oracles are not evaluated.
 const rawCarrier=section('async function openCarrier(','const TRANSPORT_STEPS =');
 const referenceFill='await humanFill(page, reader.locator(\'[name="reference"]\'), checkpoint.shipment_ref);';
 check(rawCarrier.split(referenceFill).length===2,'LOCAL_FORWARDER_REFERENCE_CONTROL_ANCHOR');
 const adaptedCarrier=rawCarrier.replace(referenceFill,()=> 'await chooseExistingReference(page, reader.locator(\'[name="reference"]\'), checkpoint.shipment_ref, {humanSelect,humanFill});');
 const carrierSource=market==='KM'?adaptedCarrier:adaptedCarrier.replaceAll('option[value="KM"]','option[value="'+market+'"]').replaceAll("'KM'",JSON.stringify(market));
 const nav=new Function('BASE','requireProof','require','market','chooseExistingReference',section('async function navigateNative(','// Reconcile the exact marked order')+section('async function openProofPanel(','async function openCarrier(')+carrierSource+'\nreturn {navigateNative,openCarrier};')(BASE,check,p=>{check(p==='./canonical/actors/human-gestures','LOCAL_FORWARDER_REQUIRE');return {humanClick,humanFill,humanSelect};},market,chooseExistingReference);
 const actorId=forwarder.identity.id,results=[];
 async function snapshot(c,b,completed){
  const exp=expectedHistory(c,actorId,completed);
  const rows=await q("SELECT s.id,s.reference,s.stage,s.transport_mode,s.tracking_reference,s.container_reference,s.bill_of_lading_ref,s.departed_at,s.arrived_at,s.customs_shipment_id,m.code market FROM international_shipments s JOIN markets m ON m.id=s.market_id WHERE s.id=$1",[c.shipment_id]);
  const s=rows[0],tracking=trackingFor(c);
  check(rows.length===1&&s.reference===c.shipment_ref&&s.market===market&&s.stage===exp.stage&&s.transport_mode===c.transport_mode&&s.customs_shipment_id===null&&Object.keys(tracking).every(k=>s[k]===(completed>=3?tracking[k]:null))&&Boolean(s.departed_at)===(completed>=6)&&Boolean(s.arrived_at)===(completed>=7),'LOCAL_FORWARDER_SHIPMENT_PG_DRIFT');
  const unit=await q("SELECT h.physical_unit_id,u.reference,u.state::text FROM international_shipment_hub_units h JOIN hub_physical_units u ON u.id=h.physical_unit_id WHERE h.shipment_id=$1",[c.shipment_id]);
  check(unit.length===1&&unit[0].physical_unit_id===c.box_id&&unit[0].reference===c.box_ref&&unit[0].state==='DISPATCHED','LOCAL_FORWARDER_BOX_DRIFT');
  const placements=await q("SELECT a.id allocation_id,a.order_id,a.purchase_line_id line_id,a.purchase_order_id po_id,a.product_sku_id sku_id,e.quantity::int quantity,e.bag_unit_id FROM hub_box_effective_placements e JOIN hub_purchase_allocations a ON a.id=e.allocation_id WHERE e.box_unit_id=$1 ORDER BY e.placement_id",[c.box_id]);
  check(placements.length===b.units&&placements.every(p=>p.order_id===order.id&&p.quantity===1&&!p.bag_unit_id&&b.allocations.includes(p.allocation_id))&&equal(contentSignature(placements),contentSignature(b.lines)),'LOCAL_FORWARDER_PLACEMENT_DRIFT');
  const ord=await q("SELECT u.ordinal FROM order_reference_unit_labels u JOIN hub_scan_label_box_scans s ON s.label_id=u.label_id AND s.removed_at IS NULL WHERE u.order_id=$1 AND s.box_unit_id=$2 ORDER BY u.ordinal",[order.id,c.box_id]);
  check(equal(ord.map(x=>Number(x.ordinal)),[...c.ordinals].map(Number).sort((a,b)=>a-b)),'LOCAL_FORWARDER_ORDINAL_DRIFT');
  const custody=await q("SELECT c.event_type,c.actor_id,c.proof_ref,c.box_unit_id,c.transport_evidence,l.short_alias,l.target_type,l.physical_unit_id FROM hub_box_custody_scans c JOIN hub_scan_labels l ON l.id=c.label_id WHERE c.shipment_id=$1 ORDER BY c.occurred_at,c.id",[c.shipment_id]);
  check(custody.length===exp.scans.length&&custody.every((r,i)=>r.event_type===exp.scans[i].event_type&&r.actor_id===exp.scans[i].actor_id&&r.proof_ref===exp.scans[i].proof_ref&&r.box_unit_id===c.box_id&&r.physical_unit_id===c.box_id&&r.target_type==='COMBOX'&&r.short_alias===custody[0].short_alias)&&/^[A-HJ-NP-Z2-9]{8}$/.test(custody[0].short_alias),'LOCAL_FORWARDER_CUSTODY_DRIFT');
  if(completed>=5)check(equal(custody.at(-1).transport_evidence,{transport_mode:c.transport_mode,...tracking,container_sealed:c.transport_mode==='sea'?true:null}),'LOCAL_FORWARDER_SEAL_DRIFT');
  const events=await q("SELECT event_type,from_stage,to_stage,proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 AND event_type IN ('stage_changed','tracking_updated','customs_linked','customs_amount_confirmed') ORDER BY occurred_at,id",[c.shipment_id]);
  check(equal(events,exp.events),'LOCAL_FORWARDER_EVENT_DRIFT');
  const response=await page.request.get(R4+'/'+encodeURIComponent(c.shipment_ref),{maxRedirects:0}),api=await response.json(),u=api.hub_units?.[0],box=api.box_journey?.boxes?.[0];
  const state=completed===0?'hub_handed_over':completed>=7?'arrived_awaiting_relay':completed>=5?'in_transit':completed>=4?'loaded_awaiting_departure':'carrier_accepted';
  check(response.ok()&&api.shipment?.id===c.shipment_id&&api.shipment.reference===c.shipment_ref&&api.shipment.stage===exp.stage&&api.shipment.transport_mode===c.transport_mode&&Object.keys(tracking).every(k=>(api.shipment[k]??null)===s[k])&&api.hub_units?.length===1&&u.unit_id===c.box_id&&u.reference===c.box_ref&&u.state==='DISPATCHED'&&u.contents?.every(l=>l.order_ref===order.reference)&&equal(contentSignature(u.contents.map(l=>({line_id:l.purchase_line_id,po_id:l.purchase_order_id,sku_id:l.product_sku_id,quantity:l.quantity}))),contentSignature(b.lines))&&api.box_journey.boxes.length===1&&box.unit_id===c.box_id&&box.reference===c.box_ref&&box.status?.key===state&&box.proofs?.length===custody.length&&box.proofs.every((p,i)=>p.event_type===custody[i].event_type&&p.actor_id===custody[i].actor_id&&p.proof_ref===custody[i].proof_ref&&(p.event_type!=='CARRIER_DEPARTED'||equal(p.transport,custody[i].transport_evidence))),'LOCAL_FORWARDER_API_PG_DRIFT');
  return {stage:exp.stage,shipment:s,custody,events,ordinals:ord.map(x=>Number(x.ordinal))};
 }
 stage('FORWARDER');
 for(const {c,b} of bindings){
  const entry=new URL('/admin',BASE);entry.hash=new URLSearchParams({shippingMarket:market,shipment:c.shipment_ref}).toString();
  // The carrier's native home is the known passing historical M06 route.
  // The deep link is appropriate for Hub handover, not the carrier shell.
  await nav.navigateNative(page,BASE+'/admin','LOCAL_FORWARDER_NATIVE_REQUIRED');
  let before=await snapshot(c,b,0);
  const parcelRows=await q("SELECT pi.id,pi.order_item_id,pi.quantity::int quantity,pi.qty_shipped::int qty_shipped,p.id parcel_id,p.reference parcel_ref,p.status::text parcel_status FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id JOIN order_items oi ON oi.id=pi.order_item_id AND oi.order_id=p.order_id WHERE p.order_id=$1 AND p.cancelled_at IS NULL AND oi.fulfillment_source='IMPORT' ORDER BY pi.id",[order.id]);
  check(equal(parcelRows,departure.parcel_items),'LOCAL_FORWARDER_HANDOVER_PARCEL_DRIFT');
  console.log('[VERT] Transitaire : expédition '+c.shipment_ref+' et remise Hub rapprochées API/PG');
  for(const [i,step] of STEPS.entries()){
   await attest();console.log('[RUNNING] Transitaire '+step.key+' / formulaire natif');
   let uiPhase='OPEN_CARRIER_FORM';
   try{
   await nav.openCarrier(page,c);
   console.log('[VERT] Transitaire '+step.key+' / dossier et formulaire ouverts');
   uiPhase='FORM_SCOPE';
   const kind=step.verb==='box-scan'?'boxScan':step.verb,form=page.locator('[data-wform="'+kind+'"]');
   await form.waitFor({state:'visible',timeout:25000});check(await form.count()===1&&await form.locator('[name="reference"]').inputValue()===c.shipment_ref,'LOCAL_FORWARDER_FORM_SCOPE');
   const body=bodyFor(c,step,before.custody[0].short_alias);
   // CARRIER_ACCEPTED is already selected by the canonical openCarrier helper.
   // Preserve the exact historic scan sequence: QR, proof, confirmation.
   const fields=step.key==='carrier-accepted'?['qr_code','proof_ref','confirmed'].map(key=>[key,body[key]]):Object.entries(body);
   if(step.key==='carrier-accepted')check(await form.locator('[name="event_type"]').inputValue()==='CARRIER_ACCEPTED','LOCAL_FORWARDER_CARRIER_EVENT_DRIFT');
   for(const [field,value] of fields){
    uiPhase='FILL_'+field.toUpperCase();
    const input=form.locator('[name="'+field+'"]');
    if(typeof value==='boolean')await humanCheck(page,input);
    else if(['event_type','to_stage'].includes(field))await humanSelect(page,input,value);
    else await humanFill(page,input,value);
   }
   uiPhase='PREWRITE_READBACK';
   check(equal(await snapshot(c,b,i),before),'LOCAL_FORWARDER_PREWRITE_DRIFT');
   const button=form.locator('[data-w="'+kind+'"]');check(await button.count()===1&&await button.isEnabled(),'LOCAL_FORWARDER_ACTION_NOT_READY');
   uiPhase='POST';
   const r=await post(forwarder,'carrier-'+c.shipment_id+'-'+step.key,R4+'/'+encodeURIComponent(c.shipment_ref)+'/'+step.verb,b=>equal(b,body),()=>humanClick(page,button),[step.verb==='box-scan'?201:200]);
   check(r.ok===true&&(step.verb==='box-scan'?r.result?.confirmed===true&&r.result.event_type===step.type&&r.result.box_unit_id===c.box_id&&r.result.shipment_reference===c.shipment_ref:r.result?.reference===c.shipment_ref),'LOCAL_FORWARDER_HTTP_DRIFT');
   uiPhase='POST_READBACK';
   const after=await snapshot(c,b,i+1);
   check(equal(after.events.slice(0,before.events.length),before.events)&&equal(after.custody.slice(0,before.custody.length),before.custody),'LOCAL_FORWARDER_HISTORY_DRIFT');
   before=after;
   }catch(e){
    const type=['Error','TypeError','ReferenceError','TimeoutError','GestureBlockedError'].includes(e?.name)?e.name:'OTHER';
    const msg=String(e?.message||'');
    const code=/^[A-Z0-9_]{3,100}$/.test(msg)?msg:null;
    const hint=/strict mode violation/i.test(msg)?'STRICT_MODE':/not a select/i.test(msg)?'NOT_SELECT':/not an input|not an <input>|not an editable/i.test(msg)?'NOT_INPUT':/is not a function/i.test(msg)?'NOT_FUNCTION':/is not defined/i.test(msg)?'UNDEFINED':/timeout/i.test(msg)?'TIMEOUT':/cannot read properties/i.test(msg)?'MISSING_PROPERTY':null;
    const frames=String(e?.stack||'').split('\n').flatMap(line=>{const m=line.match(/(?:campaign-import-forwarder\.js|human-gestures\.js|<anonymous>):\d+:\d+/);return m?[m[0]]:[]}).slice(0,5);
    console.error('[DIAG TRANSITAIRE] '+JSON.stringify({step:step.key,phase:uiPhase,type,code,hint,frames}));
    // Do not suppress the original failure, and never retry a POST here.
    throw e;
   }
  }
  results.push({...c,stage:'arrived',forwarder_actor_id:actorId,tracking:trackingFor(c),custody:before.custody,events:before.events,transport_proof:'SIMULATED_LOCAL_NOT_PHYSICAL'});
 }
 pass('FORWARDER',{shipments:results,screenshot:await shot(forwarder,'11-arrived'),physical_event_simulated:true});
 return {shipments:results,parcel_items:departure.parcel_items};
}
module.exports={STEPS,trackingFor,bodyFor,expectedHistory,run};
