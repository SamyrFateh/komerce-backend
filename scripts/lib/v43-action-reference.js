/**
 * Extraction du rendu « Alertes & exceptions » depuis la référence V43 R1 gelée (aucune recopie manuelle).
 * Statements du script principal repris par nom (gabarits communs, onglets, exContent, exButton), puis transformations BORNÉES (occurrences attendues exactes,
 * build en échec sinon). Le modèle simulé (tableau `exceptions`, `owners`, scopeEx, myEx, exEvent, history, criticalOnly) n'est pas repris : lecteurs `E.*`
 * (action-reader.js) sur l'adaptateur pur. Aucune fonction de calcul n'est reprise.
 */
'use strict';
const crypto = require('crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (js, n) => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};
const STATEMENTS = ['decl:esc', 'fn:panel', 'fn:tabs', 'fn:qtable', 'decl:isSupervisor', 'decl:ownerName', 'fn:exButton', 'fn:exContent'];
// [identifiant, fragment exact, remplacement, occurrences attendues].
const TRANSFORMS = [
  ['T01-supervisor', "const isSupervisor=()=>role==='admin'||isMarketRole()||role==='hub';", "const isSupervisor=()=>role==='admin';", 1],
  ['T02-owner', 'const ownerName=o=>roles[o]||o;', 'const ownerName=o=>E.owner(o);', 1],
  ['T03-tab-click', "onclick=\"chooseTab('${t}')\"", 'data-tab="${t}"', 1],
  ['T04-open-signal', "onclick=\"openException('${e.id}')\"", "data-v43-signal=\"${esc(e.id)}\"", 1],
  ['T06-rows', 'let a=scopeEx().filter(', 'let a=E.rows().filter(', 1],
  // « En retard » vient du serveur (échéance), pas d'une priorité.
  ['T07-server-filters', "&& (tab!=='En retard'||e.priority==='Critique')&&(tab!=='Déléguées'||e.owner!==role)", '&&E.inTab(tab,e)', 1],
  // « Déléguées » répétait « En cours », où chaque responsable est affiché : onglet retiré (décision propriétaire du 31/12/2026).
  ['T10-tabs', "isSupervisor()?['En cours','Déléguées','En retard','Historique']:['Mes exceptions','Historique']", "isSupervisor()?['En cours','En retard','Historique']:E.tabs()", 1],
  ['T08-count', '`${a.length} exception(s) · ${tab}`', '`${E.count(tab,a.length)} exception(s) · ${tab}`', 1],
  ['T09-post', 'pages[e.target][0]', 'E.post(e)', 1],
];
/** Identifiants du modèle simulé : ni déclarés ni appelés dans le module servi. */
const NOT_CARRIED = ['owners', 'scopeEx', 'myEx', 'exEvent', 'exSeq', 'criticalOnly', 'allExContent', 'exceptionRows', 'refundRequests', 'isMarketRole', 'roles'];

function extractActionReference(js, ast) {
  const picked = [];
  for (const sel of STATEMENTS) {
    const hits = ast.program.body.filter(n => nameOf(js, n) === sel);
    if (hits.length !== 1) throw new Error('Action : sélecteur « ' + sel + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  let code = picked.map(p => p.src).join('\n');
  const applied = {};
  for (const [id, from, to, expected] of TRANSFORMS) {
    const n = code.split(from).length - 1;
    if (n !== expected) throw new Error('Action : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to); applied[id] = n;
  }
  if (/\sonclick="|localStorage|scopeEx|myEx|criticalOnly|\(mock\)|simulé|AJ01/.test(code)) throw new Error('Action : résidu de prototype dans le rendu extrait');
  return { code, manifest: { statements: picked.map(p => ({ selector: p.sel, referenceSha256: sha(p.src), length: p.src.length })), transforms: applied } };
}
/** Titre et sous-titre de la page `action` (pages.action + surcharge pages.action[1]=). */
function extractActionPage(js, ast, heading) {
  const pagesDecl = ast.program.body.find(n => nameOf(js, n) === 'decl:pages');
  const prop = pagesDecl.declarations[0].init.properties.find(p => (p.key.name || p.key.value) === 'action');
  const m = /pages\.action\[1\]='([^']*)'/.exec(js);
  if (!m || js.split(m[0]).length !== 2) throw new Error('Action : sous-titre de la page absent ou ambigu');
  return { title: prop.value.elements[0].value, sub: m[1], headingSha256: sha(heading) };
}
module.exports = { extractActionReference, extractActionPage, STATEMENTS, TRANSFORMS, NOT_CARRIED };
