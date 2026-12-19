/** @komerce-arch-lite
 * @role local-recipe-package-apply
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Idempotent application of the lot B package onto a worktree: drift refusal, backup, post-hash verification, automatic and manual rollback. Local files only.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const bad=(c,extra)=>Object.assign(Error(c),{code:c,...extra});
/** text hash independent of CRLF/LF checkout style */
function normHash(buf){const out=[];for(let i=0;i<buf.length;i++){if(buf[i]===13&&buf[i+1]===10)continue;out.push(buf[i]);}return crypto.createHash('sha256').update(Buffer.from(out)).digest('hex');}
const hashOf=f=>fs.existsSync(f)?normHash(fs.readFileSync(f)):null;
const safeRel=r=>{if(path.isAbsolute(r)||r.split(/[\\/]/).includes('..'))throw bad('PACKAGE_PATH_UNSAFE',{path:r});return r;};
function plan({worktree,payload,pre}){
 const actions=[];
 for(const [rel,h] of Object.entries(pre.files)){
  safeRel(rel);
  const src=path.join(payload,rel);if(!fs.existsSync(src))throw bad('PACKAGE_PAYLOAD_MISSING',{path:rel});
  if(normHash(fs.readFileSync(src))!==h.post)throw bad('PACKAGE_PAYLOAD_HASH_MISMATCH',{path:rel});
  const cur=hashOf(path.join(worktree,rel));
  let action;
  if(cur===h.post)action='SKIP_ALREADY_APPLIED';else if([].concat(h.pre).includes(cur))action='APPLY';else action='DRIFT';
  actions.push({path:rel,action,current:cur,pre:h.pre,post:h.post});
 }
 for(const [rel,hs] of Object.entries(pre.removed||{})){
  safeRel(rel);const cur=hashOf(path.join(worktree,rel));
  actions.push({path:rel,action:cur===null?'SKIP_ALREADY_APPLIED':[].concat(hs).includes(cur)?'REMOVE':'DRIFT',current:cur,pre:hs,post:null});
 }
 return {actions,drift:actions.filter(a=>a.action==='DRIFT').map(a=>a.path),toApply:actions.filter(a=>['APPLY','REMOVE'].includes(a.action)).length};
}
function apply({worktree,payload,pre,backupDir}){
 const p=plan({worktree,payload,pre});
 if(p.drift.length)throw bad('PACKAGE_SOURCE_DRIFT',{drift:p.drift});
 const todo=p.actions.filter(a=>['APPLY','REMOVE'].includes(a.action));
 fs.mkdirSync(backupDir,{recursive:true});
 const record={createdAt:new Date().toISOString(),files:[]};
 for(const a of todo){
  const dst=path.join(worktree,a.path),existed=fs.existsSync(dst);
  if(existed){const b=path.join(backupDir,'files',a.path);fs.mkdirSync(path.dirname(b),{recursive:true});fs.copyFileSync(dst,b);}
  record.files.push({path:a.path,existed,preHash:a.current,postHash:a.post});
 }
 fs.writeFileSync(path.join(backupDir,'backup.json'),JSON.stringify(record,null,2));
 try{
  for(const a of todo){
   const dst=path.join(worktree,a.path);
   if(a.action==='REMOVE'){fs.rmSync(dst);continue;}
   fs.mkdirSync(path.dirname(dst),{recursive:true});
   fs.copyFileSync(path.join(payload,a.path),dst);
   if(hashOf(dst)!==a.post)throw bad('PACKAGE_POST_HASH_MISMATCH',{path:a.path});
  }
 }catch(e){rollback({worktree,backupDir,force:true});throw e;}
 return {applied:todo.map(a=>a.path),skipped:p.actions.filter(a=>a.action!=='APPLY').map(a=>a.path),backupDir};
}
/** restores backed-up files; created files are removed only if they still carry the package hash (never delete user edits). */
function rollback({worktree,backupDir,force=false}){
 const rec=JSON.parse(fs.readFileSync(path.join(backupDir,'backup.json'),'utf8'));
 const restored=[],removed=[],kept=[];
 for(const f of rec.files){
  const dst=path.join(worktree,f.path);
  if(f.existed){fs.copyFileSync(path.join(backupDir,'files',f.path),dst);restored.push(f.path);}
  else if(fs.existsSync(dst)){if(force||hashOf(dst)===f.postHash){fs.rmSync(dst);removed.push(f.path);}else kept.push(f.path);}
 }
 return {restored,removed,kept};
}
/** Rollback verifiable : chaque fichier sauvegarde retrouve son empreinte d'origine (pre), chaque fichier cree par le paquet a disparu ; aucune modification locale n'est comptee comme ecrasee. */
function verifyRollback({worktree,pre,backupDir}){
 const rec=JSON.parse(fs.readFileSync(path.join(backupDir,'backup.json'),'utf8')),bad2=[];
 for(const f of rec.files){
  const cur=hashOf(path.join(worktree,f.path));
  if(f.existed){if(cur!==f.preHash)bad2.push(f.path);}
  else if(cur!==null&&cur===f.postHash)bad2.push(f.path);
 }
 return {ok:bad2.length===0,checked:rec.files.length,mismatch:bad2};
}
function main(argv){
 const [cmd,...r]=argv;const a=n=>{const i=r.indexOf(n);return i>=0?r[i+1]:null;};
 const pre=JSON.parse(fs.readFileSync(a('--pre'),'utf8'));
 const o={worktree:a('--worktree'),payload:a('--payload'),pre,backupDir:a('--backup')};
 try{
  if(cmd==='plan'){const p=plan(o);console.log(JSON.stringify({toApply:p.toApply,already:p.actions.filter(x=>x.action==='SKIP_ALREADY_APPLIED').length,drift:p.drift}));return p.drift.length?2:0;}
  if(cmd==='apply'){console.log(JSON.stringify(apply(o)));return 0;}
  if(cmd==='verify-rollback'){const v=verifyRollback({worktree:o.worktree,pre,backupDir:o.backupDir});console.log(JSON.stringify(v));return v.ok?0:2;}
  if(cmd==='rollback'){console.log(JSON.stringify(rollback({worktree:o.worktree,backupDir:o.backupDir})));return 0;}
  console.log('commande inconnue');return 3;
 }catch(e){console.log(JSON.stringify({error:e.code||'PACKAGE_FAILED',detail:e.drift||e.path||undefined}));return e.code==='PACKAGE_SOURCE_DRIFT'?2:1;}
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={normHash,plan,apply,rollback,verifyRollback,main};
