'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-kombox
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Pack four received fixture POs using issued article QR labels.
 * @impact-areas staging-only, purchasing, logistics, dashboard
 */
const assert=require('node:assert/strict'),fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app',SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-dashboard-d1-kombox-815504dc';
const cases=[['D01','KM','KM-TE01-AW201',2],['D02','KM','KM-TE01-AW202',1],['D03','CM','CM-EX01-AED01',1],['D04','CM','CM-EX01-BWP01',2],['D05','CG','CG-BR01-AJX01',1],['D06','CG','CG-BR01-BAY01',1]];
const report={source_receive_run:'47801853157',source_confirm_run:'47799896273',schema:'v44-d1-kombox/1',runtime:SHA,source_cash_run:'47776948528',source_commerce_run:'47778286759',verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,external_supplier_send:false,source_draft_run:'47784345744',orders:[],limits:['Simulated weights and API scans using real issued QR; no physical scale, scanner, or Chromium gesture certification. Separate box per order for distinct downstream states.']};
const save=()=>fs.writeFileSync('v44-d1-kombox.json',JSON.stringify(report,null,2)+'\n');
const q=async(s,p=[]) => (await db.query(s,p)).rows;
let cookie='';
async function guard(){
 assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
 const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(r.status,200);assert.equal((await r.json()).commit,SHA,'RUNTIME_SHA');
}
async function http(path,method='GET',data,extra={}){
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
async function login(prefix){
 cookie='';const l=await http('/api/auth/login','POST',{email:process.env[prefix+'_EMAIL'],password:process.env[prefix+'_PASSWORD']});
 assert.equal(l.status,200,'LOGIN_'+prefix);assert.ok(cookie);const me=await http('/api/auth/me');assert.equal(me.status,200);assert.equal(me.body.role,'agent_hub');assert.ok(me.body.id);return {cookie,id:me.body.id};
}
async function state(po){
 const x=await q("SELECT po.id,po.status::text,po.trigger_mode::text,po.sent_at,po.sent_channel,po.sent_note,po.supplier_order_id,pl.id::text AS line_id,pl.quantity::int,pl.supplier_unit_price::text AS price,pl.supplier_currency AS currency,pl.confirmed_quantity,pl.confirmed_unit_price::text AS confirmed_price,COALESCE(pl.confirmed_currency,pl.supplier_currency) AS confirmed_currency,o.reference,o.simulation_scope,o.payment_status::text,u.email,u.phone,u.full_name FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id JOIN users u ON u.id=o.user_id WHERE po.id=$1 ORDER BY pl.id",[po]);
 assert.equal(x.length,1,'EXACT_ONE_LINE_PO');return x[0];
}
const auth=po=>q("SELECT authorization_type,decided_by::text,amount::text,currency,proof_ref,octet_length(commitment_pdf) AS pdf_bytes FROM purchase_order_authorizations WHERE purchase_order_id=$1 ORDER BY authorization_type",[po]);
const executions=po=>q("SELECT purchase_line_id::text,seller_label,quantity::int,amount::text,currency,proof_ref FROM manual_purchase_executions WHERE purchase_order_id=$1",[po]);
const debit=async po=>(await q("SELECT (SELECT COUNT(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_rows,(SELECT COUNT(*)::int FROM supplier_payment_settlements s JOIN supplier_execution_payments p ON p.id=s.supplier_execution_payment_id WHERE p.purchase_order_id=$1) AS settlement_rows",[po]))[0];


const targets=[0,2,3,4],units=['19ecede6-c4f6-43b6-9ba7-262bba0e1793',null,'bf790bcc-d4a6-4ec1-aa83-f51753c851df','d8441e10-7658-4db1-9b29-7853dbb281b0','a10305e5-6212-46e2-af0d-44dbed2e30f0'];
const weights=[1.2,null,0.8,1.6,0.9]; // Explicit synthetic gross weights, not scale measurements.
const api=m=>'/api/admin/workspaces/operations/market/'+m;
const dossier=async m=>{const r=await http('/api/hub/dossier?market='+m);assert.equal(r.status,200);assert.ok(Array.isArray(r.body.fillable)&&Array.isArray(r.body.boxes));return r.body;};
const placements=id=>q("SELECT a.id AS allocation_id,a.order_id,a.purchase_order_id,a.purchase_line_id,p.id AS placement_id,p.quantity::int,p.operation_type::text,p.evidence_method::text,p.evidence_ref FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL",[id]);
const articleLabels=id=>q("SELECT id,short_alias,qr_value,unit_number FROM hub_scan_labels WHERE allocation_id=$1 AND target_type='ARTICLE' ORDER BY unit_number",[id]);
const boxLabels=id=>q("SELECT id,short_alias,qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[id]);
const box=async id=>(await q("SELECT id,reference,state::text,unit_type::text,gross_weight_kg::text FROM hub_physical_units WHERE id=$1",[id]))[0];
const scans=id=>q("SELECT label_id,allocation_id FROM hub_scan_label_box_scans WHERE box_unit_id=$1 AND removed_at IS NULL ORDER BY label_id",[id]);
const remaining=async po=>(await q("SELECT COALESCE(SUM(GREATEST(v.effective_quantity-v.received_quantity,0)),0)::int AS qty FROM v_purchase_line_progress v JOIN purchase_lines pl ON pl.id=v.line_id WHERE pl.purchase_order_id=$1 AND NOT v.cancelled",[po]))[0].qty;
async function write(out,name,path,body,expected,extra={}){
 await guard();const r=await http(path,'POST',body,extra);out.steps.push({name,http:r.status,code:r.body.code||null});save();assert.ok(expected.includes(r.status),name+'_HTTP_'+r.status+'_'+String(r.body.code||''));return r.body;
}
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 await guard();assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 const hub=await login('E2E_AGENT_HUB');cookie=hub.cookie;
 const caps=await http('/api/market-delegation/session/capabilities');assert.equal(caps.status,200);assert.equal(caps.body.role,'agent_hub');
 const pre=[];
 for(const i of targets){
  const [id,market,ref,qty]=cases[i],po=expectedPO[i],o=await order(ref),x=await state(po),unit=units[i];
  assert.ok(caps.body.markets.some(m=>m.market_code===market));assert.equal(o.market,market);assert.equal(o.payment_status,'paid');assert.equal(o.simulation_scope,null);assert.equal(o.cash_count,1);
  assert.equal(x.reference,ref);assert.equal(x.status,'hub_received');assert.equal(await remaining(po),0);assert.equal(x.supplier_order_id,'SIM-STAGING-'+po);
  assert.deepEqual(await debit(po),{external_rows:0,settlement_rows:0});
  const u=await box(unit);assert.equal(u.reference,'SUPPLIER_PACKAGE-'+po);assert.equal(u.state,'RECEIVED');assert.equal(u.unit_type,'SUPPLIER_PACKAGE');
  const p=await placements(unit);assert.equal(p.length,1);const al=p[0];assert.equal(al.order_id,o.id);assert.equal(al.purchase_order_id,po);assert.equal(al.purchase_line_id,x.line_id);assert.equal(al.quantity,qty);assert.equal(al.operation_type,'RECEIVE');assert.equal(al.evidence_ref,'[SIMULATED / STAGING ONLY] V44-D1-RECEPTION-'+ref);
  assert.equal((await articleLabels(al.allocation_id)).length,0);
  const d=await dossier(market),f=d.fillable.filter(x=>x.allocation_id===al.allocation_id&&x.purchase_order_id===po&&x.from_unit_id===unit);assert.equal(f.length,1);assert.equal(Number(f[0].quantity),qty);
  const relay=f[0].relais_code,rail=f[0].effective_transport_rail;assert.ok(/^[A-Z0-9_-]+$/i.test(relay||''));assert.ok(['SEA_STANDARD','AIR_EXPRESS'].includes(rail));
  const parcels=await q("SELECT DISTINCT p.id FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id JOIN order_items oi ON oi.id=pi.order_item_id WHERE p.order_id=$1 AND oi.fulfillment_source='IMPORT' AND p.status<>'cancelled'",[o.id]);assert.equal(parcels.length,1);
  assert.equal((await q("SELECT COUNT(*)::int AS n FROM hub_physical_units WHERE order_id=$1 AND unit_type='HANDLING_UNIT'",[o.id]))[0].n,0);
  pre.push({i,id,market,ref,qty,po,o,unit,al,relay,rail,parcel:parcels[0].id});
  report.orders.push({id,market,reference:ref,po_id:po,receipt_unit_id:unit,allocation_id:al.allocation_id,quantity:qty,workshop:{relay,rail},weight_kg:weights[i],weight_provenance:'SYNTHETIC_STAGING',steps:[],verdict:'NOT_PROVEN'});save();
 }
 const hold=await state(expectedPO[1]),witness=await order(cases[5][2]);assert.equal(hold.status,'confirmed');assert.equal(await remaining(expectedPO[1]),1);assert.equal(witness.payment_status,'pending');assert.equal(witness.cash_count,0);
 for(const y of pre){
  const out=report.orders.find(x=>x.id===y.id),endpoint=api(y.market),allocation=y.al.allocation_id;
  assert.equal((await articleLabels(allocation)).length,0);assert.deepEqual(await placements(y.unit),[y.al]);
  const created=await write(out,'create-box',endpoint+'/boxes',{workshop:{relay:y.relay,rail:y.rail}},[201],{'Idempotency-Key':'v44-d1-kombox-'+y.po});
  const boxId=created.physical_unit?.id;assert.ok(/^[0-9a-f-]{36}$/i.test(boxId||''));out.box_id=boxId;out.box_reference=created.physical_unit.reference;save();
  const bx=await box(boxId);assert.equal(bx.state,'RECEIVED');assert.equal(bx.unit_type,'MARKET_PARCEL');assert.equal((await placements(boxId)).length,0);
  const bl=await boxLabels(boxId);assert.equal(bl.length,1);assert.match(bl[0].qr_value,/^KQ1_[A-F0-9]{32}$/);
  const printBox=await http(endpoint+'/labels/boxes/'+boxId+'/print?format=thermal');assert.equal(printBox.status,200);
  const issued=await write(out,'issue-article-labels',endpoint+'/labels/articles/'+allocation+'/issue',{},[201]);assert.equal(issued.type,'ARTICLE');assert.equal(issued.count,y.qty);
  const labels=await articleLabels(allocation);assert.equal(labels.length,y.qty);assert.equal(new Set(labels.map(l=>l.qr_value)).size,y.qty);assert.ok(labels.every(l=>/^KQ1_[A-F0-9]{32}$/.test(l.qr_value)));
  const printArticle=await http(endpoint+'/labels/articles/'+allocation+'/print?format=thermal');assert.equal(printArticle.status,200);
  for(const [j,l] of labels.entries()){
   await write(out,'scan-article-'+(j+1),endpoint+'/boxes/'+boxId+'/fill',{from_unit_id:y.unit,allocation_id:allocation,quantity:1,box_reference_scan:bl[0].qr_value,evidence_method:'SCAN',evidence_code:l.qr_value},[200,201]);
   const p=await placements(boxId),seen=await scans(boxId);assert.equal(p.reduce((n,x)=>n+x.quantity,0),j+1);assert.ok(p.every(x=>x.allocation_id===allocation&&x.operation_type==='REPACK'&&x.evidence_method==='SCAN'));assert.equal(seen.length,j+1);assert.ok(seen.some(x=>x.label_id===l.id));
  }
  assert.equal((await placements(y.unit)).length,0);assert.equal((await box(y.unit)).state,'SUPERSEDED');
  await write(out,'close-box',endpoint+'/boxes/'+boxId+'/close',{box_reference_scan:bl[0].qr_value,weight_kg:weights[y.i]},[200]);
  const packed=await box(boxId);assert.equal(packed.state,'PACKED');assert.equal(Number(packed.gross_weight_kg),weights[y.i]);
  const d=await dossier(y.market),matches=d.boxes.filter(x=>x.unit_id===boxId);assert.equal(matches.length,1);assert.equal(matches[0].state,'PACKED');assert.equal(Number(matches[0].gross_weight_kg),weights[y.i]);assert.equal(matches[0].contents.filter(x=>x.allocation_id===allocation).reduce((n,x)=>n+Number(x.qty),0),y.qty);
  assert.equal((await q('SELECT COUNT(*)::int AS n FROM hub_box_bags WHERE box_unit_id=$1',[boxId]))[0].n,0);
  assert.deepEqual(await debit(y.po),{external_rows:0,settlement_rows:0});out.verdict='KOMBOX_PACKED_PG_API_PASS';out.scanned_units=y.qty;out.print_http=[200,200];save();
 }
 assert.deepEqual(await state(expectedPO[1]),hold);assert.equal(await remaining(expectedPO[1]),1);assert.deepEqual(await order(cases[5][2]),witness);
 await guard();report.verdict='FOUR_KOMBOX_SIX_SCANS_PACKED';save();
}
main().catch(e=>{report.verdict='STOPPED_PARTIAL_NO_RETRY';report.reason=String(e.message).slice(0,240);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
