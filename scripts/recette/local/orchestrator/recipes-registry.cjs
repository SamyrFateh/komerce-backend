/** @komerce-arch-lite
 * @role local-recipe-permanent-registry
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Permanent registry of every known recipe family (P13..P17, G6, audits, Chromium qualifications): origin runner, deps, reports, checkpoints, integration level, proof kind. First-match classification, no double count.
 * @impact-areas recette, safety
 */
'use strict';
const L='scripts/recette/local/',H='docs/recette/handovers/';
// integration: NATIVE (driven by komerce.ps1 with orchestrator controls) | ADAPTER (registered + command + proof reading; historical runner untouched) | OUT (justified)
// proofKind: REAL | DRY_RUN | SIMULATION | NONE ; acquis = claim carried from the mandate, never re-run.
const F=(id,title,o)=>Object.freeze({id,title,target:'M06',proofKind:'REAL',reports:null,checkpoints:null,deps:[],resume:'NONE',interactive:false,acquis:null,reserve:null,executableHere:false,notExecutedReason:'NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT',...o});
const FAMILIES=Object.freeze([
 F('M06-JOURNEY','M06 — commande complete 14 etapes (acheteur->relais->cash)',{match:[/^scripts\/recette\/local\/(m06-|recipe-cli|recipe-journal|runner-network-guard|c04-)/,/^scripts\/recette\/local\/(adapters|fixtures)\//],
  integration:'NATIVE',cmd:'komerce.ps1 test|resume|retest M06 -Target M06',reports:'cache/m06-permanent-<fp>/*.json',checkpoints:'cache/m06-permanent-<fp>/',resume:'JOURNAL',interactive:true,
  acquis:{claim:'M06 14/14 etapes',scope:'technique local, base komerce_m06_test'},deps:['runtime M06','coffre local','Chromium']}),
 F('G6-CAMPAIGN-LOCAL','G6 campagne locale 46 scenarios (palier A)',{match:[/^scripts\/recette\/local\/(campaign-|apply-477|boutique-diagnostic)/],
  integration:'NATIVE',cmd:'komerce.ps1 batch <cellule> -Target M06',reports:'cache/campaign-*',checkpoints:'journal G6-LOCAL-JOURNAL-v1',resume:'JOURNAL',interactive:true,
  acquis:{claim:'G6 46/46 scenarios palier A, 311 tests PASS',scope:'palier A ; les 149 obligations ne sont pas toutes certifiees'},reserve:'149 obligations G6 non integralement certifiees'}),
 F('V44-ERGO-AUDIT','V44 audit ergonomie (40 controles historiques)',{match:[/^scripts\/recette\/local\/v44-ux-audit/],integration:'NATIVE',cmd:'komerce.ps1 audit-v44 all -Target M06 [-Visible]',proofKind:'REAL',resume:'NONE',interactive:true,
  acquis:{claim:'Ergonomie V44 40/40 historiques',scope:'perimetre historique, pas le candidat final'},reserve:'Chromium non requalifie sur le candidat final (lot C); version ZIP locale plus recente non integree (delta embarque)'}),
 F('V44-PANEL-GUIDE','V44 audit guide + panel 39 vues',{match:[/^scripts\/recette\/local\/v44-guided-recipe-audit/],integration:'NATIVE',cmd:'komerce.ps1 audit-guide all -Target M06',interactive:true,
  acquis:{claim:'Panel V44 39/39 vues principales historiques',scope:'perimetre historique'}}),
 F('V44-LINK-CENSUS','V44 recensement des liens',{match:[/^scripts\/recette\/local\/v44-link-census/],integration:'NATIVE',cmd:'komerce.ps1 audit-v44 all -LinkCensus -Target M06'}),
 F('P16-QUALIF','P16 qualification metier reelle (Groupe/KM/CM/CG)',{target:'P16',match:[/^scripts\/recette\/local\/p16\//,new RegExp('^'+H+'2026-12-19/p16out/'),new RegExp('^'+H+'2026-12-18/P16-')],
  integration:'NATIVE',cmd:'komerce.ps1 p16 -Target P16 -Mode resume|readback|replay|new',reports:'cache/p16-<ts>-<id>/report.json',checkpoints:'cache/p16-checkpoints-<fp>/P16.json',resume:'CHECKPOINTS_DURABLES',interactive:true,
  acquis:{claim:'P16 60/61 controles metier cumules',scope:'KM principalement ; 1 reserve rentabilite'},reserve:'decision de rentabilite sans observations suffisantes ; consolidation historique incomplete'}),
 F('ORCHESTRATOR','Orchestrateur permanent (infrastructure, pas une recette)',{match:[/^scripts\/recette\/local\/(orchestrator\/|komerce\.ps1)/,/^tests\/recette\/orch-/,/^docs\/recette\/handovers\/2026-12-19\/(lot-b\/|LOC-MATRIX\.md$)/],integration:'OUT',proofKind:'NONE',
  justification:'Outillage de pilotage et tests unitaires ; ne produit aucune preuve metier. Teste par node --test.',executableHere:true,notExecutedReason:null}),
 F('P13-M06-FINAL','P13 lot final M06 (audit hors ligne 13 controles + 6 sondes lecture seule)',{match:[new RegExp('^'+H+'2026-12-18/p13out/')],integration:'ADAPTER',proofKind:'REAL',cmd:'p13out/Komerce-P13.ps1 [-Resume] (historique, a copier dans Downloads)',reports:'cache/p13-*',resume:'JOURNAL',
  acquis:{claim:'M06 14/14 technique (P13)',scope:'local M06'}}),
 F('P14BIS-MARKET-RO','P14bis responsable marche, 3 marches, lecture seule',{match:[new RegExp('^'+H+'2026-12-18/p14bis/')],integration:'ADAPTER',cmd:'p14bis/Komerce-P14.ps1',reports:'cache/p14-market-readonly-*',
  acquis:{claim:'P14bis 78/78 natif lecture seule',scope:'navigation et lecture ; aucune ecriture metier certifiee'}}),
 F('P15-DRYRUN','P15 / P15bis tir a blanc economie + marche',{match:[new RegExp('^'+H+'2026-12-18/(p15out|p15bisout)/')],integration:'ADAPTER',proofKind:'DRY_RUN',cmd:'p15bisout/Komerce-P15bis.ps1',reports:'cache/p15-*',
  acquis:{claim:'P15 82/82 en dry-run (78 acquis + 4 GET)',scope:'DRY_RUN : zero ecriture ; ne prouve pas les writers'},reserve:'writers P15 non qualifies (clone isole requis)'}),
 F('HANDOVER-DOCS','Documents de passation et exports de sources (documentaire)',{match:[new RegExp('^'+H+'2026-12-18/(HANDOVER|README)\\.md$'),new RegExp('^'+H+'2026-12-18/source-exports/')],integration:'OUT',proofKind:'NONE',
  justification:'Archives documentaires ; ne sont pas des programmes a lancer.',executableHere:true,notExecutedReason:null}),
 F('G6-CANONICAL-LIB','Bibliotheque canonique G6 (stages, oracles, plans)',{match:[/^scripts\/recette\/canonical\//],integration:'OUT',proofKind:'NONE',
  justification:'Bibliotheque consommee par les campagnes G6 et M06 ; pas de point d\'entree propre.',executableHere:true,notExecutedReason:null}),
 F('G6-NEGATIVES','G6 scenarios negatifs N06..N40 (Chromium)',{match:[/^scripts\/recette\/g6-negative-/],integration:'ADAPTER',cmd:'komerce.ps1 batch N<id>-<MARCHE> -Target M06 (cellules couvertes) ; autres : script direct',target:'M06'}),
 F('G6-CHROMIUM-SCENARIOS','G6 parcours Chromium (hub, relais, client, cash, N34, M06 UI)',{match:[/^scripts\/recette\/(g6[a-z0-9-]*|claude-par-g6[a-z0-9-]*)\.js$/,/^scripts\/recette\/(claude-par|ops)\//,/^tests\/recette\/(f3|g6)-/],integration:'ADAPTER',cmd:'script direct (staging ou local selon le runner)',target:'M06|STAGING'}),
 F('HUB-V1','Hub V1 certification (HTTP, Chromium, oracles SQL)',{match:[/^scripts\/recette\/hub-/],integration:'ADAPTER',cmd:'node scripts/recette/hub-v1-*.js (entete de chaque runner ; cible isolee ou staging)',target:'STAGING|LOCAL_ISOLATED'}),
 F('G3-G4-G8-G13','G3/G4/G8/G13 preparations isolees et catalogue',{match:[/^scripts\/recette\/(g3|g4|g8|g13|g6d|g6e)[a-z0-9-]*\.js$/,/^scripts\/recette\/g13-/,/^scripts\/recette\/g\d+-[a-z0-9-]*\.json$/],integration:'ADAPTER',cmd:'node scripts/recette/g3|g4|g8|g13-*.js (isole local ; staging hors lot)',target:'ISOLATED|STAGING'}),
 F('P1-CATALOGUE','P1 catalogue CJ / 20 produits / prix',{match:[/^scripts\/recette\/(p1|cj|catalog|dj|economic|pricing|init-pricing|kir|inventaire|golden|audit|resolve|reconcile)[a-z0-9-]*\.(js|json|cjs)$/],integration:'ADAPTER',cmd:'node scripts/recette/p1-*.js / cj-*.js (lecture seule par defaut)',target:'STAGING|LOCAL_ISOLATED'}),
 F('OFFRE-MANUELLE-LOCAL','Qualification offre manuelle locale v1..v15',{match:[/^scripts\/recette\/qualification-offre-manuelle-local-/,/^scripts\/recette\/local-offers-/,/^scripts\/recette\/local[a-z0-9-]*\.js$/],integration:'ADAPTER',cmd:'node scripts/recette/qualification-offre-manuelle-local-v15.cjs (derniere version)',target:'LOCAL_ISOLATED',reserve:'versions successives : seule la plus recente fait foi'}),
 F('RCT1-GOLDEN','RCT1 Golden P1..P7',{match:[/^scripts\/recette\/(rct1|rm5712)/,/^tests\/recette\/rct1/],integration:'ADAPTER',cmd:'node scripts/recette/rct1-preflight.js puis rct1/ ; node --test tests/recette/rct1-*.test.js',target:'STAGING|LOCAL_ISOLATED'}),
 F('V44-DASHBOARDS-R1-R4-D1','V44 dashboards D0/D1 et reprises R1/R4',{match:[/^scripts\/recette\/(v44-|dashboard-)/],integration:'ADAPTER',cmd:'node scripts/recette/v44-r1-*.js | v44-r4-*.js | v44-dashboard-*.js (isole)',target:'LOCAL_ISOLATED|STAGING'}),
 F('STAGING-OPS','Operations et recettes staging (provision, reset, verification)',{match:[/^scripts\/recette\/(staging|predeploy|summarize|target-guard|probe|l10|launch|seed|bootstrap|chromium|rm)[a-z0-9-]*\.(js|ps1|sh|cjs|pem)$/,/^scripts\/recette\/(fixtures|local)\//,/^scripts\/recette\/seed/],integration:'OUT',proofKind:'NONE',
  justification:'Staging, Railway et reseau externe interdits dans cet orchestrateur local (mandat B2/B4) ; ces operations restent hors perimetre jusqu\'au lot D.',notExecutedReason:'STAGING_FORBIDDEN_IN_LOCAL_ORCHESTRATOR'}),
 F('E2E-PLAYWRIGHT','Specs Playwright dashboards / E2E (tests/e2e)',{match:[/^tests\/e2e\//,/^tests\/local-chromium\//,/^tests\/g2-hub-po-browser\//,/^tests\/e2e-cash\//],integration:'ADAPTER',cmd:'npx playwright test -c <config> (CI ou local)',target:'LOCAL_ISOLATED',notExecutedReason:'NEEDS_PLAYWRIGHT_RUNTIME_AND_ISOLATED_APP',reserve:'specs storefront (home/desktop/accessibility...) requierent ./helpers/boutique.helpers absent de tests/e2e (present sous public/boutique/tests/e2e) : defaut preexistant non corrige ici'}),
 F('E2E-API','Tests E2E API (tests/e2e-api)',{match:[/^tests\/e2e-api\//],integration:'ADAPTER',cmd:'npm run test:e2e:features',target:'LOCAL_ISOLATED',notExecutedReason:'NEEDS_ISOLATED_APP_AND_POSTGRES'}),
 F('STAGING-TESTS','Specs staging (canonical, clicks, interactive, p1, business)',{match:[/^tests\/staging-/],integration:'OUT',proofKind:'NONE',justification:'Cible staging : interdite en local (mandat) ; couverts par le lot D.',notExecutedReason:'STAGING_FORBIDDEN_IN_LOCAL_ORCHESTRATOR'})
]);
const SCANNED=[/^scripts\/recette\//,/^tests\/(e2e|e2e-api|e2e-cash|g2-hub-po-browser|local-chromium|recette|staging-[a-z0-9-]+)\//,/^docs\/recette\/handovers\//];
const inScope=p=>SCANNED.some(r=>r.test(p));
function classify(p){return FAMILIES.find(f=>f.match.some(r=>r.test(p)))||null;}
/** files: repo-relative POSIX paths. Each file lands in exactly one family; orphans are listed, never hidden. */
function census(files){
 const per=Object.fromEntries(FAMILIES.map(f=>[f.id,[]])),orphans=[];
 for(const p of files.filter(inScope)){const f=classify(p);if(f)per[f.id].push(p);else orphans.push(p);}
 return {per,orphans};
}
function buildMatrix(files,{consolidated=null,probes=null}={}){
 const pb=Object.fromEntries((probes||[]).map(x=>[x.id,x]));
 const {per,orphans}=census(files);
 const rows=FAMILIES.map(f=>{
  const n=per[f.id].length;
  const qualified=f.acquis?'ACQUIS':f.integration==='OUT'?'NOT_APPLICABLE':'NOT_EXECUTED';
  return {id:f.id,title:f.title,files:n,target:f.target,proofKind:f.proofKind,
   integrated:f.integration==='OUT'?'NON':f.integration==='NATIVE'?'OUI_NATIF':'OUI_ADAPTATEUR',
   executable:f.integration==='OUT'?false:!!f.cmd,command:f.cmd||null,
   resumable:f.resume!=='NONE'?f.resume:'NON',interactive:f.interactive,
   qualified:pb[f.id]?pb[f.id].status:qualified,status:pb[f.id]?pb[f.id].status:qualified,
   checks:pb[f.id]?Object.fromEntries(Object.entries(pb[f.id].checks).map(([k,c])=>[k,c.state+(c.reason?':'+c.reason:'')])):null,
   qualifyCommand:pb[f.id]?pb[f.id].qualifyCommand||null:null,statusReason:pb[f.id]?pb[f.id].reason||pb[f.id].justification||null:null,acquis:f.acquis,reserve:f.reserve||null,
   justification:f.justification||null,
   executedInThisLot:f.executableHere===true&&f.integration==='OUT'?'NOT_APPLICABLE':'NOT_EXECUTED',
   notExecutedReason:f.notExecutedReason,reports:f.reports,checkpoints:f.checkpoints,deps:f.deps};
 });
 return {schema:'KOMERCE-RECIPE-MATRIX-v1',families:rows.length,filesTotal:Object.values(per).reduce((a,b)=>a+b.length,0),orphans,rows,consolidated:consolidated?consolidated.totals:null};
}
function renderMd(m){
 const L=['# Matrice des recettes Komerce (B9)','','Genere par `orchestrator/orch-cli.cjs matrix`. Aucune recette n\'est rejouee ici ; les ACQUIS sont reportes, jamais recalcules.','',
  'Familles : '+m.families+' | fichiers recenses : '+m.filesTotal+' | orphelins : '+m.orphans.length,'',
  '| Famille | Fichiers | Cible | Preuve | Integree | Executable | Reprise | Statut | Verifications | Acquis / reserve / justification / commande de qualification |','|---|---|---|---|---|---|---|---|---|---|'];
 for(const r of m.rows)L.push('| '+[r.id,r.files,r.target,r.proofKind,r.integrated,r.executable?'oui (Windows)':'non',r.resumable,r.status,r.checks?Object.entries(r.checks).map(([k,v])=>k.slice(0,3)+'='+v.split(':')[0]).join(' '):'-',
  [r.acquis?r.acquis.claim+' ('+r.acquis.scope+')':null,r.reserve?'RESERVE: '+r.reserve:null,r.justification?'JUSTIF: '+r.justification:null,r.statusReason&&r.status!=='ACQUIS'?'STATUT: '+r.statusReason:null,r.qualifyCommand?'QUALIFIER: `'+r.qualifyCommand+'`':null].filter(Boolean).join(' ; ')||'-'].join(' | ')+' |');
 return L.join('\n')+'\n';
}
module.exports={FAMILIES,classify,census,buildMatrix,renderMd,inScope};
