'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-hub-receive
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Receive four confirmed fixture POs; keep two witnesses unchanged.
 * @impact-areas staging-only, purchasing, logistics, dashboard
 */
const assert=require('node:assert/strict'),fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app',SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-dashboard-d1-hub-receive-815504dc';
const cases=[['D01','KM','KM-TE01-AW201',2],['D02','KM','KM-TE01-AW202',1],['D03','CM','CM-EX01-AED01',1],['D04','CM','CM-EX01-BWP01',2],['D05','CG','CG-BR01-AJX01',1],['D06','CG','CG-BR01-BAY01',1]];
const report={source_confirm_run:'47799896273',schema:'v44-d1-hub-receive/1',runtime:SHA,source_cash_run:'47776948528',source_commerce_run:'47778286759',verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,external_supplier_send:false,source_draft_run:'47784345744',orders:[],limits:['Simulated physical evidence; PG/API only, no hardware or Chromium gesture certification. D02 stays confirmed; D06 stays pending.']};
const save=()=>fs.writeFileSync('v44-d1-hub-receive.json',JSON.stringify(report,null,2)+'\n');
const q=async(s,p=[]) => (await db.query(s,p)).rows;
let cookie='';
async function guard(){
 assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
 const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(r.status,200);assert.equal((await r.json()).commit,SHA,'RUNTIME_SHA');
}
async function http(path,method='GET',data){
 const r=await fetch(BASE+path,{method,headers:{Origin:BASE,'Content-Type':'application/json',Accept:'application/json',...(cookie?{Cookie:cookie}:{})},...(data?{body:JSON.stringify(data)}:{}),redirect:'error',signal:AbortSignal.timeout(40000)});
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

const targetIndexes=[0,2,3,4];
const amounts=[2.5,3.55,1.25,7.1,1.25];
const physical=ref=>q("SELECT id,reference,unit_type::text,state::text FROM hub_physical_units WHERE reference=$1",[ref]);
const placements=id=>q("SELECT a.order_id,a.purchase_order_id,a.purchase_line_id,p.quantity::int,p.operation_type::text,p.evidence_method::text,p.evidence_ref FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL",[id]);
const remaining=async po=>(await q("SELECT COALESCE(SUM(GREATEST(v.effective_quantity-v.received_quantity,0)),0)::int AS qty FROM v_purchase_line_progress v JOIN purchase_lines pl ON pl.id=v.line_id WHERE pl.purchase_order_id=$1 AND NOT v.cancelled",[po]))[0].qty;
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 await guard();assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 const hub=await login('E2E_AGENT_HUB');cookie=hub.cookie;
 const read=await http('/api/scans/hub/receivable');assert.equal(read.status,200);assert.ok(Array.isArray(read.body.purchase_orders));
 const pre=[];
 for(let i=0;i<5;i++){
  const [id,market,ref,qty]=cases[i],po=expectedPO[i],o=await order(ref),x=await state(po),a=await auth(po),e=await executions(po);
  assert.equal(o.market,market);assert.equal(o.payment_status,'paid');assert.equal(o.cash_count,1);assert.equal(o.simulation_scope,null);
  assert.equal(x.reference,ref);assert.equal(x.status,'confirmed');assert.equal(x.trigger_mode,'manual');assert.equal(x.quantity,qty);assert.equal(Number(x.confirmed_quantity),qty);
  assert.equal(x.supplier_order_id,'SIM-STAGING-'+po);assert.ok(x.sent_note?.startsWith('[SIMULATED / STAGING ONLY]'));
  const label=['A','A','B','C','D'][i];assert.equal(x.email,'v44-d1-47774103324-'+label.toLowerCase()+'@example.com');assert.equal(x.full_name,'V44 Recette '+label);
  assert.equal(a.length,2);assert.ok(a.every(z=>Number(z.amount)===amounts[i]&&z.currency==='USD'));
  assert.equal(e.length,1);assert.equal(e[0].quantity,qty);assert.equal(Number(e[0].amount),amounts[i]);assert.equal(e[0].currency,'USD');assert.deepEqual(await debit(po),{external_rows:0,settlement_rows:0});
  assert.equal(await remaining(po),qty);
  const rec=read.body.purchase_orders.filter(p=>p.purchase_order_id===po);assert.equal(rec.length,1);
  const eligible=rec[0].lines.filter(l=>Number(l.remaining_quantity)>0);assert.equal(eligible.length,1);assert.equal(Number(eligible[0].remaining_quantity),qty);assert.ok(/^[0-9a-f-]{36}$/i.test(eligible[0].product_sku_id));
  const unitRef='SUPPLIER_PACKAGE-'+po;assert.equal((await physical(unitRef)).length,0);
  pre.push({id,ref,po,qty,o,x,sku:eligible[0].product_sku_id,unitRef,a,e});
  report.orders.push({id,reference:ref,po_id:po,quantity:qty,verdict:'NOT_PROVEN'});save();
 }
 const witness=await order(cases[5][2]);assert.equal(witness.payment_status,'pending');assert.equal(witness.cash_count,0);assert.ok((await lines(cases[5][2])).every(x=>!x.line_id));
 for(const i of targetIndexes){
  const y=pre[i],out=report.orders[i];await guard();assert.equal(await remaining(y.po),y.qty);assert.equal((await physical(y.unitRef)).length,0);
  const proof='[SIMULATED / STAGING ONLY] V44-D1-RECEPTION-'+y.ref;
  const response=await http('/api/scans/hub/receive','POST',{reference:y.unitRef,contents:[{purchase_order_id:y.po,product_sku_id:y.sku,quantity:y.qty,evidence_method:'MANUAL',evidence_ref:proof}]});
  out.http=response.status;out.code=response.body.code||null;out.unit_id=response.body.unit?.id||null;save();
  assert.equal(response.status,201,'RECEIVE_HTTP_'+response.status+'_'+String(response.body.code||''));assert.equal(response.body.quarantined,false);assert.equal(response.body.unit.reference,y.unitRef);
  const u=await physical(y.unitRef);assert.equal(u.length,1);assert.equal(u[0].id,out.unit_id);assert.equal(u[0].unit_type,'SUPPLIER_PACKAGE');assert.equal(u[0].state,'RECEIVED');
  const p=await placements(u[0].id);assert.ok(p.length>0&&p.every(z=>z.order_id===y.o.id&&z.purchase_order_id===y.po&&z.purchase_line_id===y.x.line_id&&z.operation_type==='RECEIVE'&&z.evidence_method==='MANUAL'&&z.evidence_ref===proof));
  assert.equal(p.reduce((n,z)=>n+z.quantity,0),y.qty);
  assert.equal(await remaining(y.po),0);assert.equal((await state(y.po)).status,'hub_received');
  const reread=await http('/api/scans/hub/receivable');assert.equal(reread.status,200);assert.ok(Array.isArray(reread.body.purchase_orders));assert.ok(reread.body.purchase_orders.filter(x=>x.purchase_order_id===y.po).every(x=>x.lines.every(l=>Number(l.remaining_quantity)===0)));
  assert.deepEqual(await auth(y.po),y.a);assert.deepEqual(await executions(y.po),y.e);assert.deepEqual(await debit(y.po),{external_rows:0,settlement_rows:0});
  out.placements=p;out.remaining=0;out.verdict='HUB_RECEIVED_SIMULATED_PG_API_PASS';save();
 }
 const hold=pre[1];assert.deepEqual(await state(hold.po),hold.x);assert.equal(await remaining(hold.po),hold.qty);assert.equal((await physical(hold.unitRef)).length,0);report.orders[1].verdict='WITNESS_CONFIRMED_UNCHANGED';
 assert.deepEqual(await order(cases[5][2]),witness);assert.ok((await lines(cases[5][2])).every(x=>!x.line_id));
 await guard();report.pending_witness=cases[5][2];report.verdict='FOUR_PO_SIX_UNITS_HUB_RECEIVED';save();
}
main().catch(e=>{report.verdict='STOPPED_PARTIAL_NO_RETRY';report.reason=String(e.message).slice(0,240);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
