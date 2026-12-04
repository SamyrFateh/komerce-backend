/**
 * Élagage du module Hub embarqué (lot C groupe 2) : retire du module servi tout ce que la référence contient en mutation ou persistance LOCALE (indexedDB, QR fictif, succès simulé).
 * Les gestes passent par les writers serveur (hub-writer.js) ; le moteur ne garde que la consultation (actions de lecture seule). Opérations bornées et comptées :
 * la construction échoue si un sélecteur ne correspond pas exactement, si un identifiant devient libre, ou si un résidu reste.
 */
'use strict';
const crypto = require('crypto');
const { parse } = require('@babel/parser');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
/** Fonctions de persistance locale et de mutation du modèle simulé : ni déclarées ni appelées dans le module servi. */
const DROP_FUNCTIONS = ['log', 'v11Db', 'v11Store', 'v11Get', 'v11AddDoc', 'qrMatrix', 'qrSvg'];
/** Fonctions dont le corps simulé (succès local, catalogue ou envoi fictifs, QR fictif) est remplacé : leurs gestes passent par les writers serveur (hub-writer.js). */
const BODY_REPLACE = {
  dirApi: "return `<div class=\"dirline\"><span>Montant prévisionnel</span><b>${dirMoney(f.estimate)}</b></div>`;",
  v4Scenario: "return '';", v27Form: "return '';", v27ImpactPanel: "return '';", v11Exchanges: "return '';", pickupClientSim: "return '';", v43AssistPanel: "return '';", dirSeed: '',
  processPhoneScan: "tell('Utilisez les formulaires « Gestes du Hub » sous le tableau pour enregistrer un scan.',true);",
};
/** Chaîne de scan locale : déclarations, réaffectations et alias retirés (plus aucun appelant après le remplacement de processPhoneScan). */
const DROP_CHAIN = ['relayScan', 'carrierScan'];
/** [identifiant, fragment exact, remplacement, occurrences attendues] : libellés de simulation et QR de test. */
const TEXTS = [
  ['T00-scan-test', "${view==='board'&&!scanCount?`<div class=\"scan-test\">${qrButton('TEST-SCAN-01')}<span>QR de test<br>sans mutation</span></div>`:`<details class=\"scan-test-fold\"><summary>QR de test</summary>${qrButton('TEST-SCAN-01')}</details>`}", "${view==='board'&&!scanCount?`<div class=\"scan-test\"><div class=\"physical-qr\">Indisponible ici</div><span>Scan téléphone<br>non raccordé</span></div>`:`<details class=\"scan-test-fold\"><summary>Scan téléphone</summary>Indisponible ici</details>`}", 1],
  ['T00-scan-idle', ' — scannez le QR de test.', '.', 1],
  ['T00-scan-alias', ', v43BaseScan=relayScan', '', 1],
  ['T01-qr-button', 'title="Agrandir pour scanner">${qrSvg(code)}</button>', 'title="Afficher l’étiquette">${esc(code)}</button>', 1],
  ['T02-qr-title', "${code==='TEST-SCAN-01'?'QR de test':code.startsWith('RET-')", "${code.startsWith('RET-')", 1],
  ['T03-qr-svg', '</div>${qrSvg(code)}<p class="code">', '</div><p class="code">', 1],
  ['T04-qr-hint', 'Scanner avec ton téléphone. Le QR contient l’identifiant, pas un lien. Un lecteur configuré en clavier peut l’envoyer au champ de scan.', 'Référence de l’étiquette telle que lue sur le serveur.', 1],
  ['T05-labels', ' (collage simulé)', '', 1],
  ['T06-direction', ' Changez de profil pour les simuler.', '', 1],
  ['T07-packing', "Les QR des articles placés restent visibles pour simuler leurs étiquettes physiques.", 'Les références des articles placés restent visibles.', 1],
  ['T08-sort-hint', ' · code fictif de recette', '', 1],
  ['T09-relay-qr', ' Les QR visibles simulent les étiquettes collées.', '', 1],
  ['T10-relay-local', 'Recette locale : justificatifs fictifs. ', '', 1],
  ['T11-dir-filter', "${stateTag('Simulation locale')}", '', 1],
  ['T12-dir-status', 'Contrôle simulé conforme', 'Contrôle conforme', 1],
  ['T13-dir-mode', "'API · simulation'", "'API'", 1],
  ['T14-dir-note', 'Contrôle simulé : aucun prix, stock ou fret réel interrogé.', 'Aucun contrôle distant : prix, stock et fret ne sont pas lus ici.', 1],
  ['T15-dir-amount', 'Montant global fictif ; ventilation des prix non documentée dans cette simulation.', 'Ventilation des prix : Non projeté.', 1],
  ['T16-v6-trace', 'Vérification tracée (simulation)', 'Vérification tracée', 1],
  ['T17-sim-tools', "${isDir()?`<details><summary>Outils de simulation locale</summary>${btn('Simuler une pièce reçue','v12-panel',p.id,'',false,'data-panel=\"sim\"')}<p>Références fictives · aucun connecteur ou stockage externe actif.</p></details>`:''}", '', 1],
  ['T18-sms', '<option>SMS (simulation)</option><option>WhatsApp (simulation)</option>', '', 1],
  ['T19-info-note', 'Aucun envoi réel dans la maquette.', 'Aucun envoi : la notification client n’a pas de writer serveur à ce poste (geste fermé).', 1],
  ['T20-info-send', "${btn('Enregistrer / simuler l’envoi','v43-message',o.ref,'primary')}", '', 1],
  ['T21-info-tag', ' · Simulé', '', 1],
  ['T22-team-states', " · simulation'", "'", 3],
  ['T23-kc-legacy', 'Anciens dépôts simulés à rapprocher', 'Anciens dépôts à rapprocher', 1],
  // T24 : point d'appel unique des gestes. Le dispatcher final du module servi délègue les boutons de la MAQUETTE à V43HubGestures (W.* puis relecture) ; ctx = lecteurs seulement + sélection de poste (KOMBOX active, état d'affichage, aucune donnée métier).
  ['T26-purchase-navigation', "action=function(a,id,b){if(READ_ONLY.has(a))return actionReadOnly(a,id,b);", "action=function(a,id,b){if(a==='v14-purchase'||a==='v14-physical'){const p=po(id);if(!isDir()||!p||!marketOK(p.market)||!df(p))return tell('Dossier indisponible.',true);if(view==='board'||view==='management'){d8Origin=view==='management'?'management':'direction';priorityScroll=window.scrollY;}v14PurchaseFocus=a==='v14-purchase'?id:null;v12Panel='';open(id);window.scrollTo(0,0);return;}if(READ_ONLY.has(a))return actionReadOnly(a,id,b);", 1],
  ['T25-purchase-actions', "v12Action=function(p,f){if(f.mode!=='manual'||(v6Pending(p)&&v6Risk(p).active&&!v6Verified(p)))return v27PrevView(p,f);", "v12Action=function(p,f){if(window.V43HubViews&&INIT._hub)return window.V43HubViews.purchaseActions(INIT._hub,p.id);if(f.mode!=='manual'||(v6Pending(p)&&v6Risk(p).active&&!v6Verified(p)))return v27PrevView(p,f);", 1],
  ['T24-gesture-dispatch', "return tell('Indisponible ici : utilisez les formulaires « Gestes » sous le tableau.',true);};", "if(window.V43HubGestures&&window.V43HubGestures.has(a))return window.V43HubGestures.run(a,id,b,{po,box,unit,$,tell,activeBox,render,select:bx=>{activeByActor[S.actor]=bx.id;packFilter=bx.group;render();}});return tell('Indisponible ici : ce geste n’a pas de writer serveur à ce poste.',true);};", 1],
];

/** Navigation UI pure de l'assistant d'achat manuel V5 (étapes 1-3 : brouillon en mémoire du module, `save` est vide) : conservée ; l'étape finale appelle l'action `buy`, servie par V43HubGestures (W.confirmPo). */
const UI_NAV = ['v5-next', 'v5-prev'];

function pruneHub(js, extra = {}) {
  const readOnly = new Set((/const READ_ONLY=new Set\(\[([^\]]*)\]\)/.exec(js) || [, ''])[1].split(',').map(x => x.replace(/'/g, '').trim()).filter(Boolean));
  if (readOnly.size < 20) throw new Error('hub-prune : READ_ONLY introuvable');
  UI_NAV.forEach(a => readOnly.add(a));
  const ast = parse(js, { sourceType: 'script' }).program;
  const outer = ast.body.find(n => n.type === 'ExpressionStatement' && n.expression.type === 'AssignmentExpression' && /V43HubRender/.test(js.slice(n.expression.left.start, n.expression.left.end)));
  const body = outer.expression.right.body.body;
  const ranges = [], replaced = [], manifest = { functions: [], bodies: [], chain: [], wrappers: [], branches: 0, cases: 0, texts: {} };
  const src = n => js.slice(n.start, n.end);
  const isAction = n => (n.type === 'FunctionDeclaration' && n.id.name === 'action') || (n.type === 'ExpressionStatement' && n.expression.type === 'AssignmentExpression' && n.expression.left.name === 'action' && n.expression.right.type === 'FunctionExpression');
  const roPrefix = p => [...readOnly].some(x => x.startsWith(p));
  for (const n of body) {
    if (n.type === 'FunctionDeclaration' && DROP_FUNCTIONS.includes(n.id.name)) { ranges.push([n.start, n.end]); manifest.functions.push(n.id.name); continue; }
    if (n.type === 'FunctionDeclaration' && BODY_REPLACE[n.id.name] !== undefined) { replaced.push([n.body.start, n.body.end, '{' + BODY_REPLACE[n.id.name] + '}']); manifest.bodies.push(n.id.name); continue; }
    if (DROP_CHAIN.some(c => (n.type === 'FunctionDeclaration' && n.id.name === c) || (n.type === 'ExpressionStatement' && new RegExp('^' + c + '=function').test(src(n))) || (n.type === 'ExpressionStatement' && n.expression.type === 'AssignmentExpression' && n.expression.left.name === 'processPhoneScan'))) { ranges.push([n.start, n.end]); manifest.chain.push(src(n).slice(0, 30)); continue; }
    if (n.type === 'VariableDeclaration' && n.declarations.every(d => d.init && d.init.type === 'Identifier' && DROP_CHAIN.includes(d.init.name))) { ranges.push([n.start, n.end]); manifest.chain.push(src(n).slice(0, 30)); continue; }
    if (n.type === 'ExpressionStatement' && /^\$\('#shipCreateForm'\)\.addEventListener\('submit'/.test(src(n))) { ranges.push([n.start, n.end]); manifest.chain.push('submit-expedition-locale'); continue; }
    if (n.type === 'ExpressionStatement' && /^document\.addEventListener\('(input|change)',e=>\{(let t=e\.target;if\(t\.id==='weight'|if\(e\.target\.id==='carrierSelect')/.test(src(n))) { ranges.push([n.start, n.end]); manifest.chain.push('brouillons-locaux'); continue; }
    if (n.type === 'ExpressionStatement' && /^window\.kmCash(Action|Snapshot)=/.test(src(n))) { ranges.push([n.start, n.end]); manifest.chain.push('kmCashAction'); continue; }
    if (!isAction(n)) continue;
    if (n.type === 'ExpressionStatement' && /v11AddDoc\(|v11Event\(|kcDeclare\(|p\.stage='arrival'/.test(src(n))) { ranges.push([n.start, n.end]); manifest.wrappers.push('journal-local-v11'); continue; }
    const fn = n.type === 'FunctionDeclaration' ? n : n.expression.right, first = fn.body.body[0];
    const names = new Set(); let prefix = null;
    if (first && first.type === 'IfStatement') {
      const t = src(first.test);
      let m;
      if ((m = /^a!=='([a-z0-9-]+)'$/.exec(t))) names.add(m[1]);
      else if ((m = /^!\[([^\]]+)\]\.includes\(a\)$/.exec(t))) m[1].split(',').forEach(x => names.add(x.replace(/'/g, '').trim()));
      else if ((m = /^!a\.startsWith\('([a-z0-9-]+)'\)$/.exec(t))) prefix = m[1];
    }
    const mine = prefix ? roPrefix(prefix) : [...names].some(x => readOnly.has(x));
    if ((prefix || names.size) && !mine && n.type === 'ExpressionStatement') { ranges.push([n.start, n.end]); manifest.wrappers.push(prefix ? prefix + '*' : [...names].join('|')); continue; }
    // Wrapper conservé (il traite au moins une action de lecture) : retrait des branches de mutation.
    const walk = x => {
      if (!x || typeof x.type !== 'string') return;
      if (x.type === 'IfStatement') {
        const t = src(x.test), eq = [...t.matchAll(/\ba==='([a-z0-9-]+)'/g)].map(m => m[1]), sw = /^a\.startsWith\('([a-z0-9-]+)'\)$/.exec(t);
        if (!/\ba!==|^!\[/.test(t) && ((eq.length && eq.every(v => !readOnly.has(v))) || (sw && !roPrefix(sw[1])))) { ranges.push([x.start, x.end]); manifest.branches++; return; }
      }
      if (x.type === 'SwitchCase' && x.test && x.test.type === 'StringLiteral' && !readOnly.has(x.test.value)) { ranges.push([x.start, x.end]); manifest.cases++; return; }
      for (const k of Object.keys(x)) { const v = x[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
    };
    walk(fn.body);
  }
  const edits = [...ranges.map(r => [r[0], r[1], '']), ...replaced].sort((a, b) => b[0] - a[0]);
  let code = js;
  for (const [s, e, t] of edits) code = code.slice(0, s) + t + code.slice(e);
  const count = (str, f) => str.split(f).length - 1;
  for (const [id, from, to, expected] of TEXTS) {
    const n = count(code, from);
    if (n !== expected) throw new Error('hub-prune : transformation ' + id + ' : ' + n + ' occurrence(s), ' + expected + ' attendue(s)');
    code = code.split(from).join(to); manifest.texts[id] = n;
  }
  // The frozen reference's V6 thresholds describe no server control.
  // Keep the purchase states and supplier exceptions already read by the post.
  code = code
    .replace(/^(?:const v6(?:Thresholds|Next|Decision|Action|Seed)=|function v6(?:Risk|Pending|Verified|Review)\(|dirSeed=function\(\)\{v6Seed|dirContents=function\(p,f\)\{let r=v6Risk)[^\n]*\n/gm, '')
    .replaceAll('(v6Pending(p)&&v6Risk(p).active&&!v6Verified(p))||', '')
    .replaceAll('||(v6Risk(p).active&&!v6Verified(p))', '')
    .replaceAll("||(v6Pending(p)&&v6Risk(p).active&&!v6Verified(p))", '')
    .replaceAll(',coh=v6Pending(p)&&v6Risk(p).active&&!v6Verified(p)', '')
    .replaceAll(',risk=v6Pending(p)&&v6Risk(p).active&&!v6Verified(p);if(risk)return `<h2>Vérifier la commande</h2>${v6Review(p,v6Risk(p))}`;', ';')
    .replaceAll(/,r=v6Risk\(p\)/g, '')
    .replaceAll(/\(v6Pending\(p\)&&r\.active&&!v6Verified\(p\)\?\[.*?:dirNext\(p\)\)/g, 'dirNext(p)')
    .replaceAll(":coh?'<div class=\"notice warn\">Vérification ciblée requise avant lancement.</div>'", '')
    .replaceAll('||coh', '')
    .replaceAll('${v6Review(p,r)}', '')
    .replaceAll("if(v6Pending(p)&&v6Risk(p).active&&!v6Verified(p))return 'Vérification de cohérence requise';", '')
    .replace(/^\s*if\(v6Pending\(p\)&&v6Risk\(p\).active&&!v6Verified\(p\)\)add\('amber','Vérification de cohérence requise\.'\);\n/m, '\n')
    .replace(/^ +(?:const risk=fragment.querySelector\('\.v6-risk'\)|if\(risk\)\{const field=risk.querySelector)[^\n]*\n/gm, '')
    .replaceAll(' (non raccordé dans ce mock)', ' · Non projeté')
    .replaceAll(' · Référence fictive', '')
    .replace("return m+' · '+r+' · '+railCode(a)+' – '+rails[a]", "return m+' · '+(r||'Relais non projeté')+' · '+(rails[a]?railCode(a)+' – '+rails[a]:'Rail non projeté')")
    .replace("S.boxes.filter(b=>b.state==='open').map(b=>b.group)", "S.boxes.filter(b=>b.state==='open'&&b.group.split('|').slice(1).every(Boolean)).map(b=>b.group)");
  if (/v6(?:Thresholds|Risk|Pending|Verified|Review)|v6-verify/.test(code)) throw new Error(code.split('\n').filter(line => /v6(?:Thresholds|Risk|Pending|Verified|Review)|v6-verify/.test(line)).map(line => line.slice(0,350)).join('\n'));
  for (const a of UI_NAV) if (code.split("a==='" + a + "'").length !== 2) throw new Error('hub-prune : navigation ' + a + ' attendue 1 fois');
  manifest.comments = (code.match(/^[ \t]*\/\/[^\n]*(?:simul|fictif|indexeddb|localstorage|qr de test)[^\n]*$/gim) || []).length;
  code = code.replace(/^[ \t]*\/\/[^\n]*(?:simul|fictif|indexeddb|localstorage|qr de test)[^\n]*\n?/gim, '');
  // Code mort : une fonction déclarée que plus rien ne référence ne peut s'exécuter ; retrait itératif (chaque tour reparse le module).
  manifest.dead = [];
  for (let round = 0; round < 12; round++) {
    const b2 = parse(code, { sourceType: 'script' }).program.body.find(n => n.type === 'ExpressionStatement' && /V43HubRender/.test(code.slice(n.expression.left.start, n.expression.left.end))).expression.right.body.body;
    const dead = b2.filter(n => n.type === 'FunctionDeclaration' && (code.match(new RegExp('(?<![\\w$.])' + n.id.name.replace(/\$/g, '\\$') + '(?![\\w$])', 'g')) || []).length === 1);
    if (!dead.length) break;
    for (const n of dead.sort((a, b) => b.start - a.start)) { code = code.slice(0, n.start) + code.slice(n.end); manifest.dead.push(n.id.name); }
  }
  const RESIDUE = /indexedDB|v11Db|v11Store|v11Get|v11AddDoc|qrMatrix|qrSvg|QR de test|TEST-SCAN|simul|fictif|localStorage/i;
  const left = code.match(RESIDUE);
  if (left && !extra.allowResidue) throw new Error('hub-prune : résidu « ' + code.slice(Math.max(0, left.index - 60), left.index + 60).replace(/\n/g, ' ') + ' »');
  for (const f of DROP_FUNCTIONS) if (!manifest.functions.includes(f)) throw new Error('hub-prune : fonction ' + f + ' absente');
  manifest.removedRanges = ranges.length; manifest.replacedBodies = replaced.length; manifest.inputSha256 = sha(js); manifest.outputSha256 = sha(code);
  return { code, manifest };
}
module.exports = { UI_NAV, pruneHub, DROP_FUNCTIONS, BODY_REPLACE, DROP_CHAIN, TEXTS };
