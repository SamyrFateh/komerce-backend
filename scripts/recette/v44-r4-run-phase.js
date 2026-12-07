/** @komerce-arch-lite
 * @role v44-r4-run-phase
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Owner-selected M01 continuation; strict ordered steps, durable checkpoints, no automatic retry.
 * @db-write none
 * @impact-areas staging-only, logistics, payment
 */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const PREFIX='[staging-op] v44-r4-M01-KZSJS56 ';
const FRESH_PREFIX='[staging-op] v44-r4-fresh-M01-KM ';
const M06_PREFIX='[staging-op] v44-r4-fresh-M06-KM ';
const freshPrefix=title=>title.startsWith(M06_PREFIX)?M06_PREFIX:FRESH_PREFIX;
const MODES=Object.freeze([
 'qualify','scan-handover','transition-handover','carrier-accept',
 'forwarder-received','tracking','carrier-loaded','carrier-departed','in-transit','arrived',
 'customs-create','customs-link','customs-amount','customs-release','local-delivery','relay-receipt',
 'pickup','cash-declare','cash-receive','cash-control',
]);
const LOGISTICS=Object.freeze(MODES.slice(0,16));
const CASH=Object.freeze(MODES.slice(17));
const check=(condition,code)=>{if(!condition)throw Error('V44_R4_PHASE_'+code)};
function plan(title){
 check(typeof title==='string'&&(title.startsWith(PREFIX)||title.startsWith(FRESH_PREFIX)||title.startsWith(M06_PREFIX)),'TITLE_INVALID');
 const m06=title.startsWith(M06_PREFIX);
 const phase=title.slice(title.startsWith(PREFIX)?PREFIX.length:freshPrefix(title).length);
 if(m06)check(phase==='logistics'||phase==='pickup'||LOGISTICS.includes(phase),'M06_MODE_INVALID');
 if(phase==='logistics')return LOGISTICS.slice();
 if(phase==='pickup-recover'&&title.startsWith(FRESH_PREFIX))return ['pickup'];
 if(phase==='prequalify-cash'||phase==='pickup-reconcile')return [phase];
 if(phase==='cash')return ['prequalify-cash',...CASH];
 check(MODES.includes(phase),'MODE_INVALID');
 return [phase];
}
function nativeM06Mode(env,mode){
 const f=require('./canonical/m06-staging-rehearsal-inputs');
 if(env.G6_V44_M06_NATIVE!=='1'||env.R4_ISSUE_TITLE!==f.NATIVE_TITLE||!['qualify',...LOGISTICS.slice(1),'pickup'].includes(mode))return false;
 f.assertRehearsalInputs(env);return true;
}
function proofFor(mode,env){
 return {'scan-handover':env.G6_V44_R4_SCAN_PROOF_REF,'transition-handover':env.G6_V44_R4_HANDOFF_PROOF_REF,
 'carrier-accept':env.G6_V44_R4_ACCEPTED_PROOF_REF}[mode];
}
function verdict(mode){
 if(mode==='pickup-reconcile')return 'V44_R4_M01_PICKUP_RECONCILE_READ_ONLY';
 if(mode==='prequalify-cash')return 'V44_R4_M01_CASH_PREQUAL_API_PG_READ_ONLY';
 if(mode==='qualify')return 'V44_R4_M01_CHECKPOINT_API_PG_READ_ONLY';
 if(mode==='scan-handover')return 'V44_R4_M01_HUB_HANDOVER_SCAN_API_PG_PASS';
 if(mode==='transition-handover')return 'V44_R4_M01_HUB_HANDOVER_API_PG_PASS';
 if(mode==='carrier-accept')return 'V44_R4_M01_CARRIER_ACCEPTED_API_PG_PASS';
 if(MODES.slice(4,10).includes(mode))return 'V44_R4_M01_TRANSPORT_STEP_API_PG_PASS';
 if(MODES.slice(10,15).includes(mode))return 'V44_R4_M01_CUSTOMS_STEP_API_PG_PASS';
 if(mode==='relay-receipt')return 'V44_R4_M01_RELAY_RECEIPT_API_PG_PASS';
 if(mode==='pickup')return 'V44_R4_M01_PICKUP_API_PG_PASS';
 if(CASH.includes(mode))return 'V44_R4_M01_CASH_STEP_API_PG_PASS';
 throw Error('V44_R4_PHASE_VERDICT_UNKNOWN');
}
function freshScope(env){
 const record=JSON.parse(fs.readFileSync(env.G6_V44_R4_FRESH_CHECKPOINT,'utf8'));
 const evidence_sha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(env.G6_V44_R4_FRESH_DEPARTURE_REPORT)).digest('hex');
 const checkpoint=require('./v44-r4-m01-checkpoint').checkpointFromFreshHub(record,{
  scenario_id:env.G6_CANONICAL_SCENARIO,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:env.G6_CANONICAL_DB_FINGERPRINT,run_id:env.G6_V44_R4_FRESH_SOURCE_RUN,evidence_sha256
 });
 const prefix='SIM-STAGING-R4-'+checkpoint.order_reference;
 return {checkpoint,db_fingerprint:record.db_fingerprint,source_run_id:record.source_run_id,evidence_sha256,
  env:{...env,G6_CANONICAL_ORDER_ID:checkpoint.order_id,G6_CANONICAL_PO_ID:checkpoint.po_id,
   G6_CANONICAL_ORDER_REFERENCE:checkpoint.order_reference,G6_CANONICAL_PARCEL_ID:checkpoint.parcel_id,G6_CANONICAL_SHIPMENT_ID:checkpoint.shipment_id,
   G6_V44_R4_SCAN_PROOF_REF:prefix+'-HUB-HANDOVER',G6_V44_R4_HANDOFF_PROOF_REF:prefix+'-HANDOFF',
   G6_V44_R4_ACCEPTED_PROOF_REF:prefix+'-CARRIER-ACCEPTED'}};
}
function validateProof(p,mode,env,scope=null){
 check(p?.verdict===verdict(mode)&&p.sha===env.E2E_EXPECTED_DEPLOY_SHA&&
 p.db_fingerprint===(scope?.db_fingerprint||'8acbf99fef010c23eac7d252')&&p.order_reference===(scope?.checkpoint.order_reference||'KZSJS56')&&
 (!scope||['order_id','po_id','box_id','parcel_id','allocation_id','shipment_id','box_ref','shipment_ref','order_reference'].every(k=>p.checkpoint?.[k]===scope.checkpoint[k]))&&
 (!scope||scope.checkpoint.scenario_id!=='M06'||p.checkpoint?.scenario_id==='M06'&&p.checkpoint.quantity===3)&&
 (p.step===undefined||p.step===mode),'PROOF_DRIFT');
}
// Strictly bound to the authenticated ten-step archive, stopped before the first
// customs POST. Copy proofs, never re-execute successful physical gestures.
const RESUME_SPECS=Object.freeze({
 '47678281582':{phase:'logistics',head:'637f7dbc959db7fd239453c53a60e09af538832f',artifact:15999598491,digest:'sha256:0dec5713010626aed3ea159e8c391c447a50bb2a2966b313c5f5a6e558df9dcd',requested:LOGISTICS,completed:10,failed:'customs-create',code:'V44_R4_CUSTOMS_NAV_AMBIGUOUS'},
 '47680557564':{phase:'cash',head:'3be52ed3507e12d45bae0d8c94dedb3b3dbdcbde',artifact:16000014959,digest:'sha256:ac32776f82318d9a7436ff38e9eb1bed7548d3299f35877d64cafa1ae0e07a79',requested:['prequalify-cash',...CASH],completed:2,failed:'cash-receive',code:'V44_R4_CASH_DEPOSIT_ROW_AMBIGUOUS'}
});
function validateResume(manifest,proofs,env,scope){
 const spec=RESUME_SPECS[String(manifest?.run_id)];
 check(!!spec,'RESUME_MANIFEST_DRIFT');
 const modes=spec.requested.slice(0,spec.completed);
 check(manifest?.schema==='komerce-v44-r4-phase/1'&&manifest.scenario==='M01'&&manifest.market==='KM'&&
 manifest.order_reference===scope.checkpoint.order_reference&&
 manifest.sha===env.E2E_EXPECTED_DEPLOY_SHA&&manifest.db_fingerprint===scope.db_fingerprint&&
 manifest.source_run_id===scope.source_run_id&&manifest.evidence_sha256===scope.evidence_sha256&&
 manifest.production_permitted===false&&manifest.automatic_retry===false&&manifest.verdict==='BLOCKED'&&
 require('node:util').isDeepStrictEqual(manifest.requested,spec.requested)&&manifest.in_progress===spec.failed&&
 manifest.failure?.mode===spec.failed&&manifest.failure?.code===spec.code&&
 manifest.completed?.length===modes.length&&Object.keys(proofs).length===modes.length,'RESUME_MANIFEST_DRIFT');
 for(const [i,mode] of modes.entries()){
  const entry=manifest.completed[i];validateProof(proofs[mode],mode,env,scope);
  check(entry.mode===mode&&entry.verdict===verdict(mode)&&entry.file===mode+'.json','RESUME_ENTRY_DRIFT');
 }
 return manifest.completed;
}
function importResume(env,scope,dir,manifest){
 const spec=RESUME_SPECS[env.G6_V44_R4_RESUME_RUN];
 check(spec&&env.R4_ISSUE_TITLE===FRESH_PREFIX+spec.phase,'RESUME_SCOPE');
 const gh=(endpoint)=>require('node:child_process').execFileSync('gh',['api',endpoint],{maxBuffer:32*1024*1024});
 const root='/repos/SamyrFateh/komerce-backend/actions',id=env.G6_V44_R4_RESUME_RUN;
 const run=JSON.parse(gh(root+'/runs/'+id));
 check(String(run.id)===id&&run.path==='.github/workflows/staging-v44-r4-m01-proof.yml'&&
 run.head_sha===spec.head&&run.event==='issues'&&run.status==='completed'&&
 run.conclusion==='failure'&&run.run_attempt===1&&run.actor?.login===env.GITHUB_REPOSITORY_OWNER&&
 run.repository?.full_name===env.GITHUB_REPOSITORY,'RESUME_RUN_DRIFT');
 const list=JSON.parse(gh(root+'/runs/'+id+'/artifacts'));
 const matches=list.artifacts?.filter(x=>x.name==='v44-r4-fresh-M01-KM-'+id)||[],art=matches[0];
 const digest=spec.digest;
 check(matches.length===1&&art.id===spec.artifact&&art.expired===false&&art.digest===digest&&
 String(art.workflow_run?.id)===id&&art.workflow_run.head_sha===run.head_sha,'RESUME_ARTIFACT_DRIFT');
 const zip=gh(root+'/artifacts/'+art.id+'/zip');
 check('sha256:'+require('node:crypto').createHash('sha256').update(zip).digest('hex')===digest,'RESUME_HASH_DRIFT');
 const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'v44-r4-resume-'));
 try{
  const file=path.join(temp,'proof.zip');fs.writeFileSync(file,zip);
  const read=name=>JSON.parse(require('node:child_process').execFileSync('unzip',['-p',file,name],{maxBuffer:4*1024*1024}).toString('utf8'));
  const original=read('manifest.json');
  check(String(original.run_id)===id,'RESUME_RUN_DRIFT');
  const proofs=Object.fromEntries(spec.requested.slice(0,spec.completed).map(m=>[m,read(m+'.json')]));
  manifest.completed=validateResume(original,proofs,env,scope);
  for(const [mode,proof] of Object.entries(proofs))fs.writeFileSync(path.join(dir,mode+'.json'),JSON.stringify(proof,null,2)+'\n');
  manifest.resumed_from={run_id:id,artifact_id:art.id,digest,completed:manifest.completed.map(x=>x.mode)};
 }finally{fs.rmSync(temp,{recursive:true,force:true})}
}
function main(env=process.env){
 check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
 env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.GITHUB_RUN_ATTEMPT==='1'&&
 (env.GITHUB_SHA===env.E2E_EXPECTED_DEPLOY_SHA||env.G6_V44_R4_RUNTIME_EQUIVALENT==='1')&&/^[a-f0-9]{40}$/.test(env.GITHUB_SHA||''),
 'OWNER_OR_RETRY_GUARD');
 const modes=plan(env.R4_ISSUE_TITLE);
 check((env.R4_ISSUE_TITLE.startsWith(FRESH_PREFIX)||env.R4_ISSUE_TITLE.startsWith(M06_PREFIX))&&env.G6_V44_R4_FRESH_CHECKPOINT&&
  (env.R4_ISSUE_TITLE.startsWith(M06_PREFIX)?env.G6_CANONICAL_SCENARIO==='M06'&&!env.G6_V44_R4_RESUME_RUN:env.G6_CANONICAL_SCENARIO==='M01'),'FRESH_ONLY');
 const scope=freshScope(env);
 env=scope.env;
 // Reject missing campaign inputs before any logistics write. The date is a
 // declared simulation fixture, not a real customs arrival timestamp.
 if(modes.some(m=>m.startsWith('customs-')||m==='relay-receipt')){
  check(/^\d{4}-\d{2}-\d{2}$/.test(env.G6_V44_R4_CUSTOMS_DATE||'')&&
   Number.isFinite(Date.parse(env.G6_V44_R4_CUSTOMS_DATE))&&
   new Date(env.G6_V44_R4_CUSTOMS_DATE).toISOString().slice(0,10)===env.G6_V44_R4_CUSTOMS_DATE,'CUSTOMS_DATE_REQUIRED');
 }
 if(modes.some(m=>m==='prequalify-cash'||m.startsWith('cash-')))
  check(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(env.G6_V44_R4_CASH_TEST_DESTINATION_ID||''),'CASH_DESTINATION_REQUIRED');
 const dir=path.resolve('test-results/v44-r4-phase');
 fs.mkdirSync(dir,{recursive:true});
 const manifest={schema:'komerce-v44-r4-phase/1',scenario:env.G6_CANONICAL_SCENARIO,market:'KM',order_reference:scope.checkpoint.order_reference,
 sha:env.E2E_EXPECTED_DEPLOY_SHA,run_id:env.GITHUB_RUN_ID,db_fingerprint:scope.db_fingerprint,
 source_run_id:scope.source_run_id,evidence_sha256:scope.evidence_sha256,
 requested:modes,completed:[],verdict:'BLOCKED',production_permitted:false,automatic_retry:false};
 const save=()=>fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 if(env.G6_V44_R4_RESUME_RUN)importResume(env,scope,dir,manifest);
 save();
 for(const mode of modes.slice(manifest.completed.length)){
  manifest.in_progress=mode;save();
  const childEnv={...env,G6_V44_R4_MODE:mode,G6_V44_R4_PROOF_REF:proofFor(mode,env)||''};
  delete childEnv.G6_V44_R4_PICKUP_CREDENTIAL;
  // Captured output is never forwarded raw (auth/scan values may appear in driver errors).
  const child=spawnSync(process.execPath,[path.join(__dirname,'v44-r4-m01-checkpoint.js')],{
   env:childEnv,encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']
  });
  if(child.status!==0||child.error){
   const lines=String(child.stderr||'').trim().split('\n');
   const safe=lines.find(s=>/^V44_R4_[A-Z0-9_]+$/.test(s));
   manifest.failure={mode,code:safe||'V44_R4_PHASE_STOP_RECONCILE',write_outcome:'UNKNOWN_DO_NOT_REPLAY'};
   save();throw Error(manifest.failure.code);
  }
  const lines=String(child.stdout||'').trim().split('\n');
  let proof=null;
  for(let i=lines.length-1;i>=0;i--){
   try{const p=JSON.parse(lines[i]);if(p?.verdict){proof=p;break}}catch(_){}
  }
  try{
   validateProof(proof,mode,env,scope);
   const encoded=JSON.stringify(proof);
   if(mode==='pickup'){
    check(proof.credential_recorded===false&&proof.otp_fixture==='guarded_marked_buyer_only'&&
      !Object.keys(proof).some(k=>/^(credential|otp|token|code|code_hash)$/i.test(k)),'CREDENTIAL_LEAK');
   }
   fs.writeFileSync(path.join(dir,mode+'.json'),JSON.stringify(proof,null,2)+'\n');
  }catch(e){
   manifest.failure={mode,code:'V44_R4_PHASE_PROOF_DRIFT',write_outcome:'UNKNOWN_DO_NOT_REPLAY'};
   save();throw Error(manifest.failure.code);
  }
  manifest.completed.push({mode,verdict:proof.verdict,file:mode+'.json'});
  delete manifest.in_progress;save();
  console.log(mode+' : '+proof.verdict);
  if(mode==='pickup-reconcile')console.log('PICKUP_RECONCILE_STATE='+proof.state);
 }
 manifest.verdict='V44_R4_'+env.G6_CANONICAL_SCENARIO+'_PHASE_PASS_NOT_GLOBAL_CERTIFICATION';save();
}
if(require.main===module){
 try{main()}catch(e){console.error(/^V44_R4_[A-Z0-9_]+$/.test(e.message)?e.message:'V44_R4_PHASE_STOP_RECONCILE');process.exitCode=1}
}
module.exports={plan,verdict,validateProof,MODES,FRESH_PREFIX,freshScope,validateResume,nativeM06Mode};
