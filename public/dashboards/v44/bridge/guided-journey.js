(function(root){
 'use strict';
 // Moteur unique du parcours guidé Commande 360° : étapes, preuves lues, contexte, barre d'accompagnement des écrans natifs.
 // Lecture seule. Seuls le marché, le circuit et la référence sont gardés ; la progression est toujours relue dans le dossier réel.
 const CIRCUITS={hub:'Import / Hub',local:'Stock local',mixte:'Mixte'};
 const REF=/^[A-Z]{2}-[A-Z0-9_-]{3,76}$/;
 const READY=['available','collected'],MOVING=['shipped','in_transit','arrived'];
 // seen : true = constaté, false = pas encore, null = le dossier de commande ne montre pas ce contrôle.
 const step=(id,lane,title,actor,page,todo,expect,seen,now)=>({id,lane,title,actor,page,todo,expect,seen,now});
 const count=(n,one,many)=>n+' '+(n>1?many:one);
 const PAY={paid:'payée',pending:'en attente de paiement',unpaid:'non payée'};
 const PRE=[
  step('relais','pre','Vérifier le relais','Responsable de marché','markets','Dans « Réseau & relais », vérifiez qu’un relais est actif sur votre marché.','Au moins un relais peut recevoir des commandes.',f=>f.relays===null?null:f.relays>0,f=>f.relays===null?'Relais non lisibles avec votre compte.':count(f.relays,'relais actif','relais actifs')+'.'),
  step('prix','pre','Vérifier le produit et son prix','Responsable de marché','eco','Dans l’Atelier économique, vérifiez le prix du produit que vous allez commander.','Un produit est en vente à un prix décidé pour votre marché.',f=>f.products===null?null:f.products>0,f=>f.products===null?'Catalogue non lisible.':count(f.products,'produit en vente','produits en vente')+'.'),
  step('boutique','pre','Passer la commande','Client','boutique','Commandez dans la boutique avec un compte client, puis indiquez ici la référence obtenue.','La commande existe sur votre marché.',f=>Boolean(f.order),f=>f.order?'Commande '+f.reference+'.':'Aucune commande associée.'),
  step('encaisser','pre','Encaisser','Agent relais','cash','Le relais retrouve la commande, reçoit les espèces et confirme l’encaissement.','La commande est payée une seule fois.',f=>f.paid,f=>'Commande '+(PAY[f.payment]||'au paiement « '+(f.payment||'non fourni')+' »')+'.'),
 ];
 const HUB=[
  step('achats','import','Préparer les achats','Hub · Achats','hub','Le Hub prépare un bon de commande par fournisseur.','Les bons fournisseurs existent.',f=>f.pos>0,f=>count(f.pos,'bon fournisseur','bons fournisseurs')+'.'),
  step('visa','import','Viser les engagements','Direction Hub','hub','La direction relit chaque bon et donne son visa motivé.','Chaque bon est visé.',()=>null),
  step('fournisseur','import','Confirmer le fournisseur','Hub · Achats','hub','Le Hub confirme l’achat. En recette, l’achat reste simulé.','Chaque bon est confirmé.',f=>f.pos>0&&f.posConfirmed===f.pos,f=>f.posConfirmed+' bon(s) confirmé(s) sur '+f.pos+'.'),
  step('reglement','import','Autoriser le règlement','Direction Hub ou Finance','cash','Le responsable autorise le règlement du fournisseur.','L’autorisation est tracée.',()=>null),
  step('reception','import','Réceptionner au Hub','Hub · Réception','hub','Le Hub contrôle les articles reçus et leur quantité.','Tous les bons sont reçus au Hub.',f=>f.pos>0&&f.posReceived===f.pos,f=>f.posReceived+' bon(s) reçu(s) sur '+f.pos+'.'),
  step('kombox','import','Constituer la KOMBOX','Hub · KOMBOX','hub','Étiquetez, scannez, pesez, puis fermez la KOMBOX.','La KOMBOX est fermée.',f=>f.packed||null,f=>f.packed?'Préparation Hub constatée.':'Préparation Hub pas encore constatée.'),
  step('depart','import','Remettre au transitaire','Hub · Expédition','shipping','Créez l’expédition, rattachez la KOMBOX et confirmez le départ.','Le colis est parti.',f=>f.shipped,f=>f.shipped?'Départ constaté.':'Le colis n’est pas encore parti.'),
  step('transport','import','Acheminer','Transitaire','shipping','Le transitaire scanne la prise en charge puis l’arrivée.','L’arrivée est constatée.',f=>f.arrived||null),
  step('douane','import','Dédouaner','Administration centrale · Douane','shipping','Enregistrez les documents et la mainlevée, puis la livraison locale.','La livraison au relais est autorisée.',()=>null),
 ];
 const LOCAL=step('preparation','local','Préparer le retrait','Relais ou logistique locale','stock','Préparez les articles réservés et confirmez leur présence au relais.','Les articles locaux sont au relais.',f=>f.ready>0,f=>count(f.ready,'colis prêt','colis prêts')+' au relais.');
 const RELAY=(id,lane,title,todo)=>step(id,lane,title,'Agent relais','relay',todo,'Tous les articles de la commande sont au relais.',f=>f.allReady,f=>f.ready+' colis prêt(s) sur '+f.parcels+' · '+f.assigned+' article(s) préparé(s) sur '+f.quantity+'.');
 const END=step('remise','end','Remettre au client','Agent relais et client','relay','Vérifiez le code du client, scannez chaque article et confirmez la remise.','La commande est remise en une seule fois.',f=>f.collected,f=>f.collected?'Commande remise.':'Commande pas encore remise.');
 function steps(circuit){
  if(circuit==='local')return [...PRE,LOCAL,END];
  if(circuit==='mixte')return [...PRE,LOCAL,...HUB,RELAY('reunir','end','Réunir les articles','Vérifiez que les articles importés et locaux sont tous au relais.'),END];
  return [...PRE,...HUB,RELAY('relais-reception','end','Réceptionner au relais','Scannez la KOMBOX et confirmez les articles reçus.'),END];
 }
 /** Faits tirés du dossier serveur. Aucune valeur n'est déduite d'une case cochée. */
 function factsOf({relays=null,products=null,dossier=null}={}){
  const o=dossier?.order||null,parcels=(dossier?.parcels||[]).filter(p=>p.status!=='cancelled'),pos=(dossier?.purchasing?.purchase_orders||[]).filter(p=>p.status!=='cancelled'),scans=dossier?.scans||[];
  const quantity=Number(dossier?.summary?.quantity)||0,assigned=Number(dossier?.summary?.items_assigned)||0,ready=parcels.filter(p=>READY.includes(p.status)).length;
  const collected=o?.status==='collected',shipped=parcels.some(p=>p.shipped_at||MOVING.includes(p.status))||['shipped','in_transit'].includes(o?.status);
  return {relays,products,order:o,reference:o?.reference||null,payment:o?.payment?.status||null,paid:o?.payment?.status==='paid',closed:['cancelled','refunded'].includes(o?.status)?o.status:null,
   pos:pos.length,posConfirmed:pos.filter(p=>['confirmed','shipped','hub_received'].includes(p.status)).length,posReceived:pos.filter(p=>p.status==='hub_received').length,
   packed:shipped||scans.some(s=>['preparation','hub_preparation'].includes(s.step)),shipped,arrived:parcels.some(p=>p.status==='arrived'),
   parcels:parcels.length,ready,quantity,assigned,allReady:collected||parcels.length>0&&ready===parcels.length&&quantity>0&&assigned>=quantity,collected};
 }
 /** État de chaque étape : DONE constaté, PASSED franchi (une étape suivante est constatée), TODO à faire, UNSEEN non visible dans le dossier. */
 function evaluate(circuit,facts){
  const list=steps(circuit).map(s=>({...s,raw:s.seen(facts)}));
  // Un produit en vente ne prouve pas qu'un relais est prêt : seule la vraie commande fait franchir une étape antérieure.
  const later=(a,b)=>b.id==='prix'?false:a.lane===b.lane?list.indexOf(b)>list.indexOf(a):a.lane==='pre'||b.lane==='end';
  for(const s of list)s.state=s.raw===true?'DONE':list.some(x=>x.raw===true&&x!==s&&later(s,x))?'PASSED':s.raw===null?'UNSEEN':'TODO';
  // Sans commande associée, rien de ce qui suit la boutique ne peut être tenu pour franchi.
  const open=lane=>list.find(s=>s.lane===lane&&!['DONE','PASSED'].includes(s.state)&&!(lane==='pre'&&s.state==='UNSEEN'));
  const pre=open('pre'),branches=pre?[]:[open('local'),open('import')].filter(Boolean);
  const current=pre||branches[0]||open('end')||null;
  return {steps:list,current,parallel:branches[1]||null,done:list.filter(s=>['DONE','PASSED'].includes(s.state)).length,total:list.length,
   finished:!current,closed:facts.closed,mismatch:circuit==='local'&&facts.pos>0};
 }
 function eligible(caps,market){
  if(caps?.role==='admin'&&caps.central===true)return (caps.markets||[]).some(m=>m.market_code===market);
  return caps?.role==='market_operator'&&(caps.markets||[]).some(m=>m.market_code===market&&(m.capabilities||[]).includes('operations.read'));
 }
 const markets=caps=>[...new Set((caps?.markets||[]).map(m=>m.market_code))].filter(m=>/^[A-Z]{2}$/.test(m)&&eligible(caps,m));
 // Contexte propre à la personne connectée ; un autre compte du même navigateur ne le lit pas.
 const KEY='km-v44-recette:';
 function clean(raw,caps){
  if(!raw||typeof raw!=='object'||!eligible(caps,raw.market)||!CIRCUITS[raw.circuit])return null;
  const reference=typeof raw.reference==='string'&&REF.test(raw.reference)&&raw.reference.startsWith(raw.market+'-')?raw.reference:'';
  return {market:raw.market,circuit:raw.circuit,reference,paused:raw.paused===true,small:raw.small===true};
 }
 const store=(owner,storage)=>({
  read(caps){try{return owner?clean(JSON.parse(storage.getItem(KEY+owner)||'null'),caps):null;}catch{return null;}},
  write(state){try{if(!owner)return false;storage.setItem(KEY+owner,JSON.stringify(state));return true;}catch{return false;}},
 });
 async function json(fetcher,url){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{const r=await fetcher(url,{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
   if(!r.ok)throw Object.assign(Error(r.status===401?'Session expirée : reconnectez-vous.':r.status===404?'Commande introuvable.':'Lecture refusée ('+r.status+').'),{status:r.status});return await r.json();
  }catch(e){throw e.name==='AbortError'?Error('Le serveur ne répond pas. Réessayez.'):e;}finally{clearTimeout(timer);}
 }
 async function owner(fetcher){try{const me=await json(fetcher,'/api/auth/me');return String(me?.id||me?.user?.id||'');}catch{return '';}}
 async function read(fetcher,state){
  const soft=(url,pick)=>json(fetcher,url).then(pick).catch(()=>null),m=encodeURIComponent(state.market);
  const [relays,products,dossier]=await Promise.all([
   soft('/api/markets/'+m+'/local-stock',x=>Array.isArray(x?.relais)?x.relais.length:null),
   soft('/api/products?market='+m+'&limit=1',x=>Number.isFinite(Number(x?.total))?Number(x.total):null),
   state.reference?json(fetcher,'/api/admin/entities/orders/'+encodeURIComponent(state.reference)):null]);
  if(dossier&&(dossier.order?.reference!==state.reference||dossier.order?.market?.code!==state.market))throw Error('Cette commande n’appartient pas au marché choisi.');
  return factsOf({relays,products,dossier});
 }
 async function load(fetcher,state){const facts=await read(fetcher,state);return {...evaluate(state.circuit,facts),facts};}
 function urlOf(step,state,caps){
  const m=encodeURIComponent(state.market);if(step.page==='boutique')return '/boutique/?market='+m;
  return (caps?.destinations||[]).includes(step.page)?'/admin#page='+step.page+'&market='+m:'';
 }
 const HOME='/dashboards/v44/bridge/commande-360.html';
 const LABEL={DONE:'Constaté',PASSED:'Franchi',TODO:'À faire',UNSEEN:'Non visible ici'};
 const UNSEEN='Le dossier de commande ne montre pas ce contrôle. Il sera franchi dès que la suite sera constatée.';

 /** Barre d'accompagnement des écrans natifs : une action à la fois, réductible, jamais au-dessus des commandes de l'écran. */
 async function mountBar({caps,page=()=>'',win=root,doc=root.document}={}){
  if(!markets(caps).length||doc.querySelector('[data-v44-guide]'))return null;
  const fetcher=win.fetch.bind(win),box=store(await owner(fetcher),win.localStorage),state=box.read(caps);
  if(!state||state.paused||doc.querySelector('[data-v44-guide]'))return null;
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
  const bar=el('section',null,doc.body);bar.dataset.v44Guide='';bar.setAttribute('aria-label','Recette guidée');doc.body.classList.add('v44-guide-open');
  const button=(text,parent,cls,fn)=>{const b=el('button',text,parent,cls);b.type='button';b.addEventListener('click',fn);return b;};
  const close=()=>{bar.remove();doc.body.classList.remove('v44-guide-open');};
  let view=null,message='',busy=false;
  async function check(manual){
   if(busy)return;busy=true;message='Lecture en cours…';draw();const before=view?.current?.id;
   try{view=await load(fetcher,state);const c=view.current;message=!manual||before===undefined?'':c?.id===before?(c.state==='UNSEEN'?UNSEEN:'Pas encore constaté. '+(c.now?.(view.facts)||'')):'Étape constatée. On continue.';}
   catch(e){message=e.message;}finally{busy=false;draw();}
  }
  function go(url){if(!url)return;const same=new URL(url,win.location.href).pathname===win.location.pathname;win.location.assign(url);if(same)win.location.reload();}
  function draw(){
   bar.replaceChildren();bar.classList.toggle('is-small',state.small);const c=view?.current;
   const toggle=button(state.small?'Recette · '+(view?view.done+'/'+view.total:'…')+' ▴':'Réduire',null,'v44-guide-toggle',()=>{state.small=!state.small;box.write(state);draw();});
   toggle.setAttribute('aria-expanded',String(!state.small));toggle.setAttribute('aria-label',state.small?'Déployer la recette guidée':'Réduire la recette guidée');
   if(state.small){bar.append(toggle);return;}
   const text=el('div',null,bar,'v44-guide-text');
   el('small',state.market+' · '+CIRCUITS[state.circuit]+(view?' · '+view.done+'/'+view.total:'')+(state.reference?' · '+state.reference:''),text);
   el('strong',view?.closed?'Commande annulée ou remboursée':c?c.title+' — '+c.actor:view?'Parcours terminé':'Recette guidée',text);
   if(c&&!view.closed)el('span',c.todo,text,'v44-guide-todo');
   const said=el('span',message,text,'v44-guide-said');said.setAttribute('role','status');
   const actions=el('div',null,bar,'v44-guide-actions');
   if(c&&!view.closed){
    const url=urlOf(c,state,caps);
    if(url&&page()!==c.page)button('Me guider',actions,'',()=>go(url));
    // Sans référence, il n'y a rien à relire : on la donne dans le parcours.
    if(c.id!=='boutique'){const ok=button('Vérifier et poursuivre',actions,'primary',()=>check(true));ok.disabled=busy;}
   }
   const back=el('a',c?.id==='boutique'?'Indiquer ma commande':'Parcours',actions,c?.id==='boutique'?'primary':'');back.setAttribute('aria-label',back.textContent==='Parcours'?'Retour au parcours':back.textContent);back.href=HOME+'?reprendre=1&market='+encodeURIComponent(state.market);
   button('Pause',actions,'v44-guide-pause',()=>{state.paused=true;box.write(state);close();});
   actions.append(toggle);
  }
  // L'écran change sans rechargement : « Me guider » n'apparaît que lorsqu'on n'est pas déjà au bon endroit.
  let at=page();doc.addEventListener('click',()=>win.setTimeout(()=>{if(bar.isConnected&&page()!==at){at=page();draw();}},400));
  draw();await check(false);return {check,close};
 }
 const api={CIRCUITS,REF,LABEL,UNSEEN,HOME,KEY,steps,factsOf,evaluate,eligible,markets,clean,store,json,owner,load,urlOf,mountBar};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44GuidedJourney=api;
})(typeof window!=='undefined'?window:globalThis);
