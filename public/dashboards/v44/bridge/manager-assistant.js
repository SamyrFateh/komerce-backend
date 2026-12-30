(function(root){
 'use strict';
 // Assistant de recette du responsable de marché : il guide, la personne agit dans les vrais écrans.
 // Aucune écriture serveur, aucun droit ajouté. Les constats restent dans ce navigateur jusqu'à l'export.
 // id, titre, menu réel, droit requis, à faire, résultat attendu, modifie des données réelles
 const STEPS=[
  ['pilotage','Lire la situation de mon marché','Mon marché','dashboard.market.read','Regardez les priorités, les ventes et la période affichée.','Seul votre pays apparaît, dans votre monnaie.',false],
  ['alertes','Traiter une alerte','Alertes & exceptions','decision_signal.manage','Ouvrez une alerte et prenez-la en charge. S’il n’y en a aucune, choisissez « Pas possible ».','L’alerte change d’état et votre action reste visible.',true],
  ['equipe','Vérifier mon équipe','Organisation du marché','team.read','Ouvrez « Équipe & accès » et relisez la liste. Pour inviter un collègue : « Gérer l’équipe et les invitations ».','Chaque personne a le bon rôle ; aucune n’appartient à un autre pays.',false],
  ['relais','Vérifier mes relais','Organisation du marché','network.read','Ouvrez « Réseau & relais ». Contrôlez le nom, l’adresse et l’état de chaque relais.','Vos relais sont complets et actifs.',false],
  ['prestataires','Vérifier mes prestataires','Prestataires','network.read','Relisez la liste des prestataires de votre marché.','Les prestataires affichés sont bien les vôtres.',false],
  ['produits','Choisir un produit à vendre','Catalogue','catalog.expose','Dans « À publier », ouvrez un produit, fixez son prix, puis « Publier ».','Le produit devient visible dans votre boutique.',true],
  ['prix','Décider un prix','Catalogue','pricing.decide','Dans « En vente », ouvrez un produit, changez son prix, puis « Enregistrer le prix ».','La liste montre le nouveau prix et ce qu’il vous reste par pièce.',true],
  ['commande','Suivre une commande','Commandes','dashboard.market.read','Demandez à un collègue de commander dans votre boutique, puis retrouvez sa commande ici.','La commande affiche le bon montant, le bon relais et l’état du paiement.',true],
  ['clients','Retrouver un client','Clients','client.read','Cherchez le client de la commande et ouvrez sa fiche.','Vous retrouvez sa commande ; aucun client d’un autre pays n’apparaît.',false],
  ['hub','Suivre la préparation au Hub','Suivi Hub','operations.read','Repérez où en est la commande dans le tableau.','Sa position correspond à ce que le Hub a réellement fait.',false],
  ['transport','Suivre l’acheminement','Chaîne opérationnelle','operations.read','Regardez à quelle étape se trouvent les commandes de votre pays.','Les retards et blocages sont visibles.',false],
  ['remise','Suivre la remise au relais','Suivi des relais','operations.read','Ouvrez « Réception & tri », puis « Remise client ».','Une commande n’est à remettre que si le relais l’a reçue.',false],
  ['caisse','Contrôler l’argent','Finance & caisse','finance.read','Ouvrez « Garde cash » et comparez les montants encaissés et déposés.','Chaque montant a un responsable identifié.',false],
  ['invendus','Examiner un invendu','Stock local & invendus','operations.read','Ouvrez l’onglet « Invendus » et choisissez un article.','Vous comprenez d’où vient l’article et quelle décision est possible.',false],
  ['resultat','Comprendre mon résultat','Atelier économique','pricing.read','Ouvrez « Rentabilité ».','Vous comprenez ce qui compose le résultat, ou vous notez ce qui manque.',false],
 ].map(([id,title,menu,right,action,expected,writes])=>({id,title,menu,right,action,expected,writes}));
 const VERDICTS={ok:'Ça marche',ko:'Problème',na:'Pas possible'};
 const NOTE_MAX=500;
 const cleanState=raw=>{
  const out={at:0,answers:{}};
  if(!raw||typeof raw!=='object')return out;
  if(Number.isInteger(raw.at)&&raw.at>=0&&raw.at<=STEPS.length)out.at=raw.at;
  for(const s of STEPS){const a=raw.answers?.[s.id];if(a&&VERDICTS[a.verdict]&&typeof a.note==='string')out.answers[s.id]={verdict:a.verdict,note:a.note.slice(0,NOTE_MAX),at:String(a.at||'')};}
  return out;
 };
 const allowed=(step,rights)=>rights.includes(step.right);
 const canSave=(verdict,note)=>Boolean(VERDICTS[verdict])&&(verdict==='ok'||String(note||'').trim().length>=3);
 function report(market,state,rights,date){
  const count=v=>STEPS.filter(s=>state.answers[s.id]?.verdict===v).length;
  const lines=['Recette du responsable de marché · '+market,'Date : '+date,
   count('ok')+' réussie(s) · '+count('ko')+' problème(s) · '+count('na')+' impossible(s) · '+STEPS.filter(s=>!state.answers[s.id]).length+' non jouée(s)',''];
  STEPS.forEach((s,i)=>{const a=state.answers[s.id];
   lines.push((i+1)+'. '+s.title+' : '+(a?VERDICTS[a.verdict]:allowed(s,rights)?'Non jouée':'Droit non attribué'));
   if(a?.note)lines.push('   '+a.note);});
  return lines.concat('','Constats de la personne, sans valeur de certification.').join('\n');
 }
 async function open({caps,market,doc=root.document,win=root}={}){
  const old=doc.querySelector('[data-v44-manager-assistant]');if(old){old.querySelector('h2')?.focus();return;}
  const markets=(caps?.markets||[]).filter(m=>/^[A-Z]{2}$/.test(m.market_code));
  const scope=markets.find(m=>m.market_code===market)||markets[0];
  if(caps?.role!=='market_operator'||!scope)return;
  const rights=scope.capabilities||[];
  let owner='';try{const r=await win.fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store'});if(r.ok){const me=await r.json();owner=String(me?.id||me?.user?.id||'');}}catch{}
  if(doc.querySelector('[data-v44-manager-assistant]'))return;
  const key='km-v44-manager-recipe:'+owner+':'+scope.market_code;
  let state=cleanState(null),kept=Boolean(owner);
  try{if(owner)state=cleanState(JSON.parse(win.localStorage.getItem(key)||'null'));}catch{kept=false;}
  const save=()=>{if(!owner)return;try{win.localStorage.setItem(key,JSON.stringify(state));}catch{kept=false;}};
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const button=(text,parent,cls,action)=>{const b=el('button',text,parent,cls);b.type='button';b.addEventListener('click',action);return b;};
  const panel=el('div',null,doc.body);panel.setAttribute('role','complementary');panel.dataset.v44ManagerAssistant='';panel.setAttribute('aria-label','Recette du responsable de marché');
  doc.body.classList.add('v44-assistant-open');
  const close=()=>{panel.remove();doc.body.classList.remove('v44-assistant-open');};
  let draft=null;
  const go=at=>{state.at=Math.max(0,Math.min(STEPS.length,at));draft=null;save();draw();panel.querySelector('h2')?.focus();};
  function draw(){
   panel.replaceChildren();
   const head=el('div',null,panel,'v44-assistant-head');el('strong','Ma recette · '+scope.market_code,head);
   const x=button('×',head,'v44-assistant-close',close);x.setAttribute('aria-label','Fermer l’assistant');
   const done=STEPS.filter(s=>state.answers[s.id]).length;
   const bar=el('progress',null,panel);bar.max=STEPS.length;bar.value=done;bar.setAttribute('aria-label',done+' étapes jouées sur '+STEPS.length);
   const body=el('div',null,panel,'v44-assistant-body');
   if(state.at>=STEPS.length){finish(body);return;}
   const s=STEPS[state.at],answer=draft||state.answers[s.id]||{verdict:'',note:''};
   el('p','Étape '+(state.at+1)+' sur '+STEPS.length,body,'v44-assistant-kicker');
   const h=el('h2',s.title,body);h.tabIndex=-1;
   if(!allowed(s,rights)){
    el('p','Ce droit ne vous est pas attribué sur ce marché. Passez à l’étape suivante ; le bilan le signalera.',body,'v44-assistant-note');
   }else{
    const target=[...doc.querySelectorAll('#nav button')].find(b=>b.textContent.trim()===s.menu);
    el('h3','1. Ouvrez l’écran',body);
    if(target)button('Ouvrir « '+s.menu+' »',body,'primary',()=>[...doc.querySelectorAll('#nav button')].find(b=>b.textContent.trim()===s.menu)?.click());
    else el('p','L’écran « '+s.menu+' » n’est pas dans votre menu. Choisissez « Pas possible ».',body);
    el('h3','2. Faites le geste',body);el('p',s.action,body);
    if(s.writes)el('p','Ce geste modifie réellement votre marché.',body,'v44-assistant-warning');
    el('h3','3. Vérifiez',body);el('p',s.expected,body);
    el('h3','4. Votre constat',body);
    const choices=el('div',null,body,'v44-assistant-choices');choices.setAttribute('role','group');choices.setAttribute('aria-label','Votre constat');
    const label=el('label',null,body);el('span','Commentaire (obligatoire si ça ne marche pas)',label);
    const note=el('textarea',null,label);note.rows=3;note.maxLength=NOTE_MAX;note.value=answer.note;note.placeholder='Ce que vous avez vu. Pas de nom ni de téléphone de client.';
    const record=button('Enregistrer et continuer',body,'primary',()=>{
     state.answers[s.id]={verdict:answer.verdict,note:note.value.trim(),at:new Date().toISOString()};go(state.at+1);});
    const sync=()=>{record.disabled=!canSave(answer.verdict,note.value);};
    for(const [id,text] of Object.entries(VERDICTS)){
     const b=button(text,choices,'',()=>{answer.verdict=id;draft={verdict:id,note:note.value};for(const n of choices.children)n.setAttribute('aria-pressed',String(n===b));sync();});
     b.dataset.verdict=id;b.setAttribute('aria-pressed',String(answer.verdict===id));
    }
    note.addEventListener('input',()=>{draft={verdict:answer.verdict,note:note.value};sync();});sync();
   }
   const nav=el('div',null,body,'v44-assistant-nav');
   button('← Précédent',nav,'',()=>go(state.at-1)).disabled=state.at===0;
   button(state.at===STEPS.length-1?'Voir le bilan →':'Passer →',nav,'',()=>go(state.at+1));
   button('Voir mon bilan',body,'v44-assistant-link',()=>go(STEPS.length));
   if(!kept)el('p','Vos réponses ne peuvent pas être gardées dans ce navigateur : téléchargez le bilan avant de fermer.',body,'v44-assistant-warning');
  }
  function finish(body){
   const h=el('h2','Mon bilan',body);h.tabIndex=-1;
   const text=()=>report(scope.market_code,state,rights,new Date().toLocaleDateString('fr-FR'));
   const list=el('ol',null,body,'v44-assistant-summary');
   STEPS.forEach((s,i)=>{const li=el('li',null,list),a=state.answers[s.id];button(s.title,li,'v44-assistant-link',()=>go(i));
    const t=el('span',a?VERDICTS[a.verdict]:allowed(s,rights)?'Non jouée':'Droit non attribué',li);if(a)t.dataset.verdict=a.verdict;});
   const said=el('p','',body);said.setAttribute('role','status');
   button('Copier le bilan',body,'primary',async()=>{try{await win.navigator.clipboard.writeText(text());said.textContent='Bilan copié. Collez-le dans un message à Komerce.';}catch{said.textContent='Copie impossible : téléchargez le bilan.';}});
   button('Télécharger le bilan',body,'',()=>{const url=win.URL.createObjectURL(new win.Blob([text()],{type:'text/plain;charset=utf-8'})),a=doc.createElement('a');a.href=url;a.download='recette-responsable-'+scope.market_code+'.txt';doc.body.append(a);a.click();a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);said.textContent='Bilan téléchargé.';});
   button('Tout recommencer',body,'v44-assistant-link',()=>{if(win.confirm('Effacer vos réponses et recommencer ?')){state=cleanState(null);go(0);}});
  }
  draw();panel.querySelector('h2')?.focus();
 }
 const api={STEPS,VERDICTS,cleanState,canSave,allowed,report,open};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44ManagerAssistant=api;
})(typeof window!=='undefined'?window:globalThis);
