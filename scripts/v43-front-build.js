#!/usr/bin/env node
/**
 * @brief Découpe déterministe de la référence V43 R1 gelée en front (public/dashboards/v43/) :
 *   v43-tokens.css (feuille « komerce-design-tokens »), v43.css (les 6 autres blocs <style>, ordre de cascade d'origine),
 *   v43-render.js (statements du script principal repris à l'identique, sélectionnés par nom ; seuls les gestionnaires inline sont
 *   réécrits en data-km-click, la CSP interdisant les attributs on*), v43-destinations.js (droits d'affichage de la maquette, évalués),
 *   index.html, et hub/ (copie octet pour octet du front Hub V42 : voir docs/recette/v43-r1/HANDOFF.md, écart Hub).
 * Aucune donnée de démonstration n'est reprise : seed, acteur fictif, reset, stockage local, succès simulés restent hors du front.
 * Idempotent : deux exécutions donnent des sorties identiques octet pour octet ; `V43_OUT` redirige la sortie (tests).
 * Chaque sélecteur doit correspondre à exactement un statement, sinon le build échoue.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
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
const tokensCss = styles[0][2];
const css = styles.slice(1).map(m => m[2]).join('\n');

// ---- Shell : markup de l'en-tête, du nav, de main et du tiroir, sans sélecteur d'acteur ni mention « simulé » -------------------------
const bodyFrom = html.indexOf('<header>');
let shell = html.slice(bodyFrom, html.indexOf('<style>', bodyFrom));
function repShell(from, to, label) { const b = shell; shell = shell.split(from).join(to); if (shell === b) throw new Error('cible shell introuvable : ' + label); }
repShell('<span class="tag">BACK-OFFICE · MAQUETTE INTÉGRÉE</span>', '<span class="tag">BACK-OFFICE · V43 R1 · CANDIDAT</span>', 'tag');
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
if (/\son\w+="/.test(kept)) throw new Error('gestionnaire inline résiduel');

// ---- Droits d'affichage de la maquette (rights), évalués en bac à sable, hors toute donnée ------------------------------------------
let rightsCode = '';
for (const n of ast.program.body) {
  const s = js.slice(n.start, n.end);
  if ((n.type === 'VariableDeclaration' && ['rights', 'pages'].includes(n.declarations[0].id.name)) || /^pages\./.test(s) || /^rights[.[]/.test(s)
      || (n.type === 'ForOfStatement' && /rights\[/.test(s) && !/function|render/.test(s))) rightsCode += s + '\n';
}
const ctx = vm.createContext({});
vm.runInContext(rightsCode + ';this.__R=JSON.stringify(rights)', ctx);
const rights = JSON.parse(ctx.__R);
if (!Array.isArray(rights.admin) || rights.admin.length < 20) throw new Error('droits maquette inattendus');
const destinations = ['pilot', 'commerce', 'action', 'ops', 'hub', 'shipping', 'relay', 'sourcing', 'catalog', 'stock', 'orders', 'clients', 'eco', 'cash', 'markets', 'users', 'settings', 'providers', 'docs', 'communications'];
for (const d of destinations) if (!rights.admin.includes(d)) throw new Error('destination absente des droits : ' + d);

const prelude = fs.readFileSync(path.join(__dirname, 'v43-front', 'shell-prelude.js'), 'utf8');
const epilogue = fs.readFileSync(path.join(__dirname, 'v43-front', 'shell-epilogue.js'), 'utf8');
const render = '/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1. Ne pas éditer à la main. */\n'
  + 'window.V43Render=function(INIT){\n' + prelude + '\n' + kept + '\n' + epilogue + '\n};\n';

const destJs = '/* Généré par scripts/v43-front-build.js : droits d\'affichage de la maquette V43 R1 (indice, le serveur reste l\'autorité). */\n'
  + 'window.KomerceV43Destinations=Object.freeze(' + JSON.stringify({ destinations, rights }) + ');\n';

const page = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Back-office V43</title>'
  + '<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body>'
  + shell + '<script src="/dashboards/v43/v43-destinations.js"></script><script src="/dashboards/v43/v43-data.js"></script>'
  + '<script src="/dashboards/v43/v43-render.js"></script><script src="/dashboards/v43/v43-boot.js"></script></body></html>\n';

// ---- Hub : front V42 existant repris octet pour octet (aucune copie divergente), chemins réécrits vers /dashboards/v43/hub/ -------------
const hubFiles = { 'v42.css': 'v42.css', 'v42-render.js': 'v42-render.js', 'v42-adapter.js': 'v42-adapter.js', 'v42-boot.js': 'v42-boot.js' };
const hubPage = fs.readFileSync(path.join(V42, 'index.html'), 'utf8').split('/dashboards/v42/').join('/dashboards/v43/hub/');
if (hubPage.includes('/v42/')) throw new Error('chemin V42 résiduel dans le Hub');

const writes = { 'v43-tokens.css': tokensCss, 'v43.css': css, 'v43-render.js': render, 'v43-destinations.js': destJs, 'index.html': page, 'hub/index.html': hubPage };
for (const f of Object.keys(hubFiles)) writes['hub/' + f] = fs.readFileSync(path.join(V42, f));
for (const [rel, data] of Object.entries(writes)) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}
console.log('v43 front :', Object.entries(writes).map(([k, v]) => k + '=' + v.length).join(' '));
