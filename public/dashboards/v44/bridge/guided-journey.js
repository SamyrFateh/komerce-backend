(function(root){
 'use strict';
 // Moteur unique du parcours guidé Commande 360° : étapes, preuves lues, contexte, barre d'accompagnement des écrans natifs.
 // Lecture seule. Seuls le marché, le circuit et la référence sont gardés ; la progression est toujours relue dans le dossier réel.
 const CIRCUITS={hub:'Import / Hub',local:'Stock local',mixte:'Mixte'};
 const REF=/^[A-Z]{2}-[A-Z0-9_-]{3,76}$/;
 const READY=['available','collected'],MOVING=['shipped','in_transit','arrived'];
 // seen : true = constaté, false = pas encore, null = non lisible avec ce compte. roles : comptes qui font ce geste.
 const step=(id,lane,title,actor,roles,page,todo,how,expect,seen,now)=>({id,lane,title,actor,roles,page,todo,how,expect,seen,now});
 const count=(n,one,many)=>n+' '+(n>1?many:one);
 const of=(n,total,text)=>text+' : '+n+' sur '+total+'.';
 const all=(n,total)=>total>0&&n>=total;
 const PAY={paid:'payée',pending:'en attente de paiement',unpaid:'non payée'};
 const LEAD=['market_operator','admin'],HUBS=['agent_hub'],RELAIS=['agent_relais'];
 const TAKE='« Prendre en charge ».';
 const PRE=[
  step('relais','pre','Vérifier le relais','Responsable de marché',LEAD,'markets','Vérifiez qu’un relais est actif sur votre marché.',['Rubrique « Réseau », puis « Organisation du marché ».','Contrôlez le nom, l’adresse et l’état du relais.'],'Au moins un relais peut recevoir des commandes.',f=>f.relays===null?null:f.relays>0,f=>f.relays===null?'Relais non lisibles avec votre compte.':count(f.relays,'relais actif','relais actifs')+'.'),
  step('prix','pre','Fixer le prix et publier','Responsable de marché',LEAD,'catalog','Donnez un prix au produit et mettez-le en vente.',['Rubrique « Produits », onglet « À publier » : ouvrez la fiche.','Fixez votre prix : ce qu’il vous reste par pièce s’affiche.','« Publier ».'],'Un produit est en vente à un prix décidé pour votre marché.',f=>f.products===null?null:f.products>0,f=>f.products===null?'Catalogue non lisible.':count(f.products,'produit en vente','produits en vente')+'.'),
  step('boutique','pre','Passer la commande','Client',['client'],'boutique','Commandez dans la boutique avec un compte client, puis indiquez ici la référence obtenue.',['Ouvrez le produit, puis « Ajouter ».','Dans le panier, « Commander ».','Vérifiez le relais et le paiement « Cash », puis « Confirmer la commande ».'],'La commande existe sur votre marché.',f=>Boolean(f.reference),f=>f.reference?'Commande '+f.reference+'.':'Aucune commande associée.'),
  step('encaisser','pre','Encaisser','Agent relais',RELAIS,'relay','Recevez les espèces et confirmez l’encaissement.',['« Comptoir client » : recherchez la référence, puis « Encaisser ».',TAKE,'Cochez « Espèces reçues et comptées ».','« Confirmer l’encaissement ».'],'La commande est payée une seule fois.',f=>f.paid,f=>'Commande '+(PAY[f.payment]||'au paiement « '+(f.payment||'non fourni')+' »')+'.'),
 ];
 const HUB=[
  step('achats','import','Préparer les achats','Hub · Achats',HUBS,'hub','Préparez un bon de commande par fournisseur.',['Bureau du Hub, onglet « Achats » : « Commandes payées à acheter ».','« Préparer l’achat », vérifiez les articles, puis validez.','Recommencez pour chaque fournisseur.'],'Les bons fournisseurs existent.',f=>f.pos>0,f=>count(f.pos,'bon fournisseur','bons fournisseurs')+'.'),
  step('visa','import','Autoriser l’achat','Direction Hub',HUBS,'hub','Relisez chaque bon et donnez votre accord.',['Bureau du Hub, onglet « À faire » : ouvrez l’achat à autoriser.','Indiquez le justificatif.','« Autoriser l’achat ».'],'Chaque achat est autorisé.',f=>all(f.committed,f.pos),f=>of(f.committed,f.pos,'Accords')),
  step('fournisseur','import','Confirmer le fournisseur','Direction Hub',HUBS,'hub','Lancez l’achat et confirmez le fournisseur. En recette, l’achat reste simulé.',['Ouvrez l’achat, puis « Lancer l’achat ».','Notez l’envoi au fournisseur.','Confirmez sa réponse. En recette, elle est simulée.'],'Chaque bon est confirmé.',f=>all(f.confirmed,f.pos),f=>of(f.confirmed,f.pos,'Bons confirmés')),
  step('reglement','import','Autoriser le règlement','Direction Hub',HUBS,'hub','Autorisez le règlement du fournisseur.',['Bureau du Hub, onglet « À faire » : ouvrez l’achat dont le règlement attend.','Indiquez le montant et le justificatif.','« Autoriser le règlement ».'],'Chaque règlement est autorisé.',f=>all(f.settled,f.pos),f=>of(f.settled,f.pos,'Règlements autorisés')),
  step('reception','import','Réceptionner au Hub','Hub · Réception',HUBS,'hub','Contrôlez les articles reçus et leur quantité.',['Entrepôt, onglet Réception : ouvrez un poste.','Au poste de scan : scannez l’étiquette de l’achat, puis chaque article.','Isolez un article non conforme.'],'Tous les bons sont reçus au Hub.',f=>all(f.received,f.pos),f=>of(f.received,f.pos,'Bons reçus')),
  step('kombox','import','Constituer la KOMBOX','Hub · KOMBOX',HUBS,'hub','Étiquetez, scannez, pesez, puis fermez la KOMBOX.',['Scannez l’étiquette d’une KomBox vide : elle s’ouvre.','Scannez chaque article, puis la KomBox où le ranger.','Pesez, puis fermez la KomBox.'],'Tous les articles importés sont dans une KOMBOX fermée.',f=>all(f.packed,f.imports),f=>of(f.packed,f.imports,'Articles emballés')),
  step('depart','import','Remettre au transitaire','Hub · Expédition',HUBS,'hub','Créez l’expédition, rattachez la KOMBOX et confirmez la remise.',['Au poste Départ, scannez la première KomBox : l’expédition s’ouvre.','Scannez les autres KomBox.','Scannez le badge du transitaire pour constater la remise.'],'Le transitaire a la marchandise.',f=>f.at('handed_over'),f=>f.at('hub_ready')?'Expédition créée, remise non confirmée.':'Aucune expédition.'),
  step('transport','import','Acheminer','Transitaire',['agent_transitaire'],'shipping','Prenez en charge, suivez le transport et confirmez l’arrivée.',['Choisissez le marché, puis ouvrez l’expédition.',TAKE,'Scannez la KOMBOX, puis « Confirmer la réception du dossier ».','Enregistrez le suivi, confirmez le départ, puis « Confirmer l’arrivée à destination ».'],'L’arrivée est constatée.',f=>f.at('arrived'),f=>'Transport : '+(STAGE[f.stage]||'pas commencé')+'.'),
  step('douane','import','Dédouaner et livrer','Responsable de marché · Douane',['admin'],'shipping','Enregistrez les droits, la mainlevée, puis la livraison locale.',['Rubrique « Logistique », puis « Douane » : ouvrez l’expédition.','« Créer le dossier douanier », puis « Associer le dossier ».','« Constater les droits et taxes », puis « Enregistrer la mainlevée ».','« À acheminer » : « Confirmer l’acheminement local ».'],'La livraison au relais est lancée.',f=>f.at('local_delivery'),f=>'Transport : '+(STAGE[f.stage]||'pas commencé')+'.'),
 ];
 const STAGE={hub_ready:'prêt au Hub',handed_over:'remis au transitaire',forwarder_received:'reçu par le transitaire',in_transit:'en route',arrived:'arrivé',customs_released:'dédouané',local_delivery:'en livraison locale',relay_received:'reçu au relais'};
 const STAGES=Object.keys(STAGE);
 const LOCAL=step('preparation','local','Réceptionner le stock local','Agent relais',RELAIS,'relay','Confirmez que les articles du stock local sont au relais.',['« Réception & tri » : retrouvez la commande.','Cochez la présence des articles et indiquez une référence.','« Attester la réception ».'],'Les articles locaux sont au relais.',f=>all(f.localIn,f.locals),f=>of(f.localIn,f.locals,'Articles locaux au relais'));
 const RELAY=step('relais-reception','import','Réceptionner au relais','Agent relais',RELAIS,'relay','Scannez la KOMBOX et confirmez les articles reçus.',['« Réception & tri », puis « Activer le scanner ».','Scannez la KOMBOX, puis '+TAKE,'Scannez chaque article.','Indiquez la preuve, puis « Confirmer le contrôle de cette KOMBOX ».'],'Tous les articles importés sont au relais.',f=>all(f.importIn,f.imports),f=>of(f.importIn,f.imports,'Articles importés au relais'));
 const END=step('remise','end','Remettre au client','Agent relais et client',RELAIS,'relay','Vérifiez le code du client, scannez chaque article et confirmez la remise.',['Le client ouvre « Mes Commandes », puis « Afficher mon QR et mon code ».','« Comptoir client », « À remettre », puis « Préparer la remise ».','Saisissez le code, « Vérifier le code », puis scannez chaque article.','« Confirmer la remise ».'],'La commande est remise en une seule fois.',f=>f.collected,f=>f.collected?'Commande remise.':'Commande pas encore remise.');
 // Ce qui vient d'être constaté, et ce que cela débloque. Le circuit décide de la suite quand elle diffère.
 const STORY={
  boutique:['La commande est enregistrée.','Le relais peut encaisser.'],
  encaisser:['Le relais a reçu les espèces.',{local:'Les articles locaux peuvent être préparés pour le retrait.',hub:'Le Hub peut préparer les achats.',mixte:'Le Hub prépare les achats, le relais prépare les articles locaux.'}],
  preparation:['Les articles du stock local sont au relais.',{local:'Le client peut venir les retirer.',mixte:'Ils attendent les articles importés : la remise se fait en une fois.'}],
  achats:['Le Hub a préparé les bons fournisseurs.','La direction Hub doit les autoriser. Rien n’est engagé avant.'],
  visa:['La direction Hub a donné son accord sur l’achat.','L’achat peut partir chez le fournisseur.'],
  fournisseur:['Le fournisseur a confirmé.','Son règlement peut être autorisé.'],
  reglement:['Le règlement du fournisseur est autorisé.','Le Hub attend la marchandise.'],
  reception:['Le Hub a contrôlé et accepté les articles.','Ils peuvent être étiquetés et emballés.'],
  kombox:['Les articles sont dans une KOMBOX fermée et pesée.','Elle peut être confiée au transitaire.'],
  depart:['Le transitaire a pris la marchandise en charge.','La marchandise n’est plus sous la garde du Hub.'],
  transport:['La marchandise est arrivée dans votre pays.','La douane peut être traitée.'],
  douane:['Les droits sont constatés et la mainlevée donnée.','La KOMBOX est en route vers le relais.'],
  'relais-reception':['Le relais a contrôlé chaque article importé.',{hub:'Le client peut venir retirer sa commande.',mixte:'La remise est possible dès que les articles locaux sont là aussi.'}],
  remise:['Le client a tout reçu contre son code.','La commande est terminée.'],
 };
 /** Fil de la commande, du plus récent au plus ancien : heure, métier, fait et conséquence. */
 function story(view,circuit){
  return (view?.steps||[]).filter(s=>STORY[s.id]&&s.state==='DONE'&&view.facts?.moments?.[s.id]).map(s=>{const next=STORY[s.id][1];return {id:s.id,at:view.facts.moments[s.id],title:s.title,actor:s.actor,fact:STORY[s.id][0],next:typeof next==='string'?next:next[circuit]||''};}).sort((a,b)=>String(b.at).localeCompare(String(a.at)));
 }
 const SHOTS='/dashboards/v44/bridge/gestes/';
 const GESTES={
  'prix':[["prix-1", "Le responsable fixe son prix, voit ce qu’il lui reste, puis publie"]],
  'boutique':[["boutique-1", "Le client ouvre le produit et l’ajoute au panier"], ["boutique-2", "Il vérifie son panier, puis commande"]],
  'encaisser':[["encaisser-1", "L’agent retrouve la commande à encaisser"], ["encaisser-2", "Il compte les espèces, puis confirme"]],
  'preparation':[["preparation-1", "L’agent contrôle les articles locaux, puis atteste leur présence"]],
  'achats':[["achats-1", "Le bureau montre ce qui est payé et reste à acheter"], ["achats-2", "Les articles sont vérifiés, puis l’achat est préparé"]],
  'visa':[["visa-1", "Le responsable indique son justificatif, puis autorise l’achat"]],
  'fournisseur':[["fournisseur-1", "L’achat est lancé"], ["fournisseur-2", "La réponse du fournisseur est confirmée (simulée en recette)"]],
  'reglement':[["reglement-1", "Le montant est vérifié, puis le règlement autorisé"]],
  'reception':[["reception-1", "Le colis est ouvert : l’agent scanne chaque pièce"], ["reception-2", "L’écran dit où ranger la pièce"], ["reception-3", "Le colis est terminé"]],
  'kombox':[["kombox-1", "La KomBox est pesée, l’étiquette collée puis scannée"], ["kombox-2", "Elle est fermée et part au quai"]],
  'depart':[["depart-1", "L’agent charge les KomBox en les scannant"], ["depart-2", "Le transitaire présente son badge"]],
  'transport':[["transport-1", "Le transitaire scanne la KomBox reçue"], ["transport-2", "Il scelle le conteneur, puis confirme le départ"], ["transport-3", "Il confirme l’arrivée à destination"]],
  'douane':[["douane-1", "Le responsable enregistre les droits et taxes"], ["douane-2", "Il enregistre la mainlevée"], ["douane-3", "Il lance la livraison vers le relais"]],
  'relais-reception':[["relais-reception-1", "L’agent scanne la KomBox arrivée"], ["relais-reception-2", "Il scanne chaque article, puis confirme le contrôle"]],
  'remise':[["remise-1", "Le client affiche son code de retrait"], ["remise-2", "L’agent vérifie ce code"], ["remise-3", "Chaque article est scanné, puis la remise confirmée"]],
 };
 /** Écran réel de la personne qui agit, pris sur une commande fictive : ce qu'elle voit et où elle appuie. */
 function showGesture(step,doc=root.document){
  const shots=GESTES[step.id];if(!shots?.length)return null;
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
  const box=el('dialog',null,doc.body,'v44-geste');box.setAttribute('aria-labelledby','v44-geste-title');
  const head=el('header',null,box),title=el('h2',step.title+' — '+step.actor,head);title.id='v44-geste-title';
  const close=el('button','Fermer',head);close.type='button';close.addEventListener('click',()=>box.close());
  el('p','Écrans réels, avec une commande fictive. Le bouton utilisé est entouré en orange. Touchez une image pour l’agrandir.',box);
  const list=el('ol',null,box);shots.forEach(([file,caption])=>{const li=el('li',null,list);el('strong',caption,li);const open=el('a',null,li),img=el('img',null,open);open.href=img.src=SHOTS+file+'.webp';open.target='_blank';open.rel='noopener';open.title='Agrandir';img.alt='Écran : '+caption;img.width=1120;img.height=700;img.loading='lazy';});
  box.addEventListener('close',()=>box.remove());box.showModal();return box;
 }
 const clock=at=>{const d=new Date(at),day=d.toDateString()===new Date().toDateString()?'':d.toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+' · ';return Number.isNaN(d.getTime())?'':day+d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});};
 function steps(circuit){
  if(circuit==='local')return [...PRE,LOCAL,END];
  return circuit==='mixte'?[...PRE,LOCAL,...HUB,RELAY,END]:[...PRE,...HUB,RELAY,END];
 }
 /** Faits tirés de la lecture serveur du parcours. Aucune valeur n'est déduite d'une case cochée. */
 function factsOf({relays=null,products=null,journey=null}={}){
  const x=journey?.facts||{},n=k=>Number(x[k])||0,rank=STAGES.indexOf(x.stage);
  return {relays,products,counter:journey?.counter_visible!==false,moments:journey?.moments||{},reference:journey?.reference||null,payment:journey?.payment_status||null,paid:journey?.payment_status==='paid',closed:['cancelled','refunded'].includes(journey?.status)?journey.status:null,
   imports:n('import_units'),locals:n('local_units'),importIn:n('import_received'),localIn:n('local_received'),pos:n('purchase_orders'),committed:n('committed'),confirmed:n('confirmed'),settled:n('settled'),received:n('received'),packed:n('packed_units'),
   stage:rank<0?null:x.stage,at:s=>rank>=0&&rank>=STAGES.indexOf(s),collected:journey?.status==='collected'};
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
   finished:!current,closed:facts.closed};
 }
 const LEADS=['admin','market_operator'],AGENTS=['agent_hub','agent_relais','agent_transitaire'];
 /** Ouvre seulement l'entrée du guide ; la lecture de chaque commande reste décidée par le serveur. */
 function eligible(caps,market){
  const row=(caps?.markets||[]).find(m=>m.market_code===market);if(!row)return false;
  if(caps.role==='admin')return caps.central===true;
  return AGENTS.includes(caps.role)||caps.role==='market_operator'&&(row.capabilities||[]).includes('operations.read');
 }
 const markets=caps=>caps?.guidedRecipe===false?[]:[...new Set((caps?.markets||[]).map(m=>m.market_code))].filter(m=>/^[A-Z]{2}$/.test(m)&&eligible(caps,m));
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
 async function read(fetcher,state,caps){
  const soft=(url,pick)=>json(fetcher,url).then(pick).catch(()=>null),m=encodeURIComponent(state.market),lead=!caps||LEADS.includes(caps.role);
  const [relays,products,journey]=await Promise.all([
   lead?soft('/api/markets/'+m+'/local-stock',x=>Array.isArray(x?.relais)?x.relais.length:null):null,
   lead?soft('/api/products?market='+m+'&limit=1',x=>Number.isFinite(Number(x?.total))?Number(x.total):null):null,
   state.reference?json(fetcher,'/api/guided-journey/orders/'+encodeURIComponent(state.reference)):null]);
  if(journey&&(journey.reference!==state.reference||journey.market?.code!==state.market))throw Error('Cette commande n’appartient pas au marché choisi.');
  return {facts:factsOf({relays,products,journey}),circuit:journey?journey.circuit:state.circuit};
 }
 /** Dès qu'une commande est associée, son circuit réel remplace celui qui avait été choisi. */
 async function load(fetcher,state,caps){const {facts,circuit}=await read(fetcher,state,caps);if(CIRCUITS[circuit])state.circuit=circuit;return {...evaluate(state.circuit,facts),facts};}
 // Le responsable de marché suit les postes d'exécution en consultation : on ne lui dicte pas un geste que son écran n'offre pas.
 // Exception : un geste délégué par le central sur ce marché ; le serveur re-prouve le droit.
 const DELEGATED={douane:'customs.clear',encaisser:'execution.cash.confirm',preparation:'execution.parcel.receive',remise:'execution.parcel.collect'};
 // Le responsable fait ces gestes sur son propre écran « Suivi des relais ».
 const LEAD_HOW={
  encaisser:['Ouvrez « Encaissements ».','« Gestes délégués » : choisissez la commande.','Cochez « Espèces reçues et comptées ».','« Confirmer l’encaissement ».'],
  preparation:['Ouvrez « Réception & tri ».','« Gestes délégués » : choisissez la commande.','Cochez « Articles présents au relais et contrôlés », puis indiquez une référence.','« Attester la réception ».'],
  remise:['Le client ouvre « Mes Commandes », puis « Afficher mon QR et mon code ».','Ouvrez « Remise client », choisissez le relais et saisissez le code du client.','« Ouvrir la session », puis attestez ou scannez chaque article.','« Confirmer la remise ».']};
 const howOf=(step,caps)=>caps?.role==='market_operator'&&LEAD_HOW[step.id]||step.how;
 const delegated=(step,caps,market,facts)=>caps?.role==='market_operator'&&!(step.page==='relay'&&facts?.counter===false)&&(caps.markets||[]).some(m=>m.market_code===market&&(m.capabilities||[]).includes(DELEGATED[step.id]));
 const mine=(step,caps,market,facts)=>caps?.role==='admin'||step.roles.includes(caps?.role)||delegated(step,caps,market,facts);
 // Le responsable suit le transport dans la chaîne opérationnelle ; la douane s'ouvre seulement s'il en a le droit.
 const pageOf=(step,caps,market)=>step.page==='shipping'&&caps?.role==='market_operator'&&!delegated(step,caps,market)&&(caps.destinations||[]).includes('ops')?'ops':step.page;
 function urlOf(step,state,caps){
  const m=encodeURIComponent(state.market);if(step.page==='boutique')return '/boutique/?market='+m;
  return (caps?.destinations||[]).includes(pageOf(step,caps,state.market))?'/admin#page='+pageOf(step,caps,state.market)+'&market='+m:'';
 }
 const HOME='/dashboards/v44/bridge/commande-360.html';
 const LABEL={DONE:'Constaté',PASSED:'Franchi',TODO:'À faire',UNSEEN:'Non lisible'};
 const UNSEEN='Votre compte ne lit pas ce contrôle.';

 /** Barre d'accompagnement des écrans natifs : une action à la fois, réductible, jamais au-dessus des commandes de l'écran. */
 async function mountBar({caps,page=()=>'',win=root,doc=root.document}={}){
  if(!markets(caps).length||doc.querySelector('[data-v44-guide]'))return null;
  const fetcher=win.fetch.bind(win),box=store(await owner(fetcher),win.localStorage),state=box.read(caps);
  if(!state||state.paused||doc.querySelector('[data-v44-guide]'))return null;
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
  const bar=el('section',null,doc.body);bar.dataset.v44Guide='';bar.setAttribute('aria-label','Recette guidée');doc.body.classList.add('v44-guide-open');
  const button=(text,parent,cls,fn)=>{const b=el('button',text,parent,cls);b.type='button';b.addEventListener('click',fn);return b;};
  const close=()=>{bar.remove();doc.body.classList.remove('v44-guide-open');};
  let view=null,message='',busy=false,help=false;
  const told=()=>{const x=story(view,state.circuit)[0];return x?clock(x.at)+' · '+x.fact+' '+x.next:'Étape constatée. On continue.';};
  async function check(manual){
   if(busy)return;busy=true;message='Lecture en cours…';draw();const before=view?.current?.id;
   try{view=await load(fetcher,state,caps);const c=view.current;message=!manual||before===undefined?'':c?.id===before?(c.state==='UNSEEN'?UNSEEN:'Pas encore constaté. '+(c.now?.(view.facts)||'')):told();}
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
   const turn=c&&(mine(c,caps,state.market,view.facts)||c.id==='boutique'&&LEADS.includes(caps.role));
   if(c&&!view.closed)el('span',turn?c.todo:'En attente de : '+c.actor+'. '+(c.now?.(view.facts)||''),text,'v44-guide-todo');
   if(c&&turn&&help&&!view.closed){const list=el('ol',null,text,'v44-guide-how');for(const line of howOf(c,caps))el('li',line,list);}
   const said=el('span',message,text,'v44-guide-said');said.setAttribute('role','status');
   const actions=el('div',null,bar,'v44-guide-actions');
   if(c&&!view.closed){
    const url=urlOf(c,state,caps);
    // Au mauvais endroit : conduit à l'écran. Au bon endroit : détaille les gestes, avec les noms exacts des boutons.
    if(!turn&&url&&c.page!=='boutique'&&page()!==pageOf(c,caps,state.market))button('Voir l’écran',actions,'',()=>go(url));
    if(turn&&url&&page()!==pageOf(c,caps,state.market))button('Me guider',actions,'',()=>{help=true;go(url);});
    else if(turn){const b=button(help?'Masquer les gestes':'Me guider',actions,'',()=>{help=!help;draw();});b.setAttribute('aria-expanded',String(help));}
    // Sans référence, il n'y a rien à relire : on la donne dans le parcours.
    if(c.id!=='boutique'){const ok=button('Vérifier et poursuivre',actions,'primary',()=>check(true));ok.disabled=busy;}
   }
   if(c&&!turn&&!view.closed&&GESTES[c.id])button('Voir le geste',actions,'',()=>showGesture(c,doc));
   const back=el('a',c?.id==='boutique'?'Indiquer ma commande':'Parcours',actions,c?.id==='boutique'?'primary':'');back.setAttribute('aria-label',back.textContent==='Parcours'?'Retour au parcours':back.textContent);back.href=HOME+'?reprendre=1&market='+encodeURIComponent(state.market);
   button('Pause',actions,'v44-guide-pause',()=>{state.paused=true;box.write(state);close();});
   actions.append(toggle);
  }
  // L'écran change sans rechargement : « Me guider » n'apparaît que lorsqu'on n'est pas déjà au bon endroit.
  let at=page();doc.addEventListener('click',()=>win.setTimeout(()=>{if(bar.isConnected&&page()!==at){at=page();draw();}},400));
  draw();await check(false);return {check,close};
 }
 const api={STORY,GESTES,SHOTS,story,clock,showGesture,LEADS,AGENTS,mine,howOf,CIRCUITS,REF,LABEL,UNSEEN,HOME,KEY,steps,factsOf,evaluate,eligible,markets,clean,store,json,owner,load,urlOf,mountBar};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44GuidedJourney=api;
})(typeof window!=='undefined'?window:globalThis);
