/**
 * Extraction du rendu « Pilotage » depuis la référence V43 R1 gelée (aucune recopie manuelle) : corps `pilotV4`, cartes KPI, bandeaux, clôture mensuelle.
 * Le modèle simulé (sample(), money() avec taux de change, myEx()) n'est pas repris ; le comparatif conserve le gabarit et remplace les valeurs simulées : lecteurs `E.*` (pilot-reader.js) sur l'adaptateur pur.
 * La rentabilité (Résultat économique) vient UNIQUEMENT du lecteur ECO côté serveur ; aucun calcul n'est repris.
 */
'use strict';
const k = require('./v43-kpi-reference');
const STATEMENTS = k.CARD_STATEMENTS.concat(['expr:metrics.paid[2]=', 'expr:metrics.cash[0]=', 'expr:metrics.cash[2]=', 'expr:metrics.result[2]=', "expr:for(const k of ['blocked','orders'", 'fn:qtable', 'fn:compare', 'fn:pilotV4']);
const METRIC_KEYS = ['paid', 'result', 'cash', 'alerts', 'blocked', 'delays'];
const METRIC_TRANSFORMS = [
  ['M1-paid', '()=>money(8400*sample())', "()=>E.metric('paid')", 1],
  ['M2-result', '()=>money(920*sample())', "()=>E.metric('result')", 1],
  ['M3-cash', '()=>money(7150*sample())', "()=>E.metric('cash')", 1],
  ['M4-alerts', "()=>String(myEx().filter(x=>x.priority==='Critique').length)", "()=>E.metric('alerts')", 1],
  ['M5-blocked', '()=>String(visibleMarkets().length)', "()=>E.metric('blocked')", 1],
  ['M6-delays', "()=>String(myEx().filter(e=>e.priority==='Critique'&&e.target==='shipping').length)", "()=>E.metric('delays')", 1],
  ['M7-stock-label', "'Stock · exemple'", "'Stock · à l’instant'", 2],
];
const TRANSFORMS = [
  ['T00-uncertified', "for(const k of ['blocked','orders','active','transit','available','pendingCash','pendingPay']){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Population justificative à raccorder';}", "for(const k of ['blocked']){if(!E.has(k)){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Population justificative à raccorder';}}", 1],
  ['T05-cash-sub', "metrics.cash[2]='Journal daté · exemple non exhaustif';", "metrics.cash[2]='Journal daté · sous-total non exhaustif';", 1],
  ['T06-result-sub', "metrics.result[2]='Novembre 2026 UTC · provisoire';", 'metrics.result[2]=E.resultSub();', 1],
  ['T07-closure', "link('Novembre : provisoire','Couverture fictive 92 % · clôture due fin de mois','eco')", "link(E.closureTitle(),E.closureNote(),'eco')", 1],
  ["T08-compare-markets", "markets[m][0],markets[m][1]", "E.markets[m][0],E.markets[m][1]", 1],
  ["T09-compare-alerts", "scopeEx().filter(e=>e.market===m&&e.priority==='Critique'&&e.status!=='Clos').length", "E.compareAlerts(m)", 1],
  ["T10-compare-blocked", "'1 · mock'", "E.NP", 1],
  ["T11-compare-decision", "buttonGo('action','En cours',m)", "E.NP", 1],
];
const NOT_CARRIED = ['sample', 'money', 'myEx', 'scopeEx', 'buttonGo', 'workJump', 'fluxScale', 'orderRows', 'control52'];
const cfg = { label: 'Pilotage', statements: STATEMENTS, metricKeys: METRIC_KEYS, metricTransforms: METRIC_TRANSFORMS, transforms: TRANSFORMS };
module.exports = { extractPilotReference: (js, ast) => k.extract(js, ast, cfg), extractPilotPage: (js, ast, heading) => k.extractPage(js, ast, heading, 'pilot'), STATEMENTS, TRANSFORMS, METRIC_TRANSFORMS, NOT_CARRIED };
