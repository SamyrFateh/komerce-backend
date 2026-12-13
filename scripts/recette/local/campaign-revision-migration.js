/** @komerce-arch-lite
 * @role g6-local-cross-revision-campaign
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Preserve the exact completed previous ledger without claiming its proof on a new runtime.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const OLD='a3cbbfaa5f7413713435f26de5bc0c11186a12a8',CURRENT='92517d7e43ada372e2467b28a72750caab55974d',FP='fe7f91d374d2cd65f0834159',OLD_RUN='g6-local-campaign-2e8f7241-d565-49b4-92f6-17c584409987';
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const applies=i=>i.sha===CURRENT&&i.db_fingerprint===FP;
const fencePath=(cache,i)=>path.join(cache,'g6-local-campaign-'+i.db_fingerprint+'-'+i.sha+'.fence.json');
const oldIdentity=i=>({...i,sha:OLD});
function inspect({cache,identity,cells,strategy,positive,priorStorefront}){
 check(applies(identity),'LOCAL_REVISION_PAIR_NOT_AUTHORIZED');
 const fence=path.join(cache,'g6-local-campaign-'+FP+'.fence.json'),fb=fs.readFileSync(fence),m=JSON.parse(fb),file=path.join(cache,OLD_RUN,'campaign.json');
 check(m.sha===OLD&&m.db_fingerprint===FP&&m.automatic_replay===false&&path.resolve(m.report)===file,'LOCAL_REVISION_SOURCE_FENCE_DRIFT');
 const bytes=fs.readFileSync(file),old=JSON.parse(bytes);
 check(old.sha===OLD&&old.db_fingerprint===FP&&old.mode==='LOCAL_EXHAUSTIVE_SWEEP_V1'&&old.completed_pass===true&&old.pending_cell===null&&old.safety_hold===false&&old.certified===false&&old.external_effects===false&&old.pass_number===9,'LOCAL_REVISION_SOURCE_NOT_QUIESCENT');
 check(old.cells.length===cells.length&&old.cells.every((x,j)=>x.key===cells[j].key)&&old.strategy?.version===strategy.version&&equal(old.strategy.rows,strategy.rows),'LOCAL_REVISION_MATRIX_OR_POLICY_DRIFT');
 const byKey=new Map(cells.map((c,j)=>[c.key,{c,x:old.cells[j]}])),proofs=new Map(),orig=oldIdentity(identity),sourceDir=path.dirname(file);
 const verify=k=>{
  if(proofs.has(k))return proofs.get(k);
  const {c,x}=byKey.get(k)||{};
  check(x?.status==='PASS'&&/^[a-f0-9]{64}$/.test(x.proof_sha256||''),'LOCAL_REVISION_OLD_PASS_REQUIRED');
  const f=path.join(sourceDir,k+'.proof.json'),b=fs.readFileSync(f),p=JSON.parse(b);
  check(hash(b)===x.proof_sha256&&positive(c,p,orig),'LOCAL_REVISION_OLD_PROOF_DRIFT');
  if(x.prior){const prior=priorStorefront(cache,c,orig);check(prior&&prior.source===x.prior.source&&prior.source_sha256===x.prior.sha256,'LOCAL_REVISION_OLD_PRIOR_DRIFT');}
  // Source references are checked against the actual original proof bytes.
  if(p.execution_mode){
   const reused=require('./campaign-reused-suffix'),inline=require('./campaign-inline-refusals');
   if([reused.MODE,inline.MODE].includes(p.execution_mode)){
    const src=byKey.get(p.source?.key)?.x;check(src?.status==='PASS'&&src.proof_sha256===p.source.proof_sha256&&p.source.key!==k,'LOCAL_REVISION_OLD_LINK_DRIFT');
    const sp=verify(p.source.key);
    (p.execution_mode===reused.MODE?reused:inline).assertLink(c,p,{key:src.key,sha256:src.proof_sha256,proof:sp},orig);
   }
  }
  proofs.set(k,p);return p;
 };
 const counts={};
 for(const x of old.cells){counts[x.status]=(counts[x.status]||0)+1;
  check(['PASS','COVERED_CANONICAL','HISTORICAL_RECONCILED','REVIEW_REQUIRED','PREREQ','SHARED_PENDING','SAFE_RETRY','NOT_RUN'].includes(x.status),'LOCAL_REVISION_UNKNOWN_STATUS');
  if(x.status==='PASS')verify(x.key);
  if(x.status==='COVERED_CANONICAL'){
   const row=strategy.rows.find(y=>y.key===x.key);
   const v=require('./campaign-qualification').shareState(row,old.cells,y=>verify(y.key));
   check(v.status==='COVERED_CANONICAL'&&equal(v.proofs,x.shared_proofs),'LOCAL_REVISION_OLD_SHARED_DRIFT');
  }
  if(x.attempts?.some(a=>!a.ended_at))throw Error('LOCAL_REVISION_OPEN_ATTEMPT');
 }
 check(counts.PASS===16&&counts.COVERED_CANONICAL===8&&counts.HISTORICAL_RECONCILED===1&&counts.REVIEW_REQUIRED===7&&counts.PREREQ===57&&counts.SHARED_PENDING===60,'LOCAL_REVISION_EXPECTED_CENSUS_DRIFT');
 const migration={mode:'HISTORICAL_BASELINE_NO_REPLAY',old_sha:OLD,current_sha:CURRENT,source:fence,source_sha256:hash(fb),report:file,report_sha256:hash(bytes),counts,old_pass_number:old.pass_number,price_recovery:old.price_recovery||null,old_proofs:old.cells.filter(x=>['PASS','COVERED_CANONICAL','HISTORICAL_RECONCILED'].includes(x.status)).map(x=>({key:x.key,status:x.status,proof_sha256:x.proof_sha256||null,shared_proofs:x.shared_proofs||null,historical:x.historical||null}))};
 const next=old.cells.map(x=>{
  if(['PASS','COVERED_CANONICAL','HISTORICAL_RECONCILED'].includes(x.status)){
   return {key:x.key,status:'HISTORICAL_RECONCILED',reason:'LOCAL_PREVIOUS_RUNTIME_PROOF_NO_REPLAY',attempts:x.attempts||[],blockers:[],historical_baseline:{sha:OLD,status:x.status,proof_sha256:x.proof_sha256||null,shared_proofs:x.shared_proofs||null,...(x.historical?{historical:x.historical}:{})},...(x.historical?{historical:x.historical}:{})};
  }
  return {...x};
 });
 return {migration,next,old,oldIdentity:orig};
}
function activate({cache,identity,inspection,atomic}){
 check(!fs.existsSync(path.join(cache,'g6-local-M02-pending-'+FP+'.json')),'LOCAL_REVISION_ACTIVE_BUSINESS_INTENT');
 const f=fencePath(cache,identity);check(!fs.existsSync(f),'LOCAL_REVISION_ALREADY_ACTIVATED');
 const {migration,next,old}=inspection;
 check(hash(fs.readFileSync(migration.source))===migration.source_sha256&&hash(fs.readFileSync(migration.report))===migration.report_sha256,'LOCAL_REVISION_SOURCE_CHANGED');
 const out=path.join(cache,'g6-local-campaign-'+randomUUID()),file=path.join(out,'campaign.json');fs.mkdirSync(out);
 const r={mode:'LOCAL_EXHAUSTIVE_SWEEP_V1',sha:identity.sha,db_fingerprint:identity.db_fingerprint,certified:false,external_effects:false,pending_cell:null,completed_pass:true,safety_hold:false,pass_number:0,cells:next,migration,...(old.quarantined_order?{quarantined_order:old.quarantined_order}:{}),diagnostic_orders:old.diagnostic_orders||[]};
 atomic(file,r);
 const fd=fs.openSync(f,'wx');try{fs.writeFileSync(fd,JSON.stringify({sha:identity.sha,db_fingerprint:identity.db_fingerprint,report:file,automatic_replay:false,migration_source_sha256:migration.report_sha256}));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 return {out,file,r};
}
module.exports={OLD,CURRENT,FP,applies,fencePath,oldIdentity,inspect,activate};
