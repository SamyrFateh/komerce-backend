/** @komerce-arch-lite
 * @role g6-local-import-relay
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose Native relay receipt and full V2 client collection with exact multi-PO unit lineage.
 * @impact-areas recette, relay, pickup, safety
 */
'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {waitPickupOrderCard,exactPickupV2Orders,exactPickupV2Result}=require('./m06-stage-checkpoint');
const {bindBoxes}=require('./campaign-import-departure');
const check=(v,c)=>{if(!v)throw Error(c)};
const sorted=x=>[...x].sort();
function bindLabels(rows,box,order,refs){
 check(rows.length===box.units&&new Set(rows.map(r=>r.label_id)).size===rows.length&&new Set(rows.map(r=>r.code)).size===rows.length&&equal(rows.map(r=>Number(r.ordinal)).sort((a,b)=>a-b),[...box.ordinals].map(Number).sort((a,b)=>a-b)),'LOCAL_IMPORT_RELAY_LABEL_COUNT');
 for(const r of rows){
  const l=box.lines.find(x=>x.allocation_id===r.allocation_id);
  check(l&&r.order_id===order.id&&r.order_item_id===l.order_item_id&&r.box_unit_id===box.id&&r.box_reference===box.reference&&/^KQ1_[A-F0-9]{32}$/.test(r.code||'')&&/^[A-HJ-NP-Z2-9]{8}$/.test(r.box_code||'')&&r.box_code===rows[0].box_code,'LOCAL_IMPORT_RELAY_LABEL_SCOPE');
 }
 check(box.lines.every(l=>rows.filter(r=>r.allocation_id===l.allocation_id).length===l.quantity),'LOCAL_IMPORT_RELAY_ALLOCATION_DRIFT');
 return rows.map(r=>({...r,ordinal:Number(r.ordinal),article:refs.projectUnit(order.reference,Number(r.ordinal))}));
}
function exactReceiptLines(rows,labels,box,refs){
 if(!Array.isArray(rows))return false;
 const items=[...new Set(labels.map(l=>l.order_item_id))];
 return rows.length===items.length&&items.every(id=>{
  const ls=labels.filter(l=>l.order_item_id===id),matches=rows.filter(r=>r.order_item_id===id);
  if(matches.length!==1)return false;const r=matches[0];
  return r.box_unit_id===box.id&&Number(r.expected)===ls.length&&Number(r.received)===ls.length&&r.incident_id===null&&Array.isArray(r.article_references)&&equal([...r.article_references].sort((a,b)=>a.article_reference.localeCompare(b.article_reference)),ls.map(l=>l.article).sort((a,b)=>a.article_reference.localeCompare(b.article_reference)));
 });
}
function normalizeArticles(orders){
 // The API groups by sold item; UUID order of item groups need not match V2 ordinals.
 // Sort only the unit projections, not the identity or quantities of the order.
 if(!Array.isArray(orders)||orders.length!==1||!Array.isArray(orders[0].article_references))return orders;
 return [{...orders[0],article_references:[...orders[0].article_references].sort((a,b)=>String(a.article_reference).localeCompare(String(b.article_reference)))}];
}
function exactSelected(orders,c,labels,selected,refs){
 const normalized=normalizeArticles(orders);
 const valid=c.ordinals?exactImportUnits(normalized,c,selected.length,refs):exactPickupV2Orders(normalized,c,selected.length,refs);
 if(!valid||new Set(selected).size!==selected.length||selected.some(id=>!labels.some(l=>l.label_id===id)))return false;
 const ids=new Set(selected);
 return normalized[0].article_references.every(r=>{
  const l=labels.find(x=>x.article.article_reference===r.article_reference);
  return l&&r.selected===ids.has(l.label_id);
 });
}
function exactImportUnits(orders,c,scanned,refs){
 const o=orders?.[0],articles=o?.article_references;
 if(orders?.length!==1||o.id!==c.order_id||o.reference!==c.order_reference||o.available!==c.quantity||o.scanned!==scanned||o.reference_version!==2||o.short_reference!==refs.orderProjection(c.order_reference).short_reference||articles?.length!==c.quantity)return false;
 const expected=c.ordinals.map(x=>refs.projectUnit(c.order_reference,x));
 return articles.every((x,i)=>x.article_reference===expected[i].article_reference&&x.article_short_reference===expected[i].article_short_reference&&x.local_unit===false&&typeof x.selected==='boolean')&&articles.filter(x=>x.selected).length===scanned;
}
function exactResult(orders,c,refs){
 if(!c.ordinals)return exactPickupV2Result(normalizeArticles(orders),c,refs);
 return equal(normalizeArticles(orders),[{order_id:c.order_id,reference:c.order_reference,units:c.quantity,order_status:'collected',partial:false,article_references:c.ordinals.map(x=>refs.projectUnit(c.order_reference,x))}]);
}
function requiresPickupClient(scenario){return !['N19','N20'].includes(scenario);}
async function run({req,db,market,order,physical,customs,scope,relay,client,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanPress,humanCheck,scenario='M01',mixedCheckpoint=null}){
 check(requiresPickupClient(scenario)?Boolean(client?.page&&client?.identity):true,'LOCAL_IMPORT_PICKUP_CLIENT_REQUIRED');
 const BASE='http://127.0.0.1:3917',OPS='/api/admin/workspaces/operations/market/'+market,PATH='/api/pickup/client-session',refs=req('./services/order-reference-v2');
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const page=relay.page,actor=relay.identity.id,plans=bindBoxes(physical,market),quantity=physical.units;
 const mixed=scenario==='M03',baseCollections=mixed?1:0;
 check(mixed===Boolean(mixedCheckpoint)&&(!mixed||physical.local_ordinal===mixedCheckpoint.local_ordinal),'LOCAL_IMPORT_RELAY_MIXED_SCOPE');
 const importOrdinals=physical.ordinals||Array.from({length:quantity},(_,i)=>i+1);
 check(require('./campaign-import-departure').importOrdinalScope(importOrdinals,quantity,physical.local_ordinal),'LOCAL_IMPORT_RELAY_ORDINAL_SCOPE');
 const c={order_id:order.id,order_reference:order.reference,quantity,...(mixed?{ordinals:importOrdinals}:{})};
 const manual=scenario==='N36';
 const typed=l=>{if(!manual)return l.code;check(/^[A-HJ-NP-Z2-9]{8}$/.test(l.alias||''),'LOCAL_N36_RELAY_ALIAS_SCOPE');return l.alias;};
 const checkLocal=async()=>{
  if(!mixed)return;
  await mixedCheckpoint.isolation();
  const facts=await q("SELECT s.status::text session_status,i.reference_ordinal,i.collection_scan_id,sc.scanned_by,sc.pickup_relais_id FROM pickup_client_sessions s JOIN pickup_client_session_items i ON i.session_id=s.id JOIN scans sc ON sc.id=i.collection_scan_id WHERE s.id=$1 AND i.order_id=$2 AND s.user_id=$3 AND s.relais_id=$4",[mixedCheckpoint.session_id,order.id,scope.user_id,scope.relais_id]);
  check(facts.length===1&&facts[0].session_status==='CONSUMED'&&Number(facts[0].reference_ordinal)===mixedCheckpoint.local_ordinal&&facts[0].collection_scan_id===mixedCheckpoint.collection_scan_id&&facts[0].scanned_by===scope.agent_id&&facts[0].pickup_relais_id===scope.relais_id,'LOCAL_M03_FIRST_PICKUP_PROOF_DRIFT');
 };
 check(refs.isOrderReference(order.reference)&&actor===scope.agent_id&&relay.identity.role==='agent_relais'&&customs.shipments.length===plans.length,'LOCAL_IMPORT_RELAY_ACTOR_SCOPE');
 const capsRes=await page.request.get('/api/market-delegation/session/capabilities'),caps=await capsRes.json();
 check(capsRes.ok()&&caps.role==='agent_relais'&&caps.relay?.market_code===market&&caps.destinations?.includes('relay'),'LOCAL_IMPORT_RELAY_CAPABILITY');
 const nav=await humanGoto(page,BASE+'/admin',{waitUntil:'domcontentloaded'});
 check(nav?.headers()['x-admin-generation']==='v44-r0','LOCAL_IMPORT_RELAY_V44_REQUIRED');
 const frame=page.frameLocator('#integrated-host iframe:visible'),app=frame.locator('#app'),toast=frame.locator('#toast');
 const button=name=>frame.locator('[data-do='+JSON.stringify(name)+']');
 await app.waitFor({state:'visible',timeout:25000});
 const orderFacts=async()=>{
  const rows=await q("SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.simulation_scope,o.reference_v2_unit_count,m.code market,(SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) cash_count,(SELECT count(*)::int FROM cash_confirmation_controls c WHERE c.order_id=o.id AND c.state='CONFIRMED') cash_confirmed,(SELECT count(*)::int FROM scans s WHERE s.order_id=o.id AND s.step='collected') collection_count,(SELECT count(*)::int FROM local_stock_allocations a WHERE a.order_id=o.id) local_count FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1",[order.id]);
  const o=rows[0];check(rows.length===1&&o.reference===order.reference&&o.user_id===scope.user_id&&o.relais_id===scope.relais_id&&o.market===market&&o.simulation_scope==='G6-LOCAL'&&o.payment_status==='paid'&&Number(o.reference_v2_unit_count)===quantity+baseCollections&&o.cash_count===1&&o.cash_confirmed===1&&o.local_count===baseCollections,'LOCAL_IMPORT_RELAY_ORDER_SCOPE');
  const items=await q("SELECT pi.id,pi.order_item_id,pi.quantity::int quantity,pi.qty_shipped::int qty_shipped,pi.qty_received::int qty_received,pi.qty_collected::int qty_collected,p.id parcel_id,p.status::text parcel_status FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id JOIN order_items oi ON oi.id=pi.order_item_id WHERE p.order_id=$1 AND p.cancelled_at IS NULL AND oi.order_id=p.order_id AND oi.fulfillment_source='IMPORT' ORDER BY pi.id",[order.id]);
  const prior=customs.parcel_items;
  check(items.length===prior.length&&items.every(i=>prior.some(p=>p.id===i.id&&p.order_item_id===i.order_item_id&&p.parcel_id===i.parcel_id&&p.quantity===i.quantity&&p.qty_shipped===i.qty_shipped)&&i.qty_received>=i.qty_collected&&i.qty_shipped>=i.qty_received)&&items.reduce((n,i)=>n+i.quantity,0)===quantity,'LOCAL_IMPORT_RELAY_PARCEL_LINEAGE');
  return {o,items};
 };
 const bindings=async()=>q("SELECT r.ordinal,r.order_item_id,r.shipment_receipt_id,r.local_scan_id,l.label_id,s.shipment_id,s.box_unit_id FROM order_reference_unit_receipts r JOIN order_reference_unit_labels l ON l.order_id=r.order_id AND l.ordinal=r.ordinal JOIN international_shipment_relay_receipts s ON s.id=r.shipment_receipt_id WHERE r.order_id=$1 ORDER BY r.ordinal",[order.id]);
 const readLabels=async(ship)=>q("SELECT l.id label_id,l.qr_value code,l.short_alias alias,a.id allocation_id,a.order_id,a.order_item_id,b.id box_unit_id,b.reference box_reference,bl.short_alias box_code,u.ordinal FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id JOIN hub_scan_label_box_scans bs ON bs.label_id=l.id AND bs.removed_at IS NULL JOIN international_shipment_hub_units h ON h.physical_unit_id=bs.box_unit_id AND h.shipment_id=$1 JOIN hub_physical_units b ON b.id=h.physical_unit_id JOIN hub_scan_labels bl ON bl.physical_unit_id=b.id AND bl.target_type='COMBOX' AND bl.market_id=l.market_id AND bl.relais_id=l.relais_id JOIN order_reference_unit_labels u ON u.label_id=l.id AND u.order_id=a.order_id WHERE l.target_type='ARTICLE' AND l.relais_id=$2 ORDER BY u.ordinal",[ship.shipment_id,scope.relais_id]);
 const events=ship=>q("SELECT event_type,from_stage,to_stage,proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 AND event_type IN ('stage_changed','tracking_updated','customs_linked','customs_amount_confirmed') ORDER BY occurred_at,id",[ship.shipment_id]);
 const receipts=ship=>q("SELECT id,shipment_id,order_item_id,box_unit_id,relais_id,expected_qty,received_qty,received_by,proof_ref,incident_id FROM international_shipment_relay_receipts WHERE shipment_id=$1 ORDER BY order_item_id",[ship.shipment_id]);
 async function shipmentRead(ship,box,labels,received,proof,collected=false){
  const st=await q("SELECT stage,customs_shipment_id FROM international_shipments WHERE id=$1",[ship.shipment_id]);
  check(st.length===1&&st[0].stage===(received?'relay_received':'local_delivery')&&st[0].customs_shipment_id===ship.customs_id,'LOCAL_IMPORT_RELAY_SHIPMENT_DRIFT');
  const expected=[...ship.events,...(received?[{event_type:'stage_changed',from_stage:'local_delivery',to_stage:'relay_received',proof_ref:proof,actor_id:actor}]:[])];
  check(equal(await events(ship),expected),'LOCAL_IMPORT_RELAY_EVENT_DRIFT');
  const rows=await receipts(ship),itemIds=[...new Set(labels.map(x=>x.order_item_id))];
  check(rows.length===(received?itemIds.length:0)&&(!received||itemIds.every(id=>rows.filter(r=>r.order_item_id===id&&r.box_unit_id===box.id&&r.relais_id===scope.relais_id&&Number(r.expected_qty)===labels.filter(l=>l.order_item_id===id).length&&Number(r.received_qty)===Number(r.expected_qty)&&r.received_by===actor&&r.proof_ref===proof&&r.incident_id===null).length===1)),'LOCAL_IMPORT_RELAY_RECEIPT_DRIFT');
  const response=await page.request.get(OPS+'/relay-shipments',{maxRedirects:0}),data=await response.json(),ss=data.shipments?.filter(s=>s.reference===ship.shipment_ref)||[],b=ss[0]?.boxes?.[0],o=b?.orders?.[0];
  check(response.ok()&&ss.length===1&&ss[0].stage===st[0].stage&&ss[0].boxes.length===1&&b.unit_id===box.id&&b.reference===box.reference&&b.orders.length===1&&o.order_id===order.id&&o.reference===order.reference&&o.items.length===itemIds.length&&itemIds.every(id=>o.items.filter(i=>i.order_item_id===id&&i.expected===labels.filter(l=>l.order_item_id===id).length&&i.received===(received?i.expected:null)&&i.handed===(collected?i.expected:0)&&i.incident_id===null).length===1),'LOCAL_IMPORT_RELAY_API_PG_DRIFT');
  return rows;
 }
 const all=[],done=[];
 const edge=['N19','N20'].includes(scenario),action=scenario==='N19'?'N19_LOCAL_TRANSPORT_DELAY_LOSS':scenario==='N20'?'N20_RELAY_DISCREPANCY':'RELAY_RECEIPT';
 if(edge)check(customs.shipments.length===1&&plans.length===1,'LOCAL_RELAY_DISCREPANCY_SCOPE');
 stage(action);
 const initial=await orderFacts();
 await checkLocal();check(initial.o.collection_count===baseCollections&&initial.items.every(i=>i.qty_received===0&&i.qty_collected===0&&i.parcel_status==='shipped')&&(await bindings()).length===0,'LOCAL_IMPORT_RELAY_RECONCILE_FIRST');
 for(const ship of customs.shipments){
  const box=plans.find(x=>x.id===ship.box_id);check(box&&ship.stage==='local_delivery'&&ship.market===market&&ship.box_ref===box.reference,'LOCAL_IMPORT_RELAY_BOX_SCOPE');
  const labels=bindLabels(await readLabels(ship),box,order,refs);
  const proof='SIM-LOCAL-R4-'+ship.shipment_ref+'-relay-receipt';
  await shipmentRead(ship,box,labels,false,proof);
  if(scenario==='N19'){
   const n=req('./scripts/recette/canonical/negative-scenarios'),delay=await n.snapLocalTransport(db,{orderId:order.id,shipmentId:ship.shipment_id});
   check(delay.stage==='local_delivery'&&delay.receipts===0&&delay.collected_scans===0&&!['available','collected'].includes(delay.order_status),'LOCAL_N19_DELAY_SCOPE');
   // The existing canonical loss declaration is a distinct screen gesture,
   // not an empty physical scan on the V44 normal receipt form.
   await humanGoto(page,BASE+'/admin/relais-live?view=execute&market='+market,{waitUntil:'domcontentloaded'});
   const card=page.locator('[data-relay-shipment='+JSON.stringify(ship.shipment_ref)+']');await card.waitFor({state:'visible',timeout:30000});
   if(!await card.evaluate(e=>e.open))await humanClick(null,card.locator('summary').first());
   await humanClick(null,card.locator('[data-relay-loss-details] summary'));
   await humanFill(null,card.locator('input[data-relay-loss-proof]'),proof);await humanCheck(null,card.locator('input[data-relay-confirm-whole]'));
   const body={proof_ref:proof,scanned_labels:[],declare_unreceived:true,confirm_whole_shipment:true};
   const endpoint=OPS+'/relay-shipments/'+encodeURIComponent(ship.shipment_ref)+'/receive';
   const r=await post(relay,'n19-loss',endpoint,b=>equal(b,body),()=>humanClick(null,card.locator('[data-workspace-action="relay-shipment-declare-unreceived"]')),[200,201]);
   check(r.result?.receipts?.length>0&&r.result.receipts.every(x=>x.incident_id),'LOCAL_N19_INCIDENT_RESPONSE');
   pass(action,{delay,expected:labels.length,received:0,screenshot:await shot(relay,'n19-loss')});
   stage('N19_LOSS_INCIDENT_ORACLE');const oracle=await n.oracleN19(db,{orderId:order.id});pass('N19_LOSS_INCIDENT_ORACLE',{oracle});return {scenario,oracle};
  }
  const tab=app.locator('[data-do="v43-tab"][data-id="tri"]');await tab.waitFor({state:'visible',timeout:25000});check(await tab.count()===1,'LOCAL_IMPORT_RELAY_TAB');await humanClick(page,tab);
  if(!await frame.locator('#phoneScan').isVisible())await humanClick(page,button('phone-toggle'));
  const scan=async code=>{const input=frame.locator('#phoneScan');await humanFill(page,input,code);await humanPress(page,input,'Enter');};
  await scan(labels[0].box_code);await toast.filter({hasText:'KOMBOX reconnue'}).waitFor({state:'visible',timeout:20000});
  const scanned=scenario==='N20'?labels.slice(0,-1):labels;
  check(scanned.length>0&&(scenario!=='N20'||labels.length===2&&new Set(labels.map(x=>x.order_item_id)).size===1),'LOCAL_N20_TWO_UNITS_SAME_LINE_REQUIRED');
  for(const [i,l] of scanned.entries()){await scan(typed(l));await app.getByText((i+1)+' / '+labels.length+' scanné(s)',{exact:true}).waitFor({state:'visible',timeout:20000});}
  await humanFill(page,frame.locator('#v43ReceiptProof'),proof);
  if(scenario==='N20')await humanCheck(null,frame.locator('#v43ReceiptGap'));
  const finish=button('relay-finish');check(await finish.count()===1&&await finish.isEnabled()&&(await frame.locator('#v43ReceiptGap').isChecked())===(scenario==='N20'),'LOCAL_IMPORT_RELAY_FINISH_CONTROL');
  await attest();await shipmentRead(ship,box,labels,false,proof);
  const before=await orderFacts();
  const body={scanned_labels:scanned.map(typed),proof_ref:proof,...(scenario==='N20'?{close_with_gap:true}:{})},endpoint=OPS+'/relay-shipments/'+encodeURIComponent(ship.shipment_ref)+'/receive';
  const r=await post(relay,'relay-receipt-'+ship.shipment_id,endpoint,b=>equal(b,body),()=>humanClick(page,finish),[201]);
  if(scenario==='N20'){
   check(r.ok===true&&r.result?.reference===ship.shipment_ref&&r.result.receipts?.length===1&&r.result.receipts[0].incident_id,'LOCAL_N20_INCIDENT_RESPONSE');
   pass(action,{expected:labels.length,scanned:scanned.length,screenshot:await shot(relay,'n20-discrepancy')});
   stage('N20_DISCREPANCY_ORACLE');const oracle=await req('./scripts/recette/canonical/negative-scenarios').oracleN20(db,{orderId:order.id});check(oracle.received_qty===1&&oracle.expected_qty===2,'LOCAL_N20_EXACT_SHORTAGE');pass('N20_DISCREPANCY_ORACLE',{oracle});return {scenario,oracle};
  }
  check(r.ok===true&&r.result?.reference===ship.shipment_ref&&r.result.stage==='relay_received'&&r.result.complete===true&&exactReceiptLines(r.result.receipts,labels,box,refs),'LOCAL_IMPORT_RELAY_RESPONSE_DRIFT');
  await toast.filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:25000});
  const rows=await shipmentRead(ship,box,labels,true,proof);
  all.push(...labels);done.push({ship,box,labels,proof,rows});
  const actual=await bindings(),facts=await orderFacts();
  check(actual.length===all.length&&all.every(l=>actual.filter(a=>Number(a.ordinal)===l.ordinal&&a.order_item_id===l.order_item_id&&a.label_id===l.label_id&&a.box_unit_id===l.box_unit_id&&!a.local_scan_id&&done.some(d=>d.ship.shipment_id===a.shipment_id&&d.rows.some(r=>r.id===a.shipment_receipt_id&&r.order_item_id===l.order_item_id))).length===1)&&facts.items.reduce((n,i)=>n+i.qty_received,0)===all.length&&facts.items.every(i=>i.qty_collected===0)&&facts.o.collection_count===baseCollections&&facts.items.every(i=>i.qty_received>=before.items.find(b=>b.id===i.id).qty_received),'LOCAL_IMPORT_RELAY_V2_RECEIPT_DRIFT');
 }
 const ready=await orderFacts(),beforeBindings=await bindings();
 check(equal(all.map(l=>l.ordinal).sort((a,b)=>a-b),importOrdinals)&&ready.o.status==='available'&&ready.items.every(i=>i.qty_received===i.quantity&&i.qty_collected===0&&i.parcel_status==='available'),'LOCAL_IMPORT_RELAY_AVAILABLE_SCOPE');
 pass('RELAY_RECEIPT',{shipments:done.map(d=>({shipment_id:d.ship.shipment_id,box_id:d.box.id,receipt_ids:d.rows.map(r=>r.id),units:d.labels.length})),ordinals:all.map(l=>l.ordinal),screenshot:await shot(relay,'13-relay-receipt'),physical_event_simulated:true});
 stage('CLIENT_PICKUP');
 const card=await waitPickupOrderCard(page,app,frame,order.reference,humanClick);
 const cp=client.page;check(client.identity.id===scope.user_id&&client.identity.role==='client','LOCAL_IMPORT_PICKUP_CLIENT_SCOPE');
 await humanGoto(cp,BASE+'/boutique/?market='+market,{waitUntil:'domcontentloaded'});
 const eligible=await cp.request.get(PATH+'/relays'),data=await eligible.json(),available=data.relays?.filter(x=>x.relais_id===scope.relais_id)||[];
 check(eligible.ok()&&available.length===1&&available[0].available===quantity&&available[0].orders===1,'LOCAL_IMPORT_PICKUP_ELIGIBILITY');
 check((await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[scope.user_id,scope.relais_id])).length===0,'LOCAL_IMPORT_PICKUP_ACTIVE_SESSION');
 const track=cp.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]');await track.waitFor({state:'visible',timeout:20000});check(await track.count()===1,'LOCAL_IMPORT_PICKUP_NAV');await humanClick(cp,track);
 const withdrawal=cp.locator('#k-track-view [data-withdrawal-relay='+JSON.stringify(scope.relais_id)+']');await withdrawal.waitFor({state:'visible',timeout:25000});
 const codeEl=withdrawal.locator('[data-withdrawal-code]'),issue=withdrawal.locator('button.k-withdrawal-action');
 check(await withdrawal.count()===1&&await codeEl.count()===0&&await issue.count()===1&&await issue.isEnabled(),'LOCAL_IMPORT_PICKUP_CREDENTIAL_CONTROL');
 // No credential, QR, raw response, hash or screenshot is written to evidence.
 const issued=await post(client,'credential',PATH+'/credential',b=>equal(b,{relais_id:scope.relais_id}),()=>humanClick(cp,issue),[201]);
 await codeEl.waitFor({state:'visible',timeout:20000});await withdrawal.locator('img.k-withdrawal-qr').waitFor({state:'visible',timeout:10000});
 let code=await codeEl.getAttribute('data-withdrawal-code');check(/^[A-HJ-NP-Z2-9]{8}$/.test(code||'')&&issued.code===code,'LOCAL_IMPORT_PICKUP_CREDENTIAL_DRIFT');
 const sessions=await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",[scope.user_id,scope.relais_id,createHash('sha256').update(code).digest('hex')]);
 check(sessions.length===1,'LOCAL_IMPORT_PICKUP_ISSUE_PG');const sid=sessions[0].id;check(!mixed||sid!==mixedCheckpoint.session_id,'LOCAL_M03_PICKUP_SESSION_REUSED');await client.ctx.close();
 const selected=[];
 async function session(consumed=false){
  const ss=await q("SELECT user_id,relais_id,status,opened_by,opened_at IS NOT NULL opened,closed_at IS NOT NULL closed,expires_at>now() valid FROM pickup_client_sessions WHERE id=$1",[sid]);
  check(ss.length===1&&ss[0].user_id===scope.user_id&&ss[0].relais_id===scope.relais_id&&ss[0].opened_by===actor&&ss[0].opened===true&&ss[0].closed===consumed&&ss[0].status===(consumed?'CONSUMED':'OPEN')&&(consumed||ss[0].valid===true),'LOCAL_IMPORT_PICKUP_SESSION_DRIFT');
  const items=await q("SELECT order_id,order_item_id,label_id,scanned_by,reference_ordinal,collection_scan_id FROM pickup_client_session_items WHERE session_id=$1 ORDER BY reference_ordinal",[sid]);
  check(items.length===selected.length&&selected.every(id=>items.filter(i=>i.label_id===id&&i.order_id===order.id&&i.scanned_by===actor&&all.some(l=>l.label_id===id&&l.order_item_id===i.order_item_id&&l.ordinal===Number(i.reference_ordinal))&&Boolean(i.collection_scan_id)===consumed).length===1),'LOCAL_IMPORT_PICKUP_SESSION_ITEMS');
  const res=await page.request.get(PATH+'/'+sid,{maxRedirects:0}),api=await res.json();
  check(res.ok()&&api.sessionId===sid&&api.status===ss[0].status&&(consumed?equal(api.orders,[]):exactSelected(api.orders,c,all,selected,refs)),'LOCAL_IMPORT_PICKUP_API_PG_DRIFT');
  return items;
 }
 async function pickupPost(key,tail,body,action,gesture){
  await action.waitFor({state:'visible',timeout:25000});check(await action.count()===1&&await action.isEnabled(),'LOCAL_IMPORT_PICKUP_ACTION');
  const previous=await action.elementHandle();check(previous,'LOCAL_IMPORT_PICKUP_HANDLE');
  try{const r=await post(relay,key,PATH+tail,b=>equal(b,body),gesture,[200]);await previous.waitForElementState('hidden',{timeout:30000});await toast.filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:30000});return r;}finally{await previous.dispose().catch(()=>{});}
 }
 await humanClick(page,card.locator('[data-do="pickup-open"]'));
 const field=frame.locator('#pickupCode');check(await field.getAttribute('type')==='password','LOCAL_IMPORT_PICKUP_CODE_MASK');await humanFill(page,field,code);
 const opened=await pickupPost('open','/open',{credential:code},button('pickup-auth'),()=>humanClick(page,button('pickup-auth')));code=null;
 check(opened.sessionId===sid&&exactSelected(opened.orders,c,all,selected,refs),'LOCAL_IMPORT_PICKUP_OPEN_DRIFT');
 const active=frame.locator('#pickupActive');await active.getByRole('heading',{name:'Retrait autorisé',exact:true}).waitFor({state:'visible',timeout:25000});await active.getByText('0 / '+quantity+' scanné(s)',{exact:true}).waitFor({state:'visible',timeout:25000});
 await session();check(equal(await orderFacts(),ready)&&equal(await bindings(),beforeBindings),'LOCAL_IMPORT_PICKUP_OPEN_MOVED_STOCK');
 if(!await frame.locator('#phoneScan').isVisible())await humanClick(page,button('phone-toggle'));
 for(const l of [...all].sort((a,b)=>a.ordinal-b.ordinal)){
  const scanner=frame.locator('#phoneScan'),action=button('phone-submit');
  check(await scanner.inputValue()===''&&await action.isEnabled(),'LOCAL_IMPORT_PICKUP_SCANNER_NOT_READY');
  await humanFill(page,scanner,typed(l));
  const r=await pickupPost('scan-'+l.ordinal,'/'+sid+'/scan',{code:typed(l)},action,()=>humanPress(page,scanner,'Enter'));
  selected.push(l.label_id);
  check(r.refused===false&&exactSelected(r.orders,c,all,selected,refs),'LOCAL_IMPORT_PICKUP_SCAN_SCOPE');
  await active.getByText(selected.length+' / '+quantity+' scanné(s)',{exact:true}).waitFor({state:'visible',timeout:25000});
  await session();check(equal(await orderFacts(),ready)&&equal(await bindings(),beforeBindings),'LOCAL_IMPORT_PICKUP_SCAN_MOVED_STOCK');
 }
 await active.getByText('Tous les articles disponibles sont scannés',{exact:true}).waitFor({state:'visible',timeout:20000});
 const finished=await pickupPost('confirm','/'+sid+'/confirm',{},button('pickup-finish'),()=>humanClick(page,button('pickup-finish')));
 check(finished.success===true&&finished.needs_new_credential===false&&exactResult(finished.orders,c,refs),'LOCAL_IMPORT_PICKUP_CONFIRM_SCOPE');
 await active.waitFor({state:'detached',timeout:25000});
 const final=await orderFacts(),items=await session(true);
 const allScans=await q("SELECT id,scanned_by,pickup_method,pickup_relais_id FROM scans WHERE order_id=$1 AND step='collected'",[order.id]);
 const scans=allScans.filter(x=>!mixed||x.id!==mixedCheckpoint.collection_scan_id);
 await checkLocal();
 check(final.o.status==='collected'&&final.o.collection_count===baseCollections+1&&allScans.length===baseCollections+1&&final.items.every(i=>i.qty_collected===i.quantity&&i.parcel_status==='collected')&&scans.length===1&&scans[0].scanned_by===actor&&scans[0].pickup_method==='PICKUP_CODE'&&scans[0].pickup_relais_id===scope.relais_id&&items.every(i=>i.collection_scan_id===scans[0].id)&&equal(await bindings(),beforeBindings),'LOCAL_IMPORT_PICKUP_FINAL_DRIFT');
 for(const d of done)check(equal(await shipmentRead(d.ship,d.box,d.labels,true,d.proof,true),d.rows),'LOCAL_IMPORT_PICKUP_RECEIPT_MUTATED');
 const external=await q("SELECT (SELECT count(*)::int FROM supplier_execution_orders e WHERE e.purchase_order_id IN (SELECT DISTINCT pl.purchase_order_id FROM purchase_lines pl JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1)) external_orders,(SELECT count(*)::int FROM supplier_execution_payments e WHERE e.purchase_order_id IN (SELECT DISTINCT pl.purchase_order_id FROM purchase_lines pl JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1)) external_payments",[order.id]);
 check(external[0]?.external_orders===0&&external[0].external_payments===0&&relay.blocked.length===0&&client.blocked.length===0,'LOCAL_IMPORT_PICKUP_EXTERNAL_OR_BLOCKED');
 await attest();
 const result={order_status:'collected',units:quantity,ordinals:items.map(i=>Number(i.reference_ordinal)),collection_scan_id:scans[0].id,credential_recorded:false,supplier_execution_rows:0,independent_pg_readback:true};
 pass('CLIENT_PICKUP',result);
 return result;
}
module.exports={bindLabels,exactReceiptLines,exactSelected,exactResult,requiresPickupClient,run};
