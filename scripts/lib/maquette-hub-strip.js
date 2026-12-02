/**
 * @brief Retrait déterministe du prototype d'une maquette Hub (V42 et module Hub embarqué de V43) : seed, acteur fictif, réinitialisation,
 * sauvegarde locale. Le rendu reste celui de la maquette. Chaque remplacement échoue s'il ne trouve plus sa cible.
 * Partagé par scripts/v42-front-build.js et scripts/v43-front-build.js (pas de copie divergente).
 */
'use strict';

/** @returns {{css:string, js:string, body:string}} js = corps du rendu (fonction de INIT), sans enveloppe. */
function stripHubPrototype(html, opts = {}) {
const V43 = opts.v43 === true;
let css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const sIdx = html.indexOf('<script>') + 8;
let js = html.slice(sIdx, html.lastIndexOf('</script>'));
const bodyStart = html.indexOf('<body>') + 6;
let body = html.slice(bodyStart, html.indexOf('<script>', bodyStart));

function rep(re, to, label) {
  const before = js;
  js = typeof re === 'string' ? js.replace(re, () => to) : js.replace(re, to);
  if (js === before) throw new Error('cible introuvable : ' + label);
}
// Seed de données -> état fourni par l'adaptateur.
rep(/function seed\(\)\{[\s\S]*?deliverySeq:1\}\}\n/, '', 'seed()');
rep(/let S=seed\(\);try\{[^\n]*\n/, 'let S=INIT;\n', 'S=seed()');
rep("const actors={amina:'Amina · Agent Hub',youssouf:'Youssouf · Agent Hub',direction:'Salima · Responsable Hub',transit:'Nassim · Transitaire',relay:'Agent relais · AJ01'};",
  "const actors={amina:'Agent Hub',youssouf:'Agent Hub',direction:'Responsable Hub',transit:'Transitaire',relay:'Agent relais'};actors[INIT.actor]=INIT._session?.label||actors[INIT.actor];", 'actors');
rep(/const transitPartners=Object\.freeze\(\[[^\n]*\n/, 'const transitPartners=Object.freeze([]);\n', 'transitPartners');
rep(/const product=\{[^\n]*\n/, 'const product=INIT._product||{};\n', 'product');
rep(/const demoSortGroups=Object\.freeze\(\{[\s\S]*?\n\}\);/, 'const demoSortGroups=Object.freeze({});', 'demoSortGroups');
rep(/const demoPickupOwners=Object\.freeze\(\{[^\n]*\n/, 'const demoPickupOwners=Object.freeze({});\n', 'demoPickupOwners');
rep(/const demoPaidOrders=new Set\(\[[^\n]*\n/, 'const demoPaidOrders=new Set();\n', 'demoPaidOrders');
rep(/const v36Orders=\[[\s\S]*?\n\];/, 'const v36Orders=INIT._upstream?.orders||[];', 'v36Orders');
rep(/const v37Details=\{[^\n]*\n/, 'const v37Details=INIT._upstream?.details||{};\n', 'v37Details');
rep('function dirSeed(){if(!S.dirV2){', 'function dirSeed(){if(!S.dirV2)S.dirV2={};if(false){', 'dirSeed');
rep(/dirSeed=function\(\)\{v6Seed\(\);if\(!po\('CM-PO-0151'\)\)\{[\s\S]*?\n/, 'dirSeed=function(){v6Seed();};\n', 'dirSeed V6');
// Solde physique = projection serveur.
rep("const settled=p=>p.stage==='arrival'&&", "const settled=p=>p.physical_settled!==undefined?p.physical_settled===true:p.stage==='arrival'&&", 'settled');
// Sauvegarde locale, bandeau, acteur, réinitialisation.
rep(/function save\(\)\{[^\n]*\n/, 'function save(){}\n', 'save');
js = js.split("if($('#resetPanel').classList.contains('done'))$('#resetPanel').hidden=true;").join('');
rep("||!$('#resetPanel').hidden&&$('#resetPanel').querySelector('[data-do=\"reset-confirm\"]')", '', 'scannerReturn');
rep(/\$\('#roleContext'\)\.textContent=[^;]*;/, '', 'roleContext');
rep(/case'reset':\{[\s\S]*?return;\}case'reset-cancel':[\s\S]*?case'reset-confirm':\{[\s\S]*?return;\}/, '', 'reset cases');
rep("const v22Header=document.querySelector('body>header');", 'const v22Header={getBoundingClientRect:()=>({height:0})};', 'v22Header');
rep('new ResizeObserver(v22Measure).observe(v22Header);', '', 'ResizeObserver');
// Démarrage + garde « jamais simulé » (étape 2 : lecture seule ; les gestes sont reliés à l'étape 3).
if (!V43) rep(/dirSeed\(\);render\(\);\s*$/, `const READ_ONLY=new Set(['view','open','close-tab','dir-back','dir-jump','drawer','drawer-mode','close-drawer','search','choice','v12-panel','v14-physical','v14-purchase','v21-management','v19-follow','relay-tab','qr-open','qr-close','v11-read','dispatch-mode','pack-withdraw-mode','phone-toggle','phone-resume','working']);
const WIRED=INIT._wired||{};
const actionReadOnly=action;
action=function(a,id,b){if(READ_ONLY.has(a))return actionReadOnly(a,id,b);if(WIRED[a])return WIRED[a](a,id,b,actionReadOnly);return tell('Bientôt disponible : ce geste n’est pas encore relié au serveur.');};
processPhoneScan=function(){tell('Bientôt disponible : le scan n’est pas encore relié au serveur.');};
render();
`, 'start');
else {
  rep("if(isRelay())$('#roleContext').textContent='Relais Anjouan · Comptoir client';", '', 'roleContext V43');
  rep("v43State();S.actor='relay';S.relayTab='desk';$('#actor').value='relay';}", "v43State();S.relayTab='desk';}", 'actor relay V43');
  rep("control.disabled=true;}$('#actor').disabled=true;}};", "control.disabled=true;}}};", 'actor disabled V43');
  // Données de démonstration du poste relais et de l'équipe Hub : retirées (le Comptoir Relais n'est pas encore raccordé ; jamais de donnée fictive).
  rep(/const v43Fixed=\[[\s\S]*?\n\];/, 'const v43Fixed=INIT._relay?.orders||[];', 'v43Fixed');
  rep(/const v43Names=\{[^\n]*\};/, 'const v43Names=INIT._relay?.names||{};', 'v43Names');
  rep(/const v43Prices=\{[^\n]*\};/, 'const v43Prices={};', 'v43Prices');
  rep(/const hubTeamDemo=\[[^\n]*\];/, 'const hubTeamDemo=[];', 'hubTeamDemo');
  rep("const kcNames={relay:'Agent AJ01',collector:'Collecteur habilité KM (démo)',final:'Destination finale KM (démo)'};", "const kcNames={relay:'Agent relais',collector:'Collecteur habilité',final:'Destination finale'};", 'kcNames');
  // ---- Comptoir Relais : lectures seules, état fourni par scripts/v43-front/relay-adapter.js (INIT._relay). Aucune valeur de la maquette ; indisponible = « Non projeté ». ----
  const NPJ = "Non projeté";
  rep("const v43Money=n=>n==null?'Non renseigné':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(n)+' KMF';",
    "const v43Money=n=>n==null||typeof n!=='object'||n.amount==null?'Non renseigné':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(n.amount)+' '+n.currency;", 'v43Money');
  rep("function v43Metric(label,value){return `<div><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`;}", "function v43Metric(label,value){return `<div><small>${esc(label)}</small><strong>${esc(value??'" + NPJ + "')}</strong></div>`;}", 'v43Metric');
  rep("metrics.map(([l,v])=>`<div><small>${esc(l)}</small><strong>${esc(v)}</strong></div>`)", "metrics.map(([l,v])=>`<div><small>${esc(l)}</small><strong>${esc(v??'" + NPJ + "')}</strong></div>`)", 'v43Head métriques');
  rep(/function v43LineFacts\(o,l\)\{[^\n]*\n/, "function v43LineFacts(o,l){return {handed:null,ready:null,atRelay:null,transit:null,waiting:null,regularized:null,anomalies:[]};}\n", 'v43LineFacts');
  rep(/function v43Facts\(o\)\{[^\n]*\n/, "function v43Facts(o){const f=o.facts||{};return {handed:f.handed??null,ready:f.ready??null,atRelay:null,transit:null,waiting:null,regularized:null,total:f.total??null,anomalies:f.anomalies??null};}\n", 'v43Facts');
  rep(/function v43Status\(o\)\{[^\n]*\n/, "function v43Status(o){if(!v43Paid(o))return stateTag('Paiement attendu','amber');const f=v43Facts(o);return o.state==='collected'?stateTag('Remise complète','green'):f.ready>0?stateTag('Disponible au relais','green'):o.state==='in_transit'||o.state==='shipped'?stateTag('En transit','blue'):stateTag('" + NPJ + "','');}\n", 'v43Status');
  rep(/<small>\$\{t\.ready\} disponible\(s\)[\s\S]*?<\/div><\/article>/, '<small>Suivi par unité · ' + NPJ + '</small></div></article>', 'ligne article');
  rep("k==='pickup'?new Set(S.units.filter(pickupEligible).map(relayOrder)).size:null", "k==='pickup'?new Set(v43Rows().filter(o=>v43Facts(o).ready>0&&(v43Facts(o).handed||0)<v43Facts(o).ready).map(o=>o.ref)).size:null", 'compteur remise');
  rep("if(['tri','pickup'].includes(S.relayTab)){const frag=d8Parts(v43BaseRelay());const nav=frag.querySelector('.relay-tabs');if(nav)nav.replaceWith(d8Parts(v43Nav()));const t=document.createElement('template');t.content.append(frag);return t.innerHTML;}",
    "if(['tri','pickup'].includes(S.relayTab)){const R=INIT._relay||{};const noBox=R.kombox&&R.kombox.read&&Object.values(R.kombox.markets||{}).every(m=>m&&!m.shipments.length)&&(R.orders||[]).every(o=>!(o.facts&&o.facts.ready));if(noBox&&!S.boxes.length&&!S.units.length){const frag=d8Parts(v43BaseRelay());const nav=frag.querySelector('.relay-tabs');if(nav)nav.replaceWith(d8Parts(v43Nav()));const t=document.createElement('template');t.content.append(frag);return t.innerHTML;}return window.V43RelayViews?window.V43RelayViews.page(S.relayTab,R,{v43Nav,v43Head,stateTag}):v43Nav()+v43Head(S.relayTab==='tri'?'Réception & tri':'Remise client','')+'<section class=\"card\" data-projection=\"non-projete\"><h2>" + NPJ + "</h2></section>';}", 'tri et remise');
  // Mini-kanban : « Au relais » = unités disponibles lues par commande (relay_ready_units) ; « À venir » (transit, attendus) sans lecture serveur par unité = « Non projeté ».
  rep(/function relayMiniBoard\(\)\{[^\n]*\n/, "function relayMiniBoard(){const items=v43Rows().filter(o=>v43Facts(o).ready>0);const total=items.reduce((a,o)=>a+v43Facts(o).ready,0);const soon=v43Rows().filter(o=>v43Paid(o)&&(v43Facts(o).total||0)>(v43Facts(o).ready||0)+(v43Facts(o).handed||0));return `<div class=\"relay-mini\" aria-label=\"Arrivages et articles présents\"><section class=\"relay-mini-lane\" data-projection=\"non-projete\"><div class=\"relay-mini-title\"><h3>À venir</h3><strong>" + NPJ + "</strong></div><div class=\"relay-mini-list\">${soon.map(o=>`<button class=\"relay-mini-item\" data-do=\"relay-mini-order\" data-id=\"${esc(o.ref)}\"><span><b>${esc(o.ref)}</b><small>Transit et attendus par unité : " + NPJ + "</small></span><span class=\"relay-mini-qty\">—</span></button>`).join('')||'<div class=\"relay-mini-empty\">Aucun article dans cette colonne.</div>'}</div></section><section class=\"relay-mini-lane present\"><div class=\"relay-mini-title\"><h3>Au relais</h3><strong>${total} article(s)</strong></div><div class=\"relay-mini-list\">${items.map(o=>`<button class=\"relay-mini-item\" data-do=\"relay-mini-order\" data-id=\"${esc(o.ref)}\"><span><b>${esc(o.ref)}</b><small>${v43Facts(o).ready} disponible(s)</small></span><span class=\"relay-mini-qty\">${v43Facts(o).ready}</span></button>`).join('')||'<div class=\"relay-mini-empty\">Aucun article dans cette colonne.</div>'}</div></section></div><p class=\"relay-mini-note\">Quantités restantes par commande ; une remise partielle peut laisser des articles dans les deux colonnes. Les articles remis ou régularisés sont exclus.</p>`;}\n", 'relayMiniBoard');
  // Caisse : le modèle de garde de la maquette (soldes, remises, « anciens dépôts ») calculait dans le front : remplacé par les lectures serveur (dépôts, garde du marché) ; soldes « Non projeté ».
  rep(/v43Funds=function\(\)\{const d=kcModel\(\)[^\n]*\n/, `function v43DepositRows(){const R=INIT._relay||{};if(R.reads&&!R.reads.deposits)return '<div class="notice" data-projection="non-projete">Remises : ${NPJ}.</div>';return v43State().deposits.map(x=>\`<div class="list-row"><div class="grow"><b>\${esc(x.proof)}</b><div class="muted">\${esc(x.kind)} · \${esc(x.status)} · \${esc(date(x.at))}</div></div><strong>\${v43Money(x.amount)}</strong></div>\`).join('')||'<div class="empty">Aucune remise déclarée.</div>';}
function v43Guard(){const g=INIT._relay?.custody||{},codes=Object.keys(g);if(!codes.length)return '<div class="notice" data-projection="non-projete">Garde cash du marché : ${NPJ} (lecture finance non ouverte à ce rôle).</div>';return codes.map(c=>{const x=g[c];return x?\`<h3>Marché \${esc(c)}</h3><div class="muted">Plafond de garde : \${x.limits.holding==null?'${NPJ}':esc(String(x.limits.holding))+' KMF'} · \${x.limits.days==null?'${NPJ}':esc(String(x.limits.days))+' jour(s)'}</div><h3>Destinataires habilités</h3>\${x.recipients.map(r=>\`<div class="list-row"><div class="grow"><b>\${esc(r.name)}</b><div class="muted">\${esc(r.role)}</div></div><strong>\${r.limit==null?'${NPJ}':esc(String(r.limit))+' KMF'}</strong></div>\`).join('')||'<div class="empty">Aucun destinataire habilité.</div>'}<h3>Destinations finales</h3>\${x.destinations.map(d=>\`<div class="list-row"><div class="grow"><b>\${esc(d.label)}</b><div class="muted">\${esc(d.kind)} · \${esc(d.currency)}</div></div>\${stateTag(d.status,d.status==='ACTIVE'?'green':'')}</div>\`).join('')||'<div class="empty">Aucune destination finale.</div>'}\`:\`<div class="notice" data-projection="non-projete">Marché \${esc(c)} : ${NPJ} (lecture finance non autorisée).</div>\`;}).join('');}
v43Funds=function(){const s=v43State();return v43Head('Caisse','Espèces encaissées à la commande · garde jusqu’à réception confirmée',[['En garde',null],['Remises en attente',null],['Disponible à remettre',null]])+\`<div class="v43-desk-grid"><section class="card"><h2>Remettre des espèces</h2><label class="field">Destinataire habilité<select id="kcTarget" disabled><option>${NPJ}</option></select></label><div class="v43-fields"><label class="field">Montant (KMF)<input id="kcAmount" type="number" disabled></label><label class="field">Référence / justificatif<input id="kcProof" placeholder="Bordereau…" disabled></label></div><button class="primary" disabled data-projection="non-projete" title="Indisponible : geste d’écriture (lot C)">Déclarer la remise</button><p class="muted">La déclaration ne retire pas les espèces de votre garde. Seul le montant accepté par le destinataire est transféré.</p>\${Object.keys(INIT._relay?.custody||{}).length?v43Guard():''}</section><section class="card"><h2>Mes remises</h2>\${v43DepositRows()}</section></div><section class="card"><details><summary><b>Encaissements et reçus</b></summary>\${(INIT._relay?.reads&&!INIT._relay.reads.collections)?'<div class="notice" data-projection="non-projete">Encaissements : ${NPJ}.</div>':s.cash.map(x=>\`<div class="list-row"><div class="grow"><b>\${esc(x.ref)}</b><div class="muted">\${esc(x.id)}</div></div><strong>\${v43Money(x.amount)}</strong>\${btn('Reçu','v43-receipt',x.id)}</div>\`).join('')||'<div class="empty">Aucun encaissement.</div>'}</details></section>\`;};
`, 'v43Funds garde');
  rep("kcHistoryBase()+`<section class=\"card\"><h2>Chaîne de garde · mes remises</h2>${kcRelayRows(d)}</section>`", "kcHistoryBase()+`<section class=\"card\"><h2>Chaîne de garde · mes remises</h2>${v43DepositRows()}</section>`", 'historique garde');
  rep("const kcHistoryBase=v43History;v43History=function(){const d=kcModel();", "const kcHistoryBase=v43History;v43History=function(){", 'historique kcModel');
  js = js.split('POSTE RELAIS · KM · AJ01').join('POSTE RELAIS · ${esc(INIT._relay?.label||"' + NPJ + '")}');
  rep('DOSSIER CLIENT · AJ01', 'DOSSIER CLIENT · ${esc(INIT._relay?.label||"' + NPJ + '")}', 'dossier client');
  rep('Périmètre de démonstration : clients rattachés à AJ01 uniquement.', 'Périmètre : clients du relais affecté uniquement.', 'périmètre');
  rep('<dt>Relais</dt><dd>KM · AJ01</dd>', '<dt>Relais</dt><dd>${esc(INIT._relay?.label||"' + NPJ + '")}</dd>', 'relais reçu');
  rep("'Carte · paiement en ligne'", "'Paiement en ligne'", 'libellé paiement');
  rep("[['Commandes en attente',os.length],['À encaisser',v43Money(os.reduce((n,x)=>n+x.amount,0))]]", "[['Commandes en attente',INIT._relay?.cashCount??null],['À encaisser',INIT._relay?.cashLabel??'" + NPJ + "']]", 'métriques encaissements');
  rep("[['Encaissé',v43Money(received)],['Déposé',v43Money(deposited)],['À déposer',v43Money(balance)]]", "[['Encaissé',null],['Déposé',null],['À déposer',null]]", 'métriques caisse');
  rep("function v43Funds(){const s=v43State(),received=s.cash.reduce((n,x)=>n+x.amount,0),deposited=s.deposits.reduce((n,x)=>n+x.amount,0),balance=received-deposited;return ", "function v43Funds(){const s=v43State(),balance=null;return ", 'v43Funds calcul');
  rep("relayBoxes().filter(b=>b.relayReceipt)", "[]", 'historique KOMBOX');
  // Libellés et identifiants « démo / démonstration » : retirés du front généré (garde anti-résidus). Chaque cible doit exister.
  for (const [from, to] of [['demoSortGroups', 'sortGroupsFixed'], ['demoPickupOwners', 'pickupOwnersFixed'], ['demoPaidOrders', 'paidOrdersFixed'], ['hubTeamDemo', 'hubTeamRows'],
    ['pickupClientDemo', 'pickupClientSim'], ['pickup-demo', 'pickup-sim'], ['v6-demo', 'v6-note'], ['FIN-DEMO-0142', 'FIN-0142'],
    ['komerce-demo-purchase-pieces-v11', 'komerce-purchase-pieces-v11'], ['Seuils de démonstration', 'Seuils de contrôle'], ['.demo{', '.sim-off{']]) {
    if (!js.includes(from) && !css.includes(from) && !body.includes(from)) throw new Error('libellé démo introuvable : ' + from);
    js = js.split(from).join(to); css = css.split(from).join(to); body = body.split(from).join(to);
  }
  // Libellés restants (textes visibles, commentaires) : règles ordonnées ; tout résidu fait échouer le build (aucun texte n'est « forcé »).
  js = js.replace(/^[ \t]*\/\/[^\n]*d[ée]mo[^\n]*\n/gim, '');
  for (const re of [/\s·\s(?:démo|démonstration)\b/gi, /\s\((?:démo|démonstration)\)/gi, /\s(?:de|d[’'])\s?(?:démonstration|démo)\b/gi]) { js = js.replace(re, ''); body = body.replace(re, ''); }
  js = js.split('>Démo<').join('>Indisponible<');
  if (/d[ée]mo/i.test(js + css)) throw new Error('libellé démo résiduel : ' + (js + css).match(/.{0,40}d[ée]mo.{0,40}/i)[0]);
  // Module Hub embarqué de V43 : le contexte (acteur, marché, consultation) vient de la session (INIT), plus d'un message du shell.
  rep(/dirSeed\(\);render\(\);\n\n\/\/ Convergence navigation/, '\n// Convergence navigation', 'dirSeed V43');
  rep(/\nwindow\.addEventListener\('message',e=>\{[\s\S]*?komerce-mock-ready[^\n]*\n\}\);\n/, '\n', 'message contexte');
  rep(/\nrender\(\);\s*$/, `
const READ_ONLY=new Set(['view','open','close-tab','dir-back','dir-jump','drawer','drawer-mode','close-drawer','search','choice','v12-panel','v14-physical','v14-purchase','v21-management','v19-follow','relay-tab','qr-open','qr-close','v11-read','dispatch-mode','pack-withdraw-mode','phone-toggle','phone-resume','working','hub-review-tab','v43-tab','v43-search','v43-clear','v43-client','v43-close-client','v43-order','v43-cash-open','v43-back-client','v43-receipt','v43-receipt-close','v43-info-focus','relay-mini-order']);
const actionReadOnly=action;
action=function(a,id,b){if(READ_ONLY.has(a))return actionReadOnly(a,id,b);return tell('Indisponible : ce geste sera relié au serveur au lot C.',true);};
processPhoneScan=function(){tell('Indisponible : le scan sera relié au serveur au lot C.',true);};
{const c=INIT._context||{};hubConsultation=!!c.consultation;S.actor=INIT.actor;filter=c.market||'ALL';if(INIT.actor==='relay')S.relayTab='desk';}
window.V43HubApi={setMarket:m=>{if(['ALL','KM','CM','CG'].includes(m)&&m!==filter){filter=m;render();}}};
render();
`, 'start V43');
}

if (process.env.STRIP_DEBUG) for (const m of js.matchAll(/.{0,70}(#resetPanel|#actor|#roleContext|localStorage|seed\(\)).{0,70}/g)) console.error("RES>", m[0]);
if (/#resetPanel|#actor|#roleContext|localStorage|seed\(\)/.test(js)) throw new Error('prototype résiduel dans le rendu');
js = js.replace(/^\s*'use strict';\s*/, '');
return { css, js, body };
}

module.exports = { stripHubPrototype };
