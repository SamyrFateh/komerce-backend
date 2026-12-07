'use strict';
/** @komerce-arch-lite
 * @role v44-d1-ordinary-cash-orders
 * @domain orders
 * @layer test
 * @owner backend-core
 * @purpose Owner-authorized disposable staging orders via ordinary HTTP checkout.
 * @impact-areas staging-only, dashboard, checkout
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {readSellable}=require('./canonical/m03-prereq');
const BASE='https://komerce-backend-production.up.railway.app';
const SHA='8c0a7ef4244acb9526584f66f285f3aaf612403a';
const TITLE='[staging-op] v44-dashboard-d1-create-orders';
const cases=[['D01','KM','A',2],['D02','KM','A',1],['D03','CM','B',1],['D04','CM','C',2],['D05','CG','D',1],['D06','CG','E',1]];
const report={schema:'v44-d1-orders/1',runtime:SHA,run_id:process.env.GITHUB_RUN_ID,verdict:'NOT_PROVEN',production_permitted:false,external_payment:false,supplier_order_requested:false,orders:[],accounts_created:0,limits:['Ordinary HTTP checkout, not a Chromium gesture proof.','Only pending cash orders are created in this phase; no payment or downstream stage.']};
const save=()=>fs.writeFileSync('v44-d1-orders.json',JSON.stringify(report,null,2)+'\n');
const rows=async(sql,params=[]) => (await db.query(sql,params)).rows;
const headers={Origin:BASE,'Content-Type':'application/json',Accept:'application/json'};
const guard=async()=>{
 const v=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(v.status,200);assert.equal((await v.json()).commit,SHA,'RUNTIME_SHA');
};
const target=async()=>assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
async function post(path,data,cookie='',key=null){
 const h={...headers,...(cookie?{Cookie:cookie}:{}),...(key?{'Idempotency-Key':key}:{})};
 const response=await fetch(BASE+path,{method:'POST',headers:h,body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(30000)});
 const body=await response.json().catch(()=>({}));
 return {status:response.status,body,cookie:(response.headers.getSetCookie?.()||[response.headers.get('set-cookie')||'']).map(x=>x.split(';')[0]).filter(Boolean).join('; ')};
}
async function account(label){
 await guard();await target();
 // NANP 555-0100..0199 is reserved for fictional use. No real buyer phone.
 let phone;
 for(let n=100;n<=199;n++){
  const p='+1202555'+String(n).padStart(4,'0');
  if(!(await rows('SELECT 1 FROM users WHERE phone=$1 OR whatsapp_phone=$1 LIMIT 1',[p])).length){phone=p;break;}
 }
 assert.ok(phone,'FICTIONAL_PHONE_POOL_EXHAUSTED');
 const email='v44-d1-'+process.env.GITHUB_RUN_ID+'-'+label.toLowerCase()+'@example.com';
 assert.equal((await rows('SELECT 1 FROM users WHERE email=$1',[email])).length,0,'ACCOUNT_ALREADY_EXISTS_NO_RETRY');
 const response=await post('/api/auth/register',{email,full_name:'V44 Recette '+label,phone,password:crypto.randomBytes(24).toString('hex'),currency_pref:'KMF'});
 assert.equal(response.status,201,'REGISTER_HTTP_'+response.status);
 assert.ok(response.body.user?.id&&response.cookie,'REGISTER_SESSION');
 assert.equal(response.body.user.role,'client');
 report.accounts_created++;save();
 return {id:response.body.user.id,cookie:response.cookie};
}
async function population(code){
 const r=await rows("SELECT COUNT(*)::int AS n FROM orders o JOIN markets m ON m.id=o.market_id WHERE m.code=$1 AND o.simulation_scope IS NULL",[code]);
 return r[0].n;
}
async function preview(account,code,quantity,avoid){
 const products=(await readSellable(db,code)).filter(p=>p.source_key&&p.import_ready&&p.price>0&&p.local_available<1)
  .sort((a,b)=>(a.product_ref===avoid)-(b.product_ref===avoid)||a.price-b.price||a.product_ref.localeCompare(b.product_ref));
 const relays=await rows("SELECT r.id FROM relais r JOIN markets m ON m.id=r.market_id WHERE m.code=$1 AND m.is_active=TRUE AND r.is_active=TRUE ORDER BY r.id LIMIT 3",[code]);
 assert.ok(relays.length,'NO_ACTIVE_RELAY_'+code);
 const errors=[];
 for(const p of products.slice(0,8)){
  const skus=await rows('SELECT variant_combo FROM product_skus WHERE product_id=$1 AND is_active=TRUE AND stock >= $2 ORDER BY id LIMIT 2',[p.id,quantity]);
  for(const sku of skus.slice(0,1)){
   for(const relay of relays){
    const body={items:[{product_id:p.id,quantity,variant_combo:sku.variant_combo}],relais_id:relay.id,payment_mode:'cash_relais',use_wallet:false,display_market_code:code,pickup_code_recipient:'buyer'};
    const q=await post('/api/orders/preview',body,account.cookie);
    if(q.status===200&&q.body.market_code===code&&Number.isSafeInteger(Number(q.body.total_kmf))&&Number(q.body.total_kmf)>0)
     return {body,quote:q.body,product_ref:p.product_ref};
    errors.push({status:q.status,code:String(q.body.code||'').slice(0,80)});
   }
  }
 }
 report.last_preview_failures=errors;save();throw Error('NO_ELIGIBLE_QUOTE_'+code);
}
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');
 assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);
 assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 await target();await guard();
 const accounts=new Map(),products=new Map();
 report.baseline={};for(const code of ['KM','CM','CG'])report.baseline[code]=await population(code);
 save();
 for(const [id,code,label,qty] of cases){
  await target();await guard();
  let a=accounts.get(label);if(!a){a=await account(label);accounts.set(label,a);}
  const before=await population(code);
  const p=await preview(a,code,qty,products.get(code));
  const result={id,market:code,quantity:qty,product_ref:p.product_ref,expected_total_kmf:Number(p.quote.total_kmf),expected_display_amount:p.quote.total_market_amount,expected_currency:p.quote.market_currency,before,verdict:'NOT_PROVEN'};
  report.orders.push(result);save();
  await target();await guard();
  const key=crypto.createHash('sha256').update('v44-d1:'+process.env.GITHUB_RUN_ID+':'+id).digest('hex');
  const response=await post('/api/orders',{...p.body,expected_total_kmf:result.expected_total_kmf},a.cookie,key);
  result.http=response.status;result.reference=response.body.order?.reference||null;save();
  assert.equal(response.status,201,'CREATE_HTTP_'+response.status+'_'+String(response.body.code||''));
  const order=response.body.order;assert.ok(order?.id&&order.reference,'ORDER_RESPONSE');
  const pg=await rows("SELECT o.reference,o.user_id::text,o.status::text,o.payment_status::text,o.payment_mode::text,o.simulation_scope,o.total_kmf::text,o.display_total_amount::text,o.display_currency,m.code AS market,(SELECT SUM(i.quantity)::int FROM order_items i WHERE i.order_id=o.id) AS qty FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1",[order.id]);
  assert.equal(pg.length,1);const o=pg[0];
  assert.equal(o.user_id,a.id);assert.equal(o.reference,order.reference);assert.equal(o.market,code);
  assert.equal(o.simulation_scope,null,'ORDER_NOT_IN_REAL_READER_POPULATION');assert.equal(o.status,'pending');assert.equal(o.payment_status,'pending');assert.equal(o.payment_mode,'cash_relais');
  assert.equal(Number(o.total_kmf),result.expected_total_kmf);assert.equal(Number(order.total_kmf),result.expected_total_kmf);
  assert.equal(Number(o.display_total_amount),Number(p.quote.total_market_amount));assert.equal(o.display_currency,p.quote.market_currency);assert.equal(o.qty,qty);
  result.after=await population(code);assert.equal(result.after,before+1,'POPULATION_DELTA');
  result.pg={status:o.status,payment_status:o.payment_status,total_kmf:Number(o.total_kmf),display_amount:o.display_total_amount,currency:o.display_currency,simulation_scope:null};result.verdict='PASS';products.set(code,p.product_ref);save();
 }
 await guard();await target();
 report.verdict='SIX_PENDING_ORDERS_CREATED';save();
}
main().catch(e=>{report.verdict='STOPPED_PARTIAL_NO_RETRY';report.reason=String(e.message).slice(0,200);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
