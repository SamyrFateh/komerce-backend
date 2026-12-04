/**
 * Extraction du rendu Finance & comptabilité depuis la référence V43 R1 gelée (aucune recopie manuelle).
 * Les statements du rendu final de la référence (chaîne de surcharges financeV4, vue de garde kcFinView, cartes KPI, tableaux) sont repris
 * par nom, dans l'ordre réel du script, puis soumis à des transformations BORNÉES : chacune cible un fragment exact, présent exactement
 * une fois, et est consignée dans le manifeste de provenance. Les sources de données de la maquette (tables littérales, scénario de garde,
 * KPI tiré au hasard) sont remplacées par des appels à l'environnement `E`, fourni par l'adaptateur serveur ; aucun calcul n'est ajouté.
 */
'use strict';
const crypto = require('crypto');

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (js, n) => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};

// Statements repris, dans l'ordre du script de la référence (les surcharges de financeV4 et de card sont reprises dans leur ordre réel).
const STATEMENTS = [
  'decl:esc', 'fn:panel', 'fn:link', 'fn:tabs', 'fn:infoRows', 'fn:simpleTable', 'fn:qtable',
  'fn:card', 'fn:cards',
  'decl:oldCard', 'expr:card=k=>oldCard(k)', 'decl:oldMetricCard', 'expr:card=k=>oldMetricCard(k)',
  'fn:financeV4',
  'decl:finance52', 'expr:financeV4=()=>finance52()',
  'decl:lot3FinanceBase', 'expr:financeV4=function(){const oldTabs=tabs;',
  'decl:kcMoney', 'decl:kcActorNames', 'decl:kcStateLabels', 'fn:kcFinView',
  'decl:kcFinanceBase', "expr:financeV4=function(){if(tab!=='Garde cash')",
];

// Transformations bornées : [identifiant, fragment exact, remplacement, occurrences attendues dans l'ensemble des statements repris].
const TRANSFORMS = [
  // Données : la maquette lisait des tables littérales ; l'environnement fournit les lectures serveur (affichage seul).
  ['T01-refunds-source', "body=panel('Demandes de remboursement',qtable(", "body=panel('Demandes de remboursement',E.refunds===null?E.notProjected('la lecture des demandes de remboursement n’est pas fournie par le serveur'):qtable(", 1],
  ['T02-supplier-payments', 'supplierPayments52()', 'E.supplierPayments()', 1],
  ['T03-psp-columns', "simpleTable(['Capture','Devise','État'],[['PSP-001','EUR','Attesté · mock'],['PSP-002','EUR','À rapprocher']])", "E.pspBody(simpleTable,['Capture','Devise','État'])", 1],
  ['T04-reconciliation-state', "'Démonstration · pièces à rapprocher'", 'E.reconciliationState(tab)', 1],
  ['T25-tab-extras', '+statusFor(key)+', '+statusFor(key)+E.tabExtras(tab)+', 1],
  ['T05-billing-extension', 'Consulter la refacturation</button>`)', 'Consulter la refacturation</button>`+E.billing())', 1],
  ['T06-closing-extension', "panel('Journal comptable','<p>Accès au journal comptable canonique conservé. Raccordement produit requis ; aucune écriture depuis cette maquette.</p>')", "panel('Journal comptable','<p>Accès au journal comptable canonique conservé. Aucune écriture depuis cette vue.</p>'+E.closing())", 1],
  ['T26-remove-simulated-attestation', "+ (['finance','financeGroup'].includes(role)?`<div class=\"v4-form\"><label>Justificatif <input id=\"fin-proof\"></label><button class=\"primary\" onclick=\"if($('fin-proof').value.trim())doneWork('${key}','Rapprochement documenté · '+$('fin-proof').value)\">Simuler attestation</button></div>`:'')", '', 1],
  // Garde cash : le scénario fictif AJ01 est remplacé par la projection serveur du même format (kmCashSnapshot) ; aucune réception ni contrôle n'est écrit ici.
  ['T07-custody-no-collect', "const collect=role==='marketKM',receive=role==='financeGroup',control=role==='admin',", 'const collect=false,receive=false,control=false,', 1],
  ['T08-custody-market', "if(!visibleMarkets().includes('KM'))return panel('Garde cash','<p>Aucun scénario de caisse disponible pour ce marché.</p>');", "if(!visibleMarkets().length)return panel('Garde cash','<p>Aucune garde disponible pour ce marché.</p>');", 1],
  ['T09-custody-title', "panel('Garde cash · AJ01 · Comores',", "panel('Garde cash · '+E.scopeLabel(),", 1],
  ['T10-custody-note', 'Scénario unique · les identités et habilitations sont fictives. Les autres marchés ne sont pas projetés.', 'Lecture serveur · les montants non fournis sont affichés « Non projeté ».', 1],
  ['T11-custody-legacy', "'<p class=\"note\">Dépôts historiques simulés non rapprochés.</p>'", "'<p class=\"note\">Dépôts historiques à régulariser.</p>'", 1],
  ['T12-custody-extension', "+(kcFinanceError?`<p class=\"note\" role=\"alert\">${esc(kcFinanceError)}</p>`:'');}", "+E.custodyExtras();}", 1],
  // KPI : valeur, libellé et fraîcheur du serveur ; le horodatage « (mock) » de la maquette est retiré.
  ['T13-kpi-freshness', ' · 27/11 10:40 UTC (mock)', '${E.kpiFreshness()}', 1],
  ['T14-kpi-open', "onclick=\"metric('${k}')\"", 'data-km-metric="${k}"', 1],
  ['T15-kpi-open-wrap1', "'onclick=\"metric('", "'data-km-metric=\"'", 1],
  ['T16-kpi-open-wrap2', 'onclick="metric(`', 'data-km-metric="`', 1],
  // Onglets et raccourcis : attributs de données (CSP), relayés par le boot. Les gestes de la maquette (simulation) n'existent pas dans ce front.
  // Scénario de garde : projection serveur au format du snapshot de la référence ; libellés d'acteurs = noms serveur ; montants = affichage seul.
  ['T20-custody-snapshot', "const f=kcFrame(),d=f.contentWindow?.kmCashSnapshot?.();if(!d)return panel('Garde cash','<p>Chargement du scénario AJ01…</p>');", "const d=E.cashSnapshot();if(!d)return panel('Garde cash',E.notProjected('la garde du marché n’est pas fournie par le serveur'));", 1],
  ['T21-money', "const kcMoney=n=>new Intl.NumberFormat('fr-FR').format(n)+' KMF';", 'const kcMoney=E.money;', 1],
  ['T22-actors', "const kcActorNames={relay:'Agent AJ01',collector:'Collecteur habilité KM',final:'Destination finale KM'};", 'const kcActorNames=E.identity;', 1],
  ['T23-states', "const kcStateLabels={pending:'En attente de réception',refused:'Refusée',accepted:'Transfert accepté',awaiting_control:'À contrôler',controlled:'Réception finale contrôlée'};", 'const kcStateLabels=E.stateLabels;', 1],
  ['T24-attribution', "panel('Attribution aux encaissements',simpleTable(", "panel('Attribution aux encaissements',E.attribution===null?E.notProjected('la ventilation par commande et détenteur n’est pas fournie par le serveur'):simpleTable(", 1],
];

// Branches mortes ou à gestes simulés de la maquette : plages exactes (début et fin ancrés, une seule occurrence) remplacées.
const RANGES = [
  ['R01-refund-simulated-actions', "r.status==='Demandé'&&isMarketRole()?", ":'Suivre'", "'Suivre'"],
  ['R02-dead-custody-branch', "else if(tab==='Garde cash')body=panel('Garde par relais et agent'", "else if(tab==='PSP')", "else if(tab==='PSP')"],
  ['R03-dead-invoice-branch', "else if(tab==='Factures internes Hub')body=panel('Refacturation Hub',simpleTable(", ");else body=", "else body="],
];
const TAB_CLICK = /onclick="chooseTab\('([^']*)'\)"/g;
const TAB_CLICK_TPL = "onclick=\"chooseTab('${t}')\"";

function extractFinanceReference(js, ast) {
  const picked = [];
  for (const sel of STATEMENTS) {
    const hits = ast.program.body.filter(n => { const nm = nameOf(js, n); return sel.startsWith('expr:') ? nm.startsWith(sel) : nm === sel; });
    if (hits.length !== 1) throw new Error('Finance : sélecteur « ' + sel + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  const applied = {};
  const count = (s, f) => s.split(f).length - 1;
  const manifestStatements = picked.map(p => ({ selector: p.sel, referenceSha256: sha(p.src), length: p.src.length }));
  let code = picked.map(p => p.src).join('\n');
  for (const [id, from, to, expected] of TRANSFORMS) {
    if (from == null) continue;
    const n = count(code, from);
    if (n !== expected) throw new Error('Finance : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to);
    applied[id] = n;
  }
  for (const [id, a, b, rep] of RANGES) {
    if (count(code, a) !== 1) throw new Error('Finance : plage ' + id + ' : début ' + count(code, a));
    const i = code.indexOf(a), j = code.indexOf(b, i + a.length);
    if (j < 0) throw new Error('Finance : plage ' + id + ' : fin absente');
    code = code.slice(0, i) + rep + code.slice(j + b.length);
    applied[id] = 1;
  }
  // T17 : onglets (gabarit et littéraux) -> data-tab.
  const tplN = count(code, TAB_CLICK_TPL);
  if (tplN !== 1) throw new Error('Finance : gabarit de navigation des onglets : ' + tplN);
  code = code.split(TAB_CLICK_TPL).join('data-tab="${t}"');
  let litN = 0;
  code = code.replace(TAB_CLICK, (m, t) => { litN++; return 'data-tab="' + t + '"'; });
  applied['T17-tab-click'] = tplN + litN;
  // Le lien « Prix & économie » et les gestes résiduels : changePage -> navigation shell ; tout autre gestionnaire inline est inerte (data-km-click).
  const link = "onclick=\"changePage('${to}')\"";
  if (count(code, link) !== 1) throw new Error('Finance : gabarit link() : ' + count(code, link));
  code = code.split(link).join('data-km-nav="${to}"');
  applied['T18-link-nav'] = 1;
  const inline = (code.match(/\sonclick="/g) || []).length;
  code = code.split(' onclick="').join(' data-km-click="');
  applied['T19-inert-gestures'] = inline;
  if (/\son\w+="/.test(code)) throw new Error('Finance : gestionnaire inline résiduel');
  if (/localStorage|indexedDB|QR de test|simulation|\(simulé\)|sample\(|money\(|Math\.random|simAction|\(mock\)|PSP-00\d|FAC-001|AJ01 ·/.test(code)) throw new Error('Finance : résidu de prototype dans le rendu extrait : ' + (code.match(/.{40}(localStorage|indexedDB|sample\(|money\(|Math\.random|simAction|\(mock\)|PSP-00\d|FAC-001|AJ01 ·).{20}/g) || []).join(' // '));

  // En-tête de page et raccourci propriétaire repris de la fonction render()/kmContextRender de la référence (gabarits exacts).
  return { code, manifest: { statements: manifestStatements, transforms: applied } };
}

/** Fragments de page (en-tête du shell, raccourcis propriétaires) repris par ancres exactes dans la référence. */
function extractFinanceFrame(js) {
  const once = (a, b) => { const parts = js.split(a); if (parts.length !== 2) throw new Error('Finance : ancre absente ou ambiguë : ' + a); const r = parts[1]; const i = r.indexOf(b); if (i < 0) throw new Error('Finance : fin absente : ' + b); return a + r.slice(0, i + b.length); };
  const heading = once('<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1>', '</span></div>').trim();
  const context = once("if(rights[role].includes('purchase')&&(", "actions.push(['purchase','Suivi administratif des achats']);");
  const html = once("el.innerHTML=actions.map(([k,label])=>`<button class=\"link\" onclick=\"changePage('${k}')\">${label}</button>`).join('')", "");
  const items = html.slice('el.innerHTML='.length).split("onclick=\"changePage('${k}')\"").join('data-km-nav="${k}"');
  return { heading, context, items, headingSha256: sha(heading), contextSha256: sha(context), itemsSha256: sha(html) };
}

module.exports = { extractFinanceReference, extractFinanceFrame, STATEMENTS, TRANSFORMS };
