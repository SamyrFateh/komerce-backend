/** @komerce-arch-lite
 * @role local-recipe-candidate-manifest
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Builds the install manifest of an exact GitHub candidate (git diff base..sha) for package-apply (drift refusal, backup, rollback) and prevalidates its JavaScript syntax. Local git only, no network, no secret.
 * @impact-areas recette, safety
 */
'use strict';
const cp=require('node:child_process');
const {normHash}=require('./package-apply.cjs');
const SHA=/^[a-f0-9]{40}$/;
/** runtime = product code ; tests, docs, CI and the recipe scripts themselves stay in the product checkout */
const EXCLUDED=Object.freeze(['tests/','docs/','.github/','scripts/recette/','node_modules/']);
const bad=(c,extra)=>Object.assign(Error(c),{code:c,...extra});
const git=(repo,args,opts={})=>cp.execFileSync('git',['-C',repo,...args],{maxBuffer:1<<30,...opts});
const included=rel=>!EXCLUDED.some(p=>rel.startsWith(p));
function diffEntries(repo,base,sha){
 if(!SHA.test(base)||!SHA.test(sha))throw bad('CANDIDATE_SHA_INVALID');
 const out=git(repo,['diff','--name-status','--no-renames','-z',base,sha]).toString('utf8').split('\0').filter(Boolean);
 const entries=[];
 for(let i=0;i+1<out.length;i+=2)entries.push({status:out[i][0],path:out[i+1]});
 return entries;
}
function manifest({repo,base,sha}){
 const files={},removed={},excluded=[];
 for(const e of diffEntries(repo,base,sha)){
  if(!included(e.path)){excluded.push(e.path);continue;}
  if(/(^|\/)\.\.(\/|$)/.test(e.path)||e.path.startsWith('/'))throw bad('CANDIDATE_PATH_UNSAFE',{path:e.path});
  if(e.status==='D'){removed[e.path]=[normHash(git(repo,['show',base+':'+e.path]))];continue;}
  const post=normHash(git(repo,['show',sha+':'+e.path]));
  files[e.path]={pre:e.status==='A'?[null]:[normHash(git(repo,['show',base+':'+e.path]))],post};
 }
 return {base,sha,files,removed,excluded};
}
/** node --check on every changed script of the candidate (checked-out product tree), before any runtime write */
function precheck({repo,files,node=process.execPath}){
 const errors=[];
 for(const rel of files.filter(f=>/\.(js|cjs|mjs)$/.test(f))){
  const r=cp.spawnSync(node,['--check',require('node:path').join(repo,rel)],{encoding:'utf8'});
  if(r.status!==0)errors.push({path:rel,error:String(r.stderr||'').split('\n').slice(0,3).join(' ').slice(0,300)});
 }
 return errors;
}
module.exports={EXCLUDED,diffEntries,manifest,precheck};
