/* Généré par scripts/v43-front-build.js depuis le module Hub embarqué de la référence gelée V43 R1 (rendu Réception & tri / Remise repris par nom, modèle de la maquette remplacé par E : voir provenance.json). Ne pas éditer. */
(function (root) {
'use strict';
root.V43RelayReference = function (E) {
const esc = E.esc, btn = E.btn, stateTag = E.stateTag;
function relayPage(){const boxes=E.boxes(),received=boxes.filter(b=>b.relayReceipt),active=received.find(b=>b.id===E.active()&&!b.relayDone),arrived=boxes.filter(b=>b.arrival&&!b.relayReceipt),units=received.flatMap(E.boxContents),orders=[...new Set(units.map(E.relayOrder))];const pending=units.filter(u=>!u.relaySorted).length;const ready=units.filter(u=>u.relaySorted&&u.boxDone),pickupOrders=[...new Set(ready.map(E.relayOrder))],pickup=E.tab()==='pickup';const nav=`<nav class="tabs relay-tabs" aria-label="Espaces relais"><div class="tab ${!pickup?'active':''}">${btn('Réception & tri','relay-tab','tri')}</div><div class="tab ${pickup?'active':''}">${btn('Remise client ('+new Set(ready.filter(u=>!u.relayPickup).map(E.relayOrder)).size+')','relay-tab','pickup')}</div></nav>`;if(pickup)return nav+relayOrdersPanel(units,pickupOrders);const tile=b=>`<article class="dispatch-tile relay-tile v34-surface ${b.relayDone?'v34-done':''}"><div class="dispatch-qr">${E.qrBox(b.id)}</div><div class="dispatch-meta"><b class="code">${esc(b.id)}</b><p>${esc(b.ship)} · ${E.weight(b)}</p><strong class="${b.relayReceipt?'carrier-status':'carrier-pending'}">${b.relayDone?'✓ Tri confirmé':b.relayReceipt?'✓ Reçue · à trier':b.arrival?'À réceptionner':E.departed(b)?'En transit':'Départ attendu'}</strong></div></article>`;return nav+`<section class="card"><div class="eyebrow">POSTE RELAIS · ${esc(E.label())}</div><h1 class="title">Réception et tri</h1><div class="dispatch-summary"><div><small>KOMBOX à réceptionner</small><strong>${arrived.length}</strong></div><div><small>KOMBOX reçues</small><strong>${received.length}</strong></div><div><small>Articles à contrôler</small><strong>${pending}</strong></div><div><small>Commandes alimentées</small><strong>${orders.length}</strong></div></div></section><section class="card"><h2>KOMBOX confiées au relais</h2><p class="muted">Scanner une KOMBOX arrivée pour ouvrir son manifeste. Les autres peuvent arriver plus tard.</p><div class="dispatch-grid">${boxes.map(tile).join('')||E.noBoxes()}</div></section>${active?`<section class="card"><div class="row"><h2>Tri physique · ${esc(active.id)}</h2><span class="grow"></span>${stateTag(E.boxContents(active).filter(u=>u.relaySorted).length+'/'+E.boxContents(active).length+' contrôlés','green')}</div><p>Scanner chaque article. La lettre et le code de regroupement sont des repères de rangement facultatifs.</p><div class="dispatch-grid">${E.boxContents(active).map(u=>`<article class="dispatch-tile relay-tile v34-surface ${u.relaySorted?'v34-done':''}"><div class="dispatch-qr">${E.qrUnit(u)}</div><div class="dispatch-meta">${E.article(u)}<b>${esc(E.unitCode(u))}</b><p>Commande ${esc(E.relayOrder(u))}</p><strong class="${u.relaySorted?'carrier-status':'carrier-pending'}">${u.relaySorted?'✓ Contrôlé':'À contrôler'}</strong>${E.sortHint(u)}</div></article>`).join('')}</div><div class="footrow">${E.gesture('Confirmer le contrôle de cette KOMBOX')}</div></section>`:''}${ready.length?`<section class="card relay-transfer"><div class="row"><div><h2>${ready.length} article(s) contrôlé(s) · ${pickupOrders.length} commande(s)</h2><p class="muted">Articles transférés automatiquement vers Remise client.</p></div><span class="grow"></span>${btn('Ouvrir Remise client','v43-tab','pickup','primary')}</div></section>`:''}`;}
function relayOrdersPanel(units,orders){
const ready=u=>!!(u.relaySorted&&u.boxDone),p=E.session(), count=units.filter(E.available).length;
if(p){
const available=E.sessionUnits(),refs=E.sessionRefs(),total=E.sessionTotal(),left=Math.max(0,total-E.scanned());
const missing=E.missingLabel(p.ref);
const item=u=>`<article class="pickup-item v34-surface ${E.blocked(E.relayOrder(u))?'v34-error':''}"><div class="relay-order-qr">${E.qrUnit(u)}</div><div class="pickup-item-meta">${E.article(u)}<b class="code">${esc(E.unitCode(u))}</b><span class="muted">Commande ${esc(E.relayOrder(u))}</span>${E.sortHint(u)}<strong class="pickup-item-state">${E.blocked(E.relayOrder(u))?'Remise bloquée · contacter le responsable':'Suivi individuel non projeté · scanner les articles à remettre'}</strong></div></article>`;
return `<section class="card pickup-active" id="pickupActive"><div class="row"><div><div class="eyebrow">SESSION CLIENT · ${esc(E.label())}</div><h1 class="title">${p.authorized?'✓ Retrait autorisé':'Autorisation de retrait'}</h1><p class="muted">${esc(refs.join(' · '))}</p></div><span class="grow"></span>${btn('Quitter la remise','pickup-cancel')}</div>${!p.authorized?`<p>Scanner le QR client ou saisir son code de retrait à huit caractères.</p><div class="row"><input id="pickupCode" type="password" inputmode="text" maxlength="37" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Code à 8 caractères ou QR" aria-label="Code de retrait">${btn('Vérifier le code','pickup-auth',p.ref,'primary')}</div>`:`<div class="pickup-metrics"><div class="${left?'':'done'}"><small>Articles scannés pour remise</small><strong>${E.scanned()} / ${total}</strong><div class="pickup-progress"><i style="width:${total?Math.min(100,E.scanned()/total*100):0}%"></i></div><span>${left?left+' restant(s) à scanner':'Tous les articles disponibles sont scannés'}</span></div><div><small>Encore attendus</small><strong>${missing}</strong><span>Prochain retrait si nécessaire</span></div></div><h2>Articles disponibles de ce client</h2>${refs.map(ref=>`<div class="pickup-order-group"><h3>Commande ${esc(ref)}</h3><div class="pickup-items">${available.filter(u=>E.relayOrder(u)===ref).map(item).join('')}</div></div>`).join('')}<div class="pickup-footer"><div><b>${E.scanned()?`${E.scanned()} article(s) sélectionné(s)`:'Scanner les articles à remettre'}</b><div class="muted">${left?'Remise partielle autorisée.':'Vérifier les articles avant confirmation.'}</div></div><div class="pickup-actions">${btn('Confirmer la remise · '+E.scanned()+' article(s)','pickup-finish',p.ref,'good',!E.scanned())}</div></div>`}</section>`;
}
return `<section class="card relay-orders"><div class="row"><div><h2>Remise client</h2><p class="muted">Scanner le QR client pour ouvrir sa commande directement, ou sélectionner la commande et vérifier son code secret. Retrouver les articles, scanner et confirmer la remise.</p></div><span class="grow"></span>${stateTag(count+' unité(s) disponibles','green')}</div>${orders.map(ref=>{
const mine=units.filter(u=>E.relayOrder(u)===ref),expected=E.expected(ref),available=mine.filter(E.available),handed=mine.filter(u=>u.relayPickup);
const item=u=>`<article class="relay-order-unit v34-surface ${u.relayPickup?'v34-done':E.blocked(E.relayOrder(u))?'v34-error':''} ${ready(u)?'ready':'pending'}"><div class="relay-order-qr">${E.qrUnit(u)}</div><div class="relay-unit-meta">${E.article(u)}<b class="code">${esc(E.unitCode(u))}</b><small class="muted">${esc(u.box)}</small><strong class="${u.relayPickup||ready(u)?'carrier-status':'carrier-pending'}">${u.relayPickup?'✓ Remis au client':p?.ids.includes(u.id)?'✓ Scanné pour remise':ready(u)?'Disponible':'À contrôler'}</strong>${E.sortHint(u)}</div></article>`;
return `<article class="relay-order-card v34-surface ${E.blocked(ref)?'v34-error':''}"><div class="row"><h3>${esc(ref)}</h3><span class="grow"></span>${E.arrival(ref)}${btn('Préparer la remise','pickup-open',ref,'primary',!available.length||!!p)}</div><div class="relay-order-counts"><div><strong>${available.length}</strong><small>Disponibles</small></div><div class="ready-count"><strong>${handed.length}/${expected}</strong><small>Remis</small></div><div><strong>${E.missingLabel(ref)}</strong><small>Encore attendus</small></div></div>${E.blocked(ref)?'<p class="muted">Remise bloquée · contacter le responsable</p>':''}<div class="relay-order-grid">${mine.map(item).join('')}</div></article>`;
}).join('')||'<div class="empty">Aucun article contrôlé à préparer pour la remise.</div>'}<p class="muted">Les articles remis restent dans l’historique de leur commande.</p></section>`;}
function d8Parts(html){const t=document.createElement('template');t.innerHTML=html;return t.content;}
const v34Labels=['Achats','Réception Hub','Emballage','Expédition','Réception Relais'];
const v38Labels=['Commandes clients',...v34Labels];
const v38Names={done:'Terminée',active:'En cours',warn:'Attention',error:'Anomalie',future:'À venir'};
function v38Strip(states){return `<div class="v34-dossier-flow v38-flow" aria-label="Parcours du dossier">${states.map((s,i)=>`<div class="v34-step ${s}" data-stage="${i}" aria-label="${esc(v38Labels[i])} · ${v38Names[s]}"><i>${s==='done'?'✓':s==='future'?'·':i+1}</i><span>${v38Labels[i]}</span></div>`).join('')}</div>`;}
function v38Insert(html,states,selector){const frag=d8Parts(html);frag.querySelectorAll('.v34-dossier-flow').forEach(e=>e.remove());const head=selector&&frag.querySelector(selector);if(head)head.insertAdjacentHTML('afterend',v38Strip(states));else frag.prepend(d8Parts(v38Strip(states)));const t=document.createElement('template');t.content.append(frag);return t.innerHTML;}
const v38OldRelay=relayPage;
relayPage=function(){const html=v38OldRelay();if(E.tab()==='pickup')return html;return v38Insert(html,E.physical(),'.relay-tabs');};
const v41PreviousInsert=v38Insert;
v38Insert=function(html,states,selector){
 const frag=d8Parts(v41PreviousInsert(html,states,selector));
 const flow=frag.querySelector('.v38-flow'), title=frag.querySelector('h1.title');
 if(!flow||!title){const t=document.createElement('template');t.content.append(frag);return t.innerHTML;}
 const wrap=frag.querySelector('.v12wrap,.v37-order')||frag;
 if(wrap!==frag)wrap.classList.add('v41-unified');
 const group=title.closest('.top,.v12head'),identity=title.parentElement;
 const head=document.createElement('div');head.className='v41-head';
 const ident=document.createElement('div');ident.className='v41-identity';
 const meta=document.createElement('div');meta.className='v41-meta';
 const actions=document.createElement('div');actions.className='v41-actions';
 if(group){
  for(const n of [...identity.children])if(n!==title)meta.append(n);
  for(const n of [...group.children])if(n!==identity&&!n.matches('.grow:empty'))actions.append(n);
  const rest=group.parentElement;group.remove();if(rest.matches?.('.card')){rest.classList.add('v41-rest');if(!rest.children.length&&!rest.textContent.trim())rest.remove();}
 }else{
  // Transitaire and relay have title directly in the first card: leave their controls/KPIs intact.
  const prev=title.previousElementSibling,next=title.nextElementSibling;
  if(prev?.matches('.eyebrow'))meta.append(prev);
  if(next?.matches('p.muted'))meta.append(next);
  identity.classList.add('v41-rest');
 }
 ident.append(title,meta);head.append(ident);if(actions.childElementCount)head.append(actions);
 flow.remove();
 const nav=wrap.querySelector('.relay-tabs');if(nav){nav.after(head,flow);}else{wrap.prepend(head,flow);}
 const t=document.createElement('template');t.content.append(frag);return t.innerHTML;
};
const v42HeaderBase=v38Insert;
v38Insert=function(html,states,selector){
 const frag=d8Parts(v42HeaderBase(html,states,selector));
 const head=frag.querySelector('.v41-head');
 if(head){
  let actions=head.querySelector('.v41-actions');
  if(!actions){actions=document.createElement('div');actions.className='v41-actions';head.append(actions);}
  const carrier=head.querySelector('h1.title')?.textContent==='Atlas Transit';
  const partner=!!frag.querySelector('.relay-tabs')||carrier;
  if(carrier){const meta=head.querySelector('.v41-meta');const note=meta?.querySelector('p');if(note){const rest=frag.querySelector('.v41-rest');if(rest)rest.prepend(note);}const label=meta?.querySelector('.eyebrow');if(label)label.textContent='Partenaire externe · Démonstration';}
  if(partner){
   const summary=frag.querySelector('.dispatch-summary');
   if(summary){summary.classList.add('v42-head-metrics');actions.append(summary);}
   for(const rest of frag.querySelectorAll('.v41-rest'))if(!rest.children.length&&!rest.textContent.trim())rest.remove();
  }
 }
 const t=document.createElement('template');t.content.append(frag);return t.innerHTML;
};
const v43BaseRelay=relayPage;
relayPage=function(){if(['tri','pickup'].includes(E.tab())){const frag=d8Parts(v43BaseRelay());const nav=frag.querySelector('.relay-tabs');if(nav)nav.replaceWith(d8Parts(E.nav()));const t=document.createElement('template');t.content.append(frag);return t.innerHTML;}return '';};
return { page: () => relayPage() };
};
})(typeof window !== 'undefined' ? window : globalThis);
