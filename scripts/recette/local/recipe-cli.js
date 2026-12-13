/** @komerce-arch-lite
 * @role g6-local-recipe-preflight
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Read-only local target attestation and canonical scenario planning; never grants execution.
 * @impact-areas recette, safety
 */
'use strict';
const {graphFor,SCENARIO_STAGE_IDS,DIRECT_CHROMIUM_SCENARIOS,SCENARIO_PROFILES}=require('../canonical/stage-registry');
const matrix=require('../../../docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json');
const {computeDbFingerprint}=require('../../../services/target-identity');
const BASE='http://127.0.0.1:3917';
const DATABASE='komerce_m06_test';
const SHA=/^[a-f0-9]{40}$/;
const FINGERPRINT=/^[a-f0-9]{24}$/;
const check=(condition,code)=>{if(!condition)throw Error(code)};
const aliases=Object.freeze({M04:['M01'],M05:['M01'],N26:['N26a','N26b'],N39:['N39F1','N39F2','N39F3']});
function plan(id){
 const selected=id==='all'?matrix.scenarios:matrix.scenarios.filter(s=>s.id===id);
 check(selected.length>0,'LOCAL_SCENARIO_UNKNOWN');
 const registry=require('./campaign-registry'),cells=registry.expand();
 return {mode:'LOCAL_PLAN_ONLY',execution_authorized:false,verdict:'NOT_PROVEN',
  scenarios:selected.map(s=>({id:s.id,markets:s.markets,profiles:(aliases[s.id]||[s.id]).map(profile=>{
   const scope=cells.filter(c=>c.id===s.id&&c.profile===profile);
   check(scope.length>0,'LOCAL_PLAN_PROFILE_SCOPE_MISSING');
   const binding=scope.every(c=>c.ready)?'BOUND_TECHNICAL':scope.some(c=>c.binding==='PARTIAL_SCOPE')?'PARTIAL_SCOPE':'UNBOUND';
   return {profile,stages:Object.hasOwn(SCENARIO_STAGE_IDS,profile)?graphFor(profile).order:[],
    adapter:binding,scope:registry.handlers[profile]?.scope||null,
    cells:scope.map(c=>({key:c.key,ready:c.ready,binding:c.binding})),
    blocker:registry.OPEN_GAPS[profile]||null,
    canonical_script:DIRECT_CHROMIUM_SCENARIOS[profile]||null};
  })}))};
}
function assertEnvironment(env){
 check(env.NODE_ENV==='test'&&env.KOMERCE_ENV==='test','LOCAL_TEST_ENV_REQUIRED');
 check(!Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&env[k]),'LOCAL_RAILWAY_FORBIDDEN');
 check(SHA.test(env.KOMERCE_RECIPE_SHA||''),'LOCAL_EXPECTED_SHA_REQUIRED');
 check(FINGERPRINT.test(env.KOMERCE_RECIPE_DB_FINGERPRINT||''),'LOCAL_EXPECTED_FINGERPRINT_REQUIRED');
 check(typeof env.KOMERCE_RECIPE_PG_PASSWORD==='string'&&env.KOMERCE_RECIPE_PG_PASSWORD.length>0,'LOCAL_VAULT_REQUIRED');
}
function assertTarget({version,target,local,socket,expectedSha,expectedFingerprint}){
 check(version?.commit===expectedSha,'LOCAL_SHA_DRIFT');
 check(target?.identity?.komerce_env==='test'&&!target.identity.railway_environment,'LOCAL_HTTP_ENV_MISMATCH');
 check(local?.database===DATABASE&&socket?.host==='127.0.0.1'&&Number(socket?.port)===5433&&socket?.ro==='on','LOCAL_PG_ADDRESS_OR_READONLY_MISMATCH');
 check(local.fingerprint===expectedFingerprint&&target.db_fingerprint===expectedFingerprint,'LOCAL_DB_FINGERPRINT_MISMATCH');
 return {mode:'LOCAL_STATUS_ONLY',sha:expectedSha,db_fingerprint:expectedFingerprint,
  environment:'LOCAL_TEST_ONLY',target_confirmed:true,execution_authorized:false,verdict:'NOT_PROVEN'};
}
async function getHealth(pathname){
 check(['/health/version','/health','/api/health'].includes(pathname),'LOCAL_HEALTH_PATH_FORBIDDEN');
 // GET only: fresh connection, one bounded retry on a transient transport failure, never on a target mismatch or HTTP error.
 for(let attempt=0;attempt<2;attempt++){
  let response;
  try{response=await fetch(BASE+pathname,{method:'GET',headers:{connection:'close'},redirect:'error',signal:AbortSignal.timeout(8000)});}
  catch(e){
   const code=String(e?.cause?.code||e?.code||'');
   const transient=['UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE'].includes(code)||e?.name==='TimeoutError';
   if(!transient||attempt===1)throw e;
   await new Promise(resolve=>setTimeout(resolve,250));continue;
  }
  check(response.ok&&response.status===200,'LOCAL_HEALTH_HTTP_'+response.status);
  return response.json();
 }
}
async function status(env=process.env,{diagnostic=false}={}){
 assertEnvironment(env);
 const {Client}=require('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:DATABASE,user:'postgres',
  password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,
  statement_timeout:8000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const version=await getHealth('/health/version');
  let health=await getHealth('/health');
  if(!health?.target?.db_fingerprint)health=await getHealth('/api/health');
  const local=await computeDbFingerprint(db);
  const {rows:[socket]}=await db.query("SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('transaction_read_only') AS ro");
  const identity=assertTarget({version,target:health.target,local,socket,expectedSha:env.KOMERCE_RECIPE_SHA,expectedFingerprint:env.KOMERCE_RECIPE_DB_FINGERPRINT});
  if(!diagnostic)return identity;
  // Read the predicate from the exact running worktree, not the candidate runner branch.
  const path=require('node:path');
  const runtime=env.KOMERCE_RECIPE_RUNTIME;
  check(typeof runtime==='string'&&path.isAbsolute(runtime)&&path.basename(runtime)==='komerce-runtime-main-'+identity.sha.slice(0,9),'LOCAL_PINNED_RUNTIME_REQUIRED');
  const catalog=require(path.join(runtime,'services','catalog-public-view.js'));
  const result=await require('./boutique-diagnostic').diagnose({db,catalog,getJson:async pathname=>{
   check(/^\/api\/products(?:\?|\/[a-f0-9-]+\/detail\?)/i.test(pathname),'LOCAL_CATALOG_READ_PATH_FORBIDDEN');
   const r=await fetch(BASE+pathname,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)});
   return {status:r.status,body:r.ok?await r.json():null};
  }});
  const after=await getHealth('/health/version');
  check(after.commit===identity.sha,'LOCAL_SHA_DRIFT');
  return {...identity,...result};
 }finally{await db.end().catch(()=>{});}
}
async function inspectPickup(env=process.env){
 const identity=await status(env),fs=require('node:fs'),path=require('node:path');
 const {journalState}=require('./m06-complete-journey');
 const j=journalState(env.KOMERCE_RECIPE_CACHE,identity);
 check(j?.state.completed.length===12&&j.state.pending?.stage_id==='M06_CLIENT_PICKUP','LOCAL_PICKUP_DIAG_STAGE_REQUIRED');
 const run=path.join(env.KOMERCE_RECIPE_CACHE,'m06-permanent-run-'+j.context.run_id);
 const marker=JSON.parse(fs.readFileSync(path.join(run,'m06-local-pickup-'+j.state.order.order_reference+'.write-journal.json'),'utf8'));
 const report=JSON.parse(fs.readFileSync(path.join(run,'pickup','report.json'),'utf8'));
 check(report.reference===j.state.order.order_reference&&Array.isArray(marker)&&Array.isArray(report.events),'LOCAL_PICKUP_DIAG_SCOPE_DRIFT');
 const {Client}=require('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:DATABASE,user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:8000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const local=await computeDbFingerprint(db),{rows:[socket]}=await db.query("SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('transaction_read_only') AS ro");
  check(local.fingerprint===identity.db_fingerprint&&socket.host==='127.0.0.1'&&Number(socket.port)===5433&&socket.ro==='on','LOCAL_PICKUP_DIAG_DB_DRIFT');
  const {rows:[order]}=await db.query("SELECT o.id,o.reference,o.status,o.payment_status,COALESCE((SELECT sum(pi.qty_received)::int FROM parcel_items pi JOIN order_items oi ON oi.id=pi.order_item_id WHERE oi.order_id=o.id),0) received,COALESCE((SELECT sum(pi.qty_collected)::int FROM parcel_items pi JOIN order_items oi ON oi.id=pi.order_item_id WHERE oi.order_id=o.id),0) collected FROM orders o WHERE o.id=$1 AND o.reference=$2",[j.state.order.order_id,j.state.order.order_reference]);
  check(order,'LOCAL_PICKUP_DIAG_ORDER_MISSING');
  const {rows:sessions}=await db.query("SELECT s.status,s.expires_at,s.expires_at>now() AS valid,s.opened_at IS NOT NULL AS opened,s.closed_at IS NOT NULL AS closed,s.attempts,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id AND i.order_id=o.id) AS scanned,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id AND i.order_id<>o.id) AS other_order_scans FROM pickup_client_sessions s JOIN orders o ON o.user_id=s.user_id AND o.relais_id=s.relais_id WHERE o.id=$1 AND s.created_at >= $2::timestamptz ORDER BY s.created_at",[order.id,marker[0].time]);
  const readsPath=path.join(run,'pickup','api-reads.jsonl');
  const reads=fs.existsSync(readsPath)?fs.readFileSync(readsPath,'utf8').trim().split(/\r?\n/).filter(Boolean).map(x=>JSON.parse(x)):[];
  return {mode:'LOCAL_PICKUP_READ_ONLY',order:{reference:order.reference,status:order.status,received:order.received,collected:order.collected},sessions,write_keys:marker.map(x=>x.key),http_events:report.events.map(x=>({key:x.key,http:x.http})),recent_read_failures:reads.filter(x=>x.failure||x.status>=400).slice(-12).map(x=>({role:x.role,path:String(x.path||'').replace(/[a-f0-9-]{36}/gi,':id'),status:x.status||null,failure:!!x.failure})),execution_authorized:false};
 }finally{await db.end().catch(()=>{});}
}
async function main(args){
 if(args[0]==='plan'&&args.length===2)return plan(args[1]);
 if(args[0]==='coverage'&&args.length===2&&args[1]==='all')return require('./campaign-registry').coverage();
 if(args[0]==='batch'&&args.length===2&&['sweep','retry','dry-run'].includes(args[1])){const identity=await status();const inventory=await require('./campaign-preflight').run({env:process.env,identity,getHealth,plan:plan('all')});return require('./campaign-sweep').run({env:process.env,identity,getHealth,inventory,mode:args[1]});}
 if(args[0]==='batch'&&args.length===2&&args[1]==='all'){require('./campaign-registry').assertReady(require('./campaign-registry').expand());const identity=await status();return require('./campaign-registry').runAll({env:process.env,identity,getHealth});}
 if(args[0]==='audit-v44'&&args.length===2&&args[1]==='all'){const identity=await status();return require('./v44-ux-audit').run({env:process.env,identity,attest:()=>status()});}
 if(args[0]==='status'&&args.length===1)return status();
 if(args[0]==='preflight'&&args[1]==='all'&&args.length===2){const identity=await status();return require('./campaign-preflight').run({env:process.env,identity,getHealth,plan:plan('all')});}
 if(args[0]==='batch'&&args.length===2&&args[1]==='account-census'){const identity=await status();return require('./campaign-account-census').run({env:process.env,identity});}
 if(args[0]==='batch'&&args.length===2&&args[1]==='N16-resume-KM'){const identity=await status();return require('./campaign-local-stock').run({env:{...process.env},identity,getHealth,market:'KM',scenario:'N16',importPrefix:true,resumeN16:true});}
 if(args[0]==='batch'&&args.length===2&&args[1]==='M06-C04-resume-KM'){const identity=await status();return require('./campaign-local-stock').run({env:{...process.env},identity,getHealth,market:'KM',scenario:'M06',configuration:'C04',importPrefix:true,resumeC04:true});}
 if(args[0]==='batch'&&args.length===2&&args[1]==='M06-C04-KM'){const identity=await status();return require('./campaign-local-stock').run({env:{...process.env},identity,getHealth,market:'KM',scenario:'M06',configuration:'C04',importPrefix:true});}
 if(args[0]==='batch'&&args.length===2&&args[1]==='M06-contract-KM'){const identity=await status();const proof=await require('./campaign-n38-integration').run({env:process.env,identity,getHealth,market:'KM',profile:'M06'});return {...proof,scenario_id:'M06',db_fingerprint:identity.db_fingerprint,verdict:'LOCAL_M06_ISOLATED_PURCHASING_CONTRACT_ONLY',certified:false,checkout_browser_proven:false,logistics_proven:false};}
 if(args[0]==='batch'&&args.length===2&&/^N26a-(KM|CM|CG)$/.test(args[1])){const identity=await status();return require('./campaign-local-stock').run({env:process.env,identity,getHealth,market:args[1].slice(5),scenario:'N26a'});}
 if(args[0]==='batch'&&args.length===2&&/^N(?:27|38)-(KM|CM|CG)$/.test(args[1])){const identity=await status();return require('./campaign-local-stock').run({env:process.env,identity,getHealth,scenario:args[1].slice(0,3),market:args[1].slice(4),importPrefix:true});}
 if(args[0]==='batch'&&args.length===2&&/^(?:local-stock|M02|N31|N09)(?:-(?:KM|CM|CG))?$/.test(args[1])){const identity=await status();const match=/^(local-stock|M02|N31|N09)(?:-(KM|CM|CG))?$/.exec(args[1]);return require('./campaign-local-stock').run({env:process.env,identity,getHealth,scenario:match[1]==='local-stock'?'M02':match[1],market:match[2]||'KM'});}
 if(args[0]==='batch'&&args.length===2&&/^(?:storefront|N01|N02|N05)(?:-(?:KM|CM|CG))?$/.test(args[1])){const identity=await status();const match=/^(storefront|N01|N02|N05)(?:-(KM|CM|CG))?$/.exec(args[1]);return require('./campaign-storefront').run({env:process.env,identity,getHealth,market:match[2]||'KM',scenario:match[1]==='storefront'?null:match[1]});}
 if(args[0]==='inspect-pickup'&&args.length===2&&args[1]==='M06')return inspectPickup();
 if(args[0]==='diagnose'&&args.length===2&&args[1]==='M06')return status(process.env,{diagnostic:true});
 if(args[0]==='prepare'&&args.length===2&&args[1]==='M06'){
  const identity=await status();
  const preparation=await require('./m06-prepare-command').prepare({env:process.env,identity,getHealth});
  return {preparation,diagnostic:await status(process.env,{diagnostic:true})};
 }
 if(['test','resume','retest'].includes(args[0])&&args.length===2&&args[1]==='M06'){
  const identity=await status();
  return require('./m06-complete-journey').runJourney({env:process.env,identity,getHealth,diagnose:()=>status(process.env,{diagnostic:true}),mode:args[0]});
 }
 throw Error('LOCAL_COMMAND_NOT_IMPLEMENTED: plan <scenario|all> | status | diagnose M06 | prepare M06 | test M06 | resume M06 | retest M06 | batch storefront');
}
if(require.main===module){let finished=false;process.on('beforeExit',()=>{if(!finished){console.error('LOCAL_RUNNER_EVENT_LOOP_EMPTY_BEFORE_COMPLETION');process.exitCode=1;}});main(process.argv.slice(2)).then(r=>{console.log(JSON.stringify(r,null,2));if(r.mode==='LOCAL_V44_UX_AUDIT'&&r.verdict!=='PASS_READONLY_COVERAGE')process.exitCode=1;}).catch(e=>{
 // Do not log raw driver errors, credentials or response bodies.
 const code=String(e.message).split(':')[0];
 console.error(/^(?:LOCAL|G6)_[A-Za-z0-9_]+$/.test(code)?code.toUpperCase():'LOCAL_PREFLIGHT_FAILED');process.exitCode=1;
}).finally(()=>{finished=true;});}
module.exports={plan,assertEnvironment,assertTarget,status,main};
