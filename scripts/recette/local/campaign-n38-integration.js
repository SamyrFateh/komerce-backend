/** @komerce-arch-lite
 * @role g6-local-n38-isolated-test
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Run targeted PostgreSQL integration test on dedicated local test DB before N38 campaign writes.
 * @impact-areas recette, documents, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{spawnSync}=require('node:child_process'),{createHash,randomUUID}=require('node:crypto');
const check=(v,c)=>{if(!v)throw Error(c)};
const DATABASE='komerce_n38_test';
const TEST='N38 : panne PDF post-commit, preuve en erreur détectée puis reprise sur le même scan';
const SUITE='tests/integration/pickup-client-session-v35-ref-postgres.test.js';
const hash=x=>createHash('sha256').update(x).digest('hex');
function targetUrl(password){
 check(typeof password==='string'&&password.length>0,'LOCAL_N38_TEST_VAULT_REQUIRED');
 const u=new URL('postgresql://postgres@127.0.0.1:5433/'+DATABASE);u.password=password;return u.toString();
}
function assertJestProof(j){
 const actual=j?.testResults?.flatMap(x=>x.assertionResults||[])||[];
 const passed=actual.filter(x=>x.status==='passed');
 check(j?.success===true&&j.numPassedTests===1&&j.numFailedTests===0&&j.numFailedTestSuites===0&&passed.length===1&&passed[0].title===TEST,'LOCAL_N38_INTEGRATION_NOT_PROVEN');
 return true;
}
async function inspect({env,identity}){
 const root=env.KOMERCE_RECIPE_RUNTIME;check(typeof root==='string'&&path.isAbsolute(root)&&path.basename(root)==='komerce-runtime-main-'+identity.sha.slice(0,9),'LOCAL_N38_PINNED_RUNTIME_REQUIRED');
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,user:'postgres',database:DATABASE,password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:8000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro,EXISTS(SELECT 1 FROM orders WHERE reference NOT LIKE 'N38-%' OR reference IS NULL) foreign_orders");
  check(t?.name===DATABASE&&t.host==='127.0.0.1'&&Number(t.port)===5433&&t.ro==='on'&&t.foreign_orders===false,'LOCAL_N38_TEST_DB_NOT_ISOLATED');
  const {rows}=await db.query("SELECT code FROM markets WHERE code IN ('KM','CM','CG') ORDER BY code");
  check(rows.map(x=>x.code).join(',')==='CG,CM,KM','LOCAL_N38_TEST_MARKETS_MISSING');
  return {database:DATABASE,host:'127.0.0.1',port:5433,foreign_orders:false,markets:rows.map(x=>x.code),execution_authorized:false};
 }finally{await db.end().catch(()=>{});}
}
async function run({env,identity,getHealth,market}){
 check(['KM','CM','CG'].includes(market),'LOCAL_N38_MARKET_SCOPE');
 await inspect({env,identity});
 const v=await getHealth('/health/version');check(v.commit===identity.sha,'LOCAL_N38_RUNTIME_SHA_DRIFT');
 const root=env.KOMERCE_RECIPE_RUNTIME,cache=env.KOMERCE_RECIPE_CACHE,req=createRequire(path.join(root,'package.json'));
 check(path.isAbsolute(cache)&&!fs.existsSync(path.join(root,'.env')),'LOCAL_N38_RUNTIME_CONFIG_INVALID');
 const suite=path.join(root,SUITE),source=fs.readFileSync(suite);
 check(source.toString().includes(TEST)&&source.toString().includes('KOMERCE_N38_ISOLATED_TEST'),'LOCAL_N38_TEST_SOURCE_REQUIRED');
 const out=path.join(cache,'n38-isolated-'+randomUUID());fs.mkdirSync(out,{recursive:false});
 const resultPath=path.join(out,'jest.json'),safeEnv={};
 for(const n of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData','PATH'])if(env[n])safeEnv[n]=env[n];
 Object.assign(safeEnv,{NODE_ENV:'test',KOMERCE_ENV:'test',CI:'true',NO_PROXY:'*',DATABASE_URL:targetUrl(env.KOMERCE_RECIPE_PG_PASSWORD),KOMERCE_N38_ISOLATED_TEST:'1',KOMERCE_N38_TEST_MARKET:market});
 const child=spawnSync(process.execPath,['--require',path.join(__dirname,'runner-network-guard.cjs'),req.resolve('jest/bin/jest'),'--config',path.join(root,'jest.config.js'),'--runTestsByPath',suite,'--runInBand','--forceExit','--ci','--testNamePattern',TEST,'--json','--outputFile',resultPath],{cwd:root,env:safeEnv,stdio:'ignore',timeout:150000,windowsHide:true});
 delete safeEnv.DATABASE_URL;
 check(child.status===0&&!child.error&&fs.existsSync(resultPath),'LOCAL_N38_INTEGRATION_FAILED');
 const bytes=fs.readFileSync(resultPath);assertJestProof(JSON.parse(bytes.toString('utf8')));
 const after=await getHealth('/health/version');check(after.commit===identity.sha&&hash(fs.readFileSync(suite))===hash(source),'LOCAL_N38_RUNTIME_SHA_DRIFT');
 return {scope:'DEDICATED_LOCAL_POSTGRES_INTEGRATION_FIXTURE',market,sha:identity.sha,database:DATABASE,passed_tests:1,source_sha256:hash(source),report_sha256:hash(bytes),failure_leg:'PDF_WRITE_FAILURE_AFTER_COMMIT_RECOVERED_IDEMPOTENTLY',same_campaign_order:false,external_effects:false};
}
module.exports={inspect,run,assertJestProof};
