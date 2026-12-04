/**
 * Extraction du rendu « Expéditions & douane » depuis la référence V43 R1 gelée (aucune recopie manuelle).
 * Le corps final de la maquette est `shippingV4=()=>lot4ReadOnly('shipping')` : statements repris par nom dans l'ordre réel, puis transformations BORNÉES
 * (occurrences attendues exactes, build en échec sinon). Le modèle simulé (control52, lot4PhysicalRows, opsOpen52 réel, refundRequests) n'est pas repris :
 * lecteurs `E.*` (shipping-reader.js) sur l'adaptateur pur. Les branches de la page Relais de la même fonction (SAV, Garde cash) sont retirées par plage exacte.
 */
'use strict';
const crypto = require('crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (js, n) => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};
const STATEMENTS = ['decl:esc', 'fn:panel', 'fn:link', 'fn:tabs', 'fn:simpleTable', 'fn:qtable', 'decl:phase52', 'fn:stageLabel52', 'fn:lot4ReadOnly'];
// [identifiant, fragment exact, remplacement, occurrences attendues].
const TRANSFORMS = [
  ['T01-tab-click', "onclick=\"chooseTab('${t}')\"", 'data-tab="${t}"', 1],
  ['T02-link-nav', "onclick=\"changePage('${to}')\"", 'data-km-nav="${to}"', 1],
  ['T03-list-options', "const isRelayPage=kind==='relay', list=lot4PhysicalRows(kind), options=isRelayPage?['À remettre','Réceptions KomBox','SAV & historique','Garde cash']:['En transit','En douane','Manifestes & preuves','Coûts documentés'];", "const list=E.rows(),options=['En transit','En douane','Manifestes & preuves','Coûts documentés'].filter(o=>!E.hiddenTabs.includes(o));", 1],
  ['T04-rows-douane', ":tab==='Réceptions KomBox'?control52.filter(x=>visibleMarkets().includes(x.market)&&['FORWARDER','TRANSPORT','CUSTOMS'].includes(x.stage)):list;", ':list;', 1],
  ['T05-open-dossier', "onclick=\"opsOpen52('${x.ref}','${x.market}')\"", "data-km-click=\"opsOpen52('${x.ref}','${x.market}')\"", 1],
  ['T06-proof', "'À consulter dans le dossier de transport'", 'x.proof', 1],
  ['T07-footer', 'Supervision · exemples fictifs. Les scans', 'Supervision. Les scans', 1],
  ['T08-units', 'x.units,esc(stageLabel52', 'esc(x.units),esc(stageLabel52', 1],
];
// Branches de la page Relais de la même fonction : plage exacte [début ; fin[ remplacée.
const RANGES = [['R01-relay-branches', "else if(tab==='SAV & historique')", "else if(tab==='Coûts documentés')", "else if(tab==='Coûts documentés')"]];
/** Identifiants du modèle simulé : ni déclarés ni appelés dans le module servi. */
const NOT_CARRIED = ['control52', 'lot4PhysicalRows', 'refundRequests', 'position52', 'extra52', 'orderState52', 'sample', 'openRecord'];

function extractShippingReference(js, ast) {
  const picked = [];
  for (const sel of STATEMENTS) {
    const hits = ast.program.body.filter(n => nameOf(js, n) === sel);
    if (hits.length !== 1) throw new Error('Expéditions : sélecteur « ' + sel + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  const finalWiring = ast.program.body.filter(n => js.slice(n.start, n.end) === "shippingV4=()=>lot4ReadOnly('shipping');");
  if (finalWiring.length !== 1) throw new Error('Expéditions : câblage final shippingV4 introuvable');
  const count = (s, f) => s.split(f).length - 1;
  const applied = {};
  let code = picked.map(p => p.src).join('\n');
  for (const [id, from, to, expected] of TRANSFORMS) {
    const n = count(code, from);
    if (n !== expected) throw new Error('Expéditions : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to); applied[id] = n;
  }
  for (const [id, a, b, rep] of RANGES) {
    const i = code.indexOf(a), j = code.indexOf(b);
    if (count(code, a) !== 1 || count(code, b) !== 1 || j < i) throw new Error('Expéditions : plage ' + id + ' ambiguë');
    code = code.slice(0, i) + rep + code.slice(j + b.length); applied[id] = 1;
  }
  const inline = (code.match(/\sonclick="/g) || []).length;
  if (inline) throw new Error('Expéditions : gestionnaire inline résiduel : ' + inline);
  if (/localStorage|indexedDB|QR de test|simulation|\(simulé\)|control52|lot4PhysicalRows|refundRequests|exemples fictifs|\(mock\)|AJ01/.test(code)) throw new Error('Expéditions : résidu de prototype dans le rendu extrait');
  return { code, manifest: { statements: picked.map(p => ({ selector: p.sel, referenceSha256: sha(p.src), length: p.src.length })).concat([{ selector: "expr:shippingV4=()=>lot4ReadOnly('shipping')", referenceSha256: sha(js.slice(finalWiring[0].start, finalWiring[0].end)), length: finalWiring[0].end - finalWiring[0].start }]), transforms: applied } };
}
function extractShippingPage(js, ast, heading) {
  const pagesDecl = ast.program.body.find(n => nameOf(js, n) === 'decl:pages');
  const prop = pagesDecl.declarations[0].init.properties.find(p => (p.key.name || p.key.value) === 'shipping');
  return { title: prop.value.elements[0].value, sub: prop.value.elements[1].value, headingSha256: sha(heading) };
}
module.exports = { extractShippingReference, extractShippingPage, STATEMENTS, TRANSFORMS, RANGES, NOT_CARRIED };
