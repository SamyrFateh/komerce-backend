/** @komerce-arch-lite
 * @role v44-r4-pickup
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Native V44 M01 V35 pickup; one credential, one article, one handoff.
 * @db-read orders, order_items, parcels, parcel_items, pickup_client_sessions, pickup_client_session_items, hub_scan_labels, hub_purchase_allocations, scans
 * @db-write none
 * @impact-areas staging-only, logistics
 */
'use strict';
const {isDeepStrictEqual}=require('node:util');
const {createHash}=require('node:crypto');
const {snapshot}=require('./v44-r4-relay-receipt');
const {goldenQuantity}=require('./v44-r1-browser-controls');
const {articleCodesForShipment}=require('./canonical/relay-receipt-scan');
const {humanClick,humanFill,humanPress}=require('./canonical/actors/human-gestures');
const BASE='https://komerce-backend-production.up.railway.app';
const PATH='/api/pickup/client-session';
const REF='KZSJS56';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(condition,code)=>{if(!condition)throw Error('V44_R4_PICKUP_'+code)};
function exactOrders(orders,c,scanned){
 return isDeepStrictEqual(orders,[{id:c.order_id,reference:c.order_reference || REF,available:goldenQuantity(c),scanned}]);
}
async function exactSessionPost({page,tail,body,gesture,blocked}){
 const url=BASE+PATH+tail;
 let sent=false;
 const handler=async route=>{
  const request=route.request();
  if(request.method()!=='POST')return route.fallback();
  let payload;try{payload=request.postDataJSON()}catch(_){}
  if(!sent&&isDeepStrictEqual(payload,body)){sent=true;return route.continue()}
  blocked.push({method:request.method(),path:new URL(request.url()).pathname});
  return route.abort('blockedbyclient');
 };
 await page.route(url,handler);
 try{
  const [response]=await Promise.all([page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST',{timeout:30000}),gesture()]);
  const json=await response.json();
  check(sent&&response.status()===200&&blocked.length===0,'HTTP_UNCONFIRMED');
  return json;
 }finally{await page.unroute(url,handler)}
}
async function eligible(db,row,c){
 const lines=(await db.query(
  "SELECT o.id AS order_id,oi.id AS order_item_id,SUM(pi.qty_received-pi.qty_collected)::int AS available "+
  "FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN parcel_items pi ON pi.order_item_id=oi.id "+
  "JOIN parcels p ON p.id=pi.parcel_id AND p.cancelled_at IS NULL AND p.status='available' "+
  "WHERE o.user_id=$1 AND o.relais_id=$2 AND o.payment_status='paid' AND o.status NOT IN ('cancelled','refunded') "+
  "GROUP BY o.id,oi.id HAVING SUM(pi.qty_received-pi.qty_collected)>0",
  [row.user_id,row.relais_id])).rows;
 check(isDeepStrictEqual(lines,[{order_id:c.order_id,order_item_id:row.order_item_id,available:goldenQuantity(c)}]),'ELIGIBLE_SCOPE_DRIFT');
}
async function sessionSnapshot(db,page,c,row,sid,actorId,labelIds,phase){
 const expected=Array.isArray(labelIds)?labelIds:phase==='open'?[]:[labelIds];
 check(new Set(expected).size===expected.length&&expected.length<=goldenQuantity(c)&&(phase!=='consumed'||expected.length===goldenQuantity(c)),'SESSION_LABEL_SCOPE');
 const sessions=(await db.query(
  'SELECT id,user_id,relais_id,status,opened_by,opened_at IS NOT NULL AS opened,closed_at IS NOT NULL AS closed,expires_at>now() AS valid FROM pickup_client_sessions WHERE id=$1',
  [sid])).rows;
 const session=sessions[0],consumed=phase==='consumed';
 check(sessions.length===1&&session.user_id===row.user_id&&session.relais_id===row.relais_id&&
  session.status===(consumed?'CONSUMED':'OPEN')&&session.opened_by===actorId&&session.opened===true&&
  session.closed===consumed&&(consumed||session.valid===true),'SESSION_PG_DRIFT');
 const items=(await db.query('SELECT order_id,order_item_id,label_id,scanned_by FROM pickup_client_session_items WHERE session_id=$1',[sid])).rows;
 check(items.length===expected.length&&new Set(items.map(i=>i.label_id)).size===expected.length&&items.every(i=>i.order_id===c.order_id&&i.order_item_id===row.order_item_id&&expected.includes(i.label_id)&&i.scanned_by===actorId),'SESSION_ITEM_DRIFT');
 const response=await page.request.get(PATH+'/'+sid,{maxRedirects:0}),api=await response.json();
 check(response.ok()&&api.sessionId===sid&&api.status===session.status&&
  (consumed?isDeepStrictEqual(api.orders,[]):exactOrders(api.orders,c,expected.length)),'SESSION_API_PG_DRIFT');
 return {status:session.status,items};
}
async function pickup({db,page,blocked,checkpoint:c,runtime,issueCredential}){
 // Only the test customer's freshly issued code from the real client screen.
 // Never record, print, guess, regenerate, or accept a credential from a public issue.
 check(typeof issueCredential==='function','SECURE_CLIENT_CREDENTIAL_REQUIRED');
 const me=await page.request.get('/api/auth/me'),actor=await me.json();
 check(me.ok()&&actor.role==='agent_relais'&&UUID.test(actor.id||''),'ACTOR_INVALID');
 const quantity=goldenQuantity(c);
 const before=await snapshot(db,page,c,actor.id,true);
 const row=before.row;
 await eligible(db,row,c);
 const credential=await issueCredential(row);
 check(/^[A-HJ-NP-Z2-9]{8}$/.test(credential||''),'SECURE_CLIENT_CREDENTIAL_REQUIRED');
 check(isDeepStrictEqual(await snapshot(db,page,c,actor.id,true),before),'CREDENTIAL_MOVED_PHYSICAL_STOCK');
 const hash=createHash('sha256').update(credential).digest('hex');
 const issued=(await db.query(
  "SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",
  [row.user_id,row.relais_id,hash])).rows;
 check(issued.length===1&&UUID.test(issued[0].id),'ISSUED_CREDENTIAL_SCOPE');
 const sid=issued[0].id;
 const labels=await articleCodesForShipment(db,c.shipment_id,row.relais_id);
 check(labels.length===quantity&&labels.every(l=>l.order_item_id===row.order_item_id&&l.box_unit_id===c.box_id)&&new Set(labels.map(l=>l.code)).size===quantity,'LABEL_SCOPE');
 const plan=[];
 for(const {code} of labels){
  const found=(await db.query("SELECT id FROM hub_scan_labels WHERE allocation_id=$1 AND target_type='ARTICLE' AND qr_value=$2",[c.allocation_id,code])).rows;
  check(found.length===1&&UUID.test(found[0].id),'LABEL_ID_DRIFT');
  const labelId=found[0].id;
  check(!plan.some(l=>l.labelId===labelId),'LABEL_DUPLICATE');
  const used=(await db.query('SELECT 1 FROM pickup_client_session_items WHERE label_id=$1 OR session_id=$2',[labelId,sid])).rows;
  check(used.length===0,'LABEL_OR_SESSION_ALREADY_USED');
  plan.push({code,labelId});
 }
 const scannedIds=[];
 const frame=page.frameLocator('#integrated-host iframe'),app=frame.locator('#app'),toast=frame.locator('#toast');
 const button=name=>frame.locator('[data-do="'+name+'"]');
 await app.waitFor({state:'visible',timeout:25000});
 await humanClick(page,app.locator('.v43-nav').getByRole('button',{name:/^Remise client/}));
 const card=app.locator('.relay-order-card').filter({has:frame.getByRole('heading',{name:c.order_reference || REF,exact:true})});
 check(await card.count()===1,'ORDER_CARD_AMBIGUOUS');
 await humanClick(page,card.locator('[data-do="pickup-open"]'));
 const field=frame.locator('#pickupCode');
 check(await field.getAttribute('type')==='password','CODE_FIELD_NOT_MASKED');
 await humanFill(page,field,credential);
 await runtime();
 await eligible(db,row,c);
 check(isDeepStrictEqual(await snapshot(db,page,c,actor.id,true),before)&&blocked.length===0,'PREOPEN_DRIFT');
 const opened=await exactSessionPost({page,tail:'/open',body:{credential},blocked,gesture:()=>humanClick(page,button('pickup-auth'))});
 check(opened.sessionId===sid&&exactOrders(opened.orders,c,0),'OPEN_SCOPE_DRIFT');
 await frame.locator('#pickupActive').getByText('Retrait autorisé',{exact:false}).waitFor({timeout:20000});
 await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'open');
 check(isDeepStrictEqual(await snapshot(db,page,c,actor.id,true),before),'OPEN_MOVED_PHYSICAL_STOCK');
 if(!await frame.locator('#phoneScan').isVisible())await humanClick(page,button('phone-toggle'));
 const scanner=frame.locator('#phoneScan');
 for(const {code,labelId} of plan){
  await humanFill(page,scanner,code);
  await runtime();
  await eligible(db,row,c);
  const scanned=await exactSessionPost({page,tail:'/'+sid+'/scan',body:{code},blocked,gesture:()=>humanPress(page,scanner,'Enter')});
  scannedIds.push(labelId);
  check(scanned.refused===false&&exactOrders(scanned.orders,c,scannedIds.length),'SCAN_SCOPE_DRIFT');
  await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'scanned');
  check(isDeepStrictEqual(await snapshot(db,page,c,actor.id,true),before),'SCAN_MOVED_PHYSICAL_STOCK');
 }
 await frame.locator('#pickupActive').getByText('Tous les articles disponibles sont scannés',{exact:true}).waitFor({timeout:20000});
 check(isDeepStrictEqual(await snapshot(db,page,c,actor.id,true),before),'SCAN_MOVED_PHYSICAL_STOCK');
 const finish=button('pickup-finish');
 check(await finish.count()===1&&await finish.isEnabled(),'CONFIRM_DISABLED');
 await runtime();
 await eligible(db,row,c);
 await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'scanned');
 const result=await exactSessionPost({page,tail:'/'+sid+'/confirm',body:{},blocked,gesture:()=>humanClick(page,finish)});
 check(result.success===true&&result.needs_new_credential===false&&isDeepStrictEqual(result.orders,
  [{order_id:c.order_id,reference:c.order_reference || REF,units:quantity,order_status:'collected',partial:false}]),'CONFIRM_SCOPE_DRIFT');
 const after=await snapshot(db,page,c,actor.id,true,true);
 const finalSession=await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'consumed');
 const scans=(await db.query("SELECT scanned_by,pickup_method,pickup_relais_id FROM scans WHERE order_id=$1 AND step='collected'",[c.order_id])).rows;
 check(isDeepStrictEqual(scans,[{scanned_by:actor.id,pickup_method:'PICKUP_CODE',pickup_relais_id:row.relais_id}])&&
  isDeepStrictEqual(after.receipts,before.receipts)&&isDeepStrictEqual(after.events,before.events)&&blocked.length===0,'FINAL_HISTORY_DRIFT');
 await frame.locator('#pickupActive').waitFor({state:'detached',timeout:20000});
 await toast.filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({timeout:20000});
 await runtime();
 return {verdict:'V44_R4_M01_PICKUP_API_PG_PASS',checkpoint:c,session_id:sid,actor_id:actor.id,
  relay_id:row.relais_id,order_status:'collected',collected_units:quantity,session:finalSession,scans,credential_recorded:false,otp_fixture:'guarded_marked_buyer_only'};
}
module.exports={pickup,exactOrders,exactSessionPost,sessionSnapshot};
