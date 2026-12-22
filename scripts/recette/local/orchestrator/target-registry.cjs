/** @komerce-arch-lite
 * @role local-recipe-target-registry
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Single registry of authorised local recipe targets (M06 historical, P16 isolated) with cross-target refusal; pure, no I/O.
 * @impact-areas recette, safety
 */
'use strict';
const deepFreeze=o=>{for(const v of Object.values(o))if(v&&typeof v==='object')deepFreeze(v);return Object.freeze(o);};
const SHA_PIN='efd5d4f298b4ef7593257208ce7e62ecbb631896';
const TARGETS=deepFreeze({
 M06:{id:'M06',http:{host:'127.0.0.1',port:3917},pg:{host:'127.0.0.1',port:5433,database:'komerce_m06_test'},
  sha:SHA_PIN,fingerprint:'f107c254bc3f57ba1c07e2eb',runtime:'komerce-runtime-main-efd5d4f29',service:'Komerce-V44-Recette-Locale',
  supervisor:{required:true},protectedFromWrites:true,adapterScope:'M06',markets:['KM','CM','CG'],journalPrefix:'m06-permanent-'},
 P16:{id:'P16',http:{host:'127.0.0.1',port:3918},pg:{host:'127.0.0.1',port:5433,database:'komerce_p16_test'},
  sha:SHA_PIN,fingerprint:'98a8c5e2275eac33e0bf4874',runtime:'komerce-runtime-p16-efd5d4f29',service:'Komerce-V44-Recette-P16',
  supervisor:{required:false,reserve:'P16_SUPERVISOR_NOT_PERSISTENT'},protectedFromWrites:false,adapterScope:'P16',markets:['KM','CM','CG'],checkpointPrefix:'p16-checkpoints-'}
});
const ids=()=>Object.keys(TARGETS);
function getTarget(id){if(!Object.hasOwn(TARGETS,id))throw Object.assign(Error('LOCAL_TARGET_UNKNOWN'),{code:'LOCAL_TARGET_UNKNOWN'});return TARGETS[id];}
const other=id=>ids().filter(x=>x!==id).map(x=>TARGETS[x]);
/** observed: non-secret facts collected by the caller; acceptedInstances = instance fingerprints accepted by the durable store (default: registry pin). Returns {ok,violations,warnings}; never throws on a mismatch. */
function validateObserved(id,o={}){
 const t=getTarget(id),v=[],w=[];const add=(c)=>v.push(c);
 const cross=other(id),accepted=o.acceptedInstances||[t.fingerprint];
 if(o.httpHost!==t.http.host)add('HTTP_HOST_NOT_LOOPBACK');
 if(Number(o.httpPort)!==t.http.port)add(cross.some(x=>x.http.port===Number(o.httpPort))?'CROSS_TARGET_HTTP_PORT':'HTTP_PORT_MISMATCH');
 if(o.pgDatabase!==t.pg.database)add(cross.some(x=>x.pg.database===o.pgDatabase)?'CROSS_TARGET_DATABASE':'PG_DATABASE_MISMATCH');
 if(o.pgHost!==t.pg.host)add('PG_HOST_MISMATCH');
 if(Number(o.pgPort)!==t.pg.port)add(Number(o.pgPort)===5432?'PG_PORT_5432_FORBIDDEN':'PG_PORT_MISMATCH');
 if(o.sha!==t.sha)add('SHA_DRIFT');
 const fps=[o.healthFingerprint,o.pgFingerprint].filter(x=>x!==undefined);
 if(fps.some(f=>cross.some(x=>x.fingerprint===f)))add('CROSS_TARGET_FINGERPRINT');
 else if(fps.length<2||fps.some(f=>!accepted.includes(f))||new Set(fps).size!==1)add('FINGERPRINT_NOT_ACCEPTED_INSTANCE');
 if(o.pgReadOnly!==true)add('PG_SESSION_NOT_READ_ONLY');
 if(o.komerceEnv!=='test'||o.nodeEnv!=='test')add('ENV_NOT_TEST');
 if(o.railway)add('RAILWAY_FORBIDDEN');
 if(o.listenersLoopbackOnly!==true)add('LISTENER_NOT_LOOPBACK_ONLY');
 if(o.networkGuard!==true)add('NETWORK_GUARD_MISSING');
 if(o.envFilePresent)add('RUNTIME_ENV_FILE_PRESENT');
 if(o.v44Generation==null)w.push('V44_ACTIVATION_UNPROVEN_PRE_LOGIN');else if(o.v44Generation!=='v44-r0')add('V44_NOT_ACTIVE');
 if(t.runtimeDigest&&o.runtimeDigest!==t.runtimeDigest)add('RUNTIME_DIGEST_DRIFT');
 if(!t.runtimeDigest)w.push('RUNTIME_DIGEST_NOT_PINNED');
 const sup=o.supervisor||'ABSENT';
 if(sup!=='RUNNING'&&sup!=='READY'){if(t.supervisor.required)add('SUPERVISOR_NOT_READY');else w.push(t.supervisor.reserve);}
 return {ok:v.length===0,violations:v,warnings:w};
}
/** An adapter is bound to one target scope; any other target is refused. */
function assertAdapterScope(adapterScope,targetId){
 const t=getTarget(targetId);
 if(adapterScope!==t.adapterScope)throw Object.assign(Error('LOCAL_ADAPTER_SCOPE_MISMATCH'),{code:'LOCAL_ADAPTER_SCOPE_MISMATCH',adapterScope,targetId});
 return true;
}
/** Loopback TCP allow-list for a runner bound to one target (HTTP + PG only). */
function allowedConnect(targetId,host,port){
 const t=getTarget(targetId);
 return host===t.http.host&&[t.http.port,t.pg.port].includes(Number(port));
}
/** Anti global-substitution: a source bound to `targetId` must not carry the other target's literals. */
function foreignLiterals(text,targetId){
 const hits=[];
 for(const o of other(targetId)){
  if(new RegExp('(?<![0-9])'+o.http.port+'(?![0-9])').test(text))hits.push(String(o.http.port));
  if(text.includes(o.pg.database))hits.push(o.pg.database);
  if(text.includes(o.fingerprint))hits.push(o.fingerprint);
 }
 return hits;
}
module.exports={TARGETS,ids,getTarget,validateObserved,assertAdapterScope,allowedConnect,foreignLiterals};
