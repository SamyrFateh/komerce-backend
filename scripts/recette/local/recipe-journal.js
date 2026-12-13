/** @komerce-arch-lite
 * @role g6-local-recipe-journal
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Persist local intent and readback records; block uncertain mutations and duplicate stage starts.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {graphFor}=require('../canonical/stage-registry');
const SCHEMA='G6-LOCAL-JOURNAL-v1';
const SHA=/^[a-f0-9]{40}$/;
const FP=/^[a-f0-9]{24}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REF=/^[A-Z0-9][A-Z0-9-]{5,63}$/;
const check=(condition,code)=>{if(!condition)throw Error(code)};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function targetOf(c){
 const extended=c?.contract==='G6-LOCAL-CANONICAL-v2';
 if(extended){
  const cell=require('./campaign-registry').expand().find(x=>x.key===c.cell_key&&x.profile===c.scenario_id&&x.market===c.market);
  check(cell&&cell.stage_ids[0]==='BUYER'&&(c.scenario_id!=='M06'||c.cell_key==='M06-C04-KM'),'LOCAL_JOURNAL_PROFILE_NOT_BOUND');
 }else check(c?.scenario_id==='M06'&&c.market==='KM'&&!c?.contract&&!c?.cell_key,'LOCAL_JOURNAL_PROFILE_NOT_BOUND');
 check(UUID.test(c.run_id||'')&&SHA.test(c.sha||'')&&FP.test(c.db_fingerprint||'')&&
 c.environment==='LOCAL_TEST_ONLY'&&c.production_permitted===false,'LOCAL_JOURNAL_TARGET_INVALID');
 return {scenario_id:c.scenario_id,market:c.market,run_id:c.run_id,sha:c.sha,
  db_fingerprint:c.db_fingerprint,environment:c.environment,production_permitted:false,...(extended?{contract:c.contract,cell_key:c.cell_key}:{})};
}
function orderOf(v){
 check(UUID.test(v?.order_id||'')&&REF.test(v?.order_reference||''),'LOCAL_JOURNAL_ORDER_REQUIRED');
 return {order_id:v.order_id,order_reference:v.order_reference};
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function record(dir,seq,previous,event){
 const data={schema:SCHEMA,seq,previous,event};
 const envelope={...data,digest:hash(data)};
 const name=path.join(dir,String(seq).padStart(6,'0')+'.json');
 // Exclusive creation prevents two writers from starting the same next event.
 // A partially written file is deliberately left in place and blocks resume.
 const fd=fs.openSync(name,'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(envelope)+'\n','utf8');fs.fsyncSync(fd);}
 finally{fs.closeSync(fd);}
 return envelope;
}
function create(dir,context){
 const c=targetOf(context);
 fs.mkdirSync(dir,{mode:0o700});
 record(dir,0,null,{type:'INIT',context:c});
 return inspect(dir,c);
}
function inspect(dir,expected){
 const c=targetOf(expected);
 const files=fs.readdirSync(dir).sort();
 check(files.length>0&&files.every((f,i)=>f===String(i).padStart(6,'0')+'.json'),'LOCAL_JOURNAL_GAP_OR_FOREIGN_FILE');
 const graph=graphFor(c.scenario_id);
 let previous=null,pending=null,order=null;
 const completed=[];
 for(let i=0;i<files.length;i++){
  let data;
  try{data=JSON.parse(fs.readFileSync(path.join(dir,files[i]),'utf8'));}catch{throw Error('LOCAL_JOURNAL_CORRUPT');}
  const {digest,...body}=data||{};
  check(body.schema===SCHEMA&&body.seq===i&&body.previous===previous&&digest===hash(body),'LOCAL_JOURNAL_CHAIN_INVALID');
  const e=body.event;
  if(i===0){
   check(e?.type==='INIT'&&same(targetOf(e.context),c),'LOCAL_JOURNAL_TARGET_DRIFT');
  }else if(e?.type==='INTENT'){
   check(!pending&&graph.order[completed.length]===e.stage_id&&UUID.test(e.intent_id||'')&&same(e.order,order),'LOCAL_JOURNAL_INTENT_INVALID');
   pending=e;
  }else if(e?.type==='READBACK'){
   check(pending&&e.stage_id===pending.stage_id&&e.intent_id===pending.intent_id&&DIGEST.test(e.evidence_sha256||''),'LOCAL_JOURNAL_READBACK_INVALID');
   const observed=orderOf(e.order);
   check(order===null||same(order,observed),'LOCAL_JOURNAL_ORDER_DRIFT');
   order=observed;completed.push({stage_id:e.stage_id,evidence_sha256:e.evidence_sha256});
   pending=null;
  }else throw Error('LOCAL_JOURNAL_EVENT_INVALID');
  previous=digest;
 }
 return {context:c,order,completed,pending,next_stage:graph.order[completed.length]||null,
  next_action:pending?'RECONCILE_REQUIRED':completed.length===graph.order.length?'INDEPENDENT_REVIEW_REQUIRED':'STAGE_ADAPTER_REQUIRED',
  sequence:files.length,previous,execution_authorized:false,verdict:'NOT_PROVEN'};
}
function prepare(dir,context,stageId){
 const s=inspect(dir,context);
 check(!s.pending,'LOCAL_RECONCILIATION_REQUIRED');
 check(s.next_stage!==null&&s.next_stage===stageId,'LOCAL_STAGE_REPLAY_OR_OUT_OF_ORDER');
 const event={type:'INTENT',stage_id:stageId,intent_id:randomUUID(),order:s.order};
 record(dir,s.sequence,s.previous,event);
 return event;
}
function recordReadback(dir,context,{stage_id,intent_id,order,evidence_sha256}={}){
 const s=inspect(dir,context);
 check(s.pending&&s.pending.stage_id===stage_id&&s.pending.intent_id===intent_id,'LOCAL_READBACK_INTENT_MISMATCH');
 check(DIGEST.test(evidence_sha256||''),'LOCAL_READBACK_EVIDENCE_REQUIRED');
 const boundOrder=orderOf(order);
 check(!s.order||same(s.order,boundOrder),'LOCAL_JOURNAL_ORDER_DRIFT');
 // This records a digest supplied by a future independent readback adapter.
 // It authenticates neither the adapter nor its evidence. Never grants PASS.
 record(dir,s.sequence,s.previous,{type:'READBACK',stage_id,intent_id,order:boundOrder,evidence_sha256});
 return inspect(dir,context);
}
module.exports={create,inspect,prepare,recordReadback};
