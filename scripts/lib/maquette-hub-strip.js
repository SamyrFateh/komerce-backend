/**
 * @brief Retrait déterministe du prototype d'une maquette Hub (V42 et module Hub embarqué de V43) : seed, acteur fictif, réinitialisation,
 * sauvegarde locale. Le rendu reste celui de la maquette. Chaque remplacement échoue s'il ne trouve plus sa cible.
 * Partagé par scripts/v42-front-build.js et scripts/v43-front-build.js (pas de copie divergente).
 */
'use strict';

/** @returns {{css:string, js:string, body:string}} js = corps du rendu (fonction de INIT), sans enveloppe. */
function stripHubPrototype(html) {
const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const sIdx = html.indexOf('<script>') + 8;
let js = html.slice(sIdx, html.lastIndexOf('</script>'));
const bodyStart = html.indexOf('<body>') + 6;
let body = html.slice(bodyStart, html.indexOf('<script>', bodyStart));

function rep(re, to, label) {
  const before = js;
  js = typeof re === 'string' ? js.replace(re, () => to) : js.replace(re, to);
  if (js === before) throw new Error('cible introuvable : ' + label);
}
// Seed de données -> état fourni par l'adaptateur.
rep(/function seed\(\)\{[\s\S]*?deliverySeq:1\}\}\n/, '', 'seed()');
rep(/let S=seed\(\);try\{[^\n]*\n/, 'let S=INIT;\n', 'S=seed()');
rep("const actors={amina:'Amina · Agent Hub',youssouf:'Youssouf · Agent Hub',direction:'Salima · Responsable Hub',transit:'Nassim · Transitaire',relay:'Agent relais · AJ01'};",
  "const actors={amina:'Agent Hub',youssouf:'Agent Hub',direction:'Responsable Hub',transit:'Transitaire',relay:'Agent relais'};actors[INIT.actor]=INIT._session?.label||actors[INIT.actor];", 'actors');
rep(/const transitPartners=Object\.freeze\(\[[^\n]*\n/, 'const transitPartners=Object.freeze([]);\n', 'transitPartners');
rep(/const product=\{[^\n]*\n/, 'const product=INIT._product||{};\n', 'product');
rep(/const demoSortGroups=Object\.freeze\(\{[\s\S]*?\n\}\);/, 'const demoSortGroups=Object.freeze({});', 'demoSortGroups');
rep(/const demoPickupOwners=Object\.freeze\(\{[^\n]*\n/, 'const demoPickupOwners=Object.freeze({});\n', 'demoPickupOwners');
rep(/const demoPaidOrders=new Set\(\[[^\n]*\n/, 'const demoPaidOrders=new Set();\n', 'demoPaidOrders');
rep(/const v36Orders=\[[\s\S]*?\n\];/, 'const v36Orders=INIT._upstream?.orders||[];', 'v36Orders');
rep(/const v37Details=\{[^\n]*\n/, 'const v37Details=INIT._upstream?.details||{};\n', 'v37Details');
rep('function dirSeed(){if(!S.dirV2){', 'function dirSeed(){if(!S.dirV2)S.dirV2={};if(false){', 'dirSeed');
rep(/dirSeed=function\(\)\{v6Seed\(\);if\(!po\('CM-PO-0151'\)\)\{[\s\S]*?\n/, 'dirSeed=function(){v6Seed();};\n', 'dirSeed V6');
// Solde physique = projection serveur.
rep("const settled=p=>p.stage==='arrival'&&", "const settled=p=>p.physical_settled!==undefined?p.physical_settled===true:p.stage==='arrival'&&", 'settled');
// Sauvegarde locale, bandeau, acteur, réinitialisation.
rep(/function save\(\)\{[^\n]*\n/, 'function save(){}\n', 'save');
js = js.split("if($('#resetPanel').classList.contains('done'))$('#resetPanel').hidden=true;").join('');
rep("||!$('#resetPanel').hidden&&$('#resetPanel').querySelector('[data-do=\"reset-confirm\"]')", '', 'scannerReturn');
rep(/\$\('#roleContext'\)\.textContent=[^;]*;/, '', 'roleContext');
rep(/case'reset':\{[\s\S]*?return;\}case'reset-cancel':[\s\S]*?case'reset-confirm':\{[\s\S]*?return;\}/, '', 'reset cases');
rep("const v22Header=document.querySelector('body>header');", 'const v22Header={getBoundingClientRect:()=>({height:0})};', 'v22Header');
rep('new ResizeObserver(v22Measure).observe(v22Header);', '', 'ResizeObserver');
// Démarrage + garde « jamais simulé » (étape 2 : lecture seule ; les gestes sont reliés à l'étape 3).
rep(/dirSeed\(\);render\(\);\s*$/, `const READ_ONLY=new Set(['view','open','close-tab','dir-back','dir-jump','drawer','drawer-mode','close-drawer','search','choice','v12-panel','v14-physical','v14-purchase','v21-management','v19-follow','relay-tab','qr-open','qr-close','v11-read','dispatch-mode','pack-withdraw-mode','phone-toggle','phone-resume','working']);
const WIRED=INIT._wired||{};
const actionReadOnly=action;
action=function(a,id,b){if(READ_ONLY.has(a))return actionReadOnly(a,id,b);if(WIRED[a])return WIRED[a](a,id,b,actionReadOnly);return tell('Bientôt disponible : ce geste n’est pas encore relié au serveur.');};
processPhoneScan=function(){tell('Bientôt disponible : le scan n’est pas encore relié au serveur.');};
render();
`, 'start');

if (/#resetPanel|#actor|#roleContext|localStorage|seed\(\)/.test(js)) throw new Error('prototype résiduel dans le rendu');
js = js.replace(/^\s*'use strict';\s*/, '');
return { css, js, body };
}

module.exports = { stripHubPrototype };
