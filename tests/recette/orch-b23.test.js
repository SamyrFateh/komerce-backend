'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),cp=require('node:child_process');
const L=path.join(__dirname,'..','..','scripts','recette','local'),ORCH=path.join(L,'orchestrator');
const run=fs.readFileSync(path.join(L,'p16','Run-P16.cjs'),'utf8'),lots=fs.readFileSync(path.join(L,'p16','Lots-P16.cjs'),'utf8');
const ps=fs.readFileSync(path.join(L,'komerce.ps1'),'utf8'),sup=fs.readFileSync(path.join(L,'p16','Install-P16-Supervisor.ps1'),'utf8');
const apply=fs.readFileSync(path.join(__dirname,'..','..','docs','recette','handovers','2026-12-19','lot-b','Apply-LotB23.ps1'),'utf8');
const {captureModel,modelPath}=require(path.join(ORCH,'model-capture.cjs'));
const region=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i,'region '+a);return s.slice(i,j);};

/** faux serveur HTTP local + mock Playwright minimal : de vraies reponses HTTP, livrees aux ecouteurs waitForResponse. */
async function sim(routes){
 const srv=http.createServer((q,r)=>{const u=new URL(q.url,'http://x');const h=routes[u.pathname];if(!h){r.statusCode=404;return r.end('{}');}r.statusCode=h.status||200;r.end(h.raw!==undefined?h.raw:JSON.stringify(h.body));});
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+srv.address().port;
 const listeners=new Set();
 const page={waitForResponse:(pred,{timeout})=>new Promise((res,rej)=>{const t=setTimeout(()=>{listeners.delete(l);rej(new Error('Timeout '+timeout));},timeout);const l=r=>{if(pred(r)){clearTimeout(t);listeners.delete(l);res(r);}};listeners.add(l);})};
 const get=async(p,method='GET')=>{const r=await fetch(base+p,{method});const raw=await r.text();const resp={url:()=>base+p,status:()=>r.status,request:()=>({method:()=>method}),json:async()=>JSON.parse(raw)};for(const l of [...listeners])l(resp);return resp;};
 return {page,get,close:()=>srv.close()};
}
test('B23 freshModel : JSON de la reponse HTTP exacte du perimetre, attente enregistree avant l action',async()=>{
 const s=await sim({[modelPath('KM')]:{body:{posts:[{id:'km'}]}},[modelPath('CM')]:{body:{posts:[{id:'cm'}]}},[modelPath(null)]:{body:{posts:[{id:'g'}]}}});
 try{
  // l action declenche d abord le modele d un AUTRE perimetre, puis un POST, puis le bon : seul le chemin exact compte
  let order=[];
  const r=await captureModel({page:s.page,market:'KM',timeoutMs:2000,act:async()=>{order.push('act');await s.get(modelPath('CM'));await s.get(modelPath('KM'),'POST');await s.get(modelPath('KM'));return 'frame';}});
  assert.deepEqual(r.model,{posts:[{id:'km'}]});assert.equal(r.value,'frame');assert.equal(r.path,'/api/admin/workspaces/pricing/market/KM/cost-centers');
  const g=await captureModel({page:s.page,market:null,timeoutMs:2000,act:async()=>{await s.get(modelPath(null));}});
  assert.deepEqual(g.model,{posts:[{id:'g'}]});assert.equal(g.path,'/api/admin/workspaces/pricing/cost-centers');
 }finally{s.close();}
});
test('B23 freshModel : timeout explicite BLOCKED, JSON illisible BLOCKED, 500 ignore, erreur de l action propagee',async()=>{
 const s=await sim({[modelPath('KM')]:{status:500,body:{}},[modelPath('CM')]:{raw:'<html>'},[modelPath('CG')]:{body:{posts:[]}}});
 try{
  await assert.rejects(captureModel({page:s.page,market:'KM',timeoutMs:150,act:async()=>{await s.get(modelPath('KM'));}}),e=>e.blocked&&/^P16_MODEL_RESPONSE_TIMEOUT:.*market\/KM/.test(e.message));
  await assert.rejects(captureModel({page:s.page,market:'CM',timeoutMs:1500,act:async()=>{await s.get(modelPath('CM'));}}),e=>e.blocked&&/P16_MODEL_JSON_UNREADABLE/.test(e.message));
  await assert.rejects(captureModel({page:s.page,market:'CG',timeoutMs:150,act:async()=>{throw Object.assign(new Error('P16_COCKPIT_NOT_REACHABLE'),{blocked:true});}}),/P16_COCKPIT_NOT_REACHABLE/);
 }finally{s.close();}
});
test('B23 freshModel branche dans le runner sans lastModel ni sleep',()=>{
 const f=region(run,'freshModel:async','requireRt:');
 assert.match(f,/captureModel\(/);assert.doesNotMatch(f,/lastModel|sleep\(/);assert.doesNotMatch(run,/lastModel/);
});
test('B23 cockpit : entree native par profil, perimetre du shell, aucune URL canonical, aucun catch vide, plus de reserve admin',()=>{
 const c=region(run,'async function cockpit','const openDetails');
 assert.match(run,/ENTRY=\{market_operator:'economy',admin:'finance'\}/);assert.match(c,/ENTRY\[actor\.role\]/);
 assert.match(c,/#market/);assert.doesNotMatch(c,/page\.goto\([^)]*workspaces\/pricing/);assert.doesNotMatch(c,/#page=pricing/);
 assert.match(c,/P16_CANONICAL_DIRECT_FORBIDDEN/);assert.doesNotMatch(c+lots,/ATELIER_NOT_EXPOSED_BY_V44_FOR_ADMIN|groupModel/);
 assert.doesNotMatch(region(run,'async function findFrame','async function submit'),/\.catch\(\(\)=>\{\}\)|catch\{\}/);
});
test('B23 profils : P16.2 et P16.4 = admin pour le Groupe, responsable du marche pour KM/CM/CG, retour au compte central',()=>{
 assert.match(run,/switchActor\(p\.market\?RR\.operatorEmail\(p\.market\):null\);await runPerim\(p,rs\);\}finally\{await switchActor\(null\)/);
 assert.ok(run.indexOf('const switchActor=')<run.indexOf("if(STEPS.includes('P16.2'))"),'switchActor defini avant P16.2');
 const r4=region(lots,'async function run4','async function run5Network');
 assert.match(r4,/switchActor\(p\.market\?RR\.operatorEmail\(p\.market\):null\)/);assert.match(r4,/finally\{await H\.switchActor\(null\);?\}/);
});
test('B23 codes de sortie : processus enfant reel, un code par verdict',()=>{
 const code=(rows,ok,fatal)=>cp.spawnSync(process.execPath,['-e',`const ec=require(${JSON.stringify(path.join(ORCH,'exit-codes.cjs'))});process.exitCode=ec.exitCodeFor({rows:${JSON.stringify(rows)},certifiedOk:${ok},fatal:${fatal}});`]).status;
 assert.equal(code([{state:'PASS'}],true,false),0);assert.equal(code([{state:'RESERVE'}],false,false),10);assert.equal(code([{state:'FAIL'}],false,false),20);
 assert.equal(code([{state:'BLOCKED'}],false,true),30);assert.equal(code([],false,true),1);assert.equal(code([{state:'FAIL'},{state:'BLOCKED'}],false,false),20);
 assert.match(ps,/\$code=\$proc\.ExitCode/);assert.match(ps,/exit \$code/);assert.match(run,/process\.exitCode=report\.exitCode/);
});
test('B23 superviseur : refuse M06, aucun nom ni port M06',()=>{
 assert.match(sup,/LOCAL_SUPERVISOR_TARGET_IS_M06/);assert.doesNotMatch(sup,/Recette-Locale|3917/);
});
test('B23 lanceur : Komerce() journal visible et un seul code numerique, reprise P16.2 puis P16.4-7',()=>{
 const f=region(apply,'function Komerce','try{');
 assert.match(f,/\|\s*Out-Host/);assert.match(f,/\[int\]\$code=\$LASTEXITCODE/);assert.match(f,/return \[int\]\$code/);assert.doesNotMatch(f,/return \$LASTEXITCODE/);
 assert.match(apply,/-Scope','P16\.2'/);assert.match(apply,/P16\.4,P16\.5,P16\.6,P16\.7/);assert.doesNotMatch(apply,/LOT_B2[^23]|LotB22/);
});
test('B23 package : pre-hash multiple (installation B2 ou B2.2) accepte, derive refusee',()=>{
 const pa=require(path.join(ORCH,'package-apply.cjs'));
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'b23-')),w=path.join(d,'w'),pl=path.join(d,'p');fs.mkdirSync(w);fs.mkdirSync(pl);
 const h=t=>pa.normHash(Buffer.from(t));fs.writeFileSync(path.join(w,'f.txt'),'v2');fs.writeFileSync(path.join(pl,'f.txt'),'v3');
 const pre={files:{'f.txt':{pre:[h('v1'),h('v2')],post:h('v3')}}};
 assert.equal(pa.plan({worktree:w,payload:pl,pre}).actions[0].action,'APPLY');
 fs.writeFileSync(path.join(w,'f.txt'),'zz');assert.equal(pa.plan({worktree:w,payload:pl,pre}).actions[0].action,'DRIFT');
 fs.writeFileSync(path.join(w,'f.txt'),'v1');assert.equal(pa.plan({worktree:w,payload:pl,pre}).actions[0].action,'APPLY');
});
test('B23 package : fichier obsolete retire (sauvegarde, rollback), modifie par l utilisateur = derive',()=>{
 const pa=require(path.join(ORCH,'package-apply.cjs'));
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'b23r-')),w=path.join(d,'w'),pl=path.join(d,'p'),bk=path.join(d,'bk');fs.mkdirSync(w);fs.mkdirSync(pl);
 const h=t=>pa.normHash(Buffer.from(t));fs.writeFileSync(path.join(w,'old.test.js'),'old');
 const pre={files:{},removed:{'old.test.js':[h('old')]}};
 assert.equal(pa.plan({worktree:w,payload:pl,pre}).actions[0].action,'REMOVE');
 pa.apply({worktree:w,payload:pl,pre,backupDir:bk});assert.equal(fs.existsSync(path.join(w,'old.test.js')),false);
 assert.equal(pa.plan({worktree:w,payload:pl,pre}).actions[0].action,'SKIP_ALREADY_APPLIED');
 pa.rollback({worktree:w,backupDir:bk});assert.equal(fs.readFileSync(path.join(w,'old.test.js'),'utf8'),'old');
 fs.writeFileSync(path.join(w,'old.test.js'),'edited');assert.equal(pa.plan({worktree:w,payload:pl,pre}).drift.length,1);
});
