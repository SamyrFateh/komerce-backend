/** @komerce-arch-lite
 * @role local-recipe-resume-planner
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Pure planner for resume / readback / targeted replay / new run: re-read proofs, find the first unacquired step, never recreate validated objects.
 * @impact-areas recette, safety
 */
'use strict';
const crypto=require('node:crypto');
const MODES=Object.freeze(['resume','readback','replay','new']);
const WRITING=new Set(['resume','replay','new']);
const bad=c=>Object.assign(Error(c),{code:c});
function normalizeMode(mode,{only=[],replaySeq=0}={}){
 const m=mode||'resume';
 if(!MODES.includes(m))throw bad('RECIPE_MODE_UNKNOWN');
 if(m==='replay'&&only.length===0)throw bad('RECIPE_REPLAY_REQUIRES_ONLY');
 if(m==='new'&&only.length>0)throw bad('RECIPE_NEW_RUN_FORBIDS_ONLY');
 if(m==='resume'&&only.length>0)throw bad('RECIPE_RESUME_FORBIDS_ONLY');
 if((m==='replay'||m==='new')&&replaySeq)throw bad('RECIPE_REPLAY_SEQ_ONLY_FOR_RESUME_OR_READBACK');
 return m;
}
/** Store schema v2 (durable): identity pin, runs registry, pending-write journal, checkpoints (entries). */
function upgradeStore(store,target){
 const s=store&&store.version?store:{version:1,target,entries:{},replaySeq:0};
 return {...s,version:2,target:{...s.target,...target},entries:s.entries||{},replaySeq:s.replaySeq||0,runs:s.runs||[],pending:s.pending||{},identity:s.identity||null};
}
/** Allocate the run identity. resume/readback never allocate a new suffix; replay/new always do (distinct fixtures scope + distinct run id). */
function allocateRun(store,mode,{now=new Date(),rand=()=>crypto.randomBytes(3).toString('hex'),only=[],replaySeq=0,steps=[]}={}){
 normalizeMode(mode,{only,replaySeq});
 const alloc=mode==='replay'||mode==='new';
 const seq=alloc?store.replaySeq+1:replaySeq;
 if(!alloc&&seq>store.replaySeq)throw bad('RECIPE_REPLAY_SEQ_UNKNOWN');
 const runId='p16-'+now.toISOString().replace(/[:.]/g,'-')+'-'+rand();
 const run={runId,mode,suffixSeq:seq,only,steps,startedAt:now.toISOString()};
 return {store:{...store,replaySeq:alloc?seq:store.replaySeq,runs:[...store.runs,run]},run};
}
/** probe = {pgProof|null, usable:boolean, cp|null, pending|null}. */
function classifyStep(probe){
 if(probe.pgProof&&probe.usable)return 'ACQUIS_VALID';
 if(probe.pgProof)return 'ACQUIS_RECONCILE';
 if(probe.cp)return 'REFUSE_CHECKPOINT_WITHOUT_OBJECT';
 if(probe.pending)return 'RETRY_AFTER_INTERRUPTION';
 return 'EXECUTE';
}
/** selector: full id, id prefix (P16.3), or any dotted segment (KM, FAMILY). */
const selects=(only,id)=>only.length===0||only.some(o=>id===o||id.startsWith(o+'.')||id.split('.').includes(o));
function planResume(steps,probes,{mode='resume',only=[]}={}){
 normalizeMode(mode,{only});
 const sel=id=>selects(only,id);
 const rows=steps.map(id=>{
  const cls=classifyStep(probes[id]||{});
  let action;
  if(cls==='ACQUIS_VALID')action='REREAD';
  else if(cls==='ACQUIS_RECONCILE')action='RECONCILE';
  else if(cls==='REFUSE_CHECKPOINT_WITHOUT_OBJECT')action='REFUSE';
  else if(!WRITING.has(mode)||!sel(id))action='NOT_EXECUTED';
  else action='WRITE';
  return {id,class:cls,action};
 });
 const first=rows.find(r=>r.action==='WRITE'||r.action==='REFUSE'||r.action==='NOT_EXECUTED');
 return {rows,firstPending:first?first.id:null,writes:rows.filter(r=>r.action==='WRITE').map(r=>r.id),refusals:rows.filter(r=>r.action==='REFUSE').map(r=>r.id)};
}
const markPending=(store,id,runId,at)=>({...store,pending:{...store.pending,[id]:{runId,at}}});
const clearPending=(store,id)=>{const p={...store.pending};delete p[id];return {...store,pending:p};};
module.exports={selects,MODES,normalizeMode,upgradeStore,allocateRun,classifyStep,planResume,markPending,clearPending};
