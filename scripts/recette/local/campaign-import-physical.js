/** @komerce-arch-lite
 * @role g6-local-import-physical
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose Native Hub receiving and direct KOMBOX consolidation per exact PO/line/ordinal, isolated local rehearsal only.
 * @impact-areas recette, hub, logistics, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(v,c)=>{if(!v)throw Error(c)};
const sorted=x=>[...x].sort();
// The runtime is pinned separately from this runner. Use its existing native
// humanClick contract, not newer optional arguments on its humanCheck helper.
async function checkReceiptLabel(page,input,humanClick){
 check(await input.count()===1,'LOCAL_IMPORT_RECEIPT_CONTROL_SCOPE');
 if(await input.isChecked())return;
 check(await input.isEnabled(),'LOCAL_IMPORT_RECEIPT_CONTROL_DISABLED');
 const label=input.locator('xpath=parent::label');
 check(await label.count()===1,'LOCAL_IMPORT_RECEIPT_LABEL_SCOPE');
 await humanClick(page,label);
 check(await input.isChecked(),'LOCAL_IMPORT_RECEIPT_LABEL_NOT_CHECKED');
}
function planReceipt(po,order,rows,{authCount=2}={}){
 check(po.trigger_mode==='manual'&&Array.isArray(po.lines)&&po.lines.length>0&&rows.length===po.lines.length,'LOCAL_IMPORT_RECEIPT_LINE_COUNT');
 const byId=new Map(po.lines.map(l=>[l.id,l]));
 check(byId.size===po.lines.length&&new Set(rows.map(r=>r.id)).size===rows.length&&new Set(rows.map(r=>r.product_sku_id)).size===rows.length,'LOCAL_IMPORT_RECEIPT_DUPLICATE_SKU');
 const lines=rows.map(r=>{
  const l=byId.get(r.id);
  check(l&&r.purchase_order_id===po.id&&r.order_id===order.id&&r.simulation_scope==='G6-LOCAL'&&r.fulfillment_source==='IMPORT'&&r.payment_status==='paid'&&r.po_status==='confirmed'&&r.supplier_id===po.supplier_id&&UUID.test(r.product_sku_id||'')&&Number(r.quantity)===l.quantity&&Number(r.confirmed_quantity)===l.quantity&&Number(r.received)===0&&Number(r.allocations)===0&&Number(r.confirmed_unit_price??r.supplier_unit_price)===l.unit_price&&(r.confirmed_currency||r.supplier_currency)===l.currency&&r.auth_count===authCount&&r.external_count===0,'LOCAL_IMPORT_RECEIPT_SCOPE_DRIFT');
  return {line_id:l.id,sku_id:r.product_sku_id,order_item_id:r.order_item_id,quantity:l.quantity};
 });
 return {po_id:po.id,reference:'SUPPLIER_PACKAGE-'+po.id,proof:'SIM-LOCAL-RECEIPT-'+po.id,lines};
}
function receiptPayload(plan){
 return {reference:plan.reference,contents:plan.lines.map(l=>({purchase_order_id:plan.po_id,product_sku_id:l.sku_id,quantity:l.quantity,evidence_method:'MANUAL',evidence_ref:plan.proof}))};
}
function qualityPayload(plan){
 return {purchase_order_id:plan.po_id,reference:plan.reference,physical_confirmed:true,observations:plan.lines.map(l=>({product_sku_id:l.sku_id,received_quantity:l.quantity,rejected_quantity:0,quantity_confirmed:true,evidence_method:'MANUAL',evidence_ref:plan.proof}))};
}
function matchesQuality(body,plan){
 if(!body||!Array.isArray(body.observations))return false;
 const norm=b=>({...b,observations:[...b.observations].sort((a,b)=>String(a.product_sku_id).localeCompare(String(b.product_sku_id)))});
 return equal(norm(body),norm(qualityPayload(plan)));
}
function matchesReceipt(body,plan){
 if(!body||!Array.isArray(body.contents))return false;
 const norm=b=>({...b,contents:[...b.contents].sort((a,b)=>String(a.product_sku_id).localeCompare(String(b.product_sku_id)))});
 return equal(norm(body),norm(receiptPayload(plan)));
}
function receiptResponse(json,plan,order){
 const u=json?.unit,alloc=json?.allocations;
 check(json?.quarantined===false&&json?.reconciliation_pending!==true&&UUID.test(json?.operation_id||'')&&UUID.test(u?.id||'')&&u.reference===plan.reference&&u.state==='RECEIVED'&&u.unit_type==='SUPPLIER_PACKAGE'&&Array.isArray(alloc)&&alloc.length===plan.lines.length,'LOCAL_IMPORT_RECEIPT_RESPONSE_SCOPE');
 const result=alloc.map(r=>{
  const a=r.allocation,l=plan.lines.find(l=>l.sku_id===a?.product_sku_id);
  check(l&&UUID.test(a.id||'')&&a.purchase_order_id===plan.po_id&&a.order_id===order.id&&Number(a.quantity)===l.quantity&&Number(r.quantity)===l.quantity,'LOCAL_IMPORT_RECEIPT_RESPONSE_LINE');
  return {...l,allocation_id:a.id,receipt_unit_id:u.id,po_id:plan.po_id,receipt_reference:plan.reference};
 });
 check(new Set(result.map(l=>l.allocation_id)).size===result.length&&new Set(result.map(l=>l.line_id)).size===plan.lines.length,'LOCAL_IMPORT_RECEIPT_RESPONSE_DUPLICATE');
 return result;
}
function workshopPlan(allocations,fillable,market,effectiveRail){
 check(allocations.length>0&&new Set(allocations.map(x=>x.allocation_id)).size===allocations.length,'LOCAL_IMPORT_ALLOCATIONS_INVALID');
 const groups=new Map();
 for(const a of allocations){
  const found=fillable.filter(x=>x.allocation_id===a.allocation_id);
  check(found.length===1,'LOCAL_IMPORT_FILLABLE_NOT_UNIQUE');const f=found[0];
  const rail=f.effective_transport_rail,mode={SEA_STANDARD:'SEA',AIR_EXPRESS:'AIR'}[rail],relay=f.relais_code;
  check(f.purchase_order_id===a.po_id&&f.from_unit_id===a.receipt_unit_id&&Number(f.quantity)===a.quantity&&rail===effectiveRail(f.requested_transport_rail)&&mode&&/^[A-Z0-9_-]+$/i.test(relay||''),'LOCAL_IMPORT_FILLABLE_SCOPE_DRIFT');
  const key=[market,relay,mode].join('|');
  if(!groups.has(key))groups.set(key,{key,market,relay,rail,mode,allocations:[]});
  groups.get(key).allocations.push(a);
 }
 return [...groups.values()];
}
function section(src,start,end){const i=src.indexOf(start),j=src.indexOf(end,i+start.length);check(i>=0&&j>i,'LOCAL_IMPORT_PHYSICAL_CANONICAL_ANCHOR');return src.slice(i,j);}
function controls(root,req,market,gestures){
 const src=fs.readFileSync(path.join(root,'scripts/recette/g6-hub-kombox-direct-chromium.js'),'utf8');
 const block=section(src,'async function nativeHub(','async function nativeKombox(').replace("require('./v44-r1-browser-controls')","req('./scripts/recette/v44-r1-browser-controls')");
 const bindings={...gestures,req,MK:{code:market},check};
 const native=new Function(...Object.keys(bindings),block+'\nreturn {nativeHub,dossier,manualScan,nativeDossier,nativePack,articleScanPlan};')(...Object.values(bindings));
 return {...native,printSource:section(src,'async function printLabels(','// Real native V44 controls only')};
}
async function run({root,req,db,market,order,pos,director,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,humanCheck,scenario='M01',probe=null,foreignArticle=null,mixedCheckpoint=null,freshDirector=null,retainedReceipt=null,packingActor=null}){
 let page=director.page;const BASE='http://127.0.0.1:3917',API='/api/admin/workspaces/operations/market/'+market;
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const fresh=async()=>{if(scenario==='M06'&&freshDirector){director=await freshDirector();page=director.page;}};
 const gestures={humanGoto,humanClick,humanFill,humanSelect,humanCheck},ui=controls(root,req,market,gestures);
 const {effectiveRail}=req('./services/hub-combox-destination-guard');
 const printReport={events:[]};const printLabels=new Function('BASE','V44','check','humanClick','REF','report','save',ui.printSource+'\nreturn printLabels;')(BASE,true,check,humanClick,order.reference,printReport,()=>{});
 async function poRef(poId){
  const r=await page.request.get('/api/hub/board?view=po'),d=await r.json(),rows=d.purchase_orders?.filter(p=>p.id===poId&&p.market===market)||[];
  check(r.ok()&&rows.length===1&&/^[A-Za-z0-9_.:-]+$/.test(rows[0].reference),'LOCAL_IMPORT_PHYSICAL_PO_BOARD');return rows[0].reference;
 }
 async function openPo(frame,ref,{initial=false}={}){
  const id=JSON.stringify(ref),nav=frame.getByRole('navigation',{name:'Dossiers ouverts'});
  const card=frame.locator('#app .board .ticket[data-do="open"][data-id='+id+']'),tab=frame.locator('[data-do="hub-tab-focus"][data-id='+id+']');
  let action='wait-dossier';
  try{
   // A fresh C04 context starts on the board asynchronously: wait exactly as
   // the proven purchase adapter does, rather than clicking Tableau mid-load.
   if(!initial&&!await tab.isVisible()&&!await card.isVisible()){
    action='return-board';await humanClick(page,nav.getByRole('button',{name:'Tableau',exact:true}));
   }
   action='wait-dossier';await tab.or(card).first().waitFor({state:'visible',timeout:25000});
   action='open-dossier';
   if(await tab.isVisible()){check(await tab.count()===1,'LOCAL_IMPORT_PHYSICAL_PO_TAB');if(await tab.getAttribute('aria-current')!=='page')await humanClick(page,tab);}
   else{check(await card.count()===1,'LOCAL_IMPORT_PHYSICAL_PO_CARD');await humanClick(page,card);}
   action='active-dossier';await frame.locator('[data-do="hub-tab-focus"][aria-current="page"][data-id='+id+']').waitFor({timeout:20000});
   console.log('[VERT] dossier actif '+ref);
  }catch(e){
   if(e.name!=='TimeoutError')throw e;
   console.log('[DIAG] dossier '+ref+' action='+action+' ; '+String(e.message).slice(0,1200));
   console.log('[DIAG] nav='+await nav.innerText({timeout:2000}).catch(()=>'<absente>')+' ; cartes='+await frame.locator('#app .board .ticket').count().catch(()=>-1));
   throw Error('LOCAL_IMPORT_PHYSICAL_'+action.toUpperCase().replaceAll('-','_')+'_TIMEOUT');
  }
 }
 async function gesture(key,endpoint,button,validate,statuses=[200,201]){
  await button.waitFor({state:'visible',timeout:30000});check(await button.count()===1&&await button.isEnabled(),'LOCAL_IMPORT_PHYSICAL_BUTTON_SCOPE');
  const previous=await button.elementHandle();check(previous,'LOCAL_IMPORT_PHYSICAL_BUTTON_HANDLE');
  try{const r=await post(director,key,endpoint,validate,()=>humanClick(page,button),statuses);await previous.waitForElementState('hidden',{timeout:30000});return r;}finally{await previous.dispose().catch(()=>{});}
 }
 const readPo=po=>q(`SELECT pl.id,pl.purchase_order_id,pl.product_sku_id,pl.order_item_id,pl.quantity,pl.confirmed_quantity,pl.confirmed_unit_price,pl.confirmed_currency,pl.supplier_unit_price,pl.supplier_currency,pl.supplier_id,
  o.id order_id,o.simulation_scope,o.payment_status::text,oi.fulfillment_source::text,p.status::text po_status,
  (SELECT COALESCE(sum(v.received_quantity),0)::int FROM v_purchase_line_progress v WHERE v.line_id=pl.id) received,
  (SELECT count(*)::int FROM hub_purchase_allocations a WHERE a.purchase_line_id=pl.id) allocations,
  (SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=p.id AND a.authorization_type IN ('purchase_commitment','supplier_payment')) auth_count,
  ((SELECT count(*)::int FROM supplier_execution_orders e WHERE e.purchase_order_id=p.id)+(SELECT count(*)::int FROM supplier_execution_payments e WHERE e.purchase_order_id=p.id)) external_count
  FROM purchase_lines pl JOIN purchase_orders p ON p.id=pl.purchase_order_id JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id WHERE p.id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.id`,[po.id]);
 const readAlloc=()=>q(`SELECT a.id allocation_id,a.purchase_order_id po_id,a.purchase_line_id line_id,a.order_item_id,a.quantity::int quantity,a.product_sku_id sku_id,u.id receipt_unit_id,u.reference receipt_reference,u.state::text receipt_state,p.quantity::int received_quantity,p.removed_at,p.evidence_method::text,p.evidence_ref,p.created_by
  FROM hub_purchase_allocations a JOIN hub_physical_unit_placements p ON p.allocation_id=a.id AND p.operation_type='RECEIVE'
  JOIN hub_physical_units u ON u.id=p.physical_unit_id WHERE a.order_id=$1 ORDER BY a.id`,[order.id]);
 const readLabels=()=>q(`SELECT l.id::text label_id,l.short_alias,l.qr_value,l.allocation_id FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id WHERE a.order_id=$1 AND l.target_type='ARTICLE' ORDER BY l.allocation_id,l.unit_number`,[order.id]);
 const readBox=id=>q('SELECT id,reference,state::text,unit_type::text,gross_weight_kg FROM hub_physical_units WHERE id=$1',[id]);
 const readScans=id=>q('SELECT label_id,allocation_id,box_unit_id FROM hub_scan_label_box_scans WHERE box_unit_id=$1 AND removed_at IS NULL ORDER BY label_id',[id]);
 const readPlacements=id=>q('SELECT placement_id,box_unit_id,bag_unit_id,allocation_id,quantity FROM hub_box_effective_placements WHERE box_unit_id=$1 ORDER BY placement_id',[id]);
 const expectedUnits=pos.flatMap(p=>p.lines).reduce((n,l)=>n+l.quantity,0),all=[];
 check((scenario==='M03')===Boolean(mixedCheckpoint),'LOCAL_IMPORT_PHYSICAL_MIXED_SCOPE');
 const expectedOrdinals=(await q("SELECT u.ordinal FROM order_reference_units u JOIN order_items i ON i.id=u.order_item_id WHERE u.order_id=$1 AND i.order_id=$1 AND i.fulfillment_source='IMPORT' ORDER BY u.ordinal",[order.id])).map(x=>Number(x.ordinal));
 const ordinalScope=require('./campaign-import-departure').importOrdinalScope;
 check(ordinalScope(expectedOrdinals,expectedUnits,mixedCheckpoint?.local_ordinal),'LOCAL_IMPORT_PHYSICAL_ORDINAL_SCOPE');
 if(mixedCheckpoint)await mixedCheckpoint.isolation();
 check((await readLabels()).length===0,'LOCAL_IMPORT_PHYSICAL_RECONCILE_FIRST');
 if(!retainedReceipt)check((await readAlloc()).length===0,'LOCAL_IMPORT_PHYSICAL_RECONCILE_FIRST');
 const m06=scenario==='M06',negative=scenario==='N14',authCount=negative?1:2,receiptStage=negative?'N14_RECEIVING_QTY_ATTEMPTS':m06?'M06_RECEIVING':'HUB_RECEIVING',attempts=[];
 if(negative)check(pos.length===1&&pos[0].lines.length===1&&typeof probe==='function','LOCAL_N14_SCOPE');
 if(retainedReceipt){
  check((m06&&expectedUnits===3||scenario==='N16'&&pos.length===1)&&retainedReceipt.units===expectedUnits&&Array.isArray(retainedReceipt.allocations)&&retainedReceipt.allocations.length===pos.flatMap(x=>x.lines).length,'LOCAL_RESUME_RECEIPT_SCOPE');
  const actual=await readAlloc();
  check(actual.length===retainedReceipt.allocations.length&&new Set(actual.map(x=>x.allocation_id)).size===actual.length&&retainedReceipt.allocations.every(a=>actual.some(r=>r.allocation_id===a.allocation_id&&r.po_id===a.po_id&&r.line_id===a.line_id&&r.order_item_id===a.order_item_id&&r.sku_id===a.sku_id&&r.quantity===a.quantity&&r.received_quantity===a.quantity&&r.receipt_unit_id===a.receipt_unit_id&&r.receipt_reference===a.receipt_reference&&r.receipt_state===(a.receipt_contract==='QUALITY_V3'?'QUALITY_CHECKED':'RECEIVED')&&r.removed_at===null&&r.evidence_method==='MANUAL'&&r.evidence_ref==='SIM-LOCAL-RECEIPT-'+a.po_id&&r.created_by===director.identity.id)),'LOCAL_C04_RESUME_RECEIPT_PG_DRIFT');
  for(const po of pos){const rows=await readPo(po);check(rows.length===po.lines.length&&rows.every(x=>x.po_status==='hub_received'&&x.order_id===order.id&&x.payment_status==='paid'&&Number(x.received)===Number(x.quantity)&&x.allocations===1&&x.auth_count===2&&x.external_count===0),'LOCAL_C04_RESUME_RECEIPT_PO_DRIFT');}
  all.push(...retainedReceipt.allocations);await attest();console.log('[VERT] REPRISE : '+all.length+' réceptions conservées, aucune réception rejouée');
 }else{
 stage(receiptStage);
 for(const po of pos){
  await attest();const plan=planReceipt(po,order,await readPo(po),{authCount});
  await fresh();console.log('[RUNNING] reception dossier '+po.id);
  let frame;
  if(m06){
   // Replicate the navigation already proven for all C04 purchase dossiers.
   const response=await humanGoto(page,'/admin',{waitUntil:'domcontentloaded'});
   check(response?.headers()['x-admin-generation']==='v44-r0','G6_KOMBOX_V44_GENERATION');
   const mk=page.locator('#market');if(await mk.isVisible()&&await mk.inputValue()!==market)await humanSelect(page,mk,market);
   await humanClick(page,page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}));
   await humanClick(page,page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}));
   frame=page.frameLocator('iframe:visible');
  }else frame=await ui.nativeHub(page);
  const ref=await poRef(po.id);console.log('[RUNNING] dossier reception '+ref);
  const rec=await page.request.get('/api/scans/hub/receivable'),data=await rec.json(),candidates=data.purchase_orders?.filter(x=>x.purchase_order_id===po.id)||[];
  check(rec.ok()&&candidates.length===1&&Array.isArray(candidates[0].lines),'LOCAL_IMPORT_RECEIVABLE_PO_SCOPE');
  const active=candidates[0].lines.filter(x=>Number(x.remaining_quantity)>0);
  check(active.length===plan.lines.length&&new Set(active.map(x=>x.product_sku_id)).size===active.length&&active.every(x=>plan.lines.some(l=>l.sku_id===x.product_sku_id&&l.quantity===Number(x.remaining_quantity))),'LOCAL_IMPORT_RECEIVABLE_LINE_SCOPE');
  check((await q('SELECT id FROM hub_physical_units WHERE reference=ANY($1::text[])',[[plan.reference,'V3-'+plan.reference]])).length===0&&(await q('SELECT id FROM hub_supplier_receipt_checks WHERE reference=$1',[plan.reference])).length===0,'LOCAL_IMPORT_RECEIPT_REFERENCE_EXISTS');
  await openPo(frame,ref,{initial:m06});
  const panel=frame.locator('.receipt-work'),button=panel.locator('[data-quality-submit][data-id='+JSON.stringify(ref)+']');
  const physicalLink=frame.locator('[data-do="v14-physical"][data-id='+JSON.stringify(ref)+']');
  // A PO may be opened in purchase focus. Use its explicit native receipt action.
  if(await physicalLink.isVisible()){check(await physicalLink.count()===1,'LOCAL_IMPORT_RECEIPT_NAV_AMBIGUOUS');console.log('[RUNNING] Voir la réception '+ref);await humanClick(page,physicalLink);}
  const diagnostic=async(label,fn)=>{
   try{return await fn();}
   catch(e){
    if(e.name!=='TimeoutError')throw e;
    const state=await frame.locator('#app').evaluate(el=>({headings:[...el.querySelectorAll('h1,h2')].slice(0,12).map(x=>x.textContent.trim()),receipt:[...el.querySelectorAll('.receipt-work')].map(x=>({text:x.innerText.slice(0,500),rows:x.querySelectorAll('[data-quality-row]').length,buttons:[...x.querySelectorAll('button')].map(b=>({do:b.dataset.do||'',id:b.dataset.id||'',disabled:b.disabled,text:b.textContent.trim().slice(0,80)}))})),physicalLink:el.querySelectorAll('[data-do="v14-physical"]').length}),undefined,{timeout:2000}).catch(()=>null);
    console.log('[DIAG] '+label+' : '+String(e.message).slice(0,1600));console.log('[DIAG] '+JSON.stringify(state));
    throw Error('LOCAL_IMPORT_RECEIPT_'+label+'_TIMEOUT');
   }
  };
  await diagnostic('FORM',()=>button.waitFor({state:'visible',timeout:25000}));
  check(await button.count()===1,'LOCAL_IMPORT_RECEIPT_UI_SCOPE');
  const action=await diagnostic('ACTION',()=>button.getAttribute('data-do',{timeout:5000})),v3=action==='receive-quality';
  console.log('[VERT] formulaire réception '+ref+' '+action+' ; geste label natif runner');
  check(v3||action==='receive-legacy','LOCAL_IMPORT_RECEIPT_UI_ACTION');
  let ordered=active;
  if(v3){
   const supply=await page.request.get(API+'/supply'),snapshot=await supply.json();
   const eligibility=await page.request.get(API+'/supply/receipt-checks?purchase_order_id='+encodeURIComponent(po.id)),eligible=await eligibility.json();
   const pos=snapshot.purchase_orders?.filter(p=>p.id===po.id)||[];
   check(supply.ok()&&snapshot.market?.code===market&&snapshot.supplier_quality_v3_enabled===true&&eligibility.ok()&&eligible.eligible===true&&Array.isArray(eligible.checks)&&eligible.checks.length===0&&pos.length===1,'LOCAL_IMPORT_V3_RECEIPT_SCOPE');
   const lines=pos[0].lines?.filter(l=>l.missing>0)||[];
   check(lines.length===plan.lines.length&&new Set(lines.map(l=>l.product_sku_id)).size===lines.length&&lines.every(l=>plan.lines.some(p=>p.sku_id===l.product_sku_id&&p.quantity===l.missing)),'LOCAL_IMPORT_V3_RECEIPT_LINE_SCOPE');
   ordered=lines.map(l=>({product_sku_id:l.product_sku_id,product_name:l.product,remaining_quantity:l.missing}));
  }
  if(negative){
   const line=plan.lines[0],endpoint=v3?API+'/supply/receipt-checks':'/api/scans/hub/receive';
   // Same receipt contract as the actual V44 form, differing only in quantity.
   for(const [label,quantity] of [['excess',line.quantity+1],['negative',-1],['zero',0]]){
    const altered={...plan,reference:plan.reference+'-'+label,lines:[{...line,quantity}]};
    const r=await probe(director,'n14-'+label,endpoint,v3?qualityPayload(altered):receiptPayload(altered));
    check([400,409,422].includes(r.http)||(r.http===202&&r.quarantined===true),'LOCAL_N14_INVALID_RECEIPT_ACCEPTED_'+label.toUpperCase());
    const pg=await readPo(po);
    check(pg.length===1&&pg[0].po_status==='confirmed'&&Number(pg[0].received)===0&&pg[0].allocations===0&&pg[0].auth_count===1&&pg[0].external_count===0,'LOCAL_N14_INVALID_RECEIPT_EFFECT');
    attempts.push({label,quantity,http:r.http,code:r.code,via:'AUTHENTICATED_API_PROBE'});
   }
   await openPo(frame,ref);
  }
  check(await panel.locator('[data-quality-row]').count()===ordered.length,'LOCAL_IMPORT_RECEIPT_UI_LINE_COUNT');
  await diagnostic('REFERENCE',()=>humanFill(page,panel.locator('[data-quality-reference]'),plan.reference));
  for(let i=0;i<ordered.length;i++){
   const r=ordered[i],n=Number(r.remaining_quantity),row=panel.locator('[data-quality-row='+JSON.stringify(String(i))+']'),proof=panel.locator('[data-quality-proof='+JSON.stringify(String(i))+']');
   await diagnostic('ROW',async()=>check(await row.locator('td').first().innerText({timeout:5000})===r.product_name&&Number(await row.locator('.receipt-expected b').innerText({timeout:5000}))===n,'LOCAL_IMPORT_RECEIPT_UI_LINE_DRIFT'));
   if(n===1)await diagnostic('CONFORME',()=>checkReceiptLabel(page,row.locator('input[value="good"]'),humanClick));
   else{await diagnostic('QTY',async()=>{await humanFill(page,row.locator('[data-quality-good]'),String(n));await humanFill(page,row.locator('[data-quality-bad]'),'0');await checkReceiptLabel(page,proof.locator('[data-quality-confirmed]'),humanClick);});}
   await diagnostic('MODE',()=>humanSelect(page,proof.locator('[data-quality-mode]'),'MANUAL'));await diagnostic('PROOF',()=>humanFill(page,proof.locator('[data-quality-code]'),plan.proof));
  }
  await diagnostic('PHYSICAL',()=>checkReceiptLabel(page,panel.locator('[data-quality-physical]'),humanClick));console.log('[VERT] constat physique saisi '+ref);
  const response=await gesture('receive-'+po.id,v3?API+'/supply/receipt-checks':'/api/scans/hub/receive',button,b=>v3?matchesQuality(b,plan):matchesReceipt(b,plan),[201]);
  const pg=(await readAlloc()).filter(r=>r.po_id===po.id);
  let allocations;
  if(v3){
   const c=response.check;
   check(response.ok===true&&response.replayed===false&&UUID.test(c?.id||'')&&UUID.test(c?.conforming_unit_id||'')&&c.purchase_order_id===po.id&&c.reference===plan.reference&&c.observed_by===director.identity.id,'LOCAL_IMPORT_V3_RESPONSE_SCOPE');
   const readback=await page.request.get(API+'/supply/receipt-checks?purchase_order_id='+encodeURIComponent(po.id)),body=await readback.json(),checks=body.checks;
   check(readback.ok()&&body.eligible===true&&Array.isArray(checks)&&checks.length===plan.lines.length&&plan.lines.every(l=>checks.filter(x=>x.check_id===c.id&&x.reference===plan.reference&&x.conforming_unit_id===c.conforming_unit_id&&x.product_sku_id===l.sku_id&&Number(x.expected_quantity)===l.quantity&&Number(x.received_quantity)===l.quantity&&Number(x.conforming_quantity)===l.quantity&&Number(x.rejected_quantity)===0&&Number(x.missing_quantity)===0).length===1),'LOCAL_IMPORT_V3_API_READBACK');
   const facts=await q('SELECT c.id,c.reference,c.purchase_order_id,c.conforming_unit_id,c.observed_by,l.product_sku_id,l.expected_quantity,l.received_quantity,l.rejected_quantity FROM hub_supplier_receipt_checks c JOIN hub_supplier_receipt_check_lines l ON l.check_id=c.id WHERE c.id=$1',[c.id]);
   check(facts.length===plan.lines.length&&plan.lines.every(l=>facts.filter(x=>x.reference===plan.reference&&x.purchase_order_id===po.id&&x.conforming_unit_id===c.conforming_unit_id&&x.observed_by===director.identity.id&&x.product_sku_id===l.sku_id&&Number(x.expected_quantity)===l.quantity&&Number(x.received_quantity)===l.quantity&&Number(x.rejected_quantity)===0).length===1),'LOCAL_IMPORT_V3_PG_CHECK_DRIFT');
   allocations=plan.lines.map(l=>{const hits=pg.filter(r=>r.line_id===l.line_id&&r.receipt_unit_id===c.conforming_unit_id);check(hits.length===1,'LOCAL_IMPORT_V3_ALLOCATION_MISSING');return {...l,allocation_id:hits[0].allocation_id,receipt_unit_id:c.conforming_unit_id,po_id:po.id,receipt_reference:'V3-'+plan.reference};});
  }else allocations=receiptResponse(response,plan,order);
  check(pg.length===allocations.length&&allocations.every(a=>pg.some(r=>r.allocation_id===a.allocation_id&&r.line_id===a.line_id&&r.order_item_id===a.order_item_id&&r.sku_id===a.sku_id&&r.quantity===a.quantity&&r.received_quantity===a.quantity&&r.receipt_unit_id===a.receipt_unit_id&&r.receipt_reference===(v3?'V3-':'')+plan.reference&&r.receipt_state===(v3?'QUALITY_CHECKED':'RECEIVED')&&r.removed_at===null&&r.evidence_method==='MANUAL'&&r.evidence_ref===plan.proof&&r.created_by===director.identity.id)),'LOCAL_IMPORT_RECEIPT_PG_DRIFT');
  allocations=allocations.map(x=>({...x,receipt_contract:v3?'QUALITY_V3':'LEGACY'}));
  const after=await readPo(po);check(after.length===po.lines.length&&after.every(l=>l.po_status==='hub_received'&&Number(l.received)===Number(l.quantity)&&l.allocations===1&&l.auth_count===authCount&&l.external_count===0),'LOCAL_IMPORT_RECEIPT_PO_READBACK');
  all.push(...allocations);
 }
 }
 if(!m06&&!retainedReceipt)pass(receiptStage,{allocations:all,attempts,screenshot:await shot(director,'07-receipts'),physical_event_simulated:true});
 if(negative){stage('N14_RECEIVING_ORACLE');const oracle=await req('./scripts/recette/canonical/negative-scenarios').oracleN14(db,{orderId:order.id,poId:pos[0].id,ordered:pos[0].lines[0].quantity});pass('N14_RECEIVING_ORACLE',{oracle});return {scenario,attempts,oracle,allocations:all};}
 if(!m06&&!retainedReceipt)stage('HUB_RECEIVING_READBACK');
 const rec=await page.request.get('/api/scans/hub/receivable'),data=await rec.json();
 check(rec.ok()&&Array.isArray(data.purchase_orders)&&data.purchase_orders.filter(p=>pos.some(x=>x.id===p.purchase_order_id)).every(p=>Array.isArray(p.lines)&&p.lines.every(l=>Number(l.remaining_quantity)===0)),'LOCAL_IMPORT_RECEIPT_REMAINING');
 const actual=await readAlloc(),d=await ui.dossier(page);
 check(actual.length===all.length&&actual.reduce((n,r)=>n+r.quantity,0)===expectedUnits&&equal(sorted(actual.map(x=>x.allocation_id)),sorted(all.map(x=>x.allocation_id))),'LOCAL_IMPORT_RECEIPT_TOTAL_DRIFT');
 const workshops=workshopPlan(all,d.fillable,market,effectiveRail);
 const receiptReadback={units:expectedUnits,allocation_ids:all.map(a=>a.allocation_id),workshops:workshops.map(w=>({key:w.key,allocation_ids:w.allocations.map(a=>a.allocation_id)}))};
 if(retainedReceipt)check(equal(receiptReadback.workshops,retainedReceipt.workshops)&&equal(receiptReadback.allocation_ids,retainedReceipt.allocation_ids),'LOCAL_RESUME_WORKSHOP_DRIFT');
 if(m06){
  check(expectedUnits===3&&all.length===3&&new Set(all.map(a=>a.po_id)).size===3&&workshops.length===1&&workshops[0].allocations.length===3,'LOCAL_C04_SINGLE_WORKSHOP_REQUIRED');
  if(retainedReceipt)check(equal(receiptReadback.workshops,retainedReceipt.workshops),'LOCAL_C04_RESUME_WORKSHOP_DRIFT');
  else pass(receiptStage,{allocations:all,attempts,...receiptReadback,screenshot:await shot(director,'07-receipts'),physical_event_simulated:true});
 }else if(!retainedReceipt)pass('HUB_RECEIVING_READBACK',receiptReadback);
 const manual=scenario==='N36',incomplete=scenario==='N15',packStage=incomplete?'N15_KOMBOX_INCOMPLETE':m06?'M06_DIRECT_COMBOX':'HUB_KOMBOX_DIRECT';
 if(incomplete)check(workshops.length===1&&all.length===1&&expectedUnits===2&&foreignArticle&&typeof probe==='function','LOCAL_N15_SCOPE');
 stage(packStage);
 if(m06)check(typeof packingActor==='function','LOCAL_C04_PACKING_AGENT_REQUIRED');
 if(packingActor){director=await packingActor();page=director.page;console.log('[VERT] Emballage : poste Agent Hub distinct de la Direction');}
 const boxes=[],globalOrdinals=[];
 for(const w of workshops){
  await attest();if(!m06)await fresh();let frame=await ui.nativeHub(page);
  const scans=[];
  async function labelArticles(){
   for(const a of w.allocations){
    const ref=await poRef(a.po_id);console.log('[RUNNING] étiquetage '+ref);
    await openPo(frame,ref,{initial:m06&&scans.length===0});
    const issued=await gesture('issue-label-'+a.allocation_id,API+'/labels/articles/'+a.allocation_id+'/issue',frame.locator('[data-c10="article-issue"][data-allocation='+JSON.stringify(a.allocation_id)+']'),b=>equal(b,{}),[201]);
    check(issued.type==='ARTICLE'&&issued.count===a.quantity,'LOCAL_IMPORT_LABEL_COUNT');
    const aliases=issued.labels?.map(x=>x.alias);
    const p=ui.articleScanPlan({quantity:a.quantity,allocationId:a.allocation_id,aliases,labels:await readLabels()});
    await printLabels(director,frame.locator('[data-c10="article-print"][data-allocation='+JSON.stringify(a.allocation_id)+']'),API+'/labels/articles/'+a.allocation_id+'/print?format=thermal','article-print',aliases);
    scans.push(...p.map(l=>({...l,allocation_id:a.allocation_id,receipt_unit_id:a.receipt_unit_id})));
   }
  }
  if(m06||packingActor)await labelArticles();
  console.log('[RUNNING] atelier KOMBOX '+w.key);
  await ui.nativePack(frame,page,w.key);
  const created=await gesture('create-box-'+w.key,API+'/boxes',frame.locator('[data-do="new-box"]'),(b,r)=>equal(b,{workshop:{relay:w.relay,rail:w.rail}})&&!!r.headers()['idempotency-key'],[201]);
  const box=created.physical_unit;check(UUID.test(box?.id||'')&&/^[A-Za-z0-9_.:-]{3,128}$/.test(box.reference||''),'LOCAL_IMPORT_BOX_ID');
  const h=await readBox(box.id);check(h.length===1&&h[0].reference===box.reference&&h[0].state==='RECEIVED'&&h[0].unit_type==='MARKET_PARCEL'&&(await readPlacements(box.id)).length===0,'LOCAL_IMPORT_BOX_CREATE_PG');
  const bl=await q("SELECT short_alias,qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[box.id]);
  check(bl.length===1&&/^KQ1_[A-F0-9]{32}$/.test(bl[0].qr_value||''),'LOCAL_IMPORT_BOX_QR');
  const print=frame.locator('[data-wform="issueBoxLabel"]');await humanSelect(page,print.locator('[name="target"]'),market+'|'+box.id);
  await printLabels(director,print.locator('[data-print="boxes"]'),API+'/labels/boxes/'+box.id+'/print','box-print',[bl[0].short_alias]);
  if(!m06&&!packingActor)await labelArticles();
  check(new Set(scans.map(x=>x.label_id)).size===scans.length&&new Set(scans.map(x=>x.qr)).size===scans.length,'LOCAL_IMPORT_BOX_DUPLICATE_LABEL');
  await ui.nativePack(frame,page,w.key);
  const scanned=[];
  const boxCode=manual?bl[0].short_alias:bl[0].qr_value;
  check(!manual||/^[A-HJ-NP-Z2-9]{8}$/.test(boxCode),'LOCAL_N36_BOX_ALIAS');
  async function identify(){await ui.manualScan(frame,page);await humanFill(page,frame.locator('#boxScan'),boxCode);await humanClick(page,frame.locator('[data-do="identify-box"]'));await frame.locator('#toast').filter({hasText:'KOMBOX reconnue'}).waitFor({state:'visible',timeout:15000});}
  for(const x of incomplete?scans.slice(0,1):scans){
   if(manual){
    // Use the canonical explicit MANUAL field, not the native SCAN gesture
    // with an alias substituted. Same physical writer and same allocation.
    await humanGoto(page,BASE+'/admin/hub-live?view=execute&market='+market,{waitUntil:'domcontentloaded'});
    const tab=page.getByRole('tab',{name:'Dossiers'});await tab.waitFor({state:'visible',timeout:25000});await humanClick(null,tab);
    const details=page.locator('[data-hub-physical-details]');await details.waitFor({state:'attached',timeout:25000});
    if(!await details.evaluate(e=>e.open))await humanClick(null,details.locator('summary').first());
    const section=page.locator('[data-supply-boxes]');await section.waitFor({state:'visible',timeout:25000});
    const row=section.locator('tr').filter({has:page.getByText(box.reference,{exact:true})});await row.waitFor({state:'visible',timeout:25000});
    check(await row.count()===1&&/^[A-HJ-NP-Z2-9]{8}$/.test(x.alias),'LOCAL_N36_MANUAL_FORM_SCOPE');
    const alloc=w.allocations.find(a=>a.allocation_id===x.allocation_id);check(alloc?.receipt_reference,'LOCAL_N36_ALLOCATION_SCOPE');
    await humanFill(null,row.locator('[data-hub-box-scan]'),box.reference);
    const item=row.getByRole('combobox',{name:'Article réceptionné à placer dans '+box.reference});await item.waitFor({state:'visible',timeout:15000});
    const opts=[];for(const opt of await item.locator('option').all())if(((await opt.textContent())||'').includes(alloc.receipt_reference))opts.push(await opt.getAttribute('value'));
    check(opts.length===1,'LOCAL_N36_FILLABLE_UNIT_AMBIGUOUS');await humanSelect(null,item,opts[0]);
    await humanSelect(null,row.getByRole('combobox',{name:'Mode de preuve du scan article dans '+box.reference}),'MANUAL');
    await humanFill(null,row.getByRole('textbox',{name:'Code physique de l’article à placer dans '+box.reference}),x.alias);
    const proof='SIM-LOCAL-N36-'+order.reference;
    await humanFill(null,row.getByRole('textbox',{name:'Preuve du constat manuel pour '+box.reference}),proof);
    await humanFill(null,row.getByRole('spinbutton',{name:'Quantité de cet article à placer dans '+box.reference}),'1');
    const want={from_unit_id:x.receipt_unit_id,allocation_id:x.allocation_id,quantity:1,box_reference_scan:box.reference,evidence_method:'MANUAL',evidence_code:x.alias,evidence_ref:proof};
    await gesture('fill-manual-'+x.label_id,API+'/boxes/'+box.id+'/fill',row.locator('[data-workspace-action="fill-box"]'),b=>equal(b,want),[200,201]);
    const manualRows=await q("SELECT p.evidence_method::text,p.evidence_ref FROM hub_box_effective_placements e JOIN hub_physical_unit_placements p ON p.id=e.placement_id WHERE e.box_unit_id=$1",[box.id]);
    check(manualRows.length===scanned.length+1&&manualRows.every(y=>y.evidence_method==='MANUAL'&&y.evidence_ref===proof),'LOCAL_N36_MANUAL_PLACEMENT_DRIFT');
   }else{
    await identify();await ui.manualScan(frame,page,'#unitScan');await humanFill(page,frame.locator('#unitScan'),x.qr);
    await gesture('fill-'+x.label_id,API+'/boxes/'+box.id+'/fill',frame.locator('[data-do="scan-unit"][data-id='+JSON.stringify(box.reference)+']'),b=>equal(b,{from_unit_id:x.receipt_unit_id,allocation_id:x.allocation_id,quantity:1,box_reference_scan:bl[0].qr_value,evidence_method:'SCAN',evidence_code:x.qr}),[200,201]);
   }
   scanned.push(x);
   const pg=await readScans(box.id),placed=await readPlacements(box.id);
   check(pg.length===scanned.length&&scanned.every(s=>pg.some(p=>p.label_id===s.label_id&&p.allocation_id===s.allocation_id&&p.box_unit_id===box.id))&&placed.reduce((n,p)=>n+Number(p.quantity),0)===scanned.length&&placed.every(p=>!p.bag_unit_id&&scanned.some(s=>s.allocation_id===p.allocation_id))&&w.allocations.every(a=>placed.filter(p=>p.allocation_id===a.allocation_id).reduce((n,p)=>n+Number(p.quantity),0)===scanned.filter(s=>s.allocation_id===a.allocation_id).length),'LOCAL_IMPORT_BOX_SCAN_PG_DRIFT');
   if(!manual)await frame.locator('#toast').filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:20000});
  }
  if(manual){frame=await ui.nativeHub(page);await ui.nativeDossier(frame,page,'pack:'+w.key);}
  if(incomplete){
   const f=foreignArticle,x=scanned[0],endpoint=API+'/boxes/'+box.id;
   const n=req('./scripts/recette/canonical/negative-scenarios');
   check(f.order_id!==order.id&&x&&scanned.length===1&&scans.length===2,'LOCAL_N15_PROBE_SCOPE');
   const foreign=()=>q("SELECT l.id,l.qr_value,a.order_id,o.relais_id,p.physical_unit_id,(SELECT count(*)::int FROM hub_scan_label_box_scans z WHERE z.label_id=l.id AND z.removed_at IS NULL) scans FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id JOIN orders o ON o.id=a.order_id JOIN hub_physical_unit_placements p ON p.allocation_id=a.id AND p.operation_type='RECEIVE' AND p.removed_at IS NULL WHERE l.id=$1 AND a.id=$2",[f.label_id,f.allocation_id]);
   const other=await foreign();check(other.length===1&&other[0].order_id===f.order_id&&other[0].relais_id===f.relais_id&&other[0].physical_unit_id===f.receipt_unit_id&&other[0].qr_value===f.qr_value&&other[0].scans===0,'LOCAL_N15_FOREIGN_FIXTURE_DRIFT');
   const first=await readScans(box.id),placed=await readPlacements(box.id);
   const attempts=[],scope={orderId:order.id,otherOrderId:f.order_id,boxRef:box.reference,shipmentRef:'LOCAL-N15-NO-DEPARTURE-'+order.reference};
   const invariant=async()=>{await n.oracleN15(db,scope);check(equal(await foreign(),other)&&equal(await readScans(box.id),first)&&equal(await readPlacements(box.id),placed),'LOCAL_N15_COMPOSITION_MUTATED');};
   const fill=a=>({from_unit_id:a.receipt_unit_id,allocation_id:a.allocation_id,quantity:1,box_reference_scan:bl[0].qr_value,evidence_method:'SCAN',evidence_code:a.qr||a.qr_value});
   const tests=[['foreign-relay',endpoint+'/fill',fill(f)],['duplicate',endpoint+'/fill',fill(x)],['missing-weight',endpoint+'/close',{box_reference_scan:bl[0].qr_value}],['zero-weight',endpoint+'/close',{box_reference_scan:bl[0].qr_value,weight_kg:0}],['packed',endpoint+'/advance',{to_state:'PACKED'}],['dispatched',endpoint+'/advance',{to_state:'DISPATCHED'}],['departure',API+'/boxes/shipment',{hub_unit_ids:[box.id]}]];
   await invariant();
   for(const [key,url,body] of tests){
    const r=await probe(director,'n15-'+key,url,body);check([400,409,422].includes(r.http),'LOCAL_N15_REFUSAL_NOT_PROVEN_'+key.toUpperCase());await invariant();attempts.push({label:key,http:r.http,code:r.code,via:'AUTHENTICATED_API_PROBE'});
   }
   pass(packStage,{attempts,box_id:box.id,expected_units:2,scanned_units:1,other_order_id:f.order_id,screenshot:await shot(director,'n15-incomplete')});
   stage('N15_NO_CLOSURE_ORACLE');const oracle=await n.oracleN15(db,scope);pass('N15_NO_CLOSURE_ORACLE',{oracle});return {scenario,attempts,oracle};
  }
  const weight='1.5'; // Explicit simulated measurement; not carrier weight evidence.
  await identify();await humanFill(page,frame.locator('#weight'),weight);await checkReceiptLabel(page,frame.locator('#sealChecked'),humanClick);
  const closed=await gesture('close-'+box.id,API+'/boxes/'+box.id+'/close',frame.locator('[data-do="seal"][data-id='+JSON.stringify(box.reference)+']'),b=>b?.box_reference_scan===boxCode&&Number(b.weight_kg)===Number(weight)&&Object.keys(b).length===2,[200,201]);
  check(closed.state==='PACKED','LOCAL_IMPORT_BOX_CLOSE_RESPONSE');
  const pg=await readBox(box.id),refreshed=await ui.dossier(page),match=refreshed.boxes.filter(x=>x.unit_id===box.id&&x.reference===box.reference&&x.state==='PACKED');
  check(pg.length===1&&pg[0].state==='PACKED'&&Number(pg[0].gross_weight_kg)===Number(weight)&&match.length===1&&w.allocations.every(a=>match[0].contents?.filter(c=>c.allocation_id===a.allocation_id).reduce((n,c)=>n+Number(c.qty),0)===a.quantity),'LOCAL_IMPORT_BOX_CLOSE_READBACK');
  const ord=await q(`SELECT u.ordinal,u.label_id FROM order_reference_unit_labels u JOIN hub_scan_label_box_scans s ON s.label_id=u.label_id AND s.removed_at IS NULL WHERE u.order_id=$1 AND s.box_unit_id=$2 ORDER BY u.ordinal`,[order.id,box.id]);
  check(ord.length===scans.length&&equal(sorted(ord.map(x=>x.label_id)),sorted(scans.map(x=>x.label_id))),'LOCAL_IMPORT_BOX_V2_LINEAGE');
  globalOrdinals.push(...ord.map(x=>Number(x.ordinal)));
  boxes.push({id:box.id,reference:box.reference,market,relay:w.relay,rail:w.rail,allocations:w.allocations.map(a=>a.allocation_id),units:scans.length,ordinals:ord.map(x=>Number(x.ordinal)),simulated_weight_kg:Number(weight)});
 }
 check(equal([...globalOrdinals].sort((a,b)=>a-b),expectedOrdinals),'LOCAL_IMPORT_BOX_GLOBAL_ORDINAL_DRIFT');
 const finalAlloc=await readAlloc();check(finalAlloc.length===all.length&&finalAlloc.every(a=>a.receipt_state==='SUPERSEDED'&&a.removed_at),'LOCAL_IMPORT_RECEIPT_NOT_SUPERSEDED');
 if(m06)check(boxes.length===1&&boxes[0].units===3&&boxes[0].allocations.length===3,'LOCAL_C04_SINGLE_BOX_REQUIRED');
 pass(packStage,{boxes,units:expectedUnits,print_events:printReport.events,hardware_status:'HARDWARE_NOT_PROVEN',screenshot:await shot(director,'09-packed')});
 return {allocations:all,boxes,units:expectedUnits,ordinals:expectedOrdinals,...(mixedCheckpoint?{local_ordinal:mixedCheckpoint.local_ordinal}:{})};
}
module.exports={checkReceiptLabel,planReceipt,receiptPayload,matchesReceipt,qualityPayload,matchesQuality,receiptResponse,workshopPlan,controls,run};
