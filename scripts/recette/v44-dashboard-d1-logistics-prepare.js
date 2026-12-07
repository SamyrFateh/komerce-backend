'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-logistics-prepare
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Stage manual draft purchase orders for the existing non-simulated dashboard cohort.
 * @impact-areas staging-only, purchasing, logistics, dashboard
 */
const assert=require('node:assert/strict'),fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app',SHA='8c0a7ef4244acb9526584f66f285f3aaf612403a';
const TITLE='[staging-op] v44-dashboard-d1-logistics-prepare';
const cases=[['D01','KM','KM-TE01-AW201',2],['D02','KM','KM-TE01-AW202',1],['D03','CM','CM-EX01-AED01',1],['D04','CM','CM-EX01-BWP01',2],['D05','CG','CG-BR01-AJX01',1],['D06','CG','CG-BR01-BAY01',1]];
const report={schema:'v44-d1-logistics-prepare/1',runtime:SHA,source_cash_run:'47776948528',source_commerce_run:'47778286759',verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,supplier_send:false,orders:[],limits:['Only draft PO preparation; no submit, engagement, payment, supplier confirmation, receipt or shipment.','Missing sourcing is a real blocker, not bypassed.','HTTP and PG proof, no Chromium gesture proof.']};
const save=()=>fs.writeFileSync('v44-d1-logistics-prepare.json',JSON.stringify(report,null,2)+'\n');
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
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 await guard();assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 const login=await http('/api/auth/login','POST',{email:process.env.E2E_ADMIN_EMAIL,password:process.env.E2E_ADMIN_PASSWORD});
 assert.equal(login.status,200,'ADMIN_LOGIN');assert.equal(login.body.user?.role,'admin');assert.ok(cookie,'ADMIN_COOKIE');
 // Preflight the exact cohort before any write. Never attach other orders or change their scope.
 const pre=[];
 for(const [id,market,ref,qty] of cases){
  const o=await order(ref),l=await lines(ref);
  assert.equal(o.market,market);assert.equal(o.simulation_scope,null);assert.equal(o.qty,qty);
  assert.equal(o.payment_status,id==='D06'?'pending':'paid');assert.equal(o.cash_count,id==='D06'?0:1);
  if(id==='D06')assert.ok(l.every(x=>!x.line_id),'WITNESS_HAS_PURCHASE_LINE');
  pre.push({id,market,ref,qty,o,l});report.orders.push({id,market,reference:ref,quantity:qty,status:o.status,payment_status:o.payment_status,before:l,verdict:id==='D06'?'WITNESS_PENDING':'NOT_PROVEN'});save();
 }
 const open=await http('/api/purchasing/open-lines');assert.equal(open.status,200,'OPEN_LINES_HTTP');assert.ok(Array.isArray(open.body.groups));
 let blocked=0;
 for(const x of pre.filter(x=>x.id!=='D06')){
  const result=report.orders.find(z=>z.id===x.id);const l=x.l;
  if(!l.length||l.some(y=>!y.line_id||!y.product_sku_id||!y.procurement_hub_ref||!y.supplier_id)||l.reduce((n,y)=>n+y.line_qty,0)!==x.qty){
   result.verdict='SOURCING_NOT_READY';blocked++;save();continue;
  }
  assert.ok(l.every(y=>!y.purchase_order_id),'EXISTING_PO_REQUIRES_RESUME_'+x.id);
  // One dedicated PO per supplier/hub/order: preserve different target logistics states.
  const groups=new Map();
  for(const y of l){
   const key=y.supplier_id+'|'+y.procurement_hub_ref;
   const g=groups.get(key)||{supplier_id:y.supplier_id,procurement_hub_ref:y.procurement_hub_ref,line_ids:[],execution_mode:'manual'};
   g.line_ids.push(y.line_id);groups.set(key,g);
  }
  result.purchases=[];
  for(const g of groups.values()){
   const group=open.body.groups.find(z=>z.supplier_id===g.supplier_id&&z.procurement_hub_ref===g.procurement_hub_ref&&z.market_id===x.o.market_id);
   assert.ok(group&&g.line_ids.every(id=>group.lines.some(z=>z.line_id===id&&z.order_reference===x.ref&&z.simulation_scope===null)),'OPEN_LINES_PG_API_MISMATCH_'+x.id);
   await guard();
   const current=await lines(x.ref);assert.ok(g.line_ids.every(id=>current.some(y=>y.line_id===id&&!y.purchase_order_id)),'LINE_DRIFT');
   const rec={line_ids:g.line_ids,verdict:'NOT_PROVEN'};result.purchases.push(rec);save();
   const p=await http('/api/purchasing/po/prepare','POST',g);rec.http=p.status;save();
   assert.equal(p.status,201,'PREPARE_HTTP_'+p.status+'_'+String(p.body.code||''));
   const po=p.body.purchase_order;assert.ok(po?.id);rec.po_id=po.id;save();
   assert.equal(po.status,'draft');assert.ok(['manual','whatsapp'].includes(po.trigger_mode));assert.equal(po.market_id,x.o.market_id);
   assert.deepEqual(p.body.line_ids.slice().sort(),g.line_ids.slice().sort());
   const pg=await lines(x.ref);const exact=pg.filter(y=>g.line_ids.includes(y.line_id));
   assert.equal(exact.length,g.line_ids.length);assert.ok(exact.every(y=>y.purchase_order_id===po.id&&y.po_status==='draft'&&['manual','whatsapp'].includes(y.trigger_mode)&&!y.supplier_order_id&&!y.sent_at));
   const linked=await q('SELECT id::text FROM purchase_lines WHERE purchase_order_id=$1 AND cancelled_at IS NULL ORDER BY id',[po.id]);
   assert.deepEqual(linked.map(y=>y.id).sort(),g.line_ids.slice().sort(),'NO_FOREIGN_LINES');
   rec.verdict='DRAFT_PG_API_PASS';rec.trigger_mode=po.trigger_mode;save();
  }
  result.verdict='DRAFTS_PREPARED';save();
 }
 const witness=await order(cases[5][2]);assert.equal(witness.payment_status,'pending');assert.equal(witness.cash_count,0);assert.deepEqual(await lines(cases[5][2]),pre[5].l);
 await guard();report.verdict=blocked?'PARTIAL_SOURCING_BLOCKED':'FIVE_DRAFT_PREPARATION_PASS';if(blocked)process.exitCode=1;save();
}
main().catch(e=>{report.verdict='STOPPED_PARTIAL_NO_RETRY';report.reason=String(e.message).slice(0,220);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
