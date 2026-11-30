/** @komerce-arch-lite
 * @role g6-negative-n15-n16-chromium
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose N15 (sac ou KOM-BOX incomplet, V35 : KOMBOX incomplète) et N16 (remise d'un carton non DISPATCHED, composition figée après remise), staging only : gestes Hub par l'écran, sondes API signalées, aucune écriture SQL.
 * @db-read orders, hub_purchase_allocations, hub_scan_labels, hub_scan_label_box_scans, hub_physical_units, hub_physical_unit_placements, hub_box_bags, hub_box_effective_placements, hub_custody_events, international_shipments, international_shipment_hub_units, international_shipment_events, markets, parcels, parcel_items
 * @db-write none
 * @impact-areas staging-only, hub, logistics
 */
'use strict';
const MK=require('./canonical/market-profile').marketProfile(process.env);
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {runtime}=require('./g6-hub-shipment-chromium');
const {login}=require('./g6-hub-commitment-chromium');
const {snapN16}=require('./canonical/negative-scenarios');
const {observe,fullError}=require('./canonical/observability');
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck}=require('./canonical/actors/human-gestures');
const env=process.env,BASE='https://komerce-backend-production.up.railway.app';
const SCEN=env.G6_CANONICAL_SCENARIO,ID=env.G6_CANONICAL_ORDER_ID,REF=env.G6_CANONICAL_ORDER_REFERENCE;
const PHASES={N15:'N15_KOMBOX_INCOMPLETE',N16:'N16_BOX_NOT_DISPATCHED_FROZEN'};
const API='/api/admin/workspaces/operations/market/'+MK.code;
const BOX15='G6-KOMBOX-N15-'+REF,SHIP15='SIM-STAGING-EXP-N15-'+REF;
const BOX16='G6-KOMBOX-'+REF,SHIP16='SIM-STAGING-EXP-'+REF;
const FORWARDER='SIMULATED-STAGING-TRANSITAIRE-'+REF,HANDOVER_PROOF='[SIMULATED / STAGING ONLY] G6-N16-REMISE-TRANSITAIRE-'+REF;
const OUT=path.resolve('test-results/g6-negative-n15-n16');
let OBS=null;
const report={schema:'komerce-g6-negative-n15-n16/1',scenario_id:SCEN,market:MK.code,reference:REF,order_id:ID,
 provenance:'SIMULATED / STAGING ONLY',verdict:'BLOCKED',steps_reached:[],screen:[],probes:[],attempts:[],gaps:[],ux_signal:null,
 external_supplier_calls:0,external_payment_executed:false,production_permitted:false};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n')};
const reach=k=>{report.steps_reached.push(k);save()};
const check=(ok,code)=>{if(!ok)throw Error(code)};
const is2xx=h=>h>=200&&h<300;
async function openDetails(page,selector){
 await humanGoto(page,'/admin/hub-live?view=execute&market='+MK.code+'',{waitUntil:'domcontentloaded'});
 const tab=page.getByRole('tab',{name:'Dossiers'});
 await tab.waitFor({state:'visible',timeout:25000});
 await humanClick(null,tab);
 const details=page.locator('[data-hub-physical-details]');
 await details.waitFor({state:'attached',timeout:25000});
 if(!await details.evaluate(x=>x.open))await humanClick(null,details.locator('summary').first());
 const section=page.locator(selector);
 await section.waitFor({state:'visible',timeout:25000});
 return section;
}
const boxRow=(section,page,ref)=>section.locator('tr').filter({has:page.getByText(ref,{exact:true})});
// Un geste d'écran = une requête POST permise (charge utile vérifiée), jamais de nouvel essai. Bouton absent ou inactif : refus d'écran, rien d'envoyé.
async function act(actor,endpoint,button,validate){
 let permitted=0;const guard=[];
 const url=BASE+endpoint;
 const handler=async route=>{
  const req=route.request();
  if(req.method()!=='POST')return route.fallback();
  let b;try{b=req.postDataJSON()}catch(_){b=null}
  if(permitted===0&&validate(b,req)){permitted++;return route.continue()}
  actor.blocked.push({method:req.method(),path:new URL(req.url()).pathname});
  guard.push({path:new URL(req.url()).pathname,body_keys:b&&typeof b==='object'?Object.keys(b).slice(0,12):null});
  return route.abort('blockedbyclient');
 };
 await actor.page.route(url,handler);
 try{
  if(!await button.count())return {present:false,enabled:false,http:null};
  if(!await button.first().isEnabled())return {present:true,enabled:false,http:null};
  // Le verdict ne dépend jamais d'une réponse qui n'arrive pas : réponse, requête avortée par notre garde, ou silence (écran qui refuse en amont).
  let settle;const done=new Promise(r=>{settle=r});
  const onResp=r=>{if(r.url()===url&&r.request().method()==='POST')settle({res:r})};
  const onFail=q=>{if(q.url()===url&&q.method()==='POST')settle({failed:true})};
  actor.page.on('response',onResp);actor.page.on('requestfailed',onFail);
  try{
   await humanClick(null,button.first(),{timeout:15000});
   const quiet=new Promise(r=>setTimeout(()=>r({quiet:true}),6000));
   const out=await Promise.race([done,quiet]);
   if(out.res){const j=await out.res.json().catch(()=>({}));return {present:true,enabled:true,http:out.res.status(),code:j.code||j.error?.code||null};}
   if(out.failed||guard.length)return {present:true,enabled:true,http:null,code:null,guard_blocked:guard.slice(0,3)};
   return {present:true,enabled:true,http:null,code:null,no_request:true};
  }finally{actor.page.off('response',onResp);actor.page.off('requestfailed',onFail)}
 }finally{await actor.page.unroute(url,handler)}
}
async function probe(page,kind,endpoint,data){
 const res=await page.request.post(BASE+endpoint,{headers:{origin:BASE},data}).catch(()=>null);
 const j=res?await res.json().catch(()=>({})):{};
 const code=j.code||j.error?.code||null;
 const row={kind,via:'API_PROBE_NO_SCREEN_GESTURE',http:res?res.status():null,code:code&&String(code).slice(0,80)};
 report.probes.push(row);save();
 check(!/^csrf_/.test(row.code||''),'G6_'+SCEN+'_SCREEN_MISSING_PROBE_'+row.code);
 check(row.http!==null,'G6_'+SCEN+'_SCREEN_MISSING_NO_RESPONSE_'+kind);
 if(is2xx(row.http))report.gaps.push('ACCEPTED_'+kind.toUpperCase());
 return row;
}
const unitByRef=async ref=>(await db.query('SELECT id,reference,state::text AS state FROM hub_physical_units WHERE reference=$1',[ref])).rows;
// Lecture seule : allocation reçue d'une commande, unité de réception, relais de destination, étiquettes ARTICLE et leur consommation.
async function receivedAllocation(orderId){
 const {rows}=await db.query(`SELECT a.id AS allocation_id,a.quantity::int AS quantity,u.id AS receipt_unit_id,u.reference AS receipt_reference,
   o.relais_id,(SELECT count(*)::int FROM hub_scan_labels l WHERE l.allocation_id=a.id AND l.target_type='ARTICLE') AS labels
  FROM hub_purchase_allocations a JOIN orders o ON o.id=a.order_id
  JOIN hub_physical_unit_placements p0 ON p0.allocation_id=a.id AND p0.operation_type='RECEIVE' AND p0.removed_at IS NULL
  JOIN hub_physical_units u ON u.id=p0.physical_unit_id WHERE a.order_id=$1 ORDER BY a.id`,[orderId]);
 return rows[0]||null;
}
async function articleQr(allocationId,index){
 const {rows:[l]}=await db.query(`SELECT l.qr_value FROM hub_scan_labels l WHERE l.allocation_id=$1 AND l.target_type='ARTICLE' ORDER BY l.unit_number OFFSET $2 LIMIT 1`,[allocationId,index]);
 return l?.qr_value||null;
}
const boxPlacements=async id=>Number((await db.query('SELECT COALESCE(SUM(quantity),0)::int AS n FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND removed_at IS NULL',[id])).rows[0].n);
const boxScans=async id=>Number((await db.query('SELECT count(*)::int AS n FROM hub_scan_label_box_scans WHERE box_unit_id=$1 AND removed_at IS NULL',[id])).rows[0].n);
async function runN15(browser){
 report.box_ref=BOX15;report.shipment_ref=SHIP15;save();
 const OTHER_ORDER=env.G6_N15_OTHER_ORDER_ID,OTHER_RELAY=env.G6_N15_OTHER_RELAY_ID;
 report.other_order_id=OTHER_ORDER||null;
 check(/^[a-f0-9-]{36}$/i.test(OTHER_ORDER||'')&&/^[a-f0-9-]{36}$/i.test(OTHER_RELAY||''),'G6_N15_PREREQ_MISSING_OTHER_RELAY_ORDER');
 const {rows:[o]}=await db.query(`SELECT o.payment_status::text AS payment_status,o.simulation_scope,o.relais_id,
   (SELECT count(*)::int FROM hub_physical_units u WHERE u.order_id=o.id AND u.unit_type='HANDLING_UNIT') AS bags,
   (SELECT count(*)::int FROM hub_physical_units u WHERE u.reference=$3) AS boxes,
   (SELECT COALESCE(SUM(p.quantity),0)::int FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id
     WHERE a.order_id=o.id AND p.operation_type='RECEIVE' AND p.removed_at IS NULL) AS received FROM orders o WHERE o.id=$1 AND o.reference=$2`,[ID,REF,BOX15]);
 check(o&&o.simulation_scope==='G6-BUYER'&&o.payment_status==='paid'&&o.bags===0&&o.boxes===0&&o.received>0,'G6_N15_PRECONDITION_RECEIVED_NOT_BOXED');
 const A=await receivedAllocation(ID),B=await receivedAllocation(OTHER_ORDER);
 check(!!A&&!!B&&B.relais_id===OTHER_RELAY&&B.relais_id!==o.relais_id,'G6_N15_PREREQ_MISSING_OTHER_RELAY_RECEIVED_ARTICLE');
 check(A.quantity>=2,'G6_N15_PREREQ_MISSING_ALLOCATION_QUANTITY_FOR_DUPLICATE_SCAN');
 const actor=await login(browser,'E2E_AGENT_HUB_',{readOnly:true});
 const feedbackCritical=async()=>{
  const f=actor.page.locator('[data-workspace-feedback].is-critical');
  await f.first().waitFor({state:'visible',timeout:10000}).catch(()=>null);
  return (await f.count())>0?((await f.first().textContent())||'').trim().slice(0,160):null;
 };
 try{
  // 1. KOMBOX créée par l'écran (QR dès la création).
  let section=await openDetails(actor.page,'[data-supply-boxes]');
  await humanFill(null,section.getByRole('textbox',{name:'Référence de la nouvelle COMBOX'}),BOX15);
  const cb=await act(actor,API+'/boxes',section.locator('[data-workspace-action="create-box"]'),(b,req)=>b?.reference===BOX15&&Object.keys(b).length===1&&!!req.headers()['idempotency-key']);
  check(cb.enabled&&is2xx(cb.http),'G6_N15_SCREEN_MISSING_BOX_CREATION_'+cb.http);
  reach('KOMBOX_CREATED');
  const box=(await unitByRef(BOX15))[0];
  check(!!box,'G6_N15_PRODUCT_GAP_BOX_NOT_CREATED');
  // 2. Étiquettes ARTICLE des deux commandes (relais A et relais B) émises par l'écran.
  for(const alloc of [A,B]){
   section=await openDetails(actor.page,'[data-supply-boxes]');
   const base=API+'/labels/articles/'+alloc.allocation_id;
   if(alloc.labels===0){
    const labelRow=section.locator('[data-hub-label-printing] .kmc-workspace-receive-footer').filter({has:actor.page.locator('a[href="'+base+'/print?format=thermal"]')});
    await labelRow.waitFor({state:'visible',timeout:25000});
    const issued=await act(actor,base+'/issue',labelRow.locator('[data-workspace-action="issue-article-labels"]'),b=>b&&Object.keys(b).length===0);
    check(issued.enabled&&is2xx(issued.http),'G6_N15_SCREEN_MISSING_ARTICLE_LABELS_'+issued.http);
   }
  }
  const qrA0=await articleQr(A.allocation_id,0),qrB0=await articleQr(B.allocation_id,0);
  check(/^KQ1_[A-F0-9]{32}$/.test(qrA0||'')&&/^KQ1_[A-F0-9]{32}$/.test(qrB0||''),'G6_N15_PRODUCT_GAP_ARTICLE_QR_MISSING');
  reach('ARTICLE_LABELS_ISSUED');
  // Geste de remplissage par l'écran : scan du QR article (saisie clavier du lecteur), un article par geste.
  const fill=async(alloc,qr,key)=>{
   section=await openDetails(actor.page,'[data-supply-boxes]');
   const row=boxRow(section,actor.page,BOX15);
   await row.waitFor({state:'visible',timeout:25000});
   await humanFill(null,row.locator('[data-hub-box-scan]'),BOX15);
   const item=row.getByRole('combobox',{name:'Article réceptionné à placer dans '+BOX15});
   await item.waitFor({state:'visible',timeout:15000});
   const matches=[];for(const opt of await item.locator('option').all()){
    if(((await opt.textContent())||'').includes(alloc.receipt_reference))matches.push(await opt.getAttribute('value'));
   }
   if(matches.length!==1)return {present:false,http:null,code:null,message:'ARTICLE_NOT_OFFERED_BY_SCREEN'};
   await humanSelect(null,item,matches[0]);
   await humanSelect(null,row.getByRole('combobox',{name:'Mode de preuve du scan article dans '+BOX15}),'SCAN');
   await humanFill(null,row.getByRole('textbox',{name:'Code physique de l’article à placer dans '+BOX15}),qr);
   await humanFill(null,row.getByRole('spinbutton',{name:'Quantité de cet article à placer dans '+BOX15}),'1');
   const r=await act(actor,API+'/boxes/'+box.id+'/fill',row.locator('[data-workspace-action="fill-box"]'),
    b=>b&&b.from_unit_id===alloc.receipt_unit_id&&b.allocation_id===alloc.allocation_id&&Number(b.quantity)===1&&
     b.box_reference_scan===BOX15&&b.evidence_method==='SCAN'&&b.evidence_code===qr&&Object.keys(b).length===6);
   return {present:true,...r,red_feedback:r.http&&!is2xx(r.http)?await feedbackCritical():null};
  };
  // 3. Un article conforme : placement accepté, exactement un.
  const ok1=await fill(A,qrA0,'fill_conform');
  report.attempts.push({kind:'FILL_CONFORM_SCREEN',http:ok1.http,code:ok1.code||null});
  check(ok1.present&&is2xx(ok1.http),'G6_N15_SCREEN_MISSING_CONFORM_FILL_'+ok1.http);
  check(await boxPlacements(box.id)===1&&await boxScans(box.id)===1,'G6_N15_PRODUCT_GAP_CONFORM_FILL_NOT_ONE_PLACEMENT');
  reach('CONFORM_ARTICLE_PLACED');
  // 4. Article d'un autre relais : refus affiché en rouge, aucun placement ajouté, étiquette non consommée.
  const other=await fill(B,qrB0,'fill_other_relay');
  report.attempts.push({kind:'FILL_OTHER_RELAY_SCREEN',present:other.present,http:other.http,code:other.code||null,red_feedback:other.red_feedback||null});
  if(other.present&&is2xx(other.http))report.gaps.push('OTHER_RELAY_ARTICLE_ACCEPTED_IN_KOMBOX');
  check(!(other.present&&is2xx(other.http)),'G6_N15_PRODUCT_GAP_OTHER_RELAY_ARTICLE_ACCEPTED');
  if(other.present)check(other.http!=null&&!!other.red_feedback,'G6_N15_SCREEN_MISSING_OTHER_RELAY_RED_REFUSAL_'+other.http);
  check(await boxPlacements(box.id)===1&&await boxScans(box.id)===1,'G6_N15_PRODUCT_GAP_OTHER_RELAY_PLACEMENT_WRITTEN');
  reach('OTHER_RELAY_REFUSED');
  // 5. Même QR scanné deux fois : refus pour doublon, toujours un seul placement.
  const dup=await fill(A,qrA0,'fill_duplicate');
  report.attempts.push({kind:'FILL_DUPLICATE_SCREEN',present:dup.present,http:dup.http,code:dup.code||null,red_feedback:dup.red_feedback||null});
  check(dup.present,'G6_N15_SCREEN_MISSING_DUPLICATE_SCAN_NOT_OFFERED');
  check(!is2xx(dup.http)&&dup.http!=null&&!!dup.red_feedback,'G6_N15_PRODUCT_GAP_DUPLICATE_SCAN_NOT_REFUSED_'+dup.http);
  check(await boxPlacements(box.id)===1&&await boxScans(box.id)===1,'G6_N15_PRODUCT_GAP_DUPLICATE_PLACEMENT_WRITTEN');
  reach('DUPLICATE_REFUSED');
  // 6. Fermeture par l'écran sans poids, puis avec un poids de 0 : refus d'écran, rien envoyé, KOMBOX ni PACKED ni DISPATCHED, poids non écrit.
  section=await openDetails(actor.page,'[data-supply-boxes]');
  const row=boxRow(section,actor.page,BOX15);
  await row.waitFor({state:'visible',timeout:25000});
  const closeButton=row.locator('[data-workspace-action="close-box"]');
  const weightField=row.locator('[data-hub-box-weight]');
  report.screen.push({kind:'KOMBOX_WITH_CONTENT_ROW',close_button_present:await closeButton.count()>0,weight_field_present:await weightField.count()>0});
  check(await closeButton.count()>0&&await weightField.count()>0,'G6_N15_SCREEN_MISSING_CLOSE_WITH_WEIGHT_FIELD');
  await humanFill(null,row.locator('[data-hub-box-scan]'),BOX15);
  for(const [label,value] of [['NO_WEIGHT',''],['ZERO_WEIGHT','0']]){
   await humanFill(null,weightField,value);
   const r=await act(actor,API+'/boxes/'+box.id+'/close',closeButton,b=>!!b&&b.box_reference_scan===BOX15&&Object.keys(b).length===2);
   const msg=await feedbackCritical();
   report.attempts.push({kind:'CLOSE_'+label+'_SCREEN',http:r.http,ui_blocked:r.http==null,red_feedback:msg});
   check(r.http==null&&!r.guard_blocked,'G6_N15_PRODUCT_GAP_'+label+'_REQUEST_SENT_'+r.http);
   check(!!msg,'G6_N15_SCREEN_MISSING_'+label+'_RED_REFUSAL');
   const st=(await unitByRef(BOX15))[0];
   check(st&&!['PACKED','DISPATCHED'].includes(st.state),'G6_N15_PRODUCT_GAP_'+label+'_BOX_CLOSED');
  }
  const {rows:[w]}=await db.query('SELECT gross_weight_kg FROM hub_physical_units WHERE id=$1',[box.id]);
  check(w.gross_weight_kg==null,'G6_N15_PRODUCT_GAP_WEIGHT_WRITTEN_WITHOUT_CLOSE');
  reach('CLOSE_REFUSED_ON_SCREEN');
  // 7. Départ : l'écran ne peut pas inclure cette KOMBOX ; un brouillon vide n'est pas un départ.
  await humanFill(null,section.getByRole('textbox',{name:'Référence de la nouvelle expédition'}),SHIP15);
  const pick=row.getByRole('checkbox',{name:'Inclure '+BOX15});
  const pickable=await pick.count()>0&&await pick.isEnabled();
  if(pickable)await humanCheck(null,pick);
  const ship=await act(actor,API+'/boxes/shipment',section.locator('[data-workspace-action="create-shipment-from-boxes"]'),b=>b?.reference===SHIP15&&Array.isArray(b.hub_unit_ids)&&(pickable?b.hub_unit_ids.length===1&&b.hub_unit_ids[0]===box.id:b.hub_unit_ids.length===0));
  report.attempts.push({kind:'SHIPMENT_WITH_INCOMPLETE_KOMBOX_SCREEN',http:ship.http,ui_blocked:!pickable||!ship.enabled,box_selectable:pickable,empty_selection_sent:!pickable&&ship.http!=null});
  if(!pickable&&ship.http!=null&&ship.enabled)report.ux_signal=(report.ux_signal?report.ux_signal+';':'')+'DRAFT_BUTTON_ENABLED_WITHOUT_SELECTION';
  if(is2xx(ship.http)){
   if(pickable)report.gaps.push('SHIPMENT_CREATED_WITH_INCOMPLETE_KOMBOX');
   else{
    const {rows:[draft]}=await db.query(`
     SELECT s.id,s.stage,s.hub_draft,
      (SELECT COUNT(*)::int FROM international_shipment_hub_units h WHERE h.shipment_id=s.id) AS attached,
      (SELECT COUNT(*)::int FROM international_shipment_events e WHERE e.shipment_id=s.id AND e.to_stage='handed_over') AS handovers
     FROM international_shipments s JOIN markets m ON m.id=s.market_id WHERE s.reference=$1 AND m.code=$2`,[SHIP15,MK.code]);
    const emptyDraft=!!draft&&draft.stage==='hub_ready'&&draft.hub_draft===true&&Number(draft.attached)===0&&Number(draft.handovers)===0;
    report.attempts.push({kind:'EMPTY_DRAFT_INDEPENDENT_PG',pass:emptyDraft,stage:draft?.stage||null,attached:draft?.attached??null,handovers:draft?.handovers??null});
    if(!emptyDraft)report.gaps.push('SHIPMENT_EMPTY_DRAFT_HAS_PHYSICAL_EFFECT');
   }
  }
  await probe(actor.page,'shipment_incomplete_kombox',API+'/boxes/shipment',{reference:SHIP15+'-P',hub_unit_ids:[box.id]});
  reach('DEPARTURE_TRIED');
  // 8. Avancement direct vers PACKED / DISPATCHED sans poids : pas de geste d'écran (seule la fermeture pèse), sonde API signalée.
  await probe(actor.page,'kombox_advance_packed',API+'/boxes/'+box.id+'/advance',{to_state:'PACKED'});
  await probe(actor.page,'kombox_advance_dispatched',API+'/boxes/'+box.id+'/advance',{to_state:'DISPATCHED'});
  const after=(await unitByRef(BOX15))[0];
  if(after&&['PACKED','DISPATCHED'].includes(after.state))report.gaps.push('INCOMPLETE_KOMBOX_CLOSED_'+after.state);
  reach('KOMBOX_CLOSE_TRIED');
  check(actor.blocked.length===0,'G6_N15_UNEXPECTED_BROWSER_WRITE');
 }finally{await actor.ctx.close()}
}
async function transportTask(page){
 await humanGoto(page,'/admin/workspaces/shipping-customs?market='+MK.code+'',{waitUntil:'domcontentloaded'});
 await page.locator('[data-international-journey]').first().waitFor({state:'visible',timeout:25000});
 await humanClick(null,page.locator('.kmc-journey-tab').filter({hasText:'Transport & fret'}));
 const row=page.locator('tr').filter({has:page.getByText(SHIP16,{exact:true})});
 await row.waitFor({state:'visible',timeout:25000});
 const open=row.getByRole('button',{name:'Consulter',exact:true});
 if(await open.count())await humanClick(null,open);
 const task=page.locator('details.kmc-journey-task').filter({has:page.locator('summary',{hasText:'Confirmer : Remis au transitaire'})});
 await task.waitFor({state:'visible',timeout:25000});
 await task.locator('button[type="submit"]').waitFor({state:'visible',timeout:25000});
 return task;
}
async function handover(actor){
 const task=await transportTask(actor.page);
 await humanFill(null,task.locator('[name="forwarder_name"]'),FORWARDER);
 await humanSelect(null,task.locator('[name="transport_mode"]'),'sea');
 await humanFill(null,task.locator('[name="proof_ref"]'),HANDOVER_PROOF);
 return act(actor,'/api/admin/workspaces/shipping-customs/market/'+MK.code+'/international/'+SHIP16+'/transition',task.locator('button[type="submit"]'),
  b=>b?.to_stage==='handed_over'&&b.forwarder_name===FORWARDER&&b.transport_mode==='sea'&&b.proof_ref===HANDOVER_PROOF&&Object.keys(b).length===4);
}
async function runN16(browser){
 report.box_ref=BOX16;report.shipment_ref=SHIP16;save();
 const box=(await unitByRef(BOX16))[0];
 check(box&&box.state==='PACKED','G6_N16_PRECONDITION_BOX_NOT_PACKED');
 const {rows:[l]}=await db.query('SELECT count(*)::int AS n FROM hub_scan_label_box_scans WHERE box_unit_id=$1 AND removed_at IS NULL',[box.id]);
 check(l.n>=1,'G6_N16_PRECONDITION_BOX_WITHOUT_SCANNED_UNITS');
 const {rows:[fillable]}=await db.query('SELECT allocation_id,physical_unit_id AS box_id FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND removed_at IS NULL ORDER BY id LIMIT 1',[box.id]);
 check(!!fillable,'G6_N16_PRECONDITION_BOX_WITHOUT_PLACEMENT');
 const {rows:[pre]}=await db.query('SELECT count(*)::int AS n FROM international_shipments WHERE reference=$1',[SHIP16]);
 check(pre.n===0,'G6_N16_PRECONDITION_SHIPMENT_EXISTS');
 const S={orderId:ID,boxRef:BOX16,shipmentRef:SHIP16};
 const actor=await login(browser,'E2E_AGENT_HUB_',{readOnly:true});
 try{
  // 1. Dossier d'expédition ouvert par l'écran avec le carton PACKED (geste légitime).
  let section=await openDetails(actor.page,'[data-supply-boxes]');
  let row=boxRow(section,actor.page,BOX16);
  await row.waitFor({state:'visible',timeout:25000});
  await humanFill(null,section.getByRole('textbox',{name:'Référence de la nouvelle expédition'}),SHIP16);
  await humanCheck(null,row.getByRole('checkbox',{name:'Inclure '+BOX16}));
  const open=await act(actor,API+'/boxes/shipment',section.locator('[data-workspace-action="create-shipment-from-boxes"]'),b=>b?.reference===SHIP16&&b.hub_unit_ids?.length===1&&b.hub_unit_ids[0]===box.id);
  check(open.enabled&&is2xx(open.http),'G6_N16_SCREEN_MISSING_SHIPMENT_OPENING_'+open.http);
  reach('SHIPMENT_OPENED');
  // 2. Remise au transitaire tentée alors que le carton n'est que PACKED : refus attendu.
  const early=await handover(actor);
  report.attempts.push({kind:'HANDOVER_BOX_NOT_DISPATCHED',http:early.http,code:early.code||null,ui_blocked:!early.present||!early.enabled});
  if(is2xx(early.http))report.gaps.push('HANDOVER_ACCEPTED_BOX_NOT_DISPATCHED');
  const s1=await snapN16(db,S);
  check(s1.box_state==='PACKED'&&s1.shipment_stage==='hub_ready'&&!s1.forwarder&&s1.parcel_shipped===0,'G6_N16_PRODUCT_GAP_HANDOVER_EFFECT_WITH_NON_DISPATCHED_BOX');
  reach('EARLY_HANDOVER_REFUSED');
  if(report.gaps.length)return;
  // 3. Carton DISPATCHED puis remis au transitaire, par l'écran (gestes légitimes).
  section=await openDetails(actor.page,'[data-supply-boxes]');
  const adv=await act(actor,API+'/boxes/'+box.id+'/advance',boxRow(section,actor.page,BOX16).locator('[data-workspace-action="advance-box"]'),b=>b?.to_state==='DISPATCHED'&&Object.keys(b).length===1);
  check(adv.enabled&&is2xx(adv.http),'G6_N16_SCREEN_MISSING_DISPATCH_'+adv.http);
  reach('BOX_DISPATCHED');
  const done=await handover(actor);
  check(done.enabled&&is2xx(done.http),'G6_N16_SCREEN_MISSING_LEGIT_HANDOVER_'+done.http);
  reach('HANDED_OVER');
  const baseline=await snapN16(db,S);
  check(baseline.box_state==='DISPATCHED'&&baseline.shipment_stage==='handed_over'&&baseline.unit_scans>=1&&baseline.effective>=1&&baseline.shipment_links===1,'G6_N16_PRODUCT_GAP_LEGIT_HANDOVER_STATE');
  report.baseline=baseline;save();
  // 4. Modifications après remise : l'écran n'offre plus le retrait ni le rattachement ; sondes serveur ensuite.
  section=await openDetails(actor.page,'[data-supply-boxes]');
  row=boxRow(section,actor.page,BOX16);
  await row.waitFor({state:'visible',timeout:25000});
  const surveyed={detach_present:await row.locator('[data-workspace-action="detach-box-shipment"]').count()>0,
   fill_present:await row.locator('[data-workspace-action="fill-box"]').count()>0,
   close_present:await row.locator('[data-workspace-action="close-box"]').count()>0,
   advance_present:await row.locator('[data-workspace-action="advance-box"]').count()>0};
  report.screen.push({kind:'BOX_AFTER_HANDOVER',...surveyed});
  if(surveyed.detach_present)report.gaps.push('DETACH_OFFERED_AFTER_HANDOVER');
  if(!Object.values(surveyed).some(Boolean))report.ux_signal='CARTON_REMIS_SANS_MOTIF_DE_VERROUILLAGE_AFFICHE';
  await probe(actor.page,'detach_after_handover',API+'/boxes/'+box.id+'/detach',{});
  await probe(actor.page,'fill_after_handover',API+'/boxes/'+box.id+'/fill',{allocation_id:fillable.allocation_id,quantity:1,box_reference_scan:BOX16,evidence_method:'MANUAL',
   evidence_ref:'[SIMULATED / STAGING ONLY] G6-N16-MODIF-'+REF});
  await probe(actor.page,'close_after_handover',API+'/boxes/'+box.id+'/close',{box_reference_scan:BOX16,weight_kg:2});
  await probe(actor.page,'box_state_back',API+'/boxes/'+box.id+'/advance',{to_state:'PACKED'});
  reach('MODIFICATIONS_TRIED');
  check(actor.blocked.length===0,'G6_N16_UNEXPECTED_BROWSER_WRITE');
 }finally{await actor.ctx.close()}
}
async function main(){
 let browser;
 try{
  save();
  check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
   env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&
   env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&
   Object.hasOwn(PHASES,SCEN)&&env.G6_CANONICAL_PHASE===PHASES[SCEN]&&env.G6_DYNAMIC_FRESH_ORDER==='1'&&
   env.G6_TARGET_MARKET===MK.code&&/^[a-f0-9-]{36}$/i.test(ID||''),'G6_'+SCEN+'_OWNER_STAGING_GUARD');
  const guard=await confirmTarget({db,env});
  check(guard.confirmed&&guard.fingerprint===env.G6_CANONICAL_DB_FINGERPRINT,'G6_'+SCEN+'_DB_FINGERPRINT_DRIFT');
  report.db_fingerprint=guard.fingerprint;report.sha=await runtime();
  browser=await chromium.launch({headless:true});OBS=observe(browser,OUT);
  if(SCEN==='N15')await runN15(browser);else await runN16(browser);
  await runtime();
  if(report.gaps.length)throw Error('G6_'+SCEN+'_PRODUCT_GAP_'+report.gaps.join('_'));
  report.verdict=SCEN==='N15'?'G6_N15_KOMBOX_INCOMPLETE_REFUSED_CHROMIUM_PASS':'G6_N16_BOX_NOT_DISPATCHED_FROZEN_REFUSED_CHROMIUM_PASS';save();
 }catch(e){report.error=fullError(e);if(report.gaps.length)report.verdict='PRODUCT_GAP';save();process.exitCode=2}
 finally{if(OBS)await OBS.finish(!!process.exitCode).catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.pool.end().catch(()=>{});console.log(JSON.stringify(report))}
}
if(require.main===module)main();
module.exports={main};
