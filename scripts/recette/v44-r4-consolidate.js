/** @komerce-arch-lite
 * @role v44-r4-consolidate
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Read-only authenticated import and consolidation of three complete M01 phase proofs.
 * @db-write none
 * @impact-areas staging-only, logistics, payment
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {plan,validateProof,FRESH_PREFIX,freshScope}=require('./v44-r4-run-phase');
const PREFIX='[staging-op] v44-r4-M01-KZSJS56 ';
const REPO='SamyrFateh/komerce-backend';
const DB='8acbf99fef010c23eac7d252';
const WORKFLOW='.github/workflows/staging-v44-r4-m01-proof.yml';
const PHASES=['logistics','pickup','cash'];
const KEYS=['order_id','po_id','box_id','parcel_id','allocation_id','shipment_id','box_ref','shipment_ref'];
const check=(condition,code)=>{if(!condition)throw Error('V44_R4_CONSOLIDATE_'+code)};
// Exact successful archives of the pinned staging M01 campaign. Their runner
// heads differ because only the recipe tooling was corrected; each workflow
// independently attested equivalence to the same pinned runtime.
const ARCHIVED_SCOPE=Object.freeze({
 logistics:Object.freeze({id:'47679229397',head:'cbfcece28df791baa0ad0a16be9a4b6a535344ee',artifact:16000660844,digest:'sha256:2f6305333c22b1ab44a275dbe49bc084b0697acb2dc89dedc8e41b24a3824abc',title:FRESH_PREFIX+'logistics'}),
 pickup:Object.freeze({id:'47686281602',head:'760bdb5198901561d7459d1b4de9be82b5a62e03',artifact:16002658393,digest:'sha256:7c4c8c3a96032444136296f54da8e3e96df209330d182d22371d869bd5155f22',title:FRESH_PREFIX+'pickup-recover'}),
 cash:Object.freeze({id:'47681972160',head:'f3c6063ca13be831e32ed1115b6d5e9069f7aa93',artifact:16001196745,digest:'sha256:dac55a70f0a90941da6f90021d3ee340315cb0f7bb981d7343ca22dc3068076c',title:FRESH_PREFIX+'cash'})
});
function archiveSpec(phase,id,sha,scope){
 if(scope?.source_run_id==='47688294388'){
  check(sha==='9dfe8ef9fc12162592caa8dd19fdcbe334b62f74'&&scope.checkpoint?.order_reference==='K2O7M8Q','ARCHIVED_SCOPE_DRIFT');
  if(phase==='cash')return null;
  const specs={
   logistics:{id:'47694456014',head:'57a947f1b99ed3bdd41d40ee9f954505ebdc7eeb',artifact:16006865740,digest:'sha256:38b8ecfadbf63f7cc23a34afbe244815f7dd4cc8b9c24360bc297da1a33962dc',title:FRESH_PREFIX+'logistics'},
   pickup:{id:'47695837891',head:'57a947f1b99ed3bdd41d40ee9f954505ebdc7eeb',artifact:16007116243,digest:'sha256:ed1c613e3e14d5e1b874ba9cfbb57be701b163f634a398087fd72f5e2736f67f',title:FRESH_PREFIX+'pickup'}
  };
  check(specs[phase]?.id===id,'ARCHIVED_SCOPE_DRIFT');
  return specs[phase];
 }
 if(scope?.source_run_id!=='47665642481')return null;
 const spec=ARCHIVED_SCOPE[phase];
 check(sha==='1df3fa28d3a581d1619a1e23e2f8f5a3aec09887'&&scope.checkpoint?.order_reference==='KYJGM48'&&spec?.id===id,'ARCHIVED_SCOPE_DRIFT');
 return spec;
}
function parseRuns(body){
 const m=/^logistics: ([1-9]\d{0,14})\r?\npickup: ([1-9]\d{0,14})\r?\ncash: ([1-9]\d{0,14})\s*$/.exec(body||'');
 check(m&&new Set(m.slice(1)).size===3,'RUN_IDS_INVALID');
 return Object.fromEntries(PHASES.map((p,i)=>[p,m[i+1]]));
}
function manifestProofs({manifest,proofs,phase,runId,sha,checkpoint,scope=null}){
 const reference=scope?.checkpoint?.order_reference;
 check(typeof reference==='string' && /^K[A-Za-z0-9]{6}$/.test(reference) && reference!=='KZSJS56' && reference===checkpoint?.order_reference,'FRESH_REFERENCE_REQUIRED');
 const modes=plan(FRESH_PREFIX+phase);
 check(manifest?.schema==='komerce-v44-r4-phase/1'&&manifest.scenario==='M01'&&manifest.market==='KM'&&
 manifest.order_reference===reference&&manifest.sha===sha&&manifest.db_fingerprint===(scope?.db_fingerprint||DB)&&String(manifest.run_id)===String(runId)&&
 (!scope||(manifest.source_run_id===scope.source_run_id&&manifest.evidence_sha256===scope.evidence_sha256))&&
 manifest.verdict==='V44_R4_M01_PHASE_PASS_NOT_GLOBAL_CERTIFICATION'&&manifest.production_permitted===false&&
 manifest.automatic_retry===false&&!manifest.failure&&!manifest.in_progress&&isDeepStrictEqual(manifest.requested,modes)&&
 manifest.completed?.length===modes.length&&Object.keys(proofs).length===modes.length,'MANIFEST_DRIFT');
 for(const [i,mode] of modes.entries()){
  const entry=manifest.completed[i],p=proofs[mode];
  validateProof(p,mode,{E2E_EXPECTED_DEPLOY_SHA:sha},scope);
  check(entry.mode===mode&&entry.verdict===p.verdict&&entry.file===mode+'.json'&&
   KEYS.every(k=>typeof checkpoint[k]==='string'&&p.checkpoint?.[k]===checkpoint[k]),'CHECKPOINT_DRIFT');
 }
 return proofs;
}
function chain(logistics,pickup,cash){
 const pre=cash['prequalify-cash'],relay=logistics['relay-receipt'],hand=pickup.pickup;
 const a=cash['cash-declare'],b=cash['cash-receive'],c=cash['cash-control'];
 const recon=pre.reconciliation;
 check((pre.isolated_cash===true||recon)&&pre.db_write===false&&pre.business_write===false&&
  pre.actors?.length===3&&new Set(pre.actors.map(x=>x.id)).size===3&&
  pre.actors[0].role==='agent_relais'&&['finance','market_operator'].includes(pre.actors[1].role)&&['admin','market_operator'].includes(pre.actors[2].role),'PREQUAL_DRIFT');
 check(relay.stage==='relay_received'&&relay.receipt?.expected_qty===1&&Number(relay.receipt?.received_qty)===1&&
  relay.receipt.received_by===relay.actor_id&&relay.receipt.order_item_id===relay.order_item_id&&
  hand.actor_id===relay.actor_id&&hand.relay_id===relay.relay_id&&hand.order_status==='collected'&&hand.collected_units===1&&
  hand.session?.status==='CONSUMED'&&hand.session.items?.length===1&&hand.session.items[0].order_item_id===relay.order_item_id&&
  hand.credential_recorded===false,'RELAY_PICKUP_DRIFT');
 const amount=pre.amount_kmf;
 check(typeof amount==='number'&&amount>0&&[a,b,c].every((x,i)=>x.actor_id===pre.actors[i].id&&
  x.amount_kmf===amount&&x.external_payment_executed===false&&x.order_payment_repeated===false)&&
  a.deposit_ref===b.deposit_ref&&b.deposit_ref===c.deposit_ref&&
  a.state==='AWAITING_PROOF'&&b.state==='TO_CONTROL'&&c.state==='CLOSED'&&
  (recon?true:a.balance_kmf===amount&&b.balance_kmf===amount&&c.balance_kmf===0),'CASH_CHAIN_DRIFT');
 if(recon){
  const cent=x=>Math.round(x*100);
  check(Number.isFinite(recon.baseline_kmf)&&recon.baseline_kmf>=0&&Number.isSafeInteger(cent(recon.baseline_kmf))&&
   Number.isInteger(recon.history_count)&&recon.history_count>=0&&/^[a-f0-9]{64}$/.test(recon.history_sha256||'')&&
   cent(recon.own_balance_kmf)===cent(amount)&&cent(recon.balance_kmf)===cent(recon.baseline_kmf)+cent(amount),'CASH_BASELINE_DRIFT');
  check([a,b,c].every((x,i)=>x.reconciliation?.history_sha256===recon.history_sha256&&x.reconciliation.history_count===recon.history_count&&
   x.reconciliation.baseline_kmf===recon.baseline_kmf&&cent(x.before_balance_kmf)===cent(recon.balance_kmf)&&
   cent(x.reconciliation.own_balance_kmf)===(i===2?0:cent(amount))&&
   cent(x.balance_kmf)===cent(recon.baseline_kmf)+(i===2?0:cent(amount))&&x.reconciliation.balance_kmf===x.balance_kmf),'CASH_HISTORY_CHAIN_DRIFT');
 }
 return {amount_kmf:amount,balance_kmf:c.balance_kmf,deposit_ref:c.deposit_ref,session_id:hand.session_id,relay_id:relay.relay_id,
  ...(recon?{baseline_kmf:recon.baseline_kmf,history_sha256:recon.history_sha256,own_balance_kmf:0}:{})};
}
const gh=(...args)=>execFileSync('gh',args,{maxBuffer:32*1024*1024});
function api(endpoint){return JSON.parse(gh('api',endpoint).toString('utf8'))}
function importPhase(phase,id,sha,dir,owner,scope,workflowSha=sha){
 const base='/repos/'+REPO+'/actions';
 const pinned=archiveSpec(phase,id,sha,scope);
 const expectedHead=pinned?.head||workflowSha;
 const run=api(base+'/runs/'+id);
 check(String(run.id)===id&&run.path===WORKFLOW&&run.head_sha===expectedHead&&run.event==='issues'&&
 (!pinned||run.display_title===pinned.title)&&
  run.status==='completed'&&run.conclusion==='success'&&run.run_attempt===1&&run.actor?.login===owner&&
  run.repository?.full_name===REPO,'RUN_METADATA_DRIFT');
 const artifacts=api(base+'/runs/'+id+'/artifacts');
 const matches=artifacts.artifacts?.filter(x=>x.name==='v44-r4-fresh-M01-KM-'+id)||[];
 const art=matches[0];
 check(matches.length===1&&art.expired===false&&art.workflow_run?.head_sha===expectedHead&&String(art.workflow_run.id)===id&&
  /^sha256:[a-f0-9]{64}$/.test(art.digest||'')&&(!pinned||(art.id===pinned.artifact&&art.digest===pinned.digest)),'ARTIFACT_METADATA_DRIFT');
 const zip=gh('api',base+'/artifacts/'+art.id+'/zip');
 check('sha256:'+createHash('sha256').update(zip).digest('hex')===art.digest,'ARTIFACT_HASH_DRIFT');
 const file=path.join(dir,phase+'.zip');fs.writeFileSync(file,zip);
 const read=name=>JSON.parse(execFileSync('unzip',['-p',file,name],{maxBuffer:4*1024*1024}).toString('utf8'));
 const manifest=read('manifest.json'),proofs=Object.fromEntries(plan(FRESH_PREFIX+phase).map(mode=>[mode,read(mode+'.json')]));
 return {manifest,proofs,runId:id,sha,phase,workflow_sha:expectedHead,artifact_id:art.id,digest:art.digest,created_at:run.created_at,updated_at:run.updated_at};
}
// Cash may run before logistics, between logistics and pickup, or after pickup.
function checkPhaseOrder(parts){
 check(parts.length===3&&parts.every(p=>Number.isFinite(Date.parse(p.created_at))&&Number.isFinite(Date.parse(p.updated_at))&&
  Date.parse(p.created_at)<=Date.parse(p.updated_at))&&
  Date.parse(parts[0].updated_at)<=Date.parse(parts[1].created_at),'RUN_ORDER_DRIFT');
}
function main(env=process.env){
 check(env.GITHUB_REPOSITORY===REPO&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&
 env.GITHUB_RUN_ATTEMPT==='1'&&env.R4_ISSUE_TITLE===FRESH_PREFIX+'consolidate'&&(env.GITHUB_SHA===env.E2E_EXPECTED_DEPLOY_SHA||env.G6_V44_R4_RUNTIME_EQUIVALENT==='1')&&
 /^[a-f0-9]{40}$/.test(env.GITHUB_SHA||''),'OWNER_GUARD');
 const scope=freshScope(env),checkpoint=scope.checkpoint;
 const body=(env.R4_ISSUE_BODY||'').trim();
 const match=/^hub_run: ([1-9]\d{4,19})\r?\n([\s\S]+)$/.exec(body);
 check(match&&match[1]===scope.source_run_id,'HUB_RUN_DRIFT');
 const runs=parseRuns(match[2]),sha=env.E2E_EXPECTED_DEPLOY_SHA;
 check(!Object.values(runs).includes(scope.source_run_id),'HUB_RUN_REUSED');
 const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'v44-r4-import-'));
 try{
  const parts=PHASES.map(phase=>importPhase(phase,runs[phase],sha,temp,env.GITHUB_REPOSITORY_OWNER,scope,env.GITHUB_SHA));
  checkPhaseOrder(parts);
  const [logistics,pickup,cash]=parts.map(p=>manifestProofs({...p,checkpoint,scope}));
  const result=chain(logistics,pickup,cash);
  const out={schema:'komerce-v44-r4-consolidation/1',verdict:'V44_R4_M01_EVIDENCE_CONSOLIDATED_REVIEW_REQUIRED',
   sha,db_fingerprint:scope.db_fingerprint,order_reference:checkpoint.order_reference,checkpoint,result,
   source_run_id:scope.source_run_id,evidence_sha256:scope.evidence_sha256,
   phases:parts.map(p=>({phase:p.phase,run_id:p.runId,workflow_sha:p.workflow_sha,artifact_id:p.artifact_id,digest:p.digest,
    modes:p.manifest.completed.map(x=>x.mode)})),production_permitted:false,opus_review_required:true};
  const dir='test-results/v44-r4-phase';fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'consolidation.json'),JSON.stringify(out,null,2)+'\n');
  console.log(out.verdict);
 }finally{fs.rmSync(temp,{recursive:true,force:true})}
}
if(require.main===module){
 try{main()}catch(e){console.error(/^V44_R4_[A-Z0-9_]+$/.test(e.message)?e.message:'V44_R4_CONSOLIDATE_IMPORT_FAILED');process.exitCode=1}
}
module.exports={parseRuns,manifestProofs,chain,checkPhaseOrder,archiveSpec};
