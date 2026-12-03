/**
 * Extraction du rendu Prix & économie (ECO V13) depuis le moteur ECO EMBARQUÉ dans la référence V43 R1 gelée (aucune recopie manuelle).
 * Les fonctions de RENDU (situation, centres, activité, rentabilité, refacturation Hub, règles) et le catalogue des six centres sont repris par nom
 * (AST) ; les fonctions de CALCUL de la maquette (profit, totals, allocationLedger, splitCents, ratio, shipStats, sums...) ne sont PAS reprises :
 * chaque point d'appel est remplacé par une lecture de l'environnement `E` (adaptateur V13 pur : eco-reader.js). Une donnée sans lecteur serveur
 * s'affiche « Non projeté ». Transformations BORNÉES : fragment exact, nombre d'occurrences contrôlé, consignées dans le manifeste de provenance.
 */
'use strict';
const crypto = require('crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// Gabarit : § = « $ » et ¤ = « ` » (les fragments de la référence contiennent des gabarits JS).
const U = (strings) => strings.raw[0].replace(/§/g, '$').replace(/¤/g, '`');
const nameOf = (js, n) => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};

// Statements repris du script ECO embarqué, dans l'ordre de la référence.
const STATEMENTS = [
  'decl:defs', 'decl:markets', 'decl:flagShapes', 'fn:marketText', 'fn:marketFlag', 'fn:marketIdentity', 'decl:postDefs',
  'fn:esc', 'fn:monthLabel', 'fn:metric', 'fn:metrics', 'fn:bar', 'fn:situ', 'fn:button',
  'decl:ruleLabels', 'fn:ruleOf', 'fn:ruleFallback', 'fn:rulePanel', 'fn:rulesView', 'fn:allocationSummary', 'fn:shipAllocPanel', 'fn:sourceLocked',
  'fn:centerView', 'fn:railCards', 'fn:shipDetail', 'fn:activity', 'fn:coeff', 'fn:chart', 'fn:profitability', 'fn:hub',
  'decl:navItems', 'fn:navButton', 'fn:overview',
];
// Fonctions de CALCUL (et d'écriture) de la maquette : jamais reprises, jamais appelées dans le module servi (test v43-provenance).
const CALC_FUNCTIONS = ['cents', 'sum', 'scopeRows', 'centralShare', 'centralResidual', 'totals', 'costRows', 'splitCents', 'allocationLedger', 'shipmentAllocation',
  'shipmentRows', 'shipStats', 'profit', 'rangePeriods', 'ratio', 'hubBillingBase', 'lot3MultiSummary', 'seed', 'save', 'operationPanel', 'bindOperation', 'scenarioView'];

const T = (id, from, to, n = 1) => ({ id, from, to, n });
const RG = (id, start, end, to) => ({ id, start, end, to });
// Ordre d'application = ordre de la liste (un fragment déjà remplacé n'est plus compté).
const TRANSFORMS = [
  // Marchés : noms et devises du catalogue de la référence ; les parités FX de la maquette sont retirées (l'autorité de conversion est le serveur).
  T('M01-markets-name', 'const markets=[', 'const refMarkets=['),
  T('M02-rate-KMF', "'KMF',491.96775]", "'KMF']"), T('M03-rate-XAF', "'XAF',655.957]", "'XAF']", 2), T('M04-rate-DJF', "'DJF',190]", "'DJF']"), T('M05-rate-EUR', "'EUR',1]", "'EUR']"),
  T('M06-markets-scope', 'const flagShapes=', 'const markets=E.restrictMarkets(refMarkets);const flagShapes='),
  // Barre et situation : largeur de barre = lecture ; un solde absent n'est jamais « dans le budget ».
  T('B01-bar', 'function bar(t){let a=t.budget?Math.min(100,t.actual/t.budget*100):0,e=t.budget?Math.min(100-a,t.commit/t.budget*100):0;return', 'function bar(t){let [a,e]=E.barWidths(t);return'),
  T('B02-situ', 'function situ(t){return t.available<0?', 'function situ(t){return t.available==null?E.NP:t.available<0?'),
  // Centres de coûts (lecture ; « Nouvelle opération » est un writer du lot C : branche retirée).
  T('C01-rows', 'let all=scopeRows(),r=state.center?all.filter(x=>postDefs.find(p=>p.id===x.post).c===state.center):all;', ''),
  T('C02-kpi', U`§{metrics(totals(costRows(all)),true)}`, U`§{metrics(E.totals(),true)}`),
  T('C04-center-totals', 'let t=totals(all.filter(r=>postDefs.find(p=>p.id===r.post).c===c));', 'let t=E.totals(c);'),
  T('C05-post-totals', 'const rr=r.filter(x=>x.post===p.id);let t=totals(rr);', 'const rr=E.postRows(p);let t=E.totals(null,p);'),
  T('C06-no-writer', 'let eligible=rr.filter(x=>!x.readonly&&!sourceLocked(p));', 'let eligible=[];'),
  T('C07-no-operation-panel', U`§{eligible.length?operationPanel(eligible,p):`, '${'),
  T('C08-readonly-tag', ":'Saisie de démonstration'", ":'Lecture seule · aucune saisie ici'"),
  T('C09-family-totals', U`§{metrics(totals(r))}`, U`§{metrics(E.totals(state.center))}`),
  T('C10-post-line', 'let t=totals(r.filter(x=>x.post===p.id));', 'let t=E.totals(null,p);'),
  T('C11-ref', "x.ref||'DEMO-INIT'", "x.ref||'—'"),
  T('C12-note', 'À qualifier : aucun fait non rattaché dans ce jeu de démonstration. Les montants ne sont pas des données Komerce.', 'Soldes enregistrés par le serveur ; un solde non rapproché n’est ni un zéro ni un solde décisionnel.'),
  // Activité.
  T('A00-effort', "money(cents(totals(scopeRows()).actual+(state.scope==='GROUP'?0:centralShare(state.period,state.scope))))", 'money(E.documentedEffort())'),
  RG('A01-prelude', 'let all=shipmentRows(),', 'centralShare(state.period,state.scope)));',
    "let all=E.shipments(),selected=all.find(s=>s.ref===state.shipment);if(selected)return shipDetail(selected);let ss=state.rail==='Tous'?all:all.filter(s=>s.rail===state.rail),v=E.shipStats(state.rail),weight=v.kg,log=v.log,buy=v.purchase,periodV=E.shipStats('Tous'),manual=E.otherCharges();"),
  T('A02-closed', "metric('Expéditions clôturées physiquement',ss.length)", "metric('Expéditions clôturées physiquement',E.num(v.count))"),
  T('A03-weight', "metric('Poids / volume',weight+' kg',sum(ss,s=>s.volume)+' m³')", "metric('Poids / volume',E.unit(weight,'kg'),'Volume : '+E.text(v.volume,'m³'))"),
  T('A04-articles', "metric('Articles / KOMBOX',sum(ss,s=>s.n)+' / '+sum(ss,s=>s.boxes))", "metric('Articles / KOMBOX',E.num(v.n)+' / '+E.num(v.boxes))"),
  RG('A05-row', U`<td>§{s.kg} kg</td>`, U`<td>§{s.n}</td>`, U`<td>§{E.unit(s.kg,'kg')}</td><td>§{money(s.purchase)}</td><td>§{money(s.transport)}</td><td>§{E.NP}</td><td>§{E.unit(s.volume,'m³')}</td><td>§{E.num(s.n)}</td>`),
  RG('A06-total', U`<td>§{weight} kg</td>`, U`<td>§{sum(ss,s=>s.n)}</td>`, U`<td>§{E.unit(weight,'kg')}</td><td>§{money(buy)}</td><td>§{money(log)}</td><td>§{money(v.perKg)}</td><td>§{E.unit(v.volume,'m³')}</td><td>§{E.num(v.n)}</td>`),
  RG('A08-range', U`§{ss.some(s=>s.kg>0)?`, U`:'—'}`, U`§{E.NP}`),
  T('A09-ratio', U`§{weight?money(log/weight):'—'}`, U`§{money(v.perKg)}`),
  // Rails.
  T('R01-rail-stats', 'v=shipStats(rows);', 'v=E.shipStats(rail);'),
  T('R02-rail-kg', U`§{v.kg} kg`, U`§{E.text(v.kg,'kg')}`),
  // Dossier d'expédition (sources et imputations : lectures serveur ou Non projeté).
  RG('S01-prelude', 'const v=shipStats([s]),auto=', 'a.amount===a.expected);', 'const v=E.shipStats(s.ref),amounts=E.sourceAmounts(s),ok=null;'),
  T('S02-weight', "metric('Poids / volume',s.kg+' kg',s.volume+' m³')", "metric('Poids / volume',E.unit(s.kg,'kg'),'Volume : '+E.text(s.volume,'m³'))"),
  T('S03-articles', "metric('Articles / KOMBOX',s.n+' / '+s.boxes)", "metric('Articles / KOMBOX',E.num(s.n)+' / '+E.num(s.boxes))"),
  T('S04-subtotal', 'money(v.purchase+v.log)', 'money(v.subtotal)'),
  RG('S05-match', U`<b class="§{ok?'green':'red'}">`, '</b>', '<b>${E.NP}</b>'),
  T('S06-sources-note', 'Les références ci-dessous proviennent des lignes source fictives, pas de factures réelles. ', ''),
  // Imputations par expédition.
  RG('P01-alloc', 'let a=shipmentAllocation(s),v=shipStats([s]),', "x.disposition==='À rapprocher');", 'let a=E.shipAllocation(s),v=E.shipStats(s.ref),subtotal=v.subtotal,unresolved=[];'),
  T('P02-coef', 'coeff(v.purchase?subtotal/v.purchase:null)', 'coeff(v.partialCoefficient)'),
  T('P03-no-lines', 'Aucune consommation supplémentaire justifiée pour cette expédition.</p>', 'Imputations par expédition : Non projeté (aucune lecture serveur).</p>'),
  T('P04-no-balance', 'Aucun solde en attente dans les sources examinées.', 'Non projeté (aucune lecture serveur).'),
  T('S08-ship-allocation', 'shipmentAllocation(s)', 'E.shipAllocation(s)', 2),
  // Imputations de période (grand livre : Non projeté).
  RG('L01-ledger', 'let ledger=allocationLedger(state.period),', U`x.disposition==='Période'),x=>x.remaining);`, 'let ledger=[],allocated=E.allocation().imputed,pending=E.allocation().pending,period=E.allocation().period;'),
  RG('L02-control', U`§{state.scope==='GROUP'?¤<details class="rule-detail"><summary>Contrôle de conservation`, U`</details>¤:''}`,
    U`§{state.scope==='GROUP'?¤<details class="rule-detail"><summary>Contrôle de conservation et détail des sources</summary><div class="notice" data-projection="non-projete">Grand livre d’imputation : Non projeté (aucune lecture serveur).</div></details>¤:''}`),
  // Rentabilité.
  T('F01-range', "let ps=rangePeriods().map(p=>profit(p,state.scope)),v={};for(const k of ['sales','purchase','shipVar','otherVar','fixed','variable','contribution','result','stock'])v[k]=sum(ps,x=>x[k]);", 'let ps=E.rangeProfit(),v=ps.total;'),
  T('F02-coef', 'coeff(ratio(ps))', 'coeff(E.rangeCoefficient())'),
  T('F03a-neg', '-v.purchase', 'E.neg(v.purchase)'), T('F03b-neg', '-v.shipVar', 'E.neg(v.shipVar)'), T('F03c-neg', '-v.otherVar', 'E.neg(v.otherVar)'),
  T('F03d-neg', '-v.fixed', 'E.neg(v.fixed)', 2), T('F03e-neg', '-v.variable', 'E.neg(v.variable)'),
  T('F04-cover', U`§{v.fixed?Math.round(v.contribution/v.fixed*100)+' %':'Non calculable'}`, U`§{E.coverageLabel()}`),
  T('F05-count', U`§{ps.reduce((s,p)=>s+p.ss.length,0)} expéditions fictives.`, U`§{E.shipments().length} expéditions.`),
  RG('F06-note', '<div class="notice">Maquette : remises', 'reste à implémenter.</div>', '<div class="notice">Remises dans le mois de réception, sans remboursements ni régularisations tardives. Quotes-parts centrales documentées seulement ; le solde reste au groupe.</div>'),
  // Coefficients observés : aucune série serveur ; seuls les points fournis sont lus.
  RG('G01-series', 'let values=periods.filter(', '],colors=', 'let values=E.coefValues(),series=E.coefSeries(),colors='),
  T('G02-label', U`§{periods[i].slice(5)}`, U`§{values[i].period.slice(5)}`),
  // Refacturation Hub.
  T('H01-base', 'let a=hubBillingBase(state.period,state.scope);', 'let a=E.hubBase();'),
  T('H02-xaf', "metric('Équivalent XAF · taux démo',Math.round(a*655.957).toLocaleString('fr-FR')+' XAF')", "metric('Équivalent XAF',E.xaf(state.scope))"),
  T('H03-issued', "metric('Factures émises','0 · démo')", "metric('Factures émises',E.issued())", 2),
  T('H04-rows', "let central=data.rows.filter(r=>r.period===state.period&&r.scope==='CENTRAL'),hubRows=central.filter(r=>postDefs.find(p=>p.id===r.post).f==='Hub'),total=totals(hubRows);", "let hubRows=E.hubRows(),total=E.totals(null,null,'hub');"),
  T('H05-name', 'esc(postDefs.find(p=>p.id===r.post).name)', 'esc(r.name)'),
  T('H06-center', '<td>LOG</td>', U`<td>§{esc(r.center||'—')}</td>`),
  T('H07-ledger', "let ledger=allocationLedger(state.period).filter(x=>x.row.scope==='CENTRAL'&&x.p.f==='Hub'),parts=ledger.flatMap(x=>x.parts),attributed=sum(parts,x=>x.amount);", 'let attributed=E.hubAttributed();'),
  T('H08-unallocated', 'eur(total.actual-attributed)', 'eur(E.hubUnallocated())'),
  T('H09-market-base', 'let a=sum(parts.filter(p=>shipmentRows(state.period,m[0]).some(s=>s.ref===p.ref)),p=>p.amount);', 'let a=E.billingEur(m[0]);'),
  T('H10-xaf-cell', U`§{Math.round(a*655.957).toLocaleString('fr-FR')} XAF`, U`§{E.xafCell(m[0])}`),
  T('H11-xaf-head', 'Équivalent XAF (taux démo)', 'Équivalent XAF'),
  // Situation.
  RG('O01-prelude', 'let v=profit(state.period,state.scope),', 'cover=v.fixed?v.contribution/v.fixed*100:null;', 'let v=E.profit(),ss=v.ss,t=E.totals(),pending=E.pending(),cover=E.coverage();'),
  T('O02-closed', "metric('Expéditions réceptionnées',ss.length)", "metric('Expéditions réceptionnées',E.num(v.count))"),
  T('O03-weight', "metric('Poids transporté',sum(ss,x=>x.kg)+' kg')", "metric('Poids transporté',E.unit(v.kg,'kg'))"),
  T('O04-received', "metric('Articles réceptionnés',sum(ss,x=>x.n))", "metric('Articles réceptionnés',E.num(v.n))"),
  T('O05-note', 'Résultat provisoire : hypothèses fictives de remises dans le mois, pas de régularisation réelle.', 'Résultat provisoire : régularisations tardives non incluses.'),
  // Règles.
  T('V01-readonly', 'Paramétrage central · lecture seule dans la maquette', 'Paramétrage central · lecture seule'),
  T('V02-hypothesis', "'Hypothèse démo'", "''"),
  T('V03-nature-note', ' ; la nature affichée reste celle des écritures fictives existantes', ''),
  T('V04-local', 'non modifiable dans la recette locale', 'non modifiable ici'),
  T('V05-nature-head', '<th>Nature (démo)</th>', '<th>Nature</th>'),
  // Calculs de centre restants et mentions de démonstration restantes.
  T('C03-central-share', 'centralShare(state.period,state.scope)', 'E.centralShare()'),
  T('Z01-strip-mention-a', ' (démo)', '', 6),
  T('Z02-strip-mention-b', ' · démo', '', 1),
];

function applyTransforms(code, applied) {
  const count = (s, f) => s.split(f).length - 1;
  for (const t of TRANSFORMS) {
    if (t.start != null) {
      if (count(code, t.start) !== 1) throw new Error('ECO : plage ' + t.id + ' : début ' + count(code, t.start));
      const i = code.indexOf(t.start), j = code.indexOf(t.end, i + t.start.length);
      if (j < 0) throw new Error('ECO : plage ' + t.id + ' : fin absente');
      code = code.slice(0, i) + t.to + code.slice(j + t.end.length);
      applied[t.id] = 1;
    } else {
      const n = count(code, t.from);
      if (n !== t.n) throw new Error('ECO : transformation ' + t.id + ' : ' + n + ' occurrence(s), ' + t.n + ' attendue(s)');
      code = code.split(t.from).join(t.to);
      applied[t.id] = n;
    }
  }
  return code;
}

function extractEcoReference(js, ast) {
  const picked = [];
  for (const sel of STATEMENTS) {
    const hits = ast.program.body.filter(n => { const nm = nameOf(js, n); return sel.startsWith('expr:') ? nm.startsWith(sel) : nm === sel; });
    if (hits.length !== 1) throw new Error('ECO : sélecteur « ' + sel + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  const applied = {};
  const code = applyTransforms(picked.map(p => p.src).join('\n'), applied);
  const leftover = CALC_FUNCTIONS.filter(f => new RegExp('(?<![.\\w$])' + f + '\\(').test(code));
  if (leftover.length) throw new Error('ECO : fonction(s) de calcul de la référence encore appelée(s) : ' + leftover.join(', '));
  if (/\son\w+="|localStorage|indexedDB|QR de test|simulation|\(simulé\)|data\.rows|data\.ships|655\.957|Math\.random|démo|fictif|maquette|DEMO-/i.test(code)) throw new Error('ECO : résidu de prototype : ' + (code.match(/.{40}(on\w+="|localStorage|data\.rows|data\.ships|655\.957|démo|fictif|maquette|DEMO-).{20}/i) || [''])[0]);
  return { code, manifest: { statements: picked.map(p => ({ selector: p.sel, referenceSha256: sha(p.src), length: p.src.length })), transforms: applied } };
}

/** Cadre de page repris de render() : options de périmètre, onglets, accès « règles », contexte, dispatcheur de vues (ancres exactes). */
function extractEcoFrame(js) {
  const once = (a, b) => { const p = js.split(a); if (p.length !== 2) throw new Error('ECO : ancre absente ou ambiguë : ' + a); const r = p[1], i = r.indexOf(b); if (i < 0) throw new Error('ECO : fin absente : ' + b); return r.slice(0, i); };
  const rep = (s, f, t) => { if (s.split(f).length !== 2) throw new Error('ECO : cadre : fragment absent ou ambigu : ' + f); return s.split(f).join(t); };
  const scope = rep(once("document.querySelector('#scope').innerHTML=", ".join('');") + ".join('')", U`'<option value="GROUP">Global · Tous les marchés · EUR</option>'+`, U`(E.scopes.includes('GROUP')?'<option value="GROUP">Global · Tous les marchés · EUR</option>':'')+`);
  const tabs = once("document.querySelector('#tabs').innerHTML=", ";document.querySelector('#extra')");
  const extra = once("document.querySelector('#extra').innerHTML=", ";document.querySelector('#context')");
  const context = rep(once("document.querySelector('#context').innerHTML=", ";document.querySelector('#root')"), "state.tab==='Recette économique'?'Laboratoire séparé · aucun effet sur les données sources':", '');
  const root = rep("state.tab==='Vue d’ensemble'?" + once("document.querySelector('#root').innerHTML=state.tab==='Vue d’ensemble'?", ';bindOperation();'), "state.tab==='Recette économique'?scenarioView():", '');
  return { scope, tabs, extra, context, root, scopeSha256: sha(scope), tabsSha256: sha(tabs), extraSha256: sha(extra), contextSha256: sha(context), rootSha256: sha(root) };
}

module.exports = { extractEcoReference, extractEcoFrame, STATEMENTS, TRANSFORMS, CALC_FUNCTIONS, sha };
