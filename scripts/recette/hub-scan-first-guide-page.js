#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role          hub-scan-first-guide-page
 * @domain        logistics
 * @layer         script
 * @owner         backend-core
 * @purpose       Transforme le lot « guide » de la recette Hub Scan First (guide.json) en une page autonome : un geste à la fois, son code QR, le résultat attendu et le visa de l'utilisateur. Réutilisable par marché.
 * @inputs        guide.json, chemin de sortie
 * @db-write      none
 * @impact-areas  hub, test-only
 */
'use strict';
const fs = require('fs');
const QRCode = require('qrcode');

function gestures(lot, { stations, badge }) {
  const [A, B] = lot.pos; const [box1, box2] = lot.boxes; const post = (activity) => ({ link: go(`hub-poste?poste=${encodeURIComponent(stations[activity])}`), label: `Ouvrir le ${stations[activity]}` });
  const go = (path) => `https://komerce.co/admin/${path}`;
  return [
    ['Prendre le poste', 'Ouvrir le poste de tri', post('SORT'), '« Scanner le colis »', 'Comprends-tu tout de suite quoi faire, sans lire de menu ?'],
    ['Trier une pièce', 'Scanner le colis reçu', A.tag, 'Colis ouvert, 3 restants attendus'],
    ['Trier une pièce', 'Scanner la première pièce', A.labels[0].qr, `La destination s’affiche en très grand : ${box1.code}`, 'La destination se lit-elle à deux mètres ?'],
    ['Trier une pièce', 'Se tromper exprès de KomBox', box2.qr, 'Refus rouge, la bonne KomBox reste affichée', 'Le refus est-il assez visible et audible ?'],
    ['Trier une pièce', 'Scanner la bonne KomBox', box1.qr, 'Vert, 1 conforme, 2 restants'],
    ['Traiter un doublon', 'Rescanner la même pièce', A.labels[0].qr, '« Déjà compté », direction BAC JAUNE'],
    ['Traiter un doublon', 'Scanner le bac jaune', 'BAC JAUNE', 'Pièce isolée, rien n’est compté deux fois'],
    ['Traiter un défaut', 'Scanner la deuxième pièce', A.labels[1].qr, `Destination ${box1.code}`],
    ['Traiter un défaut', 'Signaler une tache', 'DEFAUT TACHE', 'La caméra s’ouvre, direction BAC ROUGE', 'Sans caméra, le poste doit te dire quoi faire quand même.'],
    ['Traiter un défaut', 'Prendre la photo', 'PHOTO', 'Photo associée (sans caméra : photo à compléter par le responsable)'],
    ['Traiter un défaut', 'Scanner le bac rouge', 'BAC ROUGE', 'Pièce isolée, 1 exception de plus'],
    ['KomBox pleine', 'Scanner la troisième pièce', A.labels[2].qr, `Destination ${box1.code}`],
    ['KomBox pleine', 'Dire que la KomBox est pleine', 'PLEIN', '« Scanner le contenant plein »'],
    ['KomBox pleine', 'Scanner la KomBox pleine', box1.qr, `Nouvelle destination automatique : ${box2.code}`, 'As-tu eu une décision à prendre ? Il ne devrait y en avoir aucune.'],
    ['KomBox pleine', 'Scanner la nouvelle KomBox', box2.qr, 'Vert, 0 restant'],
    ['KomBox pleine', 'Terminer le colis', 'TERMINE', '« Colis terminé »'],
    ['Pièce sans étiquette', 'Scanner le deuxième colis', B.tag, 'Colis ouvert, 1 restant'],
    ['Pièce sans étiquette', 'Scanner le code-barres du fournisseur', B.ean, '« Poser une étiquette … »'],
    ['Pièce sans étiquette', 'Scanner l’étiquette posée', B.labels[0].qr, `Destination ${box2.code}`],
    ['Pièce sans étiquette', 'Scanner la KomBox', box2.qr, 'Vert, 0 restant'],
    ['Pièce sans étiquette', 'Terminer le colis', 'TERMINE', '« Colis terminé »'],
    ['Fermeture', 'Changer de poste : Fermeture', post('PACK'), '« Scanner une KomBox », ton nom en bas de l’écran', 'Passer d’un poste à l’autre est-il assez simple ?'],
    ['Fermeture', 'Scanner la KomBox pleine', box1.qr, 'Le ticket s’imprime ; maritime : le poids est facultatif'],
    ['Fermeture', 'Envoyer un poids', '12.4 KG', '« 12,4 kg » (une balance connectée l’envoie toute seule)'],
    ['Fermeture', 'Scanner l’étiquette collée', box1.qr, 'KomBox fermée, « Porter au départ »'],
    ['Fermeture', 'Fermer une KomBox incomplète', box2.qr, 'Refus : une pièce est encore attendue', 'Comprends-tu pourquoi, et vers qui te tourner ?'],
    ['Fermeture', 'Autoriser comme responsable', { link: go('hub-responsable'), label: 'Ouvrir l’écran du responsable' }, `« Autoriser la fermeture » de ${box2.alias}, avec un motif`],
    ['Fermeture', 'Rescanner la KomBox', box2.qr, 'Acceptée, le ticket s’imprime'],
    ['Fermeture', 'Scanner son étiquette', box2.qr, 'KomBox fermée sans poids'],
    ['Départ', 'Changer de poste : Départ', post('SHIP'), '« Scanner une expédition »'],
    ['Départ', 'Scanner l’expédition', lot.shipment, 'Les KomBox à charger sont listées'],
    ['Départ', 'Charger la première KomBox', box1.qr, '1 chargée'],
    ['Départ', 'Terminer trop tôt', 'TERMINE', 'Avertissement : une KomBox reste à quai'],
    ['Départ', 'Charger la seconde', box2.qr, '2 chargées'],
    ['Départ', 'Terminer le chargement', 'TERMINE', '« Badge du transitaire » (un second TERMINE si d’autres KomBox attendent)'],
    ['Départ', 'Présenter le badge du transitaire', badge, 'Son nom s’affiche, rien n’est encore remis'],
    ['Départ', 'Confirmer la prise en charge', 'PRISE EN CHARGE', '« Départ remis »', 'La remise te paraît-elle assez sûre ?'],
    ['Kanban géant', 'Regarder le mural', { link: go('hub-mural'), label: 'Ouvrir le Kanban géant' }, 'Tes KomBox ont quitté l’écran ; le bac rouge et le bac jaune restent à traiter', 'Comprends-tu l’état du Hub en cinq secondes ?'],
    ['Responsable', 'Décider du défaut', { link: go('hub-responsable'), label: 'Ouvrir l’écran du responsable' }, `Pièce ${A.labels[1].alias} : motif obligatoire, puis « Remplacement attendu »`, 'Les décisions possibles sont-elles claires ?'],
  ];
}

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function page(guide, lot) {
  const list = []; const short = Object.fromEntries([...lot.pos.flatMap((p) => p.labels), ...lot.boxes].map((l) => [l.qr, l.alias])); // code de secours, plus court à taper
  for (const [chapter, title, code, expected, ask] of gestures(lot, guide)) {
    list.push({ chapter, title, expected, ask: ask || '', ...(typeof code === 'object' ? code : { code: short[code] || code, svg: await QRCode.toString(code, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) }) });
  }
  const data = JSON.stringify(list).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><title>Recette guidée du Hub ${esc(lot.market)}</title>
<meta name="claude:search" content="Recette guidée du poste de tri du Hub : un geste à la fois, avec son code QR à scanner, le résultat attendu et un visa conforme ou problème.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0b1c2e);--ink:light-dark(#142d49,#f1f5f9);--soft:light-dark(#475569,#b6c8d9);--field:light-dark(#eef3f8,#122a40);--line:light-dark(#c3d0dd,#38536c);--blue:light-dark(#1d4ed8,#8ab8ff)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 system-ui,sans-serif}
header{background:#142d49;color:#fff;padding:14px 20px;display:flex;gap:6px 20px;justify-content:space-between;flex-wrap:wrap;align-items:baseline}header b{font-size:19px}
main{max-width:1080px;margin:auto;padding:22px 16px 40px}#bar{height:8px;background:var(--field);border-radius:4px;overflow:hidden}#bar i{display:block;height:100%;background:#2563eb}
.step{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,360px);gap:28px;align-items:center;margin-top:22px}h1{font-size:clamp(30px,5vw,46px);line-height:1.08;margin:6px 0 18px}
.chapter{color:var(--soft);font-weight:600}.box{background:var(--field);border-radius:10px;padding:14px 16px;margin:10px 0}.box span{display:block;color:var(--soft);font-size:14px}
.code{background:#fff;border-radius:14px;padding:12px;text-align:center;color:#142d49;border:1px solid var(--line)}.code svg{width:100%;max-width:310px;height:auto}.code code{display:block;font:600 15px ui-monospace,monospace;overflow-wrap:anywhere}
button,a.open{font:600 16px system-ui;min-height:46px;padding:10px 16px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}a.open{display:block;background:#2563eb;color:#fff;text-align:center;text-decoration:none;border:0;padding:16px}
.acts{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}.ok{background:#15803d;color:#fff;border:0}.ko{background:#b91c1c;color:#fff;border:0}textarea{width:100%;min-height:64px;font:16px system-ui;padding:10px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
ol{padding-left:26px}li{margin:4px 0}li button{min-height:0;border:0;padding:2px 4px;background:none;font-weight:400;text-align:left}li[aria-current] button{font-weight:700;color:var(--blue)}.v-ok::marker{color:#16a34a;font-weight:700}.v-ko::marker{color:#dc2626;font-weight:700}
@media(max-width:760px){.step{grid-template-columns:minmax(0,1fr);gap:14px}}@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body>
<header><b>Recette guidée du Hub · ${esc(lot.market)}</b><span>Lot fictif ${esc(lot.run)}, relais ${esc(lot.relay)} · staging</span></header>
<main><div id="bar"><i></i></div><div class="step"><div><div class="chapter" id="chapter"></div><h1 id="title"></h1><div class="box"><span>Tu dois voir</span><strong id="expected"></strong></div><div class="box" id="askbox"><span>Ergonomie</span><div id="ask"></div></div>
<label for="note" class="chapter">Remarque</label><textarea id="note" placeholder="Ce qui t’a gêné, même un détail"></textarea>
<div class="acts"><button class="ok" id="ok">Conforme, suivant</button><button class="ko" id="ko">Problème, suivant</button><button id="prev">Précédent</button></div></div><div id="code"></div></div>
<p>Douchette : vise le code à l’écran. Sans douchette : copie le code, clique dans le poste, colle (Ctrl+V), puis Entrée.</p>
<h2>Les gestes</h2><ol id="list"></ol><div class="acts"><button id="copy">Copier mon bilan</button><button id="reset">Tout remettre à zéro</button></div><p id="msg" role="status"></p></main>
<script>{
const S=${data},K='komerce-hub-guide-${esc(lot.run)}',$=i=>document.getElementById(i);let st={at:0,v:{},n:{}};
try{st=JSON.parse(localStorage.getItem(K))||st}catch{}
const save=()=>{try{localStorage.setItem(K,JSON.stringify(st))}catch{}};
function draw(){const s=S[st.at];$('chapter').textContent=s.chapter+' · geste '+(st.at+1)+' sur '+S.length;$('title').textContent=s.title;$('expected').textContent=s.expected;$('askbox').hidden=!s.ask;$('ask').textContent=s.ask;$('note').value=st.n[st.at]||'';
const c=$('code');c.replaceChildren();if(s.link){const a=document.createElement('a');a.className='open';a.href=s.link;a.target='_blank';a.rel='noopener';a.textContent=s.label;c.append(a)}else{c.innerHTML='<div class="code">'+s.svg+'<code></code></div>';c.querySelector('code').textContent=s.code;const b=document.createElement('button');b.textContent='Copier le code';b.style.cssText='width:100%;margin-top:10px';b.onclick=async()=>{try{await navigator.clipboard.writeText(s.code);b.textContent='Copié : colle-le dans le poste, puis Entrée'}catch{b.textContent='Copie refusée : tape le code'}};c.append(b)}
document.querySelector('#bar i').style.width=100*Object.keys(st.v).length/S.length+'%';$('prev').disabled=!st.at;
$('list').replaceChildren(...S.map((x,i)=>{const l=document.createElement('li'),b=document.createElement('button');b.textContent=x.title+(st.v[i]==='ko'?' : problème':st.v[i]==='ok'?' : conforme':'');b.onclick=()=>{st.at=i;save();draw();scrollTo(0,0)};l.className=st.v[i]?'v-'+st.v[i]:'';if(i===st.at)l.setAttribute('aria-current','step');l.append(b);return l}))}
const mark=v=>{st.v[st.at]=v;if(st.at<S.length-1)st.at++;else $('msg').textContent='Recette terminée. Copie ton bilan et envoie-le-moi.';save();draw()};
$('ok').onclick=()=>mark('ok');$('ko').onclick=()=>mark('ko');$('prev').onclick=()=>{st.at--;save();draw()};$('note').oninput=e=>{st.n[st.at]=e.target.value;save()};
$('reset').onclick=()=>{st={at:0,v:{},n:{}};save();draw();$('msg').textContent='Visas effacés. Le lot du Hub, lui, garde ce qui a été scanné.'};
$('copy').onclick=async()=>{const t='Recette Hub ${esc(lot.market)} lot ${esc(lot.run)}\\n'+S.map((s,i)=>(i+1)+'. '+s.title+' : '+({ok:'conforme',ko:'PROBLÈME'}[st.v[i]]||'non joué')+(st.n[i]?' ('+st.n[i]+')':'')).join('\\n');try{await navigator.clipboard.writeText(t);$('msg').textContent='Bilan copié.'}catch{$('msg').textContent=t}};
draw()}</script></body></html>`;
}

async function main() {
  const [input, output] = process.argv.slice(2);
  const guide = JSON.parse(fs.readFileSync(input, 'utf8'));
  for (const lot of guide.lots) fs.writeFileSync(guide.lots.length > 1 ? output.replace(/(\.html)?$/, `-${lot.market}.html`) : output, await page(guide, lot));
}
if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { gestures, page };
