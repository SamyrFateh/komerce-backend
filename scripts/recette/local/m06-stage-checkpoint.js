/** @komerce-arch-lite
 * @role g6-local-m06-stage-checkpoint
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Enforce pre-mutation intents and independent readback for each existing M06 adapter.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const journal=require('./recipe-journal');
const {graphFor}=require('../canonical/stage-registry');
const check=(v,code)=>{if(!v)throw Error(code)};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const ids=graphFor('M06').order;
function assertLocalDbIdentity(target,fp,expected){
 check(typeof expected==='string'&&/^[a-f0-9]{24}$/.test(expected)&&
  target?.name==='komerce_m06_test'&&target.host==='127.0.0.1'&&Number(target.port)===5433&&target.ro==='on'&&
  fp?.database==='komerce_m06_test'&&fp.fingerprint===expected,'LOCAL_DB_IDENTITY_MISMATCH');
}
function safeFailure(e){const m=String(e?.message||'');return /^[A-Z0-9_-]+$/.test(m)?m:(e?.name==='TimeoutError'?'LOCAL_UI_TIMEOUT':'LOCAL_UI_OR_READ_FAILURE');}
function childEnv(env=process.env){
 const keep=['systemroot','windir','temp','tmp','userprofile','appdata','localappdata','path','comspec','pathext','systemdrive','username','homedrive','homepath','programdata','node_path'];
 return {...Object.fromEntries(Object.entries(env).filter(([k])=>keep.includes(k.toLowerCase()))),NODE_ENV:'test',KOMERCE_ENV:'test',NO_PROXY:'*'};
}
function evidenceFile(cache,runId,stage){
 check(ids.includes(stage)&&/^[a-f0-9-]{36}$/i.test(runId),'LOCAL_EVIDENCE_COORDINATES_INVALID');
 return path.join(cache,stage==='BUYER'?'m06-buyer-proof-'+runId+'.json':'m06-stage-proof-'+runId+'-'+stage+'.json');
}
function verifiedEvidence(cache,state){
 const out={};
 for(const c of state.completed){
  const file=evidenceFile(cache,state.context.run_id,c.stage_id),bytes=fs.readFileSync(file);
  check(hash(bytes)===c.evidence_sha256,'LOCAL_EVIDENCE_HASH_DRIFT_'+c.stage_id);
  const proof=JSON.parse(bytes.toString('utf8'));
  check(proof.sha===state.context.sha&&proof.db_fingerprint===state.context.db_fingerprint&&proof.run_id===state.context.run_id&&proof.stage_id===c.stage_id&&proof.order?.id===state.order.order_id&&proof.order?.reference===state.order.order_reference,'LOCAL_EVIDENCE_SCOPE_DRIFT_'+c.stage_id);
  out[c.stage_id]=proof;
 }
 return out;
}
function onStatus(input,id,state,progress){
 if(state==='FAIL')return;
 check(input.journal?.context&&input.journal?.dir&&input.journal?.cache&&input.journal?.group?.length,'LOCAL_CHILD_JOURNAL_REQUIRED');
 const j=input.journal,st=journal.inspect(j.dir,j.context);
 check(st.order?.order_id===input.buyerProof.order.id&&st.order.order_reference===input.buyerProof.order.reference&&progress.reference===st.order.order_reference&&progress.environment==='LOCAL_TECHNICAL_ONLY'&&progress.certified===false,'LOCAL_CHILD_JOURNAL_SCOPE_DRIFT');
 if(state==='PASS'&&st.completed.some(c=>c.stage_id===id))return; // verified predecessor, never new evidence
 check(j.group.includes(id),'LOCAL_CHILD_STAGE_NOT_BOUND_'+id);
 if(state==='RUNNING'){
  journal.prepare(j.dir,j.context,id);
  return;
 }
 check(state==='PASS'&&st.pending?.stage_id===id&&st.next_stage===id,'LOCAL_CHILD_PASS_WITHOUT_INTENT');
 const progressBytes=fs.readFileSync(path.join(input.out,'progress.json'));
 const reportPath=path.join(input.out,'report.json');
 const reportBytes=fs.existsSync(reportPath)?fs.readFileSync(reportPath):null;
 const report=reportBytes?JSON.parse(reportBytes.toString('utf8')):null;
 const p=JSON.parse(progressBytes.toString('utf8'));
 check(p.steps.at(-1)?.id===id&&p.steps.at(-1).state==='PASS','LOCAL_CHILD_PROGRESS_DRIFT');
 const worker=spawnSync(process.execPath,['--require',path.join(__dirname,'runner-network-guard.cjs'),path.join(__dirname,'m06-stage-oracle.js')],{
  input:JSON.stringify({root:input.root,pg:input.pg,sha:input.sha,fp:input.fingerprint,stage:id,order:input.buyerProof.order,fixture:input.buyerProof.fixture,report,po_id:input.po_id||progress.po_id||null,director_email:'e2e-hub-director@komerce.test'}),
  encoding:'utf8',env:childEnv(),windowsHide:true,timeout:60000,maxBuffer:1024*1024});
 check(worker.status===0&&!worker.error,'LOCAL_STAGE_ORACLE_FAILED_'+id);
 let oracle;try{oracle=JSON.parse(worker.stdout.trim());}catch{throw Error('LOCAL_STAGE_ORACLE_BAD_OUTPUT');}
 check(oracle.stage_id===id&&oracle.order_id===st.order.order_id&&oracle.order_reference===st.order.order_reference&&oracle.independent_pg_readback===true,'LOCAL_STAGE_ORACLE_SCOPE_DRIFT');
 const proof={stage_id:id,sha:input.sha,db_fingerprint:input.fingerprint,run_id:j.context.run_id,order:input.buyerProof.order,
  verdict:'LOCAL_STAGE_READBACK_ONLY',environment:'LOCAL_TECHNICAL_ONLY',certified:false,
  progress:p,progress_sha256:hash(progressBytes),report_sha256:reportBytes?hash(reportBytes):null,oracle,
  group:j.name,artifacts_dir:input.out};
 const bytes=Buffer.from(JSON.stringify(proof,null,2));
 const file=evidenceFile(j.cache,j.context.run_id,id);
 const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 const done=journal.recordReadback(j.dir,j.context,{stage_id:id,intent_id:st.pending.intent_id,order:st.order,evidence_sha256:hash(bytes)});
 console.log('[VERT] '+done.completed.length+'/14 '+id);
}
async function holdFailure(browser,page,out,stage){
 if(!browser?.isConnected())return;
 // Freeze all future HTTP activity, even if a legacy UI had an armed gesture.
 for(const ctx of browser.contexts())await ctx.route('**/*',r=>r.abort()).catch(()=>{});
 if(page&&!page.isClosed()&&stage!=='M06_CLIENT_PICKUP'){
  try{const u=new URL(page.url());if(u.origin==='http://127.0.0.1:3917'&&u.pathname!=='/login.html'&&!u.pathname.includes('login')){
   await page.screenshot({path:path.join(out,'failure.png'),animations:'disabled',timeout:8000});console.log('CAPTURE '+path.join(out,'failure.png'));
  }}catch{console.log('[ROUGE] CAPTURE_KO_UNAVAILABLE');}
 }
 console.log('RAPPORT '+path.join(out,'progress.json')+' — navigateur fige. Fermez toutes les fenetres pour rendre la main.');
 await new Promise(resolve=>{if(!browser.isConnected()||browser.contexts().every(c=>c.pages().length===0))return resolve();browser.once('disconnected',resolve);for(const c of browser.contexts())for(const p of c.pages())p.on('close',()=>{if(browser.contexts().every(c=>c.pages().length===0))resolve();});});
}
module.exports={hash,childEnv,evidenceFile,verifiedEvidence,onStatus,holdFailure,safeFailure,assertLocalDbIdentity};
