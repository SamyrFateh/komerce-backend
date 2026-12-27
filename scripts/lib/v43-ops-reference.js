/**
 * Extraction du rendu « Supervision des opérations » depuis la référence V43 R1 gelée (aucune recopie manuelle).
 * Statements du script principal repris par nom dans l'ordre réel (gabarits communs, chaîne opsV4/opsChain52, constantes de phases), puis
 * transformations BORNÉES (occurrences attendues exactes, build en échec sinon). Le modèle simulé (control52, position52, extra52, sample(),
 * tableau d'ancienneté littéral) n'est pas repris : lecteurs `E.*` (ops-reader.js) sur l'adaptateur pur. Aucun calcul n'est repris.
 */
'use strict';
const crypto = require('crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (js, n) => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};
const STATEMENTS = [
  'decl:esc', 'fn:panel', 'fn:link', 'fn:band', 'fn:simpleTable', 'fn:qtable', 'fn:card', 'fn:cards',
  'decl:oldCard', 'expr:card=k=>oldCard(k)', 'decl:oldMetricCard', 'expr:card=k=>oldMetricCard(k)',
  'fn:opsV4', 'decl:phase52', 'decl:health52', 'fn:stageLabel52', 'fn:phaseFor52', 'decl:opsFilter52', 'fn:opsChain52',
  'decl:previousOps52', "expr:opsV4=()=>opsChain52()+previousOps52()",
  // Comptages sans liste raccordée (référence) : « Non certifié » tant que la population n'est pas lue ; le serveur fournit désormais la population (E.has).
  "expr:for(const k of ['blocked','orders','active','transit','available','pendingCash','pendingPay'])",
];
// Propriétés de `metrics` reprises (libellés, sous-titres, identifiants) : valeur = lecteur E (aucun sample()).
const METRIC_KEYS = ['active', 'transit', 'available', 'milestones', 'pendingCash', 'collection'];
const METRIC_TRANSFORMS = [
  ['M1-active', "()=>String(Math.round(92*sample()))", "()=>E.metric('active')", 1],
  ['M2-transit', "()=>String(Math.round(61*sample()))", "()=>E.metric('transit')", 1],
  ['M3-available', "()=>String(Math.round(24*sample()))", "()=>E.metric('available')", 1],
  ['M4-pending-cash', "()=>String(visibleMarkets().length*2)", "()=>E.metric('pendingCash')", 1],
  ['M5-collection', "()=> 'Non certifié','Population et horizon à certifier'", "()=>E.collection(),'Colis retirés sur colis arrivés au relais'", 1],
];
// [identifiant, fragment exact, remplacement, occurrences attendues].
const TRANSFORMS = [
  ['T00-uncertified', "for(const k of ['blocked','orders','active','transit','available','pendingCash','pendingPay']){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Population justificative à raccorder';}", "for(const k of ['active','transit','available','pendingCash']){if(!E.has(k)){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Population justificative à raccorder';}}", 1],
  ['T01-kpi-freshness', ' · 27/11 10:40 UTC (mock)', '${E.kpiFreshness()}', 1],
  ['T02-kpi-open', "onclick=\"metric('${k}')\"", 'data-km-metric="${k}"', 1],
  ['T03-kpi-open-wrap1', "'onclick=\"metric('", "'data-km-metric=\"'", 1],
  ['T03b-kpi-open-wrap2', 'onclick="metric(`', 'data-km-metric="`', 1],
  ['T04-link-nav', "onclick=\"changePage('${to}')\"", 'data-km-nav="${to}"', 1],
  ['T05-ages', "[['Réception Hub','4','1 j'],['COMBOX','3','6 h'],['Douane','2','4 j'],['Relais','5','2 j']]", 'E.ages()', 1],
  ['T05b-ages-title', "['Poste','Dossiers','Plus ancien']", "['Étape','Commandes','Sans mouvement depuis']", 1],
  // Aucun parcours attendu n'est défini : une carte sans calcul possible n'est pas servie.
  ['T05c-milestones', "'available','milestones','pendingCash'", "'available','pendingCash'", 1],
  ['T06-population', 'const all=control52.filter(x=>visibleMarkets().includes(x.market)),f=opsFilter52;', 'const f=opsFilter52;', 1],
  ['T07-pop-def', 'const pop=(ph,h)=>all.filter(x=>(!ph||phaseFor52(x.stage)?.[0]===ph)&&(!h||x.health===h));', 'const pop=(ph,h)=>E.rows(ph,h);', 1],
  ['T08-total', '${all.length} commandes positionnées · 9 sous-étapes · 5 phases observées · données fictives. Chaque', '${E.total()} commandes positionnées · 9 sous-étapes · 5 phases observées. Chaque', 1],
  ['T09-count-rows', 'const rows=pop(f.phase,f.health);', 'const rows=pop(f.phase,f.health),rowsCount=E.count(f.phase,f.health);', 1],
  ['T10-count-rows-title', '${rows.length} commande(s)', '${rowsCount} commande(s)', 1],
  ['T11-contract', 'En production : source serveur control_chain', 'Source serveur control_chain', 1],
  ['T12-poste', "onclick=\"workJump('${phaseFor52(x.stage)[3]}','','${x.market}')\"", 'data-km-nav="${phaseFor52(x.stage)[3]}"', 1],
  ['T13-open-360', "onclick=\"opsOpen52('${x.ref}','${x.market}')\"", "data-km-click=\"opsOpen52('${x.ref}','${x.market}')\"", 1],
  ['T14-select-health', "onclick=\"opsSelect52(null,'${k}')\"", 'data-ops-phase="" data-ops-health="${k}"', 1],
  ['T15-select-phase', "onclick=\"opsSelect52('${k}',null)\"", 'data-ops-phase="${k}" data-ops-health=""', 1],
  ['T16-select-cell', "onclick=\"opsSelect52('${k}','${h}')\"", 'data-ops-phase="${k}" data-ops-health="${h}"', 1],
  ['T17-select-clear', "onclick=\"opsSelect52(null,null)\"", 'data-ops-phase="" data-ops-health=""', 1],
  ['T18-select-phase-all', "onclick=\"opsSelect52('${f.phase}',null)\"", 'data-ops-phase="${f.phase}" data-ops-health=""', 1],
  ['T19-select-phase-health', "onclick=\"opsSelect52('${f.phase}','${h}')\"", 'data-ops-phase="${f.phase}" data-ops-health="${h}"', 1],
];
/** Fonctions / identifiants du modèle simulé de la référence : ni déclarés ni appelés dans le module servi. */
const NOT_CARRIED = ['control52', 'position52', 'extra52', 'orderState52', 'orderRows', 'sample', 'visibleAll52', 'openRecord', 'myEx', 'money'];

function extractOpsReference(js, ast) {
  const picked = [];
  for (const sel of STATEMENTS) {
    const hits = ast.program.body.filter(n => { const nm = nameOf(js, n); return sel.startsWith('expr:') ? nm.startsWith(sel) : nm === sel; });
    if (hits.length !== 1) throw new Error('Ops : sélecteur « ' + sel.slice(0, 60) + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  const count = (s, f) => s.split(f).length - 1;
  // Propriétés `metrics` (déclaration initiale + Object.assign de la référence pour « milestones »), reprises par AST.
  const props = {};
  const collect = obj => { for (const p of obj.properties) { const k = p.key.name || p.key.value; if (METRIC_KEYS.includes(k)) props[k] = js.slice(p.start, p.end); } };
  const metricsDecl = ast.program.body.find(n => nameOf(js, n) === 'decl:metrics');
  collect(metricsDecl.declarations[0].init);
  for (const n of ast.program.body) {
    if (n.type === 'ExpressionStatement' && n.expression.type === 'CallExpression' && js.slice(n.expression.callee.start, n.expression.callee.end) === 'Object.assign'
      && js.slice(n.expression.arguments[0].start, n.expression.arguments[0].end) === 'metrics' && n.expression.arguments[1].type === 'ObjectExpression') collect(n.expression.arguments[1]);
  }
  if (METRIC_KEYS.some(k => !props[k])) throw new Error('Ops : indicateurs absents de la référence');
  const applied = {};
  let metricSrc = METRIC_KEYS.map(k => props[k]).join(',\n');
  for (const [id, from, to, expected] of METRIC_TRANSFORMS) {
    const n = count(metricSrc, from);
    if (n !== expected) throw new Error('Ops : transformation ' + id + ' : ' + n + ' occurrence(s)');
    metricSrc = metricSrc.split(from).join(to); applied[id] = n;
  }
  let code = picked.map(p => p.src).join('\n');
  for (const [id, from, to, expected] of TRANSFORMS) {
    const n = count(code, from);
    if (n !== expected) throw new Error('Ops : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to); applied[id] = n;
  }
  // `pop(a,b).length` : compteurs = population du drill (lecteur E.count, jamais un décompte de lignes chargées).
  const popLen = /pop\(([^()]*)\)\.length/g;
  const popN = (code.match(popLen) || []).length;
  if (popN !== 9) throw new Error('Ops : compteurs pop().length : ' + popN + ' (9 attendus)');
  code = code.replace(popLen, 'E.count($1)'); applied['T20-counts'] = popN;
  const inline = (code.match(/\sonclick="/g) || []).length;
  if (inline) throw new Error('Ops : gestionnaire inline résiduel : ' + inline);
  if (/localStorage|indexedDB|QR de test|simulation|\(simulé\)|sample\(|Math\.random|control52|position52|extra52|orderState52|\(mock\)|données fictives|AJ01/.test(code + metricSrc)) throw new Error('Ops : résidu de prototype dans le rendu extrait');
  return { code, metrics: metricSrc, manifest: { statements: picked.map(p => ({ selector: p.sel.slice(0, 80), referenceSha256: sha(p.src), length: p.src.length })), transforms: applied, metricsSha256: sha(METRIC_KEYS.map(k => props[k]).join(',\n')) } };
}

/** En-tête de page (gabarit exact de render()) et libellés de la page `ops` pris dans la référence. */
function extractOpsPage(js, ast, heading) {
  const pagesDecl = ast.program.body.find(n => nameOf(js, n) === 'decl:pages');
  const prop = pagesDecl.declarations[0].init.properties.find(p => (p.key.name || p.key.value) === 'ops');
  const title = prop.value.elements[0].value;
  const m = /pages\.ops\[1\]='([^']*)'/.exec(js);
  if (!m || js.split(m[0]).length !== 2) throw new Error('Ops : sous-titre de la page absent ou ambigu');
  return { title, sub: m[1], headingSha256: sha(heading) };
}
module.exports = { extractOpsReference, extractOpsPage, STATEMENTS, TRANSFORMS, METRIC_TRANSFORMS, NOT_CARRIED };
