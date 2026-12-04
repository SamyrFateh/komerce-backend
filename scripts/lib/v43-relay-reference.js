/**
 * Extraction du rendu « Réception & tri » / « Remise client » du Comptoir Relais depuis le module Hub EMBARQUÉ de la référence V43 R1 gelée.
 * Statements repris par nom dans l'ordre réel du script (relayPage, chaîne de surcharges v38/v41/v42/v43, relayOrdersPanel), puis transformations
 * BORNÉES (occurrences attendues exactes, build en échec sinon). Le modèle simulé de la maquette (S.boxes, S.units, S.pos, catalogue produit,
 * codes de tri fictifs, session de remise) est remplacé par des lecteurs `E.*` (relay-reader.js, sur INIT._relay) : aucun calcul n'est repris.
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
  'fn:relayPage', 'fn:relayOrdersPanel', 'fn:d8Parts', 'decl:v34Labels', 'decl:v38Labels', 'decl:v38Names', 'fn:v38Strip', 'fn:v38Insert',
  'decl:v38OldRelay', 'expr:relayPage=function(){const html=v38OldRelay();',
  'decl:v41PreviousInsert', 'expr:v38Insert=function(html,states,selector){\n const frag=d8Parts(v41PreviousInsert(',
  'decl:v42HeaderBase', 'expr:v38Insert=function(html,states,selector){\n const frag=d8Parts(v42HeaderBase(',
  'decl:v43BaseRelay,v43BaseAction,v43BaseRender,v43BaseScan', "expr:relayPage=function(){if(!S.relayTab)S.relayTab='desk';",
];
// [identifiant, fragment exact, remplacement, occurrences attendues]. Appliquées dans l'ordre, après les plages.
const TRANSFORMS = [
  ['T01-base-chain', 'v43BaseRelay=relayPage, v43BaseAction=action, v43BaseRender=render, v43BaseScan=relayScan', 'v43BaseRelay=relayPage', 1],
  ['T02-nav', 'd8Parts(v43Nav())', 'd8Parts(E.nav())', 1],
  ['T03-tab-final', "if(!S.relayTab)S.relayTab='desk';if(['tri','pickup'].includes(S.relayTab))", "if(['tri','pickup'].includes(E.tab()))", 1],
  ['T04-other-tabs', "return v43Nav()+({cash:v43Cash,funds:v43Funds,history:v43History,desk:v43Desk}[S.relayTab]||v43Desk)();", "return '';", 1],
  ['T05-tab-v38', "if(S.relayTab==='pickup')return html;const b=box(S.relayActive);const bs=b&&relayScope(b)?[b]:relayBoxes();return v38Insert(html,bs.length?v38Physical(bs,bs.flatMap(boxContents),5):Array(6).fill('future'),'.relay-tabs');",
    "if(E.tab()==='pickup')return html;return v38Insert(html,E.physical(),'.relay-tabs');", 1],
  ['T06-tab-page', "pickup=S.relayTab==='pickup'", "pickup=E.tab()==='pickup'", 1],
  ['T07-boxes', 'const boxes=relayBoxes(),', 'const boxes=E.boxes(),', 1],
  ['T08-active', 'b.id===S.relayActive&&!b.relayDone', 'b.id===E.active()&&!b.relayDone', 1],
  ['T09-box-done', 'box(u.box)?.relayDone', 'u.boxDone', 2],
  ['T10-contents', 'flatMap(boxContents)', 'flatMap(E.boxContents)', 1],
  ['T11-contents-active', 'boxContents(active)', 'E.boxContents(active)', 5],
  ['T12-order', 'relayOrder(u)', 'E.relayOrder(u)', 7],
  ['T13-order-map', 'units.map(relayOrder)', 'units.map(E.relayOrder)', 1],
  ['T14-order-ready', 'ready.map(relayOrder)', 'ready.map(E.relayOrder)', 1],
  ['T15-order-set', 'ready.filter(u=>!u.relayPickup).map(relayOrder)', 'ready.filter(u=>!u.relayPickup).map(E.relayOrder)', 1],
  ['T16-label', 'POSTE RELAIS · KM · AJ01', 'POSTE RELAIS · ${esc(E.label())}', 1],
  ['T17-qr-box', '${qrButton(b.id)}', '${E.qrBox(b.id)}', 1],
  ['T18-qr-unit', '${qrButton(u.id)}', '${E.qrUnit(u)}', 3],
  ['T19-weight', "${Number(b.weight||0).toFixed(2).replace('.',',')} kg", '${E.weight(b)}', 1],
  ['T20-departed', 'boxDeparted(ship(b.ship),b)', 'E.departed(b)', 1],
  ['T21-article', 'article(u.sku)', 'E.article(u)', 3],
  ['T22-sort-hint', '${sortHint(u)}', '${E.sortHint(u)}', 3],
  ['T23-unit-code', 'esc(u.id)', 'esc(E.unitCode(u))', 3],
  ['T24-qr-note', ' Les QR visibles simulent les étiquettes collées.', '', 1],
  ['T25-finish-gesture', "btn('Confirmer le contrôle de cette KOMBOX','relay-finish',active.id,'good',!E.boxContents(active).length||!E.boxContents(active).every(u=>u.relaySorted))", "E.gesture('Confirmer le contrôle de cette KOMBOX')", 1],
  ['T26-open-pickup', "btn('Ouvrir Remise client','relay-tab','pickup','primary')", "btn('Ouvrir Remise client','v43-tab','pickup','primary')", 1],
  ['T27-session', 'p=pickupSession,', 'p=E.session(),', 1],
  ['T28-count', 'units.filter(pickupEligible).length', 'units.filter(E.available).length', 1],
  ['T29-orders', 'expected=S.pos.filter(p=>p.market===\'KM\').flatMap(p=>p.lines).filter(l=>l.order===ref&&l.relay===\'AJ01\').reduce((n,l)=>n+l.qty,0),available=mine.filter(pickupEligible),handed=mine.filter(u=>u.relayPickup),missing=Math.max(0,expected-mine.length);',
    'expected=E.expected(ref),available=mine.filter(E.available),handed=mine.filter(u=>u.relayPickup);', 1],
  ['T30-arrival-tag', "stateTag(missing?'Arrivée partielle':'Arrivée complète',missing?'orange':'green')", 'E.arrival(ref)', 1],
  ['T32-missing-class', '<div class="${missing?\'missing-count\':\'\'}"><strong>${missing}</strong>', '<div><strong>${E.missingLabel(ref)}</strong>', 1],
  ['T33-paid-card', "${expected>0&&handed.length===expected&&!missing?'v34-done':!pickupPaid(ref)?'v34-error':''}", "${E.blocked(ref)?'v34-error':''}", 1],
  ['T34-paid-unit', "!pickupPaid(E.relayOrder(u))?'v34-error':''}", "E.blocked(E.relayOrder(u))?'v34-error':''}", 1],
  ['T35-blocked-note', "${!pickupPaid(ref)?'<p class=\"muted\">Remise bloquée · contacter le responsable</p>':''}", "${E.blocked(ref)?'<p class=\"muted\">Remise bloquée · contacter le responsable</p>':''}", 1],
  ['T36-client-sim', '+pickupClientDemo(orders);}', ';}', 1],
  ['T37-local-note', 'Recette locale : justificatifs fictifs. ', '', 1],
  ['T38-no-box', "'<p>Aucun départ confié.</p>'", 'E.noBoxes()', 1],
  ["T39-active-receipt", "active=received.find(", "active=boxes.find(", 1],
  ["T40-receipt-label", "'✓ Tri confirmé'", "'✓ Réception attestée'", 1],
  ["T41-transfer-label", "Articles transférés automatiquement vers Remise client.", "Articles attestés disponibles selon le serveur de remise.", 1],
];
// Branche de session de remise (plage R01 d'origine, reprise lot C) : transformations BORNÉES appliquées AVANT les autres ; session, articles et compteurs = réponses serveur (E.session, E.sessionUnits, E.scanned), jamais le modèle simulé.
const SESSION = [
  ['S01-units', 'available=pickupUnits(p.ref),refs=[...new Set(available.map(relayOrder))],left=available.length-p.ids.length;', 'available=E.sessionUnits(),refs=E.sessionRefs(),total=E.sessionTotal(),left=E.sessionRemaining();', 1],
  ['S02-missing', "const expected=S.pos.filter(po=>po.market==='KM').flatMap(po=>po.lines).filter(l=>l.relay==='AJ01'&&pickupOwner(l.order)===p.ref).reduce((n,l)=>n+l.qty,0),missing=Math.max(0,expected-units.filter(u=>pickupOwner(relayOrder(u))===p.ref).length);", 'const missing=E.missingLabel(p.ref);', 1],
  ['S03-item-class', "${!pickupPaid(relayOrder(u))?'v34-error':p.ids.includes(u.id)?'v34-done scanned':''}", "${E.blocked(relayOrder(u))?'v34-error':''}", 1],
  ['S04-item-state', "${!pickupPaid(relayOrder(u))?'Remise bloquée · contacter le responsable':p.ids.includes(u.id)?'✓ Scanné pour remise':'À scanner pour remise'}", "${E.blocked(relayOrder(u))?'Remise bloquée · contacter le responsable':'À scanner pour remise'}", 1],
  ['S05-item-order', '<span class="muted">Commande ${esc(relayOrder(u))}</span>', '<span class="muted">Commande ${esc(relayOrder(u))}</span>', 1],
  ['S06-group', 'available.filter(u=>relayOrder(u)===ref)', 'available.filter(u=>relayOrder(u)===ref)', 1],
  ['S07-eyebrow', 'SESSION CLIENT · RELAIS AJ01', 'SESSION CLIENT · ${esc(E.label())}', 1],
  ['S08-clear', "${p.ids.length?btn('Annuler les scans','pickup-clear',p.ref):''}", '', 1],
  ['S09-finish', "${btn('Confirmer la remise · '+p.ids.length+' article(s)','pickup-finish',p.ref,'good',!p.ids.length||p.ids.some(id=>!pickupPaid(relayOrder(unit(id)))))}", "${btn('Confirmer la remise · '+E.scanned()+' article(s)','pickup-finish',p.ref,'good',!E.scanned())}", 1],
  ['S10-count', 'p.ids.length', 'E.scanned()', 4],
  ["S11-credential-help", "Scanner le QR client ou saisir son code secret à six chiffres.", "Scanner le QR client ou saisir son code de retrait à huit caractères.", 1],
  ["S12-credential-input", "<input id=\"pickupCode\" type=\"password\" inputmode=\"numeric\" maxlength=\"6\" autocomplete=\"off\" placeholder=\"Code secret à 6 chiffres\" aria-label=\"Code de retrait\">", "<input id=\"pickupCode\" type=\"password\" inputmode=\"text\" maxlength=\"37\" autocomplete=\"off\" autocapitalize=\"characters\" spellcheck=\"false\" placeholder=\"Code à 8 caractères ou QR\" aria-label=\"Code de retrait\">", 1],
  ["S13-counter", "<strong>${E.scanned()} / ${available.length}</strong>", "<strong>${E.scanned()} / ${total}</strong>", 1],
  ["S14-progress", "available.length?E.scanned()/available.length*100:0", "E.sessionProgress()", 1],
  ["S15-unit-status", "Remise bloquée · contacter le responsable':'À scanner pour remise'}", "Remise bloquée · contacter le responsable':'Suivi individuel non projeté · scanner les articles à remettre'}", 1],
];
const RANGES = [];

function extractRelayReference(js, ast) {
  const picked = [];
  for (const sel of STATEMENTS) {
    const hits = ast.program.body.filter(n => { const nm = nameOf(js, n); return sel.startsWith('expr:') ? nm.startsWith(sel) : nm === sel; });
    if (hits.length !== 1) throw new Error('Relais : sélecteur « ' + sel.slice(0, 60) + ' » : ' + hits.length + ' statements');
    picked.push({ sel, src: js.slice(hits[0].start, hits[0].end) });
  }
  const count = (s, f) => s.split(f).length - 1;
  let code = picked.map(p => p.src).join('\n');
  const applied = {};
  for (const [id, a, b, rep] of RANGES) {
    if (count(code, a) !== 1) throw new Error('Relais : plage ' + id + ' : début ' + count(code, a));
    const i = code.indexOf(a), j = code.indexOf(b, i + a.length);
    if (j < 0) throw new Error('Relais : plage ' + id + ' : fin absente');
    code = code.slice(0, i) + rep + code.slice(j + b.length); applied[id] = 1;
  }
  for (const [id, from, to, expected] of SESSION.concat(TRANSFORMS)) {
    const n = count(code, from);
    if (n !== expected) throw new Error('Relais : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to); applied[id] = n;
  }
  if (/localStorage|indexedDB|QR de test|simulation|\(simulé\)/.test(code)) throw new Error('Relais : résidu de prototype dans le rendu extrait');
  return { code, manifest: { statements: picked.map(p => ({ selector: p.sel.slice(0, 80), referenceSha256: sha(p.src), length: p.src.length })), transforms: applied } };
}
/** Fonctions du modèle simulé de la référence qui ne doivent être ni déclarées ni appelées dans le module servi. */
const NOT_CARRIED = ['relayBoxes', 'boxContents', 'relayOrder', 'relayScope', 'pickupEligible', 'pickupUnits', 'pickupOwner', 'pickupPaid', 'pickupSession', 'sortHint', 'qrSvg', 'v38Physical', 'boxDeparted', 'product', 'S.pos', 'S.boxes', 'S.units'];
module.exports = { extractRelayReference, STATEMENTS, TRANSFORMS, NOT_CARRIED };
