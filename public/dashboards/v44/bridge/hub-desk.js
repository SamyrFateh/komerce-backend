(function(root){
 'use strict';
 // Bureau du responsable Hub : ce qui l'attend, ses achats, le suivi des commandes, l'historique.
 // Aucune règle ici : chaque geste appelle le service d'achat existant, puis l'écran se relit.
 const PUR='/api/purchasing';
 const CHANNELS=[['whatsapp','WhatsApp'],['phone','Téléphone'],['email','E-mail'],['in_person','En personne'],['other','Autre']];
 // Suite prévue d'une anomalie : l'étape vient du serveur, qui refuse tout saut.
 const ANOMALY={todo:['À prendre en charge',[['take_charge','Prendre en charge'],['resolve','Clore']]],working:['Prise en charge',[['await_supplier','Attendre le fournisseur'],['resolve','Clore']]],supplier:['Chez le fournisseur',[['confirm_replacement','Remplacement confirmé'],['resolve','Clore']]],reintegrate:['Remplacement attendu',[['close_replacement','Clore : remplacement reçu']]]};
 // Refus du serveur dits en clair, avec la suite à donner. Un code inconnu reste visible.
 const REFUSALS={MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED:'Le prix diffère du prix prévu. Signalez-le dans « Anomalies » : la Direction décide.',MANUAL_CONFIRM_AMOUNT_REVIEW_REQUIRED:'Le montant payé diffère du prix prévu. Signalez-le dans « Anomalies » : la Direction décide.',MANUAL_CONFIRM_CHANNEL_REQUIRED:'Choisissez le canal de l’achat.',MANUAL_CONFIRM_PROOF_REQUIRED:'Indiquez le justificatif de l’achat.',MANUAL_CONFIRM_IDENTITY_MISMATCH:'Cet article n’est pas rattaché à ce fournisseur. Complétez l’offre dans « Fiches produits ».'};
 const refusal=(out,status)=>out?.code==='PURCHASE_ORDER_SUBMIT_REFUSED'?'L’offre du fournisseur n’est pas valable pour cet achat. Corrigez-la dans « Fiches produits », ou abandonnez l’achat.'+(why=>why.length?' Motif : '+why.join(', '):'')([...new Set((out.verdicts||[]).filter(v=>!v.ready).map(v=>v.reason||v.status).filter(Boolean))]):REFUSALS[out?.code]||(!out?.error?'Demande refusée ('+status+').':/^[A-Z0-9_]+$/.test(out.error)?'Action refusée par le serveur. Code : '+out.error:out.error);
 const TABS=[['faire','À faire'],['achats','Ordres d’achat'],['suivi','Commandes au Hub'],['histo','Historique'],['produits','Fiches produits']];
 const MARKET={KM:'Comores',CM:'Cameroun',CG:'Congo'};
 const DAY=864e5;
 const channelName=k=>k==='api'?'Automatique':(CHANNELS.find(([x])=>x===k)||[])[1]||'';
 const poRef=id=>'PO-'+String(id||'').slice(0,4).toUpperCase();
 const place=code=>MARKET[code]||code||'';
 const money=(n,c)=>n==null?'Non renseigné':Number(n).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:2})+' '+(c||'');
 const day=d=>d?new Date(d).toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit',year:'numeric'}):'';
 const days=(d,now=Date.now())=>d?Math.max(0,Math.floor((now-new Date(d))/DAY)):null;
 const since=n=>n==null?'':n===0?'aujourd’hui':n===1?'1 jour':n+' jours';
 const count=(n,one,many)=>n+' '+(n>1?many:one);

 /** La livraison d'un achat complet tarde : c'est au responsable Hub de relancer. Deux jours après l'envoi. */
 function late(p,now=Date.now()){return nextStep(p).key==='attendre'&&Number(p.expected||0)>Number(p.received||0)&&days(p.sent_at,now)>=2;}
 /** La prochaine chose à faire sur un achat, d'après ce que le serveur a enregistré. */
 function nextStep(p){
  const left=Math.max(0,Number(p.expected||0)-Number(p.received||0));
  if(p.status==='draft')return {key:'commander',text:'Commande à terminer',label:'Commander',tone:'attente',from:p.created_at};
  if(p.status==='notified')return p.sent_at?{key:'confirmer',text:'Attend la réponse du fournisseur',label:'Noter la réponse',tone:'cours',from:p.sent_at}:{key:'envoyer',text:'À envoyer au fournisseur',label:'Noter l’envoi',tone:'attente',from:p.created_at};
  if(p.status==='confirmed')return p.payment_decision?{key:'attendre',text:left?'Attend '+count(left,'pièce','pièces'):'Reçu',label:'Ouvrir',tone:'cours',from:p.sent_at}:{key:'regler',text:'Règlement à autoriser',label:'Autoriser le règlement',tone:'attente',from:p.sent_at};
  return {key:'fini',text:p.status==='cancelled'?'Annulé':'Reçu au Hub',label:'Consulter',tone:p.status==='cancelled'?'clos':'ok',from:p.created_at};
 }
 /** Lignes payées sans achat, réunies par fournisseur et par pays : c'est l'unité que le service d'achat accepte. */
 function toBuy(open,market){
  return (open?.groups||[]).filter(g=>(market==='ALL'||g.market_code===market)&&g.supplier_id&&g.procurement_hub_ref).map(g=>({...g,lines:g.lines.filter(l=>l.groupable===true&&l.cancelled===false&&l.purchase_order_id===null)})).filter(g=>g.lines.length);
 }
 /** Tout ce qui attend une décision, le plus ancien d'abord. L'entrepôt n'apparaît que s'il est vraiment bloqué. */
 function todo({purchases=[],groups=[],orders=[],warehouse=null},now=Date.now()){
  const rows=[];
  for(const g of groups){const from=g.lines.map(l=>l.created_at).sort()[0];rows.push({kind:'group',id:g.supplier_id+g.market_code,ref:[...new Set(g.lines.map(l=>l.order_reference))].slice(0,3).join(', '),sub:place(g.market_code)+' · '+g.supplier_name,text:count(g.lines.reduce((n,l)=>n+Number(l.effective_quantity||0),0),'pièce payée à acheter','pièces payées à acheter'),tone:'attente',from,label:'Commander',group:g});}
  for(const o of orders)if(/^Bloqué/.test(o.current_status||''))rows.push({kind:'order',id:o.id,ref:o.reference,sub:place(o.market)+' · '+(o.relay_name||''),text:'Incident : article payé sans fournisseur',tone:'alerte',from:null,label:'Voir la commande',order:o});
  for(const p of purchases){
   const s=nextStep(p);if(s.key==='fini')continue;
   const age=days(s.from,now),left=Number(p.expected||0)-Number(p.received||0);
   if(Number(p.anomalies)>0)rows.push({kind:'po',id:p.id+'a',ref:poRef(p.id),sub:place(p.market)+' · '+p.supplier,text:count(Number(p.anomalies),'anomalie ouverte','anomalies ouvertes'),tone:'alerte',from:s.from,label:'Ouvrir',purchase:p});
   if(s.key==='attendre'){if(late(p,now))rows.push({kind:'po',id:p.id,ref:poRef(p.id),sub:place(p.market)+' · '+p.supplier,text:'Livraison en retard · '+count(left,'pièce attendue','pièces attendues'),tone:'alerte',from:s.from,label:'Relancer',purchase:p});continue;}
   rows.push({kind:'po',id:p.id,ref:poRef(p.id),sub:place(p.market)+' · '+p.supplier,text:s.text,tone:s.tone,from:s.from,label:s.label,purchase:p});
  }
  // Un souci de réception se voit sur l'achat touché, même quand tout est arrivé.
  const held=warehouse?.exceptions||[],mine=purchases.filter(p=>held.some(e=>e.purchase_order_id===p.id));
  for(const p of mine){const list=held.filter(e=>e.purchase_order_id===p.id);rows.push({kind:'po',id:p.id+'i',ref:poRef(p.id),sub:place(p.market)+' · '+p.supplier,text:count(list.length,'incident à la réception (agents)','incidents à la réception (agents)'),tone:'alerte',from:list.map(e=>e.accepted_at).sort()[0],label:'Voir l’incident',purchase:p});}
  const isolated=held.filter(e=>!mine.some(p=>p.id===e.purchase_order_id));
  if(isolated.length)rows.push({kind:'warehouse',id:'isolees',ref:'Entrepôt',sub:'Décision des agents',text:count(isolated.length,'pièce isolée','pièces isolées'),tone:'attente',from:isolated.map(e=>e.accepted_at).sort()[0],label:'Ouvrir Entrepôt',url:'/admin/hub-entrepot#isolees'});
  return rows.map(r=>{const age=days(r.from,now);return{...r,age,etat:level({...r,age})};}).sort((a,b)=>(b.age??1e6)-(a.age??1e6));
 }
  /** La relance d'une livraison qui tarde. */
  function relanceMessage(ref){return 'Bonjour, notre commande '+ref+' n’est pas encore arrivée. Pouvez-vous confirmer la date de livraison ?';}
  /** Le message prêt à envoyer : ce qu'on commande, à quel prix, où livrer, sous quelle référence. */
  function orderMessage(lines,{hub,ref}){
   const rows=lines.map(l=>{const code=l.supplier_sku&&!/^(D-|human-)/.test(l.supplier_sku)?' (réf. '+l.supplier_sku+')':'';
    return '• '+Number(l.effective_quantity??l.quantity)+' × '+(l.product_name||'Article')+code+(l.expected_unit_price!=null?' — '+money(l.expected_unit_price,l.supplier_currency)+' l’unité':'');});
   return ['Bonjour, je souhaite commander :',...rows,'Livraison : Hub Komerce '+(hub||'')+'.','Référence : '+ref+'.','Merci de confirmer la disponibilité et le délai.'].join('\n');
  }
  /** La preuve déjà donnée à la validation du fournisseur n'est pas redemandée. */
  const offerProof=lines=>lines.length&&lines.every(l=>l.offer_approved_at)?'Offre fournisseur validée le '+new Date(lines.map(l=>l.offer_approved_at).sort()[0]).toLocaleDateString('fr-FR'):'';
 /** Un chiffre d'onglet dit toujours ce qu'il compte. */
 const badge=(key,n)=>'('+n+')';
 /** Le Kanban du responsable : une colonne par étape, une carte par ordre d'achat. */
 const COLUMNS=[['commander','À commander'],['reponse','Réponse fournisseur'],['reglement','Règlement à autoriser'],['reception','En attente de réception'],['incident','Incidents']];
 /* Carte du Kanban : le pays en pastille, puis le PO (le fournisseur tant qu'il n'y a pas de PO). */
function ticket(r){
  return {code:r.purchase?.market||r.group?.market_code||r.order?.market||'',name:r.group?r.group.supplier_name:r.ref};
}
/** Vert : dans les temps. Orange : en retard ou en attente depuis 2 jours. Rouge : incident. */
function level(r){
  if(category(r)==='incident')return 'alerte';
  return r.label==='Relancer'||Number(r.age)>=2?'attente':'ok';
}
function category(r){
  if(r.kind==='group')return 'commander';
  if(r.tone!=='alerte'&&r.kind==='po'){const k=nextStep(r.purchase).key;return k==='confirmer'?'reponse':k==='regler'?'reglement':'commander';}
  return r.label==='Relancer'?'reception':'incident';
 }
 function kanban(data,now=Date.now()){
  const rows=todo(data,now),shown=new Set(rows.filter(r=>r.purchase&&category(r)==='reception').map(r=>r.purchase.id));
  // Les achats en attente sans retard ne demandent rien, mais se voient.
  const waiting=(data.purchases||[]).filter(p=>nextStep(p).key==='attendre'&&!shown.has(p.id)).map(p=>({kind:'po',id:p.id,ref:poRef(p.id),sub:place(p.market)+' · '+p.supplier,tone:'cours',etat:'ok',purchase:p}));
  return COLUMNS.map(([key,label])=>({key,label,cards:rows.filter(r=>category(r)===key).concat(key==='reception'?waiting:[])}));
 }
 /** Le même bandeau partout : les étapes, et celle où l'on est. L'achat a les siennes, la commande client va jusqu'au client. */
 const PO_STEPS=['Commander','Réponse','Règlement','En attente de réception'],ORDER_STEPS=['Achat','En attente de réception','Carton','Départ','Client'];
 function poStep(p){
  if(p.status==='cancelled')return null;
  const k=nextStep(p).key;
  return k==='commander'||k==='envoyer'?0:k==='confirmer'?1:k==='regler'?2:k==='attendre'?3:PO_STEPS.length;
 }
 /** Ce qu'on attend d'une commande, et de qui. */
 function orderStep(o){
  const phase=o.current_phase,index={Achats:0,Fournisseur:0,'Réception Hub':1,Emballage:2,'Départ':3,Transitaire:4,Transport:4,'Remise client':4,'Terminé':ORDER_STEPS.length}[phase]??null;
  const blocked=/^Bloqué/.test(o.current_status||''),waiting=phase==='Réception Hub'&&/^Attend/.test(o.next_action||'');
  const who=blocked||index===0?'vous':waiting?'le fournisseur':index<4?'les agents de l’entrepôt':index===4?'le transport puis le relais':'';
  const plain={'Constituer PO':'Commander chez le fournisseur','Compléter PO':'Terminer la commande au fournisseur','Prouver l’envoi fournisseur':'Envoyer la commande au fournisseur','Résoudre le sourcing':'Choisir un fournisseur'}[o.next_action];
  return {index,blocked,who,text:plain||o.current_expected||o.next_action||''};
 }
 /** Une phrase par onglet : ce qu'on y fait. */
 const PURPOSE={faire:'Ce qui attend un geste de vous maintenant, le plus ancien d’abord.',achats:'Tous les achats ouverts, y compris ceux où il n’y a qu’à attendre.',suivi:'Les commandes clients et leur avancement au Hub.',histo:'Les achats reçus ou annulés.'};
 // Recette sans fournisseur réel : seulement si le serveur déclare le dossier éligible.
 const manual=d=>{const p=d.purchase_order;return (p.trigger_mode!=='auto'&&['local','whatsapp'].includes(p.supplier_platform)&&p.supplier_system_key!=='central_hub')||(p.trigger_mode==='manual'&&d.lines.some(l=>l.expected_unit_price==null||!l.supplier_currency));};
 function simulation(d){
  const all=scope=>d.lines.length>0&&d.lines.every(l=>l.simulation_scope===scope&&l.cancelled===false);
  const local=d.local_recipe?.scope==='G6-LOCAL'&&d.local_recipe?.eligible===true&&all('G6-LOCAL'),staging=d.g6_recipe?.eligible===true&&all('G6-BUYER');
  if(!local&&!staging)return null;
  const human=local&&d.local_recipe?.qualified_human===true,priced=d.lines.every(l=>Number(l.expected_unit_price)>0&&l.supplier_currency);
  if(human&&(!manual(d)||d.lines.length!==1)||manual(d)&&!human&&(local||!priced))return null;
  return {scope:local?'G6-LOCAL':undefined,seller:human||(!local&&manual(d))?d.purchase_order.supplier_id:null,priced:human};
 }

 let remembered='faire';
 async function mount(host,{market='ALL',role='agent_hub',win=root,loadScript,openTab=null,openOrder=null}={}){
  const doc=host.ownerDocument;host.dataset.v44HubDesk='';host.className='hd';
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const btn=(label,parent,fn,cls)=>{const [text,geste]=[].concat(label),n=el('button',text,parent,cls);n.type='button';if(geste)n.dataset.geste=geste;n.addEventListener('click',fn);return n;};
  const chip=(text,tone,parent)=>{const n=el('span',text,parent,'km-etat');n.dataset.etat=tone||'cours';return n;};
  const token=win.crypto.randomUUID();
  const call=async(url,body,headers={})=>{
   const res=await win.fetch(url,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
   const out=await res.json().catch(()=>null);if(!res.ok)throw Object.assign(Error(refusal(out,res.status)),{status:res.status,code:out?.code});return out;
  };
  const soft=url=>call(url).catch(e=>{if([401,403].includes(e.status))return null;throw e;});
  let officer=role==='agent_hub';const full=role!=='market_operator';
  let data=null,busy=false,tab=null;const view={achats:{q:'',f:''},suivi:{q:'',f:''},histo:{q:''}};

  const head=el('header',null,host,'hd-head'),title=el('div',null,head);el('h1','Hub',title);el('p',full?'Ordres d’achat aux fournisseurs · l’entrepôt est géré par les agents':'Suivi de vos commandes au Hub',title);
  const bar=el('div',null,host,'tabs hd-tabs');bar.setAttribute('role','group');bar.setAttribute('aria-label','Rubriques du Hub');
  const status=el('p','',host,'hd-status');status.setAttribute('role','status');const body=el('div',null,host,'hd-body');
  const say=(text,bad=false)=>{const live=doc.querySelector('.hd-dialog[open] .hd-status')||status;live.textContent=text;live.classList.toggle('is-bad',bad);};

  async function read(){
   const [admin,open,board,warehouse]=await Promise.all([full?soft('/api/hub/administration'):null,full?soft(PUR+'/open-lines'):null,soft('/api/hub/board'),full?soft('/api/hub-station/supervision'):null]);
   const mine=code=>market==='ALL'||code===market;
   // L'administrateur agit ici seulement si le serveur lui donne ces droits (site de recette).
   if(role==='admin')officer=Object.values(admin?.viewer_grants||{}).includes(true);
   data={grants:admin?.viewer_grants||{},purchases:(admin?.purchase_orders||[]).filter(p=>mine(p.market)),groups:toBuy(open,market),orders:(board?.orders||[]).filter(o=>mine(o.market)),warehouse:market==='ALL'?warehouse:warehouse&&{...warehouse,exceptions:warehouse.exceptions.filter(e=>e.market===market)}};
  }
  const can=kind=>officer&&data.grants[kind]===true;
  const tabs=()=>TABS.filter(([k])=>full?k!=='suivi'&&(k!=='produits'||role==='agent_hub'):k==='suivi');
  function draw(){
   const active=data.purchases.filter(p=>nextStep(p).key!=='fini'),numbers={faire:todo(data).length,achats:active.length+data.groups.length,suivi:data.orders.length,histo:'',produits:''};
   const wanted=openTab||tab||remembered;openTab=null;tab=tabs().some(([k])=>k===wanted)?wanted:tabs()[0][0];remembered=tab;bar.replaceChildren();
   for(const [key,label] of tabs()){const b=btn(label,bar,()=>{tab=key;say('');draw();});b.dataset.hdTab=key;b.setAttribute('aria-pressed',String(tab===key));if(Number(numbers[key])>0)el('i',badge(key,numbers[key]),b);}
   body.replaceChildren();if(PURPOSE[tab])el('p',PURPOSE[tab],body,'hd-help');({faire,achats,suivi,histo,produits})[tab](active);
  }
  function table(parent,heads,rows,empty){
   if(!rows.length){el('p',empty,parent,'hd-empty');return;}
   const t=el('table',null,parent,'v44-business-table'),tr=el('tr',null,el('thead',null,t));for(const h of heads){const th=el('th',h,tr);th.scope='col';}
   const tb=el('tbody',null,t);for(const fill of rows){const row=el('tr',null,tb);fill(row);[...row.children].forEach((td,i)=>{if(i&&heads[i]&&heads[i]!=='Action'&&td.textContent)td.dataset.label=heads[i];});}
  }
  const card=(heading,parent=body)=>{const s=el('section',null,parent,'hd-card'),top=el('div',null,s,'hd-bar');el('h2',heading,top);return {s,top};};
  const cell=(tr,main,sub)=>{const td=el('td',null,tr);if(main!=null)el('strong',main,td);if(sub)el('small',sub,td);return td;};
  function search(top,state,label,redraw,filter){
   const i=el('input',null,top);i.type='search';i.placeholder=label;i.setAttribute('aria-label',label);i.value=state.q;i.addEventListener('input',()=>{state.q=i.value;redraw();});
   if(filter){const s=el('select',null,top);s.setAttribute('aria-label',filter.label);el('option',filter.all,s).value='';for(const v of filter.values)el('option',v,s).value=v;s.value=state.f;s.addEventListener('change',()=>{state.f=s.value;redraw();});}
  }
  const match=(q,...values)=>!q.trim()||values.join(' ').toLocaleLowerCase('fr').includes(q.trim().toLocaleLowerCase('fr'));
  const open=row=>{if(row.url)win.location.assign(row.url);else if(row.group)prepare(row.group);else if(row.order)order360(row.order);else void dossier(row.purchase);};
  /** La commande vue du Hub ; la fiche complète n'est proposée qu'à qui peut l'ouvrir. */
  function band(parent,steps,index,bad){
   if(index==null)return;const list=el('ol',null,parent,'hd-steps');
   steps.forEach((label,i)=>{const item=el('li',label,list,i<index?'is-done':i===index?(bad?'is-now is-bad':'is-now'):'');if(i===index)item.setAttribute('aria-current','step');});
  }
  function incident(parent,held){
   const box=el('section',null,parent,'hd-work hd-incident');el('h3','Incident à la réception',box);el('p','Les agents le traitent à l’Entrepôt.',box,'hd-help');
   for(const e of held){el('p',[e.product||'Article non identifié',e.variant,e.defect_reason||'pièce isolée par les agents',e.bin&&'casier '+e.bin,day(e.accepted_at)].filter(Boolean).join(' · '),box,'hd-help');
    if(/^https:\/\//.test(e.photo_url||'')){const img=el('img',null,box);img.src=e.photo_url;img.alt='Photo de la pièce isolée';img.style.maxWidth='140px';}}
   const a=el('a','Traiter à l’Entrepôt',box,'hd-btn');a.href='/admin/hub-entrepot#isolees';
  }
  function order360(o){
   const {content,actions}=dialog(o.reference,[place(o.market),o.relay_name].filter(Boolean).join(' · ')),step=orderStep(o);
   band(content,ORDER_STEPS,step.index,step.blocked);
   const now=el('section',null,content,'hd-work');el('h3',step.text||'Aucune information.',now);
   if(step.who)el('p',step.who==='vous'?'C’est à vous d’agir.':'Rien à faire pour vous : c’est '+step.who+' qui agit.',now,'hd-help');
   if(officer&&step.index===0&&!step.blocked)btn(['Aller commander','hub.aller-commander'],now,()=>{doc.querySelector('.hd-dialog[open]')?.close();tab='faire';say('');draw();},'hd-btn');
   if(openOrder)btn(['Voir la commande client','hub.commande-complete'],actions,()=>openOrder(o),'hd-btn');
  }

  function faire(active){
   const board=el('div',null,body,'hd-kanban');
   for(const col of kanban(data)){
    const column=el('section',null,board,col.key==='incident'&&col.cards.length?'is-bad':''),title=el('h3',col.label,column);el('b',String(col.cards.length),title);
    for(const r of col.cards.slice(0,4)){const b=btn(null,column,()=>open(r),'hd-ticket'),t=ticket(r);b.dataset.etat=r.etat;b.title=[r.ref,r.sub,r.text].filter(Boolean).join(' · ');if(t.code)el('span',t.code,b,'hd-pays').dataset.paysBrut='';el('strong',t.name,b);}
    if(col.cards.length>4)btn('+ '+(col.cards.length-4)+' autres',column,()=>{tab=col.key==='incident'?'faire':'achats';draw();if(col.key==='incident')body.querySelector('table')?.scrollIntoView();},'hd-more');
   }
   const rows=todo(data),{s}=card('À faire maintenant');
   table(s,['Dossier','Ce qui attend','Depuis','Action'],rows.map(r=>tr=>{cell(tr,r.ref,r.sub);chip(r.text,r.etat,el('td',null,tr));el('td',since(r.age),tr);btn([officer||r.kind!=='po'?r.label:'Consulter','hub.a-faire'],el('td',null,tr),()=>open(r),'hd-btn');}),'Rien n’attend. Les achats sont à jour.');
  }
  function achats(active){
   const buy=card('Commandes clients à acheter');
   table(buy.s,['Fournisseur','Commandes','Pièces','Payées depuis','Action'],data.groups.map(g=>tr=>{cell(tr,g.supplier_name,place(g.market_code));el('td',[...new Set(g.lines.map(l=>l.order_reference))].join(', '),tr);el('td',String(g.lines.reduce((n,l)=>n+Number(l.effective_quantity||0),0)),tr);el('td',since(days(g.lines.map(l=>l.created_at).sort()[0])),tr);btn([can('purchase_commitment')?'Commander':'Consulter','hub.preparer'],el('td',null,tr),()=>prepare(g),'hd-btn');}),'Toutes les commandes payées ont leur achat.');
   const run=card('Ordres d’achat en cours'),list=el('div',null,run.s);
   const redraw=()=>{list.replaceChildren();table(list,['Achat','Fournisseur','Pièces','Montant','État','Action'],active.map(p=>({p,s:nextStep(p)})).filter(({p,s})=>(!view.achats.f||s.text===view.achats.f)&&match(view.achats.q,poRef(p.id),p.supplier,place(p.market))).map(({p,s})=>tr=>{cell(tr,poRef(p.id),place(p.market));el('td',p.supplier,tr);el('td',Number(p.received)?p.received+' reçue(s) sur '+p.expected:String(p.expected??''),tr);el('td',p.commitment_decision?money(p.commitment_decision.amount,p.commitment_decision.currency):'À commander',tr);chip(s.text,s.tone,el('td',null,tr));btn([officer?s.label:'Consulter','hub.achat-ouvrir'],el('td',null,tr),()=>void dossier(p),'hd-btn');}),'Aucun achat ne correspond.');};
   search(run.top,view.achats,'Achat, fournisseur, pays…',redraw,{label:'État',all:'Tous les états',values:[...new Set(active.map(p=>nextStep(p).text))]});redraw();
  }
  function suivi(){
   const {s,top}=card('Commandes au Hub'),list=el('div',null,s);
   const redraw=()=>{list.replaceChildren();table(list,['Commande','Étape','État','Reste','Prochaine action',''],data.orders.filter(o=>(!view.suivi.f||o.current_phase===view.suivi.f)&&match(view.suivi.q,o.reference,o.relay_name,o.supplier)).map(o=>tr=>{cell(tr,o.reference,[place(o.market),o.relay_name].filter(Boolean).join(' · '));el('td',o.current_phase||'',tr);chip(o.current_status||'En cours',/^Bloqué/.test(o.current_status||'')?'alerte':o.attention?'attente':'cours',el('td',null,tr));cell(tr,null,null).textContent=o.remaining||'';el('td',o.next_action||'',tr);btn(['Voir','hub.commande'],el('td',null,tr),()=>order360(o),'hd-btn');}),'Aucune commande ne correspond.');};
   search(top,view.suivi,'Commande, relais…',redraw,{label:'Étape',all:'Toutes les étapes',values:[...new Set(data.orders.map(o=>o.current_phase).filter(Boolean))]});redraw();
  }
  function histo(){
   const past=data.purchases.filter(p=>nextStep(p).key==='fini'),{s,top}=card('Achats terminés'),list=el('div',null,s);
   const redraw=()=>{list.replaceChildren();const rows=past.filter(p=>match(view.histo.q,poRef(p.id),p.supplier,place(p.market)));table(list,['Achat','Fournisseur','Pièces reçues','Montant','Préparé le','Résultat',''],rows.slice(0,50).map(p=>tr=>{const n=nextStep(p);cell(tr,poRef(p.id),place(p.market));el('td',p.supplier,tr);el('td',(p.received??0)+' sur '+(p.expected??0),tr);el('td',p.commitment_decision?money(p.commitment_decision.amount,p.commitment_decision.currency):'Non renseigné',tr);el('td',day(p.created_at),tr);chip(n.text,n.tone,el('td',null,tr));btn(['Consulter','hub.achat-ouvrir'],el('td',null,tr),()=>void dossier(p),'hd-btn');}),'Aucun achat terminé ne correspond.');if(rows.length>50)el('p','50 premiers sur '+rows.length+' : précisez la recherche.',list,'hd-empty');};
   search(top,view.histo,'Achat, fournisseur, pays…',redraw);redraw();
  }
  function produits(){
   const box=el('div',null,body);el('p','Chargement…',box,'hd-empty');
   loadScript('/dashboards/v44/bridge/to-validate.js').then(()=>{if(!box.isConnected)return true;box.replaceChildren();return root.V44ToValidate.mountHub(box);}).then(ok=>{if(!ok&&box.isConnected)box.replaceChildren(el('p','Fiches produits réservées au responsable Hub.',null,'hd-empty'));}).catch(()=>{if(box.isConnected)box.replaceChildren(el('p','Fiches produits indisponibles.',null,'hd-empty'));});
  }

  // ── Dossier : une fenêtre, une action attendue ──
  function dialog(heading,sub){
   doc.querySelectorAll('.hd-dialog').forEach(n=>n.remove());
   const d=el('dialog',null,host,'hd-dialog'),top=el('header',null,d),t=el('div',null,top);el('h2',heading,t);if(sub)el('p',sub,t);
   btn('×',top,()=>d.close(),'hd-close').setAttribute('aria-label','Fermer');const content=el('div',null,d,'hd-content'),foot=el('footer',null,d),note=el('p','',foot,'hd-status');note.setAttribute('role','status');const actions=el('div',null,foot,'hd-actions');
   d.addEventListener('close',()=>d.remove(),{once:true});content.addEventListener('input',()=>{if(!busy&&note.classList.contains('is-bad'))say('');});d.addEventListener('cancel',e=>{if(busy)e.preventDefault();});d.showModal();return {d,content,actions};
  }
  /** Un seul envoi à la fois. Le dossier est réservé le temps du geste : deux responsables ne se croisent jamais. */
  async function act(work,{lease=null,done='Enregistré.',reopen=null,button=null}={}){
   if(busy)return;busy=true;if(button)button.disabled=true;say('Enregistrement…');let sent=false,held=null;const headers={};
   const reserve=(l,operation)=>call('/api/hub/task-leases',{market:l.market,kind:'purchase',resource:l.id,operation},{'X-Hub-Task-Session':token});
   const hold=async l=>{await reserve(l,'claim');held=l;headers['X-Hub-Task-Session']=token;};
   const show=async(id,text,bad)=>{const p=id&&data.purchases.find(x=>x.id===id);if(p)await dossier(p);else doc.querySelector('.hd-dialog[open]')?.close();say(text,bad);};
   try{
    if(lease)await hold(lease);
    sent=true;const out=await work((url,payload)=>call(url,payload,headers),hold);await read();draw();
    await show(reopen?reopen(out):null,typeof done==='function'?done(out):done);
   }catch(e){
    // Le dossier relu au serveur dit ce qui est déjà enregistré : on reprend là, sans rien refaire.
    const started=e.purchase&&await read().then(()=>true,()=>false);
    if(started){draw();await show(e.purchase,'La commande s’est arrêtée en route : '+e.message+' Reprenez ici.',true);}
    else{say(!e.status&&sent?'Réponse perdue : rouvrez le dossier avant de recommencer.':e.message,true);if(button)button.disabled=!e.status&&sent;}
   }
   finally{if(held)await reserve(held,'release').catch(()=>{});busy=false;}
  }
  const field=(parent,label,name,more={})=>{const l=el('label',label,parent),i=el(more.options?'select':'input',null,l);i.name=name;if(more.options)for(const [v,t] of more.options)el('option',t,i).value=v;if(more.value!=null)i.value=more.value;if(more.number)i.inputMode='decimal';if(more.max)i.maxLength=more.max;if(more.hint)i.placeholder=more.hint;if(more.readOnly)i.readOnly=true;return i;};
  const amountOf=i=>{const n=Number(i.value.replace(/[\s\u202f\u00a0]/g,'').replace(',','.'));if(!(n>0))throw Error('Indiquez un montant.');return n;};
  const need=(i,text)=>{const v=i.value.trim();if(!v){i.focus();throw Error(text);}return v;};
  const guarded=fn=>()=>{try{fn();}catch(e){say(e.message,true);}};

  /** Étape 1 : articles, total, moyen et devis sur un seul écran ; un seul bouton. */
  /** Tout ce qu'il faut pour commander : qui appeler, quoi demander, à quoi ressemble l'article. */
  function orderSheet(parent,lines,context,relance=false){
   const first=lines[0];if(!first)return;
   const box=el('section',null,parent,'hd-work'),phone=String(first.supplier_phone||''),digits=phone.replace(/\D/g,''),text=relance?relanceMessage(context.ref):orderMessage(lines,context);
   el('p',[first.supplier_contact,phone||'Aucun téléphone enregistré pour ce fournisseur.'].filter(Boolean).join(' · '),box,'hd-help');
   for(const l of relance?[]:lines)if(/^https:\/\//.test(l.image_url||'')){const img=el('img',null,box);img.src=l.image_url;img.alt=l.product_name||'Article';img.width=72;img.height=72;img.loading='lazy';}
   el('pre',text,box,'hd-help').style.whiteSpace='pre-wrap';
   const row=el('div',null,box,'hd-secondary');
   if(digits){const a=el('a','Écrire sur WhatsApp',row,'hd-btn');a.href='https://wa.me/'+digits+'?text='+encodeURIComponent(text);a.target='_blank';a.rel='noopener noreferrer';
    const call=el('a','Appeler',row,'hd-btn');call.href='tel:'+phone.replace(/[^\d+]/g,'');}
   btn('Copier le message',row,e=>{void win.navigator.clipboard?.writeText(text).then(()=>{e.target.textContent='Message copié';});},'hd-btn');
  }
  function orderForm(work,lines,{committed=false,channel='',auto=false}={}){
   const total=el('p',null,work,'hd-total'),name=el('span','',total),sum=el('strong','',total),grid=el('div',null,work,'hd-fields'),amount=field(grid,'Budget à ne pas dépasser','amount',{number:true}),currency=field(grid,'Monnaie','currency',{max:3});let current={};
   const group=auto?null:el('fieldset',null,work,'hd-choice');
   if(group){el('legend','Comment commandez-vous ?',group);for(const [value,text] of CHANNELS){const l=el('label',null,group),i=el('input',null,l);i.type='radio';i.name='channel';i.value=value;i.checked=value===channel;el('span',text,l);}}
   const proof=committed?null:field(el('div',null,work,'hd-fields'),'Devis ou message du fournisseur','proof',{max:240,hint:'Référence, lien…',value:offerProof(lines)||undefined});
   const refresh=picked=>{
    const currencies=[...new Set(picked.map(l=>l.supplier_currency).filter(Boolean))],known=picked.length>0&&currencies.length===1&&picked.every(l=>l.expected_unit_price!=null);
    current={known,total:picked.reduce((n,l)=>n+Number(l.expected_unit_price||0)*Number(l.effective_quantity??l.quantity),0),currency:currencies[0]||''};
    grid.hidden=known||committed;total.hidden=!known;name.textContent='Total de l’achat';sum.textContent=known?money(current.total,current.currency):'';if(!known&&!currency.value)currency.value=current.currency;return known?'Commander pour '+money(current.total,current.currency):'Commander';
   };
   const values=()=>{
    const out={};
    if(!committed){out.amount=current.known?current.total:amountOf(amount);out.currency=current.known?current.currency:need(currency,'Indiquez la monnaie.').toUpperCase();}
    if(group){const on=group.querySelector('input:checked');if(!on){group.querySelector('input').focus();throw Error('Choisissez comment vous commandez.');}out.channel=on.value;}
    if(proof)out.proof_ref=need(proof,'Indiquez le devis ou le message du fournisseur.');return out;
   };
   refresh(lines);return {refresh,values};
  }
  /** Un geste, trois écritures distinctes au serveur : accord d'achat, lancement, envoi. Chacune garde son auteur et sa date. */
  async function order(send,id,v,{committed=false,submitted=false}={}){
   const url=PUR+'/po/'+id;
   try{
    if(!committed)await send(url+'/authorize-commitment',{proof_ref:v.proof_ref,amount:v.amount,currency:v.currency});
    if(!submitted)await send(url+'/submit',{});
    const d=await call(url),sim=simulation(d);if(d.purchase_order.sent_at||d.purchase_order.trigger_mode==='auto')return id;
    if(sim){await loadScript('/dashboards/v43/hub/hub-writer.js');const q=root.V43HubWriter.simulateVendor(id,null,sim.scope,null);await send(q.url,q.body);}
    else await send(url+'/sent',{channel:v.channel});
    return id;
   }catch(e){throw Object.assign(e,{purchase:id});}
  }
  const ORDERED='Commande passée. Revenez ici quand le fournisseur a répondu.';
  function prepare(g){
   const allowed=can('purchase_commitment'),{content,actions}=dialog('Acheter chez '+g.supplier_name,place(g.market_code)),checks=[];
   const picked=()=>checks.filter(([i])=>i.checked).map(([,l])=>l);
   table(content,['Article','Pièces','Prix prévu',''],g.lines.map(l=>tr=>{cell(tr,l.product_name||'Article',l.order_reference);el('td',String(l.effective_quantity),tr);el('td',l.expected_unit_price==null?'À saisir':money(l.expected_unit_price,l.supplier_currency),tr);const i=el('input',null,el('td',null,tr));i.type='checkbox';i.checked=true;i.disabled=!allowed;i.setAttribute('aria-label','Acheter '+l.product_name+' pour '+l.order_reference);checks.push([i,l]);}),'');
   if(g.lines.length===1)content.classList.add('is-single');
   if(!allowed){el('p','Cet achat revient au responsable Hub : l’autorisation d’achat vous manque.',content,'hd-help');return;}
   orderSheet(content,g.lines,{hub:g.procurement_hub_ref,ref:[...new Set(g.lines.map(l=>l.order_reference))].join(', ')});
   const form=orderForm(el('section',null,content,'hd-work'),g.lines,{channel:g.supplier_platform==='whatsapp'?'whatsapp':''});
   const b=btn([form.refresh(g.lines),'hub.commander'],actions,guarded(()=>{
    const ids=picked().map(l=>l.line_id).sort();if(!ids.length)throw Error('Gardez au moins un article.');const v=form.values();
    void act(async(send,hold)=>{
     const id=(await send(PUR+'/po/prepare',{supplier_id:g.supplier_id,procurement_hub_ref:g.procurement_hub_ref,line_ids:ids})).purchase_order.id;
     try{await hold({market:g.market_code,id});}catch(e){throw Object.assign(e,{purchase:id});}
     return order(send,id,v);
    },{button:b,done:ORDERED,reopen:id=>id});
   }),'hd-btn is-primary');
   for(const [i] of checks)i.addEventListener('change',()=>{b.textContent=form.refresh(picked());});
  }

  async function dossier(p){
   let d,anomalies,notes;say('Ouverture…');
   try{[d,anomalies,notes]=await Promise.all([call(PUR+'/po/'+p.id),soft(PUR+'/po/'+p.id+'/anomalies'),soft(PUR+'/po/'+p.id+'/stage-notes/summary').catch(()=>null)]);}catch(e){say(e.message,true);return;}
   say('');const po=d.purchase_order,lines=d.lines,step=nextStep(p),url=PUR+'/po/'+p.id,lease={market:p.market,id:p.id},{content,actions}=dialog(poRef(p.id),[p.supplier,place(p.market),step.text].join(' · '));
   const c=p.commitment_decision,pay=p.payment_decision,expected=lines.reduce((s,l)=>s+(Number(l.expected_unit_price)||0)*Number(l.quantity),0),currencies=[...new Set(lines.map(l=>l.supplier_currency).filter(Boolean))];
   const held=(data.warehouse?.exceptions||[]).filter(e=>e.purchase_order_id===p.id);
   band(content,held.length||late(p)?[...PO_STEPS.slice(0,3),held.length?'Incident à la réception':'Livraison en retard']:PO_STEPS,held.length?3:poStep(p),held.length>0||late(p)||Number(p.anomalies)>0);
   if(held.length)incident(content,held);const work=el('section',null,content,'hd-work');
   if(officer)action(step.key,{p,d,url,lease,work,actions,expected,currencies});
   else if(step.key!=='fini')el('p','Prochaine étape : '+step.text.toLowerCase()+'. Elle revient au responsable Hub.',work,'hd-help');
   if(late(p)&&officer){work.replaceChildren();el('h3','La livraison tarde : relancez le fournisseur.',work);orderSheet(work,lines,{hub:po.procurement_hub_ref,ref:poRef(p.id)},true);}
   if(!work.childElementCount||(held.length&&!late(p)&&step.key==='attendre'))work.remove();
   // Le formulaire de confirmation liste déjà ces lignes : une seule fois à l'écran.
   if(!content.querySelector('.hd-confirm'))table(content,['Commande','Article','Demandé','Confirmé','Reçu','Prix'],lines.map(l=>tr=>{cell(tr,l.order_reference,l.cancelled?'Annulée':'');el('td',l.product_name||'Article',tr);el('td',String(l.quantity),tr);el('td',l.confirmed_quantity==null?'':String(l.confirmed_quantity),tr);el('td',String(l.received_quantity??0),tr);el('td',l.confirmed_unit_price!=null?money(l.confirmed_unit_price,l.confirmed_currency||l.supplier_currency):l.expected_unit_price!=null?money(l.expected_unit_price,l.supplier_currency)+' prévu':'À saisir',tr);}),'Aucune ligne.');
   // Ce qui est déjà décidé, avec son auteur : seulement les faits enregistrés.
   const facts=[c&&['Achat autorisé',money(c.amount,c.currency),[c.decided_by_name,day(c.decided_at),c.proof_ref]],po.sent_at&&['Commandé au fournisseur',day(po.sent_at),[channelName(po.sent_channel)]],pay&&['Règlement autorisé',money(pay.amount,pay.currency),[pay.decided_by_name,day(pay.decided_at),pay.proof_ref]],['confirmed','hub_received'].includes(p.status)&&['Pièces reçues',(p.received??0)+' sur '+(p.expected??0),['Comptées par l’entrepôt']]].filter(Boolean);
   if(facts.length){const tiles=el('dl',null,content,'hd-tiles');for(const [label,value,sub] of facts){const t=el('div',null,tiles);el('dt',label,t);const v=el('dd',value,t);if(sub.some(Boolean))el('small',sub.filter(Boolean).join(' · '),v);}}
   troubles(content,{p,lines,anomalies,url});journal(content,{notes,url,p});
   const papers=el('div',null,actions,'hd-secondary');const wa=/^wa_url:(https:\/\/wa\.me\/\S+)$/.exec(po.notes||'');if(wa&&step.key==='confirmer'){const a=el('a','Ouvrir WhatsApp',papers,'hd-btn');a.href=wa[1];a.target='_blank';a.rel='noopener noreferrer';}
   if(c){const a=el('a','Bon de commande',papers,'hd-btn');a.href=url+'/commitment-pdf';a.setAttribute('download','');}
   if(can('purchase_commitment')&&po.status==='draft'){const b=btn(['Abandonner','hub.abandonner'],papers,()=>{if(win.confirm('Abandonner ce brouillon ? Les articles reviennent dans « Commandes clients à acheter ».'))void act(send=>send(url+'/discard',{}),{button:b,done:'Brouillon abandonné. Les articles sont de nouveau à acheter.'});},'hd-btn');}
  }
  function action(key,{p,d,url,lease,work,actions,expected,currencies}){
   const po=d.purchase_order,again={lease,reopen:()=>p.id},primary=(label,geste,fn)=>{const b=btn([label,geste],actions,guarded(()=>fn(b)),'hd-btn is-primary');return b;};
   const refuse=text=>el('p',text,work,'hd-help');
   if(['commander','envoyer','confirmer'].includes(key)&&!can('purchase_commitment'))return refuse('L’autorisation d’achat vous manque : la Direction l’attribue.');
   if(key==='regler'&&!can('supplier_payment'))return refuse('L’autorisation de règlement vous manque : la Direction l’attribue.');
   if(key==='commander'||key==='envoyer'&&!simulation(d)&&po.trigger_mode!=='auto'){
    const state={committed:!!p.commitment_decision,submitted:key==='envoyer'},live=d.lines.filter(l=>!l.cancelled);orderSheet(work,live,{hub:po.procurement_hub_ref,ref:poRef(po.id)});
    const form=orderForm(work,live,{...state,channel:po.trigger_mode==='whatsapp'?'whatsapp':'',auto:po.trigger_mode==='auto'});
    primary(state.submitted?'Noter l’envoi':form.refresh(live),state.submitted?'hub.envoyer':'hub.commander',b=>{const v=form.values();void act(send=>order(send,p.id,v,state),{...again,button:b,done:ORDERED});});
   }else if(key==='envoyer'||key==='confirmer'){
    const sim=simulation(d);if(sim)return simulate(sim,{p,d,url,lease,work,primary,again,confirm:key==='confirmer'});
    {
     el('h3','Le fournisseur a répondu',work);const slot=el('div',null,work,'hd-confirm'),feedback=el('p','',null,'hd-status is-bad');actions.before(feedback);feedback.dataset.workspaceFeedback='';say('');feedback.setAttribute('role','status');
     loadScript('/dashboards/canonical/js/purchasing-workspace.js').then(()=>{if(!slot.isConnected)return;const locks=new Set();
      // Formulaire d'achat existant : plusieurs vendeurs, reliquat et écart y sont déjà contrôlés.
      root.KomerceCanonicalPurchasingWorkspace.renderConfirmForm(doc,slot,{...po,reference:poRef(po.id)},d.lines,{root:actions.closest('.hd-dialog'),busy:locks,embedded:true,compact:true,act:async(button,lock,spec)=>{feedback.textContent='';await act(send=>send(spec.url,spec.body),{...again,button,done:out=>typeof spec.successMessage==='function'?spec.successMessage(out).replace('Lignes à acheter','Commandes payées à acheter'):'Confirmation enregistrée.'});locks.delete(lock);}});
      // L'action attendue reste en bas de la fenêtre, comme aux autres étapes.
      const send=slot.querySelector('[data-workspace-action="confirm-po"]');if(send){send.classList.add('hd-btn','is-primary');send.addEventListener('click',()=>{if(!busy)say('');});actions.prepend(send);}
     }).catch(()=>{slot.textContent='Formulaire de confirmation indisponible.';});
    }
   }else if(key==='regler'){
    const c=p.commitment_decision;if(!c)return refuse('L’achat doit d’abord être autorisé.');
    const live=d.lines.filter(l=>!l.cancelled),same=live.every(l=>l.confirmed_unit_price!=null&&(l.confirmed_currency||l.supplier_currency)===c.currency),agreed=Number(c.amount),confirmed=same?live.reduce((n,l)=>n+Number(l.confirmed_unit_price)*Number(l.confirmed_quantity||0),0):null,gap=confirmed==null?0:Math.round((confirmed-agreed)*100)/100;
    const sum=el('dl',null,work,'hd-sum'),row=(label,value,cls)=>{el('dt',label,sum);el('dd',value,sum,cls);};row('Accord d’achat',money(agreed,c.currency));if(confirmed!=null){row('Prix confirmé',money(confirmed,c.currency));row('Écart',gap?(gap>0?'+ ':'− ')+money(Math.abs(gap),c.currency):'Aucun',gap>0?'is-bad':'is-ok');}
    const due=confirmed>0?Math.min(confirmed,agreed):agreed,grid=el('div',null,work,'hd-fields'),amount=field(grid,'Montant à régler ('+c.currency+')','amount',{number:true,value:String(Math.round(due*100)/100).replace('.',',')}),proof=field(grid,'Facture ou reçu','proof',{max:240,hint:'Référence, lien…',value:po.purchase_proof_ref||''});
    el('p',gap>0?'Le prix confirmé dépasse l’accord : vous ne pouvez régler que '+money(agreed,c.currency)+'.':'La Finance effectue ensuite le règlement.',work,'hd-help');
    primary('Autoriser le règlement','hub.regler',b=>{const body={proof_ref:need(proof,'Indiquez la facture ou le reçu.'),amount:amountOf(amount),currency:c.currency};void act(send=>send(url+'/authorize-payment',body),{lease,button:b,done:'Règlement autorisé. L’entrepôt attend les pièces.'});});
   }else if(key==='attendre')refuse('Achat complet : en attente de réception. Rien à faire pour vous, les agents réceptionnent les pièces au poste de scan.');
  }
  function simulate(sim,{p,d,url,work,primary,again,confirm}){
   el('h3',confirm?'Réponse du fournisseur · recette':'Envoi au fournisseur · recette',work);el('p','Dossier de recette : aucun fournisseur n’est contacté, aucun paiement ne part.',work,'hd-help');
   primary(confirm?'Confirmer l’achat fournisseur simulé':'Attester l’envoi fournisseur simulé','hub.simuler',b=>void act(async send=>{
    await loadScript('/dashboards/v43/hub/hub-writer.js');
    const lines=confirm?d.lines.map(l=>({purchase_line_id:l.line_id,confirmed_quantity:Number(l.quantity),...(sim.priced?{confirmed_unit_price:Number(l.expected_unit_price),confirmed_currency:l.supplier_currency}:{})})):null;
    const req=root.V43HubWriter.simulateVendor(p.id,lines,sim.scope,confirm?sim.seller:null);return send(req.url,req.body);
   },{...again,button:b,done:'Étape de recette enregistrée.'}));
  }
  function troubles(parent,{p,lines,anomalies,url}){
   const list=anomalies?.anomalies||[],live=lines.filter(l=>!l.cancelled),editable=officer&&nextStep(p).key!=='fini';if(!list.length&&!editable)return;
   const {s,top}=card('Anomalies'+(list.length?' · '+list.length:''),parent),form=el('div',null,s,'hd-fields');form.hidden=true;
   for(const a of list){const r=el('div',null,s,'hd-row'),t=el('div',null,r),line=lines.find(l=>l.line_id===a.purchase_line_id),[stage,moves]=ANOMALY[a.workflow_stage]||ANOMALY.todo;
    el('strong',a.description||a.title||'Anomalie',t);el('small',[line&&line.order_reference+' · '+(line.product_name||'Article'),'signalée le '+day(a.created_at),a.resolved_at&&'close le '+day(a.resolved_at)+' · '+(a.resolution_reference||'')].filter(Boolean).join(' · '),t);
    chip(a.resolved_at?'Close':stage,a.resolved_at?'ok':'attente',r);
    if(a.resolved_at||!anomalies.can_resolve||!officer)continue;
    const ref=field(r,'Référence ou preuve','reference',{max:200});
    for(const [action,label] of moves){const b=btn([label,'hub.anomalie-suite'],r,guarded(()=>{const body={reference:need(ref,'Indiquez une référence.'),action};void act(send=>send(url+'/anomalies/'+encodeURIComponent(a.id)+'/resolve',body),{button:b,reopen:()=>p.id,done:label+' : enregistré.'});}),'hd-btn');}}
   if(!editable)return;
   btn(['Signaler','hub.anomalie'],top,()=>{form.hidden=!form.hidden;},'hd-btn');
   const line=field(form,'Article','line',{options:live.map(l=>[l.line_id,l.order_reference+' · '+(l.product_name||'Article')])}),why=field(form,'Ce qui ne va pas','reason',{max:500,hint:'Rupture, prix différent, retard…'});
   const b=btn(['Enregistrer','hub.anomalie-valider'],form,guarded(()=>{const body={reason:need(why,'Décrivez ce qui ne va pas.'),notify_clients:false};void act(send=>send(url+'/lines/'+encodeURIComponent(line.value)+'/anomaly',body),{button:b,reopen:()=>p.id,done:'Anomalie signalée. Aucun client n’est prévenu automatiquement.'});}),'hd-btn');
  }
  function journal(parent,{notes,url,p}){
   const list=notes?.notes||[];if(!notes||!list.length&&!officer)return;
   const {s}=card('Notes'+(list.length?' · '+list.length:''),parent);
   for(const n of list){const r=el('div',null,s,'hd-row'),t=el('div',null,r);el('span',n.body,t);el('small',[n.author_name,day(n.created_at)].filter(Boolean).join(' · '),t);}
   if(!officer)return;const form=el('div',null,s,'hd-fields'),text=field(form,'Ajouter une note','note',{max:1500});form.classList.add('is-note');
   const b=btn(['Ajouter','hub.note'],form,guarded(()=>{const body={content:need(text,'Écrivez la note.')};void act(send=>send(url+'/stage-notes/summary',body),{button:b,reopen:()=>p.id,done:'Note ajoutée.'});}),'hd-btn');
  }

  const refresh=async()=>{if(!host.isConnected){win.clearInterval(timer);return;}if(busy||tab==='produits'||doc.querySelector('.hd-dialog[open]')||host.contains(doc.activeElement)&&/INPUT|SELECT|TEXTAREA/.test(doc.activeElement.tagName))return;try{await read();draw();}catch{/* la prochaine lecture le dira */}};
  const timer=win.setInterval(refresh,60000);
  el('p','Chargement…',body,'hd-empty');
  try{await read();draw();}catch(e){body.replaceChildren();say(e.message,true);btn('Réessayer',body,()=>void read().then(()=>{say('');draw();}).catch(x=>say(x.message,true)),'hd-btn');}
  return {show:key=>{if(!data)openTab=key;else{tab=key;draw();}}};
 }
 const api={mount,nextStep,toBuy,todo,simulation,poRef,refusal,orderMessage,offerProof,badge,late,relanceMessage,category,kanban,ticket,level,COLUMNS,PURPOSE,poStep,orderStep};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44HubDesk=api;
})(typeof window!=='undefined'?window:globalThis);
