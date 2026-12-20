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
 assert.match(ps,/'v44-final'\)\]/);assert.match(ps,/\$locWrite=\(\$AuthorizeLocWrite -and \$st\.A -ceq 'CERTIFIE'\)/);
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
