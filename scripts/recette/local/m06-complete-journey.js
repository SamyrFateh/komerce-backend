/** @komerce-arch-lite
 * @role g6-local-m06-complete-journey
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Run all 14 local M06 stages through the permanent journal and pinned canonical gestures.
 * @impact-areas recette, orders, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process'),{createRequire}=require('node:module');
const journal=require('./recipe-journal'),{graphFor}=require('../canonical/stage-registry');
const {hash,childEnv,verifiedEvidence,evidenceFile}=require('./m06-stage-checkpoint');
const {runBuyer}=require('./m06-buyer-adapter');
const ids=graphFor('M06').order;
const GROUPS=Object.freeze([
 {name:'early',stages:ids.slice(1,5)},
 {name:'receipt',stages:ids.slice(5,7)},
 ...['kombox','departure','forwarder','customs','relay','pickup','sav'].map((name,i)=>({name,stages:[ids[i+7]]}))
]);
const EMAILS=Object.freeze({client:'g6-e2e-60bc319d@komerce.test',relay:'e2emt4sbc7iea41-collect-9249@komerce.test',hub:'e2e.chromium.hub@recette.komerce.invalid',director:'e2e-hub-director@komerce.test',forwarder:'e2e-agent-transitaire@komerce.test',admin:'admin@komerce.km'});
const ROLES={client:'client',relay:'agent_relais',hub:'agent_hub',director:'agent_hub',forwarder:'agent_transitaire',admin:'admin'};
const check=(v,code)=>{if(!v)throw Error(code)};
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
function groupFor(stage){return GROUPS.find(g=>g.stages.includes(stage))||null;}
function assertAccounts(accounts){check(accounts&&Object.keys(EMAILS).every(k=>accounts[k]?.email===EMAILS[k]&&typeof accounts[k].password==='string'&&accounts[k].password.length>0),'LOCAL_FULL_CAMPAIGN_VAULT_REQUIRED');return accounts;}
function journalState(cache,identity,{historicalRetest=false}={}){
 const dir=path.join(cache,'m06-permanent-'+identity.db_fingerprint);
 if(!fs.existsSync(dir))return null;
 const initial=read(path.join(dir,'000000.json')).event.context;
 // A completed historical campaign may be inspected under its ORIGINAL SHA only for retest.
 const historicalSha=historicalRetest?require('./m06-stage-checkpoint').historicalRetestSha(initial,identity):identity.sha;
 const context={...initial,scenario_id:'M06',market:'KM',sha:historicalSha,db_fingerprint:identity.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
 return {dir,context,state:journal.inspect(dir,context)};
}
function assertGroupEvidence(root,proofs){
 for(const g of GROUPS){
  const e=proofs[g.stages.at(-1)];if(!e)continue;
  const dir=path.join(root,g.name);
  check(e.group===g.name&&path.resolve(e.artifacts_dir)===path.resolve(dir),'LOCAL_GROUP_EVIDENCE_PATH_DRIFT');
  check(hash(fs.readFileSync(path.join(dir,'progress.json')))===e.progress_sha256,'LOCAL_GROUP_PROGRESS_HASH_DRIFT_'+g.name);
  if(e.report_sha256)check(hash(fs.readFileSync(path.join(dir,'report.json')))===e.report_sha256,'LOCAL_GROUP_REPORT_HASH_DRIFT_'+g.name);
 }
}
async function runJourney({env,identity,getHealth,diagnose,mode}){
 const cache=env.KOMERCE_RECIPE_CACHE,root=env.KOMERCE_RECIPE_RUNTIME;
 check(path.isAbsolute(cache)&&path.isAbsolute(root)&&path.isAbsolute(env.KOMERCE_RECIPE_CHROME),'LOCAL_CAMPAIGN_CONFIG_INVALID');
 check(GROUPS.flatMap(g=>g.stages).join(',')===ids.slice(1).join(',')&&ids.length===14,'LOCAL_STAGE_REGISTRY_DRIFT');
 for(const g of GROUPS)check(fs.existsSync(path.join(__dirname,'adapters',g.name+'.cjs')),'LOCAL_M06_ADAPTER_MISSING_'+g.name);
 const accounts=assertAccounts(JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'null'));
 delete env.KOMERCE_RECIPE_ACCOUNTS;
 check(!fs.existsSync(path.join(cache,'m06-v2-checkout-'+identity.db_fingerprint+'.json')),'LOCAL_HISTORIC_LEDGER_RECONCILE_FIRST');
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg');
 const newDb=()=>new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 let db=null;
 const closeDb=async()=>{if(db){const old=db;db=null;await old.end();}};
 const q=async(s,p=[])=>(await db.query(s,p)).rows;
 const runtime=async()=>{
  // The parent must not carry a pooled HTTP socket or an idle PG session over a long Chromium actor.
  await closeDb();
  const part=async(label,fn)=>{try{return await fn();}catch(e){throw Error(transitionFailure(e,label));}};
  db=newDb();
  // pg may signal a disconnected idle connection via an error event; query/readback must still fail closed.
  db.on('error',()=>{});
  await part('PG_CONNECT',()=>db.connect());
  const h=await part('HTTP_HEALTH',()=>getHealth('/health'));
  const v=await part('HTTP_VERSION',()=>getHealth('/health/version'));
  const f=await part('PG_FINGERPRINT',()=>req('./services/target-identity').computeDbFingerprint(db));
  const t=await part('PG_SOCKET',()=>q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro"));
  check(h?.target?.db_fingerprint===identity.db_fingerprint&&h.target.identity?.komerce_env==='test'&&!h.target.identity.railway_environment&&v?.commit===identity.sha&&v.flags?.stripe_mode==='test','LOCAL_CAMPAIGN_HTTP_TARGET_DRIFT');
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t[0],f,identity.db_fingerprint);
 };
 let j,transition='CONNECT';
 try{
  await runtime();
  for(const [key,email] of Object.entries(EMAILS)){
   const a=await q('SELECT u.id,u.role,EXISTS(SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=u.id) AS test_account FROM users u WHERE u.email=$1',[email]);
   check(a.length===1&&a[0].role===ROLES[key]&&(!['client','relay'].includes(key)||a[0].test_account===true),'LOCAL_ACTOR_PREFLIGHT_'+key.toUpperCase());
  }
  transition='READ_JOURNAL';j=journalState(cache,identity,{historicalRetest:mode==='retest'});
  if(mode==='retest'){
   check(j?.state.completed.length===14&&!j.state.pending,'LOCAL_RETEST_REQUIRES_COMPLETED_CAMPAIGN');
   // Verify original summary, proof hashes and artifacts before any operation on the old run.
   require('./m06-stage-checkpoint').completedCampaign(cache,j.dir,identity,{historicalRetest:true});
  }
  if(mode==='resume')check(j,'LOCAL_NO_JOURNAL_TO_RESUME');
  check(!j?.state.pending||(mode==='resume'&&((j.state.completed.length===4&&j.state.pending.stage_id==='M06_MANUAL_PURCHASE')||(j.state.completed.length===8&&j.state.pending.stage_id==='M06_SHIPMENT_HANDOVER')||(j.state.completed.length===9&&j.state.pending.stage_id==='M06_FORWARDER')||(j.state.completed.length===10&&j.state.pending.stage_id==='M06_CUSTOMS')||(j.state.completed.length===12&&j.state.pending.stage_id==='M06_CLIENT_PICKUP')||(j.state.completed.length===13&&j.state.pending.stage_id==='M06_SAV_ORACLE'))),'LOCAL_RECONCILIATION_REQUIRED');
  if(!j?.state.completed.length){
   const d=await diagnose();
   check(d.visibility_ready===true,'LOCAL_BOUTIQUE_NOT_READY');
   env.KOMERCE_RECIPE_CLIENT_PASSWORD=accounts.client.password;
   await closeDb();await runBuyer({env,identity:d,getHealth});
   j=journalState(cache,identity);
  }
  check(j?.state.completed[0]?.stage_id==='BUYER','LOCAL_BUYER_PROOF_MISSING');
  const runRoot=path.join(cache,'m06-permanent-run-'+j.context.run_id);
  fs.mkdirSync(runRoot,{recursive:true});
  const update=()=>{j.state=journal.inspect(j.dir,j.context);const p=verifiedEvidence(cache,j.state);assertGroupEvidence(runRoot,p);return p;};
  transition='VERIFY_EVIDENCE';let proofs=update();
  const original=proofs.BUYER;
  check(['M06_BUYER_V2_PASS','LOCAL_BUYER_CHROMIUM_PG_PASS'].includes(original.verdict)&&original.order_http?.status===201&&original.post_sent===1&&original.fixture?.quantity===3&&original.fixture?.product_id&&original.fixture?.sku_id&&original.fixture?.supplier_id,'LOCAL_BUYER_PROOF_INVALID');
  const buyerProof={...original,verdict:'M06_BUYER_V2_PASS',fixture:{...original.fixture,product_ref:'E2E-M06-DUO1-LOCAL'}};
  const order=buyerProof.order;
  transition='VERIFY_SIMULATION_SCOPE';await runtime();
  const simulationScope=await require('./m06-simulation-contract').readScope(db,order);
  console.log('[VERT] Scope commande exact : '+(simulationScope||'historique NULL'));
  const bindScope=async()=>{
   transition='BIND_PO_QUERY';
   const p=await q(`SELECT po.id AS po_id,po.supplier_id,po.trigger_mode,pl.product_sku_id,pl.quantity,pl.confirmed_quantity,pl.supplier_unit_price,pl.supplier_currency
    FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1`,[order.id]);
   check(p.length===1&&p[0].supplier_id===buyerProof.fixture.supplier_id&&p[0].product_sku_id===buyerProof.fixture.sku_id&&p[0].trigger_mode==='manual'&&Number(p[0].quantity)===3&&Number(p[0].confirmed_quantity)===3&&Number(p[0].supplier_unit_price)===25&&p[0].supplier_currency==='AED','LOCAL_CAMPAIGN_PO_SCOPE_DRIFT');
   transition='BIND_HUB_ACTORS';const a=await q("SELECT id,email FROM users WHERE email=ANY($1::text[]) AND role='agent_hub'",[[EMAILS.hub,EMAILS.director]]);
   check(a.length===2,'LOCAL_HUB_SCOPE_ACTORS_MISSING');
   return {order_id:order.id,reference:order.reference,po_id:p[0].po_id,product_ref:'E2E-M06-DUO1-LOCAL',sku_id:buyerProof.fixture.sku_id,supplier_id:buyerProof.fixture.supplier_id,
    director_id:a.find(z=>z.email===EMAILS.director).id,hub_agent_id:a.find(z=>z.email===EMAILS.hub).id,quantity:3,total:75,currency:'AED'};
  };
  const emit=()=>{const result={scenario:'M06',sha:identity.sha,db_fingerprint:identity.db_fingerprint,order:buyerProof.order,run_id:j.context.run_id,
    steps:ids.map(id=>({id,state:j.state.completed.some(c=>c.stage_id===id)?'PASS':j.state.pending?.stage_id===id?'RECONCILE_REQUIRED':'PENDING'})),
    next_stage:j.state.next_stage,verdict:j.state.completed.length===14?'LOCAL_M06_TECHNICAL_14_OF_14':'NOT_PROVEN',full_chain_certified:false,external_effects:false};
    fs.writeFileSync(path.join(runRoot,'journey.json'),JSON.stringify(result,null,2));return result;};
  transition='WRITE_SUMMARY';if(mode!=='retest')emit(); // Never overwrite the historical summary with the current runtime SHA.
  let departureResume=null;
  if(j.state.pending?.stage_id==='M06_SHIPMENT_HANDOVER'){
   const departureOut=path.join(runRoot,'departure');
   const priorReport=read(path.join(departureOut,'report.json'));
   if(mode==='resume'&&[2,3].includes(priorReport.events?.length)){
    transition='RECONCILE_ATTACHED_DEPARTURE';
    departureResume=require('./m06-stage-checkpoint').validateAttachedDeparture({out:departureOut,state:j.state,reference:order.reference});
   }else{
   transition='RECONCILE_DEPARTURE';
   await runtime();const scope=await bindScope();await closeDb();
   j.state=require('./m06-stage-checkpoint').reconcileDeparture({...scope,simulationScope,buyerProof,pg:env.KOMERCE_RECIPE_PG_PASSWORD,
    sha:identity.sha,fingerprint:identity.db_fingerprint,root,out:path.join(runRoot,'departure'),
    journal:{dir:j.dir,context:j.context,cache,name:'departure',group:['M06_SHIPMENT_HANDOVER']}});
   transition='VERIFY_RECONCILED_DEPARTURE';proofs=update();emit();
   }
  }
  if((mode==='resume'||mode==='retest')&&j.state.completed.length>1){
   transition='REVALIDATE_LAST_CHECKPOINT';
   const last=j.state.completed.at(-1),proof=proofs[last.stage_id];
   const group=groupFor(last.stage_id);
   const reportPath=path.join(runRoot,group.name,'report.json');
   const report=fs.existsSync(reportPath)?read(reportPath):null;
   await closeDb();const worker=spawnSync(process.execPath,['--require',path.join(__dirname,'runner-network-guard.cjs'),path.join(__dirname,'m06-stage-oracle.js')],{
    input:JSON.stringify({root,pg:env.KOMERCE_RECIPE_PG_PASSWORD,sha:identity.sha,fp:identity.db_fingerprint,stage:last.stage_id,order,simulationScope,purchaseSentResume:mode==='resume'&&j.state.completed.length===4&&j.state.pending?.stage_id==='M06_MANUAL_PURCHASE',fixture:buyerProof.fixture,report,po_id:proof.oracle?.po_id||null,director_email:EMAILS.director}),
    encoding:'utf8',env:childEnv(),windowsHide:true,timeout:60000,maxBuffer:1024*1024});
   if(worker.error||worker.status!==0){
    const reason=String(worker.stderr||'').trim();
    throw Error('LOCAL_RESUME_READBACK_REFUSED_'+(/^[A-Z0-9_]+$/.test(reason)?reason:'ORACLE_FAILED'));
   }
   const result=JSON.parse(worker.stdout.trim());
   check(result.stage_id===last.stage_id&&result.order_id===order.id&&result.order_reference===order.reference&&result.independent_pg_readback===true,'LOCAL_RESUME_READBACK_SCOPE_DRIFT');
   console.log('[VERT] REPRISE : '+j.state.completed.length+'/14 checkpoints relus, commande '+order.reference+' conservee');
  }
  if(mode==='retest'){
   transition='RETEST_PREFLIGHT';
   const old=require('./m06-stage-checkpoint').completedCampaign(cache,j.dir,identity,{historicalRetest:true});
   const archiveRoot=path.join(cache,'m06-permanent-history-'+identity.db_fingerprint);
   const archived=path.join(archiveRoot,j.context.run_id);
   check(!fs.existsSync(archived),'LOCAL_RETEST_ARCHIVE_ALREADY_EXISTS');
   const d=await diagnose();check(d.visibility_ready===true,'LOCAL_BOUTIQUE_NOT_READY');
   await runtime();
   const history=require('./m06-stage-checkpoint').retestHistory(cache,identity);
   const rows=await q("SELECT DISTINCT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.reference_v2_unit_count,(SELECT COALESCE(sum(oi.qty_collected),0)::int FROM order_items oi WHERE oi.order_id=o.id) AS collected_units,(SELECT count(*)::int FROM pickup_client_session_items p WHERE p.order_id=o.id AND p.collection_scan_id IS NOT NULL) AS collection_proofs FROM orders o JOIN order_items i ON i.order_id=o.id WHERE i.product_id=$1 AND o.reference_v2_unit_count IS NOT NULL",[old.buyer.fixture.product_id]);
   const account=await q("SELECT o.user_id,o.relais_id FROM orders o JOIN users u ON u.id=o.user_id AND u.email=$2 WHERE o.id=$1",[old.state.order.order_id,EMAILS.client]);
   check(account.length===1,'LOCAL_RETEST_CLIENT_SCOPE_DRIFT');
   require('./m06-stage-checkpoint').assertRetestOrders(rows,[...history,old],old.buyer.fixture,account[0]);
   const live=await q("SELECT 1 FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[account[0].user_id,account[0].relais_id]);
   check(live.length===0,'LOCAL_RETEST_ACTIVE_PICKUP_SESSION');
   await closeDb();
   // Only the completed, verified journal is moved. All run evidence stays in place.
   fs.mkdirSync(archiveRoot,{recursive:true});
   const previousRun=j.context.run_id;
   fs.renameSync(j.dir,archived);
   journal.create(j.dir,{...j.context,sha:identity.sha,run_id:require('node:crypto').randomUUID()});
   console.log('[VERT] CAMPAGNE PRECEDENTE ARCHIVEE '+previousRun+' — aucune donnee metier modifiee');
   // Re-enter the standard engine with a fresh journal, not a replay of a stage.
   env.KOMERCE_RECIPE_ACCOUNTS=JSON.stringify(accounts);
   return await runJourney({env,identity,getHealth,diagnose,mode:'test'});
  }
  while(j.state.next_stage){
   const retryPurchase=mode==='resume'&&j.state.completed.length===4&&j.state.pending?.stage_id==='M06_MANUAL_PURCHASE';
   const retryForwarder=mode==='resume'&&j.state.completed.length===9&&j.state.pending?.stage_id==='M06_FORWARDER';
   const retryCustoms=mode==='resume'&&j.state.completed.length===10&&j.state.pending?.stage_id==='M06_CUSTOMS';
   const retrySav=mode==='resume'&&j.state.completed.length===13&&j.state.pending?.stage_id==='M06_SAV_ORACLE';
   const retryPickup=mode==='resume'&&j.state.completed.length===12&&j.state.pending?.stage_id==='M06_CLIENT_PICKUP';
   check(!j.state.pending||departureResume||retryPurchase||retryForwarder||retryCustoms||retryPickup||retrySav,'LOCAL_RECONCILIATION_REQUIRED');
   const g=groupFor(j.state.next_stage);check(g,'LOCAL_STAGE_ADAPTER_MISSING');
   transition='ATTEST_'+j.state.next_stage;await runtime();const completed=j.state.completed.map(c=>c.stage_id);
   const scope=g.name==='early'?{}:await bindScope();
   if(['forwarder','customs','relay','pickup','sav'].includes(g.name)){
    const binding=proofs.M06_SHIPMENT_HANDOVER?.oracle?.shipment_binding;
    check(require('./m06-stage-checkpoint').isShipmentReference(binding?.shipment_ref),'LOCAL_AUTHENTICATED_SHIPMENT_BINDING_REQUIRED');
    scope.shipment_binding=binding;
   }
   transition='BIND_ADAPTER_'+g.name.toUpperCase();const c=k=>accounts[k];
   const params={early:{accounts},receipt:{...c('hub'),director:c('director').email,directorPassword:c('director').password},kombox:c('hub'),departure:c('hub'),forwarder:c('forwarder'),customs:{actors:{admin:c('admin'),agent_hub:c('hub')}},relay:{actors:{admin:c('admin'),agent_relais:c('relay')}},pickup:{actors:{client:c('client'),agent_relais:c('relay')}},sav:{actors:{agent_relais:c('relay')}}}[g.name];
   const out=path.join(runRoot,g.name);
   let purchaseResume=null,forwarderResume=null,customsResume=null,pickupResume=null,savResume=null;
   if(retrySav){
    transition='RECONCILE_SAV_READ_ONLY';
    savResume=require('./m06-stage-checkpoint').validateSavReadResume({out,state:j.state,reference:order.reference});
   }
   if(retryPurchase){
    transition='RECONCILE_PURCHASE_SENT';
    check(simulationScope==='G6-LOCAL','LOCAL_PURCHASE_RESUME_SCOPE');
    purchaseResume=require('./m06-stage-checkpoint').validatePurchaseSentResume({out,state:j.state,reference:order.reference,orderId:order.id,poId:proofs.HUB_COMMITMENT.oracle.po_id});
   }
   if(retryForwarder){
    transition='RECONCILE_FORWARDER_NO_WRITE';
    forwarderResume=require('./m06-stage-checkpoint').validateForwarderNoWrite({out,reference:order.reference,state:j.state});
   }
   if(retryCustoms){
    transition='RECONCILE_CUSTOMS_NO_WRITE';
    customsResume=require('./m06-stage-checkpoint').validateCustomsNoWrite({out,reference:order.reference,state:j.state});
   }
   if(retryPickup){
    transition='RECONCILE_PICKUP_CREDENTIAL_ONLY';
    pickupResume=require('./m06-stage-checkpoint').validatePickupResume({out,reference:order.reference,state:j.state});
    if(pickupResume.kind==='OPEN_PARTIAL')await require('./m06-stage-checkpoint').inspectOpenPickup(db,{orderId:order.id,reference:order.reference,actorEmail:EMAILS.relay,resume:pickupResume});
   }
   if(fs.existsSync(out)){
    // Preserve every old attempt; pending Forwarder requires a no-write proof.
    const history=path.join(runRoot,'attempt-history');fs.mkdirSync(history,{recursive:true});
    const archived=path.join(history,g.name+'-'+Date.now());
    fs.renameSync(out,archived);
    if(departureResume)departureResume.archived=archived;
    if(purchaseResume)purchaseResume.archived=archived;
    if(forwarderResume)forwarderResume.archived=archived;
    if(customsResume)customsResume.archived=archived;
    if(pickupResume)pickupResume.archived=archived;
    if(savResume)savResume.archived=archived;
   }
   fs.mkdirSync(out);
   const payload={...scope,...params,simulationScope,departureResume,komBoxOverlay:env.KOMERCE_RECIPE_HUB_OVERLAY_SHA256||null,qrOverlay:env.KOMERCE_RECIPE_HUB_QR_OVERLAY_SHA256||null,purchaseResume,writerOverlaySha:env.KOMERCE_RECIPE_HUB_WRITER_OVERLAY_SHA256||null,forwarderResume,customsResume,pickupResume,savResume,buyerProof,pg:env.KOMERCE_RECIPE_PG_PASSWORD,fingerprint:identity.db_fingerprint,sha:identity.sha,root,chrome:env.KOMERCE_RECIPE_CHROME,run:path.basename(runRoot),slow:450,pause:1,out,completed,
    journal:{dir:j.dir,context:j.context,cache,name:g.name,group:g.stages}};
   transition='EXECUTE_'+g.name.toUpperCase();await closeDb();
   const child=await runActor(process.execPath,['--require',path.join(__dirname,'runner-network-guard.cjs'),path.join(__dirname,'adapters',g.name+'.cjs')],{
    cwd:root,input:Buffer.from(JSON.stringify(payload)).toString('base64')+'\n',env:childEnv(),windowsHide:true});
   transition='VERIFY_JOURNAL_'+g.name.toUpperCase();j.state=journal.inspect(j.dir,j.context);
   emit();
   if(j.state.pending&&savResume){
    const failed=path.join(runRoot,'attempt-history','sav-recovery-'+Date.now());fs.renameSync(out,failed);fs.renameSync(savResume.archived,out);
   }
   if(j.state.pending&&departureResume){
    const marker=path.join(runRoot,'m06-local-departure-'+order.reference+'.write-journal.json');
    if(hash(fs.readFileSync(marker))===departureResume.marker_sha256){const failed=path.join(runRoot,'attempt-history','departure-recovery-'+Date.now());fs.renameSync(out,failed);fs.renameSync(departureResume.archived,out);}
   }
   if(j.state.pending&&pickupResume?.kind==='OPEN_PARTIAL'){
    const marker=path.join(runRoot,'m06-local-pickup-'+order.reference+'.write-journal.json');
    if(hash(fs.readFileSync(marker))===pickupResume.marker_sha256){const failed=path.join(runRoot,'attempt-history','pickup-recovery-'+Date.now());fs.renameSync(out,failed);fs.renameSync(pickupResume.archived,out);}
   }
   if(child.status!==0||child.error||j.state.pending){console.error('[DIAG ACTOR] '+JSON.stringify({group:g.name,exit:child.status??null,signal:child.signal??null,error:child.error?transitionFailure(child.error,'CHILD'):null}));console.error('RAPPORT '+path.join(runRoot,'journey.json'));throw Error(j.state.pending?'LOCAL_RECONCILIATION_REQUIRED':'LOCAL_M06_CHILD_BLOCKED_'+g.name.toUpperCase());}
   check(g.stages.every(id=>j.state.completed.some(c=>c.stage_id===id)),'LOCAL_M06_CHILD_INCOMPLETE_'+g.name.toUpperCase());
   transition='VERIFY_EVIDENCE_'+g.name.toUpperCase();proofs=update();if(g.name==='departure')departureResume=null;
  }
  const result=emit();console.log('[VERT] M06 14/14 technique local — revue finale independante requise');
  return {...result,report:path.join(runRoot,'journey.json'),limits:['One qualified manual synthetic seller; no multi-seller proof','Simulated physical operations, internal supplier payment authorization only','SAV eligibility only; not staging certification']};
 }catch(e){
  const reason=transitionFailure(e,transition);
  console.error('[ROUGE] '+reason);
  if(j)console.error('JOURNAL '+j.dir);
  throw Error(reason);
 }finally{delete env.KOMERCE_RECIPE_CLIENT_PASSWORD;await closeDb().catch(()=>{});}
}
// Wait without freezing the parent event loop. Keep the child output live and send credentials only through stdin.
function runActor(executable,args,{input,...options}){
 return new Promise(resolve=>{
  let child;
  try{child=spawn(executable,args,{...options,stdio:['pipe','inherit','inherit']});}
  catch(e){resolve({status:null,error:e});return;}
  let error;
  child.once('error',e=>{error=e;});
  child.stdin.on('error',e=>{error=e;});
  child.once('close',(status,signal)=>resolve({status,signal,error}));
  child.stdin.end(input);
 });
}
// Allow only known code-like diagnostics. Never emit raw SQL, credential values or response bodies.
function transitionFailure(e,phase){
 const safePhase=/^[A-Z0-9_]+$/.test(phase)?phase:'UNKNOWN';
 const message=String(e?.message||'');
 const code=String(e?.code||'');
 const causeCode=String(e?.cause?.code||'');
 const reason=/^(?:LOCAL|G6)_[A-Za-z0-9_]+$/.test(message)?message.toUpperCase():
  /^(?:UND_ERR_[A-Z_]+|E[A-Z0-9_]{2,30})$/.test(causeCode)?causeCode:
  /^[A-Z0-9_]{2,64}$/.test(code)?code:
  ['TypeError','ReferenceError','SyntaxError','RangeError'].includes(e?.name)?e.name.toUpperCase():'UNCLASSIFIED';
 return 'LOCAL_TRANSITION_'+safePhase+'_'+reason;
}
module.exports={GROUPS,groupFor,assertAccounts,journalState,runJourney,transitionFailure,runActor};
