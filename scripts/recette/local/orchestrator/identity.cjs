/** @komerce-arch-lite
 * @role local-recipe-identity
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Separate durable database identity, current instance identity, code version and business-proof digest; refuse silent re-pinning.
 * @impact-areas recette, safety
 */
'use strict';
const crypto=require('node:crypto');
const sha=o=>crypto.createHash('sha256').update(typeof o==='string'?o:JSON.stringify(o)).digest('hex');
const HEX24=/^[a-f0-9]{24}$/;
/** parts = computeDbFingerprint(...).parts (name/oid/sysid are stable across restarts, started is not). */
function durableId(parts,database){
 if(!parts||!parts.name||!parts.oid||!parts.sysid||!database)throw Object.assign(Error('IDENTITY_PARTS_MISSING'),{code:'IDENTITY_PARTS_MISSING'});
 return sha(['durable',database,parts.name,parts.oid,parts.sysid].join('|')).slice(0,24);
}
function observe({database,fingerprint,parts,codeSha,runtimeDigest}){
 return {durable:durableId(parts,database),instance:fingerprint,startedPart:parts.started,codeSha,runtimeDigest:runtimeDigest||null};
}
/** Compare an observation with the pin recorded in the durable store. */
function classify(pin,obs){
 if(!pin)return {state:'FIRST_QUALIFICATION',accept:false,reason:'NO_PIN'};
 if(pin.durable!==obs.durable)return {state:'DURABLE_CHANGED',accept:false,reason:'DATABASE_IS_NOT_THE_QUALIFIED_ONE'};
 if(pin.codeSha!==obs.codeSha)return {state:'CODE_CHANGED',accept:false,reason:'CODE_VERSION_DRIFT'};
 if(pin.instance===obs.instance)return {state:'SAME',accept:true};
 if((pin.instanceHistory||[]).some(h=>h.instance===obs.instance))return {state:'KNOWN_INSTANCE',accept:true};
 return {state:'INSTANCE_CHANGED',accept:false,reason:'NEW_INSTANCE_NEEDS_REQUALIFICATION'};
}
/** Explicit requalification: only for INSTANCE_CHANGED, only with the exact new instance id, never for another database. */
function requalify(pin,obs,{acceptInstance,at}){
 const c=classify(pin,obs);
 if(c.state!=='INSTANCE_CHANGED')throw Object.assign(Error('REQUALIFY_NOT_APPLICABLE_'+c.state),{code:'REQUALIFY_NOT_APPLICABLE'});
 if(!HEX24.test(acceptInstance||'')||acceptInstance!==obs.instance)throw Object.assign(Error('REQUALIFY_INSTANCE_NOT_CONFIRMED'),{code:'REQUALIFY_INSTANCE_NOT_CONFIRMED'});
 return {...pin,instance:obs.instance,instanceHistory:[...(pin.instanceHistory||[]),{instance:pin.instance,until:at},],requalifiedAt:at};
}
function firstPin(obs,at){return {durable:obs.durable,instance:obs.instance,codeSha:obs.codeSha,runtimeDigest:obs.runtimeDigest,instanceHistory:[],pinnedAt:at};}
/** A checkpoint remains usable only if durable identity matches AND (legacy) its fingerprint is a known instance, and its proof digest equals a fresh PG re-read. */
function checkpointTargetOk(cp,pin){
 if(!cp||!pin)return false;
 const known=new Set([pin.instance,...(pin.instanceHistory||[]).map(h=>h.instance)]);
 return cp.target?.durable?cp.target.durable===pin.durable:known.has(cp.target?.fingerprint);
}
function checkpointUsable(cp,pin,ref,freshProofHash){
 return checkpointTargetOk(cp,pin)&&cp.business?.ref===ref&&cp.proof?.hash===freshProofHash;
}
module.exports={sha,durableId,observe,classify,requalify,firstPin,checkpointTargetOk,checkpointUsable};
