/**
 * Moteur d'extraction commun aux pages à indicateurs de la référence V43 R1 gelée (Pilotage, Commerce) : statements repris par nom dans l'ordre réel
 * (gabarits communs, chaîne des cartes KPI, corps `pilotV4` / `commerceV4`), propriétés `metrics` reprises par AST, puis transformations BORNÉES
 * (occurrences attendues exactes, build en échec sinon). Aucun calcul ni aucun modèle simulé n'est repris : valeurs = lecteurs `E.*`.
 */
'use strict';
const crypto = require('crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (js, n) => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};
/** Chaîne des cartes KPI (identique à Supervision) : gestionnaires inline -> attributs `data-*`, fraîcheur lue du serveur. */
const CARD_TRANSFORMS = [
  ['T01-kpi-freshness', ' · 27/11 10:40 UTC (mock)', '${E.kpiFreshness()}', 1],
  ['T02-kpi-open', "onclick=\"metric('${k}')\"", 'data-km-metric="${k}"', 1],
  ['T03-kpi-open-wrap1', "'onclick=\"metric('", "'data-km-metric=\"'", 1],
  ['T03b-kpi-open-wrap2', 'onclick="metric(`', 'data-km-metric="`', 1],
  ['T04-link-nav', "onclick=\"changePage('${to}')\"", 'data-km-nav="${to}"', 1],
];
const CARD_STATEMENTS = ['decl:esc', 'fn:panel', 'fn:link', 'fn:band', 'fn:card', 'fn:cards', 'decl:oldCard', 'expr:card=k=>oldCard(k)', 'decl:oldMetricCard', 'expr:card=k=>oldMetricCard(k)'];

function extract(js, ast, cfg) {
  const count = (s, f) => s.split(f).length - 1;
  const picked = [];
  for (const sel of cfg.statements) {
    const hits = ast.program.body.filter(n => { const nm = nameOf(js, n); return sel.startsWith('expr:') ? nm.startsWith(sel) : nm === sel; });
    if (hits.length !== 1) throw new Error(cfg.label + ' : sélecteur « ' + sel.slice(0, 60) + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  const props = {};
  const collect = obj => { for (const p of obj.properties) { const k = p.key.name || p.key.value; if (cfg.metricKeys.includes(k)) props[k] = js.slice(p.start, p.end); } };
  collect(ast.program.body.find(n => nameOf(js, n) === 'decl:metrics').declarations[0].init);
  for (const n of ast.program.body) {
    if (n.type === 'ExpressionStatement' && n.expression.type === 'CallExpression' && js.slice(n.expression.callee.start, n.expression.callee.end) === 'Object.assign'
      && js.slice(n.expression.arguments[0].start, n.expression.arguments[0].end) === 'metrics' && n.expression.arguments[1].type === 'ObjectExpression') collect(n.expression.arguments[1]);
  }
  if (cfg.metricKeys.some(k => !props[k])) throw new Error(cfg.label + ' : indicateurs absents de la référence');
  const applied = {};
  let metricSrc = cfg.metricKeys.map(k => props[k]).join(',\n');
  for (const [id, from, to, expected] of cfg.metricTransforms) {
    const n = count(metricSrc, from);
    if (n !== expected) throw new Error(cfg.label + ' : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    metricSrc = metricSrc.split(from).join(to); applied[id] = n;
  }
  let code = picked.map(p => p.src).join('\n');
  for (const [id, from, to, expected] of CARD_TRANSFORMS.concat(cfg.transforms)) {
    const n = count(code, from);
    if (n !== expected) throw new Error(cfg.label + ' : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to); applied[id] = n;
  }
  const inline = (code.match(/\sonclick="/g) || []).length;
  if (inline) throw new Error(cfg.label + ' : gestionnaire inline résiduel : ' + inline);
  if (/localStorage|indexedDB|QR de test|simulation|\(simulé\)|sample\(|Math\.random|money\(|myEx\(|\(mock\)|exemple|fictive|AJ01/.test(code + metricSrc)) throw new Error(cfg.label + ' : résidu de prototype dans le rendu extrait');
  return { code, metrics: metricSrc, manifest: { statements: picked.map(p => ({ selector: p.sel.slice(0, 80), referenceSha256: sha(p.src), length: p.src.length })), transforms: applied, metricsSha256: sha(cfg.metricKeys.map(k => props[k]).join(',\n')) } };
}
function extractPage(js, ast, heading, key) {
  const prop = ast.program.body.find(n => nameOf(js, n) === 'decl:pages').declarations[0].init.properties.find(p => (p.key.name || p.key.value) === key);
  return { title: prop.value.elements[0].value, sub: prop.value.elements[1].value, headingSha256: sha(heading) };
}
module.exports = { extract, extractPage, CARD_STATEMENTS, CARD_TRANSFORMS, sha, nameOf };
