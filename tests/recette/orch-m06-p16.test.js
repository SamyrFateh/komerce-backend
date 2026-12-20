'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const LOCAL=path.resolve(__dirname,'../../scripts/recette/local');
const m=require(LOCAL+'/orchestrator/m06-on-p16.cjs'),reg=require(LOCAL+'/orchestrator/target-registry.cjs');
const ps=fs.readFileSync(LOCAL+'/komerce.ps1','utf8');
const M06=reg.getTarget('M06'),P16=reg.getTarget('P16');
const SHA='3fc768f033c42724c5a011bc49bb90b9bdbaf37f';
const handler=ps.slice(ps.indexOf(" if($Command -ceq 'm06-p16'){"),ps.indexOf(" if($Command -ceq 'eco-final'){"));

test('qualification explicite requise : seule la combinaison m06-p16 + P16 + M06 passe',()=>{
 assert.equal(m.assertQualified({command:'m06-p16',target:'P16',recipe:'M06'}),true);
 for(const bad of [{command:'m06-p16',target:'P16',recipe:''},{command:'m06-p16',target:'M06',recipe:'M06'},{command:'m06-p16',target:'',recipe:'M06'},{command:'test',target:'P16',recipe:'M06'},{command:'resume',target:'P16',recipe:'M06'},{command:'m06-p16',target:'P16',recipe:'P16'}])
  assert.throws(()=>m.assertQualified(bad),/LOCAL_M06_P16_QUALIFICATION_REQUIRED/);
});
test('refus croise toujours actif dans komerce.ps1',()=>{
 assert.match(ps,/if\(\$Target -ceq 'P16' -and \$Command -notin @\([^)]*\)\)\{throw 'LOCAL_ADAPTER_M06_ONLY'\}/);
 const allowed=/\$Command -notin @\(([^)]*)\)\)\{throw 'LOCAL_ADAPTER_M06_ONLY'/.exec(ps)[1];
 for(const c of ['test','retest','prepare','batch','audit-v44','audit-guide','inspect-pickup','diagnose'])assert.ok(!allowed.includes("'"+c+"'"),c);
 assert.match(ps,/\$Command -ceq 'p16' -and \$Target -ceq 'M06'\)\{throw 'LOCAL_P16_TARGET_REQUIRED'/);
 assert.match(ps,/\$Command -ceq 'm06-p16' -and \(\$Target -cne 'P16' -or \$Recipe -cne 'M06'\)\)\{throw 'LOCAL_M06_P16_QUALIFICATION_REQUIRED'/);
 assert.match(handler,/Require \(\$Target -ceq 'P16' -and \$Recipe -ceq 'M06'\) 'LOCAL_M06_P16_QUALIFICATION_REQUIRED'/);
});
test('adaptateurs M06 retargetes vers P16 depuis le registre, aucun residu, sources M06 non modifiees',()=>{
 let loaded=0;
 for(const f of ['recipe-cli.js','m06-complete-journey.js','m06-prepare-command.js','m06-stage-checkpoint.js','m06-stage-oracle.js','m06-buyer-adapter.js','m06-fixture-preparation.js','m06-synthetic-media.js',...fs.readdirSync(LOCAL+'/adapters').map(x=>'adapters/'+x)]){
  const src=fs.readFileSync(path.join(LOCAL,f),'utf8'),r=m.retarget(src);loaded++;
  assert.deepEqual(m.residual(r.text),[],f);
  assert.ok(!r.text.includes('komerce_m06_test')&&!new RegExp('(?<![0-9])'+M06.http.port+'(?![0-9])').test(r.text),f);
  assert.equal(src.includes(P16.pg.database),false,'source disque inchangee '+f);
 }
 assert.ok(loaded>=17);
 assert.ok(m.inScope(path.join(LOCAL,'recipe-cli.js'))&&!m.inScope(path.join(LOCAL,'p16/Run-P16.cjs'))&&!m.inScope(path.join(LOCAL,'orchestrator/eco.cjs')));
});
test('fixtures prefixees et idempotentes ; checkpoints separes lies a P16 et au SHA',()=>{
 assert.equal(m.fixtureRef('E2E-M06-DUO1-LOCAL'),'P16M06-E2E-M06-DUO1-LOCAL');
 assert.equal(m.fixtureRef(m.fixtureRef('E2E-M06-DUO1-SKU')),'P16M06-E2E-M06-DUO1-SKU');
 const once=m.retarget("const REF='E2E-M06-DUO1-LOCAL'").text;assert.equal(m.retarget(once).text,once);
 const dir=m.checkpointDir('/c',SHA);
 assert.ok(dir.includes(P16.fingerprint)&&dir.includes(SHA.slice(0,9))&&!dir.includes(M06.fingerprint)&&!/m06-permanent-/.test(dir));
 assert.throws(()=>m.cacheFor('/c','abc'),/LOCAL_M06_P16_SHA_REQUIRED/);
 const e=m.runnerEnv({cacheRoot:'/c',sha:SHA,runtimeRoot:'/r'});
 assert.equal(e.KOMERCE_RECIPE_DB_FINGERPRINT,P16.fingerprint);assert.equal(e.KOMERCE_RECIPE_SHA,SHA);
});
test('aucune reference a la cible M06 historique dans le chemin P16',()=>{
 const files=[LOCAL+'/orchestrator/m06-on-p16.cjs',LOCAL+'/p16/M06-P16-Guard.cjs',LOCAL+'/p16/M06-P16-Run.cjs'];
 for(const f of files){const t=fs.readFileSync(f,'utf8');assert.deepEqual(reg.foreignLiterals(t,'P16'),[],f);assert.ok(!t.includes('komerce_m06_test')&&!/(?<![0-9])3917(?![0-9])/.test(t),f);}
 assert.deepEqual(reg.foreignLiterals(handler,'P16'),[]);assert.ok(!handler.includes('komerce_m06_test')&&!/(?<![0-9])3917(?![0-9])/.test(handler));
 assert.ok(!/komerce_m06_test|3917/.test(fs.readFileSync(LOCAL+'/orchestrator/orch-cli.cjs','utf8').split("case 'readback'")[1].split("case 'verify-manifest'")[0]));
});
test('garde reseau M06-sur-P16 : P16 seulement',()=>{
 const net=require('node:net'),orig=net.Socket.prototype.connect,ol=net.Server.prototype.listen;
 try{const g=require(LOCAL+'/p16/M06-P16-Guard.cjs');
  assert.equal(g.allowed([{port:P16.http.port,host:'127.0.0.1'}]),true);assert.equal(g.allowed([{port:P16.pg.port,host:'127.0.0.1'}]),true);
  assert.equal(g.allowed([{port:M06.http.port,host:'127.0.0.1'}]),false);assert.equal(g.allowed([{port:5432,host:'127.0.0.1'}]),false);assert.equal(g.allowed([{port:P16.http.port,host:'10.0.0.1'}]),false);
 }finally{net.Socket.prototype.connect=orig;net.Server.prototype.listen=ol;}
});
test('chaque etape garde sa preuve UI + HTTP + PG',()=>{
 assert.equal(m.stepComplete({ui:{screenshot:'a.png'},http:{status:200},pg:{before:{},after:{}}}).ok,true);
 assert.deepEqual(m.stepComplete({ui:{},http:{status:200}}).missing,['UI','PG']);
 assert.deepEqual(m.stepComplete(null).missing,['UI','HTTP','PG']);
});
test('bloc D branche dans v44-final, independant, opt-in ; priorSha complete ; readback global sans ecriture',()=>{
 assert.match(ps,/\$Blocks=''/);assert.match(ps,/\^\$\|\^\[ABCD\]\(,\[ABCD\]\)\*\$/);
 assert.match(ps,/if\(\$sel -contains 'D'\)\{/);assert.match(ps,/\$sel=if\(\$Blocks\)\{@\(\$Blocks\.Split\(','\)\)\}else\{@\('A','B','C'\)\}/);
 assert.match(ps,/\$ro=\(\$Mode -ceq 'readback'\)/);
 const prior=/\$priorSha='([^']+)'/.exec(ps)[1].split(',');
 for(const s of ['480db9dd08e80fa92da423137e1f13a7d8e12490','ad306cc07c259dae73e336bf936d97f55ce72f6c','f8f1e5696a622d1f842a5699b7660cc51290f576',SHA])assert.ok(prior.includes(s),s);
 assert.match(handler,/LOCAL_M06_P16_WRITE_NOT_AUTHORIZED/);assert.match(ps,/LOCAL_M06_P16_RUNTIME_SUPERVISOR_COMMIT_MISMATCH/);assert.match(ps,/\$plD\.toApply -eq 0/);assert.match(handler,/\$mm=if\(\$Mode\)\{\$Mode\}else\{'readback'\}/);
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'rb-'));fs.mkdirSync(path.join(d,'m06-on-p16-'+SHA.slice(0,9)));
 const snap=()=>JSON.stringify(fs.readdirSync(d,{recursive:true}).sort());const b=snap();
 const r=spawnSync(process.execPath,[LOCAL+'/orchestrator/orch-cli.cjs','readback','--cache',d],{encoding:'utf8'});
 assert.equal(r.status,0);assert.match(r.stdout,/Journal M06 historique \(lecture seule\)/);assert.match(r.stdout,/M06 sur P16 m06-on-p16-/);assert.equal(snap(),b);
 fs.rmSync(d,{recursive:true,force:true});
});
test('scanBound et targets : aucune substitution globale',()=>{
 assert.deepEqual(require(LOCAL+'/orchestrator/orch-cli.cjs').scanBound(),[]);
});

test('bloc D : controle SHA aligne (runtime epingle = registre, valeurs attendue/observee), submit sans bouton actif = BLOCKED avec detail',()=>{
 const M=require('../../scripts/recette/local/orchestrator/m06-on-p16.cjs');const fsx=require('node:fs');
 const cli=fsx.readFileSync(LOCAL+'/recipe-cli.js','utf8');const r=M.retarget(cli);
 assert.equal(r.hits.SHA_RUNTIME_PIN,1);assert.equal(r.hits.SHA_RUNTIME_PIN_AFTER,1);assert.doesNotMatch(r.text,/check\(version\?\.commit===expectedSha/);
 assert.match(r.text,/LOCAL_SHA_DRIFT:attendu='\+rt\+' observe=/);
 assert.equal(M.runnerEnv({cacheRoot:'/c',sha:SHA,runtimeRoot:'/r'}).KOMERCE_RECIPE_RUNTIME_SHA,require(LOCAL+'/orchestrator/target-registry.cjs').getTarget('P16').sha);
 assert.match(ps,/KOMERCE_RECIPE_RUNTIME_SHA'\]=\$tg\.sha/);
 const run=fsx.readFileSync(LOCAL+'/p16/Run-P16.cjs','utf8');assert.match(run,/P16_SUBMIT_BUTTON_DISABLED/);assert.match(run,/aucune requete emise/);
});
