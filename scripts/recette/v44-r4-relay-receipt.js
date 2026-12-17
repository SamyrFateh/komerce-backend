/** @komerce-arch-lite
 * @role v44-r4-relay-receipt
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Native V44 M01 receipt, exact scan and independent API/PG readback.
 * @db-read orders, parcels, parcel_items, users, relais, markets, hub_purchase_allocations, international_shipments, international_shipment_relay_receipts, international_shipment_events, cash_collections, cash_confirmation_controls, scans
 * @db-write none
 * @impact-areas staging-only, logistics
 */
'use strict';
const {isDeepStrictEqual}=require('node:util');
const {goldenQuantity}=require('./v44-r1-browser-controls');
const {articleCodesForShipment,planScans}=require('./canonical/relay-receipt-scan');
const {humanClick,humanFill,humanPress}=require('./canonical/actors/human-gestures');
const BASE='https://komerce-backend-production.up.railway.app';
const REFERENCE='KZSJS56';
const proofFor = c => 'SIM-STAGING-R4-' + (c.order_reference || REFERENCE) + '-relay-receipt';
const OPS='/api/admin/workspaces/operations/market/KM';
const check=(condition,code)=>{if(!condition)throw Error('V44_R4_RELAY_'+code)};
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
async function snapshot(db,page,c,actorId,received,collected=false){
 const quantity=goldenQuantity(c);
 const rows=(await db.query(
  "SELECT o.id,o.user_id,o.relais_id,o.status::text AS order_status,o.payment_status::text AS payment_status,p.status::text AS parcel_status,pi.order_item_id,pi.qty_shipped,pi.qty_received,pi.qty_collected,s.stage,"+
  "(SELECT count(*)::int FROM cash_collections cc WHERE cc.order_id=o.id) AS cash_count,"+
  "(SELECT count(*)::int FROM cash_confirmation_controls cc WHERE cc.order_id=o.id AND cc.state='CONFIRMED') AS cash_confirmed,"+
  "(SELECT count(*)::int FROM scans sc WHERE sc.order_id=o.id AND sc.step='collected') AS collected "+
  "FROM orders o JOIN parcels p ON p.order_id=o.id JOIN parcel_items pi ON pi.parcel_id=p.id JOIN hub_purchase_allocations a ON a.order_item_id=pi.order_item_id AND a.order_id=o.id "+
  "JOIN markets m ON m.id=o.market_id JOIN international_shipments s ON s.id=$5 AND s.market_id=m.id JOIN users u ON u.id=$4 AND u.relais_id=o.relais_id AND u.role='agent_relais' JOIN relais re ON re.id=o.relais_id AND re.market_id=m.id AND re.is_active "+
  "WHERE o.id=$1 AND p.id=$2 AND a.id=$3 AND o.reference=$6 AND m.code='KM' AND o.simulation_scope='G6-BUYER'",
  [c.order_id,c.parcel_id,c.allocation_id,actorId,c.shipment_id,c.order_reference || REFERENCE])).rows;
 const row=rows[0];
 check(rows.length===1&&UUID.test(row.relais_id||'')&&row.payment_status==='paid'&&row.cash_count===1&&row.cash_confirmed===1&&row.collected===(collected?1:0)&&
  row.stage===(received?'relay_received':'local_delivery')&&row.parcel_status===(collected?'collected':received?'available':'shipped')&&(!received||row.order_status===(collected?'collected':'available'))&&
  Number(row.qty_shipped)===quantity&&Number(row.qty_received)===(received?quantity:0)&&Number(row.qty_collected)===(collected?quantity:0),'ORDER_SCOPE_DRIFT');
 const receipts=(await db.query('SELECT shipment_id,order_item_id,box_unit_id,relais_id,expected_qty,received_qty,received_by,proof_ref,incident_id FROM international_shipment_relay_receipts WHERE shipment_id=$1',[c.shipment_id])).rows;
 check(receipts.length===(received?1:0)&&(!received||(receipts[0].order_item_id===row.order_item_id&&receipts[0].box_unit_id===c.box_id&&receipts[0].relais_id===row.relais_id&&Number(receipts[0].expected_qty)===quantity&&Number(receipts[0].received_qty)===quantity&&receipts[0].received_by===actorId&&receipts[0].proof_ref===proofFor(c)&&receipts[0].incident_id==null)),'RECEIPT_DRIFT');
 const events=(await db.query("SELECT event_type,from_stage,to_stage,proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 ORDER BY occurred_at,id",[c.shipment_id])).rows;
 const capsResponse=await page.request.get('/api/market-delegation/session/capabilities');
 const caps=await capsResponse.json();
 check(capsResponse.ok()&&caps.role==='agent_relais'&&caps.relay?.market_code==='KM'&&caps.destinations?.includes('relay'),'CAPABILITY_DRIFT');
 const response=await page.request.get(OPS+'/relay-shipments',{maxRedirects:0});
 check(response.ok(),'API_REFUSED');
 const data=await response.json(), shipments=(data.shipments||[]).filter(s=>s.reference===c.shipment_ref);
 const shipment=shipments[0],box=shipment?.boxes?.[0],order=box?.orders?.[0],item=order?.items?.[0];
 check(shipments.length===1&&shipment.stage===row.stage&&shipment.boxes.length===1&&box.unit_id===c.box_id&&box.reference===c.box_ref&&box.orders.length===1&&order.order_id===c.order_id&&order.reference===(c.order_reference || REFERENCE)&&order.items.length===1&&item.order_item_id===row.order_item_id&&item.expected===quantity&&item.received===(received?quantity:null)&&item.handed===(collected?quantity:0)&&item.incident_id==null,'API_PG_DRIFT');
 return {row,receipts,events};
}
async function receipt({db,page,blocked,checkpoint:c,runtime,verifyPrior,exactPost}){
 const me=await page.request.get('/api/auth/me'),actor=await me.json();
 check(me.ok()&&actor.role==='agent_relais'&&UUID.test(actor.id||''),'ACTOR_INVALID');
 const quantity=goldenQuantity(c);
 const prior=await verifyPrior(),before=await snapshot(db,page,c,actor.id,false);
 const labels=await articleCodesForShipment(db,c.shipment_id,before.row.relais_id),plan=planScans(labels);
 check(labels.length===quantity&&labels.every(l=>l.order_item_id===before.row.order_item_id&&l.box_unit_id===c.box_id)&&plan.box?.reference===c.box_ref&&plan.codes.length===quantity&&new Set(plan.codes).size===quantity,'LABEL_LINEAGE');
 const frame=page.frameLocator('#integrated-host iframe'),app=frame.locator('#app'),toast=frame.locator('#toast');
 const button=name=>frame.locator('[data-do="'+name+'"]');
 await app.waitFor({state:'visible',timeout:25000});
 // V44_RELAY_RECEIPT_POST_NAVIGATION
 await page.locator('#v44-r0-curtain').waitFor({state:'detached',timeout:25000});
 const tab=page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="receipt"]');
 await tab.waitFor({state:'visible',timeout:25000});
 check(await tab.count()===1,'TAB_AMBIGUOUS');
 await humanClick(page,tab);
 if(!await frame.locator('#phoneScan').isVisible())await humanClick(page,button('phone-toggle'));
 const scan=async code=>{const input=frame.locator('#phoneScan');await humanFill(page,input,code);await humanPress(page,input,'Enter');};
 await scan(plan.box.code);
 await toast.filter({hasText:'KOMBOX reconnue'}).waitFor({timeout:20000});
 for(const [index,code] of plan.codes.entries()){
  await scan(code);
  await app.getByText((index+1)+' / '+quantity+' scanné(s)',{exact:true}).waitFor({timeout:20000});
 }
 await humanFill(page,frame.locator('#v43ReceiptProof'),proofFor(c));
 const finish=button('relay-finish');
 check(await finish.count()===1&&await finish.isEnabled()&&!await frame.locator('#v43ReceiptGap').isChecked(),'CONTROL_DRIFT');
 await runtime();
 check(blocked.length===0&&isDeepStrictEqual(await snapshot(db,page,c,actor.id,false),before)&&isDeepStrictEqual(await verifyPrior(),prior),'PREWRITE_DRIFT');
 const result=await exactPost({page,endpoint:BASE+OPS+'/relay-shipments/'+encodeURIComponent(c.shipment_ref)+'/receive',button:finish,body:{scanned_labels:plan.codes,proof_ref:proofFor(c)},blocked});
 check(result.status===201&&result.result?.reference===c.shipment_ref&&result.result.stage==='relay_received'&&result.result.complete===true&&result.result.receipts?.length===1&&result.result.receipts[0].order_item_id===before.row.order_item_id&&result.result.receipts[0].box_unit_id===c.box_id&&result.result.receipts[0].received===quantity,'HTTP_DRIFT');
 const after=await snapshot(db,page,c,actor.id,true);
 check(after.events.length===before.events.length+1&&isDeepStrictEqual(after.events.slice(0,-1),before.events)&&isDeepStrictEqual(after.events.at(-1),{event_type:'stage_changed',from_stage:'local_delivery',to_stage:'relay_received',proof_ref:proofFor(c),actor_id:actor.id})&&blocked.length===0,'HISTORY_DRIFT');
 await toast.filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({timeout:20000});
 await runtime();
 return {verdict:'V44_R4_M01_RELAY_RECEIPT_API_PG_PASS',stage:'relay_received',checkpoint:c,relay_id:after.row.relais_id,actor_id:actor.id,order_item_id:after.row.order_item_id,receipt:after.receipts[0]};
}
module.exports={receipt,snapshot,PROOF:proofFor({})};
