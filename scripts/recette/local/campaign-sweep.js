/** @komerce-arch-lite
 * @role g6-local-exhaustive-campaign
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Exhaustive local inventory, durable cell results, safe targeted retry and proof reuse.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const registry=require('./campaign-registry');
const qualification=require('./campaign-qualification');
const reusedSuffix=require('./campaign-reused-suffix');
const inlineRefusals=require('./campaign-inline-refusals');
const quarantine=require('./campaign-quarantine');
const diagnostic=require('./campaign-diagnostic-fence');
const priceRecovery=require('./campaign-price-recovery');
const revisionMigration=require('./campaign-revision-migration');
const completedN16=require('./campaign-n16-completed');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const clean=e=>/^[A-Z0-9_]{2,120}$/.test(String(e?.message||''))?e.message:'LOCAL_SWEEP_CELL_FAILED';
const atomic=(f,v)=>{const t=f+'.tmp',fd=fs.openSync(t,'w');try{fs.writeFileSync(fd,JSON.stringify(v,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(t,f);};
const readonly=c=>['N01','N02','N05'].includes(c.profile)||(c.profile==='N03'&&c.branch==='SUSPENDED');
const hasImport=c=>['IMPORT','MIXED_MULTI_PO','MANUAL_IMPORT'].includes(registry.handlers[c.profile].family)||['N06','N33'].includes(c.profile);
const stockLock=(cache,identity)=>path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json');
const dirs=cache=>fs.readdirSync(cache,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>x.name);
function scope(c,p,i){
 return p?.sha===i.sha&&p.db_fingerprint===i.db_fingerprint&&p.market===c.market&&p.external_effects===false&&
 (p.scenario_id===c.profile||(Array.isArray(p.results)&&p.results.length===1&&p.results[0].id===c.profile&&p.results[0].branch===c.branch&&p.results[0].market===c.market));
}
function expected(c){
 const p=c.profile;
 if(['N01','N02','N03','N05'].includes(p))return 'LOCAL_STOREFRONT_TRANCHE_PASS';
 if(p==='M01')return 'LOCAL_IMPORT_NOMINAL_WITH_FINAL_ORACLES_TECHNICAL_ONLY';
 const fixed={M02:'LOCAL_M02_TECHNICAL_4_OF_4',M03:'LOCAL_M03_TWO_PICKUPS_SAME_ORDER_TECHNICAL_ONLY',M06:'LOCAL_M06_C04_THREE_PO_SINGLE_BOX_TECHNICAL_ONLY',N04:'LOCAL_N04_STOCK_REFUSALS_TECHNICAL_ONLY',N06:'LOCAL_N06_EXPLICIT_RECONFIRMATION_RESTORED_TECHNICAL_ONLY',N09:'LOCAL_N09_UNPAID_UI_GATE_3_OF_3',N10:'LOCAL_N10_UNSIGNED_DUPLICATE_REFUSED_API_PG_TECHNICAL_ONLY',N26a:'LOCAL_N26A_COMPLEMENTARY_TECHNICAL_LEGS_ONLY',N27:'LOCAL_N27_TWO_LEG_TECHNICAL_ONLY',N28:'LOCAL_N28_NATIVE_RECONCILIATION_TECHNICAL_ONLY',N30:'LOCAL_N30_DASHBOARD_TRUTH_TECHNICAL_ONLY',N31:'LOCAL_N31_DISPLAY_AND_ORIGINAL_REFUND_SNAPSHOT_TECHNICAL_ONLY',N32:'LOCAL_N32_CROSS_MARKET_TECHNICAL_ONLY',N33:'LOCAL_N33_TWO_VARIANT_PATHS_TECHNICAL_ONLY',N34:'LOCAL_N34_GLOBAL_INVARIANTS_AND_ORIGINAL_LINEAGE_REVALIDATED_NOT_NEW_IMPORT'};
 if(fixed[p])return fixed[p];
 const suffix=['N07','N08'].includes(p)?'CHECKOUT_TECHNICAL_ONLY':['N11','N12','N13','N14','N40'].includes(p)?'PURCHASING_REFUSAL_TECHNICAL_ONLY':['N15','N16','N17','N18','N19','N20'].includes(p)?'LOGISTICS_TECHNICAL_ONLY':['N21','N22','N23','N24','N29'].includes(p)?'V2_TECHNICAL_ONLY':['N25','N26b'].includes(p)?'SAV_TECHNICAL_ONLY':['N35','N36','N37','N38'].includes(p)?'SUFFIX_TECHNICAL_ONLY':['N39F1','N39F2','N39F3'].includes(p)?'CANCEL_TECHNICAL_ONLY':null;
 check(suffix,'LOCAL_SWEEP_VERDICT_UNREGISTERED');return 'LOCAL_'+p+'_'+suffix;
}
function positive(c,p,i){
 if(!scope(c,p,i)||p.verdict!==expected(c)||(c.config&&p.configuration!==c.config))return false;
 if(c.module==='./campaign-storefront')return p.results[0].verdict==='LOCAL_CHROMIUM_PG_NO_PURCHASE_PASS'&&/^[a-f0-9]{64}$/.test(p.results[0].report_sha256||'');
 if(p.execution_mode===reusedSuffix.MODE)return reusedSuffix.assertResult(c,p);
 if(p.execution_mode===inlineRefusals.MODE)return inlineRefusals.assertResult(c,p);
 if(['N24','N28'].includes(c.profile))return validatePickupEffectProof(c,p);
 return true;
}
// Both scenarios end in one physical collection, but their HTTP obligations
// are mutually exclusive. Validate the existing proof shape, not just its verdict.
function validatePickupEffectProof(c,p){
 const stages=require('../canonical/stage-registry')[c.profile+'_STAGE_IDS'],uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hash=/^[a-f0-9]{64}$/;
 if(!['N24','N28'].includes(c.profile)||!stages||p?.schema!=='G6_LOCAL_STOCK_V1'||p.certified!==false||p.full_chain_certified!==false||!uuid.test(p.order?.id||'')||!p.order.reference?.startsWith(c.market+'-')||p.steps?.length!==stages.length||!p.steps.every((z,j)=>z.id===stages[j]&&z.state==='PASS'&&hash.test(z.evidence_sha256||''))||p.steps[0].proof?.order?.id!==p.order.id||p.steps[0].proof?.order?.reference!==p.order.reference||!Array.isArray(p.writes))return false;
 const a=p.steps.at(-2).proof,o=p.steps.at(-1).proof,root='/api/pickup/client-session/';
 const writes=p.writes.filter(w=>/^\/api\/pickup\/client-session\/[a-f0-9-]{36}\/confirm$/.test(w.endpoint||''));
 if(writes.length!==2||writes[0].endpoint!==writes[1].endpoint||!p.writes.every(w=>writes.includes(w)||w.state==='HTTP_ACK'))return false;
 const sid=writes[0].endpoint.slice(root.length,-'/confirm'.length);
 if(!uuid.test(sid)||!p.writes.some(w=>w.key==='attest-unit'&&w.endpoint===root+sid+'/scan'&&w.state==='HTTP_ACK'&&w.http===200))return false;
 if(c.profile==='N24'){
  const attempts=a?.attempts;
  return a?.credential_recorded===false&&uuid.test(a.collection_scan_id||'')&&attempts?.length===2&&writes.every((w,j)=>w.key==='edge-confirm-'+j&&w.state==='HTTP_ACK'&&attempts.some(z=>z.label==='confirm-'+j&&z.http===w.http&&z.via==='API_PROBE'))&&attempts.filter(z=>z.http===200).length===1&&attempts.filter(z=>z.http===409&&z.code==='PICKUP_SESSION_NOT_OPEN').length===1&&o?.status==='collected'&&o.collected_scans===1&&o.qty_collected===1;
 }
 const state=(z,committed)=>z?.unit_count===1&&z.order_status===(committed?'collected':'available')&&z.session_status===(committed?'CONSUMED':'OPEN')&&z.scans===(committed?1:0)&&z.collected_units===(committed?1:0);
 const read=(z,status)=>z?.http===200&&z.status===status&&z.via==='NATIVE_VERIFY_CODE_GET';
 const attempts=a?.attempts;
 return writes[0].key==='n28-http500'&&writes[0].state==='SIMULATED_NO_SERVER_REQUEST'&&writes[0].http===500&&writes[1].key==='n28-response_lost'&&writes[1].state==='SERVER_RESPONSE_LOST_TO_UI'&&writes[1].http===200&&attempts?.length===2&&attempts.every((z,j)=>z.kind===(j?'RESPONSE_LOST':'HTTP500')&&z.request_seen===true&&z.client_saw_failure===true&&z.screen_claims_success===false&&z.server_http===(j?200:null)&&hash.test(z.screenshot||''))&&state(a.after_http500,false)&&state(a.after_lost_response,true)&&read(a.retry_before_commit,'OPEN')&&read(a.reconcile_after_commit,'CONSUMED')&&a.committed_before_retry===true&&a.actual_confirm_posts===1&&state(o?.final_session,true)&&o.oracle?.status==='collected'&&o.oracle.collected_scans===1&&o.oracle.qty_collected===1&&o.oracle.committed_before_retry===true;
}
// Completed C04 is a separately qualified operational proof, not an N35 pass.
async function priorC04(cache,c,i,env){
 if(c.key!=='M06-C04-KM')return null;
 const matches=[];
 for(const n of dirs(cache).filter(x=>/^g6-local-M06-[a-f0-9-]{36}$/.test(x))){
  const dir=path.join(cache,n),f=path.join(dir,'journey.json');
  if(!fs.existsSync(f))continue;
  const bytes=fs.readFileSync(f),p=JSON.parse(bytes);
  if(p.sha!==i.sha||p.db_fingerprint!==i.db_fingerprint||p.scenario_id!=='M06'||p.configuration!=='C04'||p.market!=='KM'||p.verdict!==expected(c))continue;
  const run_id=n.slice('g6-local-M06-'.length),context={contract:'G6-LOCAL-CANONICAL-v2',cell_key:c.key,scenario_id:'M06',market:'KM',run_id,sha:i.sha,db_fingerprint:i.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
  const v=require('./campaign-c04-resume').verify({report:p,marker:{run_id},context,journal:require('./recipe-journal'),dir,identity:i,finished:true});
  matches.push({proof:p,source:f,source_sha256:hash(bytes),retained:v});
 }
 check(matches.length<=1,'LOCAL_SWEEP_MULTIPLE_C04_PROOFS_REVIEW');
 // This particular completed run must never silently become a new purchase.
 if(i.sha==='92517d7e43ada372e2467b28a72750caab55974d'&&i.db_fingerprint==='fe7f91d374d2cd65f0834159')check(matches.length===1&&matches[0].proof.run_id==='fd8f2d1e-af5b-48dc-9588-135ae4d9fc9b','LOCAL_SWEEP_C04_KNOWN_PROOF_MISSING');
 if(!matches.length)return null;
 const hit=matches[0],p=hit.proof,v=hit.retained;
 const req=require('node:module').createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 db.on('error',()=>{});
 try{
  await db.connect();const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const [target]=await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(target,await req('./services/target-identity').computeDbFingerprint(db),i.db_fingerprint);
  const [o]=await q("SELECT o.reference,o.status::text,o.payment_status::text,o.simulation_scope,o.user_id,o.relais_id,m.code market FROM orders o JOIN markets m ON m.id=o.market_id JOIN e2e_test_accounts t ON t.user_id=o.user_id WHERE o.id=$1",[p.order.id]);
  check(o?.reference===p.order.reference&&o.status==='collected'&&o.payment_status==='paid'&&o.simulation_scope==='G6-LOCAL'&&o.market==='KM'&&o.user_id===p.actor_scope.user_id&&o.relais_id===p.actor_scope.relais_id,'LOCAL_SWEEP_C04_ORDER_DRIFT');
  const units=await q("SELECT id,quantity::int,qty_collected::int,qty_refunded::int,fulfillment_source::text FROM order_items WHERE order_id=$1 ORDER BY id",[p.order.id]);
  check(units.length===3&&units.every(x=>x.quantity===1&&x.qty_collected===1&&x.qty_refunded===0&&x.fulfillment_source==='IMPORT'&&p.steps[13].proof.eligible_items.some(y=>y.id===x.id)),'LOCAL_SWEEP_C04_UNITS_DRIFT');
  const sid=v.shipment.pickup_session_id,session=await q("SELECT status,user_id,relais_id,opened_by FROM pickup_client_sessions WHERE id=$1",[sid]);
  const scanned=await q("SELECT order_id,order_item_id,reference_ordinal,collection_scan_id,scanned_by FROM pickup_client_session_items WHERE session_id=$1 ORDER BY reference_ordinal",[sid]);
  check(session.length===1&&session[0].status==='CONSUMED'&&session[0].user_id===o.user_id&&session[0].relais_id===o.relais_id&&session[0].opened_by===p.actor_scope.agent_id&&scanned.length===3&&scanned.every((x,j)=>x.order_id===p.order.id&&Number(x.reference_ordinal)===j+1&&x.collection_scan_id===p.pickup.collection_scan_id&&x.scanned_by===p.actor_scope.agent_id&&units.some(u=>u.id===x.order_item_id))&&new Set(scanned.map(x=>x.order_item_id)).size===3,'LOCAL_SWEEP_C04_PICKUP_DRIFT');
  const scans=await q("SELECT id,scanned_by,pickup_method FROM scans WHERE order_id=$1 AND step='collected'",[p.order.id]);
  check(scans.length===1&&scans[0].id===p.pickup.collection_scan_id&&scans[0].scanned_by===p.actor_scope.agent_id&&scans[0].pickup_method==='PICKUP_CODE','LOCAL_SWEEP_C04_SCAN_DRIFT');
  const po=p.steps[2].proof.pos,actors=new Set(p.steps[4].proof.pos.flatMap(x=>x.executions.map(e=>e.recorded_by)));
  check(po.length===3&&new Set(po.map(x=>x.supplier_id)).size===3&&actors.size===1,'LOCAL_SWEEP_C04_SUPPLIER_DRIFT');
  await require('./campaign-c04-resume').verifyPurchased(q,po,p,[...actors][0],{received:true});
  await require('./campaign-c04-resume').assertNoDownstream(q,p.order.id,'M06_SAV_ORACLE');
  const sh=p.customs.shipments[0],rows=await q("SELECT s.stage,s.reference,s.customs_shipment_id,h.physical_unit_id,u.state::text FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id=s.id JOIN hub_physical_units u ON u.id=h.physical_unit_id WHERE s.id=$1",[sh.shipment_id]);
  check(rows.length===1&&rows[0].stage==='relay_received'&&rows[0].reference===sh.shipment_ref&&rows[0].customs_shipment_id===sh.customs_id&&rows[0].physical_unit_id===sh.box_id&&rows[0].state==='DISPATCHED','LOCAL_SWEEP_C04_SHIPMENT_DRIFT');
  const finance=await req('./scripts/recette/canonical/local-stock-oracles').financeOracle(db,{orderId:p.order.id,reference:p.order.reference});
  check(finance,'LOCAL_SWEEP_C04_FINANCE_DRIFT');
  for(const x of po)await req('./scripts/recette/canonical/negative-scenarios').oracleN37(db,{orderId:p.order.id,reference:p.order.reference,poId:x.id});
  return {proof:p,source:hit.source,source_sha256:hit.source_sha256};
 }finally{await db.end().catch(()=>{});}
}
function priorStorefront(cache,c,i){
 if(!readonly(c))return null;
 const matches=[];
 for(const n of dirs(cache).filter(x=>/^g6-local-storefront-[a-f0-9-]{36}$/.test(x))){
  const f=path.join(cache,n,'campaign.json');if(!fs.existsSync(f))continue;
  const outer=read(f);
  if(outer.sha!==i.sha||outer.db_fingerprint!==i.db_fingerprint||outer.market!==c.market||outer.external_effects!==false||outer.schema!=='G6_LOCAL_STOREFRONT_BATCH_V1')continue;
  const entries=outer.results.filter(r=>r.id===c.profile&&r.branch===c.branch&&r.market===c.market&&r.verdict==='LOCAL_CHROMIUM_PG_NO_PURCHASE_PASS');
  for(const entry of entries){
   const sub=path.join(cache,n,c.profile+(c.branch?'-'+c.branch:''));
   const bytes=fs.readFileSync(path.join(sub,'report.json')),r=JSON.parse(bytes.toString('utf8'));
   check(hash(bytes)===entry.report_sha256&&r.scenario_id===c.profile&&r.market===c.market&&r.branch===c.branch&&r.gesture_source==='CHROMIUM'&&r.verdict===entry.verdict,'LOCAL_SWEEP_PRIOR_REPORT_DRIFT');
   check(r.ui?.positive_control===true&&r.ui?.product_visible===false&&r.ui?.purchase_control_enabled===false&&r.api?.status===200&&r.api?.product_published===false&&r.blocked?.length===0,'LOCAL_SWEEP_PRIOR_UI_NOT_PROVEN');
   require('../canonical/g5a-checkout-negative-oracles').checkPrecondition(c.profile,r.precondition);
   require('./campaign-storefront').assertNoEffects(r.before,r.after,r.stock_before,r.stock_after,r.truth_before,r.truth_after);
   check(hash(fs.readFileSync(path.join(sub,'storefront.png')))===r.screenshot_sha256,'LOCAL_SWEEP_PRIOR_SCREEN_DRIFT');
   matches.push({proof:{...outer,results:[entry],verdict:'LOCAL_STOREFRONT_TRANCHE_PASS'},source:f,source_sha256:hash(fs.readFileSync(f))});
  }
 }
 check(matches.length<=1,'LOCAL_SWEEP_MULTIPLE_PRIOR_PASSES_REVIEW');
 return matches[0]||null;
}
const isolatedDefs={
 N26a:['N26a : remboursement partiel avant retrait et avoir PSP simulé','tests/integration/n26a-psp-contract-postgres.test.js'],
 N27:['N27 : retrait partiel F1 F2 F3 et réservation sans décaissement','tests/integration/n27-remnant-postgres.test.js'],
 N38:['N38 : panne PDF post-commit, preuve en erreur détectée puis reprise sur le même scan','tests/integration/pickup-client-session-v35-ref-postgres.test.js']
};
function isolatedPrior(cache,c,i,root){
 if(!isolatedDefs[c.profile])return null;
 const fence=path.join(cache,'isolated-contracts-'+i.db_fingerprint+'.lock.json');
 if(!fs.existsSync(fence))return null;
 const marker=read(fence),f=path.resolve(marker.report);
 // A closed historical isolated ledger remains intact. Do not claim its
 // result on a changed runtime: the existing isolated adapter can run a fresh
 // contract on its dedicated DB without touching the business campaign.
 if(revisionMigration.applies(i)&&marker.sha===revisionMigration.OLD){
  check(marker.db_fingerprint===i.db_fingerprint&&marker.automatic_replay===false&&path.dirname(path.dirname(f))===cache,'LOCAL_SWEEP_ISOLATED_HISTORICAL_FENCE_DRIFT');
  const old=read(f);check(old.sha===marker.sha&&old.source_fingerprint===i.db_fingerprint&&old.target_database==='komerce_n38_test'&&old.pending===null&&Array.isArray(old.results)&&old.results.every(x=>x.status==='PASS_ISOLATED_CONTRACT'),'LOCAL_SWEEP_ISOLATED_HISTORICAL_NOT_CLOSED');
  return null;
 }
 check(marker.sha===i.sha&&marker.db_fingerprint===i.db_fingerprint&&marker.automatic_replay===false&&path.dirname(path.dirname(f))===cache,'LOCAL_SWEEP_ISOLATED_FENCE_DRIFT');
 const r=read(f);check(r.sha===i.sha&&r.source_fingerprint===i.db_fingerprint&&r.target_database==='komerce_n38_test'&&r.pending===null,'LOCAL_SWEEP_ISOLATED_REPORT_DRIFT');
 const rows=r.results.filter(x=>x.profile===c.profile&&x.market===c.market);
 check(rows.length===1,'LOCAL_SWEEP_ISOLATED_CELL_REQUIRED');
 const row=rows[0];check(row.status==='PASS_ISOLATED_CONTRACT','LOCAL_SWEEP_ISOLATED_EXIT_RECONCILIATION_REQUIRED');
 const p=row.proof,[title,suite]=isolatedDefs[c.profile];
 check(p?.profile===c.profile&&p.market===c.market&&p.sha===i.sha&&p.scope==='DEDICATED_LOCAL_POSTGRES_INTEGRATION_FIXTURE'&&p.database==='komerce_n38_test'&&p.external_effects===false&&p.passed_tests===1,'LOCAL_SWEEP_ISOLATED_PROOF_DRIFT');
 check(hash(fs.readFileSync(path.join(root,suite)))===p.source_sha256,'LOCAL_SWEEP_ISOLATED_SOURCE_DRIFT');
 const base=path.dirname(f),matches=dirs(base).filter(x=>x.startsWith(c.profile.toLowerCase()+'-isolated-')).filter(x=>{const j=path.join(base,x,'jest.json');return fs.existsSync(j)&&hash(fs.readFileSync(j))===p.report_sha256;});
 check(matches.length===1,'LOCAL_SWEEP_ISOLATED_REPORT_HASH_DRIFT');
 require('./campaign-n38-integration').assertJestProof(read(path.join(base,matches[0],'jest.json')),title);
 if(c.profile==='N26a'){
  const e=p.executor_contract;
  check(e?.passed_tests===1&&e.external_effects===false&&hash(fs.readFileSync(path.join(root,'tests/unit/item-refund-psp-orchestrator.test.js')))===e.source_sha256,'LOCAL_SWEEP_ISOLATED_EXECUTOR_DRIFT');
  const j=path.join(base,matches[0],'executor-jest.json');check(hash(fs.readFileSync(j))===e.report_sha256,'LOCAL_SWEEP_ISOLATED_EXECUTOR_HASH_DRIFT');
  require('./campaign-n38-integration').assertJestProof(read(j),'attestation réservée et claim avant PSP, puis journal financier confirmé');
 }
 return p;
}
function prerequisite(c,inventory,version){
 const m=inventory.markets.find(x=>x.market===c.market),route=m?.route?.facts;
 if(c.profile==='N03'&&c.branch==='SUSPENDED'&&route?.market_lifecycle!=='SUSPENDED')return 'LOCAL_N03_ISOLATED_SUSPENDED_MARKET_REQUIRED';
 if(c.profile==='N03'&&c.branch==='ROUTE_MISSING'&&(route?.market_lifecycle!=='ACTIVE'||route.route_available!==false))return 'LOCAL_N03_ISOLATED_ROUTE_MISSING_REQUIRED';
 if((hasImport(c)||['N10','N30'].includes(c.profile))&&version.flags?.local_recipe_configured!==true)return 'LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED';
 if(c.profile==='N10'){
  const p=m?.provider_and_economic_fixtures;
  if(p?.status!=='FOUND'||!Number.isSafeInteger(p.facts?.n10_mobile_marked)||p.facts.n10_mobile_marked<1)return 'LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE';
 }
 if(c.profile==='M06'&&(!m?.synthetic_C04_admission||m.synthetic_C04_admission.status!=='FOUND'))return m?.synthetic_C04_admission?.reason||'LOCAL_C04_EXACT_FIXTURE_REQUIRED';
 if(['N27','N38','N26a','N34'].includes(c.profile)&&inventory.n38_isolated_fixture?.status!=='FOUND')return inventory.n38_isolated_fixture?.reason||'LOCAL_N38_ISOLATED_DB_REQUIRED';
 if(c.profile==='N34'&&inventory.n34_source_fixture?.status!=='FOUND')return inventory.n34_source_fixture?.reason||'LOCAL_N34_SOURCE_FIXTURE_REQUIRED';
 return null;
}
// A READY census row is diagnostic, not execution authority. Only the two
// explicitly listed relay branches opt out of repeating the same standalone census;
// runLeg still reselects and validates actors, basket, scope and target before
// launching Chromium or recording any business write.
// Preserve persisted ledger order; only schedule the stronger KM N22 before N21.
function executionIndices(cells){
 const indices=cells.map((_,j)=>j);
 for(const [target,source] of [['N21-KM','N22-KM'],['N25-KM','N26-N26b-KM'],['N30-KM','N32-KM']]){
  const a=indices.findIndex(j=>cells[j].key===target),b=indices.findIndex(j=>cells[j].key===source);
  if(a>=0&&b>a){const [index]=indices.splice(b,1);indices.splice(a,0,index);}
 }
 return indices;
}
// Run independent admitted short paths before long physical chains. Preserve
// the existing order within each partition (including source/inline pairs).
function readyFirst(cells,rows){
 const indices=executionIndices(cells),ready=new Set(rows.filter(r=>r.status==='READY').map(r=>r.key));
 const short=new Set(['N23','N26a','N26b','N25','N28','N29','N27','N40','N39F1','N39F2','N33']);
 const eligible=j=>ready.has(cells[j].key)&&short.has(cells[j].profile);
 return [...indices.filter(eligible),...indices.filter(j=>!eligible(j))];
}
function reuseRelayAdmission(c,rows){
 return ['N19','N20','N24','N28','N31','N32','N33','N36','N38','N39F1','N39F2','N39F3','N40'].includes(c.profile)&&c.module==='./campaign-local-stock'&&Array.isArray(rows)&&rows.filter(x=>x.key===c.key).length===1&&rows.some(x=>x.key===c.key&&x.status==='READY'&&x.reason==null&&Array.isArray(x.legs)&&x.legs.length===(c.profile==='N33'?2:1)&&x.legs.every(z=>z.status==='READY'&&z.verdict==='LOCAL_ADMISSION_READY_NOT_EXECUTED')&&(c.profile!=='N33'||x.legs[0].variant_mode==='LOCAL_STOCK'&&x.legs[1].variant_mode==='IMPORT'));
}
function cleanN33Admissions(cache,names,i){
 if(names.length!==2||names.some(n=>!/^g6-admission-N33-[a-f0-9-]{36}$/.test(n)))return false;
 const rows=names.map(n=>{const f=path.join(cache,n,'journey.json');if(!fs.existsSync(f)||fs.existsSync(path.join(cache,n,'writes.jsonl')))return null;return read(f);});
 return rows.every(p=>p?.scenario_id==='N33'&&p.market==='KM'&&p.sha===i.sha&&p.db_fingerprint===i.db_fingerprint&&p.external_effects===false&&p.certified===false&&Array.isArray(p.steps)&&!p.steps.length&&Array.isArray(p.writes)&&!p.writes.length&&!p.order&&(p.verdict==='LOCAL_ADMISSION_READY_NOT_EXECUTED'&&p.execution_authorized===false||p.verdict==='BLOCKED'&&p.failure?.stage==='PREFLIGHT'))&&new Set(rows.map(p=>p.variant_mode)).size===2&&rows.some(p=>p.variant_mode==='LOCAL_STOCK')&&rows.some(p=>p.variant_mode==='IMPORT')&&rows.some(p=>p.verdict==='BLOCKED');
}
async function recoverN33PreflightHold({r,cache,identity,env,file}){
 if(!r.safety_hold)return false;
 const x=r.cells.find(z=>z.key==='N33-KM'),a=x?.attempts?.at(-1);
 // Only the observed pass-2 false positive, not arbitrary future safety holds.
 if(identity.sha!=='92517d7e43ada372e2467b28a72750caab55974d'||identity.db_fingerprint!=='fe7f91d374d2cd65f0834159'||path.basename(path.dirname(file))!=='g6-local-campaign-70ef45f3-e9c0-4cca-a4eb-24f41d4d3516'||r.pass_number!==2||r.completed_pass!==true||r.pending_cell!==null||r.pending_write!==null||x?.status!=='REVIEW_REQUIRED'||x.reason!=='LOCAL_STOCK_VAULT_PAIR_MISSING_KM'||a?.runner_sha!=='b5eff626f1ec42e2d0efc1a54a7c3581d64c415c'||a.dispatch_state!=='ADAPTER_ENTERED'||a.status!=='REVIEW_REQUIRED'||a.reason!==x.reason)return false;
 const start=Date.parse(a.started_at),end=Date.parse(a.ended_at);
 check(Number.isFinite(start)&&Number.isFinite(end)&&end>=start&&end-start<120000&&!fs.existsSync(stockLock(cache,identity)),'LOCAL_N33_HOLD_SCOPE');
 const names=['g6-admission-N33-047e21a0-5c5b-44ad-bf24-8aa852d7dd74','g6-admission-N33-73b78c15-ba9e-4aed-b598-e94e86b3b94c'];
 check(cleanN33Admissions(cache,names,identity)&&names.every(n=>{const t=fs.statSync(path.join(cache,n,'journey.json')).mtimeMs;return t>=start-2000&&t<=end+2000;}),'LOCAL_N33_HOLD_ADMISSION_DRIFT');
 // No execution report may have been created during this attempt.
 check(!dirs(cache).filter(n=>n.startsWith('g6-local-')&&!n.startsWith('g6-local-campaign-')).some(n=>{const t=fs.statSync(path.join(cache,n)).birthtimeMs;return t>=start&&t<=end;}),'LOCAL_N33_HOLD_EXECUTION_DIR');
 const req=require('node:module').createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t,await req('./services/target-identity').computeDbFingerprint(db),identity.db_fingerprint);
  const {rows:[z]}=await db.query("SELECT (SELECT count(*)::int FROM orders WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz) orders,(SELECT count(*)::int FROM product_market_price_draft_events WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz) price_events",[a.started_at,a.ended_at]);
  check(z?.orders===0&&z.price_events===0&&!fs.existsSync(stockLock(cache,identity)),'LOCAL_N33_HOLD_PG_EFFECTS');
 }finally{await db.end().catch(()=>{});}
 const proof={kind:'N33_ADMISSION_ONLY_NO_WRITE',previous_hold:true,attempt:a.started_at,admission_sha256:names.map(n=>({name:n,sha256:hash(fs.readFileSync(path.join(cache,n,'journey.json')))})),checked_at:new Date().toISOString()};
 r.safety_hold=false;(r.safety_hold_recoveries??=[]).push(proof);x.status='SAFE_RETRY';x.blockers=[];x.reason='LOCAL_N33_PREFLIGHT_NO_WRITE_RECONCILED';a.recovery=proof;
 console.log('[VERT RECONCILIATION] N33 : deux admissions sans mutation ; verrou global leve sans modifier les commandes');
 return true;
}
function safePrewrite(cache,before,c,i){
 if(fs.existsSync(stockLock(cache,i)))return false;
 const newDirs=dirs(cache).filter(n=>!before.has(n)),added=newDirs.filter(n=>n.startsWith('g6-local-'));
 if(c.profile==='N33'&&c.market==='KM'&&added.length===0&&cleanN33Admissions(cache,newDirs,i))return true;
 if(added.length!==1)return false;
 const f=path.join(cache,added[0],'journey.json');
 if(!fs.existsSync(f))return false;
 const p=read(f);
 return p.scenario_id===c.profile&&p.market===c.market&&p.sha===i.sha&&p.db_fingerprint===i.db_fingerprint&&p.verdict==='BLOCKED'&&p.failure?.stage==='PREFLIGHT'&&Array.isArray(p.writes)&&p.writes.length===0&&Array.isArray(p.steps)&&p.steps.length===0&&!p.order&&!fs.existsSync(path.join(cache,added[0],'writes.jsonl'));
}
async function inspectPending(cache,identity,env){
 const f=stockLock(cache,identity);if(!fs.existsSync(f))return null;
 const result={status:'RECONCILIATION_REQUIRED',lock_sha256:hash(fs.readFileSync(f)),cleared:false};
 try{
  const marker=read(f),p=path.resolve(marker.report);
  check(marker.db_fingerprint===identity.db_fingerprint&&path.dirname(path.dirname(p))===cache&&['journey.json','report.json'].includes(path.basename(p)),'LOCAL_SWEEP_PENDING_MARKER_SCOPE');
  const r=read(p);check(r.sha===marker.sha&&r.db_fingerprint===identity.db_fingerprint&&r.run_id===marker.run_id,'LOCAL_SWEEP_PENDING_REPORT_SCOPE');
  Object.assign(result,{source_sha:marker.sha,report:p,scenario:r.scenario_id,market:r.market,verdict:r.verdict,failure:r.failure||null,completed:(r.steps||[]).filter(x=>x.state==='PASS').map(x=>x.id),writes:(r.writes||[]).map(x=>({key:x.key,state:x.state,http:x.http||null})),order:r.order?{id:r.order.id,reference:r.order.reference}:null});
  if(result.order?.id){
   const {createRequire}=require('node:module'),req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
   const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:8000,options:'-c default_transaction_read_only=on'});
   try{
    await db.connect();
    const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
    const fp=await req('./services/target-identity').computeDbFingerprint(db);
    check(t.name==='komerce_m06_test'&&t.host==='127.0.0.1'&&Number(t.port)===5433&&t.ro==='on'&&fp.fingerprint===identity.db_fingerprint,'LOCAL_SWEEP_PENDING_DB_DRIFT');
    const {rows}=await db.query('SELECT id,reference,status,payment_status,simulation_scope FROM orders WHERE id=$1 AND reference=$2',[result.order.id,result.order.reference]);result.pg=rows[0]||null;
   }finally{await db.end().catch(()=>{});}
  }
 }catch(e){result.diagnostic=clean(e);}
 return result;
}
// An old interrupted M02 can be completed by the native pickup recovery
// adapter. Preserve it without pretending its historical stages ran on this SHA.
async function retainedLegacyM02(cache,i,env){
 const fence=path.join(cache,'m02-legacy-pickup-resume-'+i.db_fingerprint+'.json');
 if(!fs.existsSync(fence))return null;
 const marker=read(fence),f=path.resolve(marker.report),dir=path.dirname(f);
 check(path.dirname(dir)===cache&&path.basename(f)==='report.json'&&marker.sha===i.sha&&marker.db_fingerprint===i.db_fingerprint&&marker.automatic_replay===false,'LOCAL_SWEEP_LEGACY_FENCE_DRIFT');
 const bytes=fs.readFileSync(f),r=JSON.parse(bytes.toString('utf8')),arch=path.join(dir,'original-pending-lock.json');
 check(r.mode==='LOCAL_LEGACY_M02_PICKUP_RESUME'&&r.verdict==='LEGACY_M02_PICKUP_RECONCILED_NOT_CURRENT_FULL_CELL'&&r.lock_cleared===true&&r.fence_reserved===true&&r.external_effects===false&&r.full_chain_certified===false&&r.sha===i.sha&&r.db_fingerprint===i.db_fingerprint&&r.prior_sha!==i.sha&&/^[a-f0-9]{40}$/.test(r.prior_sha),'LOCAL_SWEEP_LEGACY_NOT_RECONCILED');
 check(r.order?.id===marker.order?.id&&r.order?.reference===marker.order?.reference&&/^KM-/.test(r.order.reference)&&r.session?.id===r.session_id&&r.session.status==='CONSUMED'&&r.session.selected===1&&r.session.collected===1&&r.session.foreign_items===0&&r.session.opened_by===r.scope?.agent_id,'LOCAL_SWEEP_LEGACY_PICKUP_SCOPE');
 check(r.writes?.map(w=>w.key).join(',')==='credential,open,attest-unit,confirm'&&r.writes.every((w,j)=>w.state==='HTTP_ACK'&&w.http===[201,200,200,200][j])&&r.writes[3].endpoint==='/api/pickup/client-session/'+r.session_id+'/confirm','LOCAL_SWEEP_LEGACY_WRITES_DRIFT');
 check(hash(fs.readFileSync(arch))===r.archived_lock_sha256&&hash(fs.readFileSync(path.join(dir,'pickup-final.png')))===r.screenshot_sha256,'LOCAL_SWEEP_LEGACY_ARTIFACT_DRIFT');
 const archived=read(arch),oldPath=path.resolve(archived.report);
 check(archived.sha===r.prior_sha&&archived.db_fingerprint===i.db_fingerprint&&path.dirname(path.dirname(oldPath))===cache,'LOCAL_SWEEP_LEGACY_ARCHIVE_SCOPE');
 const oldBytes=fs.readFileSync(oldPath),old=JSON.parse(oldBytes.toString('utf8'));
 check(old.sha===r.prior_sha&&old.db_fingerprint===i.db_fingerprint&&old.scenario_id==='M02'&&old.market==='KM'&&old.run_id===archived.run_id&&old.order?.id===r.order.id&&old.order.reference===r.order.reference&&old.steps?.filter(x=>x.state==='PASS').map(x=>x.id).join(',')==='BUYER,RELAY_CASH,LOCAL_RELAY_AVAILABLE'&&old.failure?.stage==='LOCAL_CLIENT_PICKUP','LOCAL_SWEEP_LEGACY_HISTORY_SCOPE');
 const {createRequire}=require('node:module'),req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  const fp=await req('./services/target-identity').computeDbFingerprint(db);
  check(t.name==='komerce_m06_test'&&t.host==='127.0.0.1'&&Number(t.port)===5433&&t.ro==='on'&&fp.fingerprint===i.db_fingerprint,'LOCAL_SWEEP_LEGACY_DB_DRIFT');
  const {rows:[o]}=await db.query("SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,m.code market,(SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) cash_count,(SELECT count(*)::int FROM scans x WHERE x.order_id=o.id AND x.step='collected') collected_scans FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1 AND o.reference=$2",[r.order.id,r.order.reference]);
  check(o?.market==='KM'&&o.status==='collected'&&o.payment_status==='paid'&&o.user_id===r.scope.user_id&&o.relais_id===r.scope.relais_id&&o.cash_count===1&&o.collected_scans===1,'LOCAL_SWEEP_LEGACY_ORDER_DRIFT');
  const {rows:[session]}=await db.query("SELECT s.status,s.opened_by,(SELECT count(*)::int FROM pickup_client_session_items x WHERE x.session_id=s.id AND x.order_id=$2 AND x.reference_ordinal=1 AND x.collection_scan_id IS NOT NULL) collected,(SELECT count(*)::int FROM pickup_client_session_items x WHERE x.session_id=s.id) total FROM pickup_client_sessions s WHERE s.id=$1 AND s.user_id=$3 AND s.relais_id=$4",[r.session_id,o.id,o.user_id,o.relais_id]);
  check(session?.status==='CONSUMED'&&session.opened_by===r.scope.agent_id&&session.collected===1&&session.total===1,'LOCAL_SWEEP_LEGACY_SESSION_DRIFT');
  const oracle=await req('./scripts/recette/canonical/local-stock-oracles').assertNoHubOrTransport(db,o.id,'collected');
  return {source:f,source_sha256:hash(bytes),historical_sha:r.prior_sha,pickup_sha:i.sha,original_report_sha256:hash(oldBytes),order:r.order,session_id:r.session_id,oracle,current_full_cell:false};
 }finally{await db.end().catch(()=>{});}
}
function optimizationPlan(cells,strategy=qualification.plan(cells)){
 const byKey=new Map(strategy.rows.map(x=>[x.key,x])),direct=cells.filter(c=>byKey.get(c.key)?.kind!=='SHARED');
 const suffixes=direct.filter(c=>reusedSuffix.supports(c.profile)),inline=direct.filter(c=>c.market==='KM'&&inlineRefusals.PROFILES.includes(c.profile));
 check(inline.every(c=>inlineRefusals.sourceKeys(c.profile).every(k=>byKey.has(k)&&byKey.get(k).kind!=='SHARED'))&&new Set([...suffixes,...inline].map(c=>c.key)).size===suffixes.length+inline.length,'LOCAL_OPTIMIZATION_SCOPE_DRIFT');
 return {total_cells:cells.length,shared_cells:cells.length-direct.length,independent_before_checkpoint_reuse:direct.length,targeted_suffix_cells:suffixes.length,conditional_checkpoint_cells:inline.length,minimum_independent_cells_if_all_reuse_succeeds:direct.length-suffixes.length-inline.length,conditional_checkpoint_keys:inline.map(c=>c.key),targeted_suffix_keys:suffixes.map(c=>c.key),measured:false,scope:'PLANNED_CELL_COUNT_NOT_WALL_CLOCK_OR_CERTIFICATION'};
}
function summary(r){
 const counts={PASS:0,HISTORICAL_RECONCILED:0,COVERED_CANONICAL:0,SHARED_PENDING:0,PREREQ:0,SAFE_RETRY:0,REVIEW_REQUIRED:0,NOT_RUN:0};
 for(const x of r.cells)counts[x.status]++;
 const groups={};for(const x of r.cells.filter(x=>!['PASS','COVERED_CANONICAL'].includes(x.status)))for(const reason of new Set([x.reason||x.status,...(x.blockers||[])]))(groups[reason]??=[]).push(x.key);
 return {...counts,reused_nominal_suffixes:r.cells.filter(x=>x.status==='PASS'&&x.execution_mode===reusedSuffix.MODE).length,inline_nominal_refusals:r.cells.filter(x=>x.status==='PASS'&&x.execution_mode===inlineRefusals.MODE).length,total:r.cells.length,causes:Object.entries(groups).map(([reason,keys])=>({reason,count:keys.length,keys}))};
}
function progress(r,visited){
 const counts=summary(r),covered=counts.PASS+counts.COVERED_CANONICAL;
 check(Number.isSafeInteger(visited)&&visited>=0&&visited<=counts.total,'LOCAL_SWEEP_PROGRESS_INVALID');
 return {visited,total:counts.total,remaining_to_visit:counts.total-visited,covered,remaining_to_prove:counts.total-covered,coverage_pct:Number((100*covered/counts.total).toFixed(1)),review:counts.REVIEW_REQUIRED,prereq:counts.PREREQ,shared_pending:counts.SHARED_PENDING,historical:counts.HISTORICAL_RECONCILED};
}
function interruptionCandidate(r,cache,i,mode){
 check(mode==='dry-run'&&r.completed_pass===false&&r.safety_hold===false&&r.pending_cell&&!fs.existsSync(stockLock(cache,i)),'LOCAL_SWEEP_INTERRUPTED_RECONCILE_FIRST');
 const x=r.cells.find(z=>z.key===r.pending_cell),a=x?.attempts?.at(-1);
 check(x&&a&&!a.ended_at&&Number.isFinite(Date.parse(a.started_at))&&!a.inline_requested?.length&&!a.execution_mode&&['PREREQ','SAFE_RETRY','NOT_RUN','SHARED_PENDING'].includes(x.status),'LOCAL_SWEEP_INTERRUPTED_ATTEMPT_SCOPE');
 if(a.dispatch_state==='VERIFYING_FROZEN')return {x,a,legacy:false};
 check(r.pass_number===6&&x.key==='N06-KM'&&a.runner_sha==='6e94d2df5517dc55939f26254fa85599d777417e'&&a.started_at==='2026-12-12T11:12:47.131Z'&&r.sha==='a3cbbfaa5f7413713435f26de5bc0c11186a12a8'&&r.db_fingerprint==='fe7f91d374d2cd65f0834159'&&!dirs(cache).some(n=>n.startsWith('g6-local-N06-')),'LOCAL_SWEEP_INTERRUPTED_LEGACY_UNPROVEN');
 return {x,a,legacy:true};
}
async function recoverPreDispatch(r,cache,identity,env,mode){
 const {x,a,legacy}=interruptionCandidate(r,cache,identity,mode);
 if(legacy){
  const {createRequire}=require('node:module'),req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
  const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});
  try{
   await db.connect();
   const {rows:[target]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
   require('./m06-stage-checkpoint').assertLocalDbIdentity(target,await req('./services/target-identity').computeDbFingerprint(db),identity.db_fingerprint);
   const {rows:[z]}=await db.query("SELECT (SELECT count(*)::int FROM orders WHERE created_at >= $1::timestamptz) orders,(SELECT count(*)::int FROM product_market_price_draft_events WHERE created_at >= $1::timestamptz) price_events",[a.started_at]);
   check(z?.orders===0&&z.price_events===0,'LOCAL_SWEEP_INTERRUPTED_PG_EFFECTS');
  }finally{await db.end().catch(()=>{});}
 }
 check(!fs.existsSync(stockLock(cache,identity)),'LOCAL_SWEEP_INTERRUPTED_LOCK_APPEARED');
 a.ended_at=new Date().toISOString();a.status='SAFE_RETRY';a.reason='LOCAL_PRE_DISPATCH_INTERRUPTION_NO_WRITE';a.recovery={legacy,dispatch_proven_absent:true};
 x.status='SAFE_RETRY';x.reason=a.reason;x.blockers=[];r.pending_cell=null;
 r.interrupted_passes??=[];r.interrupted_passes.push({pass:r.pass_number,cell:x.key,attempt:a.started_at,reason:a.reason});
 console.log('[REPRISE SANS ECRITURE] '+x.key);
}
async function run({env,identity,getHealth,inventory,mode='sweep'}){
 const passStarted=process.hrtime.bigint();const elapsed=start=>Number((process.hrtime.bigint()-start)/1000000n);
 const cells=registry.executionOrder(registry.expand());registry.assertReady(cells);
 const strategy=qualification.plan(cells),byKey=new Map(strategy.rows.map(x=>[x.key,x]));
 const cache=env.KOMERCE_RECIPE_CACHE;check(path.isAbsolute(cache),'LOCAL_SWEEP_CACHE_REQUIRED');
 const runnerSha=env.KOMERCE_RECIPE_RUNNER_SHA;check(/^[a-f0-9]{40}$/.test(runnerSha||''),'LOCAL_SWEEP_RUNNER_PIN_REQUIRED');
 const oldFence=registry.campaignFencePath(cache,identity.db_fingerprint),migrating=revisionMigration.applies(identity)&&fs.existsSync(oldFence)&&read(oldFence).sha===revisionMigration.OLD;
 const fence=migrating?revisionMigration.fencePath(cache,identity):oldFence;
 let out,file,r,migrationInspection=null;
 if(migrating){
  check(['retry','dry-run'].includes(mode),'LOCAL_REVISION_RESUME_ONLY');
  migrationInspection=revisionMigration.inspect({cache,identity,cells,strategy,positive,priorStorefront});
 }
 if(migrating&&!fs.existsSync(fence)){
  const v=await getHealth('/health/version'),h=await getHealth('/health');
  check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_REVISION_LIVE_TARGET_DRIFT');
  // Validate existing historical quarantine in the current DB before activating.
  const args={env,identity,getHealth,artifactIdentity:migrationInspection.oldIdentity};
  if(migrationInspection.old.quarantined_order){
   const p=await quarantine.verify(args);check(JSON.stringify(p)===JSON.stringify(migrationInspection.old.quarantined_order),'LOCAL_REVISION_OLD_QUARANTINE_DRIFT');
  }
  const archives=await diagnostic.collect(args,migrationInspection.next);
  for(const old of migrationInspection.old.diagnostic_orders||[]){const fresh=archives.find(x=>x.run_id===old.run_id);check(fresh&&JSON.stringify(fresh)===JSON.stringify(old),'LOCAL_REVISION_OLD_DIAGNOSTIC_DRIFT');}
  const priorLegacy=migrationInspection.old.cells.find(x=>x.key==='M02-KM'&&x.status==='HISTORICAL_RECONCILED');
  if(priorLegacy){const p=await retainedLegacyM02(cache,migrationInspection.oldIdentity,env);check(p&&priorLegacy.historical?.source_sha256===p.source_sha256,'LOCAL_REVISION_OLD_PICKUP_DRIFT');}
  ({out,file,r}=revisionMigration.activate({cache,identity,inspection:migrationInspection,atomic}));
  console.log('[VERT MIGRATION] 16 preuves directes et 8 couvertures historiques conservees ; aucun rejeu ; nouveau registre '+file);
 }else if(['retry','dry-run'].includes(mode)){
  const marker=read(fence);file=path.resolve(marker.report);out=path.dirname(file);
  check(marker.sha===identity.sha&&marker.db_fingerprint===identity.db_fingerprint&&path.dirname(out)===cache,'LOCAL_SWEEP_FENCE_DRIFT');
  r=read(file);
  check(r.mode==='LOCAL_EXHAUSTIVE_SWEEP_V1'&&r.sha===identity.sha&&r.db_fingerprint===identity.db_fingerprint&&(r.pending_cell===null&&r.completed_pass===true||mode==='dry-run'&&r.completed_pass===false&&r.pending_cell),'LOCAL_SWEEP_INTERRUPTED_RECONCILE_FIRST');
  check(r.cells.length===cells.length&&r.cells.every((x,j)=>x.key===cells[j].key),'LOCAL_SWEEP_MATRIX_DRIFT');
  if(migrating){check(JSON.stringify(r.migration)===JSON.stringify(migrationInspection.migration)&&marker.migration_source_sha256===r.migration.report_sha256,'LOCAL_REVISION_BASELINE_DRIFT');for(const b of migrationInspection.next.filter(x=>x.historical_baseline)){const x=r.cells.find(z=>z.key===b.key);check(x?.status==='HISTORICAL_RECONCILED'&&JSON.stringify(x.historical_baseline)===JSON.stringify(b.historical_baseline),'LOCAL_REVISION_HISTORICAL_CELL_REPLAY_FENCE');}}
 }else{
  check(!fs.existsSync(fence),'LOCAL_CAMPAIGN_ALREADY_STARTED_RECONCILE_FIRST');
  out=path.join(cache,'g6-local-campaign-'+randomUUID());fs.mkdirSync(out);file=path.join(out,'campaign.json');registry.reserveCampaign(cache,identity,file);
  r={mode:'LOCAL_EXHAUSTIVE_SWEEP_V1',sha:identity.sha,db_fingerprint:identity.db_fingerprint,certified:false,external_effects:false,pending_cell:null,completed_pass:false,safety_hold:false,pass_number:0,cells:cells.map(c=>({key:c.key,status:'NOT_RUN',attempts:[]}))};
 }
 const save=()=>{r.summary=summary(r);atomic(file,r);};
 const interrupted=r.completed_pass===false&&r.pending_cell!==null;
 if(interrupted)interruptionCandidate(r,cache,identity,mode);
 const verifyN38Isolated=(c,p)=>{if(c.profile==='N38'&&p.execution_mode===inlineRefusals.MODE){const retained=isolatedPrior(cache,c,identity,env.KOMERCE_RECIPE_RUNTIME);check(retained&&JSON.stringify(retained)===JSON.stringify(p.checkpoint?.isolated_failure_and_recovery),'LOCAL_INLINE_N38_RETAINED_PROOF_DRIFT');}};
 const verifyProof=x=>{
  const f=path.join(out,x.key+'.proof.json'),b=fs.readFileSync(f);check(hash(b)===x.proof_sha256,'LOCAL_SWEEP_RETAINED_PROOF_DRIFT');const p=JSON.parse(b.toString('utf8'));
  if([reusedSuffix.MODE,inlineRefusals.MODE].includes(p.execution_mode)){
   const c=cells.find(c=>c.key===x.key),src=r.cells.find(z=>z.key===p.source?.key),sc=cells.find(z=>z.key===p.source?.key);
   check(c&&src?.status==='PASS'&&(p.execution_mode===inlineRefusals.MODE?inlineRefusals.sourceKeys(c.profile).includes(sc?.key):sc?.profile==='M01')&&src.proof_sha256===p.source.proof_sha256,'LOCAL_SUFFIX_RETAINED_REFERENCE_MISSING');
   const sourceProof=verifyProof(src);check(positive(sc,sourceProof,identity),'LOCAL_SUFFIX_RETAINED_REFERENCE_DRIFT');
   (p.execution_mode===inlineRefusals.MODE?inlineRefusals:reusedSuffix).assertLink(c,p,{key:src.key,sha256:src.proof_sha256,proof:sourceProof},identity);verifyN38Isolated(c,p);
  }
  return p;
 };
 const chooseNominal=c=>{
  const src=reusedSuffix.sourceKeys(c.market).map(k=>r.cells.find(x=>x.key===k)).find(x=>x?.status==='PASS');
  if(!src)return null;
  const source={key:src.key,sha256:src.proof_sha256,proof:verifyProof(src)};reusedSuffix.assertSource(source,identity,c.market);return source;
 };
 const record=(c,x,p,prior)=>{check(positive(c,p,identity),'LOCAL_SWEEP_POSITIVE_PROOF_REQUIRED');const f=path.join(out,c.key+'.proof.json');check(!fs.existsSync(f),'LOCAL_SWEEP_PROOF_ALREADY_EXISTS');atomic(f,p);x.proof_sha256=hash(fs.readFileSync(f));x.status='PASS';x.verdict=p.verdict;x.reason=null;x.runner_sha=prior?null:runnerSha;x.blockers=[];if([reusedSuffix.MODE,inlineRefusals.MODE].includes(p.execution_mode)){x.execution_mode=p.execution_mode;x.source_reference=p.source;}if(prior)x.prior={source:prior.source,sha256:prior.source_sha256};};
 const attest=async()=>{const v=await getHealth('/health/version'),h=await getHealth('/health');check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_SWEEP_TARGET_DRIFT');return v;};
 for(let j=0;j<cells.length;j++)if(r.cells[j].status==='PASS'){
  const x=r.cells[j];check(positive(cells[j],verifyProof(x),identity),'LOCAL_SWEEP_RETAINED_PROOF_SCOPE');
  if(x.prior){const p=cells[j].key==='M06-C04-KM'?await priorC04(cache,cells[j],identity,env):cells[j].key==='N16-KM'?await completedN16.prior(cache,cells[j],identity,env):priorStorefront(cache,cells[j],identity);check(p&&p.source===x.prior.source&&p.source_sha256===x.prior.sha256,'LOCAL_SWEEP_PRIOR_PROOF_DRIFT');}
 }
 // Import a completed independently re-read C04 before any new cell admission.
 const c04=cells.find(c=>c.key==='M06-C04-KM'),x04=r.cells.find(x=>x.key==='M06-C04-KM');
 if(c04&&x04&&x04.status!=='PASS'){
  try{
   const p=await priorC04(cache,c04,identity,env);
   if(p){x04.previous_classification={status:x04.status,reason:x04.reason||null};record(c04,x04,p.proof,p);save();console.log('[VERT CONSERVE] M06-C04-KM ; 14/14 operationnels ; N35 non valide');}
  }catch(e){x04.status='REVIEW_REQUIRED';x04.reason=clean(e);x04.blockers=[x04.reason];save();console.log('[PREUVE C04 A REVOIR - AUCUN REJEU] '+x04.reason);}
 }
 // A separately resumed N16 must be admitted before dispatching any new work.
 const c16=cells.find(c=>c.key==='N16-KM'),x16=r.cells.find(x=>x.key==='N16-KM');
 if(c16&&x16&&x16.status==='REVIEW_REQUIRED'&&identity.sha==='92517d7e43ada372e2467b28a72750caab55974d'&&identity.db_fingerprint==='fe7f91d374d2cd65f0834159'){
  const p=await completedN16.prior(cache,c16,identity,env);
  if(p){
   check(x16.reason==='LOCAL_STOCK_UI_TIMEOUT'&&x16.attempts?.at(-1)?.ended_at,'LOCAL_N16_COMPLETED_LEDGER_SCOPE');
   x16.previous_classification={status:x16.status,reason:x16.reason};record(c16,x16,p.proof,p);save();
   console.log('[VERT CONSERVE] N16-KM ; 11/11 ; cinq refus et composition inchangée ; aucun rejeu');
  }
 }
 // A new policy can reclassify only cells with no unresolved execution.
 // Preserve all previous direct passes, historical proofs, and review holds.
 if(r.strategy)check(r.strategy.version===strategy.version&&JSON.stringify(r.strategy.rows)===JSON.stringify(strategy.rows),'LOCAL_QUALIFICATION_POLICY_DRIFT_REVIEW_FIRST');
 r.strategy=strategy;r.optimization_plan=optimizationPlan(cells,strategy);
 const passMetrics={direct_adapter_attempts:0,suffix_adapter_attempts:0,linked_checkpoint_passes:0,retained_storefront_passes:0,redundant_admissions_skipped:0};
 const verifyReference=x=>{const c=cells.find(c=>c.key===x.key);check(c&&positive(c,verifyProof(x),identity),'LOCAL_QUALIFICATION_REFERENCE_SCOPE');};
 const resolveShared=(x,row)=>{
  if(['PASS','HISTORICAL_RECONCILED','REVIEW_REQUIRED'].includes(x.status))return;
  const was=x.status;
  check(['NOT_RUN','PREREQ','SAFE_RETRY','SHARED_PENDING','COVERED_CANONICAL'].includes(was),'LOCAL_QUALIFICATION_UNCERTAIN_CELL');
  const next=qualification.shareState(row,r.cells,verifyReference);
  if(was==='COVERED_CANONICAL')check(next.status==='COVERED_CANONICAL'&&JSON.stringify(x.shared_proofs)===JSON.stringify(next.proofs),'LOCAL_QUALIFICATION_RETAINED_LINK_DRIFT');
  if(!['SHARED_PENDING','COVERED_CANONICAL'].includes(was)&&x.reason)x.prior_classification={status:was,reason:x.reason,blockers:x.blockers||[]};
  x.status=next.status;x.reason=next.reason;x.blockers=[];x.shared_references=next.references;x.shared_proofs=next.proofs;x.executed_by_mutualization=false;
  if(was!==x.status)console.log((x.status==='COVERED_CANONICAL'?'[COUVERT CANONIQUE] ':'[ATTENTE PREUVE CANONIQUE] ')+x.key+' -> '+next.references.join(','));
 };
 // Resolve the legacy marker before any new transaction. A malformed
 // recovery report is not permission to start M02 again.
 const legacy=r.cells.find(x=>x.key==='M02-KM');
 if(legacy&&legacy.status!=='PASS'){
  try{
   const proof=await retainedLegacyM02(cache,migrating?migrationInspection.oldIdentity:identity,env);
   if(proof){if(legacy.historical)check(legacy.historical.source_sha256===proof.source_sha256,'LOCAL_SWEEP_LEGACY_RETAINED_DRIFT');
    legacy.status='HISTORICAL_RECONCILED';legacy.reason='LOCAL_M02_LEGACY_MIXED_SHA_NO_REPLAY';legacy.blockers=[];legacy.historical=proof;console.log('[VERT HISTORIQUE CONSERVE] M02-KM');
   }else if(legacy.status==='HISTORICAL_RECONCILED')throw Error('LOCAL_SWEEP_LEGACY_FENCE_MISSING');
  }catch(e){legacy.status='REVIEW_REQUIRED';legacy.reason=clean(e);legacy.blockers=[];}
 }
 for(const x of r.cells){const row=byKey.get(x.key);x.qualification_kind=row.kind;if(row.kind==='SHARED')resolveShared(x,row);}
 let frozen=null;
 const quarantineArgs={env,identity,getHealth,...(migrating?{artifactIdentity:migrationInspection.oldIdentity}:{})};
 if(quarantine.archived(cache,identity))frozen=await quarantine.verify(quarantineArgs);
 else if(mode==='dry-run'&&fs.existsSync(stockLock(cache,identity))){check(!r.safety_hold,'LOCAL_SWEEP_SAFETY_HOLD');frozen=await quarantine.isolate(quarantineArgs,r.cells);}
 if(frozen){
  if(r.quarantined_order)check(r.quarantined_order.report_sha256===frozen.report_sha256&&r.quarantined_order.lock_sha256===frozen.lock_sha256,'LOCAL_QUARANTINE_LEDGER_DRIFT');
  r.quarantined_order=frozen;
  if(mode==='dry-run'){const released=quarantine.releaseUnstarted(r.cells);console.log('[ISOLE] '+frozen.reference+' ; '+released.length+' checkpoints non commencés libérés');}
  save();
 }else check(!r.quarantined_order,'LOCAL_QUARANTINE_ARCHIVE_MISSING');
 console.log('[CONTROLE ARCHIVES COMMANDES]');
 let diagnosticOrders=await diagnostic.collect(quarantineArgs,r.cells);console.log('[VERT ARCHIVES COMMANDES] '+diagnosticOrders.length);
 for(const old of r.diagnostic_orders||[]){const fresh=diagnosticOrders.find(x=>x.run_id===old.run_id);check(fresh&&JSON.stringify(fresh)===JSON.stringify(old),'LOCAL_DIAGNOSTIC_ARCHIVE_DRIFT');}
 const isolatePending=async()=>{
  if(mode!=='dry-run'||r.safety_hold||!fs.existsSync(stockLock(cache,identity)))return;
  try{
   const proof=await diagnostic.isolate(quarantineArgs,r.cells);
   if(proof){check(!diagnosticOrders.some(x=>x.cell===proof.cell||x.order.id===proof.order.id),'LOCAL_DIAGNOSTIC_DUPLICATE_QUARANTINE');diagnosticOrders.push(proof);r.diagnostic_orders=diagnosticOrders;save();console.log('[ISOLE DIAGNOSTIC] '+proof.cell+' '+proof.order.reference);}
  }catch(e){if(!fs.existsSync(stockLock(cache,identity)))throw e;console.log('[FENCE CONSERVE] '+clean(e));}
 };
 if(mode==='dry-run'&&!r.safety_hold&&priceRecovery.applies(cache,identity)){
  console.log('[CONTROLE RECONCILIATION PRIX N06]');
  const proof=await priceRecovery.recover(quarantineArgs,r.cells);console.log('[VERT RECONCILIATION PRIX N06]');if(r.price_recovery)check(JSON.stringify(proof)===JSON.stringify(r.price_recovery),'LOCAL_PRICE_RECOVERY_LEDGER_DRIFT');r.price_recovery=proof;save();
 }else if(r.price_recovery)check(priceRecovery.applies(cache,identity),'LOCAL_PRICE_RECOVERY_ARCHIVE_MISSING');
 await isolatePending();
 r.diagnostic_orders=diagnosticOrders;save();
 const verifyFrozen=async()=>{
  if(frozen){const current=await quarantine.verify(quarantineArgs);check(current.report_sha256===frozen.report_sha256&&current.lock_sha256===frozen.lock_sha256,'LOCAL_QUARANTINE_LEDGER_DRIFT');}
  for(const old of diagnosticOrders){const fresh=await diagnostic.verifyFile(quarantineArgs,old.archive,r.cells);check(JSON.stringify(fresh)===JSON.stringify(old),'LOCAL_DIAGNOSTIC_ARCHIVE_DRIFT');}
 };
 if(interrupted){await attest();await verifyFrozen();await recoverPreDispatch(r,cache,identity,env,mode);save();}
 if(mode==='dry-run'&&r.safety_hold){await attest();await verifyFrozen();if(await recoverN33PreflightHold({r,cache,identity,env,file}))save();}
 r.completed_pass=false;r.pass_number++;r.inventory=inventory;r.runner_revisions??=[];r.runner_revisions.push({pass:r.pass_number,sha:runnerSha});
 r.pending_write=await inspectPending(cache,identity,env);save();
 console.log('RAPPORT '+file);
 // A read-only global census first: no order or browser session is created. Dynamic
 // dependencies may become ready during the sweep; the real adapter rechecks all facts.
 const censusStarted=process.hrtime.bigint(),admissionVersion=await attest();r.bulk_admission={mode:'READ_ONLY_NOT_EXECUTION',rows:[]};
 for(let j=0;j<cells.length;j++){
  const c=cells[j],x=r.cells[j],row=byKey.get(x.key);
  if(row.kind==='SHARED'||['PASS','HISTORICAL_RECONCILED','REVIEW_REQUIRED'].includes(x.status))continue;
  if(reusedSuffix.supports(c.profile)){
   try{const source=chooseNominal(c);r.bulk_admission.rows.push({key:c.key,status:source?'READY_SUFFIX':'DEFERRED_NOMINAL_REFERENCE',reason:source?null:'LOCAL_SUFFIX_NOMINAL_REFERENCE_REQUIRED',source:source?.key||null});}
   catch(e){r.bulk_admission.rows.push({key:c.key,status:'BLOCKED',reason:clean(e)});}
   continue;
  }
  const reason=prerequisite(c,inventory,admissionVersion);
  let a={key:c.key,status:reason?'BLOCKED':'NOT_PROBED',reason:reason||null};
  if(!reason&&c.module==='./campaign-local-stock'&&(!r.safety_hold&&!fs.existsSync(stockLock(cache,identity))||mode==='dry-run')){
   const h=registry.handlers[c.profile],p=await require(h.module).admission({env:{...env},identity,getHealth,market:c.market,scenario:c.profile,configuration:c.config,importPrefix:['IMPORT','MIXED_MULTI_PO','MANUAL_IMPORT'].includes(h.family)});
   a={key:c.key,status:p.ready?'READY':'BLOCKED',reason:p.legs.find(x=>x.status==='BLOCKED')?.reason||null,legs:p.legs};
  }
  r.bulk_admission.rows.push(a);console.log('[PREVOL '+a.status+'] '+c.key+(a.reason?' '+a.reason:''));
 }
 passMetrics.bulk_admission_ms=elapsed(censusStarted);save();
 const executionStarted=process.hrtime.bigint();
 let visited=0;
 const emitProgress=()=>{r.progress=progress(r,visited);save();const p=r.progress;console.log('[PROGRESSION] '+p.visited+'/'+p.total+' parcourues | reste '+p.remaining_to_visit+' a parcourir | '+p.covered+'/'+p.total+' couvertes ('+p.coverage_pct+'%) | '+p.remaining_to_prove+' a prouver | '+p.review+' revue | '+p.prereq+' prerequis | '+p.shared_pending+' dependances | '+passMetrics.direct_adapter_attempts+' tirs directs / '+passMetrics.suffix_adapter_attempts+' suffixes');};
 emitProgress();
 for(const j of readyFirst(cells,r.bulk_admission.rows)){
  let visitComplete=true;
  try{
  const c=cells[j],x=r.cells[j];
  if(['PASS','HISTORICAL_RECONCILED','REVIEW_REQUIRED'].includes(x.status))continue;
  const row=byKey.get(x.key);
  if(row.kind==='SHARED'){resolveShared(x,row);save();continue;}
  const version=await attest();
  try{
   if(readonly(c)){const prior=priorStorefront(cache,c,identity);if(prior){record(c,x,prior.proof,prior);passMetrics.retained_storefront_passes++;save();console.log('[VERT CONSERVE] '+c.key);continue;}}
  }catch(e){x.status='REVIEW_REQUIRED';x.reason=clean(e);save();continue;}
  // Consume actual checkpoint refusals from the nominal proof, never rerun its prefix.
  if(inlineRefusals.PROFILES.includes(c.profile)&&c.market==='KM'){
   let consumed=false;
   for(const key of inlineRefusals.sourceKeys(c.profile)){
    const src=r.cells.find(z=>z.key===key&&z.status==='PASS');if(!src)continue;
    const proof=verifyProof(src);
    if(!proof.checkpoint_refusals?.[c.profile])continue;
    try{const p=inlineRefusals.makeResult(c.profile,{key:src.key,sha256:src.proof_sha256,proof},identity);verifyN38Isolated(c,p);record(c,x,p);passMetrics.linked_checkpoint_passes++;console.log('[VERT CHECKPOINT CONSERVE] '+c.key);}
    catch(e){x.status='REVIEW_REQUIRED';x.reason=clean(e);x.blockers=[];}
    save();consumed=true;break;
   }
   if(consumed)continue;
  }
  // N35/N37 are fresh read-only suffixes on a committed, same-market nominal order.
  // No fallback to a full transaction, even if the required source is missing.
  if(reusedSuffix.supports(c.profile)){
   let source;try{source=chooseNominal(c);}catch(e){x.status='REVIEW_REQUIRED';x.reason=clean(e);x.blockers=[];save();continue;}
   if(!source){x.status='PREREQ';x.reason='LOCAL_SUFFIX_NOMINAL_REFERENCE_REQUIRED';x.blockers=[x.reason];save();console.log('[ORANGE] '+c.key+' '+x.reason);continue;}
   r.pending_cell=c.key;x.blockers=[];x.attempts.push({started_at:new Date().toISOString(),runner_sha:runnerSha,execution_mode:reusedSuffix.MODE,source:source.key});save();console.log('[RUNNING SUFFIX] '+c.key+' <- '+source.key);
   try{
    passMetrics.suffix_adapter_attempts++;
    const p=await reusedSuffix.run({env:{...env},identity,getHealth,cell:c,source});await attest();reusedSuffix.assertLink(c,p,source,identity);record(c,x,p);
   }catch(e){x.reason=clean(e);x.status=x.reason==='LOCAL_SUFFIX_PREREQ_MARKED_DOCUMENT_ACTORS'?'PREREQ':'REVIEW_REQUIRED';await attest();}
   x.attempts.at(-1).ended_at=new Date().toISOString();x.attempts.at(-1).status=x.status;x.attempts.at(-1).reason=x.reason||null;r.pending_cell=null;save();console.log((x.status==='PASS'?'[VERT SUFFIX] ':'[ORANGE SUFFIX] ')+c.key+' '+(x.reason||x.verdict));continue;
  }
  let reason=prerequisite(c,inventory,version),shared=null,isolated=null;
  const blockers=[reason].filter(Boolean);
  if(!readonly(c)&&(r.safety_hold||fs.existsSync(stockLock(cache,identity)))){
   blockers.push('LOCAL_SHARED_WRITE_INTENT_RECONCILIATION');
   const census=r.bulk_admission.rows.find(z=>z.key===c.key&&z.status==='BLOCKED');if(census?.reason)blockers.push(census.reason);
  }
  if(c.profile==='M06'){const m=inventory.markets.find(z=>z.market===c.market);if(m?.synthetic_C04_admission?.status!=='FOUND')blockers.push(m?.synthetic_C04_admission?.reason||'LOCAL_C04_EXACT_FIXTURE_REQUIRED');}
  reason=blockers[0]||null;
  if(!reason&&c.profile==='N31'){
   const f1=cells.findIndex(z=>z.profile==='N39F1'&&z.market===c.market);
   if(f1<0||r.cells[f1].status!=='PASS')reason='LOCAL_CAMPAIGN_N31_F1_PROOF_REQUIRED';
   else shared=verifyProof(r.cells[f1]);
  }
  try{isolated=isolatedPrior(cache,c,identity,env.KOMERCE_RECIPE_RUNTIME);}catch(e){blockers.push(clean(e));reason=reason||clean(e);}
  // Actor availability changes after a successful withdrawal/SAV test.
  const reuseAdmission=false;
  if(!reason&&c.module==='./campaign-local-stock'&&!reuseAdmission){
   const h=registry.handlers[c.profile],a=await require(h.module).admission({env:{...env},identity,getHealth,market:c.market,scenario:c.profile,configuration:c.config,importPrefix:['IMPORT','MIXED_MULTI_PO','MANUAL_IMPORT'].includes(h.family)});
   if(!a.ready){reason=a.legs.find(x=>x.status==='BLOCKED')?.reason||'LOCAL_BULK_ADMISSION_REQUIRED';blockers.push(reason);}
  }
  if(reason){x.status='PREREQ';x.reason=reason;x.blockers=[...new Set([...blockers,reason])];save();console.log('[ORANGE] '+c.key+' '+reason);continue;}
  const requestedInline=inlineRefusals.eligible(r.cells,c.key);let inlineIsolatedN38=null;
  if(requestedInline.includes('N38')){
   try{inlineIsolatedN38=isolatedPrior(cache,cells.find(z=>z.key==='N38-KM'),identity,env.KOMERCE_RECIPE_RUNTIME);}catch(e){console.log('[ORANGE CHECKPOINT N38] '+clean(e));}
   if(!inlineRefusals.validIsolatedN38(inlineIsolatedN38,identity)){requestedInline.splice(requestedInline.indexOf('N38'),1);inlineIsolatedN38=null;}
  }
  if(reuseAdmission)passMetrics.redundant_admissions_skipped++;
  const before=new Set(dirs(cache));r.pending_cell=c.key;x.blockers=[];x.attempts.push({started_at:new Date().toISOString(),runner_sha:runnerSha,dispatch_state:'VERIFYING_FROZEN',...(reuseAdmission?{admission_mode:'CENSUS_READY_RUNTIME_REVALIDATES'}:{}),...(requestedInline.length?{inline_requested:requestedInline}:{})});save();console.log('[RUNNING '+(j+1)+'/'+cells.length+'] '+c.key);
  let p;
  try{
   const h=registry.handlers[c.profile];
   if(!readonly(c)){console.log('[CONTROLE QUARANTAINES] '+c.key);await verifyFrozen();console.log('[VERT QUARANTAINES] '+c.key);}
   x.attempts.at(-1).dispatch_state='ADAPTER_ENTERED';save();
   passMetrics.direct_adapter_attempts++;
   p=await require(h.module).run({env:{...env,KOMERCE_RECIPE_HEADLESS:'1'},identity,getHealth,market:c.market,scenario:c.profile,branch:c.branch,configuration:c.config,importPrefix:['IMPORT','MIXED_MULTI_PO','MANUAL_IMPORT'].includes(h.family),...(requestedInline.length?{inlineRefusals:requestedInline}:{}),...(inlineIsolatedN38?{inlineIsolatedN38}:{}),...(shared?{sharedRefundProof:shared}:{}),...(isolated?{retainedIsolatedProof:isolated}:{})});
   await attest();if(!readonly(c))await verifyFrozen();
   if(positive(c,p,identity)){check(readonly(c)||!fs.existsSync(stockLock(cache,identity)),'LOCAL_SWEEP_PASS_WITH_PENDING_INTENT');record(c,x,p);}
   else{
    x.reason=p?.results?.[0]?.reason||'LOCAL_SWEEP_RETURNED_NOT_PROVEN';x.status='REVIEW_REQUIRED';
    if(readonly(c)&&scope(c,p,identity)&&p.verdict==='LOCAL_STOREFRONT_TRANCHE_INCOMPLETE'&&p.results[0].verdict==='PREREQ_MISSING')x.status='SAFE_RETRY';
    else if(!readonly(c)&&!fs.existsSync(stockLock(cache,identity)))r.safety_hold=true;
   }
  }catch(e){
   x.reason=clean(e);x.status='REVIEW_REQUIRED';
   if(c.module==='./campaign-local-stock'&&safePrewrite(cache,before,c,identity))x.status='SAFE_RETRY';
   else if(!readonly(c)&&!fs.existsSync(stockLock(cache,identity)))r.safety_hold=true;
   else if(readonly(c))r.safety_hold=true;
   await attest();
   if(!readonly(c)&&(frozen||diagnosticOrders.length)){try{await verifyFrozen();}catch(e){r.safety_hold=true;x.reason=clean(e);x.status='REVIEW_REQUIRED';}}
   if(!readonly(c)&&x.status==='REVIEW_REQUIRED'&&!requestedInline.length&&mode==='dry-run'&&!r.safety_hold)await isolatePending();
  }
  // If the source failed after a possible write, never replay its requested side probes.
  for(const key of inlineRefusals.holdUncertain(r.cells,requestedInline,x.status,c.key))console.log('[REVUE CHECKPOINT] '+key);
  x.attempts.at(-1).ended_at=new Date().toISOString();x.attempts.at(-1).status=x.status;x.attempts.at(-1).reason=x.reason||null;r.pending_cell=null;save();
  console.log((x.status==='PASS'?'[VERT] ':'[ROUGE] ')+c.key+' '+(x.reason||x.verdict));
  }catch(e){visitComplete=false;throw e;}finally{if(visitComplete&&r.pending_cell===null){visited++;emitProgress();}}
 }
 for(const x of r.cells){const row=byKey.get(x.key);if(row.kind==='SHARED')resolveShared(x,row);}
 emitProgress();await attest();r.pending_write=await inspectPending(cache,identity,env);r.completed_pass=true;r.verdict='LOCAL_EXHAUSTIVE_SWEEP_REVIEW_REQUIRED';
 r.pass_metrics??=[];r.pass_metrics.push({pass:r.pass_number,runner_sha:runnerSha,elapsed_ms:elapsed(passStarted),execution_and_readback_ms:elapsed(executionStarted),...passMetrics,scope:'OBSERVED_SWEEP_NOT_COMPARATIVE_SPEEDUP'});save();
 console.log(JSON.stringify({report:file,pass_number:r.pass_number,qualification:{version:strategy.version,planned_executions:strategy.planned_executions,counts:strategy.counts},summary:r.summary,progress:r.progress,optimization_plan:r.optimization_plan,pass_metrics:r.pass_metrics.at(-1),safety_hold:r.safety_hold,pending_write:r.pending_write,quarantined_order:r.quarantined_order||null,diagnostic_orders:r.diagnostic_orders||[],price_recovery:r.price_recovery||null},null,2));
 return {report:file,pass_number:r.pass_number,summary:r.summary,progress:r.progress,optimization_plan:r.optimization_plan,pass_metrics:r.pass_metrics.at(-1),safety_hold:r.safety_hold,pending_write:r.pending_write,quarantined_order:r.quarantined_order||null,diagnostic_orders:r.diagnostic_orders||[],price_recovery:r.price_recovery||null,certified:false,verdict:r.verdict};
}
module.exports={cleanN33Admissions,recoverN33PreflightHold,readyFirst,priorC04,progress,interruptionCandidate,run,readonly,expected,positive,prerequisite,safePrewrite,summary,priorStorefront,isolatedPrior,reuseRelayAdmission,executionIndices,validatePickupEffectProof,optimizationPlan};
