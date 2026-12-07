'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-consolidated
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Continue four packed fixture orders to differentiated end states; reconcile custody and dashboard evidence.
 * @impact-areas staging-only, purchasing, logistics, dashboard
 */
const assert=require('node:assert/strict'),fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app',SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-dashboard-d1-cash-diagnostic-815504dc';
const cases=[['D01','KM','KM-TE01-AW201',2],['D02','KM','KM-TE01-AW202',1],['D03','CM','CM-EX01-AED01',1],['D04','CM','CM-EX01-BWP01',2],['D05','CG','CG-BR01-AJX01',1],['D06','CG','CG-BR01-BAY01',1]];
const report={source_relay_receipt_run:'47845017064',source_consolidated_run:'47806239197',source_kombox_run:'47803277802',source_receive_run:'47801853157',source_confirm_run:'47799896273',schema:'v44-d1-consolidated/1',runtime:SHA,source_cash_run:'47776948528',source_commerce_run:'47778286759',verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,external_supplier_send:false,source_draft_run:'47784345744',orders:[],limits:['All physical transport/weights/proofs are staging simulations. API/PG logistics; dashboards independently checked in Chromium. Cash custody is fungible: close only a verified isolated holder balance. Missing role, destination or scope is a blocker, not a bypass.']};
report.source_pickup_run='47861228448';report.mode='CASH_DIAGNOSTIC_READ_ONLY';report.limits=['No business write, no new certification. Historical pickup and dashboard evidence retained.'];
const save=()=>fs.writeFileSync('v44-d1-consolidated.json',JSON.stringify(report,null,2)+'\n');
const q=async(s,p=[]) => (await db.query(s,p)).rows;
let cookie='';
async function guard(){
 assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
 const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(r.status,200);assert.equal((await r.json()).commit,SHA,'RUNTIME_SHA');
}
async function http(path,method='GET',data,extra={}){
 assert.ok(method==='GET'||(method==='POST'&&path==='/api/auth/login'),'DIAGNOSTIC_READ_ONLY_HTTP');
 const r=await fetch(BASE+path,{method,headers:{Origin:BASE,'Content-Type':'application/json',Accept:'application/json',...extra,...(cookie?{Cookie:cookie}:{})},...(data?{body:JSON.stringify(data)}:{}),redirect:'error',signal:AbortSignal.timeout(40000)});
 const body=await r.json().catch(()=>({}));
 if(path==='/api/auth/login')cookie=(r.headers.getSetCookie?.()||[r.headers.get('set-cookie')||'']).map(x=>x.split(';')[0]).filter(Boolean).join('; ');
 return {status:r.status,body};
}
async function order(ref){
 const rows=await q("SELECT o.id,o.reference,o.status::text,o.payment_status::text,o.simulation_scope,m.code AS market,o.market_id::text,(SELECT COUNT(*)::int FROM cash_collections c WHERE c.order_id=o.id) AS cash_count,(SELECT COALESCE(SUM(i.quantity),0)::int FROM order_items i WHERE i.order_id=o.id) AS qty FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.reference=$1",[ref]);
 assert.equal(rows.length,1,'EXACT_REFERENCE_REQUIRED');return rows[0];
}
async function lines(ref){
 return q("SELECT oi.id::text AS item_id,oi.quantity::int AS item_qty,oi.fulfillment_source,pl.id::text AS line_id,pl.quantity::int AS line_qty,pl.supplier_id::text,pl.procurement_hub_ref,pl.product_sku_id::text,pl.purchase_order_id::text,po.status::text AS po_status,po.trigger_mode::text,po.supplier_order_id,po.sent_at FROM orders o JOIN order_items oi ON oi.order_id=o.id LEFT JOIN purchase_lines pl ON pl.order_item_id=oi.id AND pl.cancelled_at IS NULL LEFT JOIN purchase_orders po ON po.id=pl.purchase_order_id WHERE o.reference=$1 ORDER BY oi.id,pl.id",[ref]);
}
const expectedPO=['2f23ab84-8f1c-4c92-a4cf-ecc4f32675fe','43c32a5f-8b52-4e50-a374-9391ccd447ef','bd04bfed-5d39-474b-afd4-cc5ee7637c39','dd3029a6-6e81-48ec-b069-2e3911cf06e7','6a9f2839-9286-4f27-a5c3-43f778c956ff'];
async function login(prefix,role){
 cookie='';assert.ok(process.env[prefix+'_EMAIL']&&process.env[prefix+'_PASSWORD'],'CREDENTIAL_NOT_CONFIGURED_'+prefix);
 const l=await http('/api/auth/login','POST',{email:process.env[prefix+'_EMAIL'],password:process.env[prefix+'_PASSWORD']});
 assert.equal(l.status,200,'LOGIN_'+prefix);assert.ok(cookie);const me=await http('/api/auth/me');assert.equal(me.status,200);assert.equal(me.body.role,role);assert.ok(me.body.id);return {cookie,id:me.body.id,role:me.body.role,relais:me.body.relais_id};
}
async function state(po){
 const x=await q("SELECT po.id,po.status::text,po.trigger_mode::text,po.sent_at,po.sent_channel,po.sent_note,po.supplier_order_id,pl.id::text AS line_id,pl.quantity::int,pl.supplier_unit_price::text AS price,pl.supplier_currency AS currency,pl.confirmed_quantity,pl.confirmed_unit_price::text AS confirmed_price,COALESCE(pl.confirmed_currency,pl.supplier_currency) AS confirmed_currency,o.reference,o.simulation_scope,o.payment_status::text,u.email,u.phone,u.full_name FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id JOIN users u ON u.id=o.user_id WHERE po.id=$1 ORDER BY pl.id",[po]);
 assert.equal(x.length,1,'EXACT_ONE_LINE_PO');return x[0];
}
const auth=po=>q("SELECT authorization_type,decided_by::text,amount::text,currency,proof_ref,octet_length(commitment_pdf) AS pdf_bytes FROM purchase_order_authorizations WHERE purchase_order_id=$1 ORDER BY authorization_type",[po]);
const executions=po=>q("SELECT purchase_line_id::text,seller_label,quantity::int,amount::text,currency,proof_ref FROM manual_purchase_executions WHERE purchase_order_id=$1",[po]);
const debit=async po=>(await q("SELECT (SELECT COUNT(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_rows,(SELECT COUNT(*)::int FROM supplier_payment_settlements s JOIN supplier_execution_payments p ON p.id=s.supplier_execution_payment_id WHERE p.purchase_order_id=$1) AS settlement_rows",[po]))[0];



const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {articleCodesForShipment}=require('./canonical/relay-receipt-scan');
const {createActionToken}=require('../../services/credential-action-store');
const {waitForCredentialBoundary,assertReceivedCheckpoint}=require('./canonical/v44-d1-resume-checkpoint');
const fixtures=[
 {i:0,box:'7b05bd64-1dad-46c1-ab63-524a612fbc4d',allocation:'f6b3501c-3f39-400a-813f-c869b19fdaaf',buyer:'A',target:'collected'},
 {i:2,box:'fabeff9a-3fb6-4902-8406-41d104e7a1f5',allocation:'b345836c-947d-4205-8631-6f4467a3a44e',buyer:'B',target:'collected'},
 {i:3,box:'aa9d19d6-1e3d-4a09-9e9d-89cdc825e0b8',allocation:'c1702d52-09fa-4137-ac8c-4b021381c61f',buyer:'C',target:'in_transit'},
 {i:4,box:'995acf1d-9f77-46b4-9b21-b727a084237c',allocation:null,buyer:'D',target:'collected'}
];
const ops=m=>'/api/admin/workspaces/operations/market/'+m;
const shipping=m=>'/api/admin/workspaces/shipping-customs/market/'+m;
const accounting=m=>'/api/admin/workspaces/accounting/market/'+m;
const pickup='/api/pickup/client-session';
const exactly=(rows,code)=>{assert.equal(rows.length,1,code);return rows[0];};
const uuid=x=>/^[0-9a-f-]{36}$/i.test(x||'');
const proof=(y,key)=>'SIM-STAGING-D1-'+y.ref+'-'+key;
const actorCache=new Map();
async function actor(prefix,role){
 if(!actorCache.has(prefix))actorCache.set(prefix,await login(prefix,role));
 return actorCache.get(prefix);
}
async function as(a,path,method='GET',data,extra={}){cookie=a.cookie;return http(path,method,data,extra);}
async function write(y,a,key,path,body,codes,extra={}){
 await guard();const step={key,actor:a.role,status:'STARTED'};y.out.steps.push(step);save();
 const r=await as(a,path,'POST',body,extra);step.http=r.status;step.code=typeof r.body.code==='string'&&/^[A-Z0-9_]+$/i.test(r.body.code)?r.body.code:null;step.status='HTTP_RETURNED';save();
 assert.ok(codes.includes(r.status),key+'_HTTP_'+r.status+'_'+(step.code||''));return {body:r.body,step};
}
function pass(x){x.step.status='PG_API_PASS';save();}
async function shipment(y){
 return q("SELECT s.id,s.reference,s.stage,s.market_id,s.transport_mode,s.customs_shipment_id,s.tracking_reference,s.container_reference FROM international_shipments s WHERE s.reference=$1 OR EXISTS(SELECT 1 FROM international_shipment_hub_units h WHERE h.shipment_id=s.id AND h.physical_unit_id=$2) ORDER BY s.id",[y.shipRef,y.box]);
}
async function parcel(y){
 return exactly(await q("SELECT p.id,p.reference,p.status::text,(SELECT COALESCE(SUM(i.qty_shipped),0)::int FROM parcel_items i WHERE i.parcel_id=p.id) AS shipped,(SELECT COALESCE(SUM(i.qty_collected),0)::int FROM parcel_items i WHERE i.parcel_id=p.id) AS collected FROM parcels p WHERE p.order_id=$1 AND p.status<>'cancelled'",[y.order.id]),'EXACT_PARCEL');
}
async function boxState(y){return exactly(await q("SELECT id,reference,state::text,unit_type::text,gross_weight_kg FROM hub_physical_units WHERE id=$1",[y.box]),'BOX_ID');}
async function linked(y){return q("SELECT physical_unit_id FROM international_shipment_hub_units WHERE shipment_id=$1 ORDER BY physical_unit_id",[y.shipId]);}
async function stage(y,a,wanted){
 const s=exactly(await shipment(y),'SHIPMENT_ID');assert.equal(s.id,y.shipId);assert.equal(s.reference,y.shipRef);assert.equal(s.market_id,y.order.market_id);assert.equal(s.stage,wanted);
 const api=await as(a,shipping(y.market)+'/international/'+encodeURIComponent(y.shipRef));assert.equal(api.status,200,'SHIPPING_STAGE_READ_'+a.role+'_'+api.status);assert.equal(api.body.shipment?.stage,wanted);assert.equal(api.body.shipment?.reference,y.shipRef);
 y.out.stage=wanted;save();return s;
}
async function event(y,key,type,from,to,actorId){
 const rows=await q("SELECT event_type,from_stage,to_stage,actor_id,proof_ref FROM international_shipment_events WHERE shipment_id=$1 AND proof_ref=$2",[y.shipId,proof(y,key)]);
 const e=exactly(rows,'EVENT_'+key);assert.equal(e.event_type,type);assert.equal(e.from_stage,from);assert.equal(e.to_stage,to);assert.equal(e.actor_id,actorId);
}
async function transition(y,a,from,to,key,extra={}){
 assert.equal((await stage(y,a,from)).stage,from);const w=await write(y,a,key,y.path+'/transition',{to_stage:to,proof_ref:proof(y,key),...extra},[200]);
 await event(y,key,'stage_changed',from,to,a.id);await stage(y,a,to);pass(w);
}
async function custody(y,a,type,key,expectedStage,extra={}){
 await stage(y,a,expectedStage);
 const w=await write(y,a,key,y.path+'/box-scan',{event_type:type,qr_code:y.alias,confirmed:true,proof_ref:proof(y,key),...extra},[201]);
 const row=exactly(await q("SELECT event_type,actor_id,proof_ref,label_id,box_unit_id FROM hub_box_custody_scans WHERE shipment_id=$1 AND event_type=$2",[y.shipId,type]),'CUSTODY_'+type);
 assert.equal(row.actor_id,a.id);assert.equal(row.proof_ref,proof(y,key));assert.equal(row.label_id,y.labelId);assert.equal(row.box_unit_id,y.box);await stage(y,a,expectedStage);pass(w);
}
async function prepare(f){
 const [id,market,ref,qty]=cases[f.i],po=expectedPO[f.i],o=await order(ref),x=await state(po);
 assert.equal(o.market,market);assert.equal(o.simulation_scope,null);assert.equal(o.payment_status,'paid');assert.equal(o.cash_count,1);
 assert.equal(x.reference,ref);assert.equal(x.status,'hub_received');assert.equal(x.email,'v44-d1-47774103324-'+f.buyer.toLowerCase()+'@example.com');assert.equal(x.full_name,'V44 Recette '+f.buyer);assert.match(x.phone,/^\+120255501[0-9]{2}$/);
 const buyer=exactly(await q("SELECT u.id,u.email,u.phone,u.full_name,u.role::text,o.relais_id FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1",[o.id]),'BUYER');assert.equal(buyer.role,'client');
 const y={...f,id,market,ref,qty,po,order:o,buyer,shipRef:'SIM-STAGING-D1-EXP-'+ref,out:{id,market,reference:ref,box_id:f.box,target:f.target,steps:[],verdict:'NOT_PROVEN'}};report.orders.push(y.out);save();
 const bx=await boxState(y);assert.equal(bx.state,'DISPATCHED');assert.equal(bx.unit_type,'MARKET_PARCEL');
 const p=await q("SELECT a.id AS allocation_id,a.order_id,p.quantity::int,p.evidence_method::text FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL",[f.box]);assert.ok(p.length&&p.every(z=>z.order_id===o.id&&z.evidence_method==='SCAN'));assert.equal(p.reduce((n,z)=>n+z.quantity,0),qty);
 const allocations=[...new Set(p.map(z=>z.allocation_id))];assert.equal(allocations.length,1);if(f.allocation)assert.equal(allocations[0],f.allocation);y.allocation=allocations[0];
 const label=exactly(await q("SELECT id,short_alias,qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[f.box]),'BOX_QR');assert.match(label.short_alias,/^[A-HJ-NP-Z2-9]{8}$/);y.alias=label.short_alias;y.qr=label.qr_value;y.labelId=label.id;
 const prior={D01:'1ec93e00-186a-4d1d-89fe-3074273fd9af',D03:'5376fa08-bb3b-4e74-be1a-a072c2af07f9',D04:'70edda5e-dbb1-4c0b-9324-df4161362e19',D05:'3be95153-989d-4c01-b8ba-335e8520c962'};
 const existing=exactly(await shipment(y),'RESUME_EXACT_SHIPMENT');assert.equal(existing.id,prior[id]);assert.equal(existing.reference,y.shipRef);assert.equal(existing.market_id,o.market_id);
 y.shipId=existing.id;y.path=shipping(y.market)+'/international/'+encodeURIComponent(y.shipRef);
 y.out.shipment_id=y.shipId;y.out.shipment_reference=y.shipRef;
 assert.equal(existing.stage,y.target==='in_transit'?'in_transit':'relay_received');
 assert.deepEqual(await linked(y),[{physical_unit_id:y.box}]);
 const p0=await parcel(y);assert.equal(p0.shipped,y.qty);assert.equal(p0.collected,y.target==='collected'?y.qty:0);if(y.target==='collected')assert.equal(o.status,'collected');
 const priorReceiptRows=await q("SELECT box_unit_id FROM international_shipment_relay_receipts WHERE shipment_id=$1",[y.shipId]);
 if(y.target==='in_transit')assert.equal(priorReceiptRows.length,0,'TRANSIT_WITNESS_RECEIPT_UNEXPECTED');else assert.ok(priorReceiptRows.length>0,'PREVIOUS_RELAY_RECEIPT_REQUIRED');
 y.out.stage=existing.stage;save();assert.deepEqual(await debit(po),{external_rows:0,settlement_rows:0});
 return y;
}
async function logistics(y,hub,carrier,admin){
 const endpoint=ops(y.market);const open=await write(y,hub,'open-shipment',endpoint+'/boxes/shipment',{reference:y.shipRef,hub_unit_ids:[]},[201]);
 const sh=exactly(await shipment(y),'OPEN_SHIPMENT');y.shipId=sh.id;y.out.shipment_id=sh.id;y.out.shipment_reference=y.shipRef;y.path=shipping(y.market)+'/international/'+encodeURIComponent(y.shipRef);
 assert.equal(sh.stage,'hub_ready');assert.equal((await linked(y)).length,0);await stage(y,hub,'hub_ready');pass(open);
 const attach=await write(y,hub,'attach-box',endpoint+'/boxes/'+y.box+'/shipment',{shipment_reference:y.shipRef},[200,201]);assert.deepEqual(await linked(y),[{physical_unit_id:y.box}]);await stage(y,hub,'hub_ready');pass(attach);
 const dispatch=await write(y,hub,'dispatch-box',endpoint+'/boxes/'+y.box+'/advance',{to_state:'DISPATCHED',box_qr_scan:y.qr,label_applied_confirmed:true},[200,201]);assert.equal((await boxState(y)).state,'DISPATCHED');assert.equal((await parcel(y)).shipped,0);pass(dispatch);
 await custody(y,hub,'HUB_HANDOVER','hub-handover','hub_ready');
 await transition(y,hub,'hub_ready','handed_over','handover',{forwarder_name:'SIM-STAGING-D1',transport_mode:'sea'});
 assert.equal((await parcel(y)).shipped,y.qty);
 await custody(y,carrier,'CARRIER_ACCEPTED','carrier-accepted','handed_over');
 await transition(y,carrier,'handed_over','forwarder_received','forwarder-received');
 const tracking={tracking_reference:proof(y,'tracking-ref'),container_reference:proof(y,'container'),bill_of_lading_ref:proof(y,'bill'),proof_ref:proof(y,'tracking')};
 const track=await write(y,carrier,'tracking',y.path+'/tracking',tracking,[200]);
 const tracked=await stage(y,carrier,'forwarder_received');assert.equal(tracked.tracking_reference,tracking.tracking_reference);assert.equal(tracked.container_reference,tracking.container_reference);await event(y,'tracking','tracking_updated','forwarder_received','forwarder_received',carrier.id);pass(track);
 await custody(y,carrier,'CARRIER_LOADED','carrier-loaded','forwarder_received');await custody(y,carrier,'CARRIER_DEPARTED','carrier-departed','forwarder_received',{container_sealed:true});
 await transition(y,carrier,'forwarder_received','in_transit','in-transit');
 if(y.target==='in_transit'){y.out.verdict='TRANSIT_WITNESS_PG_API_PASS';save();return;}
 await transition(y,carrier,'in_transit','arrived','arrived');
 const customs=proof(y,'customs');const create=await write(y,admin,'customs-create',shipping(y.market)+'/customs/shipments',{reference:customs,shipment_date:new Date().toISOString().slice(0,10),cif_value_kmf:1000,parcel_refs:[]},[201]);
 const c=exactly(await q("SELECT id,status,market_id FROM customs_shipments WHERE reference=$1",[customs]),'CUSTOMS_ID');assert.equal(c.market_id,y.order.market_id);assert.equal(c.status,'pending');pass(create);
 const link=await write(y,admin,'customs-link',y.path+'/link-customs',{customs_reference:customs,proof_ref:proof(y,'customs-link')},[200]);assert.equal((await stage(y,admin,'arrived')).customs_shipment_id,c.id);await event(y,'customs-link','customs_linked','arrived','arrived',admin.id);pass(link);
 const amount=await write(y,admin,'customs-amount',y.path+'/customs-amount',{amount_kmf:'0',proof_ref:proof(y,'customs-amount')},[200]);const paid=exactly(await q("SELECT status,customs_paid_kmf FROM customs_shipments WHERE id=$1",[c.id]),'CUSTOMS_PAID');assert.equal(paid.status,'declared');assert.equal(Number(paid.customs_paid_kmf),0);await event(y,'customs-amount','customs_amount_confirmed','arrived','arrived',admin.id);pass(amount);
 await transition(y,admin,'arrived','customs_released','customs-release');await transition(y,hub,'customs_released','local_delivery','local-delivery');
 y.out.verdict='LOCAL_DELIVERY_PG_API_PASS';save();
}
async function relayActor(y){
 const prefixes=['E2E_AGENT_RELAIS_'+y.market,'E2E_AGENT_RELAIS'];
 for(const p of prefixes){
  if(!process.env[p+'_EMAIL']||!process.env[p+'_PASSWORD'])continue;
  const a=await actor(p,'agent_relais');
  const bound=exactly(await q("SELECT relais_id FROM users WHERE id=$1",[a.id]),'RELAY_ACTOR');if(bound.relais_id===y.buyer.relais_id)return a;
 }
 throw Error('NO_AUTHENTICATED_RELAY_ACTOR_FOR_'+y.market);
}
async function resetFixtureBuyer(y){
 // Only the exact synthetic cohort account is eligible; no real user, staff, OTP, email or session forgery.
 await guard();const expected='v44-d1-47774103324-'+y.buyer.email.match(/-([a-d])@example\.com$/)?.[1]+'@example.com';assert.equal(y.buyer.email,expected);
 const cx=await db.getClient();let token;
 try{
  await cx.query('BEGIN READ WRITE');
  const rows=(await cx.query("SELECT id,email,full_name,phone,role::text,account_activation_required FROM users WHERE id=$1 FOR UPDATE",[y.buyer.id])).rows;
  const u=exactly(rows,'FIXTURE_USER');assert.equal(u.email,y.buyer.email);assert.equal(u.full_name,y.buyer.full_name);assert.equal(u.phone,y.buyer.phone);assert.equal(u.role,'client');assert.equal(u.account_activation_required,false);assert.match(u.phone,/^\+120255501[0-9]{2}$/);
  const scope=(await cx.query("SELECT reference,simulation_scope FROM orders WHERE user_id=$1 ORDER BY reference",[u.id])).rows;
  const allowed=y.id==='D01'?[cases[0][2],cases[1][2]]:[y.ref];
  assert.deepEqual(scope.map(z=>z.reference).sort(),allowed.sort());assert.ok(scope.every(z=>z.simulation_scope===null));
  assert.equal((await cx.query("SELECT count(*)::int AS n FROM pickup_client_sessions WHERE user_id=$1 AND status IN ('ISSUED','OPEN')",[u.id])).rows[0].n,0);
  token=(await createActionToken(cx,{userId:u.id,purpose:'password_reset'})).token;await cx.query('COMMIT');
 }catch(e){await cx.query('ROLLBACK').catch(()=>{});throw Error('FIXTURE_RECOVERY_GUARD_FAILED');}finally{cx.release();}
 y.out.fixture_recovery='PASSWORD_RESET_TOKEN_PROVISIONED_FOR_EXACT_FICTIONAL_BUYER';save();
 const password='D1A9-'+randomBytes(24).toString('hex');cookie='';await guard();const reset=await http('/api/auth/password-reset/confirm','POST',{token,new_password:password});assert.equal(reset.status,200,'FIXTURE_RESET_HTTP_'+reset.status);assert.equal(reset.body.success,true);
 await waitForCredentialBoundary(async()=>exactly(await q('SELECT credentials_changed_at,clock_timestamp() AS db_now FROM users WHERE id=$1',[y.buyer.id]),'EXACT_CREDENTIAL_CHANGE'));
 const authn=await http('/api/auth/login','POST',{email:y.buyer.email,password});assert.equal(authn.status,200,'FIXTURE_LOGIN_HTTP_'+authn.status);assert.ok(cookie);
 const me=await http('/api/auth/me');assert.equal(me.status,200,'FIXTURE_ME_HTTP_'+me.status+(me.body.code==='credentials_changed'?'_CREDENTIALS_CHANGED':''));assert.equal(me.body.id,y.buyer.id);assert.equal(me.body.role,'client');y.out.fixture_recovery='NORMAL_PASSWORD_RESET_AND_LOGIN_PASS';save();return {cookie,id:me.body.id,role:'client'};
}
async function relayAndPickup(y){
 const relay=await relayActor(y);const codes=await articleCodesForShipment(db,y.shipId,y.buyer.relais_id);
 assert.equal(codes.length,y.qty);assert.ok(codes.every(z=>z.box_unit_id===y.box));assert.equal(new Set(codes.map(z=>z.code)).size,y.qty);
 const receipts=await q("SELECT box_unit_id,relais_id,expected_qty,received_qty,received_by,proof_ref,incident_id FROM international_shipment_relay_receipts WHERE shipment_id=$1",[y.shipId]);
 // Shipping workspace stage was already reattested by admin in main; relay actor has no shipping read authority.
 assertReceivedCheckpoint(y,relay,receipts,await parcel(y));
 y.out.steps.push({key:'relay-receipt',status:'PREVIOUS_PG_API_PASS_REATTESTED',source_run:'47845017064',quantity:y.qty});
 y.out.verdict='RELAY_RECEIVED_PG_API_PASS';save();
 const buyer=await resetFixtureBuyer(y);
 const credential=await write(y,buyer,'pickup-credential',pickup+'/credential',{relais_id:y.buyer.relais_id},[201]);const code=credential.body.code;assert.match(code,/^[A-HJ-NP-Z2-9]{8}$/);
 const session=exactly(await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",[buyer.id,y.buyer.relais_id,createHash('sha256').update(code).digest('hex')]),'PICKUP_SESSION');pass(credential);
 const opened=await write(y,relay,'pickup-open',pickup+'/open',{credential:code},[200]);assert.equal(opened.body.sessionId,session.id);assert.deepEqual(opened.body.orders,[{id:y.order.id,reference:y.ref,available:y.qty,scanned:0}]);pass(opened);
 for(const [i,z] of codes.entries()){
  const scan=await write(y,relay,'pickup-scan-'+(i+1),pickup+'/'+session.id+'/scan',{code:z.code},[200]);assert.equal(scan.body.refused,false);assert.deepEqual(scan.body.orders,[{id:y.order.id,reference:y.ref,available:y.qty,scanned:i+1}]);pass(scan);
 }
 const done=await write(y,relay,'pickup-confirm',pickup+'/'+session.id+'/confirm',{},[200]);assert.equal(done.body.success,true);assert.equal(done.body.needs_new_credential,false);assert.deepEqual(done.body.orders,[{order_id:y.order.id,reference:y.ref,units:y.qty,order_status:'collected',partial:false}]);assert.equal((await order(y.ref)).status,'collected');assert.equal((await parcel(y)).collected,y.qty);assert.equal(exactly(await q("SELECT status FROM pickup_client_sessions WHERE id=$1",[session.id]),'SESSION_CONSUMED').status,'CONSUMED');pass(done);
 y.out.verdict='COLLECTED_PG_API_PASS';save();
}
async function cash(y,admin,finance){
 const cc=exactly(await q("SELECT c.id,c.collected_by,c.amount_kmf,o.market_id FROM cash_collections c JOIN orders o ON o.id=c.order_id WHERE o.id=$1",[y.order.id]),'CASH_COLLECTION');
 // No attribution by guess: a final deposit is not an order-level ledger entry. Refuse mixed or historical holder balances.
 const movement=await q("SELECT source,ref_id,delta_kmf FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2 ORDER BY occurred_at,ref_id",[cc.collected_by,cc.market_id]);
 assert.equal(movement.length,1,'CASH_HOLDER_MIXED_HISTORY_NO_CLOSURE');assert.equal(movement[0].source,'COLLECTION');assert.equal(movement[0].ref_id,cc.id);assert.equal(Number(movement[0].delta_kmf),Number(cc.amount_kmf));
 const candidates=[admin,finance];try{candidates.push(await relayActor(y));}catch(_){}
 const holder=candidates.find(a=>a.id===cc.collected_by);assert.ok(holder,'CASH_HOLDER_CREDENTIAL_UNAVAILABLE');
 const base=accounting(y.market);const permissions=async a=>(await as(a,base+'/custody/actions')).body.actions||{};
 const dest=exactly(await q("SELECT id FROM market_cash_destinations WHERE market_id=$1 AND status='ACTIVE' AND currency='KMF' AND label ILIKE '%test%'",[cc.market_id]),'TEST_CASH_DESTINATION_REQUIRED');
 assert.ok((await permissions(holder)).declare,'CASH_DECLARE_NOT_AUTHORIZED');
 const receiver=finance.id!==holder.id&& (await permissions(finance)).receive?finance:null;
 assert.ok(receiver,'CASH_INDEPENDENT_RECEIVER_REQUIRED');assert.notEqual(admin.id,receiver.id);assert.ok((await permissions(admin)).review,'CASH_CONTROLLER_REQUIRED');
 const amount=Number(cc.amount_kmf),ref=proof(y,'cash'),key=()=>randomUUID(),hdr=a=>({'Idempotency-Key':key(),'X-Custody-Actor':a.id});
 assert.equal((await q("SELECT id FROM cash_deposits WHERE market_id=$1 AND agent_id=$2 AND (status='pending' OR reference=$3)",[cc.market_id,holder.id,ref])).length,0,'CASH_EXISTING_DEPOSIT');
 const dep=await write(y,holder,'cash-declare',base+'/deposits',{destination_id:dest.id,declared_currency:'KMF',declared_amount:amount,reference:ref},[201],hdr(holder));
 const dr=exactly(await q("SELECT id,deposit_ref,amount_kmf,movement_kind FROM cash_deposits WHERE market_id=$1 AND reference=$2",[cc.market_id,ref]),'CASH_DEPOSIT');assert.equal(dr.movement_kind,'FINAL');assert.equal(Number(dr.amount_kmf),amount);pass(dep);
 const received=await write(y,receiver,'cash-receive',base+'/custody/'+encodeURIComponent(dr.deposit_ref)+'/receipt',{outcome:'received',received_amount:amount,proof_ref:proof(y,'cash-receipt')},[201],hdr(receiver));assert.equal(received.body.result?.state,'TO_CONTROL');pass(received);
 const controlled=await write(y,admin,'cash-control',base+'/custody/'+encodeURIComponent(dr.deposit_ref)+'/control',{controlled_kmf:amount},[201],hdr(admin));assert.equal(controlled.body.result?.state,'CLOSED');
 const ledger=await q("SELECT source,ref_id,delta_kmf FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2 ORDER BY occurred_at,ref_id",[holder.id,cc.market_id]);assert.equal(ledger.length,2);assert.equal(ledger.reduce((n,x)=>n+Number(x.delta_kmf),0),0);assert.ok(ledger.some(x=>x.source==='FINAL_CLOSURE'&&Number(x.delta_kmf)===-amount));pass(controlled);y.out.cash='CLOSED_ISOLATED_HOLDER';save();
}
async function diagnoseCash(y,admin,finance){
 const cc=exactly(await q("SELECT c.id,c.collected_by,c.amount_kmf::text,c.relais_id, EXISTS(SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=c.collected_by) AS holder_e2e FROM cash_collections c WHERE c.order_id=$1",[y.order.id]),'CASH_COLLECTION');
 assert.equal(cc.relais_id,y.buyer.relais_id);assert.ok(Number(cc.amount_kmf)>0);
 const controls=await q("SELECT state FROM cash_confirmation_controls WHERE order_id=$1 AND state='CONFIRMED'",[y.order.id]);assert.equal(controls.length,1,'CONFIRMED_COLLECTION_REQUIRED');
 const d=y.out.cash_diagnostic={collection:cc,market_id:y.order.market_id,prior_pickup_source:'47861228448',business_writes:false};save();
 const movements=await q("SELECT source,ref_id,deposit_id,delta_kmf::text FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2 ORDER BY occurred_at,ref_id",[cc.collected_by,y.order.market_id]);
 d.movements=movements;
 d.collection_links=await q("SELECT c.id AS collection_id,CASE WHEN o.reference=ANY($3::text[]) THEN o.reference ELSE NULL END AS cohort_reference FROM cash_collections c JOIN orders o ON o.id=c.order_id WHERE c.collected_by=$1 AND o.market_id=$2 AND c.id IN (SELECT ref_id FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2 AND source='COLLECTION') ORDER BY c.id",[cc.collected_by,y.order.market_id,cases.map(c=>c[2])]);
 d.deposits=await q("SELECT id,status,movement_kind,amount_kmf::text,destination_id,reference=$3 AS own_reference FROM cash_deposits WHERE market_id=$1 AND agent_id=$2 AND (status='pending' OR reference=$3) ORDER BY id",[y.order.market_id,cc.collected_by,proof(y,'cash')]);
 try{d.reconciliation=require('./v44-r4-cash').reconcileMovements(movements,cc,null,[],0);}catch(e){d.reconciliation_error=String(e.message).slice(0,120);}
 d.destinations=await q("SELECT id,kind,currency,status,CASE WHEN label ~* '(SIM[- ]STAGING|RECETTE|E2E|TEST)' THEN label ELSE NULL END AS recipe_label,payment_account_id IS NULL AS no_payment_account,EXISTS(SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=proposed_by) AS proposer_e2e,EXISTS(SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=activated_by) AS activator_e2e FROM market_cash_destinations WHERE market_id=$1 AND status IN ('ACTIVE','PROPOSED','SUSPENDED') ORDER BY id",[y.order.market_id]);save();
 const candidates=[admin];if(finance)candidates.push(finance);
 try{candidates.push(await relayActor(y));}catch(e){d.relay_login='NOT_AVAILABLE';}
 d.actors=[];
 for(const a of candidates.filter((a,i,all)=>all.findIndex(b=>b.id===a.id)===i)){
  const marker=exactly(await q("SELECT EXISTS(SELECT 1 FROM e2e_test_accounts WHERE user_id=$1) AS e2e",[a.id]),'ACTOR_MARKER');
  const p=await as(a,accounting(y.market)+'/custody/actions');
  const scope=p.status===200&&p.body.market===y.market&&p.body.actor?.id===a.id&&p.body.actor?.role===a.role;
  d.actors.push({id:a.id,role:a.role,e2e:marker.e2e,holder:a.id===cc.collected_by,http:p.status,scope,actions:scope?{declare:p.body.actions?.declare===true,receive:p.body.actions?.receive===true,review:p.body.actions?.review===true}:null});save();
 }
 y.out.verdict='CASH_DIAGNOSTIC_READ_ONLY_COMPLETE';save();
}
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 await guard();assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 const admin=await actor('E2E_ADMIN','admin');
 const hold=await state(expectedPO[1]),witness=await order(cases[5][2]);assert.equal(hold.status,'confirmed');assert.equal(witness.payment_status,'pending');assert.equal(witness.cash_count,0);
 let finance;try{finance=await actor('E2E_FINANCE','finance');}catch(_){}
 for(const f of fixtures){
  try{
   const y=await prepare(f);await stage(y,admin,y.target==='in_transit'?'in_transit':'relay_received');
   if(y.target==='in_transit'){y.out.verdict='TRANSIT_WITNESS_REATTESTED_READ_ONLY';save();}
   else await diagnoseCash(y,admin,finance);
  }catch(e){report.diagnostic_errors??=[];report.diagnostic_errors.push({id:cases[f.i][0],error:String(e.message).slice(0,150)});save();}
 }
 assert.deepEqual(await state(expectedPO[1]),hold);assert.deepEqual(await order(cases[5][2]),witness);await guard();
 const complete=!report.diagnostic_errors?.length&&report.orders.filter(o=>o.verdict==='CASH_DIAGNOSTIC_READ_ONLY_COMPLETE').length===3&&report.orders.some(o=>o.verdict==='TRANSIT_WITNESS_REATTESTED_READ_ONLY');
 report.verdict=complete?'D1_CASH_DIAGNOSTIC_COMPLETE_READ_ONLY':'D1_CASH_DIAGNOSTIC_INCOMPLETE';if(!complete)process.exitCode=1;save();
}
main().catch(e=>{report.verdict='PRECONDITION_OR_GLOBAL_GUARD_BLOCKED';report.reason=String(e.message).slice(0,150);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
