/** @komerce-arch-lite
 * @role g6-local-import-departure
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose Carry the proven direct KOMBOX allocation set through native V44 shipment and R4 Hub handover.
 * @impact-areas recette, logistics, hub, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const {controls}=require('./campaign-import-physical');
const check=(v,c)=>{if(!v)throw Error(c)};
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sorted=a=>[...a].sort();
function contentSignature(rows){
 const by=new Map();
 for(const r of rows){
  check(r.line_id&&r.po_id&&r.sku_id&&Number.isSafeInteger(Number(r.quantity))&&Number(r.quantity)>0,'LOCAL_IMPORT_SHIPMENT_CONTENT_INVALID');
  const k=[r.line_id,r.po_id,r.sku_id].join('|');by.set(k,(by.get(k)||0)+Number(r.quantity));
 }
 return [...by].sort((a,b)=>a[0].localeCompare(b[0]));
}
function importOrdinalScope(ordinals,quantity,localOrdinal=null){
 if(!Number.isSafeInteger(quantity)||quantity<1||!Array.isArray(ordinals)||ordinals.length!==quantity||ordinals.some(x=>!Number.isSafeInteger(x)))return false;
 const mixed=localOrdinal!=null;
 if(mixed&&(!Number.isSafeInteger(localOrdinal)||localOrdinal<1||localOrdinal>quantity+1))return false;
 const expected=Array.from({length:quantity+(mixed?1:0)},(_,i)=>i+1).filter(x=>x!==localOrdinal);
 return equal([...ordinals].sort((a,b)=>a-b),expected);
}
function bindBoxes(physical,market){
 check(physical?.boxes?.length>0&&physical.allocations?.length>0&&new Set(physical.allocations.map(a=>a.allocation_id)).size===physical.allocations.length&&new Set(physical.boxes.map(b=>b.id)).size===physical.boxes.length,'LOCAL_IMPORT_SHIPMENT_PLAN_INVALID');
 const ids=[],ordinals=[],groups=new Set();
 const result=physical.boxes.map(b=>{
  const mode={SEA_STANDARD:'sea',AIR_EXPRESS:'air'}[b.rail],key=market+'|'+b.relay+'|'+String(mode).toUpperCase();
  check(b.market===market&&UUID.test(b.id||'')&&b.reference&&mode&&b.relay&&!groups.has(key)&&Array.isArray(b.allocations)&&Array.isArray(b.ordinals)&&b.ordinals.length===b.units,'LOCAL_IMPORT_SHIPMENT_WORKSHOP_DRIFT');
  groups.add(key);
  const allocations=b.allocations.map(id=>{const a=physical.allocations.find(x=>x.allocation_id===id);check(a,'LOCAL_IMPORT_SHIPMENT_UNKNOWN_ALLOCATION');ids.push(id);return a;});
  check(allocations.reduce((n,a)=>n+a.quantity,0)===b.units,'LOCAL_IMPORT_SHIPMENT_QUANTITY_DRIFT');
  ordinals.push(...b.ordinals);
  return {...b,mode,key,lines:allocations};
 });
 check(equal(sorted(ids),sorted(physical.allocations.map(a=>a.allocation_id)))&&importOrdinalScope(ordinals.map(Number),physical.units,physical.local_ordinal)&&(!physical.ordinals||equal(ordinals.map(Number).sort((a,b)=>a-b),physical.ordinals)),'LOCAL_IMPORT_SHIPMENT_GLOBAL_SCOPE_DRIFT');
 return result;
}
async function run({root,req,db,market,order,physical,director,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,humanCheck,scenario='M01',probe=null,onN16=null,retainedShipment=null,overlayProof=null}){
 const page=director.page,BASE='http://127.0.0.1:3917',API='/api/admin/workspaces/operations/market/'+market,R4='/api/admin/workspaces/shipping-customs/market/'+market+'/international';
 const browserErrors=[],shippingAssets=[],shippingConsole=[];
 const shippingPath=url=>{try{const u=new URL(url);return u.origin===BASE&&/^\/dashboards\/(?:v44\/bridge\/|v43\/shipping\/|canonical\/js\/)/.test(u.pathname)?u.pathname:null;}catch{return null;}};
 const remember=(list,entry)=>{list.push(entry);if(list.length>40)list.shift();};
 page.on('response',response=>{const asset=shippingPath(response.url());if(asset)remember(shippingAssets,{path:asset,http:response.status()});});
 page.on('requestfailed',request=>{const asset=shippingPath(request.url());if(asset)remember(shippingAssets,{path:asset,error:request.failure()?.errorText});});
 page.on('console',message=>{if(message.type()==='error')remember(shippingConsole,{text:message.text().replace(/KQ1_[A-F0-9]{32}/gi,'[QR masqué]').slice(0,1000)});});
 page.on('pageerror',error=>{const message=String(error?.stack||error?.message||error).slice(0,2400);browserErrors.push(message);if(browserErrors.length>20)browserErrors.shift();console.log('[DIAG JS HUB] '+message);});
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const ui=controls(root,req,market,{humanGoto,humanClick,humanFill,humanSelect,humanCheck});
 const plans=bindBoxes(physical,market),results=[];
 const raw=fs.readFileSync(path.join(root,'scripts/recette/v44-r4-m01-checkpoint.js'),'utf8');
 function section(start,end){const i=raw.indexOf(start),j=raw.indexOf(end,i+start.length);check(i>=0&&j>i,'LOCAL_IMPORT_R4_NATIVE_ANCHOR');return raw.slice(i,j);}
 const nav=new Function('BASE','requireProof','require',section('async function navigateNative(','// Reconcile the exact marked order')+section('async function openProofPanel(','async function openCarrier(')+'\nreturn {navigateNative,openProofPanel};')(BASE,check,p=>{check(p==='./canonical/actors/human-gestures','LOCAL_IMPORT_R4_REQUIRE');return {humanClick};});
 const allItems=()=>q(`SELECT pi.id,pi.order_item_id,pi.quantity::int quantity,pi.qty_shipped::int qty_shipped,p.id parcel_id,p.reference parcel_ref,p.status::text parcel_status
  FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id JOIN order_items oi ON oi.id=pi.order_item_id AND oi.order_id=p.order_id WHERE p.order_id=$1 AND p.cancelled_at IS NULL AND oi.fulfillment_source='IMPORT' ORDER BY pi.id`,[order.id]);
 const beforeItems=await allItems();
 const totals=new Map();for(const a of physical.allocations)totals.set(a.order_item_id,(totals.get(a.order_item_id)||0)+a.quantity);
 check(beforeItems.length>0&&beforeItems.every(x=>x.parcel_status==='preparation'&&x.qty_shipped===0&&totals.has(x.order_item_id))&&[...totals].every(([id,n])=>beforeItems.filter(x=>x.order_item_id===id).reduce((s,x)=>s+x.quantity,0)===n),'LOCAL_IMPORT_SHIPMENT_PARCEL_SCOPE');
 const placement=box=>q(`SELECT e.placement_id,e.allocation_id,e.quantity::int quantity,e.bag_unit_id,p.operation_type::text,p.evidence_method::text,a.order_id,a.purchase_line_id line_id,a.purchase_order_id po_id,a.product_sku_id sku_id
  FROM hub_box_effective_placements e JOIN hub_physical_unit_placements p ON p.id=e.placement_id JOIN hub_purchase_allocations a ON a.id=e.allocation_id WHERE e.box_unit_id=$1 ORDER BY e.placement_id`,[box.id]);
 const boxState=box=>q("SELECT id,reference,state::text,unit_type::text,market_id FROM hub_physical_units WHERE id=$1",[box.id]);
 const links=box=>q("SELECT shipment_id FROM international_shipment_hub_units WHERE physical_unit_id=$1",[box.id]);
 const ship=ref=>q("SELECT s.id,s.reference,s.stage,s.hub_draft,s.forwarder_name,s.transport_mode,m.code market FROM international_shipments s JOIN markets m ON m.id=s.market_id WHERE s.reference=$1",[ref]);
 const scanRead=(id,box)=>q("SELECT event_type,actor_id,proof_ref,label_id FROM hub_box_custody_scans WHERE shipment_id=$1 AND box_unit_id=$2 ORDER BY occurred_at,id",[id,box.id]);
 function exactPlacement(rows,box,previous){
  check(rows.length===box.units&&new Set(rows.map(r=>r.placement_id)).size===rows.length&&rows.every(r=>r.quantity===1&&!r.bag_unit_id&&r.operation_type==='REPACK'&&r.evidence_method===(scenario==='N36'?'MANUAL':'SCAN')&&r.order_id===order.id&&box.lines.some(l=>l.allocation_id===r.allocation_id&&l.line_id===r.line_id&&l.po_id===r.po_id&&l.sku_id===r.sku_id))&&equal(contentSignature(rows),contentSignature(box.lines))&&(!previous||equal(sorted(rows.map(r=>r.placement_id)),previous)),'LOCAL_IMPORT_SHIPMENT_PLACEMENT_DRIFT');
  return sorted(rows.map(r=>r.placement_id));
 }
 async function gesture(key,endpoint,button,validate,statuses=[200,201]){
  await button.waitFor({state:'visible',timeout:30000});check(await button.count()===1&&await button.isEnabled(),'LOCAL_IMPORT_SHIPMENT_BUTTON');
  return post(director,key,endpoint,validate,()=>humanClick(page,button),statuses);
 }
 async function reread(ref,id,box,stage,scanned){
  const res=await page.request.get(R4+'/'+encodeURIComponent(ref)),d=await res.json(),units=d.hub_units,boxes=d.box_journey?.boxes;
  check(res.ok()&&d.shipment?.id===id&&d.shipment.reference===ref&&d.shipment.stage===stage&&Array.isArray(units)&&units.length===1&&units[0].unit_id===box.id&&units[0].reference===box.reference&&units[0].state==='DISPATCHED'&&Array.isArray(units[0].contents)&&units[0].contents.every(r=>r.order_ref===order.reference)&&equal(contentSignature(units[0].contents.map(r=>({line_id:r.purchase_line_id,po_id:r.purchase_order_id,sku_id:r.product_sku_id,quantity:r.quantity}))),contentSignature(box.lines))&&Array.isArray(boxes)&&boxes.length===1&&boxes[0].unit_id===box.id&&boxes[0].reference===box.reference&&boxes[0].proofs?.length===(scanned?1:0),'LOCAL_IMPORT_R4_SHIPMENT_API_SCOPE');
  if(scanned)check(boxes[0].proofs[0].event_type==='HUB_HANDOVER'&&boxes[0].proofs[0].actor_id===director.identity.id&&boxes[0].proofs[0].proof_ref===scanned,'LOCAL_IMPORT_R4_HANDOVER_API_PROOF');
  return d;
 }
 const edge=scenario==='N16',inline=typeof onN16==='function',exerciseN16=edge||inline,action=edge?'N16_BOX_NOT_DISPATCHED_FROZEN':'HUB_SHIPMENT',attempts=[];if(exerciseN16)check(plans.length===1&&typeof probe==='function'&&(!inline||scenario==='M01'),'LOCAL_N16_SCOPE');
 const negative=exerciseN16?req('./scripts/recette/canonical/negative-scenarios'):null;
 stage(action);
 const shippedAllocations=new Set();
 for(const box of plans){
  await attest();
  const ids=exactPlacement(await placement(box),box),before=(await boxState(box))[0];
  const existingLinks=await links(box);
  const dispatched=retainedShipment?.dispatched===true;
  check(!dispatched||scenario==='M06'&&plans.length===1&&box.id===retainedShipment.box_id,'LOCAL_C04_RESUME_DISPATCH_SCOPE');
  check(before?.reference===box.reference&&before.state===(dispatched?'DISPATCHED':'PACKED')&&before.unit_type==='MARKET_PARCEL'&&existingLinks.length===(retainedShipment?1:0),'LOCAL_IMPORT_SHIPMENT_BOX_PRECONDITION');
  // A dispatched carton may no longer be present in the packing work queue.
  // Exact placement, shipment link and the R4 API remain independently checked.
  const frame=dispatched?null:await ui.nativeHub(page);
  const match=dispatched?[]:(await ui.dossier(page)).boxes.filter(b=>b.unit_id===box.id&&b.reference===box.reference&&b.state==='PACKED'&&(retainedShipment?!!b.shipment_ref:!b.shipment_ref));
  if(!dispatched)check(match.length===1&&match[0].contents?.every(c=>box.allocations.includes(c.allocation_id)&&c.relais_code===box.relay&&c.effective_transport_rail===box.rail)&&match[0].contents.reduce((s,c)=>s+Number(c.qty),0)===box.units,'LOCAL_IMPORT_SHIPMENT_DOSSIER_SCOPE');
  const label=await q("SELECT id,short_alias,qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[box.id]);check(label.length===1&&/^KQ1_[A-F0-9]{32}$/.test(label[0].qr_value||'')&&/^[A-HJ-NP-Z2-9]{8}$/.test(label[0].short_alias||''),'LOCAL_IMPORT_SHIPMENT_LABEL');
  let ref,id;
  if(retainedShipment){
   check(scenario==='M06'&&plans.length===1&&box.id===retainedShipment.box_id,'LOCAL_C04_RESUME_SHIPMENT_SCOPE');
   if(dispatched){
    const rows=await q('SELECT reference FROM international_shipments WHERE id=$1',[existingLinks[0].shipment_id]);
    check(rows.length===1,'LOCAL_C04_RESUME_DISPATCH_SHIPMENT');
    ref=rows[0].reference;
   }else ref=match[0].shipment_ref;
   check(/^EXP-\d{4}-\d{4,}$/.test(ref||'')&&(dispatched||match[0].shipment_stage==='hub_ready'),'LOCAL_C04_RESUME_SHIPMENT_API');
   const rows=await ship(ref);check(rows.length===1&&rows[0].id===existingLinks[0].shipment_id&&rows[0].market===market&&rows[0].stage==='hub_ready'&&rows[0].hub_draft===true&&!rows[0].forwarder_name&&!rows[0].transport_mode,'LOCAL_C04_RESUME_SHIPMENT_PG');id=rows[0].id;
   const scanned=await q('SELECT label_id,allocation_id FROM hub_scan_label_box_scans WHERE box_unit_id=$1 AND removed_at IS NULL',[box.id]);
   check(scanned.length===3&&equal(sorted(scanned.map(x=>x.label_id)),sorted(retainedShipment.label_ids))&&equal(sorted(scanned.map(x=>x.allocation_id)),sorted(box.allocations)),'LOCAL_C04_RESUME_PACK_SCAN_DRIFT');
   const ord=await q('SELECT u.ordinal,u.label_id FROM order_reference_unit_labels u JOIN hub_scan_label_box_scans s ON s.label_id=u.label_id AND s.removed_at IS NULL WHERE u.order_id=$1 AND s.box_unit_id=$2 ORDER BY u.ordinal',[order.id,box.id]);
   check(equal(ord.map(x=>Number(x.ordinal)),box.ordinals)&&equal(sorted(ord.map(x=>x.label_id)),sorted(retainedShipment.label_ids))&&(await scanRead(id,box)).length===0,'LOCAL_C04_RESUME_PACK_ORDINAL_OR_CUSTODY_DRIFT');
   const weight=await q('SELECT gross_weight_kg FROM hub_physical_units WHERE id=$1',[box.id]);check(weight.length===1&&Number(weight[0].gross_weight_kg)===box.simulated_weight_kg,'LOCAL_C04_RESUME_PACK_WEIGHT_DRIFT');
   console.log('[VERT] expédition existante '+ref+' ; carton et trois scans rapprochés');
  }else{
  await ui.nativeDossier(frame,page,'ship:'+box.key);
  check(await frame.locator('[data-c14-reference]').count()===0,'LOCAL_IMPORT_SHIPMENT_REFERENCE_MUST_BE_SERVER');
  const opened=await gesture('open-shipment-'+box.id,API+'/boxes/shipment',frame.locator('[data-c14="shipment-open"]'),b=>equal(b,{hub_unit_ids:[]}),[201]);
  ref=opened.result?.reference;
  check(/^EXP-\d{4}-\d{4,}$/.test(ref||'')&&opened.result.stage==='hub_ready'&&opened.result.hub_units===0,'LOCAL_IMPORT_SHIPMENT_OPEN_RESPONSE');
  const row=await ship(ref);check(row.length===1&&row[0].market===market&&row[0].stage==='hub_ready'&&row[0].hub_draft===true,'LOCAL_IMPORT_SHIPMENT_OPEN_PG');id=row[0].id;
  check((await q('SELECT physical_unit_id FROM international_shipment_hub_units WHERE shipment_id=$1',[id])).length===0,'LOCAL_IMPORT_SHIPMENT_NOT_EMPTY');
  const selected=frame.locator('[data-c14-select]');await selected.locator('option[value='+JSON.stringify(ref)+']').waitFor({state:'attached'});if(await selected.inputValue()!==ref)await humanSelect(page,selected,ref);
  await humanFill(page,frame.locator('[data-c14-scan]'),scenario==='N36'?label[0].short_alias:label[0].qr_value);
  const attached=await gesture('attach-'+box.id,API+'/boxes/'+box.id+'/shipment',frame.locator('[data-c14="shipment-attach"]'),b=>equal(b,{shipment_reference:ref}));
  check(attached.unit_id===box.id&&attached.shipment_id===id&&attached.shipment_reference===ref&&attached.already_attached===false,'LOCAL_IMPORT_SHIPMENT_ATTACH_RESPONSE');
  }
  const linked=await q('SELECT physical_unit_id,attached_by FROM international_shipment_hub_units WHERE shipment_id=$1',[id]);
  check(linked.length===1&&linked[0].physical_unit_id===box.id&&linked[0].attached_by===director.identity.id,'LOCAL_IMPORT_SHIPMENT_ATTACH_PG');
  exactPlacement(await placement(box),box,ids);
  if(exerciseN16){
   const scope={orderId:order.id,boxRef:box.reference,shipmentRef:ref};
   const before=await negative.snapN16(db,scope),custody=await scanRead(id,box);
   check(before.box_state==='PACKED'&&before.shipment_stage==='hub_ready'&&!before.forwarder&&before.parcel_shipped===0&&custody.length===0,'LOCAL_N16_EARLY_SCOPE');
   const body={to_stage:'handed_over',forwarder_name:'SIM-LOCAL-TRANSITAIRE-'+ref,transport_mode:box.mode,proof_ref:'SIM-LOCAL-N16-EARLY-'+ref};
   if(inline)onN16('begin',{box_id:box.id,box_ref:box.reference,shipment_ref:ref});
   const r=await probe(director,'n16-early',R4+'/'+encodeURIComponent(ref)+'/transition',body);
   const after=await negative.snapN16(db,scope),custodyAfter=await scanRead(id,box);
   check([400,409,422].includes(r.http)&&equal(after,before)&&equal(custodyAfter,custody),'LOCAL_N16_EARLY_HANDOVER_EFFECT');
   attempts.push({label:'early-handover',http:r.http,code:r.code,via:'AUTHENTICATED_API_PROBE'});
   if(inline)onN16('early',{before,after,custody_before:custody,custody_after:custodyAfter,attempt:attempts[0]});
  }
  if(overlayProof){
   for(const asset of [overlayProof,overlayProof.qr_fix].filter(Boolean)){
    const response=await page.request.get(BASE+asset.asset,{headers:{'cache-control':'no-cache'},maxRedirects:0});
    check(response.ok()&&require('node:crypto').createHash('sha256').update(await response.body()).digest('hex')===asset.sha256,'LOCAL_KOMBOX_OVERLAY_HTTP_DRIFT');
   }
   console.log('[VERT] Correctif produit servi par le runtime local ; empreinte vérifiée');
  }
  if(!dispatched){
  const reloaded=await ui.dossier(page);check(reloaded.boxes.filter(b=>b.unit_id===box.id&&b.reference===box.reference&&b.shipment_ref===ref&&b.shipment_stage==='hub_ready'&&b.state==='PACKED').length===1,'LOCAL_IMPORT_SHIPMENT_ATTACH_API');
  console.log('[VERT] rattachement confirmé API/PG ; retour atelier KOMBOX');
  // A fresh iframe initially contains the frozen demo DOM. Wait for the
  // authenticated live bridge before opening the workshop, not just its nav.
  const verify=frame.locator('[data-do="verify-box"][data-id='+JSON.stringify(box.reference)+']');
  async function dispatchDiagnostic(error){
   const info=await frame.locator('#app').evaluate((el,ref)=>{
    const state=typeof S==='undefined'?null:S;
    const projected=(state?.boxes||[]).filter(x=>x.id===ref).map(x=>({id:x.id,state:x.state,verified:x.verified,group:x.group,ship:x.ship}));
    const server=(state?._hub?.boxes||[]).filter(x=>x.reference===ref).map(x=>({reference:x.reference,state:x.state,market:x.market,shipment:x.shipment}));
    const buttons=[...el.querySelectorAll('[data-do="verify-box"]')].map(b=>({id:b.dataset.id,hidden:b.hidden,visible:!!b.getClientRects().length,disabled:b.disabled}));
    let loadedAdapterVerified=null;
    try{loadedAdapterVerified=window.V42Adapter.build({session:{role:'agent_hub'},board:{},dossiers:{KM:{boxes:[{reference:'PROJECTION-TEST',state:'PACKED',contents:[]}]}}}).boxes[0].verified;}catch{}
    // Pure HTML generation only: no render(), no state mutation, no request.
    const probe=fn=>{try{const html=fn();return {ok:true,length:typeof html==='string'?html.length:null};}catch(e){return {ok:false,error:String(e?.stack||e?.message||e).slice(0,2000)};}};
    const packingProbe=probe(()=>packing('all'));
    const oversizedBoxRefs=(state?.boxes||[]).filter(b=>new TextEncoder().encode(String(b.id)).length>32).map(b=>({id:b.id,group:b.group}));
    const scopedPackingProbe=probe(()=>v38OldPack('all'));
    return {packingProbe,scopedPackingProbe,oversizedBoxRefs,hydrated:!!state?._hub,actor:state?.actor,canWrite:state?._hub?.canWrite,consultation:state?._context?.consultation,view:typeof view==='undefined'?null:view,filter:typeof filter==='undefined'?null:filter,packFilter:typeof packFilter==='undefined'?null:packFilter,loadedAdapterVerified,projected,server,headings:[...el.querySelectorAll('h1,h2')].slice(0,12).map(x=>x.textContent.trim()),workshopOptions:[...el.querySelectorAll('#packFilter option')].map(o=>({value:o.value,selected:o.selected})),cards:[...el.querySelectorAll('.workspace-box b.code')].map(x=>x.textContent.trim()).filter(x=>x===ref),buttons:buttons.filter(x=>x.id===ref),liveAux:!!el.querySelector('[data-r1-aux]')};
   },box.reference,{timeout:3000}).catch(()=>null);
   console.log('[DIAG KOMBOX] '+JSON.stringify({error:String(error?.message||error).slice(0,1000),browserErrors,info}));
   const name='10-dispatch-diagnostic-'+Date.now();try{await shot(director,name);console.log('[DIAG KOMBOX CAPTURE] '+name+'.png');}catch{}
  }
  try{
   await frame.locator('[data-r1-aux]').waitFor({state:'attached',timeout:20000});
   console.log('[VERT] projection Hub vivante chargée');
   const title=frame.getByRole('heading',{name:'Atelier multi-KOMBOX',exact:true});
   await ui.nativeDossier(frame,page,'pack:all');
   try{await title.waitFor({state:'visible',timeout:5000});}
   catch(e){
    // Re-open through the board once if a late shell context refresh closed
    // the tab. This is navigation only, before any dispatch write.
    const board=frame.getByRole('navigation',{name:'Dossiers ouverts'}).getByRole('button',{name:'Tableau',exact:true});
    await humanClick(page,board);
    const tile=frame.locator('#app [data-do="open"][data-id="pack:all"]');
    await tile.waitFor({state:'visible',timeout:15000});
    check(await tile.count()===1,'LOCAL_IMPORT_SHIPMENT_PACK_TILE_SCOPE');
    await humanClick(page,tile);
    await title.waitFor({state:'visible',timeout:15000});
   }
   const filterControl=frame.locator('#packFilter');
   await filterControl.waitFor({state:'visible',timeout:10000});
   check(await filterControl.count()===1,'LOCAL_IMPORT_SHIPMENT_PACK_FILTER_SCOPE');
   if(await filterControl.inputValue()!=='ALL')await humanSelect(page,filterControl,'ALL');
   console.log('[RUNNING] vérification QR du carton '+box.reference);
   await verify.waitFor({state:'attached',timeout:10000}).catch(()=>{throw Error('LOCAL_IMPORT_SHIPMENT_VERIFY_BOX_CONTROL_MISSING');});
   check(await verify.count()===1,'LOCAL_IMPORT_SHIPMENT_VERIFY_BOX_CONTROL_SCOPE');
   const others=frame.locator('details.other-boxes').filter({has:verify});
   if(await others.count()===1&&!await others.evaluate(e=>e.open))await humanClick(page,others.locator('summary').first());
   check(await verify.isVisible(),'LOCAL_IMPORT_SHIPMENT_VERIFY_BOX_CONTROL_HIDDEN');
  }catch(e){await dispatchDiagnostic(e);throw e;}
  await ui.manualScan(frame,page);const dispatchCode=scenario==='N36'?label[0].short_alias:label[0].qr_value;await humanFill(page,frame.locator('#boxScan'),dispatchCode);
  await gesture('dispatch-'+box.id,API+'/boxes/'+box.id+'/advance',frame.locator('[data-do="verify-box"][data-id='+JSON.stringify(box.reference)+']'),b=>equal(b,{to_state:'DISPATCHED',box_qr_scan:dispatchCode,label_applied_confirmed:true}));
  }
  check((await boxState(box))[0]?.state==='DISPATCHED'&&(await ship(ref))[0]?.stage==='hub_ready'&&(await scanRead(id,box)).length===0,'LOCAL_IMPORT_SHIPMENT_DISPATCH_PG');
  exactPlacement(await placement(box),box,ids);
  await reread(ref,id,box,'hub_ready',null);
  if(dispatched)console.log('[VERT] REPRISE DISPATCH : ACK HTTP, API et PostgreSQL rapprochés ; aucun POST rejoué');
  const entry=new URL('/admin',BASE);entry.hash=new URLSearchParams({shippingMarket:market,shipment:ref}).toString();
  console.log('[RUNNING] R4 navigation native '+ref);
  await nav.navigateNative(page,entry.href,'LOCAL_IMPORT_R4_NATIVE_REQUIRED');
  console.log('[RUNNING] R4 Manifestes & preuves');
  try{
   await nav.openProofPanel(page);
  }catch(error){
   const state=await page.evaluate(()=>({
    shippingBoot:typeof window.V43ShippingBoot?.mount,
    shippingAdapter:typeof window.V43ShippingAdapter?.load,
    shippingWriter:typeof window.V43ShippingWriter,
    transport:typeof window.KomerceV44Transport,
    journeyPanel:typeof window.KomerceInternationalJourneyPanel,
    logisticsPresentation:typeof window.KomerceV44LogisticsPresentation,
    unavailable:[...document.querySelectorAll('[role="status"]')].map(e=>e.textContent.trim()).filter(t=>/indisponible|impossible/i.test(t)).slice(0,8)
   })).catch(()=>null);
   console.log('[DIAG R4] '+JSON.stringify({error:String(error?.message||error).slice(0,2000),shippingAssets,shippingConsole,browserErrors,state}));
   throw error;
  }
  console.log('[VERT] R4 lecteur de dossier visible');
  const form=page.locator('[data-wform="boxScan"]');await form.waitFor({state:'visible',timeout:25000});check(await form.locator('[name="reference"]').inputValue()===ref&&await form.locator('[name="event_type"]').inputValue()==='HUB_HANDOVER','LOCAL_IMPORT_R4_SCAN_SCOPE');
  await page.locator('[data-carrier-box='+JSON.stringify(box.reference)+']').waitFor({state:'visible',timeout:25000});
  const proof='SIM-LOCAL-HUB-HANDOVER-'+ref,body={event_type:'HUB_HANDOVER',qr_code:label[0].short_alias,confirmed:true,proof_ref:proof};
  await humanFill(page,form.locator('[name="qr_code"]'),body.qr_code);await humanFill(page,form.locator('[name="proof_ref"]'),proof);await humanCheck(page,form.locator('[name="confirmed"]'));
  const scanned=await gesture('handover-scan-'+box.id,R4+'/'+encodeURIComponent(ref)+'/box-scan',form.locator('[data-w="boxScan"]'),b=>equal(b,body),[201]);
  check(scanned.ok===true&&scanned.result?.confirmed===true&&scanned.result.event_type==='HUB_HANDOVER'&&scanned.result.box_unit_id===box.id&&scanned.result.shipment_reference===ref,'LOCAL_IMPORT_R4_SCAN_RESPONSE');
  const scans=await scanRead(id,box);check(scans.length===1&&scans[0].event_type==='HUB_HANDOVER'&&scans[0].actor_id===director.identity.id&&scans[0].label_id===label[0].id&&scans[0].proof_ref===proof,'LOCAL_IMPORT_R4_SCAN_PG');
  await reread(ref,id,box,'hub_ready',proof);
  const transition=page.locator('[data-wform="transition"]');check(await transition.locator('[name="reference"]').inputValue()===ref,'LOCAL_IMPORT_R4_TRANSITION_SCOPE');
  const hand={to_stage:'handed_over',forwarder_name:'SIM-LOCAL-TRANSITAIRE-'+ref,transport_mode:box.mode,proof_ref:'SIM-LOCAL-HANDOFF-'+ref};
  await humanSelect(page,transition.locator('[name="to_stage"]'),hand.to_stage);await humanFill(page,transition.locator('[name="forwarder_name"]'),hand.forwarder_name);await humanSelect(page,transition.locator('[name="transport_mode"]'),hand.transport_mode);await humanFill(page,transition.locator('[name="proof_ref"]'),hand.proof_ref);
  const moved=await gesture('handover-'+box.id,R4+'/'+encodeURIComponent(ref)+'/transition',transition.locator('[data-w="transition"]'),b=>equal(b,hand),[200]);
  check(moved.ok===true&&moved.result?.reference===ref&&moved.result.from_stage==='hub_ready'&&moved.result.stage==='handed_over'&&Array.isArray(moved.result.client_parcels_shipped),'LOCAL_IMPORT_R4_TRANSITION_RESPONSE');
  const current=(await ship(ref))[0],events=await q("SELECT actor_id,proof_ref FROM international_shipment_events WHERE shipment_id=$1 AND event_type='stage_changed' AND from_stage='hub_ready' AND to_stage='handed_over'",[id]);
  check(current?.stage==='handed_over'&&current.forwarder_name===hand.forwarder_name&&current.transport_mode===box.mode&&events.length===1&&events[0].actor_id===director.identity.id&&events[0].proof_ref===hand.proof_ref,'LOCAL_IMPORT_R4_TRANSITION_PG');
  await reread(ref,id,box,'handed_over',proof);
  exactPlacement(await placement(box),box,ids);
  box.lines.forEach(a=>shippedAllocations.add(a.allocation_id));
  const items=await allItems();
  check(items.length===beforeItems.length&&items.every(i=>beforeItems.some(b=>b.id===i.id&&b.order_item_id===i.order_item_id&&b.quantity===i.quantity&&b.parcel_id===i.parcel_id)&&i.qty_shipped>=0&&i.qty_shipped<=i.quantity),'LOCAL_IMPORT_R4_PARCEL_LINEAGE');
  // Do not mark a whole parcel shipped until every item is physically covered.
  const byItem=new Map();for(const a of physical.allocations.filter(a=>shippedAllocations.has(a.allocation_id)))byItem.set(a.order_item_id,(byItem.get(a.order_item_id)||0)+a.quantity);
  check([...totals].every(([item])=>items.filter(i=>i.order_item_id===item).reduce((n,i)=>n+i.qty_shipped,0)===(byItem.get(item)||0)),'LOCAL_IMPORT_R4_SHIPPED_QUANTITY_DRIFT');
  const parcelIds=[...new Set(items.map(i=>i.parcel_id))];for(const pid of parcelIds){const rs=items.filter(i=>i.parcel_id===pid),full=rs.every(i=>i.qty_shipped===i.quantity);check(rs.every(i=>i.parcel_status===(full?'shipped':'preparation')),'LOCAL_IMPORT_R4_PARTIAL_PARCEL_STATUS');}
  const parcelEvents=await q("SELECT p.reference,e.actor_id,e.metadata FROM parcel_events e JOIN parcels p ON p.id=e.parcel_id WHERE p.order_id=$1 AND e.event_type='shipped' AND e.metadata->>'shipment_id'=$2",[order.id,id]);
  check(equal(sorted(parcelEvents.map(e=>e.reference)),sorted(moved.result.client_parcels_shipped))&&parcelEvents.every(e=>e.actor_id===director.identity.id&&e.metadata?.proof_ref===hand.proof_ref),'LOCAL_IMPORT_R4_PARCEL_EVENT_DRIFT');
  if(exerciseN16){
   const scope={orderId:order.id,boxRef:box.reference,shipmentRef:ref},baseline=await negative.snapN16(db,scope),custody=await scanRead(id,box);
   const one=box.lines[0],article=await q("SELECT l.qr_value FROM hub_scan_labels l JOIN hub_scan_label_box_scans s ON s.label_id=l.id WHERE s.box_unit_id=$1 AND s.removed_at IS NULL AND l.allocation_id=$2 ORDER BY l.unit_number LIMIT 1",[box.id,one.allocation_id]);
   check(article.length===1,'LOCAL_N16_ARTICLE_SCOPE');
   const b=API+'/boxes/'+box.id;
   const plans=[['detach',{},b+'/detach'],['fill',{from_unit_id:one.receipt_unit_id,allocation_id:one.allocation_id,quantity:1,box_reference_scan:label[0].qr_value,evidence_method:'SCAN',evidence_code:article[0].qr_value},b+'/fill'],['close',{box_reference_scan:label[0].qr_value,weight_kg:2},b+'/close'],['advance',{to_state:'PACKED'},b+'/advance']];
   for(const [key,body,endpoint] of plans){
    const r=await probe(director,'n16-'+key,endpoint,body);
    check([400,409,422].includes(r.http),'LOCAL_N16_POST_HANDOVER_MUTATION_ACCEPTED');
    await negative.oracleN16(db,{...scope,baseline});check(equal(await scanRead(id,box),custody),'LOCAL_N16_CUSTODY_MUTATED');
    attempts.push({label:key,http:r.http,code:r.code,via:'AUTHENTICATED_API_PROBE'});
   }
   const screenshot=await shot(director,'n16-frozen');
   if(edge){pass(action,{attempts,box_id:box.id,shipment_ref:ref,screenshot});stage('N16_BOX_FROZEN_ORACLE');}
   const oracle=await negative.oracleN16(db,{...scope,baseline});
   if(edge){pass('N16_BOX_FROZEN_ORACLE',{oracle});return {scenario,attempts,oracle};}
   onN16('finish',{attempts,baseline,oracle,custody_before:custody,custody_after:await scanRead(id,box),screenshot});
  }
  results.push({shipment_id:id,shipment_ref:ref,stage:'handed_over',box_id:box.id,box_ref:box.reference,market,transport_mode:box.mode,allocations:box.allocations,units:box.units,ordinals:box.ordinals,hub_proof:proof,handoff_proof:hand.proof_ref,actor_id:director.identity.id});
 }
 const final=await allItems();check(final.every(i=>i.qty_shipped===i.quantity&&i.parcel_status==='shipped')&&final.reduce((n,i)=>n+i.qty_shipped,0)===physical.units,'LOCAL_IMPORT_R4_FINAL_SHIPPED_SCOPE');
 pass('HUB_SHIPMENT',{shipments:results,parcel_ids:[...new Set(final.map(i=>i.parcel_id))],units:physical.units,screenshot:await shot(director,'10-handover'),physical_event_simulated:true});
 return {shipments:results,parcel_items:final};
}
module.exports={importOrdinalScope,contentSignature,bindBoxes,run};
