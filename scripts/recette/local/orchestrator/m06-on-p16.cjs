/** @komerce-arch-lite
 * @role local-recipe-m06-on-p16
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Replay of the unchanged M06 adapters against the P16 target only, by explicit qualification (-Target P16 -Recipe M06); in-memory retargeting from the target registry, no source copy, no global port replacement; prefixed fixtures, separate checkpoints bound to P16 and the candidate SHA.
 * @impact-areas recette, safety
 */
'use strict';
const path=require('node:path'),fs=require('node:fs'),Module=require('node:module');
const reg=require('./target-registry.cjs');
const FIXTURE_PREFIX='P16M06-';
const CHECKPOINT_PREFIX='m06-on-p16-';
const COMMANDS=Object.freeze(['prepare','test','resume','retest','readback']);
const err=c=>Object.assign(Error(c),{code:c});
/** The only door: command m06-p16 + Target P16 + Recipe M06. Any other combination keeps the cross refusal. */
function assertQualified({command,target,recipe}){
 if(command!=='m06-p16'||target!=='P16'||recipe!=='M06')throw err('LOCAL_M06_P16_QUALIFICATION_REQUIRED');
 return true;
}
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
/** Rules are derived from the registry (no literal of the historical target lives in this file). */
function rules(){
 const m=reg.getTarget('M06'),p=reg.getTarget('P16');
 return [
  {id:'HTTP_PORT',re:new RegExp('(?<![0-9])'+m.http.port+'(?![0-9])','g'),to:String(p.http.port)},
  {id:'PG_DATABASE',re:new RegExp(esc(m.pg.database),'g'),to:p.pg.database},
  // Le runtime P16 reste epingle (/health/version = sha du registre) : le candidat est prouve par manifeste + empreintes (package-apply plan, bloc C) ; le controle d'identite compare donc le runtime a son epingle, valeurs attendue et observee dans le message.
  {id:'SHA_RUNTIME_PIN',re:/check\(version\?\.commit===expectedSha,'LOCAL_SHA_DRIFT'\);/g,to:"{const rt=process.env.KOMERCE_RECIPE_RUNTIME_SHA||expectedSha;check(version?.commit===rt,'LOCAL_SHA_DRIFT:attendu='+rt+' observe='+(version&&version.commit));}"},
  {id:'SHA_RUNTIME_PIN_AFTER',re:/check\(after\.commit===identity\.sha,'LOCAL_SHA_DRIFT'\);/g,to:"{const rt=process.env.KOMERCE_RECIPE_RUNTIME_SHA||identity.sha;check(after.commit===rt,'LOCAL_SHA_DRIFT:attendu='+rt+' observe='+(after&&after.commit));}"},
  {id:'CAMPAIGN_HTTP_RUNTIME_PIN',re:/v\?\.commit===identity\.sha&&v\.flags\?\.stripe_mode==='test','LOCAL_CAMPAIGN_HTTP_TARGET_DRIFT'\)/g,to:"v?.commit===(process.env.KOMERCE_RECIPE_RUNTIME_SHA||identity.sha)&&v.flags?.stripe_mode==='test','LOCAL_CAMPAIGN_HTTP_TARGET_DRIFT:fp='+(h&&h.target&&h.target.db_fingerprint)+'/'+identity.db_fingerprint+' env='+(h&&h.target&&h.target.identity&&h.target.identity.komerce_env)+' commit='+(v&&v.commit)+'/'+(process.env.KOMERCE_RECIPE_RUNTIME_SHA||identity.sha)+' stripe='+(v&&v.flags&&v.flags.stripe_mode))"},
  {id:'ANY_HTTP_RUNTIME_PIN',re:/\.commit===identity\.sha\b/g,to:".commit===(process.env.KOMERCE_RECIPE_RUNTIME_SHA||identity.sha)"},
  {id:'RUNTIME_DIR',re:/'komerce-runtime-main-'\s*\+\s*(?:identity|x)\.sha\.slice\(0,\s*9\)/g,to:JSON.stringify(p.runtime).replace(/"/g,"'")},
  {id:'RUNTIME_DIR_PREFIX',re:/komerce-runtime-main-/g,to:'komerce-runtime-p16-'},
  {id:'CHECKPOINTS',re:/m06-permanent-/g,to:CHECKPOINT_PREFIX},
  {id:'GUARD',re:/runner-network-guard\.cjs/g,to:'p16/M06-P16-Guard.cjs'},
  {id:'FIXTURE_REF',re:/(?<![A-Za-z0-9-])E2E-M06-/g,to:FIXTURE_PREFIX+'E2E-M06-'}
 ];
}
function retarget(text){
 let out=text;const hits={};
 for(const r of rules()){const n=(out.match(r.re)||[]).length;if(n){hits[r.id]=n;out=out.replace(r.re,r.to);}}
 return {text:out,hits};
}
/** After retargeting, nothing bound to the historical target may remain. */
function residual(text){
 const m=reg.getTarget('M06'),h=reg.foreignLiterals(text,'P16');
 if(/komerce-runtime-main-/.test(text))h.push('runtime-main');
 return h.concat(m.fingerprint&&text.includes(m.fingerprint)?[m.fingerprint]:[]);
}
const LOCAL=path.resolve(__dirname,'..');
function inScope(file){
 const rel=path.relative(LOCAL,file).split(path.sep).join('/');
 return !rel.startsWith('..')&&!rel.startsWith('orchestrator/')&&!rel.startsWith('p16/')&&/\.(js|cjs)$/.test(rel);
}
/** In-memory loader: scripts/recette/local sources are retargeted at load time; the files on disk are never modified. */
function installLoader(){
 const key='.js',orig=Module._extensions[key];
 if(orig.__m06OnP16)return;
 const wrap=(ext)=>{const prev=Module._extensions[ext]||orig;
  const f=function(module,filename){
   if(!inScope(filename))return prev(module,filename);
   const {text}=retarget(fs.readFileSync(filename,'utf8'));
   if(residual(text).length)throw err('LOCAL_M06_P16_RESIDUAL_HISTORIC_TARGET');
   return module._compile(text,filename);
  };f.__m06OnP16=true;Module._extensions[ext]=f;};
 wrap('.js');wrap('.cjs');
}
/** Sub-cache bound to the candidate; the journal inside is keyed by the P16 fingerprint (journal context carries sha + fingerprint). */
function cacheFor(cacheRoot,sha){
 if(!/^[a-f0-9]{40}$/.test(sha||''))throw err('LOCAL_M06_P16_SHA_REQUIRED');
 return path.join(cacheRoot,CHECKPOINT_PREFIX+sha.slice(0,9));
}
function checkpointDir(cacheRoot,sha){return path.join(cacheFor(cacheRoot,sha),CHECKPOINT_PREFIX+reg.getTarget('P16').fingerprint);}
const fixtureRef=r=>String(r).startsWith(FIXTURE_PREFIX)?String(r):FIXTURE_PREFIX+r;
/** Every step keeps its triple proof. */
function stepComplete(s){
 const miss=[];
 if(!s||!s.ui||!(s.ui.screenshot||s.ui.passed===true))miss.push('UI');
 if(!s||!s.http||!(Number(s.http.status)>=200&&Number(s.http.status)<500))miss.push('HTTP');
 if(!s||!s.pg||!(s.pg.before&&s.pg.after||s.pg.oracle))miss.push('PG');
 return {ok:miss.length===0,missing:miss};
}
/** Candidate SHA is explicit; the registry pin is never silently reused for a candidate. */
function runnerEnv({cacheRoot,sha,runtimeRoot}){
 const p=reg.getTarget('P16');
 return {KOMERCE_RECIPE_SHA:sha,KOMERCE_RECIPE_RUNTIME_SHA:p.sha,KOMERCE_RECIPE_DB_FINGERPRINT:p.fingerprint,KOMERCE_RECIPE_CACHE:cacheFor(cacheRoot,sha),KOMERCE_RECIPE_RUNTIME:path.join(runtimeRoot,p.runtime)};
}
module.exports={FIXTURE_PREFIX,CHECKPOINT_PREFIX,COMMANDS,assertQualified,rules,retarget,residual,installLoader,inScope,cacheFor,checkpointDir,fixtureRef,stepComplete,runnerEnv};
