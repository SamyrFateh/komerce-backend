'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{createRequire}=require('node:module');
const env=process.env,root=env.KOMERCE_RECIPE_RUNTIME,cli=require('./recipe-cli.js');
const BASE='http://127.0.0.1:3917',CODES=['KM','CM','CG'],SHA='efd5d4f298b4ef7593257208ce7e62ecbb631896',FP='f107c254bc3f57ba1c07e2eb';
const report={mode:'P15BIS_DELTA_READONLY',certified:false,businessWrites:null,checkpointWrites:0,simulationPosts:0,authenticationPosts:0,rows:[],blocked:[],limits:['Qualification des lectures, formulaires mockés et simulations non persistantes; pas de writer réel.','Les actions de gestion restantes doivent être qualifiées sur une fixture locale isolée.','Les hachages couvrent les tables métier listées; sessions et logs techniques exclus.']};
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
  await fn({get});
 }finally{await ctx.close();}
}

const PERIOD='2026-12-01',expected=['CENTRAL_GROUP_COST_CENTERS',...CODES.map(c=>c+'_CENTRES_DETAIL')];
const priorPath=path.join(env.KOMERCE_RECIPE_CACHE||'','p15-dry-run-pOShvI','report.json');
let previous,oldHash;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const diff=(a,b)=>[...new Set([...Object.keys(a||{}),...Object.keys(b||{})])].filter(k=>JSON.stringify(a?.[k])!==JSON.stringify(b?.[k]));
async function readCenters(get,market){
 const suffix=(market?'/market/'+market:'')+'/cost-centers?periodStart='+PERIOD;
 const r=await get(pbase+suffix),m=r.body;
 if(r.status!==200){row('READONLY',market?market+'_CENTRES_DETAIL':expected[0],false,{http:r.status,reason:typeof m?.code==='string'&&/^[a-zA-Z0-9_]{1,100}$/.test(m.code)?m.code:'P15_COST_HTTP'});return;}
 const name=market?market+'_CENTRES_DETAIL':expected[0];
 const valid=m?.scope===(market?'MARKET':'GROUP')&&m.marketCode===market&&m.periodStart===PERIOD&&['centers','families','posts','resources'].every(k=>Array.isArray(m[k]));
 if(!valid){row('READONLY',name,false,{http:200,reason:'P15_COST_SCOPE',scope:typeof m?.scope==='string'?m.scope:null,marketCode:m?.marketCode??null,periodStart:m?.periodStart??null,arrayFields:['centers','families','posts','resources'].filter(k=>Array.isArray(m?.[k]))});return;}
 const o=m.activity?.purchaseTransportObservation;
 row('READONLY',name,true,{http:200,scope:m.scope,marketCode:m.marketCode,periodStart:m.periodStart,centres:m.centers.length,families:m.families.length,posts:m.posts.length,resources:m.resources.length,coefficient:o?.coefficient??null,observations:o?.observations??null,decisionnel:o?.decisional??null,coverage:m.profitability?.periodDecisionEvidence?.status??null});
}
async function main(){
 await target();const {Client}=req()('pg'),{chromium}=req()('playwright');const vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');
 const raw=fs.readFileSync(priorPath);oldHash=hash(raw);previous=JSON.parse(raw);
 check(previous.verdict==='P15_DRY_RUN_NOT_PROVEN'&&previous.sha===SHA&&previous.fingerprint===FP&&previous.businessWrites===0&&previous.checkpointWrites===0&&previous.simulationPosts===6&&previous.blocked?.length===0&&previous.certified===false,'P15_PRIOR_DRIFT');
 check(previous.rows?.length===82&&previous.rows.filter(x=>x.pass===true).length===78&&new Set(previous.rows.map(r=>r.name)).size===82&&previous.rows.filter(x=>x.pass===false).length===4&&expected.every(n=>previous.rows.some(x=>x.name===n&&x.pass===false&&x.mode==='READONLY')),'P15_PRIOR_ROWS_DRIFT');
 check(Object.keys(previous.snapshotBefore||{}).length>10&&Object.keys(previous.snapshotAfter||{}).length>10&&diff(previous.snapshotBefore,previous.snapshotAfter).length===0,'P15_PRIOR_PG_DRIFT');
 dir=fs.mkdtempSync(path.join(env.KOMERCE_RECIPE_CACHE,'p15bis-centers-delta-'));report.sha=SHA;report.fingerprint=FP;report.periodStart=PERIOD;report.prior={path:priorPath,sha256:oldHash,retained:78,total:82,simulationPosts:6};
 db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,options:'-c default_transaction_read_only=on',statement_timeout:20000});await db.connect();const {rows:[ro]}=await db.query("SELECT current_setting('transaction_read_only') AS ro");check(ro.ro==='on','P15_PG_NOT_READONLY');
 before=await snapshot();report.snapshotBefore=before;const drift=diff(previous.snapshotAfter,before);report.priorSnapshotDrift=drift;save();check(drift.length===0,'P15_PRIOR_SNAPSHOT_CHANGED');
 console.log('[ACQUIS] P15 78/82 - rapport et empreintes PG relus - seuls les quatre GET centres seront repris');
 const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|COMSPEC|PATHEXT|SystemDrive|USERNAME|HOMEDRIVE|HOMEPATH|ProgramData)$/i.test(k)));
 browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:false,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
 const {rows:admins}=await db.query("SELECT id,email,role FROM users WHERE role='admin' AND email=ANY($1::text[]) ORDER BY (email='admin@komerce.km') DESC,email",[Object.keys(vault)]);
 try{check(admins.length,'P15_CENTRAL_TEST_ACCOUNT_MISSING');await session({...admins[0],password:vault[admins[0].email].password},async({get})=>readCenters(get,null));}catch(e){row('READONLY',expected[0],false,{reason:reason(e)});}
 const {rows}=await db.query("SELECT DISTINCT u.id,u.email,u.role,m.code FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN assignment_memberships am ON am.user_id=u.id AND am.status='ACTIVE' JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' JOIN markets m ON m.id=a.market_id WHERE u.role='market_operator' AND u.email=ANY($1::text[]) ORDER BY u.email,m.code",[Object.keys(vault)]);
 const accounts=new Map();for(const r of rows){if(!accounts.has(r.id))accounts.set(r.id,{...r,markets:[]});accounts.get(r.id).markets.push(r.code);}
 for(const c of CODES)try{const actor=[...accounts.values()].find(x=>x.markets.length===1&&x.markets[0]===c);check(actor,'P15_MONOMARKET_TEST_ACCOUNT_MISSING');await session({...actor,password:vault[actor.email].password},async({get})=>{const caps=await get('/api/market-delegation/session/capabilities');check(caps.status===200&&caps.body?.role==='market_operator'&&caps.body.markets?.length===1&&caps.body.markets[0].market_code===c&&capsOf(caps.body,c).includes('pricing.read'),'P15_SESSION_SCOPE');await readCenters(get,c);});}catch(e){row('READONLY',c+'_CENTRES_DETAIL',false,{reason:reason(e)});}
 await target();
}
main().catch(e=>{row('PREFLIGHT','P15BIS_RUNTIME',false,{reason:reason(e)});process.exitCode=1;}).finally(async()=>{
 if(browser)await browser.close().catch(()=>{});
 if(db&&before)try{const after=await snapshot();report.snapshotAfter=after;const drift=diff(before,after);report.businessWrites=drift.length?null:0;row('PG','DELTA_SNAPSHOT_UNCHANGED',!drift.length,{drift,tables:Object.keys(before).length});}catch(e){row('PG','DELTA_SNAPSHOT_UNCHANGED',false,{reason:reason(e)});}
 if(db)await db.end().catch(()=>{});
 let priorIntact=false;try{priorIntact=!!oldHash&&hash(fs.readFileSync(priorPath))===oldHash;}catch(e){}
 const recovered=expected.filter(n=>report.rows.some(x=>x.name===n&&x.pass===true)).length;
 const ok=priorIntact&&report.rows.length===5&&report.rows.every(x=>x.pass)&&report.blocked.length===0&&report.businessWrites===0&&report.simulationPosts===0&&recovered===4&&report.priorSnapshotDrift?.length===0;
 report.priorIntact=priorIntact;report.verdict=ok?'P15_DRY_RUN_TARGETED_PASS':'P15_DRY_RUN_NOT_PROVEN';report.retained=report.priorSnapshotDrift?.length===0&&priorIntact?78:0;report.recovered=recovered;report.consolidatedPassed=report.retained+recovered;report.consolidatedTotal=82;save();
 console.log(JSON.stringify({verdict:report.verdict,retained:report.retained,recovered,passed:report.consolidatedPassed,total:82,delta:report.rows,blocked:report.blocked,businessWrites:report.businessWrites,checkpointWrites:0,simulationPosts:0,certified:false,priorIntact,report:dir&&path.join(dir,'report.json')},null,2));if(!ok)process.exitCode=1;
});
