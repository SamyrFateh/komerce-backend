/**
 * Extraction du rendu « Commerce » depuis la référence V43 R1 gelée (aucune recopie manuelle) : corps `commerceV4`, cartes KPI, assortiment, décisions catalogue.
 * Le modèle simulé (sample(), money() avec taux de change, produits A/B littéraux) n'est pas repris : lecteurs `E.*` (commerce-reader.js) sur l'adaptateur pur.
 * Aucun KPI inventé : un indicateur sans lecture serveur reste « Non certifié » (texte de la référence).
 */
'use strict';
const k = require('./v43-kpi-reference');
const STATEMENTS = k.CARD_STATEMENTS.concat(['fn:simpleTable', 'expr:metrics.paid[2]=', "expr:for(const k of ['blocked','orders'", 'fn:commerceV4']);
const METRIC_KEYS = ['paid', 'orders', 'buyers', 'pendingPay'];
const METRIC_TRANSFORMS = [
  ['M1-paid', '()=>money(8400*sample())', "()=>E.metric('paid')", 1],
  ['M2-orders', '()=>String(Math.round(286*sample()))', "()=>E.metric('orders')", 1],
  ['M3-buyers', "()=> 'Non certifié','Cohorte et déduplication non certifiées'", "()=>E.metric('buyers'),E.buyersNote()", 1],
  ['M4-pending', '()=>String(visibleMarkets().length)', "()=>E.metric('pendingPay')", 1],
];
const TRANSFORMS = [
  ['T00-uncertified', "for(const k of ['blocked','orders','active','transit','available','pendingCash','pendingPay']){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Population justificative à raccorder';}", "for(const k of ['orders','pendingPay']){if(!E.has(k)){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Population justificative à raccorder';}}", 1],
  ['T05-assortment', "[['Produit A',32,money(830*sample())],['Produit B',21,money(420*sample())]]", 'E.assortment()', 1],
  ['T06-price-gap', "link('Prix LOCAL_ACTIVE manquant','2 produits exposés · exemple','catalog')", "link('Prix LOCAL_ACTIVE manquant','À vérifier dans le Catalogue','catalog')", 1],
];
const NOT_CARRIED = ['sample', 'money', 'myEx', 'fluxScale', 'orderRows', 'control52'];
const cfg = { label: 'Commerce', statements: STATEMENTS, metricKeys: METRIC_KEYS, metricTransforms: METRIC_TRANSFORMS, transforms: TRANSFORMS };
module.exports = { extractCommerceReference: (js, ast) => k.extract(js, ast, cfg), extractCommercePage: (js, ast, heading) => k.extractPage(js, ast, heading, 'commerce'), STATEMENTS, TRANSFORMS, METRIC_TRANSFORMS, NOT_CARRIED };
