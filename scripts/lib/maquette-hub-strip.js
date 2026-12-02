/**
 * @brief Retrait déterministe du prototype d'une maquette Hub (V42 et module Hub embarqué de V43) : seed, acteur fictif, réinitialisation,
 * sauvegarde locale. Le rendu reste celui de la maquette. Chaque remplacement échoue s'il ne trouve plus sa cible.
 * Partagé par scripts/v42-front-build.js et scripts/v43-front-build.js (pas de copie divergente).
 */
'use strict';

/** @returns {{css:string, js:string, body:string}} js = corps du rendu (fonction de INIT), sans enveloppe. */
function stripHubPrototype(html, opts = {}) {
const V43 = opts.v43 === true;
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
if (!V43) rep(/dirSeed\(\);render\(\);\s*$/, `const READ_ONLY=new Set(['view','open','close-tab','dir-back','dir-jump','drawer','drawer-mode','close-drawer','search','choice','v12-panel','v14-physical','v14-purchase','v21-management','v19-follow','relay-tab','qr-open','qr-close','v11-read','dispatch-mode','pack-withdraw-mode','phone-toggle','phone-resume','working']);
const WIRED=INIT._wired||{};
const actionReadOnly=action;
action=function(a,id,b){if(READ_ONLY.has(a))return actionReadOnly(a,id,b);if(WIRED[a])return WIRED[a](a,id,b,actionReadOnly);return tell('Bientôt disponible : ce geste n’est pas encore relié au serveur.');};
processPhoneScan=function(){tell('Bientôt disponible : le scan n’est pas encore relié au serveur.');};
render();
`, 'start');
else {
  rep("if(isRelay())$('#roleContext').textContent='Relais Anjouan · Comptoir client';", '', 'roleContext V43');
  rep("v43State();S.actor='relay';S.relayTab='desk';$('#actor').value='relay';}", "v43State();S.relayTab='desk';}", 'actor relay V43');
  rep("control.disabled=true;}$('#actor').disabled=true;}};", "control.disabled=true;}}};", 'actor disabled V43');
  // Données de démonstration du poste relais et de l'équipe Hub : retirées (le Comptoir Relais n'est pas encore raccordé ; jamais de donnée fictive).
  rep(/const v43Fixed=\[[\s\S]*?\n\];/, 'const v43Fixed=[];', 'v43Fixed');
  rep(/const v43Names=\{[^\n]*\};/, 'const v43Names={};', 'v43Names');
  rep(/const v43Prices=\{[^\n]*\};/, 'const v43Prices={};', 'v43Prices');
  rep(/const hubTeamDemo=\[[^\n]*\];/, 'const hubTeamDemo=[];', 'hubTeamDemo');
  rep("const kcNames={relay:'Agent AJ01',collector:'Collecteur habilité KM (démo)',final:'Destination finale KM (démo)'};", "const kcNames={relay:'Agent relais',collector:'Collecteur habilité',final:'Destination finale'};", 'kcNames');
  // Module Hub embarqué de V43 : le contexte (acteur, marché, consultation) vient de la session (INIT), plus d'un message du shell.
  rep(/dirSeed\(\);render\(\);\n\n\/\/ Convergence navigation/, '\n// Convergence navigation', 'dirSeed V43');
  rep(/\nwindow\.addEventListener\('message',e=>\{[\s\S]*?komerce-mock-ready[^\n]*\n\}\);\n/, '\n', 'message contexte');
  rep(/\nrender\(\);\s*$/, `
const READ_ONLY=new Set(['view','open','close-tab','dir-back','dir-jump','drawer','drawer-mode','close-drawer','search','choice','v12-panel','v14-physical','v14-purchase','v21-management','v19-follow','relay-tab','qr-open','qr-close','v11-read','dispatch-mode','pack-withdraw-mode','phone-toggle','phone-resume','working','hub-review-tab','v43-tab','v43-search','v43-clear','v43-client','v43-close-client','v43-order','v43-cash-open','v43-back-client','v43-receipt','v43-receipt-close','v43-info-focus','relay-mini-order']);
const actionReadOnly=action;
action=function(a,id,b){if(READ_ONLY.has(a))return actionReadOnly(a,id,b);return tell('Indisponible : ce geste sera relié au serveur au lot C.',true);};
processPhoneScan=function(){tell('Indisponible : le scan sera relié au serveur au lot C.',true);};
{const c=INIT._context||{};hubConsultation=!!c.consultation;S.actor=INIT.actor;filter=c.market||'ALL';if(INIT.actor==='relay')S.relayTab='desk';}
window.V43HubApi={setMarket:m=>{if(['ALL','KM','CM','CG'].includes(m)&&m!==filter){filter=m;render();}}};
render();
`, 'start V43');
}

if (process.env.STRIP_DEBUG) for (const m of js.matchAll(/.{0,70}(#resetPanel|#actor|#roleContext|localStorage|seed\(\)).{0,70}/g)) console.error("RES>", m[0]);
if (/#resetPanel|#actor|#roleContext|localStorage|seed\(\)/.test(js)) throw new Error('prototype résiduel dans le rendu');
js = js.replace(/^\s*'use strict';\s*/, '');
return { css, js, body };
}

module.exports = { stripHubPrototype };
