'use strict';
/** Minimal local level-A command: PostgreSQL preflight, one Jest invocation, one report.
 * No Chromium, no campaign registry, no staging, no automatic certification.
 */
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const files=[
 "tests/e2e-api/g6-annulation-finance.e2e.test.js",
 "tests/e2e-api/g6-checkout.e2e.test.js",
 "tests/e2e-api/g6-documents.e2e.test.js",
 "tests/e2e-api/g6-fournisseur.e2e.test.js",
 "tests/e2e-api/g6-kombox.e2e.test.js",
 "tests/e2e-api/g6-paiement-mobile-money.e2e.test.js",
 "tests/e2e-api/g6-paiement.e2e.test.js",
 "tests/e2e-api/g6-projections.e2e.test.js",
 "tests/e2e-api/g6-reception.e2e.test.js",
 "tests/e2e-api/g6-relais.e2e.test.js",
 "tests/e2e-api/g6-transport.e2e.test.js",
 "tests/e2e-api/golden-cockpit-progressive.e2e.test.js",
 "tests/e2e-api/hub.historical-receipt-coverage.e2e.test.js",
 "tests/e2e-api/market-delegation.client-finance.e2e.test.js",
 "tests/e2e-api/market-delegation.dashboard-reads.e2e.test.js",
 "tests/e2e-api/market-delegation.operations-read.e2e.test.js",
 "tests/e2e-api/multi-market.certification.e2e.test.js",
 "tests/e2e-api/orders.cancellation-doctrine.e2e.test.js",
 "tests/e2e-api/orders.checkout-payment-cycle.e2e.test.js",
 "tests/e2e-api/orders.local-relay-receipt.e2e.test.js",
 "tests/e2e-api/refunds.item-partial-physical.e2e.test.js",
 "tests/e2e-api/refunds.local-shortage-reservation.e2e.test.js",
 "tests/e2e-api/relay-parcel-kpi-truth.e2e.test.js",
 "tests/integration/cash-coverage-no-false-green-real-db.test.js",
 "tests/integration/cash-custody-transfers-real-db.test.js",
 "tests/integration/cash-deposit-central-review-real-db.test.js",
 "tests/integration/cost-allocation-conservation-real-db.test.js",
 "tests/integration/customs-shipment-hold-real-db.test.js",
 "tests/integration/hub-directrice-authorizations-postgres.test.js",
 "tests/integration/hub-p0-transmission-box-shipment-postgres.test.js",
 "tests/integration/international-shipment-journey.test.js",
 "tests/integration/n26a-psp-contract-postgres.test.js",
 "tests/integration/n27-remnant-postgres.test.js",
 "tests/integration/order-fx-snapshot-postgres.test.js",
 "tests/integration/pickup-client-session-v35-ref-postgres.test.js",
 "tests/integration/purchase-lines-engagement-postgres.test.js",
 "tests/integration/relay-operational-incidents-postgres.test.js",
 "tests/integration/relay-return-compensation-cap-postgres.test.js",
 "tests/integration/relay-return-intake-postgres.test.js",
 "tests/integration/relay-shipment-receipt-postgres.test.js",
 "tests/integration/sourcing-human-supplier-qualification-postgres.test.js"
];
const die=code=>{throw Error(code);};
async function main(){
 const raw=process.env.DATABASE_URL;
 if(!raw)die('G6_DATABASE_URL_REQUIRED');
 let u;try{u=new URL(raw);}catch{die('G6_DATABASE_URL_INVALID');}
 if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname!=='127.0.0.1'||u.port!=='5433'||u.pathname!=='/komerce_g6_test'||u.search||u.hash)die('G6_DEDICATED_LOOPBACK_DATABASE_REQUIRED');
 if(Object.keys(process.env).some(k=>/^RAILWAY_/i.test(k)&&process.env[k]))die('G6_RAILWAY_ENV_FORBIDDEN');
 if(fs.existsSync(path.join(root,'.env')))die('G6_CLEAN_CHECKOUT_WITHOUT_DOTENV_REQUIRED');
 if(process.env.KOMERCE_G6_NETWORK_ISOLATED!=='1')die('G6_LOCAL_NETWORK_ISOLATION_ATTESTATION_REQUIRED');
 // Keep the child environment free of inherited provider credentials.
 const env={};
 for(const k of Object.keys(process.env))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|OS|LANG)$/i.test(k))env[k]=process.env[k];
 Object.assign(env,{DATABASE_URL:raw,NODE_ENV:'test',KOMERCE_ENV:'test',CI:'true',JWT_SECRET:randomBytes(48).toString('hex'),STRIPE_SECRET_KEY:'sk_test_dummy',STRIPE_WEBHOOK_SECRET:'whsec_dummy',NO_PROXY:'*'});
 const pg=require('pg');
 const db=new pg.Client({connectionString:raw,ssl:false,connectionTimeoutMillis:5000,statement_timeout:5000});
 try{
  await db.connect();
  const {rows:[t]}=await db.query("SELECT current_database() AS name,inet_server_addr()::text AS host,inet_server_port() AS port");
  if(t.name!=='komerce_g6_test'||!['127.0.0.1','127.0.0.1/32'].includes(t.host)||Number(t.port)!==5433)die('G6_DATABASE_IDENTITY_MISMATCH');
  const {rows:m}=await db.query("SELECT code FROM markets WHERE code IN ('KM','CM','CG') ORDER BY code");
  if(m.map(x=>x.code).join(',')!=='CG,CM,KM')die('G6_REFERENCE_MARKETS_MISSING');
 }finally{await db.end();}
 for(const f of files)if(!fs.existsSync(path.join(root,f)))die('G6_TEST_FILE_MISSING');
 const output=path.resolve(process.argv[2]||path.join(root,'g6-level-a-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json'));
 if(fs.existsSync(output))die('G6_REPORT_ALREADY_EXISTS');
 const jest=path.join(root,'node_modules','jest','bin','jest.js');
 if(!fs.existsSync(jest))die('G6_JEST_NOT_INSTALLED');
 console.log('[VERT] PostgreSQL local dédié ; '+files.length+' suites ; aucune dépendance Chromium');
 const run=spawnSync(process.execPath,[jest,'--config','jest.config.js','--runInBand','--detectOpenHandles','--runTestsByPath',...files,'--json','--outputFile='+output],{cwd:root,env,stdio:'inherit'});
 if(run.error||!fs.existsSync(output))die('G6_JEST_NO_REPORT');
 const report=JSON.parse(fs.readFileSync(output,'utf8'));
 const matrix=JSON.parse(fs.readFileSync(path.join(root,'docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json'),'utf8'));
 const cases=Object.fromEntries(matrix.scenarios.map(s=>[s.id,[]]));
 const unassigned=[],suiteFailures=[];
 for(const suite of report.testResults||[]){
  const file=path.relative(root,suite.name).replace(/\\/g,'/');
  if(suite.testExecError||!suite.assertionResults?.length)suiteFailures.push({file,class:'RUNNER_OR_SUITE_ERROR',status:suite.status});
  for(const test of suite.assertionResults||[]){
   const name=test.fullName||test.title;
   const tagged=[...new Set([...name.matchAll(/\b([MN]\d{2})(?:[ab])?\b/g)].map(m=>m[1]).filter(x=>cases[x]))];
   const failure=(test.failureMessages||[]).join('\n');
   const type=test.status==='passed'?'TEST_PASS':test.status==='failed'?(/G6_FIXTURE_|ECONNREFUSED|CI_POSTGRES_REQUIRED|DATABASE_URL absent|password authentication failed/.test(failure)?'RUNNER':'FAIL_TO_TRIAGE'):'NOT_EXECUTED';
   const item={file,test:name,status:test.status,class:type};
   if(!tagged.length)unassigned.push(item);
   for(const id of tagged)cases[id].push(item);
  }
 }
 const scenarios=Object.entries(cases).map(([id,tests])=>({id,tests,verdict:!tests.length?'NO_TAGGED_TEST':tests.some(t=>t.status==='failed')?'FAIL':tests.some(t=>t.status!=='passed')?'NOT_EXECUTED':'TAGGED_TESTS_PASS'}));
 report.g6={scope:'LEVEL_A_API_SERVICE_POSTGRES_ONLY',certified:false,requestedSuites:files,scenarios,unassigned,suiteFailures};
 fs.writeFileSync(output,JSON.stringify(report,null,2));
 const counts=Object.fromEntries(['TAGGED_TESTS_PASS','FAIL','NOT_EXECUTED','NO_TAGGED_TEST'].map(v=>[v,scenarios.filter(x=>x.verdict===v).length]));
 console.log('[G6 A] '+JSON.stringify(counts)+' ; non étiquetés='+unassigned.length);
 console.log('[RAPPORT] '+output);
 // Never accept missing or skipped tests as a complete campaign.
 const incomplete=report.numPendingTests>0||report.numTodoTests>0||suiteFailures.length>0||scenarios.some(x=>x.verdict!=='TAGGED_TESTS_PASS')||report.numTotalTestSuites!==files.length;
 process.exitCode=run.status===0&&report.success===true&&!incomplete?0:1;
}
main().catch(e=>{console.error(/^G6_[A-Z0-9_]+$/.test(e.message)?e.message:'G6_LOCAL_PREFLIGHT_FAILED');process.exitCode=1;});
