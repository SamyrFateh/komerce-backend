'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-logistics-confirm
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Confirm explicitly simulated manual supplier purchases for existing staging dashboard cohort.
 * @impact-areas staging-only, purchasing, logistics, dashboard
 */
const assert=require('node:assert/strict'),fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app',SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-dashboard-d1-logistics-confirm-815504dc';
const cases=[['D01','KM','KM-TE01-AW201',2],['D02','KM','KM-TE01-AW202',1],['D03','CM','CM-EX01-AED01',1],['D04','CM','CM-EX01-BWP01',2],['D05','CG','CG-BR01-AJX01',1],['D06','CG','CG-BR01-BAY01',1]];
const report={schema:'v44-d1-logistics-confirm/1',runtime:SHA,source_cash_run:'47776948528',source_commerce_run:'47778286759',verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,external_supplier_send:false,source_draft_run:'47784345744',orders:[],limits:['Staging synthetic supplier proof only; payment authorization is not a debit. No physical reception or shipment.','Missing supplier price/currency or director grant blocks before mutation.','HTTP and PG proof, no Chromium gesture proof.']};
const save=()=>fs.writeFileSync('v44-d1-logistics-confirm.json',JSON.stringify(report,null,2)+'\n');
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
async function mutation(actor,po,verb,body,code,out){
 await guard();cookie=actor.cookie;const p=await http('/api/purchasing/po/'+po+'/'+verb,'POST',body);
 out.steps.push({verb,http:p.status,code:p.body.code||null});save();assert.equal(p.status,code,verb+'_HTTP_'+p.status+'_'+String(p.body.code||''));return p.body;
}
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 await guard();assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 const director=await login('E2E_HUB_DIRECTOR'),hub=await login('E2E_AGENT_HUB');assert.notEqual(director.id,hub.id);
 cookie=director.cookie;const grants=await http('/api/hub/administration');assert.equal(grants.status,200);assert.equal(grants.body.viewer_grants?.purchase_commitment,true);assert.equal(grants.body.viewer_grants?.supplier_payment,true);
 const pre=[];
 for(let i=0;i<5;i++){
  const [id,market,ref,qty]=cases[i],po=expectedPO[i],o=await order(ref),x=await state(po);
  assert.equal(o.market,market);assert.equal(o.simulation_scope,null);assert.equal(o.payment_status,'paid');assert.equal(o.cash_count,1);
  assert.equal(x.reference,ref);assert.equal(x.quantity,qty);assert.equal(x.status,'draft');assert.equal(x.trigger_mode,'manual');assert.equal(x.simulation_scope,null);assert.equal(x.payment_status,'paid');const label=['A','A','B','C','D'][i];assert.equal(x.email,'v44-d1-47774103324-'+label.toLowerCase()+'@example.com');assert.equal(x.full_name,'V44 Recette '+label);assert.ok(/^\+120255501[0-9]{2}$/.test(x.phone));assert.equal(x.sent_at,null);assert.equal(x.supplier_order_id,null);assert.equal(x.confirmed_quantity,null);
  assert.equal((await auth(po)).length,0);assert.equal((await executions(po)).length,0);assert.deepEqual(await debit(po),{external_rows:0,settlement_rows:0});
  assert.ok(Number(x.price)>0&&/^[A-Z]{3}$/.test(x.currency),'MISSING_PRICED_SOURCE_'+id);
  const amount=Number((Number(x.price)*qty).toFixed(4));
  pre.push({id,po,ref,qty,x,amount});report.orders.push({id,reference:ref,po_id:po,quantity:qty,source_price:Number(x.price),currency:x.currency,amount,steps:[],verdict:'NOT_PROVEN'});save();
 }
 const witness=await order(cases[5][2]);assert.equal(witness.payment_status,'pending');assert.equal(witness.cash_count,0);
 assert.ok((await lines(cases[5][2])).every(x=>!x.line_id));
 for(const y of pre){
  const {id,po,x,qty,amount}=y,out=report.orders.find(o=>o.id===id);
  const proof='SIM-STAGING-ENGAGEMENT-'+po,payProof='SIM-STAGING-REGLEMENT-'+po,sendRef='SIM-STAGING-'+po,purchaseProof='SIM-STAGING-ACHAT-'+po,seller='SIMULATED-STAGING-FOURNISSEUR-'+po;
  await mutation(director,po,'authorize-commitment',{proof_ref:proof,amount,currency:x.currency},201,out);
  let a=await auth(po);assert.equal(a.length,1);assert.equal(a[0].authorization_type,'purchase_commitment');assert.equal(a[0].decided_by,director.id);assert.equal(Number(a[0].amount),amount);assert.equal(a[0].currency,x.currency);assert.equal(a[0].proof_ref,proof);assert.ok(a[0].pdf_bytes>500);
  assert.equal((await state(po)).status,'draft');
  const submit=await mutation(hub,po,'submit',{simulated:true},200,out);
  assert.equal(submit.purchase_order.status,'notified');assert.equal(submit.notification?.channel,'simulation_no_notification');assert.equal(submit.notification?.wa_url,null);assert.equal(submit.place_order_invoked,false);
  let pg=await state(po);assert.equal(pg.status,'notified');assert.equal(pg.sent_at,null);
  const sent=await mutation(hub,po,'sent',{simulated:true,channel:'other',supplier_order_id:sendRef},200,out);
  assert.equal(sent.simulated,true);pg=await state(po);assert.equal(pg.sent_channel,'other');assert.ok(pg.sent_note?.startsWith('[SIMULATED / STAGING ONLY]'));assert.equal(pg.supplier_order_id,sendRef);
  const confirmed=await mutation(hub,po,'confirm',{simulated:true,supplier_order_id:sendRef,purchase_proof_ref:purchaseProof,seller_label:seller,channel:'other',lines:[{purchase_line_id:x.line_id,confirmed_quantity:qty}]},200,out);
  assert.equal(confirmed.purchase_order.status,'confirmed');assert.equal(confirmed.remnants.length,0);
  pg=await state(po);assert.equal(pg.status,'confirmed');assert.equal(Number(pg.confirmed_quantity),qty);assert.equal(Number(pg.confirmed_price),Number(x.price));assert.equal(pg.confirmed_currency,x.currency);assert.equal(pg.simulation_scope,null);
  const ex=await executions(po);assert.equal(ex.length,1);assert.equal(ex[0].purchase_line_id,x.line_id);assert.equal(ex[0].seller_label,seller);assert.equal(ex[0].quantity,qty);assert.equal(Number(ex[0].amount),amount);assert.equal(ex[0].currency,x.currency);assert.equal(ex[0].proof_ref,purchaseProof);
  await mutation(director,po,'authorize-payment',{amount,currency:x.currency,proof_ref:payProof},201,out);
  a=await auth(po);assert.equal(a.length,2);const pay=a.find(v=>v.authorization_type==='supplier_payment');assert.equal(pay.decided_by,director.id);assert.equal(Number(pay.amount),amount);assert.equal(pay.currency,x.currency);assert.equal(pay.proof_ref,payProof);
  assert.deepEqual(await debit(po),{external_rows:0,settlement_rows:0});
  cookie=hub.cookie;const dossier=await http('/api/purchasing/po/'+po);assert.equal(dossier.status,200);assert.equal(dossier.body.purchase_order.id,po);assert.equal(dossier.body.purchase_order.status,'confirmed');assert.equal(dossier.body.lines.length,1);assert.equal(dossier.body.lines[0].order_reference,y.ref);
  out.verdict='CONFIRMED_SIMULATED_PG_API_PASS';out.authorizations=2;out.external_rows=0;out.settlement_rows=0;save();
 }
 assert.deepEqual(await order(cases[5][2]),witness);assert.ok((await lines(cases[5][2])).every(x=>!x.line_id));
 await guard();report.verdict='FIVE_SIMULATED_PO_CONFIRMED';save();
}
main().catch(e=>{report.verdict='STOPPED_PARTIAL_NO_RETRY';report.reason=String(e.message).slice(0,220);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
