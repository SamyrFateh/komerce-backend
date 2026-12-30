(function(root){
 'use strict';
 // Recette du responsable de marché : une mission à la fois, sur les vrais écrans. Aucune écriture serveur, aucun droit ajouté.
 // Les constats restent dans ce navigateur jusqu'au bilan ; les relevés viennent des lectures déjà ouvertes à la personne.
 const CHAPTERS={marche:'Mon marché est prêt',vendre:'Je mets en vente',suivre:'Je suis une commande',argent:'Je contrôle l’argent',imprevus:'Je gère les imprévus'};
 const D=m=>'/api/market-delegation/markets/'+m+'/',A='/api/admin/';
 // Relevés : [adresse, réponse => [[libellé, nombre]…]].
 const READ={
  equipe:[m=>D(m)+'team',x=>[['Personnes dans l’équipe',(x.members||[]).filter(p=>p.status!=='revoked').length]]],
  relais:[m=>D(m)+'network/relais',x=>[['Relais actifs',(x.relais||[]).filter(r=>r.is_active).length]]],
  prestataires:[m=>D(m)+'network/providers',x=>[['Prestataires',(x.providers||[]).length]]],
  catalogue:[m=>D(m)+'catalog/exposure?price_state=decided&price_page=1',x=>[['À publier',x.summary.undecided_products],['En vente',x.summary.exposed_products]]],
  commandes:[m=>A+'dashboard/orders/market/'+m+'?view=records&queue=all&page=1&search=',x=>[['Commandes',x.pagination.total]]],
  clients:[m=>A+'entities/clients/market/'+m+'?page=1&search=',x=>[['Clients',x.pagination.total]]],
  relaisJour:[m=>A+'workspaces/operations/market/'+m,x=>[['À encaisser',x.summary.relay_cash_pending],['À remettre',x.summary.relay_to_collect]]],
  caisse:[m=>A+'workspaces/accounting/market/'+m,x=>[['Transferts à traiter',x.summary.transfers_to_act],['Détenteurs en retard',x.summary.holders_overdue]]],
  alertes:[m=>A+'action-center/market/'+m,x=>[['Alertes ouvertes',x.summary.total_active]]],
  litiges:[m=>D(m)+'client-cases/disputes',x=>[['Litiges',(x.disputes||[]).length]]],
 };
 // id, chapitre, titre, menu, écran, droit, gestes, résultat attendu, options { writes, read }
 const MISSIONS=[
  ['pilotage','marche','Lire la situation de mon marché','Accueil › Mon marché','pilot','dashboard.market.read',['Regardez « Priorités immédiates », puis « Flux de la période ».','Changez la période en haut à droite : 7, 30 ou 90 jours.','Ouvrez une priorité avec son bouton « Voir… ».'],'Seul votre pays apparaît, dans votre monnaie, et chaque bouton mène au bon écran.'],
  ['equipe','marche','Vérifier mon équipe','Réseau › Organisation du marché','markets','team.read',['Ouvrez l’onglet « Équipe & accès ».','Relisez chaque personne et son rôle.'],'Tout le monde a le bon rôle ; personne n’appartient à un autre pays.',{read:'equipe'}],
  ['relais','marche','Vérifier mes relais','Réseau › Organisation du marché','markets','network.read',['Ouvrez l’onglet « Réseau & relais ».','Contrôlez le nom, l’adresse et le téléphone de chaque relais.'],'Un client saurait trouver chaque relais avec ces informations.',{read:'relais'}],
  ['prestataires','marche','Vérifier mes prestataires','Réseau › Prestataires','providers','network.read',['Relisez la liste des prestataires et des partenaires.'],'Seuls vos prestataires apparaissent.',{read:'prestataires'}],
  ['produits','vendre','Mettre un produit en vente','Produits › Catalogue','catalog','catalog.expose',['Ouvrez l’onglet « À publier », puis un produit.','Indiquez votre prix : la fiche montre ce qu’il vous reste par pièce.','« Publier ».'],'Le produit passe dans « En vente ».',{writes:true,read:'catalogue'}],
  ['boutique','vendre','Le voir comme un client','Votre boutique','boutique','catalog.expose',['Cherchez le produit que vous venez de publier.','Ouvrez-le : photo, nom, prix et choix possibles.'],'Le prix affiché est exactement le vôtre.'],
  ['prix','vendre','Changer un prix','Produits › Catalogue','catalog','pricing.decide',['Ouvrez l’onglet « En vente », puis le produit.','Changez le prix, puis « Enregistrer le prix ».'],'La liste et la boutique montrent le nouveau prix.',{writes:true}],
  ['retrait','vendre','Retirer un produit, puis le remettre','Produits › Catalogue','catalog','catalog.expose',['Dans « En vente », ouvrez le produit, puis « Retirer de la vente ».','Vérifiez qu’il a disparu de la boutique.','Il est maintenant en bas de « En vente », marqué « Retiré de la vente » : rouvrez-le, puis « Remettre en vente ».'],'Il disparaît, puis revient avec le même prix.',{writes:true,read:'catalogue'}],
  ['commande','suivre','Retrouver une commande','Commandes › Commandes','orders','dashboard.market.read',['Faites passer une commande dans votre boutique, avec paiement au relais.','Actualisez cet écran et ouvrez la commande par sa référence.'],'Le client, les articles, le relais et le montant sont exacts.',{writes:true,read:'commandes'}],
  ['clients','suivre','Retrouver un client','Commandes › Clients','clients','client.read',['Cherchez le client de cette commande, puis ouvrez sa fiche.'],'Sa commande y figure ; aucun client d’un autre pays n’apparaît.',{read:'clients'}],
  ['transport','suivre','Savoir où en sont les commandes','Accueil › Chaîne opérationnelle','ops','operations.read',['Lisez les six étapes, de la commande à la remise.','Cliquez sur une étape pour voir ses commandes.'],'Vous savez dire où est chaque commande et ce qui la bloque.'],
  ['hub','suivre','Suivre la préparation au Hub','Logistique › Suivi Hub','hub','operations.read',['Cherchez votre commande, puis « Voir ».'],'Son étape correspond à ce que le Hub a réellement fait.'],
  ['remise','suivre','Suivre la remise au client','Logistique › Suivi des relais','relay','operations.read',['Ouvrez « Réception & tri », puis « Remise client ».'],'Une commande n’est à remettre que si le relais l’a reçue et encaissée.',{read:'relaisJour'}],
  ['ventes','argent','Lire mes ventes','Commandes › Ventes','commerce','dashboard.market.read',['Comparez les ventes payées et les paiements en attente.'],'Les chiffres correspondent aux commandes que vous connaissez.'],
  ['caisse','argent','Savoir qui détient l’argent','Argent › Finance & caisse','cash','finance.read',['Dans « Situation », lisez « Qui détient l’argent ».','Ouvrez « Trésorerie », puis « Journal & rapprochement ».'],'Chaque montant a un responsable, et vous repérez les retards.',{read:'caisse'}],
  ['resultat','argent','Comprendre mon résultat','Argent › Atelier économique','eco','pricing.read',['Lisez « Situation », puis ouvrez « Rentabilité ».'],'Vous savez expliquer votre résultat, ou dire ce qui manque pour le calculer.'],
  ['alertes','imprevus','Traiter une alerte','Accueil › Alertes & exceptions','action','decision_signal.manage',['Ouvrez une alerte et prenez-la en charge.'],'L’alerte change d’état et votre nom y figure.',{writes:true,read:'alertes',empty:'Aucune alerte'}],
  ['litige','imprevus','Répondre à un litige','Commandes › Clients','clients','client.case.handle',['Descendez à « Litiges clients » et ouvrez un dossier.'],'Vous comprenez la demande du client et la décision possible.',{read:'litiges',empty:'Aucun litige'}],
  ['invendus','imprevus','Examiner un invendu','Produits › Fournisseurs & stock local','stock','operations.read',['Dans « Stock local », ouvrez l’onglet « Invendus ».'],'Vous savez d’où vient l’article et ce qu’on peut en faire.',{empty:'Aucun invendu'}],
 ].map(([id,chapter,title,menu,page,right,how,expect,o={}])=>({id,chapter,title,menu,page,right,how,expect,writes:o.writes===true,read:o.read||null,empty:o.empty||null}));
 const VERDICTS={ok:'Ça marche',ko:'Problème',na:'Pas possible',rien:'Rien à traiter'},NOTE_MAX=500,KEY='km-v44-recette-marche:',OLD='km-v44-manager-recipe:',SHOTS='/dashboards/v44/bridge/gestes/';
 /** « Rien à traiter » n'existe que là où l'écran peut légitimement être vide : une alerte, un litige, un invendu. */
 const choicesOf=m=>Object.entries(VERDICTS).filter(([id])=>id!=='rien'||m.empty).map(([id,text])=>[id,id==='rien'?m.empty:text]);
 const byId=id=>MISSIONS.find(m=>m.id===id)||null;
 /** Admin central : voit la recette de chaque pays ; responsable : ses droits délégués sur ce pays. */
 const scope=(caps,market)=>['admin','market_operator'].includes(caps?.role)?(caps.markets||[]).find(m=>m.market_code===market&&/^[A-Z]{2}$/.test(market))||null:null;
 function allowed(mission,caps,market){
  const row=scope(caps,market);if(!row)return false;
  return (mission.page==='boutique'||(caps.destinations||[]).includes(mission.page))&&(caps.role==='admin'?caps.central===true:(row.capabilities||[]).includes(mission.right));
 }
 const urlOf=(mission,market)=>mission.page==='boutique'?'/boutique/?market='+encodeURIComponent(market):'/admin#page='+mission.page+'&market='+encodeURIComponent(market);
 const facts=raw=>Array.isArray(raw)&&raw.every(f=>Array.isArray(f)&&typeof f[0]==='string'&&Number.isFinite(f[1]))?raw.slice(0,3).map(f=>[f[0].slice(0,40),f[1]]):null;
 function clean(raw){
  const out={active:null,start:null,small:false,answers:{}};if(!raw||typeof raw!=='object')return out;
  if(byId(raw.active))out.active=raw.active;out.small=raw.small===true;
  if(byId(raw.start?.id)&&facts(raw.start.facts))out.start={id:raw.start.id,facts:facts(raw.start.facts)};
  for(const m of MISSIONS){const a=raw.answers?.[m.id];if(a&&Object.hasOwn(VERDICTS,a.verdict)&&(a.verdict!=='rien'||m.empty)&&typeof a.note==='string')out.answers[m.id]={verdict:a.verdict,note:a.note.slice(0,NOTE_MAX),at:String(a.at||''),seen:typeof a.seen==='string'?a.seen.slice(0,200):''};}
  return out;
 }
 const canSave=(verdict,note)=>Object.hasOwn(VERDICTS,verdict)&&(['ok','rien'].includes(verdict)||String(note||'').trim().length>=3);
 /** Relevé lisible, avec le changement constaté depuis l'ouverture de la mission. */
 const tell=(now,before)=>(now||[]).map(([label,n],i)=>label+' : '+(before?.[i]?.[0]===label&&before[i][1]!==n?before[i][1]+' → '+n:n)).join(' · ');
 const store=(owner,market,storage)=>({
  read(){try{return clean(owner?JSON.parse(storage.getItem(KEY+owner+':'+market)||storage.getItem(OLD+owner+':'+market)||'null'):null);}catch{return clean(null);}},
  write(state){try{if(!owner)return false;storage.setItem(KEY+owner+':'+market,JSON.stringify(state));return true;}catch{return false;}},
 });
 async function measure(json,mission,market){const r=READ[mission.read];if(!r)return null;try{return facts(r[1](await json(r[0](encodeURIComponent(market)))));}catch{return null;}}
 const next=(state,caps,market,from)=>{const at=MISSIONS.findIndex(m=>m.id===from),order=[...MISSIONS.slice(at+1),...MISSIONS.slice(0,at+1)];return order.find(m=>allowed(m,caps,market)&&!state.answers[m.id])||null;};
 function report(place,state,caps,market,date){
  const count=v=>MISSIONS.filter(m=>state.answers[m.id]?.verdict===v).length,open=MISSIONS.filter(m=>allowed(m,caps,market)&&!state.answers[m.id]).length;
  const lines=['Recette du responsable de marché · '+place,'Date : '+date,count('ok')+' réussie(s) · '+count('ko')+' problème(s) · '+count('na')+' impossible(s) · '+(count('rien')?count('rien')+' sans objet · ':'')+open+' à faire'];
  const add=m=>{const a=state.answers[m.id];lines.push('- '+m.title+' : '+(a?a.verdict==='rien'?m.empty:VERDICTS[a.verdict]:allowed(m,caps,market)?'À faire':'Droit non attribué'));if(a?.note)lines.push('  '+a.note);if(a?.seen)lines.push('  Relevé Komerce : '+a.seen);};
  // Les problèmes d'abord : c'est ce que Komerce doit lire en premier.
  const bad=MISSIONS.filter(m=>['ko','na'].includes(state.answers[m.id]?.verdict));if(bad.length){lines.push('','À CORRIGER');bad.forEach(add);}
  for(const [key,label] of Object.entries(CHAPTERS)){const rest=MISSIONS.filter(m=>m.chapter===key&&!bad.includes(m));if(rest.length){lines.push('',label.toUpperCase());rest.forEach(add);}}
  return lines.concat('','Constats de la personne, sans valeur de certification.').join('\n');
 }
 const tools=doc=>{const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
  return {el,button:(text,parent,cls,fn)=>{const b=el('button',text,parent,cls);b.type='button';b.addEventListener('click',fn);return b;}};};
 const record=(state,id,verdict,note,seen)=>{state.answers[id]={verdict,note:String(note||'').trim(),at:new Date().toISOString(),seen:seen||''};if(state.active===id)state.active=null;if(state.start?.id===id)state.start=null;};

 /** Page de la recette : la liste toujours visible, la mission ouverte à côté. */
 function mountPage({caps,market,place,owner,json,host,quit,win=root,doc=root.document}){
  const {el,button}=tools(doc),box=store(owner,market,win.localStorage),state=box.read();let shown=null,done=false,now=null,turn=0,draft=null;
  const usable=MISSIONS.filter(m=>allowed(m,caps,market)),save=()=>box.write(state),kept=Boolean(owner)&&save();
  const select=(id,scroll)=>{shown=id;done=!id;now=null;draft=null;draw();const m=byId(id);if(scroll)host.querySelector('[data-mission]')?.scrollIntoView({block:'start'});
   if(m?.read&&allowed(m,caps,market)){const mine=++turn;void measure(json,m,market).then(f=>{if(mine===turn&&shown===id){now=f;const t=host.querySelector('[data-seen]');if(t&&f){t.textContent='Komerce lit maintenant : '+tell(f,state.start?.id===id?state.start.facts:null);t.hidden=false;}}});}};
  function judge(card,m){
   const a=draft||state.answers[m.id]||{verdict:'',note:''},zone=el('div',null,card,'judge');el('h3','Votre constat',zone);
   const choices=el('div',null,zone,'choices');choices.setAttribute('role','group');choices.setAttribute('aria-label','Votre constat');
   const label=el('label','Qu’est-ce qui ne va pas ?',zone,'field'),note=el('textarea',null,label);note.rows=2;note.maxLength=NOTE_MAX;note.value=a.note;note.placeholder='Ce que vous avez vu. Pas de nom ni de téléphone de client.';
   const keep=v=>{record(state,m.id,v,note.value,now&&tell(now,state.start?.id===m.id?state.start.facts:null));save();select(next(state,caps,market,m.id)?.id||null,true);};
   const actions=el('div',null,zone,'actions'),ok=button('Enregistrer et continuer',actions,'primary',()=>keep(verdict));
   // « Ça marche » suffit : la mission suivante s'ouvre. Un problème demande une phrase.
   let verdict=a.verdict;const sync=()=>{ok.disabled=!canSave(verdict,note.value);label.hidden=actions.hidden=!['ko','na'].includes(verdict);for(const b of choices.children)b.setAttribute('aria-pressed',String(b.dataset.verdict===verdict));};
   for(const [id,text] of choicesOf(m)){const b=button(text,choices,'',()=>{if(['ok','rien'].includes(id)){note.value='';keep(id);return;}verdict=id;draft={verdict,note:note.value};sync();note.focus();});b.dataset.verdict=id;}
   note.addEventListener('input',()=>{draft={verdict,note:note.value};sync();});sync();
  }
  function mission(card,m){
   card.dataset.mission=m.id;const at=usable.indexOf(m);el('div',CHAPTERS[m.chapter]+(at>=0?' · mission '+(at+1)+' sur '+usable.length:''),card,'muted');const h=el('h2',m.title,card);h.tabIndex=-1;
   if(!allowed(m,caps,market)){el('p','Votre compte n’a pas ce droit sur ce marché. Le bilan le signalera ; demandez-le à la direction si vous en avez besoin.',card);return;}
   el('p',m.menu,card,'where');const list=el('ol',null,card,'how');for(const line of m.how)el('li',line,list);
   const box=el('div',null,card,'now');el('p','Vous devez voir : '+m.expect,box);
   const seen=el('p','',card,'muted');seen.dataset.seen='';seen.hidden=true;
   if(m.writes)el('p','Ce geste modifie réellement votre marché.',card,'real');
   const actions=el('div',null,card,'actions'),open=el('a','Ouvrir l’écran',actions,'button primary');open.href=urlOf(m,market);if(m.page==='boutique'){open.target='_blank';open.rel='noopener';}
   open.addEventListener('click',()=>{state.active=m.page==='boutique'?null:m.id;state.small=false;state.start=now?{id:m.id,facts:now}:null;save();});
   judge(card,m);
   if(m.page!=='boutique'){const a=el('a',null,card,'shot'),img=el('img',null,a);a.href=img.src=SHOTS+'marche-'+m.id+'-1.webp';a.target='_blank';a.rel='noopener';img.alt='Écran « '+m.menu+' »';img.width=1440;img.height=900;img.loading='lazy';img.addEventListener('error',()=>a.remove());}
  }
  function summary(card){
   const text=()=>report(place,state,caps,market,new Date().toLocaleDateString('fr-FR')),n=v=>MISSIONS.filter(m=>state.answers[m.id]?.verdict===v).length,left=usable.filter(m=>!state.answers[m.id]).length;
   card.dataset.mission='bilan';const h=el('h2',left?'Mon bilan · en cours':'Mon bilan',card);h.tabIndex=-1;const tiles=el('div',null,card,'tiles');for(const [v,t] of [[n('ok'),'réussies'],[n('ko'),'problèmes'],[n('na'),'impossibles'],...(n('rien')?[[n('rien'),'sans objet']]:[]),[left,'à faire']]){const d=el('div',null,tiles);el('strong',v,d);el('span',t,d);}
   const bad=MISSIONS.filter(m=>['ko','na'].includes(state.answers[m.id]?.verdict));if(bad.length){el('h3','À corriger',card);const ul=el('ul',null,card,'bad');for(const m of bad){const li=el('li',null,ul);button(m.title,li,'link',()=>select(m.id,true));el('span',' — '+state.answers[m.id].note,li);}}
   const said=el('p','',card,'muted');said.setAttribute('role','status');const actions=el('div',null,card,'actions');
   if(typeof win.navigator.share==='function')button('Envoyer mon bilan',actions,'primary',async()=>{try{await win.navigator.share({title:'Recette '+place,text:text()});}catch{/* Partage annulé : rien n'est perdu. */}});
   button('Copier',actions,typeof win.navigator.share==='function'?'':'primary',async()=>{try{await win.navigator.clipboard.writeText(text());said.textContent='Bilan copié. Collez-le dans un message à Komerce.';}catch{said.textContent='Copie impossible : téléchargez le bilan.';}});
   button('Télécharger',actions,'',()=>{const url=win.URL.createObjectURL(new win.Blob([text()],{type:'text/plain;charset=utf-8'})),a=el('a',null,doc.body);a.href=url;a.download='recette-responsable-'+market+'.txt';a.click();a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);});
   button('Tout recommencer',actions,'',()=>{if(win.confirm('Effacer vos réponses et recommencer ?')){Object.assign(state,clean(null));save();select(usable[0]?.id||null);}});
  }
  function draw(){
   host.replaceChildren();const answered=usable.filter(m=>state.answers[m.id]).length,top=el('div',null,host,'top');el('span',place+' · '+answered+' sur '+usable.length+' missions',top,'muted');const right=el('div',null,top,'actions tight');button('Mon bilan',right,'',()=>select(null,true));button('Quitter',right,'',()=>{state.active=null;save();quit();});
   const bar=el('div',null,host,'bar'),fill=el('i',null,bar);bar.setAttribute('role','progressbar');bar.setAttribute('aria-label','Progression');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax',usable.length);bar.setAttribute('aria-valuenow',answered);fill.style.width=(usable.length?100*answered/usable.length:0)+'%';
   if(!kept)el('p','Ce navigateur ne garde pas vos réponses : envoyez ou téléchargez le bilan avant de fermer.',host,'real');
   const trip=el('div',null,host,'trip'),nav=el('nav',null,trip,'card steps'),card=el('div',null,trip,'card');nav.setAttribute('aria-label','Missions');let chapter='';
   MISSIONS.forEach((m,i)=>{if(m.chapter!==chapter){chapter=m.chapter;el('h3',CHAPTERS[chapter],nav);}
    const a=state.answers[m.id],can=allowed(m,caps,market),b=button(null,nav,'',()=>{select(m.id,win.matchMedia('(max-width:899px)').matches);host.querySelector('[data-mission] h2')?.focus({preventScroll:true});});b.dataset.verdict=a?.verdict||(can?'':'off');if(m.id===shown)b.setAttribute('aria-current','step');
    el('i',a?({ok:'✓',ko:'!',na:'–',rien:'✓'})[a.verdict]:String(i+1),b);const t=el('span',m.title,b);if(a&&a.verdict!=='ok'||!can)el('small',a?a.verdict==='rien'?m.empty:VERDICTS[a.verdict]:'Droit non attribué',t);});
   if(done||!shown)summary(card);else mission(card,byId(shown));
  }
  select(state.active||next(state,caps,market,null)?.id||null);
 }

 /** Barre d'accompagnement : la mission ouverte suit la personne dans l'écran natif, où elle donne son constat. */
 async function mountBar({caps,json,owner,page=()=>'',win=root,doc=root.document}){
  if(doc.querySelector('[data-v44-guide]'))return null;
  const market=(caps?.markets||[]).map(m=>m.market_code).find(code=>scope(caps,code)&&store(owner,code,win.localStorage).read().active);if(!market)return null;
  const {el,button}=tools(doc),box=store(owner,market,win.localStorage),state=box.read(),bar=el('section',null,doc.body);bar.dataset.v44Guide='marche';bar.setAttribute('aria-label','Recette du responsable');doc.body.classList.add('v44-guide-open');
  let help=true,asking='',said='';const fit=typeof win.ResizeObserver==='function'?new win.ResizeObserver(()=>doc.documentElement.style.setProperty('--v44-guide-height',bar.getBoundingClientRect().height+'px')):null;fit?.observe(bar);
  const save=()=>box.write(state),close=()=>{fit?.disconnect();doc.documentElement.style.removeProperty('--v44-guide-height');bar.remove();doc.body.classList.remove('v44-guide-open');};
  async function finish(m,verdict,note){const seen=tell(await measure(json,m,market),state.start?.id===m.id?state.start.facts:null);record(state,m.id,verdict,note,seen);const n=next(state,caps,market,m.id);said='« '+m.title+' » : '+(verdict==='rien'?m.empty:VERDICTS[verdict]).toLowerCase()+(seen?' · '+seen:'')+'.';asking='';state.active=n?.id||null;save();draw();}
  function draw(){
   const m=byId(state.active);bar.replaceChildren();bar.classList.toggle('is-small',state.small);
   const toggle=button(state.small?'Ma recette ▴':'Réduire',null,'v44-guide-toggle',()=>{state.small=!state.small;save();draw();});toggle.setAttribute('aria-expanded',String(!state.small));
   if(state.small){bar.append(toggle);return;}
   const text=el('div',null,bar,'v44-guide-text'),actions=el('div',null,bar,'v44-guide-actions');const s=el('span',said,text,'v44-guide-said');s.setAttribute('role','status');
   const back=()=>{const a=el('a',m?'Ma recette':'Voir mon bilan',actions,m?'':'primary');a.href=HOME+'?recette=1&market='+encodeURIComponent(market);};
   if(!m){el('strong','Toutes vos missions sont jouées.',text);back();button('Fermer',actions,'',close);return;}
   const here=page()===m.page;el('small',CHAPTERS[m.chapter]+' · '+m.menu,text);el('strong',m.title,text);
   if(!here){if(m.page==='boutique'){const a=el('a','Ouvrir la boutique',actions,'primary');a.href=urlOf(m,market);a.target='_blank';a.rel='noopener';}else button('Ouvrir l’écran',actions,'primary',async()=>{const f=await measure(json,m,market);state.start=f?{id:m.id,facts:f}:null;save();win.location.assign(urlOf(m,market));win.location.reload();});}
   else if(help){const list=el('ol',null,text,'v44-guide-how');for(const line of m.how)el('li',line,list);el('span','Vous devez voir : '+m.expect,text,'v44-guide-todo');}
   if(here||m.page==='boutique'){
    if(asking){const form=el('form',null,text,'v44-guide-note'),input=el('input',null,form);input.maxLength=NOTE_MAX;input.placeholder='Qu’est-ce qui ne va pas ?';input.setAttribute('aria-label','Qu’est-ce qui ne va pas ?');const ok=el('button','Enregistrer',form,'primary');ok.type='submit';ok.disabled=true;input.addEventListener('input',()=>{ok.disabled=!canSave(asking,input.value);});form.addEventListener('submit',e=>{e.preventDefault();if(canSave(asking,input.value))void finish(m,asking,input.value);});button('Annuler',form,'',()=>{asking='';draw();});input.focus();}
    else for(const [id,label] of choicesOf(m))button(label,actions,id==='ok'?'primary':'',()=>{if(['ok','rien'].includes(id))void finish(m,id,'');else{asking=id;draw();}});
    if(here){const b=button(help?'Masquer les gestes':'Voir les gestes',actions,'',()=>{help=!help;draw();});b.setAttribute('aria-expanded',String(help));}
   }
   back();actions.append(toggle);
  }
  let at=page();doc.addEventListener('click',()=>win.setTimeout(()=>{if(bar.isConnected&&!asking&&page()!==at){at=page();draw();}},400));draw();return {close};
 }
 const HOME='/dashboards/v44/bridge/commande-360.html';
 const api={CHAPTERS,MISSIONS,READ,VERDICTS,KEY,HOME,scope,allowed,urlOf,clean,canSave,tell,store,measure,next,report,mountPage,mountBar};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44ManagerRecipe=api;
})(typeof window!=='undefined'?window:globalThis);
