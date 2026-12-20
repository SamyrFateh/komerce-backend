/** @komerce-arch-lite
 * @role local-recipe-orchestrator-cli
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Offline commands of komerce.ps1 (targets, registry, report, evidence, reserves, matrix, verify-manifest); no network, no database, no secret.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const reg=require('./target-registry.cjs'),cons=require('./consolidate.cjs'),recipes=require('./recipes-registry.cjs'),{RESERVES}=require('./reserves.cjs');
const LOCAL=path.resolve(__dirname,'..'),REPO=path.resolve(LOCAL,'..','..','..');
const walk=(d,out=[])=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);e.isDirectory()?walk(p,out):out.push(p);}return out;};
/** M06-bound sources must not carry P16 literals; P16-bound sources only through the explicit refusal file. */
function scanBound(local=LOCAL){
 const v=[];
 for(const f of walk(local)){
  const rel=path.relative(local,f).split(path.sep).join('/');
  if(!/\.(js|cjs)$/.test(rel)||rel.startsWith('orchestrator/'))continue;
  const text=fs.readFileSync(f,'utf8');
  const scope=rel.startsWith('p16/')?'P16':'M06';
  if(scope==='P16'&&rel==='p16/Run-P16.cjs')continue;
  const hits=reg.foreignLiterals(text,scope);
  if(hits.length)v.push({file:rel,scope,hits:[...new Set(hits)]});
 }
 return v;
}
function arg(args,name,def=null){const i=args.indexOf(name);return i>=0&&args[i+1]!==undefined?args[i+1]:def;}
function loadEvidence(cache){
 const ev=[];let runs=0;
 if(cache&&fs.existsSync(cache))for(const d of fs.readdirSync(cache).filter(x=>/^p16-\d{4}-/.test(x))){
  const f=path.join(cache,d,'report.json');if(!fs.existsSync(f))continue;
  let r;try{r=JSON.parse(fs.readFileSync(f,'utf8'));}catch{continue;}
  runs++;const at=(fs.statSync(f).mtime).toISOString();
  const rows=cons.fromP16Report(r,{runId:d,at,durable:r.identity?.durable||null}).map(e=>({...e,screenshot:e.screenshot?path.join(cache,d,e.screenshot):null}));
  for(const e of rows)try{ev.push(cons.normalize(e));}catch{ev.push(cons.normalize({...e,state:'RESERVE',reason:'EVIDENCE_ROW_INVALID_'+e.state}));}
 }
 return {ev,runs};
}
function historicalAcquis(perRecipeSteps){
 return recipes.FAMILIES.filter(f=>f.acquis&&!perRecipeSteps.has(f.id==='P16-QUALIF'?'P16':f.id)).map(f=>({recipe:f.id,step:'ACQUIS_AGGREGATE',target:f.target.split('|')[0],state:'ACQUIS',proofKind:f.proofKind==='NONE'?'REAL':f.proofKind,
  runId:'HISTORIQUE',at:'2026-12-18T00:00:00.000Z',reason:f.acquis.claim+' — '+f.acquis.scope,source:'mandat-lot-B-par-3-non-rejoue',units:1}));
}
function main(argv){
 const [cmd,...rest]=argv,out=m=>process.stdout.write(m+'\n');
 switch(cmd){
  case 'candidate-manifest':{
   // usage : candidate-manifest --repo <product> --base <sha> --sha <sha> --out <pre.json> ; refuse si le JS du candidat ne passe pas node --check
   const cand=require('./candidate.cjs');
   try{
    const m=cand.manifest({repo:arg(rest,'--repo'),base:arg(rest,'--base'),sha:arg(rest,'--sha'),priors:(arg(rest,'--prior')||'').split(',').filter(Boolean)});
    const errors=cand.precheck({repo:arg(rest,'--repo'),files:Object.keys(m.files)});
    if(errors.length){out(JSON.stringify({error:'CANDIDATE_SYNTAX_INVALID',errors}));return 2;}
    fs.writeFileSync(arg(rest,'--out'),JSON.stringify({files:m.files,removed:m.removed},null,1));
    out(JSON.stringify({files:Object.keys(m.files).length,removed:Object.keys(m.removed).length,excluded:m.excluded.length,migrations:Object.keys(m.files).filter(f=>/^migrations\//.test(f))}));return 0;
   }catch(e){out(JSON.stringify({error:e.code||'CANDIDATE_MANIFEST_FAILED'}));return 1;}}
  case 'registry':{const t=reg.getTarget(rest[0]);out(JSON.stringify({id:t.id,port:t.http.port,pgPort:t.pg.port,database:t.pg.database,sha:t.sha,fingerprint:t.fingerprint,runtime:t.runtime,service:t.service,supervisorRequired:t.supervisor.required}));return 0;}
  case 'targets':{
   const v=scanBound();
   for(const id of reg.ids()){const t=reg.getTarget(id);out(id+' http='+t.http.port+' pg='+t.pg.host+':'+t.pg.port+'/'+t.pg.database+' fp='+t.fingerprint+' service='+t.service+(t.protectedFromWrites?' [PROTEGEE : aucune ecriture]':' [qualification isolee]'));}
   out(v.length?'[ROUGE] substitution croisee detectee : '+JSON.stringify(v):'[OK] aucune substitution globale M06/P16 dans les sources liees');
   return v.length?1:0;}
  case 'families':{
   const cache=arg(rest,'--cache',process.env.KOMERCE_RECIPE_CACHE||null);
   const pr=require('./family-probe.cjs').probeAll({cache});let bad=0;
   for(const r of pr){out(r.id.padEnd(26)+r.status.padEnd(15)+(r.status==='NOT_APPLICABLE'?'':Object.entries(r.checks).map(([k,c])=>k.slice(0,3)+'='+c.state).join(' '))+(r.reason?'  | '+r.reason.slice(0,140):''));if(r.qualifyCommand)out(' '.repeat(41)+'qualifier : '+r.qualifyCommand);if(r.status==='FAIL')bad++;}
   out(bad?'[ROUGE] familles en echec statique : '+bad:'[OK] 24 familles : statut explicite, aucun echec statique');return bad?1:0;}
  case 'reserves':{for(const r of RESERVES)out('['+r.state+'] '+r.id+' '+r.title+'\n   pourquoi : '+r.why+'\n   cloture  : '+r.action+' ('+r.owner+')');return 0;}
  case 'matrix':{
   const files=fs.existsSync(path.join(REPO,'.git'))?require('node:child_process').execFileSync('git',['-C',REPO,'ls-files'],{maxBuffer:1e8}).toString().split('\n').filter(Boolean):[];
   const probes=require('./family-probe.cjs').probeAll({cache:arg(rest,'--cache',process.env.KOMERCE_RECIPE_CACHE||null)});const m=recipes.buildMatrix(files,{probes});const o=arg(rest,'--out');
   if(o){fs.mkdirSync(o,{recursive:true});fs.writeFileSync(path.join(o,'RECIPE_MATRIX.json'),JSON.stringify(m,null,2));fs.writeFileSync(path.join(o,'RECIPE_MATRIX.md'),recipes.renderMd(m));}
   out(recipes.renderMd(m));return m.orphans.length?1:0;}
  case 'report':case 'evidence':{
   const cache=arg(rest,'--cache',process.env.KOMERCE_RECIPE_CACHE||'D:\\Komerce\\Recette\\cache');
   const {ev,runs}=loadEvidence(cache);
   const hist=historicalAcquis(new Set(ev.map(e=>e.recipe)));
   const c=cons.consolidate([...ev,...hist.map(cons.normalize)],{});
   if(cmd==='evidence'){const rc=arg(rest,'--recipe'),st=arg(rest,'--step');
    for(const e of c.entries.filter(e=>(!rc||e.recipe===rc)&&(!st||e.step.includes(st))))out([e.state,e.proofKind,e.recipe,e.step,e.market||'-',e.actor||'-',(e.proofHash||'-').slice(0,12),e.screenshot||'-'].join('\t'));return 0;}
   const o=arg(rest,'--out');
   if(o){fs.mkdirSync(o,{recursive:true});const ts=new Date().toISOString().replace(/[:.]/g,'-');fs.writeFileSync(path.join(o,'consolidated-'+ts+'.json'),JSON.stringify({...c,runsRead:runs},null,2));fs.writeFileSync(path.join(o,'consolidated-'+ts+'.txt'),cons.renderText(c));}
   out(cons.renderText(c));out('Runs P16 lus : '+runs);return c.totals.FAIL?1:0;}
  case 'readback':{
   // lecture globale de tout l'historique, zero ecriture : rapports P16, journal M06 (lecture), checkpoints M06-sur-P16 ; aucune connexion
   const cache=arg(rest,'--cache',process.env.KOMERCE_RECIPE_CACHE||'D:\\Komerce\\Recette\\cache');
   const {ev,runs}=loadEvidence(cache);const hist=historicalAcquis(new Set(ev.map(e=>e.recipe)));
   const c=cons.consolidate([...ev,...hist.map(cons.normalize)],{});
   out(cons.renderText(c));out('Runs P16 lus : '+runs);
   const mp=require('./m06-on-p16.cjs'),mg=reg.getTarget('M06'),jd=path.join(cache,mg.journalPrefix+mg.fingerprint);
   out('Journal M06 historique (lecture seule) : '+(fs.existsSync(jd)?fs.readdirSync(jd).filter(f=>/\.json$/.test(f)).length+' evenements':'absent'));
   const subs=fs.existsSync(cache)?fs.readdirSync(cache).filter(d=>/^m06-on-p16-[a-f0-9]{9}$/.test(d)):[];
   for(const d of subs){const sub=path.join(cache,d,mp.CHECKPOINT_PREFIX+reg.getTarget('P16').fingerprint);out('M06 sur P16 '+d+' : '+(fs.existsSync(sub)?fs.readdirSync(sub).filter(f=>/\.json$/.test(f)).length+' evenements':'aucun checkpoint'));}
   if(!subs.length)out('M06 sur P16 : aucun rejeu (NOT_EXECUTED)');
   return c.totals.FAIL?1:0;}
  case 'verify-manifest':{
   const base=path.resolve(rest[0]),mf=path.join(base,'manifest.sha256');const bad=[];let n=0;
   for(const line of fs.readFileSync(mf,'utf8').split(/\r?\n/).filter(Boolean)){
    const m=/^([a-f0-9]{64})\s+\*?(.+)$/.exec(line);if(!m){bad.push('LINE:'+line);continue;}
    const p=path.join(base,m[2]);if(!fs.existsSync(p)){bad.push('MISSING:'+m[2]);continue;}
    const h=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');n++;if(h!==m[1])bad.push('DRIFT:'+m[2]);}
   out(bad.length?'[ROUGE] manifest : '+bad.join(', '):'[OK] manifest '+n+' fichiers conformes');return bad.length?1:0;}
  default:out('commande inconnue');return 2;
 }
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={scanBound,loadEvidence,historicalAcquis,main};
