/** @komerce-arch-lite
 * @role g6-local-inline-purchasing-refusals
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Bind actual refusal probes to the exact nominal purchasing checkpoints, without replay or copied stage proofs.
 * @impact-areas recette, purchasing, safety
 */
'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {acceptRefusal}=require('./campaign-import-purchasing-edge');
const {assertSource}=require('./campaign-reused-suffix');
const MODE='INLINE_NOMINAL_CHECKPOINT_V1',SOURCE='M01-C01-KM';
const PROFILES=Object.freeze(['N11','N12']);
const STAGES=Object.freeze({N11:['N11_PO_NO_COMMITMENT_ATTEMPT','N11_NO_ENGAGEMENT_ORACLE'],N12:['N12_PAYMENT_SINGLE_VALIDATOR','N12_NO_PAYMENT_ORACLE']});
const check=(v,c)=>{if(!v)throw Error(c);};
const UUID=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,HASH=/^[a-f0-9]{64}$/;
function eligible(ledger){
 return PROFILES.filter(p=>ledger.some(x=>x.key===p+'-KM'&&['NOT_RUN','PREREQ','SAFE_RETRY'].includes(x.status)));
}
function holdUncertain(ledger,requested,sourceStatus){
 if(sourceStatus!=='REVIEW_REQUIRED')return [];
 const held=[];
 for(const profile of requested||[]){
  const x=ledger.find(z=>z.key===profile+'-KM');
  if(!PROFILES.includes(profile)||!x||!['NOT_RUN','PREREQ','SAFE_RETRY'].includes(x.status))continue;
  x.prior_classification={status:x.status,reason:x.reason||null,blockers:x.blockers||[]};
  x.status='REVIEW_REQUIRED';x.reason='LOCAL_INLINE_REFUSAL_SOURCE_UNCERTAIN';x.blockers=[x.reason];x.source_reference={key:SOURCE};held.push(x.key);
 }
 return held;
}
function validateCheckpoint(profile,p,b){
 check(PROFILES.includes(profile)&&b?.status==='PASS'&&b.profile===profile&&UUID.test(b.po_id||'')&&equal(b.order,p.order),'LOCAL_INLINE_REFUSAL_SCOPE');
 const stages=STAGES[profile];check(b.pending===null&&b.steps?.length===2&&b.steps.every((x,i)=>x.id===stages[i]&&x.state==='PASS'),'LOCAL_INLINE_REFUSAL_STAGES');
 const a=b.steps[0].proof,o=b.steps[1].proof;
 check(HASH.test(a?.screenshot||'')&&Array.isArray(a.screen)&&Array.isArray(a.attempts)&&o?.finance&&o.external_supplier_orders===0,'LOCAL_INLINE_REFUSAL_EVIDENCE');
 const tails=profile==='N11'?['submit','sent','confirm']:['authorize-payment'];
 check(a.attempts.length===tails.length&&tails.every(t=>a.attempts.filter(x=>x.tail===t).length===1)&&a.attempts.every(x=>acceptRefusal(x.tail,x.http,x.code)),'LOCAL_INLINE_REFUSAL_HTTP');
 const facts=o.oracle;
 check(facts?.payment_authorizations===0&&facts.supplier_payments===0&&(profile==='N11'?facts.po_status==='draft'&&facts.commitments===0&&facts.manual_executions===0&&facts.hub_units===0:facts.po_status==='confirmed'&&facts.commitments===1&&facts.commitment_proof==='SIM-LOCAL-COMMIT-'+b.po_id&&a.directorCheck?.commitment_grant===true&&a.directorCheck.payment_grant===true),'LOCAL_INLINE_REFUSAL_ORACLE');
 check(Number.isSafeInteger(b.write_start)&&Number.isSafeInteger(b.write_end)&&b.write_start>=1&&b.write_end-b.write_start===tails.length&&b.write_end<p.writes.length,'LOCAL_INLINE_REFUSAL_WRITE_RANGE');
 const writes=p.writes.slice(b.write_start,b.write_end);
 check(equal(writes,b.writes)&&writes.every((x,i)=>x.state==='HTTP_ACK'&&x.http===a.attempts[i].http&&x.endpoint==='/api/purchasing/po/'+b.po_id+'/'+a.attempts[i].tail),'LOCAL_INLINE_REFUSAL_WRITE_SCOPE');
 const prior=profile==='N11'?'prepare-po':'sim-local-confirm',next=profile==='N11'?'commitment':'internal-payment-auth';
 check(p.writes[b.write_start-1]?.key===prior&&p.writes[b.write_end]?.key===next&&p.steps.find(x=>x.id==='HUB_PO')?.proof?.pos?.length===1&&p.steps.find(x=>x.id==='HUB_PO').proof.pos[0].id===b.po_id,'LOCAL_INLINE_REFUSAL_CHECKPOINT_ORDER');
 return true;
}
function makeResult(profile,source,identity){
 const p=assertSource(source,identity,'KM');check(source.key===SOURCE,'LOCAL_INLINE_REFUSAL_SOURCE');
 const b=p.checkpoint_refusals?.[profile];validateCheckpoint(profile,p,b);
 return {schema:'G6_LOCAL_INLINE_REFUSAL_V1',execution_mode:MODE,scenario_id:profile,market:'KM',sha:identity.sha,db_fingerprint:identity.db_fingerprint,order:p.order,source:{key:SOURCE,proof_sha256:source.sha256},checkpoint:b,refusal_posts:b.writes.length,committed_business_effects:0,external_effects:false,certified:false,full_chain_certified:false,verdict:'LOCAL_'+profile+'_PURCHASING_REFUSAL_TECHNICAL_ONLY',limits:['Actual refusal probes and independent PG oracles at the nominal checkpoint; later nominal operations are not part of this refusal verdict','No replay of the nominal order; technical qualification only']};
}
function assertResult(c,p){
 return PROFILES.includes(c.profile)&&c.market==='KM'&&p?.schema==='G6_LOCAL_INLINE_REFUSAL_V1'&&p.execution_mode===MODE&&p.source?.key===SOURCE&&HASH.test(p.source.proof_sha256||'')&&p.checkpoint?.profile===c.profile&&p.checkpoint.status==='PASS'&&equal(p.order,p.checkpoint.order)&&p.refusal_posts===(c.profile==='N11'?3:1)&&p.committed_business_effects===0&&p.external_effects===false&&p.certified===false&&p.full_chain_certified===false;
}
function assertLink(c,result,source,identity){
 check(assertResult(c,result)&&equal(result,makeResult(c.profile,source,identity)),'LOCAL_INLINE_REFUSAL_LINK_DRIFT');return true;
}
module.exports={MODE,SOURCE,PROFILES,STAGES,eligible,holdUncertain,validateCheckpoint,makeResult,assertResult,assertLink};
