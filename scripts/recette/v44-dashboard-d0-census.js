'use strict';
/** @komerce-arch-lite
 * @role v44-d0-readonly-census
 * @domain dashboard
 * @layer test
 * @owner backend-core
 * @purpose Staging identity and independent pre-transaction facts/candidate census.
 * @impact-areas staging-only
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {confirmTarget}=require('./target-guard');
const {readSellable}=require('./canonical/m03-prereq');
const db=require('../../db');
const BASE='https://komerce-backend-production.up.railway.app';
const SHA='ec54ad23e7f309126c133e9f5ed2fba66f109052';
const codes=['KM','CM','CG'];
const report={schema:'v44-d0-census/1',runtime:SHA,verdict:'NOT_PROVEN',business_writes:false,sql_writes:false,production_permitted:false,blockers:['Existing G6 buyer runner requires simulation_scope G6-BUYER; no positive cohort path attested.','D0 complete API/DOM baseline and exact checkout prices remain NOT_PROVEN.']};
const save=()=>fs.writeFileSync('v44-d0-census.json',JSON.stringify(report,null,2)+'\n');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function version(){
 const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(r.status,200);assert.equal((await r.json()).commit,SHA,'RUNTIME_SHA_DRIFT');
}
async function census(){
 const c=await db.pool.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const q=async(s,p=[]) => (await c.query(s,p)).rows;
  const markets=await q("SELECT code,currency,minor_unit,business_timezone,lifecycle_status,is_active FROM markets ORDER BY code");
  const orders=await q("SELECT o.id::text, m.code AS market,o.status::text,o.payment_status::text,o.simulation_scope,o.total_kmf::text,o.wallet_applied_kmf::text,o.user_id::text,o.created_at FROM orders o LEFT JOIN markets m ON m.id=o.market_id ORDER BY o.id");
  const parcels=await q("SELECT p.id::text,p.order_id::text,p.status::text FROM parcels p ORDER BY p.id");
  const budgets=await q("SELECT c.code,m.code AS market,p.id::text AS post_id,b.revision,b.amount_eur::text FROM economic_cost_centers c LEFT JOIN markets m ON m.id=c.market_id LEFT JOIN economic_cost_posts p ON p.center_id=c.id LEFT JOIN LATERAL (SELECT revision,amount_eur FROM economic_cost_budget_revisions WHERE post_id=p.id AND period_start=date_trunc('month',now() AT TIME ZONE 'UTC')::date ORDER BY revision DESC LIMIT 1)b ON true ORDER BY m.code,c.code,p.id");
  const cash=await q("SELECT m.code AS market,r.id::text,r.kind,r.amount_kmf::text,d.movement_kind,t.kind AS original_kind,r.created_at FROM cash_custody_receipts r JOIN cash_deposits d ON d.id=r.deposit_id JOIN markets m ON m.id=d.market_id LEFT JOIN cash_custody_receipts t ON t.id=r.reverses_id ORDER BY r.id");
  const destinations=await q("SELECT m.code AS market,d.currency,COUNT(*)::int AS n FROM market_cash_destinations d JOIN markets m ON m.id=d.market_id WHERE d.status='ACTIVE' AND d.label ~* '(SIM[- ]STAGING|RECETTE|E2E)' GROUP BY m.code,d.currency ORDER BY m.code,d.currency");
  const relays=await q("SELECT m.code AS market,COUNT(*)::int AS n FROM relais r JOIN markets m ON m.id=r.market_id WHERE r.is_active=TRUE GROUP BY m.code ORDER BY m.code");
  const products={};
  for(const code of codes)products[code]=await readSellable(c,code);
  const scopes=['ALL',...codes];
  const counts=scopes.map(scope=>{
   const all=orders.filter(o=>scope==='ALL'||o.market===scope),real=all.filter(o=>o.simulation_scope===null);
   const ids=new Set(real.map(o=>o.id)),p=parcels.filter(x=>ids.has(x.order_id));
   const paid=real.filter(o=>o.payment_status==='paid'&&!['cancelled','refunded'].includes(o.status));
   return {scope,real:real.length,simulated:all.length-real.length,paid:paid.length,unique_paid_buyers:new Set(paid.map(o=>o.user_id).filter(Boolean)).size,active:real.filter(o=>['confirmed','ordered','preparation','shipped','in_transit','available'].includes(o.status)).length,pending_cash:real.filter(o=>o.payment_status==='pending'&&!['cancelled','collected','refunded'].includes(o.status)).length,transit:p.filter(x=>['shipped','in_transit','arrived'].includes(x.status)).length,available:p.filter(x=>x.status==='available').length,history:real.filter(o=>o.status==='collected').length,minimum_extra_for_page2:Math.max(0,26-real.length)};
  });
  const result={markets,counts,destinations,relays,period:(await q("SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM')||'-01' AS period"))[0].period,budget_coverage:budgets.reduce((acc,b)=>{const key=(b.market||'GROUP')+':'+b.code;const v=acc[key]||={posts:0,recorded:0};if(b.post_id)v.posts++;if(b.amount_eur!==null)v.recorded++;return acc},{}),cash_receipt_counts:codes.map(m=>({market:m,rows:cash.filter(x=>x.market===m).length})),products:Object.fromEntries(codes.map(m=>[m,{sellable:products[m].length,import_ready:products[m].filter(p=>p.source_key&&p.import_ready).length,price_candidates:products[m].filter(p=>Number.isFinite(p.price)&&p.price>0&&p.source_key&&p.import_ready).slice(0,8).map(p=>({product_ref:p.product_ref,draft_amount:p.price,central_hub:p.source_key==='central_hub'}))}])),facts_sha256:digest({markets,orders,parcels,budgets,cash,destinations,relays,products})};
  return result;
 }finally{await c.query('ROLLBACK');c.release();}
}
async function main(){
 assert.equal(process.env.STAGING_BASE_URL,BASE);
 assert.equal(process.env.KOMERCE_ENV,'staging');
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');
 assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);
 assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
 assert.equal(process.env.GITHUB_EVENT_NAME,'issues');
 assert.equal(process.env.D0_ISSUE_TITLE,'[staging-op] v44-dashboard-d0-census-readonly');
 assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
 assert.equal((await db.query('SHOW default_transaction_read_only')).rows[0].default_transaction_read_only,'on');
 await version();report.observed_at=new Date().toISOString();
 report.census=await census();save();
 const after=await census();assert.equal(after.facts_sha256,report.census.facts_sha256,'FACTS_DRIFT');
 await version();assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY_END');
 report.verdict='CENSUS_PASS_D0_NOT_PROVEN';
}
main().catch(e=>{report.verdict='CENSUS_FAIL';report.error=String(e.message).slice(0,180);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
