'use strict';
/**
 * @komerce-arch-lite
 * @role v44-parallel-dashboard-readonly-proof
 * @domain dashboard
 * @layer e2e
 * @owner backend-core
 * @purpose Independent staging facts, API and rendered values; limited static certification.
 * @impact-areas dashboard, finance, logistics, staging-only
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const origin='https://komerce-backend-production.up.railway.app';
const lot=process.argv[2];
const consolidated=['[staging-op] v44-dashboard-d1-consolidated-815504dc','[staging-op] v44-dashboard-d1-resume-815504dc','[staging-op] v44-dashboard-d1-authorized-pickup-resume-815504dc'].includes(process.env.D1_ISSUE_TITLE)&&process.env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&process.env.GITHUB_EVENT_NAME==='issues'&&process.env.GITHUB_ACTOR===process.env.GITHUB_REPOSITORY_OWNER&&process.env.GITHUB_RUN_ATTEMPT==='1';
const diagnostic=process.env.D1_ISSUE_TITLE==='[staging-op] v44-dashboard-d1-cash-diagnostic-815504dc'&&process.env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&process.env.GITHUB_EVENT_NAME==='issues'&&process.env.GITHUB_ACTOR===process.env.GITHUB_REPOSITORY_OWNER&&process.env.GITHUB_RUN_ATTEMPT==='1';
const runtime=(consolidated||diagnostic)?'815504dce5c30096296921d43119633e431d08b1':lot==='positive'?'8c0a7ef4244acb9526584f66f285f3aaf612403a':'ec54ad23e7f309126c133e9f5ed2fba66f109052';
const limits={
  positive:['ALL/EUR and repeat buyers API/PG only: no corresponding Commerce card. Client index cohort search only, not client 360 or delegated permissions. Other logistics/finance/stock indicators not certified.'],
  operations:['Detailed phase classification, Hub receipts, purchase, catalog, stock, transport and relay drill-downs not certified by these stock counters.'],
  finance:['Journal, PSP, supplier commitments, allocations, profitability, FX and other periods not certified by custody and group budget checks.'],
  pilotage:['Independent FX, economic result, comparative aggregate, customer cash and non-KMF sales amounts remain NOT_PROVEN.'],
};
const report={runtime,lot,role:'admin',business_writes:false,results:[],limits:limits[lot]||[],status:'NOT_PROVEN'};
const save=()=>fs.writeFileSync('v44-dashboard-'+lot+'.json',JSON.stringify(report,null,2));
const same=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b),'FACTS_CHANGED_DURING_OBSERVATION');
const rows=async(sql,args=[]) => (await db.query(sql,args)).rows;
const fmt=(n,d=0)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:d}).format(n);
const euro=n=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR',maximumFractionDigits:2}).format(n);
const metric=(a,key)=>{const k=a.find(x=>x.key===key);assert.ok(k&&k.value!=null,'API_METRIC_MISSING_'+key);return Number(k.value);};
const allowed={
 positive:[/^\/api\/admin\/dashboard\/commerce(?:\/market\/[A-Z]{2})?$/, /^\/api\/admin\/entities\/clients(?:\/market\/[A-Z]{2})?$/],
 operations:[/^\/api\/admin\/dashboard\/operations\/market\/[A-Z]{2}$/],
 finance:[/^\/api\/admin\/workspaces\/accounting\/market\/[A-Z]{2}$/, /^\/api\/admin\/dashboard\/finance\/market\/[A-Z]{2}$/, /^\/api\/admin\/workspaces\/pricing\/cost-centers$/],
 pilotage:[/^\/api\/admin\/dashboard\/commerce$/, /^\/api\/admin\/dashboard\/(?:commerce|unified)\/market\/[A-Z]{2}$/],
};
async function version(){const v=await fetch(origin+'/health/version',{signal:AbortSignal.timeout(10000)});assert.equal(v.status,200);assert.equal((await v.json()).commit,runtime,'STAGING_SHA');}
async function check(name,scope,fn){
 const result={name,scope,verdict:'NOT_PROVEN'};report.results.push(result);
 try{await fn(result);result.verdict='PASS';}catch(e){result.verdict='FAIL';result.reason=String(e.message).slice(0,240);}
 save();
}
function np(name,scope,reason){report.results.push({name,scope,reason,verdict:'NOT_PROVEN'});save();}
async function get(ctx,path){
 const u=new URL(path,origin);assert.ok(allowed[lot].some(re=>re.test(u.pathname)),'API_NOT_ALLOWLISTED');
 const res=await ctx.request.get(path);assert.equal(res.status(),200,'API_HTTP_'+u.pathname);return res.json();
}
async function open(page,domain,label,dest){
 await page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:domain,exact:true}).click();
 await page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:label,exact:true}).click();
 const selector='[data-v44-workspace="'+dest+'"] iframe';
 await page.locator(selector).waitFor({state:'visible'});
 return page.frameLocator(selector);
}
async function waitDom(page,dest,selector,expected,scope){
 await page.waitForFunction(({dest,selector,expected,scope})=>{
  const doc=document.querySelector('[data-v44-workspace="'+dest+'"] iframe')?.contentDocument;
  if(!doc)return false;
  if(scope&&doc.querySelector('#main')?.dataset.compactMarket!==scope)return false;
  const e=doc.querySelector(selector);return e?.getClientRects().length>0&&e.textContent.trim()===expected;
 },{dest,selector,expected,scope},{timeout:20000});
}
async function switchLocal(frame,code){
 const selector=frame.locator('#market');
 if(await selector.count()&&await selector.inputValue()!==code)await selector.selectOption(code);
}
async function waitScope(page,dest,code){
 await page.waitForFunction(({dest,code})=>document.querySelector('[data-v44-workspace="'+dest+'"] iframe')?.contentDocument?.querySelector('#main')?.dataset.compactMarket===code,{dest,code},{timeout:20000});
}
const card=key=>'[data-km-metric="'+key+'"] .value';
async function operations(ctx,page,scopes){
 const frame=await open(page,'Opérations','Supervision des opérations','ops');
 for(const code of scopes){
  const read=async()=>({
    orders:await rows("SELECT o.id,o.status,o.payment_status FROM orders o JOIN markets m ON m.id=o.market_id WHERE m.code=$1 AND o.simulation_scope IS NULL ORDER BY o.id",[code]),
    parcels:await rows("SELECT p.id,p.status FROM parcels p JOIN orders o ON o.id=p.order_id JOIN markets m ON m.id=o.market_id WHERE m.code=$1 AND o.simulation_scope IS NULL ORDER BY p.id",[code])
  });
  const a=await read();
  let payload;
  try {payload=await get(ctx,'/api/admin/dashboard/operations/market/'+code);await frame.locator('[data-km-metric="active"]').waitFor();await switchLocal(frame,code);await waitScope(page,'ops',code);}
  catch(e){await check('operations_surface',code,()=>{throw e;});continue;}
  const values=[
   ['active',a.orders.filter(o=>['confirmed','ordered','preparation','shipped','in_transit','available'].includes(o.status)).length,()=>payload.control_chain.population.total],
   ['transit',a.parcels.filter(p=>['shipped','in_transit','arrived'].includes(p.status)).length,()=>metric(payload.kpis,'colis_transit')],
   ['available',a.parcels.filter(p=>p.status==='available').length,()=>metric(payload.kpis,'disponibles_relais')],
   ['pendingCash',a.orders.filter(o=>o.payment_status==='pending'&&!['cancelled','collected','refunded'].includes(o.status)).length,()=>payload.work_queues.pending_cash_total],
  ];
  for(const [key,expected,api] of values)await check('ops.'+key,code,async out=>{
   out.postgresql=expected;out.api=api();assert.equal(out.api,expected);
   await waitDom(page,'ops',card(key),String(expected),code);out.v44=expected;
   same(await read(),a);
  });
 }
}
async function finance(ctx,page,scopes){
 const frame=await open(page,'Gestion','Finance & comptabilité','cash');
 for(const code of scopes){
  await check('finance.final_controlled',code,async out=>{
   await frame.locator('[data-tab="Garde cash"]').first().waitFor();
   await switchLocal(frame,code);await waitScope(page,'cash',code);
   const p=await get(ctx,'/api/admin/workspaces/accounting/market/'+code);
   assert.equal(p.scope.code,code);assert.ok(p.filters?.from&&p.filters?.to,'FINANCE_WINDOW');
   const raw=()=>rows("SELECT r.id,r.kind,r.amount_kmf::text AS amount,t.kind AS original_kind FROM cash_custody_receipts r JOIN cash_deposits d ON d.id=r.deposit_id JOIN markets m ON m.id=d.market_id LEFT JOIN cash_custody_receipts t ON t.id=r.reverses_id WHERE m.code=$1 AND d.movement_kind='FINAL' AND r.created_at::date BETWEEN $2::date AND $3::date ORDER BY r.id",[code,p.filters.from,p.filters.to]);
   const facts=await raw();const cents=x=>{assert.match(x,/^\d+(?:\.\d{1,2})?$/);const [whole,frac='']=x.split('.');return BigInt(whole)*100n+BigInt(frac.padEnd(2,'0'));};
   const expected=Number(facts.filter(r=>(r.original_kind||r.kind)==='CONTROL').reduce((n,r)=>n+(r.kind==='REVERSAL'?-1n:1n)*cents(r.amount),0n))/100;
   out.postgresql=expected;out.source_rows=facts.length;out.api=p.summary.closed_kmf;out.period=p.filters;assert.equal(out.api,expected);
   await frame.locator('.tabs [data-tab="Garde cash"]').click();
   await page.waitForFunction(({code,wanted})=>{
    const d=document.querySelector('[data-v44-workspace="cash"] iframe')?.contentDocument;
    return d?.querySelector('#main')?.dataset.compactMarket===code&&[...d.querySelectorAll('.mini')].some(e=>e.querySelector('small')?.textContent.trim()==='Réception finale contrôlée'&&e.querySelector('strong')?.textContent.trim()===wanted&&e.getClientRects().length>0);
   },{code,wanted:fmt(expected,2)+' KMF'},{timeout:20000});
   out.v44=expected;same(await raw(),facts);
  });
 }
 const eco=await open(page,'Gestion','Prix & économie','eco');
 await check('eco.group_budget_by_center','GROUP',async out=>{
  // The select exists in the static HTML before capabilities and cost centers
  // are loaded. Wait for the real, authorized default; never force the value.
  await page.waitForFunction(()=>{
   const d=document.querySelector('[data-v44-workspace="eco"] iframe')?.contentDocument;
   const scope=d?.querySelector('#scope'),period=d?.querySelector('#period');
   return scope?.value==='GROUP'&&[...scope.options].some(o=>o.value==='GROUP'&&!o.disabled)
    &&/^\d{4}-\d{2}-01$/.test(period?.value||'')
    &&Boolean(d.querySelector('#tabs [data-act="tab:Centres de coûts"]'));
  },null,{timeout:20000}).catch(async e=>{
   out.initialization=await page.evaluate(()=>{
    const d=document.querySelector('[data-v44-workspace="eco"] iframe')?.contentDocument;
    return {scope:d?.querySelector('#scope')?.value||null,period:d?.querySelector('#period')?.value||null,
     options:[...(d?.querySelector('#scope')?.options||[])].map(o=>o.value),
     denied:Boolean(d?.querySelector('[data-v43-denied]')),
     heading:d?.querySelector('main h2')?.textContent?.trim()||null};
   });
   throw new Error('ECO_GROUP_NOT_READY: '+e.message);
  });
  assert.equal(await eco.locator('#scope').inputValue(),'GROUP','ECO_GROUP_NOT_SELECTED');
  const period=await eco.locator('#period').inputValue();assert.match(period,/^\d{4}-\d{2}-01$/);
  const read=()=>rows("SELECT c.code,c.label,p.id AS post_id,b.amount_eur::text AS budget FROM economic_cost_centers c LEFT JOIN economic_cost_posts p ON p.center_id=c.id LEFT JOIN LATERAL (SELECT amount_eur FROM economic_cost_budget_revisions WHERE post_id=p.id AND period_start=$1::date ORDER BY revision DESC LIMIT 1) b ON true WHERE c.market_id IS NULL ORDER BY c.code,p.id",[period]);
  const facts=await read();const model=await get(ctx,'/api/admin/workspaces/pricing/cost-centers?periodStart='+period);
  assert.equal(model.scope,'GROUP');assert.equal(model.periodStart,period);
  const codes=['PUR','LOG','MKT','SAL','SAV','STR'];
  assert.deepEqual(model.centers.map(c=>c.code).sort(),[...new Set(facts.map(f=>f.code))].sort());
  await eco.locator('#tabs [data-act="tab:Centres de coûts"]').click();
  out.centers=[];
  for(const code of codes){
   const f=facts.filter(x=>x.code===code),center=model.centers.find(x=>x.code===code);
   const values=f.map(x=>x.budget).filter(x=>x!==null);let expected=null;
   if(values.length){assert.ok(values.every(x=>/^\d+\.\d{2}$/.test(x)),'BUDGET_FORMAT');expected=Number(values.reduce((sum,v)=>sum+BigInt(v.replace('.','')),0n))/100;}
   const api=center?.budgetSummary?.recordedEur==null?null:Number(center.budgetSummary.recordedEur);assert.equal(api,expected);
   const item=eco.locator('article.center').filter({has:eco.locator('[data-act="center:'+code+'"]')});
   await item.waitFor();
   const label=item.locator('.sub').filter({hasText:'Budget'}).locator('span').filter({hasText:'Budget'}).locator('b');
   const actual=(await label.innerText()).trim();
   assert.equal(actual,expected===null?'Non projeté':euro(expected),'ECO_BUDGET_DOM_'+code);
   out.centers.push({code,postgresql:expected,api,v44:actual,provisioned:Boolean(center),budget_rows:values.length});
  }
  same(await read(),facts);out.period=period;
 });
}
async function pilotage(ctx,page,scopes){
 const commerce=await open(page,'Pilotage','Commerce','commerce');
 for(const code of scopes){
  await check('commerce.orders_buyers_sales',code,async out=>{
   const p=await get(ctx,'/api/admin/dashboard/commerce/market/'+code+'?period=30');
   assert.equal(p.scope.market.code,code);assert.equal(p.period,30);
   const w=p.period_definition;assert.ok(w?.from&&w?.to,'COMMERCE_WINDOW');
   const raw=()=>rows("SELECT o.id,o.user_id,o.status,o.payment_status,o.total_kmf::text AS total,o.wallet_applied_kmf::text AS wallet FROM orders o JOIN markets m ON m.id=o.market_id WHERE m.code=$1 AND o.simulation_scope IS NULL AND o.created_at >= $2::timestamptz AND o.created_at <= $3::timestamptz ORDER BY o.id",[code,w.from,w.to]);
   const facts=await raw(),paid=facts.filter(o=>o.payment_status==='paid'&&!['cancelled','refunded'].includes(o.status));
   const expected={orders:facts.length,buyers:new Set(paid.map(o=>o.user_id).filter(Boolean)).size,paid:Math.round(paid.reduce((sum,o)=>sum+Number(o.total)+Number(o.wallet||0),0))};
   out.postgresql=expected;out.period=w;
   const api={orders:metric(p.kpis,'cmds_creees'),buyers:p.buyer_cohort.paid_buyers};
   assert.equal(api.orders,expected.orders);assert.equal(api.buyers,expected.buyers);
   await commerce.locator('[data-km-metric="orders"]').waitFor();
   const local=commerce.locator('#market');if(await local.count()&&await local.isVisible())await switchLocal(commerce,code);else await page.locator('#market').selectOption(code);
   await waitDom(page,'commerce',card('orders'),String(expected.orders),code);
   await waitDom(page,'commerce',card('buyers'),String(expected.buyers),code);
   out.api=api;out.v44={orders:expected.orders,buyers:expected.buyers};
   if(code==='KM'){api.paid=metric(p.kpis,'ca_encaisse');assert.equal(api.paid,expected.paid);await waitDom(page,'commerce',card('paid'),fmt(expected.paid)+' KMF',code);out.v44.paid=expected.paid;}
   else out.fx='NOT_PROVEN';
   same(await raw(),facts);
  });
 }
 const pilot=await open(page,'Pilotage','Pilotage','pilot');
 for(const code of scopes){
  await check('pilot.critical_alerts',code,async out=>{
   const raw=()=>rows("SELECT s.id,s.severity,s.status,s.entity_type,s.entity_id::text AS entity_id FROM signals s JOIN markets m ON m.id=s.market_id WHERE m.code=$1 ORDER BY s.id",[code]);
   const excluded=async()=>({
    orders:(await rows("SELECT id::text AS id FROM orders WHERE simulation_scope IS NOT NULL ORDER BY id")).map(x=>x.id),
    parcels:(await rows("SELECT p.id::text AS id FROM parcels p JOIN orders o ON o.id=p.order_id WHERE o.simulation_scope IS NOT NULL ORDER BY p.id")).map(x=>x.id)
   });
   const a=await raw(),x=await excluded(),orders=new Set(x.orders),parcels=new Set(x.parcels);
   const expected=a.filter(s=>['critical','urgent'].includes(s.severity)&&['open','acknowledged'].includes(s.status)&&!(s.entity_type==='order'&&orders.has(s.entity_id))&&!(s.entity_type==='parcel'&&parcels.has(s.entity_id))).length;
   const p=await get(ctx,'/api/admin/dashboard/unified/market/'+code+'?period=30');assert.equal(p.scope.market.code,code);
   out.postgresql=expected;out.api=metric(p.kpis_global,'alertes_critiques');assert.equal(out.api,expected);
   const local=pilot.locator('#market');if(await local.count()&&await local.isVisible())await switchLocal(pilot,code);else await page.locator('#market').selectOption(code);
   await waitDom(page,'pilot',card('alerts'),String(expected),code);out.v44=expected;
   same(await raw(),a);same(await excluded(),x);
  });
 }
}
async function positive(ctx,page,scopes){
 assert.deepEqual(scopes.slice().sort(),['CG','CM','KM'],'ALL_THREE_MARKETS_REQUIRED');
 const names=['A','B','C','D','E'].map(x=>'V44 Recette '+x);
 const refs=['KM-TE01-AW201','KM-TE01-AW202','CM-EX01-AED01','CM-EX01-BWP01','CG-BR01-AJX01','CG-BR01-BAY01'];
 const cohort=()=>rows("SELECT o.reference,m.code AS market,o.payment_status::text AS payment_status,o.simulation_scope,o.total_kmf::text AS total,u.full_name AS name FROM orders o JOIN users u ON u.id=o.user_id JOIN markets m ON m.id=o.market_id WHERE o.reference=ANY($1::text[]) ORDER BY o.reference",[refs]);
 const baseline=await cohort();assert.equal(baseline.length,6);assert.ok(baseline.every(x=>x.simulation_scope===null&&names.includes(x.name)));assert.equal(baseline.filter(x=>x.payment_status==='paid').length,5);assert.equal(baseline.find(x=>x.reference===refs[5]).payment_status,'pending');
 const fx=()=>rows("SELECT currency,eur_rate::text AS rate FROM currency_parities WHERE currency IN ('KMF','XAF') ORDER BY currency");
 const rates=await fx();assert.equal(rates.length,2);assert.ok(rates.every(x=>Number(x.rate)>0));
 report.parities=rates;report.source_run='47776948528';
 const commerce=await open(page,'Pilotage','Commerce','commerce');
 for(const code of ['ALL',...scopes]){
  await check('positive.commerce',code,async out=>{
   const p=await get(ctx,'/api/admin/dashboard/commerce'+(code==='ALL'?'':'/market/'+code)+'?period=30');
   const w=p.period_definition;assert.ok(w?.from&&w?.to,'COMMERCE_WINDOW');
   const raw=()=>rows("SELECT o.id,o.user_id,o.status::text,o.payment_status::text,o.total_kmf::text AS total,o.wallet_applied_kmf::text AS wallet FROM orders o JOIN markets m ON m.id=o.market_id WHERE ($1='ALL' OR m.code=$1) AND o.simulation_scope IS NULL AND o.created_at >= $2::timestamptz AND o.created_at <= $3::timestamptz ORDER BY o.id",[code,w.from,w.to]);
   const facts=await raw(),paid=facts.filter(o=>o.payment_status==='paid'&&!['cancelled','refunded'].includes(o.status));
   const buyers=new Map();for(const o of paid)if(o.user_id)buyers.set(o.user_id,(buyers.get(o.user_id)||0)+1);
   const sales=paid.reduce((sum,o)=>sum+Number(o.total)+Number(o.wallet||0),0);
   const basket=paid.length?Math.round(sales/paid.length):null;
   const c=code==='ALL'?{currency:'EUR',minor_unit:2}:(await rows('SELECT currency,minor_unit FROM markets WHERE code=$1',[code]))[0];
   assert.ok(c&&['KMF','XAF','EUR'].includes(c.currency));
   const unitRate=ccy=>ccy==='EUR'?'1':rates.find(x=>x.currency===ccy)?.rate;
   // Independent PostgreSQL numeric oracle: pivot EUR, then round in destination minor units.
   const convert=async value=>value===null?null:code==='KM'?value:Number((await rows('SELECT round($1::numeric / $2::numeric * $3::numeric,$4::int)::text AS amount',[value,unitRate('KMF'),unitRate(c.currency),c.minor_unit]))[0].amount);
   const expected={orders:facts.length,paid_orders:paid.length,buyers:buyers.size,repeat:[...buyers.values()].filter(n=>n>=2).length,unidentified:paid.filter(o=>!o.user_id).length,sales_kmf:sales,basket_kmf:basket,sales:await convert(sales),basket:await convert(basket),currency:c.currency};
   assert.ok(sales>0&&paid.length>0,'NON_POSITIVE_POPULATION');
   const ca=p.kpis.find(k=>k.key==='ca_encaisse'),avg=p.kpis.find(k=>k.key==='panier_moyen');
   const api={orders:metric(p.kpis,'cmds_creees'),paid_orders:p.buyer_cohort.paid_orders,buyers:p.buyer_cohort.paid_buyers,repeat:p.buyer_cohort.repeat_paid_buyers,unidentified:p.buyer_cohort.unidentified_paid_orders,sales:ca.value,basket:avg.value,currency:ca.unit};
   out.postgresql=expected;out.api=api;out.period=w;
   for(const k of Object.keys(api))assert.equal(api[k],expected[k],'COMMERCE_'+code+'_'+k);
   assert.equal(avg.unit,c.currency);
   if(code!=='ALL'){
    await commerce.locator('[data-km-metric="orders"]').waitFor();
    const local=commerce.locator('#market');if(await local.count()&&await local.isVisible())await switchLocal(commerce,code);else await page.locator('#market').selectOption(code);
    await waitDom(page,'commerce',card('orders'),String(expected.orders),code);
    await waitDom(page,'commerce',card('buyers'),String(expected.buyers),code);
    await waitDom(page,'commerce',card('paid'),fmt(expected.sales)+' '+c.currency,code);
    const details=commerce.locator('#other-actions details');await details.waitFor({state:'attached'});
    if(!(await details.getAttribute('open')!==null))await details.locator('summary').click();
    const basketCell=details.locator('tr').filter({hasText:'Panier moyen des ventes payées'}).locator('td').last();
    assert.equal((await basketCell.innerText()).trim(),String(expected.basket)+' '+c.currency);
    out.v44={orders:expected.orders,buyers:expected.buyers,sales:expected.sales,basket:expected.basket,currency:c.currency};
   }else out.v44='NOT_PROVEN_NO_GROUP_COMMERCE_CARD';
   same(await raw(),facts);same(await fx(),rates);
  });
 }
 // Client index: search the exact known fictional cohort, not the general customer base.
 await check('positive.client_index','ALL',async out=>{
  const raw=()=>rows("SELECT u.full_name AS name,COUNT(*)::int AS orders_total FROM orders o JOIN users u ON u.id=o.user_id WHERE o.simulation_scope IS NULL AND u.full_name=ANY($1::text[]) GROUP BY u.id,u.full_name ORDER BY u.full_name",[names]);
  const facts=await raw();assert.deepEqual(facts.map(x=>x.name),names);assert.deepEqual(facts.map(x=>x.orders_total),[2,1,1,1,1]);
  const p=await get(ctx,'/api/admin/entities/clients?page=1&search='+encodeURIComponent('V44 Recette'));
  const api=p.clients.map(x=>({name:x.name,orders_total:x.orders_total})).sort((a,b)=>a.name.localeCompare(b.name));
  out.postgresql=facts;out.api=api;assert.deepEqual(api,facts);assert.equal(p.pagination.total,5);
  const shellMarket=page.locator('#market');await shellMarket.selectOption('ALL');assert.equal(await shellMarket.inputValue(),'ALL');
  const domainNav=page.getByRole('navigation',{name:'Domaines'}),subNav=page.getByRole('navigation',{name:'Rubriques du domaine'});
  let found=false;for(const label of await domainNav.getByRole('button').allTextContents()){
   if(!label.trim())continue;await domainNav.getByRole('button',{name:label.trim(),exact:true}).click();
   const target=subNav.getByRole('button',{name:'Clients',exact:true});if(await target.count()&&await target.isVisible()){await target.click();found=true;break;}
  }
  assert.ok(found,'CLIENTS_NAVIGATION_NOT_FOUND');
  const f=page.frameLocator('[data-v44-workspace="clients"] iframe');
  const input=f.locator('#list-search');await input.waitFor({state:'visible'});await input.fill('V44 Recette');
  await f.locator('#match-count').filter({hasText:'5 dossier(s) affiché(s)'}).waitFor({state:'visible',timeout:20000});
  const namesDom=await f.locator('[data-record-results] tbody tr td:first-child').allTextContents();
  assert.deepEqual(namesDom.slice().sort(),names);out.v44=namesDom.slice().sort();same(await raw(),facts);
 });
 same(await cohort(),baseline);
}

async function main(){
 assert.ok(allowed[lot],'UNKNOWN_LOT');assert.equal(process.env.STAGING_BASE_URL,origin);
 if(diagnostic){report.status='NOT_REQUESTED_EXISTING_PROOFS_RETAINED';report.source_run='47861228448';report.limits=['Cash diagnostic only. No dashboard verdict or reader replay in this run.'];save();return;}
 assert.ok((await confirmTarget({db})).confirmed,'STAGING_IDENTITY');
 assert.equal((await rows('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 await version();const browser=await chromium.launch();
 try{
  const ctx=await browser.newContext({baseURL:origin,viewport:{width:1440,height:900}});
  const login=await ctx.request.post('/api/auth/login',{data:{email:process.env.E2E_ADMIN_EMAIL,password:process.env.E2E_ADMIN_PASSWORD},headers:{Origin:origin}});assert.equal(login.status(),200,'LOGIN');
  const session=await ctx.request.get('/api/market-delegation/session/capabilities');assert.equal(session.status(),200);
  const caps=await session.json();assert.equal(caps.role,'admin');assert.equal(caps.central,true);
  const scopes=['KM','CM','CG'].filter(code=>caps.markets.some(m=>m.market_code===code));
  for(const code of ['KM','CM','CG'])if(!scopes.includes(code))np('market_authorization',code,'Missing market');
  assert.ok(scopes.length);
  await ctx.route('**/*',route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin!==origin||!['GET','HEAD','OPTIONS'].includes(req.method()))return route.abort();
   if(u.pathname.startsWith('/api/')&&!['/api/auth/me','/api/market-delegation/session/capabilities'].includes(u.pathname)&&!allowed[lot].some(re=>re.test(u.pathname)))return route.abort();
   return route.continue();
  });
  const page=await ctx.newPage();const response=await page.goto('/admin');assert.equal(response.headers()['x-admin-generation'],'v44-r0');
  await page.getByRole('navigation',{name:'Domaines'}).waitFor();
  await ({operations,finance,pilotage,positive}[lot])(ctx,page,scopes);
  await version();
  report.status=report.results.length&&report.results.every(x=>x.verdict==='PASS')?'PASS_OBSERVED_CHECKS_ONLY':'FAIL_OR_NOT_PROVEN';
  if(report.status!=='PASS_OBSERVED_CHECKS_ONLY')process.exitCode=1;
 }finally{await browser.close();}
}
main().catch(e=>{report.status='FAIL_OR_NOT_PROVEN';report.reason=String(e.message).slice(0,240);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
