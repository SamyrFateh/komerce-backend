'use strict';
/** @komerce-arch-lite
 * @role v44-d1-confirm-five-cash
 * @domain orders
 * @layer test
 * @owner backend-core
 * @purpose Confirm five existing staging cash orders via ordinary payment API and prove deltas.
 * @impact-areas staging-only, checkout, payment, dashboard
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app';
const SHA='8c0a7ef4244acb9526584f66f285f3aaf612403a';
const TITLE='[staging-op] v44-dashboard-d1-confirm-cash';
const RESUME=process.env.D1_ISSUE_TITLE==='[staging-op] v44-dashboard-d1-confirm-cash-resume';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const cases=[['D01','KM','KM-TE01-AW201',5980],['D02','KM','KM-TE01-AW202',3990],['D03','CM','CM-EX01-AED01',2990],['D04','CM','CM-EX01-BWP01',7980],['D05','CG','CG-BR01-AJX01',2990],['D06','CG','CG-BR01-BAY01',3990]];
const report={schema:'v44-d1-cash/1',runtime:SHA,source_run:'47774103324',verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,supplier_order_requested:false,orders:[],limits:['HTTP admin cash confirmation, not a Chromium or relay actor gesture proof.','Double approval is respected; no second actor impersonation.','Supplier needs may be opened by normal payment hook; no PO is sent by this pilot.']};
const save=()=>fs.writeFileSync('v44-d1-cash.json',JSON.stringify(report,null,2)+'\n');
const q=async(s,p=[]) => (await db.query(s,p)).rows;
const h={Origin:BASE,'Content-Type':'application/json',Accept:'application/json'};
let cookie='';
async function guard(){
 assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
 const v=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(v.status,200);assert.equal((await v.json()).commit,SHA,'RUNTIME_SHA');
}
async function http(path,method='GET',data){
 const r=await fetch(BASE+path,{method,headers:{...h,...(cookie?{Cookie:cookie}:{})},...(data?{body:JSON.stringify(data)}:{}),redirect:'error',signal:AbortSignal.timeout(40000)});
 const body=await r.json().catch(()=>({}));
 if(path==='/api/auth/login')cookie=(r.headers.getSetCookie?.()||[r.headers.get('set-cookie')||'']).map(x=>x.split(';')[0]).filter(Boolean).join('; ');
 return {status:r.status,body};
}
async function order(ref){
 const a=await q("SELECT o.id,o.reference,o.user_id::text,o.status::text,o.payment_status::text,o.payment_mode::text,o.simulation_scope,o.total_kmf::text,o.cash_ref_code,m.code AS market,(SELECT COUNT(*)::int FROM cash_collections c WHERE c.order_id=o.id) AS cash_count,(SELECT COALESCE(SUM(c.amount_kmf),0)::text FROM cash_collections c WHERE c.order_id=o.id) AS cash_sum,(SELECT COUNT(*)::int FROM cash_confirmation_controls c WHERE c.order_id=o.id AND c.state='CONFIRMED') AS controls FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.reference=$1",[ref]);
 assert.equal(a.length,1,'REFERENCE_NOT_UNIQUE');return a[0];
}
async function commerce(scope){
 const r=await http('/api/admin/dashboard/commerce'+(scope==='ALL'?'':'/market/'+scope)+'?period=30');
 assert.equal(r.status,200,'COMMERCE_HTTP_'+scope+'_'+r.status);
 const p=r.body.period_definition,b=r.body.buyer_cohort;
 assert.ok(p?.from&&p?.to&&b,'COMMERCE_CONTRACT');
 const a=await q("WITH paid AS (SELECT o.user_id,o.total_kmf+COALESCE(o.wallet_applied_kmf,0) AS value FROM orders o LEFT JOIN markets m ON m.id=o.market_id WHERE o.simulation_scope IS NULL AND o.payment_status='paid' AND o.status NOT IN ('cancelled','refunded') AND o.created_at >= $1::timestamptz AND o.created_at <= $2::timestamptz AND ($3='ALL' OR m.code=$3)), buyers AS (SELECT user_id,COUNT(*) AS n FROM paid WHERE user_id IS NOT NULL GROUP BY user_id) SELECT COUNT(*)::int AS paid_orders,COALESCE(SUM(value),0)::text AS sales_kmf,AVG(value)::numeric AS basket_kmf,COUNT(*) FILTER(WHERE user_id IS NULL)::int AS unidentified_paid_orders,(SELECT COUNT(*)::int FROM buyers) AS paid_buyers,(SELECT COUNT(*)::int FROM buyers WHERE n>=2) AS repeat_paid_buyers FROM paid",[p.from,p.to,scope]);
 const pg=a[0];
 const observation={scope,period:{from:p.from,to:p.to},pg,api:{paid_orders:b.paid_orders,paid_buyers:b.paid_buyers,repeat_paid_buyers:b.repeat_paid_buyers,unidentified_paid_orders:b.unidentified_paid_orders,ca:r.body.kpis?.find(x=>x.key==='ca_encaisse'),basket:r.body.kpis?.find(x=>x.key==='panier_moyen')}};
 for(const k of ['paid_orders','paid_buyers','repeat_paid_buyers','unidentified_paid_orders'])assert.equal(b[k],pg[k],'COMMERCE_BUYER_'+scope+'_'+k);
 if(scope==='KM'){assert.equal(observation.api.ca?.value,Number(pg.sales_kmf),'KM_CA');assert.equal(observation.api.basket?.value,pg.basket_kmf===null?null:Math.round(Number(pg.basket_kmf)),'KM_BASKET');}
 return observation;
}
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_EVENT_NAME,'issues');
 assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
 assert.ok(process.env.D1_ISSUE_TITLE===TITLE||RESUME,'ISSUE_TITLE');
 report.resume=RESUME; if(RESUME)report.prior_cash_run='47775731717';
 await guard();assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 const login=await http('/api/auth/login','POST',{email:process.env.E2E_ADMIN_EMAIL,password:process.env.E2E_ADMIN_PASSWORD});
 assert.equal(login.status,200,'ADMIN_LOGIN');assert.equal(login.body.user?.role,'admin');assert.ok(cookie,'ADMIN_COOKIE');
 const initial=[];
 for(const [id,market,ref,amount] of cases){
  const o=await order(ref);assert.equal(o.market,market);assert.equal(Number(o.total_kmf),amount);assert.equal(o.simulation_scope,null);assert.equal(o.payment_mode,'cash_relais');
  if(RESUME&&['D01','D02','D03'].includes(id)){
   assert.equal(o.payment_status,'paid');assert.equal(o.cash_count,1);assert.equal(Number(o.cash_sum),amount);assert.equal(o.controls,1);
   report.orders.push({id,market,reference:ref,amount_kmf:amount,verdict:'PRIOR_PASS_REATTESTED',pg:{payment_status:o.payment_status,cash_count:o.cash_count,cash_sum:Number(o.cash_sum),controls:o.controls}});
  }else{assert.equal(o.status,'pending');assert.equal(o.payment_status,'pending');assert.equal(o.cash_count,0);assert.equal(o.controls,0);assert.ok(o.cash_ref_code);}
  initial.push(o);
 }
 assert.equal(initial[0].user_id,initial[1].user_id,'REPEAT_BUYER');
 report.before=[];for(const scope of ['ALL','KM','CM','CG'])report.before.push(await commerce(scope));save();
 let pending=0;
 if(RESUME){const g=report.before.find(x=>x.scope==='ALL').pg;assert.equal(g.paid_orders,3,'RESUME_PAID_BASELINE');assert.equal(Number(g.sales_kmf),12960,'RESUME_SALES_BASELINE');assert.equal(g.paid_buyers,2);assert.equal(g.repeat_paid_buyers,1);}
 let lastCash=0;
 for(const [id,market,ref,amount] of cases.slice(RESUME?3:0,5)){
  // Respect the actual cash limiter (three requests per 60 seconds per IP).
  // No immediate automatic retry, no limiter bypass.
  if(lastCash)await sleep(Math.max(0,21000-(Date.now()-lastCash)));
  await guard();
  const before=await commerce(market),beforeAll=await commerce('ALL');
  const o=await order(ref);assert.equal(o.payment_status,'pending');assert.equal(o.cash_count,0);
  const result={id,market,reference:ref,amount_kmf:amount,verdict:'NOT_PROVEN'};report.orders.push(result);save();
  lastCash=Date.now();const r=await http('/api/payments/cash/confirm','POST',{cash_ref_code:o.cash_ref_code});result.http=r.status;save();
  const after=await order(ref);
  if(r.status===202&&r.body.pending_second_approval===true){
   assert.equal(after.payment_status,'pending');assert.equal(after.cash_count,0);result.verdict='SECOND_APPROVAL_REQUIRED';pending++;save();continue;
  }
  assert.equal(r.status,200,'CASH_HTTP_'+r.status+'_'+String(r.body.code||''));assert.equal(r.body.reference,ref);
  assert.equal(after.payment_status,'paid');assert.equal(after.cash_count,1);assert.equal(Number(after.cash_sum),amount);assert.equal(after.controls,1);
  result.pg={payment_status:after.payment_status,status:after.status,cash_count:after.cash_count,cash_sum:Number(after.cash_sum),controls:after.controls};save();
  const next=await commerce(market),nextAll=await commerce('ALL');
  for(const [b,a] of [[before,next],[beforeAll,nextAll]]){
   assert.equal(a.pg.paid_orders,b.pg.paid_orders+1,'PAID_COUNT_DELTA');
   assert.equal(Number(a.pg.sales_kmf)-Number(b.pg.sales_kmf),amount,'SALES_DELTA');
   assert.equal(a.pg.paid_buyers-b.pg.paid_buyers,id==='D02'?0:1,'BUYER_DELTA');
   assert.equal(a.pg.repeat_paid_buyers-b.pg.repeat_paid_buyers,id==='D02'?1:0,'REPEAT_DELTA');
  }
  result.before=before;result.after=next;result.beforeAll=beforeAll;result.afterAll=nextAll;result.verdict='PASS';save();
 }
 const witness=await order(cases[5][2]);assert.equal(witness.payment_status,'pending');assert.equal(witness.cash_count,0);assert.equal(witness.controls,0);report.witness={id:'D06',reference:witness.reference,payment_status:witness.payment_status,cash_count:0};
 report.after=[];for(const scope of ['ALL','KM','CM','CG'])report.after.push(await commerce(scope));
 if(RESUME&&!pending){const g=report.after.find(x=>x.scope==='ALL').pg;assert.equal(g.paid_orders,5);assert.equal(Number(g.sales_kmf),23930);assert.equal(g.paid_buyers,4);assert.equal(g.repeat_paid_buyers,1);}
 await guard();report.verdict=pending?'SECOND_APPROVAL_REQUIRED':'FIVE_CASH_CONFIRMED_PG_API';
 if(pending)process.exitCode=1;save();
}
main().catch(e=>{report.verdict='STOPPED_PARTIAL_NO_RETRY';report.reason=String(e.message).slice(0,180);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
