'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const L=path.join(__dirname,'..','..','scripts','recette','local');
const run=fs.readFileSync(path.join(L,'p16','Run-P16.cjs'),'utf8'),lots=fs.readFileSync(path.join(L,'p16','Lots-P16.cjs'),'utf8');
const ps=fs.readFileSync(path.join(L,'komerce.ps1'),'utf8'),sup=fs.readFileSync(path.join(L,'p16','Install-P16-Supervisor.ps1'),'utf8');
const region=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i,'region '+a);return s.slice(i,j);};
test('B22 : selecteur du shell V44 depende du profil (admin finance, responsable marche economy)',()=>{
 assert.match(run,/ENTRY=\{market_operator:'economy',admin:'finance'\}/);
 const c=region(run,'async function cockpit','const openDetails');
 assert.match(c,/ENTRY\[actor\.role\]/);assert.doesNotMatch(c,/mock-entry=economy\]/);
 assert.match(c,/P16_PROFILE_HAS_NO_ATELIER_ENTRY/);assert.match(c,/P16_V44_ENTRY_ABSENT/);
});
test('B22 : aucune ouverture directe de l ancienne interface canonical ni route hash inventee',()=>{
 const c=region(run,'async function cockpit','const openDetails');
 assert.doesNotMatch(c,/page\.goto\([^)]*workspaces\/pricing/);assert.doesNotMatch(c,/#page=pricing/);
 assert.match(c,/P16_CANONICAL_DIRECT_FORBIDDEN/);assert.match(c,/x-admin-generation|gen!=='v44-r0'/);
});
test('B22 : plus d erreur de navigation absorbee en silence',()=>{
 const c=region(run,'async function findFrame','async function submit');
 assert.doesNotMatch(c,/\.catch\(\(\)=>\{\}\)/);assert.doesNotMatch(c,/catch\{\}/);
 assert.match(c,/P16_CENTER_NOT_NAVIGABLE_IN_UI/);
});
test('B22 : promesses Playwright securisees (attente enregistree avant action, chemin exact, timeout explicite)',()=>{
 const f=region(run,'freshModel:async','requireRt:');
 assert.ok(f.indexOf('waitForResponse')<f.indexOf('await cockpit('),'attente avant action');
 assert.match(f,/timeout:30000/);assert.match(f,/u\.pathname===want/);assert.match(f,/P16_MODEL_RESPONSE_TIMEOUT/);assert.match(f,/failShot/);
 assert.match(run,/modelPath=m=>'\/api\/admin\/workspaces\/pricing'\+\(m\?'\/market\/'\+m:''\)\+'\/cost-centers'/);
 assert.match(run,/u\.pathname!==modelPath\(cur\.market\)/);
});
test('B22 : rapport partiel et captures sauvegardes en cas d echec (finally)',()=>{
 assert.match(run,/async function failShot/);assert.match(run,/\.finally\(async\(\)=>\{try\{await finalize\(\)\}|\.finally\(async\(\)=>\{try\{await finalize\(\);\}/);
 assert.match(run,/P16_FINALIZE_ERROR/);assert.match(run,/await failShot\(lot\+'\.LOT'\)/);assert.match(run,/await failShot\('P16\.fatal'\)/);
});
test('B22 : P16.4 utilise le profil du perimetre (operateur marche, admin Groupe) sans etendre de droit',async()=>{
 const r4=region(lots,'async function run4','async function run5Network');
 assert.match(r4,/switchActor\(RR\.operatorEmail\(p\.market\)\)/);assert.match(r4,/finally\{await H\.switchActor\(null\);?\}/);
 assert.match(r4,/P16_ATELIER_NOT_EXPOSED_BY_V44_FOR_ADMIN/);
 const pn=require(path.join(L,'..','..','..','public','dashboards','v44','bridge','post-navigation.js'));
 assert.equal(pn.marketAtelierUrl('admin',['eco'],{markets:[],central:true},'ALL'),null,'contrat produit inchange');
 const {_groupModel}=require(path.join(L,'p16','Lots-P16.cjs'));
 const mk=(status,body,thr)=>({ctx:()=>({request:{get:async u=>{assert.equal(u,'/api/admin/workspaces/pricing/cost-centers');if(thr)throw new Error('timeout');return {status:()=>status,json:async()=>body};}}}),check:(c,m)=>{if(!c)throw Object.assign(new Error(m),{m});}});
 const P={market:null};
 const H1=mk(200,{posts:[]});H1.ctx=()=>({request:{get:async u=>({status:()=>200,json:async()=>({posts:[]})})}});
 assert.deepEqual((await _groupModel(H1,P)).posts,[]);
 const H2=mk(500,{});H2.ctx=()=>({request:{get:async()=>({status:()=>500,json:async()=>({})})}});
 await assert.rejects(_groupModel(H2,P),/P16_MODEL_HTTP_500/);
 const H3=mk(200,{},true);await assert.rejects(_groupModel(H3,P),e=>e.blocked&&/P16_MODEL_RESPONSE_TIMEOUT/.test(e.message));
});
test('B22 : contrat produit V44 inchange pour admin (aucun droit etendu)',()=>{
 const mobile=require(path.join(L,'..','..','..','public','dashboards','v44','bridge','mobile.js'));
 assert.equal(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=1','admin'),false);
});
test('B22 : codes de sortie propages et superviseur isole P16 (jamais M06)',()=>{
 const ec=require(path.join(L,'orchestrator','exit-codes.cjs'));
 assert.equal(ec.exitCodeFor({rows:[{state:'BLOCKED'}],certifiedOk:false,fatal:true}),ec.EXIT.BLOCKED);
 assert.equal(ec.exitCodeFor({rows:[{state:'FAIL'}],certifiedOk:false,fatal:false}),ec.EXIT.FAIL);
 assert.equal(ec.exitCodeFor({rows:[{state:'PASS'}],certifiedOk:true,fatal:false}),0);
 assert.match(ps,/\$code=\$proc\.ExitCode/);assert.match(ps,/exit \$code/);
 assert.match(sup,/LOCAL_SUPERVISOR_TARGET_IS_M06/);assert.doesNotMatch(sup,/Recette-Locale|3917/);
 assert.match(run,/process\.exitCode=report\.exitCode/);
});
