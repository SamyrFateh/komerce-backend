'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const R=require('../../scripts/recette/local/p16/Ergo-Review.cjs');
test('chevauchement : intersection stricte de bounding boxes (bouton Reafficher la navigation vs atelier)',()=>{
 assert.equal(R.rectsIntersect([1261,66,1436,106],[907,100,1417,362]),true);
 assert.equal(R.rectsIntersect([1261,66,1436,106],[907,136,1417,398]),false);
 assert.equal(R.rectsIntersect([0,0,10,10],[10,0,20,10]),false);
});
test('scanner : libelle, bouton et ligne d\'etat doivent dire la meme chose',()=>{
 const off={states:['Scanner désactivé'],toggles:['Activer le scanner'],input:false,status:'Scanner désactivé — aucun scan reçu.'};
 const on={states:['Prêt à recevoir un scan'],toggles:['Désactiver'],input:true,status:'Prêt — aucun scan reçu.'};
 assert.equal(R.scannerVerdict(off).state,'PASS');assert.equal(R.scannerVerdict(on).state,'PASS');
 assert.equal(R.scannerVerdict({...on,status:'Scanner désactivé — aucun scan reçu.'}).reason,'P16_REVIEW_SCANNER_STATUS_LINE_CONTRADICTS_STATE');
 assert.equal(R.scannerVerdict({...off,toggles:['Désactiver']}).state,'FAIL');
 assert.equal(R.scannerVerdict({...on,input:false}).state,'FAIL');
});
test('recomposition DOM : action native perdue ou dupliquee = FAIL ; noeud attendu present une seule fois',()=>{
 assert.equal(R.inventoryDiff(['a','b','b'],['b','a','b']).ok,true);
 assert.deepEqual(R.inventoryDiff(['a','b'],['a']).lost,[{sig:'b',missing:1}]);
 assert.equal(R.inventoryDiff(['a'],['a','a']).extra.length,1);
 assert.equal(R.nativeNodesVerdict(['.x','.y'],{'.x':1,'.y':0},{'.x':1,'.y':0}).ok,true);
 assert.equal(R.nativeNodesVerdict(['.x'],{'.x':1},{'.x':2}).ok,false);
 assert.equal(R.nativeNodesVerdict(['.x'],{'.x':1},{'.x':0}).ok,false);
});
test('profils : jamais de creation, compte absent = NOT_EXECUTED ; ambigu refuse ; admin central avec grant prefere',()=>{
 const P={key:'finance',roles:['finance']};
 assert.match(R.pickProfile(P,[]).error,/^P16_PROFILE_ABSENT_finance/);
 assert.match(R.pickProfile(P,[{email:'a'},{email:'b'}]).error,/^P16_PROFILE_AMBIGUOUS_finance/);
 assert.equal(R.pickProfile({key:'d',roles:['admin'],central:true},[{email:'a',g:false},{email:'b',g:true}]).profile.email,'b');
 assert.equal(R.POSTES.length,10);
});
test('verdict global : FAIL > BLOCKED > NOT_EXECUTED > PASS, codes de sortie distincts',()=>{
 assert.equal(R.aggregate([{state:'PASS'},{state:'NOT_EXECUTED'}]),'NOT_EXECUTED');assert.equal(R.aggregate([{state:'PASS'},{state:'FAIL'},{state:'NOT_EXECUTED'}]),'FAIL');
 assert.deepEqual(R.EXIT_OF,{PASS:0,NOT_EXECUTED:10,FAIL:20,BLOCKED:30});
});
test('Ergo-Review est en lecture seule : aucune ecriture SQL, aucune creation de compte, aucun POST hors login',()=>{
 const src=fs.readFileSync(path.resolve(__dirname,'../../scripts/recette/local/p16/Ergo-Review.cjs'),'utf8');
 assert.doesNotMatch(src,/\b(INSERT|UPDATE|DELETE)\s/i);assert.doesNotMatch(src,/api\/admin\/users/);assert.match(src,/default_transaction_read_only=on/);assert.match(src,/loginOpen/);
});
test('v44-final : trois blocs a statut propre, ecriture LOC conditionnee a A certifie, C en readback sans autorisation d\'ecriture',()=>{
 const ps=fs.readFileSync(path.resolve(__dirname,'../../scripts/recette/local/komerce.ps1'),'utf8');
 assert.match(ps,/'v44-final','m06-p16','readback'\)\]/);assert.match(ps,/\$aCert=\(\$st\.A -clike 'CERTIFIE\*'\)/);assert.match(ps,/\$locWrite=\(\$AuthorizeLocWrite -and \$aCert\)/);
 assert.match(ps,/-Mode readback -ErgoReview/);assert.match(ps,/LOCAL_P16_ERGO_REVIEW_READONLY_ONLY/);assert.match(ps,/P16_RUNTIME_NOT_CANDIDATE/);
});
test('ECO07 : simulateur natif = dossier produit (data-atelier-sim-form), plus le panneau legacy [data-simulation-product]',()=>{
 const src=fs.readFileSync(path.resolve(__dirname,'../../scripts/recette/local/p16/Guided-Eco.cjs'),'utf8');
 assert.match(src,/form\[data-atelier-sim-form\]/);assert.match(src,/P16_NO_SIMULABLE_COST_LINE/);assert.doesNotMatch(src,/locator\('\[data-simulation-product\]'\)/);
});
test('profils : selection explicite par poste (-ErgoProfiles), jamais de repli implicite',()=>{
 const P={key:'agent-hub',roles:['agent_hub']},c=[{email:'a@x'},{email:'b@x'},{email:'c@x'}];
 assert.equal(R.pickProfile(P,c,'b@x').profile.email,'b@x');
 assert.match(R.pickProfile(P,c,'z@x').error,/^P16_PROFILE_EXPLICIT_NOT_ELIGIBLE_agent-hub/);
 assert.match(R.pickProfile(P,c).error,/AMBIGUOUS/);
 assert.deepEqual(R.parseProfiles('agent-hub=a@x,relais=b@y'),{'agent-hub':'a@x',relais:'b@y'});
});
test('ECO07 : absence d\'attestation = inconnu (null), jamais « avant attestation = false » ; aucune invalidation sans attestation',()=>{
 const ECO=require('../../scripts/recette/local/orchestrator/eco.cjs');
 const r=ECO.reconcileSimulationAttestation({entries:{'P16.4-ECO-GA.KM.ECO_SIMULATION':{x:1}}},{lot:'P16.4-ECO-GA',market:'KM',validation:null});
 assert.deepEqual(r.invalidated,[]);
 const j=ECO.judge('ECO.07',{journey:{steps:ECO.IDS.map(id=>({id,status:'DONE',proof:{source:'PREPARATION'}}))},pg:{simulationReadOnly:true,simulationBeforeAttestation:null,validations:{}}});
 assert.notEqual(j.reason,'P16_ECO_SIMULATION_NOT_VERIFIED_READ_ONLY');
});
test('navigation du runner : beforeunload accepte seulement hors brouillon humain, sinon BLOCKED',()=>{
 const src=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../scripts/recette/local/p16/Run-P16.cjs'),'utf8');
 assert.match(src,/P16_USER_DRAFT_IN_PROGRESS/);assert.match(src,/d\.type\(\)==='beforeunload'/);assert.match(src,/e\.isTrusted/);
});
test('draftNodeVerdict : meme element / reconstruit / disparu',()=>{
 const ER=require('../../scripts/recette/local/p16/Ergo-Review.cjs');
 const b={count:1,items:[{mark:'M:0',placeholder:'p',name:'n'}]};
 assert.equal(ER.draftNodeVerdict(b,{count:1,items:[{mark:'M:0',value:'v'}],original:{connected:true}},'v').node,'SAME_ELEMENT');
 const r=ER.draftNodeVerdict(b,{count:1,items:[{mark:null,value:'',touched:false}],original:{connected:false}},'v');
 assert.equal(r.node,'REBUILT');assert.equal(r.restored,false);assert.equal(r.originalConnected,false);
 assert.equal(ER.draftNodeVerdict(b,{count:0},'v').node,'FIELD_GONE_AFTER');
});
test('collapseVerdict : FAIL si une action principale est dans un repli ferme, INFO pour le secondaire pur',()=>{
 const ok=R.collapseVerdict([{kind:'details',summary:'Historique',selector:'details.h',primaryCount:0,primary:[]}]);
 assert.equal(ok.state,'PASS');assert.equal(ok.detail.info.length,1);
 const bad=R.collapseVerdict([{kind:'details',summary:'Configurer les centres',selector:'details.c',primaryCount:2,primary:[{tag:'form'},{tag:'input'}]},{kind:'details',summary:'Historique',selector:'details.h',primaryCount:0,primary:[]},{kind:'details',summary:'Configurer les centres',selector:'details.c',primaryCount:2,primary:[]}]);
 assert.equal(bad.state,'FAIL');assert.equal(bad.reason,'P16_REVIEW_PRIMARY_ACTION_IN_COLLAPSE');assert.equal(bad.detail.blocks.length,1);assert.equal(bad.detail.blocks[0].summary,'Configurer les centres');assert.equal(bad.detail.info.length,1);
 assert.ok(R.POSTES.length===10&&fs.readFileSync(path.join(__dirname,'../../scripts/recette/local/p16/Ergo-Review.cjs'),'utf8').includes("'NO_PRIMARY_IN_COLLAPSE'"));
});
test('modele de repliable V44 en navigateur : action principale -> bouton + atelier (noeuds deplaces), secondaire -> composant partage, aucune fleche native',{skip:!fs.existsSync('/usr/bin/google-chrome')},async()=>{
 const {chromium}=require('playwright');const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{const pg=await b.newPage();
  await pg.setContent('<div data-v44-grammar="x"><div class="kmc-market-workbench"><div id="reg"><details id="p"><summary>Configurer les centres</summary><form id="f"><input name="a"><button type="submit">Enregistrer</button></form></details><details id="g"><summary>Autres actions</summary><button id="b1">Gérer</button></details><details id="s"><summary>Historique</summary><p>lecture</p></details><details id="o" open><summary>Ouvert</summary><input name="z"></details></div><aside class="kmc-market-atelier"><div class="kmc-market-atelier-slot"><p id="native">natif</p></div></aside></div></div>');
  await pg.addScriptTag({path:path.join(__dirname,'../../public/dashboards/canonical/js/v44-interaction.js')});
  await pg.waitForFunction(()=>document.querySelector('details#p')&&document.querySelector('details#p').getAttribute('data-v44-collapse')==='lifted');
  assert.equal(await pg.evaluate(()=>document.querySelectorAll('details:not([open]):not([data-v44-collapse=lifted]) form,details:not([open]):not([data-v44-collapse=lifted]) button:not(summary button),details:not([open]):not([data-v44-collapse=lifted]) input').length),0);
  assert.equal(await pg.evaluate(()=>document.querySelector('details#s').classList.contains('kmc-v44-collapse')),true);
  assert.equal(await pg.evaluate(()=>['g','o'].every(i=>{const d=document.querySelector('details#'+i);return d&&d.open&&d.getAttribute('data-v44-collapse')==='unwrapped';})),true);
  const nodeBefore=await pg.evaluate(()=>{window.__f=document.getElementById('f');return true;});
  await pg.click('summary[data-v44-lift]');
  assert.equal(await pg.evaluate(()=>document.querySelector('.kmc-market-atelier-slot > .kmc-v44-lifted #f')===window.__f&&document.querySelectorAll('#f').length===1),true);
  assert.equal(await pg.evaluate(()=>document.getElementById('native').hidden),true);
  await pg.click('.kmc-v44-lifted-close');
  assert.equal(await pg.evaluate(()=>document.getElementById('native').hidden===false&&document.getElementById('f')===window.__f&&!!document.querySelector('.kmc-v44-parked #f')),true);
 }finally{await b.close();}
});

// Contrat de non-regression de la conversion des replis : tout selecteur natif utilise par le runner reste atteignable, et le code natif (closest('details').open=true) continue de fonctionner.
test('conversion des replis V44 : selecteurs natifs du runner atteignables (details/summary/formulaires), shim .open, unfold du runner',{skip:!fs.existsSync('/usr/bin/google-chrome')},async()=>{
 const {chromium}=require('playwright');const Lots=require('../../scripts/recette/local/p16/Lots-P16.cjs');
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 const html=(slot)=>'<div data-v44-grammar="x"><div class="kmc-market-workbench"><div id="reg">'
  +'<div data-eco-current="ECO.07"><details class="kmc-v7-commitment" open><summary>Valider ECO.07</summary><form data-eco-form><input name="justification"><input name="evidence_ref"><button type="submit">Valider cette étape</button></form></details></div>'
  +'<details data-market-policy-editor><summary>＋ Enregistrer une nouvelle version de politique</summary><form data-market-decision-policy-form><input name="version"><button type="submit">Enregistrer la nouvelle politique</button></form></details>'
  +'<details class="kmc-atelier-sim"><summary>Simuler un scenario de couts</summary><form data-atelier-sim-form><input name="x"><button type="submit">Simuler</button></form></details>'
  +'<details class="kmc-v7-commitment"><summary>Configurer les centres</summary><details class="kmc-v7-commitment"><summary>Ajouter un centre</summary><form id="fc"><input name="label"></form></details></details>'
  +'</div>'+(slot?'<aside class="kmc-market-atelier"><div class="kmc-market-atelier-slot"><p>natif</p></div></aside>':'')+'</div></div>';
 // selecteurs natifs du runner : doivent exister apres conversion (meme balise details, meme summary)
 const NATIVE=['[data-eco-current] details.kmc-v7-commitment','[data-eco-current] details > summary','details[data-market-policy-editor]','details[data-market-policy-editor] > summary','details.kmc-atelier-sim > summary','details.kmc-v7-commitment > summary'];
 try{
  for(const slot of [true,false]){
   const pg=await b.newPage();pg.on('dialog',d=>d.accept());await pg.setContent(html(slot));await pg.addScriptTag({path:path.join(__dirname,'../../public/dashboards/canonical/js/v44-interaction.js')});
   await pg.waitForFunction(()=>document.querySelector('details[data-market-policy-editor]').getAttribute('data-v44-collapse'));
   for(const sel of NATIVE)assert.ok(await pg.locator(sel).count()>0,'selecteur natif perdu : '+sel+' (slot='+slot+')');
   for(const n of ['justification','evidence_ref'])assert.equal(await pg.locator('[data-eco-current] form [name='+n+']').isVisible(),true,'formulaire de validation invisible');
   // code natif : closest('details').open=true depuis un noeud du formulaire parque
   await pg.evaluate(()=>{const f=document.querySelector('form[data-market-decision-policy-form]');const d=f.closest('details');if(d)d.open=true;});
   await pg.locator('form[data-market-decision-policy-form] [name=version]').waitFor({state:'visible',timeout:3000});
   assert.equal(await pg.evaluate(()=>document.querySelector('details[data-market-policy-editor]').open),true);
   // unfold du runner : repli converti -> bouton explicite -> contenu atteignable
   const sim=pg.locator('details.kmc-atelier-sim');const sc=await Lots._unfold(sim);
   await sc.locator('form[data-atelier-sim-form] [name=x]').fill('1');
   const outer=await Lots._unfold(pg.locator('xpath=//details[./summary[normalize-space()="Configurer les centres"]]').first());
   await outer.locator('xpath=.//details[./summary[normalize-space()="Ajouter un centre"]]').first().locator('form [name=label]').fill('c');
   await pg.close();
  }
 }finally{await b.close();}
});
