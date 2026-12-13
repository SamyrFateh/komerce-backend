/** @komerce-arch-lite
 * @role g6-local-import-customs
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose Native R4 customs and local delivery with immutable multi-PO shipment proof.
 * @impact-areas recette, customs, logistics, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentSignature,bindBoxes}=require('./campaign-import-departure');
const {isCustomsReference,chooseExistingReference}=require('./m06-stage-checkpoint');
const check=(v,c)=>{if(!v)throw Error(c)};
const STEPS=Object.freeze([
 {key:'customs-create',kind:'createCustoms',verb:'create',from:'arrived',to:'arrived',role:'admin'},
 {key:'customs-link',kind:'linkCustoms',verb:'link-customs',type:'customs_linked',from:'arrived',to:'arrived',role:'admin'},
 {key:'customs-amount',kind:'customsAmount',verb:'customs-amount',type:'customs_amount_confirmed',from:'arrived',to:'arrived',role:'admin'},
 {key:'customs-release',kind:'transition',verb:'transition',type:'stage_changed',from:'arrived',to:'customs_released',role:'admin'},
 {key:'local-delivery',kind:'transition',verb:'transition',type:'stage_changed',from:'customs_released',to:'local_delivery',role:'agent_hub'}
].map(Object.freeze));
function bodyFor(c,step,date,reference){
 check(STEPS.includes(step),'LOCAL_CUSTOMS_STEP_INVALID');
 if(step.verb==='create'){check(/^\d{4}-\d{2}-\d{2}$/.test(date||''),'LOCAL_CUSTOMS_DATE_INVALID');return {shipment_date:date,cif_value_kmf:1000,parcel_refs:[]};}
 check(isCustomsReference(reference),'LOCAL_CUSTOMS_GENERATED_REFERENCE_REQUIRED');
 const proof_ref='SIM-LOCAL-R4-'+c.shipment_ref+'-'+step.key;
 if(step.verb==='link-customs')return {customs_reference:reference,proof_ref};
 if(step.verb==='customs-amount')return {amount_kmf:'0',proof_ref};
 return {to_stage:step.to,proof_ref};
}
function expectedEvents(c,adminId,hubId,completed){
 check(Number.isInteger(completed)&&completed>=0&&completed<=STEPS.length&&adminId&&hubId===c.actor_id&&adminId!==hubId&&adminId!==c.forwarder_actor_id,'LOCAL_CUSTOMS_ACTOR_SCOPE');
 return [...c.events,...STEPS.slice(0,completed).filter(s=>s.type).map(s=>({event_type:s.type,from_stage:s.from,to_stage:s.to,proof_ref:'SIM-LOCAL-R4-'+c.shipment_ref+'-'+s.key,actor_id:s.role==='admin'?adminId:hubId}))];
}
async function run({root,db,market,order,physical,transport,admin,hub,stage,pass,post,attest,shot,humanClick,humanFill,humanSelect,scenario='M01',probe=null,negative=null,humanGoto=null,onN18=null}){
 const BASE='http://127.0.0.1:3917',R4='/api/admin/workspaces/shipping-customs/market/'+market;
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const plans=bindBoxes(physical,market),results=[],date=new Date().toISOString().slice(0,10);
 check(admin.identity.role==='admin'&&hub.identity.role==='agent_hub'&&admin.identity.id!==hub.identity.id&&transport.shipments.length===plans.length,'LOCAL_CUSTOMS_ACTOR_OR_PLAN_DRIFT');
 const raw=fs.readFileSync(path.join(root,'scripts/recette/v44-r4-m01-checkpoint.js'),'utf8');
 function section(start,end){const i=raw.indexOf(start),j=raw.indexOf(end,i+start.length);check(i>=0&&j>i,'LOCAL_CUSTOMS_SOURCE_ANCHOR');return raw.slice(i,j);}
 const nav=new Function('BASE','requireProof','require',section('async function navigateNative(','// Reconcile the exact marked order')+section('async function openProofPanel(','async function openCarrier(')+'\nreturn {navigateNative,openProofPanel};')(BASE,check,p=>{check(p==='./canonical/actors/human-gestures','LOCAL_CUSTOMS_REQUIRE');return {humanClick};});
 const ids=async()=>q('SELECT c.id FROM customs_shipments c JOIN markets m ON m.id=c.market_id WHERE m.code=$1 ORDER BY c.id',[market]).then(x=>x.map(r=>r.id));
 async function snapshot(actor,c,b,completed,reference){
  const expected=expectedEvents(c,admin.identity.id,hub.identity.id,completed),target=STEPS.slice(0,completed).at(-1)?.to||'arrived';
  const records=reference?await q("SELECT c.id,c.reference,c.status,c.is_active,c.shipment_date::text AS shipment_date,c.cif_value_kmf,c.customs_paid_kmf,c.created_by,c.declared_by,(SELECT count(*)::int FROM customs_shipment_parcels p WHERE p.shipment_id=c.id) legacy_count,(SELECT count(*)::int FROM international_shipments s WHERE s.customs_shipment_id=c.id) link_count,(SELECT count(*)::int FROM customs_shipment_holds h WHERE h.shipment_id=c.id AND h.status='held') holds FROM customs_shipments c JOIN markets m ON m.id=c.market_id WHERE c.reference=$1 AND m.code=$2",[reference,market]):[];
  check(records.length===(completed>=1?1:0),'LOCAL_CUSTOMS_RECORD_COUNT');
  const record=records[0]||null,paid=completed>=3;
  if(record)check(record.reference===reference&&record.is_active===true&&record.shipment_date===date&&Number(record.cif_value_kmf)===1000&&record.created_by===admin.identity.id&&record.legacy_count===0&&record.link_count===(completed>=2?1:0)&&record.holds===0&&(paid?record.status==='declared'&&record.customs_paid_kmf!==null&&Number(record.customs_paid_kmf)===0&&record.declared_by===admin.identity.id:record.status==='pending'&&record.customs_paid_kmf===null&&record.declared_by===null),'LOCAL_CUSTOMS_RECORD_DRIFT');
  const rows=await q("SELECT s.id,s.reference,s.stage,s.transport_mode,s.tracking_reference,s.container_reference,s.bill_of_lading_ref,s.departed_at,s.arrived_at,s.customs_shipment_id,m.code market FROM international_shipments s JOIN markets m ON m.id=s.market_id WHERE s.id=$1",[c.shipment_id]);
  const x=rows[0];check(rows.length===1&&x.reference===c.shipment_ref&&x.market===market&&x.stage===target&&x.transport_mode===c.transport_mode&&x.departed_at&&x.arrived_at&&x.customs_shipment_id===(completed>=2?record.id:null)&&Object.keys(c.tracking).every(k=>x[k]===c.tracking[k]),'LOCAL_CUSTOMS_SHIPMENT_DRIFT');
  const custody=await q("SELECT c.event_type,c.actor_id,c.proof_ref,c.box_unit_id,c.transport_evidence,l.short_alias,l.target_type,l.physical_unit_id FROM hub_box_custody_scans c JOIN hub_scan_labels l ON l.id=c.label_id WHERE c.shipment_id=$1 ORDER BY c.occurred_at,c.id",[c.shipment_id]);
  check(equal(custody,c.custody),'LOCAL_CUSTOMS_CUSTODY_DRIFT');
  const events=await q("SELECT event_type,from_stage,to_stage,proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 AND event_type IN ('stage_changed','tracking_updated','customs_linked','customs_amount_confirmed') ORDER BY occurred_at,id",[c.shipment_id]);
  check(equal(events,expected),'LOCAL_CUSTOMS_EVENT_DRIFT');
  const placements=await q("SELECT a.id allocation_id,a.order_id,a.purchase_line_id line_id,a.purchase_order_id po_id,a.product_sku_id sku_id,e.quantity::int quantity,e.bag_unit_id FROM hub_box_effective_placements e JOIN hub_purchase_allocations a ON a.id=e.allocation_id WHERE e.box_unit_id=$1 ORDER BY e.placement_id",[c.box_id]);
  check(placements.length===b.units&&placements.every(p=>p.order_id===order.id&&p.quantity===1&&!p.bag_unit_id&&b.allocations.includes(p.allocation_id))&&equal(contentSignature(placements),contentSignature(b.lines)),'LOCAL_CUSTOMS_PLACEMENT_DRIFT');
  const res=await actor.page.request.get(R4+'/international/'+encodeURIComponent(c.shipment_ref),{maxRedirects:0}),api=await res.json(),u=api.hub_units?.[0],box=api.box_journey?.boxes?.[0];
  check(res.ok()&&api.shipment?.id===c.shipment_id&&api.shipment.reference===c.shipment_ref&&api.shipment.stage===target&&(api.shipment.customs_shipment_id??null)===(completed>=2?record.id:null)&&(api.shipment.customs_reference??null)===(completed>=2?reference:null)&&(api.shipment.customs_status??null)===(completed>=2?record.status:null)&&(paid?api.shipment.customs_paid_kmf!=null&&Number(api.shipment.customs_paid_kmf)===0:api.shipment.customs_paid_kmf==null)&&api.hub_units?.length===1&&u.unit_id===c.box_id&&u.reference===c.box_ref&&u.state==='DISPATCHED'&&u.contents?.every(l=>l.order_ref===order.reference)&&equal(contentSignature(u.contents.map(l=>({line_id:l.purchase_line_id,po_id:l.purchase_order_id,sku_id:l.product_sku_id,quantity:l.quantity}))),contentSignature(b.lines))&&api.box_journey.boxes.length===1&&box.unit_id===c.box_id&&box.proofs?.length===custody.length&&box.proofs.every((p,i)=>p.event_type===custody[i].event_type&&p.actor_id===custody[i].actor_id&&p.proof_ref===custody[i].proof_ref),'LOCAL_CUSTOMS_API_PG_DRIFT');
  return {stage:target,record,custody,events,shipment:x};
 }
 async function open(actor,c,step){
  const page=actor.page;
  if(step.role==='admin'){
   await nav.navigateNative(page,BASE+'/admin#page=pilot&market=ALL&period=30','LOCAL_CUSTOMS_ADMIN_NAV');
   const mk=page.locator('#market');await mk.locator('option[value='+JSON.stringify(market)+']').waitFor({state:'attached'});
   if(await mk.isVisible()&&await mk.inputValue()!==market)await humanSelect(page,mk,market);
   check(await mk.inputValue()===market,'LOCAL_CUSTOMS_MARKET_DRIFT');
   const domain=page.getByRole('navigation',{name:'Domaines',exact:true}).getByRole('button',{name:'Opérations',exact:true});await domain.waitFor({state:'visible',timeout:25000});check(await domain.count()===1,'LOCAL_CUSTOMS_DOMAIN');
   if(await domain.getAttribute('aria-current')!=='true')await humanClick(page,domain);
   const button=page.getByRole('navigation',{name:'Rubriques du domaine',exact:true}).getByRole('button',{name:'Expéditions & douane',exact:true});await button.waitFor({state:'visible',timeout:25000});check(await button.count()===1,'LOCAL_CUSTOMS_NAV');
   if(await button.getAttribute('aria-current')!=='page')await humanClick(page,button);
   await humanClick(page,page.getByRole('button',{name:'En douane',exact:true}));await page.getByRole('heading',{name:'En douane',exact:true}).waitFor();
   const reader=page.locator('[data-wform="readJourney"]');await chooseExistingReference(page,reader.locator('[name="reference"]'),c.shipment_ref,{humanSelect,humanFill});await humanClick(page,reader.locator('[data-w="readJourney"]'));
  }else{
   const entry=new URL('/admin',BASE);entry.hash=new URLSearchParams({shippingMarket:market,shipment:c.shipment_ref}).toString();await nav.navigateNative(page,entry.href,'LOCAL_CUSTOMS_HUB_NAV');await nav.openProofPanel(page);
  }
  await page.locator('[data-carrier-box='+JSON.stringify(c.box_ref)+']').waitFor({state:'visible',timeout:25000});
  const form=page.locator('[data-wform='+JSON.stringify(step.kind)+']');await form.waitFor({state:'visible',timeout:25000});check(await form.count()===1&&(step.verb==='create'||await form.locator('[name="reference"]').inputValue()===c.shipment_ref),'LOCAL_CUSTOMS_FORM_SCOPE');return form;
 }
 const edge=scenario==='N18',inline=typeof onN18==='function',exerciseN18=edge||inline,action=edge?'N18_CUSTOMS_HOLD_ATTEMPTS':'CUSTOMS',attempts=[];
 if(exerciseN18)check(transport.shipments.length===1&&probe&&negative&&humanGoto&&(!inline||scenario==='M01'),'LOCAL_N18_SCOPE');
 stage(action);
 for(const c of transport.shipments){
  const b=plans.find(p=>p.id===c.box_id);check(b&&c.market===market&&c.stage==='arrived'&&c.actor_id===hub.identity.id&&c.forwarder_actor_id!==admin.identity.id,'LOCAL_CUSTOMS_BINDING_DRIFT');
  let reference=null;
  const baseline=await ids();let before=await snapshot(admin,c,b,0,null);
  for(const [i,step] of STEPS.entries()){
   if(edge&&step.key==='local-delivery')break;
   const actor=step.role==='admin'?admin:hub,page=actor.page;
   await attest();const form=await open(actor,c,step),body=bodyFor(c,step,date,reference);
   const fields=step.verb==='create'?{shipment_date:date,cif_value_kmf:'1000'}:body;
   for(const [field,value] of Object.entries(fields)){
    const input=form.locator('[name='+JSON.stringify(field)+']');
    if(field==='to_stage'&&step.role==='admin')check(await input.inputValue()===value,'LOCAL_CUSTOMS_RELEASE_STAGE');
    else if(field==='to_stage'||field==='customs_reference')await humanSelect(page,input,value);
    else await humanFill(page,input,value);
   }
   check(equal(await snapshot(actor,c,b,i,reference),before),'LOCAL_CUSTOMS_PREWRITE_DRIFT');
   const endpoint=step.verb==='create'?R4+'/customs/shipments':R4+'/international/'+encodeURIComponent(c.shipment_ref)+'/'+step.verb;
   const button=form.locator('[data-w='+JSON.stringify(step.kind)+']');check(await button.count()===1&&await button.isEnabled(),'LOCAL_CUSTOMS_ACTION_NOT_READY');
   const r=await post(actor,'customs-'+c.shipment_id+'-'+step.key,endpoint,b=>equal(b,body),()=>humanClick(page,button),[step.verb==='create'?201:200]);
   check(r.ok===true,'LOCAL_CUSTOMS_HTTP_DRIFT');
   if(step.verb==='create'){reference=r.result?.shipment?.reference;check(isCustomsReference(reference),'LOCAL_CUSTOMS_REFERENCE_INVALID');}
   else check(r.result?.reference===c.shipment_ref,'LOCAL_CUSTOMS_RESPONSE_SCOPE');
   const after=await snapshot(actor,c,b,i+1,reference);
   check(equal(after.custody,before.custody)&&equal(after.events.slice(0,before.events.length),before.events)&&(!before.record||after.record.id===before.record.id),'LOCAL_CUSTOMS_HISTORY_DRIFT');
   const newIds=(await ids()).filter(id=>!baseline.includes(id));check(newIds.length===1&&newIds[0]===after.record.id,'LOCAL_CUSTOMS_NEW_RECORD_SCOPE');
   before=after;
   if(exerciseN18&&step.key==='customs-link'){
    const proof='SIM-LOCAL-N18-HOLD-'+c.shipment_ref,endpoint=R4+'/customs/shipments/'+encodeURIComponent(reference),journey=R4+'/international/'+encodeURIComponent(c.shipment_ref);
    const openHold=async()=>{
     await humanGoto(page,BASE+'/admin/workspaces/shipping-customs?market='+market,{waitUntil:'domcontentloaded'});
     await page.locator('[data-international-journey]').first().waitFor({state:'visible',timeout:25000});
     const tab=page.locator('.kmc-journey-tab').filter({hasText:'Arrivée & douane'});
     if(!await tab.evaluate(e=>e.classList.contains('is-active')))await humanClick(null,tab);
     const row=page.locator('tr[data-shipment-ref='+JSON.stringify(reference)+']');await row.waitFor({state:'visible',timeout:25000});return row;
    };
    if(inline)onN18('begin',{shipment_id:c.shipment_id,shipment_ref:c.shipment_ref,customs_id:before.record.id,customs_reference:reference,admin_id:admin.identity.id,reason:proof});
    let row=await openHold();await humanClick(null,row.locator('[data-workspace-action="hold-customs"]'));
    const form=page.locator('[data-customs-hold-form='+JSON.stringify(reference)+']');await form.waitFor({state:'visible',timeout:15000});
    await humanFill(null,form.locator('[data-customs-hold-reason]'),proof);
    await post(admin,'n18-hold',endpoint+'/hold',b=>equal(b,{reason:proof}),()=>humanClick(null,form.locator('[data-workspace-action="confirm-hold-customs"]')),[200,201]);
    const holds=()=>q("SELECT status,held_by,released_by,reason FROM customs_shipment_holds WHERE shipment_id=$1",[before.record.id]);
    const held=await holds();check(held.length===1&&held[0].status==='held'&&held[0].held_by===admin.identity.id&&held[0].reason===proof,'LOCAL_N18_HOLD_NOT_ATTESTED');
    const base=await negative.snapJourney(db,c.shipment_ref);
    for(const [key,body] of [['customs-amount',{amount_kmf:'0',proof_ref:proof+'-amount'}],['transition',{to_stage:'customs_released',proof_ref:proof+'-release'}]]){
     const r=await probe(admin,'n18-'+key,journey+'/'+key,body);
     check(r.http===409&&equal(await negative.snapJourney(db,c.shipment_ref),base)&&equal(await holds(),held),'LOCAL_N18_TRANSIT_WHILE_HELD');
     attempts.push({label:key,http:r.http,code:r.code,via:'AUTHENTICATED_API_PROBE'});
    }
    row=await openHold();page.once('dialog',d=>d.accept());
    await post(admin,'n18-release-hold',endpoint+'/release',b=>equal(b,{}),()=>humanClick(null,row.locator('[data-workspace-action="release-customs"]')),[200,201]);
    const released=await holds();check(released.length===1&&released[0].status==='released'&&released[0].released_by===admin.identity.id,'LOCAL_N18_RELEASE_NOT_ATTESTED');
    const restored=await snapshot(admin,c,b,i+1,reference);
    check(equal(restored,before),'LOCAL_N18_HOLD_RELEASE_JOURNEY_CHANGED');
    if(inline)onN18('released',{attempts,held,released,baseline:base,after:await negative.snapJourney(db,c.shipment_ref),before,restored,screenshot:await shot(admin,'n18-released')});
   }
   if(inline&&step.key==='customs-release'){
    const oracle=await negative.oracleN18(db,{orderId:order.id,shipmentRef:c.shipment_ref,customsRef:reference});
    onN18('finish',{oracle});
   }
  }
  if(edge){
   pass(action,{attempts,customs_reference:reference,shipment_ref:c.shipment_ref,screenshot:await shot(admin,'n18-released')});
   stage('N18_HOLD_RELEASE_ORACLE');const oracle=await negative.oracleN18(db,{orderId:order.id,shipmentRef:c.shipment_ref,customsRef:reference});pass('N18_HOLD_RELEASE_ORACLE',{oracle});return {scenario,attempts,oracle};
  }
  results.push({...c,stage:'local_delivery',customs_id:before.record.id,customs_reference:reference,customs_actor_id:admin.identity.id,customs_paid_kmf:0,events:before.events,customs_proof:'SIMULATED_LOCAL_NOT_ACTUAL_DECLARATION'});
 }
 pass('CUSTOMS',{shipments:results,simulated_cif_kmf:1000,simulated_customs_paid_kmf:0,screenshot:await shot(hub,'12-local-delivery')});
 return {shipments:results,parcel_items:transport.parcel_items};
}
module.exports={STEPS,bodyFor,expectedEvents,run};
