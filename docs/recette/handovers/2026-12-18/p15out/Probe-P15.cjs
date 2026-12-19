'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const env=process.env,root=env.KOMERCE_RECIPE_RUNTIME,cli=require('./recipe-cli.js');
const BASE='http://127.0.0.1:3917',CODES=['KM','CM','CG'],SHA='efd5d4f298b4ef7593257208ce7e62ecbb631896',FP='f107c254bc3f57ba1c07e2eb';
const report={mode:'P15_SOURCE_RENDER_NATIVE_DRY_RUN',certified:false,businessWrites:null,checkpointWrites:0,simulationPosts:0,authenticationPosts:0,rows:[],blocked:[],limits:['Qualification des lectures, formulaires mockés et simulations non persistantes; pas de writer réel.','Les actions de gestion restantes doivent être qualifiées sur une fixture locale isolée.','Les hachages couvrent les tables métier listées; sessions et logs techniques exclus.']};
let dir,db,browser,before;
const check=(x,c)=>{if(!x)throw Error(c);};
const save=()=>{if(dir)fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));};
function row(mode,name,pass,details={}){report.rows.push({mode,name,pass,...details});console.log('['+(pass?'PASS':'FAIL')+' '+mode+'] '+name+(pass?'':' '+(details.reason||'')));save();}
const reason=e=>/^P15_[A-Z0-9_]+$/.test(e.message)?e.message:e.name==='TimeoutError'?'P15_UI_TIMEOUT':'P15_CHECK_FAILED';
async function test(mode,name,fn){try{row(mode,name,true,await fn()||{});}catch(e){row(mode,name,false,{reason:reason(e)});}}
async function target(){const t=await cli.status();check(t.target_confirmed&&t.environment==='LOCAL_TEST_ONLY'&&t.sha===SHA&&t.db_fingerprint===FP,'P15_TARGET_DRIFT');return t;}
const req=()=>createRequire(path.join(root,'package.json'));
async function snapshot(){
 const required=['markets','market_operating_assignments','assignment_memberships','economic_cost_centers','economic_cost_families','economic_cost_resources','economic_cost_posts','economic_cost_budget_revisions','economic_cost_commitments','economic_cost_commitment_movements','economic_structure_cost_events','products'];
 const {rows}=await db.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public' ORDER BY tablename");
 const names=rows.map(x=>x.tablename).filter(n=>/^(economic_|market_|membership_capabilities$|assignment_memberships$|markets$|pricing_|product_market_|product_prices$|cost_components$|cost_benchmarks$|charges$|risk_provisions$|products$|relais$|providers$|partners$|settlements$|payment_accounts$|orders$|order_items$|parcels$|shipments$)/.test(n));
 check(required.every(n=>names.includes(n)),'P15_REQUIRED_PG_TABLE_MISSING');
 const result={};await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{for(const n of names){check(/^[a-z0-9_]+$/.test(n),'P15_TABLE_NAME');const {rows:[r]}=await db.query('SELECT count(*)::text AS count,md5(coalesce(string_agg(h,\',\' ORDER BY h),\'\')) AS hash FROM (SELECT md5(to_jsonb(t)::text) AS h FROM public."'+n+'" t) x');result[n]=r;}await db.query('COMMIT');}
 catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}return result;
}
const pbase='/api/admin/workspaces/pricing',mbase='/api/admin/markets',dbase='/api/market-delegation/markets/';
const scope=(j,c)=>j?.market?.code===c||j?.market_code===c||j?.scope?.market_code===c||j?.marketCode===c;
const capsOf=(j,c)=>j.markets.find(x=>x.market_code===c)?.capabilities||[];
async function session(actor,fn){
 const ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
 try{
  // API login only. No UI-generated mutation can pass the route guard.
  await ctx.route('**/*',r=>{const q=r.request(),u=new URL(q.url());if(u.origin!==BASE)return r.abort();if(['GET','HEAD','OPTIONS'].includes(q.method())&&u.pathname!=='/api/admin/economic/executive'&&!/\/labels\/.*\/print$/.test(u.pathname))return r.continue();report.blocked.push({method:q.method(),path:u.pathname});return r.abort();});
  const auth=await ctx.request.post(BASE+'/api/auth/login',{data:{email:actor.email,password:actor.password},headers:{Origin:BASE},maxRedirects:0,timeout:15000});report.authenticationPosts++;check(auth.status()===200,'P15_LOGIN_FAILED');
  const get=async p=>{check(p.startsWith('/api/')&&!p.startsWith('//')&&p!=='/api/admin/economic/executive'&&!/\/labels\/.*\/print$/.test(p),'P15_GET_PATH');const r=await ctx.request.get(BASE+p,{maxRedirects:0,timeout:30000});return {status:r.status(),body:await r.json().catch(()=>null)};};
  const me=await get('/api/auth/me'),u=me.body?.user||me.body;check(me.status===200&&u?.id===actor.id&&u.role===actor.role,'P15_IDENTITY_DRIFT');
  async function simulate(market,input){check(CODES.includes(market)&&typeof input.product_ref==='string'&&input.overrides.length===0,'P15_SIMULATION_SCOPE');const r=await ctx.request.post(BASE+pbase+'/market/'+market+'/simulate-impact',{data:input,headers:{Origin:BASE},maxRedirects:0,timeout:30000});report.simulationPosts++;const j=await r.json().catch(()=>null);check(r.status()===200&&j?.ok===true&&j.action==='simulate_impact'&&j.result?.persisted===false&&j.result.subject?.market_code===market&&j.result.subject?.product_ref===input.product_ref,'P15_SIMULATION_CONTRACT');return j.result;}
  await fn({get,simulate,ctx});
 }finally{await ctx.close();}
}
async function economics({get,simulate},market,canSim){
 const p=pbase+'/market/'+market;let workspace;
 await test('READONLY',market+'_CENTRES_DETAIL',async()=>{const r=await get(p+'/cost-centers');check(r.status===200&&scope(r.body,market)&&r.body.scope==='MARKET'&&['centers','families','posts','resources'].every(k=>Array.isArray(r.body[k])),'P15_COST_SCOPE');const m=r.body,o=m.activity?.purchaseTransportObservation;return {centres:m.centers.length,families:m.families.length,posts:m.posts.length,resources:m.resources.length,coefficient:o?.coefficient??null,observations:o?.observations??null,decisionnel:o?.decisional??null,coverage:m.profitability?.periodDecisionEvidence?.status??null};});
 await test('READONLY',market+'_PRICING_COMPOSANTS',async()=>{const r=await get(p);check(r.status===200&&scope(r.body,market)&&Array.isArray(r.body.cost_components)&&Array.isArray(r.body.simulation_products),'P15_WORKSPACE_SCOPE');workspace=r.body;return {currency:workspace.scope.market_currency,components:workspace.cost_components.length,products:workspace.simulation_products.length};});
 if(canSim) await test('SIMULATION',market+'_PLANCHER_VARIABLE',async()=>{check(workspace,'P15_NO_WORKSPACE');const product=workspace.simulation_products.find(x=>x.product_ref);check(product,'P15_NO_SIMULATION_PRODUCT');const body={product_ref:product.product_ref,cost_kmf:10000,weight_kg:1,volume_m3:0.01,current_price_kmf:30000,channel:'cash_relais',overrides:[]};const a=await simulate(market,body),b=await simulate(market,{...body,cost_kmf:12000});const x=a.baseline.metrics,y=b.baseline.metrics;check(Number.isFinite(x.minimum_safe_price_kmf)&&Number.isFinite(y.minimum_safe_price_kmf)&&y.minimum_safe_price_kmf>x.minimum_safe_price_kmf,'P15_VARIABLE_FLOOR_NOT_PROVEN');check(a.scenario.metrics.minimum_safe_price_kmf===x.minimum_safe_price_kmf&&b.scenario.metrics.minimum_safe_price_kmf===y.minimum_safe_price_kmf,'P15_EMPTY_OVERRIDE_DRIFT');return {hypothesisKmf:[10000,12000],floorKmf:[x.minimum_safe_price_kmf,y.minimum_safe_price_kmf],variableKmf:[x.variable_cost_complete_kmf,y.variable_cost_complete_kmf],persisted:false};});
 else row('SIMULATION',market+'_PLANCHER_VARIABLE',false,{reason:'P15_PRICING_SIMULATE_NOT_GRANTED'});
}
async function main(){
 await target();const {Client}=req()('pg'),{chromium}=req()('playwright');const vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');
 dir=fs.mkdtempSync(path.join(env.KOMERCE_RECIPE_CACHE,'p15-dry-run-'));report.sha=SHA;report.fingerprint=FP;
 db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,options:'-c default_transaction_read_only=on',statement_timeout:20000});await db.connect();const {rows:[ro]}=await db.query("SELECT current_setting('transaction_read_only') AS ro");check(ro.ro==='on','P15_PG_NOT_READONLY');before=await snapshot();report.snapshotBefore=before;save();
 const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|COMSPEC|PATHEXT|SystemDrive|USERNAME|HOMEDRIVE|HOMEPATH|ProgramData)$/i.test(k)));
 browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:false,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
 await require(__P15_MOCK_PATH__).run(browser,root,(n,p,d)=>row('MOCK',n,p,d));
 const {rows:admins}=await db.query("SELECT id,email,role FROM users WHERE role='admin' AND email=ANY($1::text[]) ORDER BY (email='admin@komerce.km') DESC,email",[Object.keys(vault)]);
 if(!admins.length)row('READONLY','CENTRAL_SESSION',false,{reason:'P15_CENTRAL_TEST_ACCOUNT_MISSING'});
 else try{await session({...admins[0],password:vault[admins[0].email].password},async({get,ctx})=>{
  await test('READONLY','CENTRAL_MARKETS',async()=>{const r=await get(mbase);check(r.status===200&&Array.isArray(r.body?.markets)&&CODES.every(c=>r.body.markets.some(x=>x.code===c)),'P15_MARKETS_SCOPE');return {count:r.body.markets.length};});
  await test('READONLY','CENTRAL_AUTHORITY',async()=>{const r=await get(mbase+'/central-authority');check(r.status===200&&r.body&&Array.isArray(r.body.currency_options),'P15_CENTRAL_AUTHORITY');return {currencyOptions:r.body.currency_options.length};});
  await test('READONLY','CENTRAL_GROUP_COST_CENTERS',async()=>{const r=await get(pbase+'/cost-centers');check(r.status===200&&r.body?.scope==='GROUP'&&r.body.marketCode===null&&Array.isArray(r.body.centers),'P15_GROUP_SCOPE');return {centres:r.body.centers.length};});
  for(const c of CODES)for(const route of ['control-plane','exit-readiness','transport-sale-rates'])await test('READONLY','CENTRAL_'+c+'_'+route,async()=>{const r=await get(mbase+'/'+c+'/'+route);check(r.status===200&&r.body&&typeof r.body==='object','P15_CENTRAL_ROUTE');if(route==='control-plane')check(scope(r.body,c),'P15_CENTRAL_MARKET_DRIFT');return {http:r.status,readiness:r.body?.readiness?.ready??r.body?.ready??null};});
  await test('NATIVE','CENTRAL_MARKETS_READER',async()=>{const page=await ctx.newPage();try{const r=await page.goto('/admin#page=markets&market=ALL');check(r?.headers()['x-admin-generation']==='v44-r0','P15_NOT_V44');await page.locator('#v44-r0-curtain').waitFor({state:'detached',timeout:15000});const f=page.locator('[data-v44-workspace="markets"] > iframe');await f.waitFor({state:'visible',timeout:15000});const fr=await (await f.elementHandle()).contentFrame();check(fr,'P15_MARKETS_FRAME');await fr.waitForFunction(()=>document.readyState==='complete'&&!!document.body?.innerText.trim(),null,{timeout:15000});await page.screenshot({path:path.join(dir,'central-markets.png'),animations:'disabled'});return {native:true};}finally{await page.close();}});
 });}catch(e){row('READONLY','CENTRAL_SESSION',false,{reason:reason(e)});}
 const {rows}=await db.query("SELECT DISTINCT u.id,u.email,u.role,m.code FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN assignment_memberships am ON am.user_id=u.id AND am.status='ACTIVE' JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' JOIN markets m ON m.id=a.market_id WHERE u.role='market_operator' AND u.email=ANY($1::text[]) ORDER BY u.email,m.code",[Object.keys(vault)]);
 const accounts=new Map();for(const r of rows){if(!accounts.has(r.id))accounts.set(r.id,{...r,markets:[]});accounts.get(r.id).markets.push(r.code);}
 const contracts=[['team',['team.read']],['network/relais',['network.read']],['network/providers',['network.read','provider.manage']],['config',['market_config.read']],['catalog/exposure',['catalog.read']],['local-offer/services',['catalog.read','local_offer.manage']],['local-offer/physical-offers',['catalog.read','local_offer.manage']],['client-cases/disputes',['client.read','client.case.handle']],['performance',['finance.read']],['cost-statement',['finance.read']],['settlements',['finance.read']],['customs-shipments',['operations.read']],['structure-events',['pricing.read']]];
 for(const c of CODES){
  const actor=[...accounts.values()].find(x=>x.markets.length===1&&x.markets[0]===c);
  if(!actor){row('READONLY',c+'_ACTOR',false,{reason:'P15_MONOMARKET_TEST_ACCOUNT_MISSING'});continue;}
  try{await session({...actor,password:vault[actor.email].password},async(s)=>{
   const caps=await s.get('/api/market-delegation/session/capabilities');check(caps.status===200&&caps.body?.role==='market_operator'&&caps.body.markets?.length===1&&caps.body.markets[0].market_code===c,'P15_SESSION_SCOPE');const cg=capsOf(caps.body,c);
   for(const [suffix,rights] of contracts){const allowed=rights.some(k=>cg.includes(k));await test('READONLY',c+'_'+suffix,async()=>{const r=await s.get(dbase+c+'/'+suffix);check(r.status===(allowed?200:403),'P15_DELEGATED_AUTHORITY');if(allowed)check(scope(r.body,c),'P15_DELEGATED_SCOPE');return {http:r.status,allowed};});}
   // One negative read in a different market; P14 already proved all operations isolation.
   const rival=CODES.find(x=>x!==c);await test('READONLY',c+'_TEAM_RIVAL_REFUSED',async()=>{const r=await s.get(dbase+rival+'/team');check(r.status===403,'P15_CROSS_MARKET_LEAK');return {http:r.status};});
   if(cg.includes('pricing.read'))await economics(s,c,cg.includes('pricing.simulate'));else row('READONLY',c+'_ECONOMIC_ACCESS',false,{reason:'P15_PRICING_READ_NOT_GRANTED'});
  });}catch(e){row('READONLY',c+'_SESSION',false,{reason:reason(e)});}
 }
 await target();
}
main().catch(e=>{row('PREFLIGHT','P15_RUNTIME',false,{reason:reason(e)});process.exitCode=1;}).finally(async()=>{
 if(browser)await browser.close().catch(()=>{});
 if(db&&before){try{const after=await snapshot();report.snapshotAfter=after;const drift=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]));report.businessWrites=drift.length?null:0;row('PG','BUSINESS_SNAPSHOT_UNCHANGED',!drift.length,{drift,tables:Object.keys(before).length});}catch(e){row('PG','BUSINESS_SNAPSHOT_UNCHANGED',false,{reason:reason(e)});}}
 if(db)await db.end().catch(()=>{});
 report.verdict=report.rows.length&&report.rows.every(x=>x.pass)&&report.blocked.length===0&&report.businessWrites===0?'P15_DRY_RUN_TARGETED_PASS':'P15_DRY_RUN_NOT_PROVEN';save();
 console.log(JSON.stringify({verdict:report.verdict,passed:report.rows.filter(x=>x.pass).length,total:report.rows.length,failed:report.rows.filter(x=>!x.pass),blocked:report.blocked,businessWrites:report.businessWrites,checkpointWrites:0,simulationPosts:report.simulationPosts,certified:false,report:dir&&path.join(dir,'report.json'),limits:report.limits},null,2));if(report.verdict!=='P15_DRY_RUN_TARGETED_PASS')process.exitCode=1;
});
