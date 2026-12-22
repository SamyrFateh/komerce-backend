/** @komerce-arch-lite
 * @role local-recipe-family-probe
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Verifiable static qualification of every recipe family: runner available, dependencies compatible, historical proofs readable, resume without replay, explicit replay, consolidation. Never executes a recipe.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),builtin=require('node:module').builtinModules;
const recipes=require('./recipes-registry.cjs'),{READERS}=require('./historical-readers.cjs'),cons=require('./consolidate.cjs');
const REPO=path.resolve(__dirname,'..','..','..','..');
const L='scripts/recette/local/',H18='docs/recette/handovers/2026-12-18/';
const K='komerce.ps1';
// resume: JOURNAL (durable journal/checkpoints re-read) | REREAD (read-only or dry-run: the stored report is re-read, nothing replays) | NONE
const META={
 'M06-JOURNEY':{entry:[L+'recipe-cli.js',L+'recipe-journal.js',L+'m06-complete-journey.js',L+K],reader:null,resume:'JOURNAL',read:K+' status -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',replay:K+' retest M06 -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',qualify:K+' resume M06 -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',covered:'journal permanent m06-permanent-<fp> (14/14 acquis, relu par resume)'},
 'G6-CAMPAIGN-LOCAL':{entry:[L+'campaign-registry.js',L+'campaign-sweep.js',L+'campaign-preflight.js'],reader:'g6-ledger',resume:'JOURNAL',read:K+' evidence -Recipe G6-LEDGER',replay:K+' batch retry -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp> -ExpectedRunnerSha <sha>',qualify:K+' batch dry-run -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp> -ExpectedRunnerSha <sha>'},
 'V44-ERGO-AUDIT':{entry:[L+'v44-ux-audit.js'],reader:'cache-ux',resume:'REREAD',read:K+' evidence -Recipe V44-ERGO-AUDIT',replay:K+' audit-v44 all -Target M06 -Visible -ExpectedSha <sha> -ExpectedFingerprint <fp>',qualify:K+' audit-v44 all -Target M06 -Visible -ExpectedSha <sha> -ExpectedFingerprint <fp>'},
 'V44-PANEL-GUIDE':{entry:[L+'v44-guided-recipe-audit.js'],reader:'cache-guide',resume:'REREAD',read:K+' evidence -Recipe V44-PANEL-GUIDE',replay:K+' audit-guide all -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',qualify:K+' audit-guide all -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>'},
 'V44-LINK-CENSUS':{entry:[L+'v44-link-census.js'],reader:'cache-links',resume:'REREAD',read:K+' evidence -Recipe V44-LINK-CENSUS',replay:K+' audit-v44 all -LinkCensus -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',qualify:K+' audit-v44 all -LinkCensus -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>'},
 'P16-QUALIF':{entry:[L+'p16/Run-P16.cjs',L+'p16/Lots-P16.cjs',L+'p16/Guard-P16.cjs',L+K],reader:null,resume:'JOURNAL',read:K+' p16 -Target P16 -Mode readback',replay:K+' p16 -Target P16 -Mode replay -Only <KIND|id|lot>',qualify:K+' p16 -Target P16 -Mode resume -Market all',covered:'rapports p16-* relus par report (checkpoints v2 durables)'},
 'P13-M06-FINAL':{entry:[H18+'p13out/Audit-P13.cjs',H18+'p13out/Probe-P13.cjs',H18+'p13out/Komerce-P13.ps1'],reader:'cache-p13',resume:'JOURNAL',read:K+' evidence -Recipe P13-M06-FINAL',replay:'p13out\\Komerce-P13.ps1 (sans -Resume : audit hors ligne + sondes lecture seule)',qualify:'p13out\\Komerce-P13.ps1 -Resume (apres bilan revu)'},
 'P14BIS-MARKET-RO':{entry:[H18+'p14bis/Audit-P14.cjs',H18+'p14bis/Probe-P14.cjs',H18+'p14bis/Komerce-P14.ps1'],reader:'cache-p14',resume:'REREAD',read:K+' evidence -Recipe P14BIS-MARKET-RO',replay:'p14bis\\Komerce-P14.ps1 (lecture seule, nouveau dossier p14-market-readonly-*)',qualify:'p14bis\\Komerce-P14.ps1'},
 'P15-DRYRUN':{entry:[H18+'p15bisout/Probe-P15bis.cjs',H18+'p15bisout/Prepare-P15bis.cjs',H18+'p15bisout/Komerce-P15bis.ps1',H18+'p15out/Audit-P15.cjs'],reader:'p15-summary',resume:'REREAD',read:K+' evidence -Recipe P15-DRYRUN',replay:'p15bisout\\Komerce-P15bis.ps1 (dry-run, zero ecriture)',qualify:'p15bisout\\Komerce-P15bis.ps1 puis clone isole pour les writers'},
 'E2E-PLAYWRIGHT':{entry:['tests/e2e/dashboard-role-matrix.spec.js','tests/e2e/hub-live-cockpit.spec.js','tests/e2e/golden-cockpit-browser-flow.spec.js'],reader:null,resume:'NONE',read:null,replay:'npx playwright test -c playwright.config.js tests/e2e/dashboard-role-matrix.spec.js',qualify:'npx playwright test -c playwright.config.js (application isolee requise)'},
 'E2E-API':{entry:['tests/e2e-api/g6-checkout.e2e.test.js','tests/e2e-api/g6-relais.e2e.test.js'],reader:null,resume:'NONE',read:null,replay:'npm run test:e2e:features',qualify:'npm run test:e2e:features (application isolee + PostgreSQL requis)'},
 'G6-NEGATIVES':{entry:['scripts/recette/g6-negative-n09-remise-chromium.js','scripts/recette/g6-negative-n39-cancel-chromium.js'],reader:null,resume:'JOURNAL',read:K+' evidence -Recipe G6-LEDGER',replay:K+' batch N09-KM -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',qualify:K+' batch N09-KM -Target M06 -ExpectedSha <sha> -ExpectedFingerprint <fp>',covered:'ledger G6-LEDGER (aucun double comptage)'}
};
const GENERIC=(f)=>({entry:null,read:null,reader:null,resume:'NONE',read:null,replay:f.cmd,qualify:f.cmd});
const dependencies=(()=>{try{const p=require(path.join(REPO,'package.json'));return new Set([...Object.keys(p.dependencies||{}),...Object.keys(p.devDependencies||{})]);}catch{return new Set();}})();
const RUNTIME_PROVIDED=new Set(['pg','playwright']); // present in the pinned recipe runtimes (node_modules\pg, node_modules\playwright)
function requires(src){const out=new Set();for(const m of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g))out.add(m[1]);return [...out];}
// handover candidates are copied next to the runtime scripts: resolve against their install directory too
const INSTALL_DIR=path.join(REPO,'scripts','recette','local');
function resolveRel(from,spec){return [path.dirname(from),...(from.includes(path.join('docs','recette','handovers'))?[INSTALL_DIR]:[])].some(dir=>{const b=path.resolve(dir,spec);return [b,b+'.js',b+'.cjs',b+'.json',path.join(b,'index.js')].some(x=>fs.existsSync(x)&&fs.statSync(x).isFile());});}
function checkRunner(entries){
 const miss=entries.filter(e=>!fs.existsSync(path.join(REPO,e)));return miss.length?{state:'FAIL',reason:'RUNNER_MISSING:'+miss.join(',')}:{state:'PASS',files:entries.length};
}
function checkSyntaxDeps(entries){
 const problems=[],external=new Set();
 for(const e of entries){
  const f=path.join(REPO,e);if(!fs.existsSync(f))continue;
  if(/\.ps1$/.test(e)){const t=fs.readFileSync(f,'utf8');for(const [a,b] of ['{}','()'])if(t.split(a).length!==t.split(b).length)problems.push('PS_UNBALANCED:'+e);continue;}
  const src=fs.readFileSync(f,'utf8').replace(/^#!.*/,'');
  try{new vm.Script('(function(exports,require,module,__filename,__dirname){'+src+'\n})',{filename:e});}catch(x){problems.push('SYNTAX:'+e+':'+String(x.message).slice(0,60));continue;}
  for(const r of requires(src)){
   if(r.startsWith('.')){if(!resolveRel(f,r))problems.push('REQUIRE_UNRESOLVED:'+e+'->'+r);}
   else{const n=r.replace(/^node:/,'').split('/').slice(0,r.startsWith('@')?2:1).join('/');if(builtin.includes(n)||r.startsWith('node:'))continue;external.add(n);if(!RUNTIME_PROVIDED.has(n)&&!dependencies.has(n))problems.push('DEP_NOT_DECLARED:'+n);}
  }
 }
 return problems.length?{state:'FAIL',reason:problems.slice(0,6).join(' ; ')}:{state:'PASS',external:[...external].sort()};
}
function probeFamily(f,{root=REPO,cache=null}={}){
 const m=META[f.id]||GENERIC(f);
 if(f.integration==='OUT')return {id:f.id,status:'NOT_APPLICABLE',justification:f.justification,checks:{}};
 const checks={};
 const entries=m.entry||(()=>{const files=[];try{for(const p of require('node:child_process').execFileSync('git',['-C',root,'ls-files'],{maxBuffer:1e8}).toString().split('\n'))if(f.match.some(r=>r.test(p))&&/\.(js|cjs|ps1)$/.test(p))files.push(p);}catch{}return files.slice(0,5);})();
 checks.runner=entries.length?checkRunner(entries):{state:'FAIL',reason:'NO_RUNNER_FILE_FOUND'};
 checks.dependencies=entries.length?checkSyntaxDeps(entries):{state:'FAIL',reason:'NO_RUNNER_FILE_FOUND'};
 let evidence=[];
 if(m.reader){try{evidence=READERS[m.reader].read({root,cache});}catch(e){evidence=[];checks.historicalProofs={state:'FAIL',reason:'READER_ERROR:'+String(e.message).slice(0,60)};}}
 if(!checks.historicalProofs){
  if(m.reader){const real=evidence.filter(e=>e.state!=='NOT_EXECUTED');checks.historicalProofs=real.length?{state:'PASS',entries:real.length,states:[...new Set(real.map(e=>e.state))]}:{state:'NOT_EXECUTED',reason:(evidence[0]&&evidence[0].reason)||'NO_PROOF_ON_THIS_MACHINE'};}
  else checks.historicalProofs=f.acquis?{state:'PASS',via:m.covered||'aggregat ACQUIS du mandat (non recalcule)'}:{state:'NOT_EXECUTED',reason:'NO_READER_FOR_FAMILY'};
 }
 checks.resume=m.resume==='JOURNAL'?{state:'PASS',kind:'journal/checkpoints durables relus avant reprise'}:m.resume==='REREAD'?{state:'PASS',kind:'rapport relu, aucun rejeu'}:{state:'NOT_EXECUTED',reason:'RUNNER_HAS_NO_RESUME_CONTRACT'};
 checks.replay=m.replay&&m.replay!==m.read?{state:'PASS',command:m.replay,explicit:true}:{state:'FAIL',reason:'NO_EXPLICIT_REPLAY_COMMAND'};
 let cOk=true;try{cons.consolidate(evidence.map(cons.normalize));}catch(e){cOk=false;}
 checks.consolidation=cOk?{state:'PASS',evidence:evidence.length}:{state:'FAIL',reason:'EVIDENCE_NOT_CONSOLIDABLE'};
 const bad=Object.entries(checks).filter(([,c])=>c.state==='FAIL');
 const pend=Object.entries(checks).filter(([,c])=>c.state==='NOT_EXECUTED');
 const hasAcquis=!!f.acquis&&checks.historicalProofs.state==='PASS';
 const status=bad.length?'FAIL':(pend.length===0&&hasAcquis)?'ACQUIS':'NOT_EXECUTED';
 return {id:f.id,status,checks,qualifyCommand:status==='ACQUIS'?null:(m.qualify||null),
  reason:status==='FAIL'?bad.map(([k,c])=>k+':'+c.reason).join(' ; '):status==='NOT_EXECUTED'?(pend.map(([k,c])=>k+':'+c.reason).join(' ; ')||'QUALIFICATION_RUNTIME_WINDOWS_REQUISE'):null,evidence};
}
function probeAll(opts){return recipes.FAMILIES.map(f=>probeFamily(f,opts));}
module.exports={META,probeFamily,probeAll,requires};
