#!/usr/bin/env node
/**
 * @brief Découpe déterministe de la référence V43 R1 gelée en front (public/dashboards/v43/) :
 *   v43-tokens.css (feuille « komerce-design-tokens »), v43.css (les 6 autres blocs <style>, ordre de cascade d'origine),
 *   v43-render.js (statements du script principal repris à l'identique, sélectionnés par nom ; seuls les gestionnaires inline sont
 *   réécrits en data-km-click, la CSP interdisant les attributs on*), (la table de droits de la maquette n'est PLUS reprise : destinations et capacités viennent de GET /api/market-delegation/session/capabilities),
 *   index.html, et hub/ (module Hub embarqué de la référence, décapé par scripts/lib/maquette-hub-strip.js ; adaptateur V42 repris à l'identique).
 * Aucune donnée de démonstration n'est reprise : seed, acteur fictif, reset, stockage local, succès simulés restent hors du front.
 * Idempotent : deux exécutions donnent des sorties identiques octet pour octet ; `V43_OUT` redirige la sortie (tests).
 * Chaque sélecteur doit correspondre à exactement un statement, sinon le build échoue.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = process.env.V43_OUT || path.join(ROOT, 'public', 'dashboards', 'v43');
const V42 = path.join(ROOT, 'public', 'dashboards', 'v42');
const SRC_SHA256 = '0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98';

const html = fs.readFileSync(SRC, 'utf8');
const sha = require('crypto').createHash('sha256').update(html).digest('hex');
if (sha !== SRC_SHA256) throw new Error('référence V43 R1 modifiée : ' + sha);

// ---- CSS : les 7 blocs <style> précédant le script principal, ordre de cascade préservé -------------------------------------------
const scriptStart = html.indexOf('</style><script>') + '</style>'.length;
const head = html.slice(0, scriptStart);
const styles = [...head.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)];
if (styles.length !== 7 || !/id="komerce-design-tokens"/.test(styles[0][1])) throw new Error('structure CSS inattendue : ' + styles.length + ' blocs');
const compactSource = name => fs.readFileSync(path.join(__dirname, 'v43-front', name), 'utf8');
const tokensCss = styles[0][2] + compactSource('compact-tokens.css');
const css = styles.slice(1).map(m => m[2]).join('\n');

// ---- Shell : markup de l'en-tête, du nav, de main et du tiroir, sans sélecteur d'acteur ni mention « simulé » -------------------------
const bodyFrom = html.indexOf('<header>');
let shell = html.slice(bodyFrom, html.indexOf('<style>', bodyFrom));
function repShell(from, to, label) { const b = shell; shell = shell.split(from).join(to); if (shell === b) throw new Error('cible shell introuvable : ' + label); }
repShell('<span class="brand">komerce<b>.</b></span><span class="tag">BACK-OFFICE · MAQUETTE INTÉGRÉE</span>',
  '<img class="km-brand" src="/images/Logo_Komerce_white.png" alt="Komerce"><div id="km-global-navigation"></div>', 'identité et navigation');
repShell('<span class="profile">Profil simulé</span><select id="role"></select>', '<span class="profile" id="session-label"></span>', 'acteur');
repShell('onclick="changePage(\'action\')"', 'data-km-click="changePage(\'action\')"', 'raccourci');
if (/id="role"|simulé|MAQUETTE|onclick=/.test(shell)) throw new Error('résidu de prototype dans le shell');

// ---- JS : sélection par nom de statements du script principal --------------------------------------------------------------------
const js = html.slice(scriptStart + '<script>'.length, html.lastIndexOf('</script>'));
const ast = parse(js, { sourceType: 'script' });
const nameOf = n => {
  if (n.type === 'FunctionDeclaration') return 'fn:' + n.id.name;
  if (n.type === 'VariableDeclaration') return 'decl:' + n.declarations.map(d => d.id.name).join(',');
  return 'expr:' + js.slice(n.start, n.end);
};
// Repris à l'identique. `decl:`/`fn:` = nom exact ; `expr:` = début exact du statement.
const KEEP = [
  'decl:pages', 'decl:$', 'decl:esc', 'fn:closeDrawer', 'fn:panel', 'fn:link', 'fn:tabs', 'fn:changePage', 'fn:chooseTab',
  'decl:missions', 'fn:missionStrip',
  'decl:trail,record,recordTab,listQuery,selectedIndex,rowsCurrent,colsCurrent,mockNotice', 'fn:snapshot', 'fn:restore', 'fn:back', 'fn:forwardPage',
  "expr:changePage=function(k){if(k===page&&!record){closeDrawer();return;}forwardPage(k);};", "expr:chooseTab=function(k){tab=k;listQuery='';selectedIndex=-1;render();};",
  'fn:originLabel', 'fn:navReturn',
  'expr:pages.action[1]=', 'expr:pages.ops[1]=', 'expr:pages.purchase[1]=', 'expr:pages.relay[1]=', 'expr:pages.hub[1]=', 'expr:pages.markets[0]=', 'expr:pages.communications=',
  'decl:kmDomains', 'decl:kmLabel', 'fn:kmNavAllowed', 'fn:kmNavLabel', 'fn:kmNavGroups', 'fn:kmDomainOf', 'fn:kmOpenDomain', 'fn:kmNavRender',
  "expr:kmDomains.find(d=>d[0]==='records')[2].push('communications');", 'expr:kmLabel.communications=',
];
const taken = new Map();
for (const sel of KEEP) {
  const hits = ast.program.body.filter(n => { const nm = nameOf(n); return sel.startsWith('expr:') ? nm.startsWith(sel) : nm === sel; });
  if (hits.length !== 1) throw new Error('sélecteur « ' + sel + ' » : ' + hits.length + ' statements');
  taken.set(hits[0], sel);
}
let kept = ast.program.body.filter(n => taken.has(n)).map(n => js.slice(n.start, n.end)).join('\n');
// Les gestionnaires inline sont interdits par la CSP (script-src-attr 'none') : réécrits en attribut de données, relayés par l'épilogue.
kept = kept.split(' onclick="').join(' data-km-click="');
kept = kept.replace('<span class="muted">Marché, période, onglet, recherche et position conservés.</span>', '');
const lockedMenu = "if(['users','providers','settings'].includes(k)&&role!=='admin')return false;";
if (kept.split(lockedMenu).length !== 2) throw new Error('garde de navigation A3 introuvable');
kept = kept.replace(lockedMenu, '');
if (/\son\w+="/.test(kept)) throw new Error('gestionnaire inline résiduel');

const prelude = fs.readFileSync(path.join(__dirname, 'v43-front', 'shell-prelude.js'), 'utf8');
const epilogue = fs.readFileSync(path.join(__dirname, 'v43-front', 'shell-epilogue.js'), 'utf8');
const render = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1. Ne pas éditer à la main. */\n'
  + 'window.V43Render=function(INIT){\n' + prelude + '\n' + kept + '\n' + epilogue + '\n};\n';

const page = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Back-office V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body>'
  + shell + '<script src="/dashboards/v43/v43-data.js"></script>'
  + '<script src="/dashboards/v43/v43-render.js"></script><script src="/dashboards/v43/v43-boot.js"></script></body></html>\n';

// ---- Hub : module Hub EMBARQUÉ dans la référence V43 (Hub, Comptoir Relais, garde cash), décapé par le même outil que V42 ---------------
// L'adaptateur V42 est repris octet pour octet (une seule source) ; hub-adapter.js n'ajoute que le contexte d'affichage.
const { stripHubPrototype } = require('./lib/maquette-hub-strip');
const embedded = /const integratedHubHtml="([^"]+)"/.exec(html);
if (!embedded) throw new Error('module Hub embarqué introuvable dans la référence');
const hub = stripHubPrototype(Buffer.from(embedded[1], 'base64').toString('utf8'), { v43: true });
const hubBody = hub.body.replace('Référentiel fictif de recette · partenaires compatibles avec ce marché et ce rail', 'Partenaires de transport : Non projeté').replace(/<header>[\s\S]*?<\/header>/, '').replace(/<section id="resetPanel"[\s\S]*?<\/section>/, '');
if (/<header|resetPanel|id="actor"/.test(hubBody)) throw new Error('prototype résiduel dans le corps du Hub');
const { pruneHub } = require('./lib/v43-hub-prune');
const hubUnpruned = 'window.V43HubRender=function(INIT){\n' + hub.js + '\n};\n';
// CSP scriptSrcAttr 'none' : les gestionnaires inline de la référence sont bloqués par le navigateur ; ils deviennent une délégation.
const hubDelegation = `document.addEventListener('change', e => {
  const el = e.target, kind = el.dataset && el.dataset.v43Change, at = id => document.getElementById(id);
  if (kind === 'terms') { at('v15DueWrap').hidden = el.value !== 'deferred'; if (el.value !== 'deferred') at('v15PaymentDue').value = ''; }
  if (kind === 'mismatch') { at('v15Qty').value = el.checked ? 'different' : 'all'; at('v23MismatchNote').hidden = !el.checked; }
  if (kind === 'method') { at('v24Remote').hidden = el.value === 'direct'; at('v24Direct').hidden = el.value !== 'direct'; }
});
`;
const hubDelegated = [['v15DueWrap', 'terms', 1], ['v23Mismatch', 'mismatch', 1], ['v24Remote', 'method', 2]]
  .reduce((js, [marker, name, count]) => {
    const found = js.match(new RegExp(` onchange="[^"]*${marker}[^"]*"`, 'g')) || [];
    if (found.length !== count) throw new Error('gestionnaire Hub inattendu : ' + marker + ' x' + found.length);
    return found.reduce((out, handler) => out.replace(handler, ` data-v43-change="${name}"`), js);
  }, hubUnpruned).replace(/\n\};\n$/, () => '\n' + hubDelegation + '};\n');
const hubPruned = pruneHub(hubDelegated);
const hubJs = "'use strict';\n/* Généré par scripts/v43-front-build.js depuis le module Hub embarqué de la référence V43 R1, élagué des mutations et persistances locales (scripts/lib/v43-hub-prune.js, hub/provenance.json). Ne pas éditer à la main. */\n" + hubPruned.code;
const hubPageBase = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Hub V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/hub/hub.css"></head><body>' + hubBody
  + '<script src="/dashboards/v43/hub/v42-adapter.js"></script><script src="/dashboards/v43/hub/hub-adapter.js"></script>'
  + '<script src="/dashboards/v43/hub/hub-render.js"></script><script src="/dashboards/v43/hub/hub-boot.js"></script></body></html>\n';

// ---- Comptoir Relais : même rendu (module embarqué), adaptateur de lectures dédié ; page et amorçage propres, rien de dupliqué côté rendu. ----
const relayPage = hubPageBase.replace('<title>Komerce — Hub V43</title>', '<title>Komerce — Comptoir Relais V43</title>')
  .replace('<script src="/dashboards/v43/hub/v42-adapter.js"></script><script src="/dashboards/v43/hub/hub-adapter.js"></script>', '<div id="other-actions"></div><script src="/dashboards/v43/relay/relay-views.js"></script><script src="/dashboards/v43/relay/relay-reader.js"></script><script src="/dashboards/v43/relay/relay-writer.js"></script><script src="/dashboards/v43/relay/relay-session.js"></script><script src="/dashboards/v43/relay/relay-reference.js"></script><script src="/dashboards/v43/relay/relay-adapter.js"></script><script src="/dashboards/v43/relay/relay-supervision.js"></script>')
  .replace('<script src="/dashboards/v43/hub/hub-boot.js"></script>', '<script src="/dashboards/v43/relay/relay-boot.js"></script>');
if (relayPage.includes('hub-adapter') || relayPage.includes('hub-boot')) throw new Error('page relais : scripts du Hub résiduels');
// Hub : gestes d'écriture (lot C) sous « Autres actions », hors #app.
const hubPage = hubPageBase.replace('<script src="/dashboards/v43/hub/hub-adapter.js"></script>', '<div id="other-actions"></div><script src="/dashboards/v43/hub/hub-adapter.js"></script><script src="/dashboards/v43/hub/hub-views.js"></script><script src="/dashboards/v43/hub/hub-writer.js"></script><script src="/dashboards/v43/hub/hub-gestures.js"></script>');
if (!hubPage.includes('hub-gestures.js') || !hubPage.includes('hub-writer.js')) throw new Error('page hub : gestes non montés');

// ---- Prix & économie (ECO V13) : feuilles de style et squelette de la référence ECO V13 embarquée (décodés), rendu et lectures propres à V43 : aucun calcul. ----
const ecoEmbedded = /const integratedEcoHtml="([A-Za-z0-9+/=]+)"/.exec(html);
if (!ecoEmbedded) throw new Error('module ECO V13 embarqué introuvable dans la référence');
const ecoSrc = Buffer.from(ecoEmbedded[1], 'base64').toString('utf8');
const ecoCss = [...ecoSrc.slice(0, ecoSrc.indexOf('<main>')).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
let ecoBody = ecoSrc.slice(ecoSrc.indexOf('<main>'), ecoSrc.indexOf('<script>', ecoSrc.indexOf('<main>')));
for (const [from, to] of [['Données fictives · aucun accès au backend', 'Lecture serveur · ECO V13 · aucune valeur calculée ici']]) { if (!ecoBody.includes(from)) throw new Error('cible ECO introuvable : ' + from); ecoBody = ecoBody.split(from).join(to); }
if (/Mode démonstration|Réinitialiser|fictives|<script|localStorage/.test(ecoBody)) throw new Error('prototype résiduel dans le corps ECO');
const ecoPage = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Prix &amp; économie V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/eco/eco.css"></head><body>' + ecoBody + '<div id="other-actions"></div>'
  + '<script src="/dashboards/v43/eco/eco-adapter.js"></script><script src="/dashboards/v43/eco/eco-reader.js"></script><script src="/dashboards/v43/eco/eco-reference.js"></script><script src="/dashboards/v43/eco/eco-views.js"></script><script src="/dashboards/v43/eco/eco-pricing-actions.js"></script><script src="/dashboards/v43/eco/eco-boot.js"></script></body></html>\n';

const { extractComponents } = require('./lib/v43-reference-components');
const components = extractComponents(js, ast);

// Couverture de la migration : la liste des destinations de la référence et celle
// de l'autorité serveur doivent correspondre exactement au registre de suivi.
// Registre de chantier uniquement : ne décide ni de l'affichage ni des droits.
const coverage = require('./v43-front/reference-coverage.json');
const { DESTINATION_ORDER } = require('../services/session-capabilities-service');
const domainNode = [...taken.keys()].find(n => taken.get(n) === 'decl:kmDomains');
const domainLiteral = domainNode && domainNode.declarations[0].init;
if (!domainLiteral || domainLiteral.type !== 'ArrayExpression') throw new Error('domaines V43 inattendus');
const referenceDestinations = domainLiteral.elements.flatMap(n => {
  if (n.type !== 'ArrayExpression' || n.elements[2]?.type !== 'ArrayExpression') throw new Error('domaine V43 inattendu');
  return n.elements[2].elements.map(x => { if (x.type !== 'StringLiteral') throw new Error('destination V43 inattendue'); return x.value; });
});
// L'ajout Communications est lui-même un statement de la référence, sélectionné par KEEP.
if (![...taken.values()].includes("expr:kmDomains.find(d=>d[0]==='records')[2].push('communications');")) throw new Error('destination communications absente');
referenceDestinations.push('communications');
const sameKeys = (a,b) => a.length === b.length && new Set(a).size === a.length && [...a].sort().join('|') === [...b].sort().join('|');
if (!sameKeys(referenceDestinations, DESTINATION_ORDER) || !sameKeys(referenceDestinations, Object.keys(coverage))) throw new Error('couverture V43 incomplète ou divergente');
for (const [id, row] of Object.entries(coverage)) {
  if (!['extracted','hybrid','pending'].includes(row.render) || !['connected','connected_with_gaps','pending'].includes(row.read) || !row.lot) throw new Error('statut de couverture V43 invalide : ' + id);
}
// ---- Finance & comptabilité : page propre (tokens + feuille du shell V43), rendu et lectures propres à V43 : aucun calcul. ----
const financePage = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Finance &amp; comptabilité V43</title>'
  + '<link rel="stylesheet" href="/css/refund-desk.css"><link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><div id="other-actions"></div>'
  + '<script src="/dashboards/v43/v43-components.js"></script><script src="/dashboards/v43/v43-assistant.js"></script><script src="/dashboards/v43/finance/finance-adapter.js"></script><script src="/dashboards/v43/finance/finance-reference.js"></script><script src="/dashboards/v43/finance/finance-views.js"></script><script src="/dashboards/v43/finance/finance-invoice-actions.js"></script><script src="/dashboards/v43/finance/market-settlement-actions.js"></script><script src="/dashboards/v43/finance/custody-reversal-actions.js"></script><script src="/dashboards/v43/finance/cash-policy-actions.js"></script><script src="/js/refund-desk.js"></script><script src="/dashboards/v43/finance/finance-boot.js"></script></body></html>\n';

// ---- Finance : rendu extrait de la référence (statements repris par nom + transformations bornées, manifeste de provenance). ----
const { extractFinanceReference, extractFinanceFrame } = require('./lib/v43-finance-reference');
const finRef = extractFinanceReference(js, ast);
const finFrame = extractFinanceFrame(js);
const pagesNode = [...taken.keys()].find(n => taken.get(n) === 'decl:pages').declarations[0].init;
const cashProp = pagesNode.properties.find(p => (p.key.name || p.key.value) === 'cash');
const cashPage = cashProp.value.elements.map(e => e.value);
if (cashPage.length !== 2) throw new Error('page cash de la référence inattendue');
const financeReferenceJs = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */\n'
  + '(function(root){\n\'use strict\';\nroot.V43FinanceReference=function(E){\n'
  + 'let role=E.role,market=E.market,tab=E.tab,page=\'cash\',period=E.period,drill=null;\n'
  + 'const rights=E.rights,markets=E.markets,visibleMarkets=()=>E.visible,isMarketRole=()=>false,scopeName=()=>E.scopeLabel(),contextKey=()=>\'\',statusFor=()=>\'\',refundRequests=[];\n'
  + 'const pages={cash:' + JSON.stringify(cashPage) + '};\nconst metrics={cash:E.metric};\n'
  + finRef.code + '\n'
  + 'if(E.kpiVisible===false)cards=()=>\'\';\n'
  + 'const ctxActions=()=>{let actions=[];' + finFrame.context + 'return actions;};\n'
  + 'return {tab:()=>tab,heading:()=>`' + finFrame.heading + '`,context:()=>{const actions=ctxActions();return actions.length?\'<div class="km-context-links">\'+(' + finFrame.items + ')+\'</div>\':\'\';},kpi:()=>cards([\'cash\']),body:()=>financeV4()};\n};\n})(typeof window!==\'undefined\'?window:globalThis);\n';
if (/\son\w+="|localStorage/.test(financeReferenceJs)) throw new Error('finance-reference : résidu');
const financeBodies = /const options=\[([^\]]*)\]/.exec(finRef.code)[1].split(',').map(x => x.trim().slice(1, -1));
const financeProvenance = JSON.stringify({ bodies: financeBodies, reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: 'cash', statements: finRef.manifest.statements, transforms: finRef.manifest.transforms, frame: { headingSha256: finFrame.headingSha256, contextSha256: finFrame.contextSha256, itemsSha256: finFrame.itemsSha256 }, generatedSha256: require('crypto').createHash('sha256').update(financeReferenceJs).digest('hex') }, null, 1) + '\n';

// ---- Prix & économie : fonctions de RENDU du moteur ECO embarqué (statements repris par nom + transformations bornées) ; fonctions de CALCUL remplacées par les lecteurs E (adaptateur V13). ----
const { extractEcoReference, extractEcoFrame, CALC_FUNCTIONS: ECO_CALC } = require('./lib/v43-eco-reference');
const ecoJs = ecoSrc.slice(ecoSrc.indexOf('<script>', ecoSrc.indexOf('<main>')) + '<script>'.length, ecoSrc.lastIndexOf('</script>'));
const ecoAst = parse(ecoJs, { sourceType: 'script' });
const ecoRef = extractEcoReference(ecoJs, ecoAst);
const ecoFrame = extractEcoFrame(ecoJs);
const ecoReferenceJs = '/* Généré par scripts/v43-front-build.js depuis le moteur ECO embarqué de la référence gelée V43 R1 (rendu repris par nom, calcul remplacé par E : voir provenance.json). Ne pas éditer à la main. */\n'
  + '(function(root){\'use strict\';\nroot.V43EcoReference=function(E){\n'
  + 'const state=E.state,profile=E.profile,money=E.money,eur=E.eur,RULE_VERSION=E.ruleVersion,ruleDefs=E.ruleDefs;\n'
  + ecoRef.code + '\n'
  + 'return {scope:()=>(' + ecoFrame.scope + '),tabs:()=>(' + ecoFrame.tabs + '),extra:()=>(' + ecoFrame.extra + '),context:()=>(' + ecoFrame.context + '),root:()=>(' + ecoFrame.root + ')};\n};\n})(typeof window!==\'undefined\'?window:globalThis);\n';
if (/\son\w+="|localStorage/.test(ecoReferenceJs)) throw new Error('eco-reference : résidu');
const ecoProvenance = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: 'eco', embedded: 'integratedEcoHtml',
  embeddedEcoSha256: require('crypto').createHash('sha256').update(ecoSrc).digest('hex'), bodies: ['Vue d’ensemble', 'Centres de coûts', 'Activité', 'Rentabilité', 'Refacturation marchés', 'Activité du Hub', 'Règles d’imputation'],
  statements: ecoRef.manifest.statements, transforms: ecoRef.manifest.transforms, calcFunctionsNotCarried: ECO_CALC,
  frame: { scopeSha256: ecoFrame.scopeSha256, tabsSha256: ecoFrame.tabsSha256, extraSha256: ecoFrame.extraSha256, contextSha256: ecoFrame.contextSha256, rootSha256: ecoFrame.rootSha256 },
  generatedSha256: require('crypto').createHash('sha256').update(ecoReferenceJs).digest('hex') }, null, 1) + '\n';
const sha256 = x => require('crypto').createHash('sha256').update(x).digest('hex');
const { extractRelayReference, NOT_CARRIED: RELAY_NOT_CARRIED } = require('./lib/v43-relay-reference');
const hubRawJs = Buffer.from(embedded[1], 'base64').toString('utf8');
const hubRawScript = hubRawJs.slice(hubRawJs.indexOf('<script>') + 8, hubRawJs.lastIndexOf('</script>'));
const relayRef = extractRelayReference(hubRawScript, parse(hubRawScript, { sourceType: 'script' }));
const relayReferenceJs = '/* Généré par scripts/v43-front-build.js depuis le module Hub embarqué de la référence gelée V43 R1 (rendu Réception & tri / Remise repris par nom, modèle de la maquette remplacé par E : voir provenance.json). Ne pas éditer. */\n'
  + "(function (root) {\n'use strict';\nroot.V43RelayReference = function (E) {\nconst esc = E.esc, btn = E.btn, stateTag = E.stateTag;\n" + relayRef.code + '\nreturn { page: () => relayPage() };\n};\n})(typeof window !== \'undefined\' ? window : globalThis);\n';
if (/\son\w+="|localStorage/.test(relayReferenceJs)) throw new Error('relay-reference : résidu');
const relayProvenance = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: 'relay', status: 'extracted', embedded: 'integratedHubHtml',
  embeddedHubSha256: sha256(hubRawJs), bodies: ['Réception & tri', 'Remise client'], statements: relayRef.manifest.statements, transforms: relayRef.manifest.transforms, notCarried: RELAY_NOT_CARRIED,
  engine: { strippedBodySha256: sha256(hub.body), strippedJsSha256: sha256(hub.js), hubRenderSha256: sha256(hubJs), hubCssSha256: sha256(hub.css) },
  consumption: { page: 'relay/index.html', scripts: ['/dashboards/v43/hub/hub-render.js', '/dashboards/v43/relay/relay-reference.js', '/dashboards/v43/relay/relay-boot.js'], rendersWith: 'V43HubRender + V43RelayReference' },
  handWritten: ['relay-views.js : « Autres actions » (consultation de scan, détail V35) hors maquette ; relay-reader.js : lecteurs E (aucun corps de page)'],
  generatedSha256: sha256(relayReferenceJs) }, null, 1) + '\n';
// ---- Supervision des opérations : rendu extrait de la référence (statements par nom + transformations bornées) ; modèle simulé remplacé par E (ops-reader.js). ----
const { extractOpsReference, extractOpsPage, NOT_CARRIED: OPS_NOT_CARRIED } = require('./lib/v43-ops-reference');
const opsRef = extractOpsReference(js, ast);
const opsPageInfo = extractOpsPage(js, ast, finFrame.heading);
const opsReferenceJs = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */\n'
  + "(function(root){\n'use strict';\nroot.V43OpsReference=function(E){\n"
  + "let role=E.role,market=E.market,page='ops',period=E.period,drill=null;\n"
  + "const rights=E.rights,visibleMarkets=()=>E.visible,scopeName=()=>E.scopeLabel(),contextKey=()=>'';\n"
  + 'const pages={ops:' + JSON.stringify([opsPageInfo.title, opsPageInfo.sub]) + '};\nconst metrics={' + opsRef.metrics + '};\n'
  + opsRef.code + '\n'
  + 'return {heading:()=>`' + finFrame.heading + '`,body:()=>opsV4(),select:(p,h)=>{opsFilter52={phase:p||null,health:h||null};},phases:()=>phase52};\n};\n})(typeof window!==\'undefined\'?window:globalThis);\n';
if (/\son\w+="|localStorage/.test(opsReferenceJs)) throw new Error('ops-reference : résidu');
const opsProvenance = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: 'ops', status: 'extracted',
  bodies: ['Supervision des opérations'], statements: opsRef.manifest.statements, transforms: opsRef.manifest.transforms, metricsSha256: opsRef.manifest.metricsSha256, notCarried: OPS_NOT_CARRIED,
  frame: { headingSha256: opsPageInfo.headingSha256 },
  consumption: { page: 'ops/index.html', scripts: ['/dashboards/v43/ops/ops-reference.js', '/dashboards/v43/ops/ops-views.js', '/dashboards/v43/ops/ops-boot.js'], rendersWith: 'V43OpsReference' },
  handWritten: ['ops-reader.js : lecteurs E (aucun corps de page)', 'ops-views.js : refus, sélecteur de marché, état du détail'],
  generatedSha256: sha256(opsReferenceJs) }, null, 1) + '\n';
const opsPage = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Supervision des opérations V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><div id="other-actions"></div>'
  + '<script src="/dashboards/v43/ops/ops-adapter.js"></script><script src="/dashboards/v43/ops/ops-reader.js"></script><script src="/dashboards/v43/ops/ops-reference.js"></script><script src="/dashboards/v43/ops/ops-views.js"></script><script src="/dashboards/v43/ops/ops-boot.js"></script></body></html>\n';
// ---- Alertes & exceptions : corps `exContent` extrait ; modèle simulé (exceptions, owners, scopeEx) remplacé par E (action-reader.js). ----
const { extractActionReference, extractActionPage, NOT_CARRIED: ACTION_NOT_CARRIED } = require('./lib/v43-action-reference');
const actionRef = extractActionReference(js, ast);
const actionPageInfo = extractActionPage(js, ast, finFrame.heading);
const actionReferenceJs = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */\n'
  + "(function(root){\n'use strict';\nroot.V43ActionReference=function(E){\n"
  + "let role=E.role,market=E.market,page='action',period=E.period,tab=E.tab||'';\n"
  + 'const scopeName=()=>E.scopeLabel();\n'
  + 'const pages={action:' + JSON.stringify([actionPageInfo.title, actionPageInfo.sub]) + '};\n'
  + actionRef.code + '\n'
  + 'return {heading:()=>`' + finFrame.heading + '`,body:()=>exContent(),tab:()=>tab};\n};\n})(typeof window!==\'undefined\'?window:globalThis);\n';
if (/\son\w+="|localStorage/.test(actionReferenceJs)) throw new Error('action-reference : résidu');
const actionProvenance = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: 'action', status: 'extracted',
  bodies: ['Alertes & exceptions'], statements: actionRef.manifest.statements, transforms: actionRef.manifest.transforms, notCarried: ACTION_NOT_CARRIED,
  frame: { headingSha256: actionPageInfo.headingSha256 },
  consumption: { page: 'action/index.html', scripts: ['/dashboards/v43/action/action-reference.js', '/dashboards/v43/action/action-views.js', '/dashboards/v43/action/action-boot.js'], rendersWith: 'V43ActionReference' },
  handWritten: ['action-reader.js : lecteurs E (aucun corps de page)', 'action-views.js : refus, sélecteur de marché, Autres actions'],
  generatedSha256: sha256(actionReferenceJs) }, null, 1) + '\n';
const actionPage = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Alertes & exceptions V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><div id="other-actions"></div>'
  + ['adapter', 'reader', 'reference', 'views', 'boot'].map(f => '<script src="/dashboards/v43/action/action-' + f + '.js"></script>').join('') + '</body></html>\n';
// ---- Expéditions & douane : corps final de la maquette (shippingV4 = lot4ReadOnly('shipping')) extrait ; modèle simulé remplacé par E (shipping-reader.js). ----
const { extractShippingReference, extractShippingPage, NOT_CARRIED: SHIPPING_NOT_CARRIED } = require('./lib/v43-shipping-reference');
const shipRef = extractShippingReference(js, ast);
const shipPageInfo = extractShippingPage(js, ast, finFrame.heading);
const shippingReferenceJs = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */\n'
  + "(function(root){\n'use strict';\nroot.V43ShippingReference=function(E){\n"
  + "let role=E.role,market=E.market,page='shipping',period=E.period,tab=E.tab||'';\n"
  + "const rights=E.rights,visibleMarkets=()=>E.visible,scopeName=()=>E.scopeLabel(),contextKey=()=>'';\n"
  + 'const pages={shipping:' + JSON.stringify([shipPageInfo.title, shipPageInfo.sub]) + '};\n'
  + shipRef.code + '\n'
  + 'return {heading:()=>`' + finFrame.heading + '`,body:()=>lot4ReadOnly(\'shipping\'),tab:()=>tab};\n};\n})(typeof window!==\'undefined\'?window:globalThis);\n';
if (/\son\w+="|localStorage/.test(shippingReferenceJs)) throw new Error('shipping-reference : résidu');
const shippingProvenance = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: 'shipping', status: 'extracted',
  bodies: ['Expéditions & douane'], statements: shipRef.manifest.statements, transforms: shipRef.manifest.transforms, notCarried: SHIPPING_NOT_CARRIED,
  frame: { headingSha256: shipPageInfo.headingSha256 },
  consumption: { page: 'shipping/index.html', scripts: ['/dashboards/v43/shipping/shipping-reference.js', '/dashboards/v43/shipping/shipping-views.js', '/dashboards/v43/shipping/shipping-boot.js'], rendersWith: 'V43ShippingReference' },
  handWritten: ['shipping-reader.js : lecteurs E (aucun corps de page)', 'shipping-views.js : refus, sélecteur de marché, Autres actions'],
  generatedSha256: sha256(shippingReferenceJs) }, null, 1) + '\n';
const shippingPage = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Expéditions & douane V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><div id="other-actions"></div>'
  + '<script src="/dashboards/v43/shipping/shipping-adapter.js"></script><script src="/dashboards/v43/shipping/shipping-reader.js"></script><script src="/dashboards/v43/shipping/shipping-writer.js"></script><script src="/dashboards/v43/shipping/shipping-reference.js"></script><script src="/dashboards/v43/shipping/shipping-views.js"></script><script src="/dashboards/v43/shipping/shipping-boot.js"></script></body></html>\n';
// ---- Pilotage et Commerce : corps `pilotV4` / `commerceV4` extraits ; modèle simulé remplacé par E (pilot-reader.js, commerce-reader.js). ----
const kpiModules = {};
for (const [id, Name, title, fn] of [['pilot', 'Pilot', 'Pilotage', 'pilotV4'], ['commerce', 'Commerce', 'Commerce', 'commerceV4']]) {
  const lib = require('./lib/v43-' + id + '-reference');
  const ref = lib['extract' + Name + 'Reference'](js, ast), pageInfo = lib['extract' + Name + 'Page'](js, ast, finFrame.heading);
  const refJs = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */\n'
    + "(function(root){\n'use strict';\nroot.V43" + Name + "Reference=function(E){\n"
    + "let role=E.role,market=E.market,page='" + id + "',period=E.period,drill=null;\n"
    + "const rights=E.rights,visibleMarkets=()=>E.visible,scopeName=()=>E.scopeLabel(),contextKey=()=>'';\n"
    + 'const pages={' + id + ':' + JSON.stringify([pageInfo.title, pageInfo.sub]) + '};\nconst metrics={' + ref.metrics + '};\n'
    + ref.code + '\n'
    + 'return {heading:()=>`' + finFrame.heading + '`,body:()=>' + fn + '()};\n};\n})(typeof window!==\'undefined\'?window:globalThis);\n';
if (/\son\w+="|localStorage/.test(refJs)) throw new Error(id + '-reference : résidu');
  const prov = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', referenceSha256: SRC_SHA256, destination: id, status: 'extracted',
    bodies: [title], statements: ref.manifest.statements, transforms: ref.manifest.transforms, metricsSha256: ref.manifest.metricsSha256, notCarried: lib.NOT_CARRIED,
    frame: { headingSha256: pageInfo.headingSha256 },
    consumption: { page: id + '/index.html', scripts: ['/dashboards/v43/' + id + '/' + id + '-reference.js', '/dashboards/v43/' + id + '/' + id + '-views.js', '/dashboards/v43/' + id + '/' + id + '-boot.js'], rendersWith: 'V43' + Name + 'Reference' },
    handWritten: [id + '-reader.js : lecteurs E (aucun corps de page)', id + '-views.js : refus, sélecteurs de marché et de période, Autres actions'],
    generatedSha256: sha256(refJs) }, null, 1) + '\n';
  const pg = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — ' + title + ' V43</title>'
    + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><div id="other-actions"></div>'
    + '<script src="/dashboards/v43/kpi-money.js"></script>'
    + ['adapter', 'reader', 'reference', 'views', 'boot'].map(f => '<script src="/dashboards/v43/' + id + '/' + id + '-' + f + '.js"></script>').join('') + '</body></html>\n';
  kpiModules[id] = { [id + '/provenance.json']: prov, [id + '/' + id + '-reference.js']: refJs, [id + '/index.html']: pg };
}
const hubProvenance = JSON.stringify({ reference: 'Komerce_V43_R1_centre_documents_notifications.html', destination: 'hub', status: 'extracted', pruning: hubPruned.manifest, hubRenderSha256: sha256(hubJs), note: 'moteur servi = actions de lecture seule ; gestes = hub-writer.js (W.*), formulaires hub-views.js' }, null, 1) + '\n';
const writes = { 'hub/provenance.json': hubProvenance, 'action/provenance.json': actionProvenance, 'action/action-reference.js': actionReferenceJs, 'action/index.html': actionPage, ...kpiModules.pilot, ...kpiModules.commerce, 'shipping/provenance.json': shippingProvenance, 'shipping/shipping-reference.js': shippingReferenceJs, 'shipping/index.html': shippingPage, 'ops/provenance.json': opsProvenance, 'ops/ops-reference.js': opsReferenceJs, 'ops/index.html': opsPage, 'relay/provenance.json': relayProvenance, 'relay/relay-reference.js': relayReferenceJs, 'finance/finance-reference.js': financeReferenceJs, 'finance/provenance.json': financeProvenance, 'v43-tokens.css': tokensCss, 'v43.css': css, 'v43-render.js': render, 'v43-components.js': components, 'index.html': page, 'hub/index.html': hubPage, 'hub/hub.css': hub.css, 'hub/hub-render.js': hubJs, 'relay/index.html': relayPage, 'eco/index.html': ecoPage, 'eco/eco.css': ecoCss, 'eco/eco-reference.js': ecoReferenceJs, 'eco/provenance.json': ecoProvenance, 'finance/index.html': financePage };
writes['hub/v42-adapter.js'] = fs.readFileSync(path.join(V42, 'v42-adapter.js'));
for (const f of ['hub-adapter.js', 'hub-boot.js', 'hub-views.js', 'hub-writer.js', 'hub-gestures.js']) writes['hub/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
for (const f of ['relay-adapter.js', 'relay-reader.js', 'relay-writer.js', 'relay-session.js', 'relay-views.js', 'relay-supervision.js', 'relay-boot.js']) writes['relay/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
for (const f of ['finance-adapter.js', 'finance-views.js', 'finance-invoice-actions.js', 'market-settlement-actions.js', 'custody-reversal-actions.js', 'cash-policy-actions.js', 'finance-boot.js']) writes['finance/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
for (const f of ['shipping-adapter.js', 'shipping-reader.js', 'shipping-writer.js', 'shipping-views.js', 'shipping-boot.js']) writes['shipping/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
writes['komerce-palette.css'] = writes['../canonical/css/komerce-palette.css'] = require('./lib/komerce-palette').paletteCss(writes['v43-tokens.css']);
writes['kpi-money.js'] = fs.readFileSync(path.join(__dirname, 'v43-front', 'kpi-money.js'));
for (const id of ['pilot', 'commerce']) for (const f of [id + '-adapter.js', id + '-reader.js', id + '-views.js', id + '-boot.js']) {
  const source = fs.readFileSync(path.join(__dirname, 'v43-front', f));
  writes[id + '/' + f] = f.endsWith('-reader.js') ? source.toString('utf8').replace("require('./kpi-money.js')", "require('../kpi-money.js')") : source;
}
for (const f of ['action-adapter.js', 'action-reader.js', 'action-views.js', 'action-boot.js']) writes['action/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
for (const f of ['ops-adapter.js', 'ops-reader.js', 'ops-views.js', 'ops-boot.js']) writes['ops/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
for (const f of ['eco-adapter.js', 'eco-reader.js', 'eco-views.js', 'eco-pricing-actions.js', 'eco-boot.js']) writes['eco/' + f] = fs.readFileSync(path.join(__dirname, 'v43-front', f));
// ---- B5 : générateur et artefacts par destination (section dédiée) ----
const { extractB5 } = require('./lib/v43-b5-reference');
const b5Outputs = extractB5(js, ast, sha256);
const htmlEsc = s => s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
function b5Page(id,title,subtitle){
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — '+htmlEsc(title)+'</title><link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body data-destination="'+id+'" data-title="'+htmlEsc(title)+'" data-subtitle="'+htmlEsc(subtitle)+'"><main id="main"></main>'
    + '<script src="/dashboards/v43/b5-adapter.js"></script><script src="/dashboards/v43/'+id+'/b5-reference.js"></script>'
    + (id==='providers'?'<script src="/dashboards/v43/providers/partners-actions.js"></script>':'')
    + (id==='markets'?'<script src="/dashboards/v43/markets/market-team-mode.js"></script>':'')
    + '<script src="/dashboards/v43/b5-boot.js?v=261223-users-open-1"></script></body></html>\n';
}
for (const [id, value] of Object.entries(b5Outputs)) {
  const prop = pagesNode.properties.find(p => (p.key.name || p.key.value) === id);
  let pageValue=prop?.value;
  if(id==='communications'){
    const final=ast.program.body.filter(n=>n.type==='ExpressionStatement'&&n.expression.type==='AssignmentExpression'&&n.expression.left.type==='MemberExpression'&&n.expression.left.object.name==='pages'&&n.expression.left.property.name===id);
    if(final.length!==1)throw Error('B5 communications page title provenance');
    pageValue=final[0].expression.right;
  }
  if(pageValue?.type!=='ArrayExpression'||pageValue.elements.some(e=>e.type!=='StringLiteral'))throw Error('B5 page title '+id);
  const title = pageValue.elements.map(e => e.value);
  writes[id + '/index.html'] = b5Page(id, ...title);
  writes[id + '/b5-reference.js'] = value.out;
  writes[id + '/provenance.json'] = JSON.stringify(value.manifest, null, 1) + '\n';
}
const purchaseTitle = pagesNode.properties.find(p => (p.key.name || p.key.value) === 'purchase').value.elements.map(e => htmlEsc(e.value));
writes['purchase/index.html'] = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Achats administratifs</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css">'
  + '</head><body><main id="main"><div class="heading"><div class="grow"><h1>'+purchaseTitle[0]+'</h1><div class="sub">'+purchaseTitle[1]+'</div></div></div></main>'
  + '<script src="/dashboards/v43/purchase/purchase-boot.js"></script></body></html>\n';
writes['purchase/purchase-boot.js'] = fs.readFileSync(path.join(__dirname,'v43-front','purchase-boot.js'));
writes['markets/market-team-mode.js']=fs.readFileSync(path.join(__dirname,'v43-front','market-team-mode.js'));
writes['providers/partners-actions.js']=fs.readFileSync(path.join(__dirname,'v43-front','partners-actions.js'));
for (const f of ['b5-adapter.js','b5-boot.js','b5-legacy-frame.js']) writes[f] = fs.readFileSync(path.join(__dirname,'v43-front',f));

// B4 Catalogue : candidat partiel, provenance distincte ; pas de déclaration extracted.
Object.assign(writes, require('./lib/v43-catalog-build').buildCatalog({html,js,ast}));
Object.assign(writes, require('./lib/v43-sourcing-build').buildSourcing({html,js,ast}));
// RM10 : événements de structure du responsable de marché, script autonome sous Prix & économie (aucune dépendance au démarrage ECO).
writes['eco/structure-actions.js'] = fs.readFileSync(path.join(__dirname, 'v43-front', 'structure-actions.js'));
writes['eco/index.html'] = String(writes['eco/index.html']).replace('</body>', '<script src="/dashboards/v43/eco/structure-actions.js"></script></body>');
const b4HeadingSource = '<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${[\'pilot\',\'commerce\',\'cash\'].includes(page)?period:\'Maintenant\'}</span></div>';
if (!js.includes(b4HeadingSource)) throw new Error('B4 : en-tête de référence absent');
const b4Headings = Object.fromEntries(['stock','orders','clients'].map(id=>{
  const value = pagesNode.properties.find(prop=>(prop.key.name||prop.key.value)===id)?.value;
  if (value?.type!=='ArrayExpression'||value.elements.length!==2||value.elements.some(node=>node.type!=='StringLiteral')) throw new Error('B4 : titre introuvable '+id);
  const [title,subtitle]=value.elements.map(node=>node.value);
  const template=b4HeadingSource
    .replace('${pages[page][0]}','${esc('+JSON.stringify(title)+')}')
    .replace('${pages[page][1]}','${esc('+JSON.stringify(subtitle)+')}')
    .replace('${scopeName()}','${esc(E.scopeLabel)}')
    .replace("${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}",'Maintenant');
  return [id,{template,sha256:sha256(b4HeadingSource),titlesSha256:sha256(js.slice(value.start,value.end))}];
}));
const b4ListReference = require('./lib/v43-list-reference').extractListReference(js, ast, sha256);
Object.assign(writes, require('./lib/v43-stock-build').buildStock({html,js,ast,heading:b4Headings.stock,list:b4ListReference}));
Object.assign(writes, require('./lib/v43-records-build').buildRecords({html,js,ast,headings:b4Headings,list:b4ListReference}));
// Une destination ne peut être déclarée « extraite » que sur preuve de provenance générée : chaque corps de page, ses statements de référence et le hash du module produit.
for (const [id, row] of Object.entries(coverage)) {
  if (row.render !== 'extracted' || id === 'hub') continue;
  const prov = row.provenance && writes[row.provenance];
  if (!prov) throw new Error('destination ' + id + ' déclarée extraite sans preuve de provenance générée');
  const m = JSON.parse(prov);
  // B5 : preuve dédiée, module généré par destination.
  if (row.lot === 'B5') {
    const source = writes[id + '/b5-reference.js'];
    if (!source || m.destination !== id || m.referenceSha256 !== SRC_SHA256 || !m.bodies.length || !m.statements.length || m.generatedSha256 !== sha256(source)) throw new Error('provenance B5 invalide : ' + id);
    continue;
  }
  const moduleSrc = writes[row.provenance.replace('provenance.json', id === 'pilot' || id === 'commerce' ? id + '-reference.js' : id === 'eco' ? 'eco-reference.js' : id === 'relay' ? 'relay-reference.js' : id === 'action' ? 'action-reference.js' : id === 'ops' ? 'ops-reference.js' : id === 'shipping' ? 'shipping-reference.js' : 'finance-reference.js')];
  if (m.referenceSha256 !== SRC_SHA256 || !m.bodies.length || !m.statements.length || m.generatedSha256 !== require('crypto').createHash('sha256').update(moduleSrc).digest('hex')) throw new Error('preuve de provenance invalide : ' + id);
}
writes['v43-assistant.js'] = fs.readFileSync(path.join(__dirname,'v43-front','assistant.js'));
writes['canon-navigation.css'] = fs.readFileSync(path.join(__dirname,'v43-front','canon-navigation.css'));
writes['v43-compact.css'] = compactSource('compact.css');
writes['v43-compact.js'] = compactSource('compact.js');
// Une source, deux emplacements servis : les pages V43 ne chargent aucun script Canonical (garde sourcing).
writes['komerce-pays.js'] = writes['../canonical/js/komerce-pays.js'] = compactSource('pays.js');
writes['v43.css'] = writes['v43.css'].replaceAll('var(--km-shell-height,134px)', 'var(--km-shell-stack-height,92px)');
for (const rel of Object.keys(writes).filter(name => name.endsWith('index.html') || name === 'sourcing/tools.html')) {
  const tokensLink = '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css">';
  const tokens = writes[rel].includes(tokensLink) ? '' : tokensLink;
  writes[rel] = writes[rel].replace('</head>', tokens
    + '<link rel="stylesheet" href="/dashboards/v43/v43-compact.css">'
    + '<script defer src="/dashboards/v43/komerce-pays.js"></script><script defer src="/dashboards/v43/v43-compact.js"></script></head>');
}
for (const rel of ['sourcing/index.html', 'sourcing/tools.html', 'finance/index.html', 'markets/index.html', 'users/index.html', 'providers/index.html', 'docs/index.html', 'purchase/index.html', 'catalog/index.html']) {
  require('./lib/v43-sourcing-legacy-layout').assertNoCanonicalAssets(rel, writes[rel]);
  if (/b5-legacy-frame|sourcing-legacy-panel|tools-legacy\.html/.test(writes[rel])) {
    throw Error('V43 : montage historique interdit dans ' + rel);
  }
}
require('./lib/v43-wording').applyWording(writes);
for (const [rel, data] of Object.entries(writes)) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}
console.log('v43 front :', Object.entries(writes).map(([k, v]) => k + '=' + v.length).join(' '));
