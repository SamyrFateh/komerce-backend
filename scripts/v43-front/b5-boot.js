/* B5 : lectures et gestes canoniques bornés au contexte. */
(async function(){'use strict';
const main=document.getElementById('main'),id=document.body.dataset.destination;
const fetchJson=async url=>{const r=await fetch(url,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});if(!r.ok)throw Error('Lecture refusée');return r.json();};
let caps=null,market='ALL',tab='',version=0,state=null,query='',selected='',filter='all',detailTab='overview',communicationSelected='',orderReference='',clientId='',communicationFilter=emptyCommunicationFilter();
function emptyCommunicationFilter(){return{q:'',cat:'',channel:'',state:'',from:'',to:'',context:''};}
const denied=()=>{main.innerHTML='<section class="panel" data-v43-denied><h2>Accès indisponible</h2><p class="muted">Lecture non autorisée ou indisponible.</p></section>';};
async function draw(){const v=++version;try{const next=await window.V43B5Adapter.load(url=>{if(v!==version)throw Error('Périmètre modifié');return fetchJson(url);},{caps,id,market,tab,selected,orderReference,clientId});if(v!==version)return;if(next.denied){state=null;denied();return;}state=next;caps=state.caps;renderState();mountRmExtras();}catch(e){if(v===version){state=null;denied();}}}
/** RM04 : registre des partenaires du marché (partners.read / partners.manage), sous Certifications / prestataires. */
function mountRmExtras(){const A=window.V44PartnersActions;if(id!=='providers'||!A||!state)return;let host=document.getElementById('rm-partners-actions');if(!host){host=document.createElement('div');host.id='rm-partners-actions';document.body.appendChild(host);}if(host.dataset.mounted)return;host.dataset.mounted='1';A.mount({host,fetchFn:fetch.bind(window),caps:state.caps}).catch(()=>{host.textContent='Registre des partenaires non disponible.';});}
function renderState(){
 const localQuery=id==='users'?query.trim().toLocaleLowerCase('fr'):'';
 const localRows=localQuery&&Array.isArray(state.localRows)?state.localRows.filter(row=>row.some(value=>String(value??'').toLocaleLowerCase('fr').includes(localQuery))):state.localRows;
 main.dataset.compactMarket=state.market;
 const ref=window.V43B5Reference({...state,localRows,tab,query,filter,detailTab,communicationSelected,communicationFilter,title:document.body.dataset.title,subtitle:document.body.dataset.subtitle});const body=ref.body();tab=ref.tab();const context=id!=='communications'?'':orderReference?'<p class="note">Commande '+state.esc(orderReference)+'</p>':clientId?'<p class="note">Client sélectionné</p>':'';main.innerHTML=context+ref.heading()+body;
// Restore only the existing delegated management entry points. Their dialogs re-read actor, assignment, capabilities and mutation proofs.
for(const control of main.querySelectorAll?.('[data-b5-market-control],[data-b5-doc-guide]')||[]){if(id!=='markets'||state.central!==true||!control.hasAttribute('data-b5-market-control'))control.remove();}
for(const control of main.querySelectorAll?.('[data-b5-market-manager]')||[]){
 const kind=control.dataset.b5MarketManager,code=control.dataset.marketCode||state.selected?.code;
 const details=id==='markets'?state.selected:id==='providers'&&kind==='provider'?state.providerMarkets?.find(row=>row.code===code):null;
 const permitted=kind==='team'?details?.teamActions:kind==='network'?details?.networkActions:kind==='provider'?details?.canManage:false;
 if(!permitted||details.code!==code||!state.codes.includes(code))control.remove();
}
if(id==='users'){
 if(state.central&&state.canManageUsers&&state.users)mountNativeUserEntries();
 const search=main.querySelector('[data-b5-user-query]');
 if(search){
  search.placeholder='Nom, e-mail, profil, code relais…';
  search.setAttribute('aria-label','Rechercher un utilisateur ou une équipe locale');
 }
 mountUserRegisters();
}
if(id==='providers'&&state.central&&Array.isArray(state.certificationRows))mountCertificationGroups();
if(id==='markets'&&state.selected&&detailTab==='overview')mountMarketReadiness();
if(id==='docs'&&caps?.role==='market_operator'&&caps.destinations?.every(x=>x==='docs'))void v44PreparationPost();
if(id==='markets'&&state.central===true&&!state.selected){
 let create=main.querySelector('[data-b5-market-control="new"]');
 if(!create){
  create=[...main.querySelectorAll('button')].find(b=>b.textContent.trim()==='+ Nouveau marché');
  if(!create){create=document.createElement('button');create.type='button';create.className='button primary';create.textContent='+ Nouveau marché';(main.querySelector('.head')||main).append(create);}
  create.disabled=false;create.removeAttribute('title');create.dataset.b5MarketControl='new';
 }
 create.title='Création centrale indépendante du filtre de consultation';
 void mountTeamMode();
}
if(id==='communications'&&Array.isArray(state.communicationRows))mountCommunicationRegister();
}
// Réglage « Seul / En équipe » et gestes à relire, sous le registre des marchés.
async function mountTeamMode(){
 if(!Array.isArray(state.marketRows)||main.querySelector('[data-team-mode-host]'))return;
 const host=document.createElement('div');host.dataset.teamModeHost='';main.append(host);
 try{await v44MarketAsset('market-team-mode');if(host.isConnected)await window.KomerceMarketTeamMode.mount(host,{names:Object.fromEntries(state.marketRows.map(m=>[m.code,m.name||m.code]))});}
 catch{host.remove();}
}
function communicationOrderTarget(row){
 if(!row||!caps?.destinations?.includes('orders')||!caps.destinations.includes('communications')||
    typeof row.ord!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(row.ord)||
    !/^[A-Z]{2}$/.test(row.m||'')||(market!=='ALL'&&market!==row.m))return null;
 const grant=caps.markets?.find(m=>m.market_code===row.m);
 if(!grant||(!state.central&&(caps.role!=='market_operator'||
    !['client.read','dashboard.market.read','operations.read'].every(k=>grant.capabilities?.includes(k)))))return null;
 return {reference:row.ord,orderMarket:row.m};
}
function mountCommunicationRegister(){
 const table=main.querySelector('.sheet table');
 if(!table)return;
 table.classList.add('km-communication-register','km-business-table');
 table.closest('.sheet')?.classList.add('km-business-register');
 const headings=[...table.querySelectorAll('thead th')];
 if(headings.length!==9)return;
 headings[8].remove();
 headings[1].textContent='Client lié';
 for(const row of table.querySelectorAll('tbody tr')){
  const button=row.querySelector('button[data-b5-cc-open]');
  if(!button){const cell=row.querySelector('td[colspan="9"]');if(cell)cell.colSpan=8;continue;}
  const record=state.communicationRows.find(r=>r.id===button.dataset.b5CcOpen);
  const cells=[...row.cells];if(!record||cells.length!==9)continue;
  const client=cells[1],identity=client.querySelector('strong');
  if(identity){
   identity.textContent=record.clientName||(record.clientId?'Identité non disponible':'Non rattaché');
   if(record.clientId)identity.title=record.clientId;
  }
  const target=window.parent!==window&&communicationOrderTarget(record);
  if(target){
   const link=document.createElement('button');link.type='button';link.className='km-record-identity';
   link.textContent=target.reference;link.dataset.b5CcOrder=record.id;link.setAttribute('aria-label','Ouvrir la commande '+target.reference);
   cells[4].replaceChildren(link);
  }
  const ref=cells[5].textContent.trim();
  button.textContent=ref;button.className='km-communication-identity';
  button.setAttribute('aria-label','Consulter '+ref);
  cells[5].replaceChildren(button);cells[8].remove();
  if(record.amount&&!record.channel)cells[6].classList.add('km-number');
  etat(cells[7],{generated:'ok',delivered:'ok',sent:'ok',acknowledged:'ok',resolved:'ok',error:'alerte',failed:'alerte',open:'attente',pending:'attente'}[record.state]||'clos');
  for(let i=0;i<8;i++)cells[i].dataset.label=headings[i].textContent;
 }
}
/** Pastille d'état commune : la couleur aide, le libellé dit tout. */
function etat(cell,tone){if(!cell||cell.querySelector('.km-etat'))return;const chip=document.createElement('span');chip.className='km-etat';chip.dataset.etat=tone;chip.textContent=cell.textContent.trim();cell.replaceChildren(chip);}
function mountMarketReadiness(){
 const panel=[...main.querySelectorAll('.card')].find(p=>p.querySelector('h2')?.textContent==='Préparation et prérequis d’ouverture');
 if(!panel)return;
 const title=panel.querySelector('h2');
 if(state.central!==true&&!state.selected.readiness){mountMarketMeans(panel);return;}
 const add=(parent,tag,text,cls)=>{const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;parent.append(node);return node;};
 const root=document.createElement('div');root.dataset.marketReadiness='';
 const value=state.selected.readiness;
 add(root,'p', 'Cycle de vie : '+({ACTIVE:'Ouvert',PROVISIONING:'En préparation',SUSPENDED:'Suspendu',PLANNED:'Planifié',CLOSED:'Fermé'}[state.selected.status]||'Non disponible'),'hint');
 if(!value) add(root,'p','Préparation non disponible : verdict détaillé du serveur indisponible.','hint');
 else {
  add(root,'p',value.ready?'Prêt à l’ouverture':'Préparation non conforme',value.ready?'chip good':'chip warn');
  for(const [key,label] of [['platform','Plateforme'],['operations','Exploitation']]){
   const group=value[key],section=add(root,'section','','checkrow');
   const body=add(section,'div','');
   add(body,'h3',label);
   add(body,'p',group.ready?'Conforme selon le serveur':'À traiter');
   if(group.blockers.length){
    const list=add(body,'ul','');
    for(const item of group.blockers){
     add(list,'li',item.message).title=item.code;
    }
   }
  }
  add(root,'p','Ces contrôles évaluent les conditions applicables à l’état actuel du marché. Ils ne remplacent pas son cycle de vie.','hint');
 }
 panel.replaceChildren(title,root);
}
/** Responsable : ce qu'il gère vraiment, à la place d'un contrôle d'ouverture que seule la Direction lit. */
function mountMarketMeans(panel){
 const m=state.selected,title=document.createElement('h2');title.textContent='Mon équipe et mon réseau';
 const rows=[['Équipe',m.localTeam&&m.localTeam.length+' personne(s)','access','Voir l’équipe'],
  ['Relais',m.relays&&m.relays.filter(r=>r.state==='Actif').length+' actif(s) sur '+m.relays.length,'network','Voir les relais']];
 panel.replaceChildren(title,...rows.filter(([,value])=>value).map(([label,value,target,action])=>{
  const row=document.createElement('div'),text=document.createElement('div'),name=document.createElement('b'),count=document.createElement('div'),go=document.createElement('button');
  row.className='checkrow';text.style.flex='1';name.textContent=label;count.className='hint';count.textContent=value;
  go.type='button';go.className='button';go.dataset.b5MarketTab=target;go.textContent=action;
  text.append(name,count);row.append(text,go);return row;
 }));
}
// Registre technique dit en clair. Un code inconnu reste affiché tel quel, jamais masqué.
const PROVIDER_NAMES={'africas-talking':'Africa’s Talking',aliexpress:'AliExpress',allegro:'Allegro',authkey:'Authkey',brevo:'Brevo',cj:'CJ Dropshipping',cloudinary:'Cloudinary',ebay:'eBay',imagekit:'ImageKit','kartapay-km':'KartaPay · Comores','meta-whatsapp':'WhatsApp (Meta)','mtn-momo-cg':'MTN MoMo · Congo',noon:'Noon','orange-money-cm':'Orange Money · Cameroun',paypal:'PayPal',qrserver:'QR Server',sentry:'Sentry',stripe:'Stripe',twilio:'Twilio'};
const CAPABILITY_FAMILIES={messaging:'Messages',purchasing:'Achats',sourcing:'Sourcing',payments:'Paiements',media:'Photos et vidéos',auth:'Connexion',documents:'Documents',ops:'Surveillance'};
const CAPABILITY_NAMES={runtime:'envoi',readiness:'préparation',auto_order:'commande automatique',reconcile_order:'rapprochement de commande',reconcile_fulfillment:'rapprochement de livraison',reconcile_payment:'rapprochement de paiement',exact_unit:'article exact',live_stock_price:'stock et prix en direct',manual_procurement:'achat manuel',catalog_stock:'stock du catalogue',catalog_live_read:'lecture du catalogue',catalog_pipeline:'import du catalogue',contract:'contrat',order_create_readback:'création et relecture',payment_sandbox:'paiement de test',grouped_parent_payment_sandbox:'paiement groupé de test',real_debit:'débit réel',outbound_whatsapp:'envoi WhatsApp',otp_delivery:'code de connexion',transactional_email_send:'envoi d’e-mail',upload:'envoi de fichier',webhook_status_recheck:'relecture du statut',account_read:'lecture du compte',outbound_template_send:'envoi de modèle',inbound_webhook:'réception',auth_collections:'accès encaissement',request_to_pay:'demande de paiement',capture:'encaissement',webhook:'retour du prestataire',qr_render:'QR code',error_forwarding:'remontée d’erreurs',intent_webhook_confirmation:'confirmation de paiement',refund:'remboursement'};
const REFUSAL_NAMES={CERTIFICATION_PROVIDER_UNSUPPORTED:'pas encore certifié',CERTIFICATION_RUNTIME_ENVIRONMENT_REQUIRED:'environnement à préciser',CERTIFICATION_CAPABILITY_GAP:'fonction manquante',CERTIFICATION_CAPABILITY_NOT_PROVEN:'preuve manquante'};
const capabilityName=code=>{const [family,...rest]=String(code).split('.'),name=CAPABILITY_NAMES[rest.join('.')];return CAPABILITY_FAMILIES[family]&&name?CAPABILITY_FAMILIES[family]+' · '+name:String(code);};
const decisionName=text=>String(text).replace(/^Refusé · (\w+)$/,(_,code)=>'Refusé · '+(REFUSAL_NAMES[code]||code));
function mountCertificationGroups(){
 const panel=[...main.querySelectorAll('.panel')].find(p=>p.querySelector('h2')?.textContent==='Certifications des prestataires');
 const sheet=panel?.querySelector('.sheet');if(!sheet)return;
 const add=(parent,tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;parent.append(n);return n;};
 const register=(parent,titles)=>{const table=add(parent,'table');table.className='table km-business-table';const header=add(add(table,'thead'),'tr');for(const title of titles){const th=add(header,'th',title);th.scope='col';}const body=add(table,'tbody');
  return values=>{const tr=add(body,'tr');return values.map((value,i)=>{const td=add(tr,'td',value);td.dataset.label=titles[i];return td;});};};
 const root=document.createElement('div');root.className='km-certifications';
 const groups=new Map();
 for(const row of state.certificationRows){const key=row[0];if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}
 if(!groups.size)add(root,'p','Aucune certification projetée.');
 else{
  const line=register(root,['Prestataire','Fonctions','Autorisées','Refusées','Non disponibles','']);
  for(const [provider,records] of groups){
   const name=PROVIDER_NAMES[provider]||provider,allow=records.filter(r=>r[3]==='Autorisé').length,deny=records.filter(r=>String(r[3]).startsWith('Refusé · ')).length;
   const cells=line([name,String(records.length),String(allow),String(deny),String(records.length-allow-deny),'']);
   const open=add(cells[5],'button','Voir');open.type='button';open.className='button';open.dataset.certification=provider;open.setAttribute('aria-label','Voir '+name);
   open.addEventListener('click',()=>{
    const dialog=document.createElement('dialog');dialog.className='km-certification-dialog';const head=add(dialog,'header');add(head,'h2',name);
    const close=add(head,'button','Fermer');close.type='button';close.className='button';close.addEventListener('click',()=>dialog.close());
    const detail=register(dialog,['Fonction','Preuve','Décision']);
    for(const row of records){const out=detail([capabilityName(row[1]),row[2]==='UNQUALIFIED'?'Aucune':'Niveau '+row[2],decisionName(row[3])]);out[0].title=row[1];out[2].title=row[3];out[2].className=row[3]==='Autorisé'?'km-runtime-allowed':String(row[3]).startsWith('Refusé · ')?'km-runtime-denied':'';}
    dialog.addEventListener('close',()=>{dialog.remove();open.focus();},{once:true});document.body.append(dialog);dialog.showModal();
   });
  }
 }
 sheet.replaceWith(root);
}
function wrapLegacyActions(){
 for(const button of main.querySelectorAll?.('[data-b5-market-manager],[data-b5-market-control],[data-b5-doc-guide]')||[]){
  if(button.closest('details'))continue;
  const panel=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='Autres actions';
  panel.append(summary);
  button.before(panel);
  panel.append(button);
 }
}

document.addEventListener('change',ev=>{if(id==='communications'&&state&&ev.target.matches('[data-b5-cc-filter]')&&ev.target.dataset.b5CcFilter!=='q'){const k=ev.target.dataset.b5CcFilter;if(Object.hasOwn(communicationFilter,k)){communicationFilter[k]=String(ev.target.value);communicationSelected='';renderState();}return;}if(id==='markets'&&state&&ev.target.matches('[data-b5-market-filter-select]')){filter=ev.target.value;renderState();return;}if(id==='users'&&state&&ev.target.matches('[data-b5-user-query]')){query=String(ev.target.value);renderState();}});
document.addEventListener('input',ev=>{if(id==='communications'&&state&&ev.target.matches('[data-b5-cc-filter="q"]')){communicationFilter.q=String(ev.target.value);communicationSelected='';renderState();const q=document.getElementById('cc-query');q?.focus();q?.setSelectionRange(communicationFilter.q.length,communicationFilter.q.length);}});
async function downloadCommunication(key){const v=version;const row=state?.communicationRows?.find(r=>r.id===key&&r.pdfReady);if(!row||!state.central||communicationSelected!==key)return;try{const response=await fetch('/api/admin/communications/'+encodeURIComponent(key)+'/download'+(market==='ALL'?'':'?market='+encodeURIComponent(market)),{credentials:'same-origin'});if(v!==version||!state||communicationSelected!==key)return;if(!response.ok||!response.headers.get('Content-Type')?.startsWith('application/pdf'))throw Error('PDF indisponible');const blob=await response.blob();if(v!==version||!state||communicationSelected!==key)return;const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='document.pdf';a.click();URL.revokeObjectURL(url);}catch(e){if(v===version&&communicationSelected===key){const note=document.querySelector('[data-b5-cc-download-status]');if(note)note.textContent='PDF indisponible.';}}}
let guideOpening=false;
async function openDocumentation(panel=main){
 if(id!=='docs'||!state?.allowed('docs')||guideOpening||main.querySelector('[data-v43-guide]'))return;
 const v=version;guideOpening=true;
 const host=document.createElement('section'),status=document.createElement('p'),close=document.createElement('button');
 host.setAttribute('data-v43-guide','');status.setAttribute('role','status');status.textContent='Lecture du guide…';
 close.type='button';close.className='button';close.textContent='Retour aux procédures';
 host.append(close,status);panel.append(host);
 let active=true;
 const current=()=>active&&version===v&&host.isConnected;
 close.addEventListener('click',()=>{active=false;host.remove();});
 try{
  const fresh=await fetchJson('/api/market-delegation/session/capabilities');
  if(!current())return;
  if(!fresh?.destinations?.includes('docs')||!['admin','market_operator','finance','sourcing','agent_hub','agent_relais','agent_transitaire','support'].includes(fresh.role))throw Error('Documentation non autorisée.');
  const response=await fetch('/admin/documentation',{credentials:'same-origin',cache:'no-store',headers:{Accept:'text/html'}});
  if(!response.ok||response.redirected)throw Error('Documentation indisponible.');
  const parsed=new DOMParser().parseFromString(await response.text(),'text/html');
  if(!current())return;
  const source=parsed.querySelector('main.kmc-documentation');
  if(!source||source.querySelectorAll('.doc-chapter').length!==17)throw Error('Guide incomplet.');
  // Only static documentation content, never the canonical navigation or scripts.
  source.querySelectorAll('script,iframe,object,embed,form,base,link,meta').forEach(node=>node.remove());
  source.querySelectorAll('*').forEach(node=>Array.from(node.attributes).forEach(attr=>{if(/^on/i.test(attr.name)||attr.name==='srcdoc')node.removeAttribute(attr.name);}));
  const map={
   '/admin/orders':'orders','/admin/workspaces/catalog':'catalog','/admin/import-runtime':'sourcing',
   '/admin/workspaces/pricing':'eco','/admin/workspaces/purchasing':'purchase','/admin/hub':'hub',
   '/admin/hub?branch=operations':'hub','/admin/workspaces/shipping-customs':'shipping','/admin/relais-live':'relay',
   '/dashboards/canonical/access.html':'markets','/dashboards/canonical/market-autonomy.html':'markets',
   '/dashboards/canonical/market-catalog.html':'catalog','/admin/finance':'cash',
   '/admin/workspaces/accounting':'cash','/admin/users':'users','/admin/providers':'providers','/admin/settings':'settings'
  };
  source.querySelectorAll('a[href]').forEach(link=>{
   const href=link.getAttribute('href');
   if(href.startsWith('#'))return;
   if(/^\/dashboards\/canonical\/manual\/screens\/[A-Za-z0-9_]+\.png$/.test(href)||/^\/(?:KM|CM|CG)$/.test(href))return;
   const dest=map[href];
   if(dest&&[...(fresh.destinations||[]),...(fresh.contextual||[])].includes(dest)){
    const button=parsed.createElement('button');button.type='button';button.className='button';button.textContent=link.textContent;button.dataset.docDestination=dest;link.replaceWith(button);
   }else{
    const label=parsed.createElement('span');label.textContent=link.textContent+' (poste non autorisé ou non raccordé)';link.replaceWith(label);
   }
  });
  source.querySelectorAll('img[src]').forEach(img=>{if(!/^\/dashboards\/canonical\/manual\/screens\/[A-Za-z0-9_]+\.png$/.test(img.getAttribute('src')))img.remove();});
  const content=document.importNode(source,true);content.removeAttribute('id');
  const note=document.createElement('p');note.className='note';note.textContent='Le filtre métier est documentaire. Il ne donne aucun droit. Les illustrations historiques restent des maquettes, non des preuves V43.';
  host.append(note,content);
  const legacy=await window.V43B5LegacyFrame(content,'Procédures Komerce',['documentation'],['documentation']);
  if(!current())return;
  status.textContent='';
  if(!legacy.KomerceDocumentation?.mount)throw Error('Interactions documentaires indisponibles.');
  legacy.KomerceDocumentation.mount(content,fresh.role);
  content.addEventListener('click',event=>{
   const button=event.target.closest('[data-doc-destination]');if(!button||!current())return;
   const page=button.dataset.docDestination;
   if([...(fresh.destinations||[]),...(fresh.contextual||[])].includes(page))window.parent.postMessage({type:'km-v43-navigate',page},location.origin);
  });
  host.scrollIntoView?.({block:'start'});
 }catch(e){if(current())status.textContent=e.message;}
 finally{guideOpening=false;}
}
document.addEventListener('click',event=>{
 const link=event.target.closest('[data-b5-doc-guide]');
 if(id==='docs'&&link&&main.contains(link)){event.preventDefault();void openDocumentation(link.closest('details')||main);}
});
const centralIdentity=async()=>{
 const me=await fetchJson('/api/auth/me');
 if(!me?.id||me.role!=='admin')throw Error('Acteur central non confirmé.');
 return me.id;
};
const centralJournal=actor=>'km-v43-central-management:'+actor;
const centralLeadUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
function centralLeadPreparation(raw,actor,scope){
 try{
  const p=JSON.parse(raw);
  if(p?.actor!==actor||p.action!=='replace-lead'||p.target!==scope||!centralLeadUuid(p.id)||!centralLeadUuid(p.assignment_id)||!centralLeadUuid(p.from_membership_id)||!centralLeadUuid(p.to_membership_id)||p.from_membership_id===p.to_membership_id)return null;
  return p;
 }catch{return null;}
}
async function recoverCentralLead(actor,scope,current,authority){
 const storage=window.localStorage,locks=window.navigator?.locks,key=centralJournal(actor);
 if(!locks?.request||!current())throw Error('Contexte de reprise indisponible.');
 return locks.request(key,{ifAvailable:true},async lock=>{
  if(!lock||!current()||await centralIdentity()!==actor)throw Error('Acteur ou contexte modifié.');
  await authority();
  const raw=storage.getItem(key),p=centralLeadPreparation(raw,actor,scope);
  if(!p)throw Error('Préparation de transfert non rapprochable.');
  const response=await fetch('/api/admin/markets/'+scope+'/control-plane',{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Delegation-Actor':actor,'X-Correlation-Id':p.id,'X-Delegation-Assignment':p.assignment_id,'X-Recovery-Lead-From':p.from_membership_id,'X-Recovery-Lead-To':p.to_membership_id}});
  const data=await response.json().catch(()=>null),fact=data?.lead_recovery;
  if(!response.ok||data?.market?.code!==scope||fact?.state!=='COMMITTED'||fact.actor_id!==actor||fact.correlation_id!==p.id||fact.assignment_id!==p.assignment_id||fact.from_membership_id!==p.from_membership_id||fact.to_membership_id!==p.to_membership_id)throw Error('Aucune preuve terminale exacte. Préparation conservée.');
  await authority();
  if(await centralIdentity()!==actor||!current()||storage.getItem(key)!==raw)throw Error('Préparation ou contexte modifié.');
  storage.removeItem(key);
  return fact;
 });
}
function centralUserPreparation(raw,actor){
 try{
  const p=JSON.parse(raw),action={invite:'POST invitation',grant:'POST market-scopes',revoke:'DELETE market-scopes',resend:'POST resend-invitation',role:'PUT role',password:'PUT password',anonymize:'DELETE anonymize'};
  if(p?.actor!==actor||!centralLeadUuid(p.id)||!Object.hasOwn(action,p.userOperation)||p.action!==action[p.userOperation]||
  (p.userOperation==='invite'?p.target!==null:!centralLeadUuid(p.target))||!Array.isArray(p.marketCodes)||p.marketCodes.length>20||
  p.marketCodes.some(c=>typeof c!=='string'||!/^[A-Z]{2}$/.test(c))||new Set(p.marketCodes).size!==p.marketCodes.length||
  (p.userOperation==='invite'&&(p.marketCodes.length===0||p.scopeRole!=='manager'))||
  (p.userOperation==='grant'&&(p.marketCodes.length!==1||!['viewer','manager'].includes(p.scopeRole)))||
  (p.userOperation==='revoke'&&(p.marketCodes.length!==1||p.scopeRole!==null))||
  (['resend','password','anonymize'].includes(p.userOperation)&&(p.marketCodes.length!==0||p.scopeRole!==null))||
  (p.userOperation==='role'&&(!['client','agent_relais','agent_hub','agent_transitaire','admin','market_operator','finance','sourcing'].includes(p.targetRole)||(p.targetRole==='market_operator'?(p.marketCodes.length===0||p.scopeRole!=='manager'):(p.marketCodes.length!==0||p.scopeRole!==null))))||
  (p.userOperation!=='role'&&p.targetRole!==undefined))return null;
  return {...p,marketCodes:[...p.marketCodes].sort()};
 }catch{return null;}
}
async function recoverCentralUser(actor,current,authority){
 const storage=window.localStorage,locks=window.navigator?.locks,key=centralJournal(actor);
 if(!locks?.request||!current())throw Error('Contexte de reprise indisponible.');
 return locks.request(key,{ifAvailable:true},async lock=>{
  if(!lock||!current()||await centralIdentity()!==actor)throw Error('Acteur ou contexte modifié.');
  await authority();
  const raw=storage.getItem(key),p=centralUserPreparation(raw,actor);
  if(!p)throw Error('Préparation utilisateur non rapprochable.');
  const headers={Accept:'application/json','X-Delegation-Actor':actor,'X-Correlation-Id':p.id,'X-Management-Preparation':'user-v43','X-Recovery-User-Operation':p.userOperation,...(p.target?{'X-Recovery-User-Target':p.target}:{}),...(p.marketCodes.length?{'X-Recovery-User-Markets':p.marketCodes.join(',')}:{}),...(p.scopeRole?{'X-Recovery-User-Scope':p.scopeRole}:{}),...(p.targetRole?{'X-Recovery-User-Role':p.targetRole}:{})};
  const response=await fetch('/api/admin/users/markets',{credentials:'same-origin',cache:'no-store',headers});
  const data=await response.json().catch(()=>null),f=data?.user_recovery;
  if(!response.ok||f?.state!=='COMMITTED'||f.actor_id!==actor||f.correlation_id!==p.id||f.operation!==p.userOperation||f.target_id!==p.target||
  JSON.stringify(f.market_codes)!==JSON.stringify(p.marketCodes)||f.scope_role!==p.scopeRole||f.target_role!==p.targetRole||!centralLeadUuid(f.user_id)||(p.target!==null&&f.user_id!==p.target)||f.invitation_sent!==null)
   throw Error('Aucune preuve terminale exacte. Préparation conservée.');
  await authority();
  if(await centralIdentity()!==actor||!current()||storage.getItem(key)!==raw)throw Error('Préparation ou contexte modifié.');
  storage.removeItem(key);return f;
 });
}
function centralMarketPreparation(raw,actor,scope){
 try{
  const p=JSON.parse(raw),op=p?.marketOperation;
  if(p?.actor!==actor||!centralLeadUuid(p.id)||!['provision','reprovision','timezone','lifecycle','assignment','attest','revoke'].includes(op)||p.action!==op||
   !/^[A-Z]{2}$/.test(p.target||'')||(scope!=='ALL'&&scope!==p.target)||
   (op==='provision'?(p.marketId!==null||p.marketStatus!==null||p.assignmentId!==null||p.assignmentStatus!==null):(!centralLeadUuid(p.marketId)||!['PROVISIONING','ACTIVE','SUSPENDED','CLOSED'].includes(p.marketStatus)))||
   (p.assignmentId===null?p.assignmentStatus!==null:(!centralLeadUuid(p.assignmentId)||!['DRAFT','ACTIVE','SUSPENDED','ENDED'].includes(p.assignmentStatus)))||
   (['provision','reprovision','attest','revoke'].includes(op)&&!centralLeadUuid(p.selection))||
   (op==='reprovision'&&(p.marketStatus!=='PROVISIONING'||(p.assignmentStatus!==null&&p.assignmentStatus!=='ENDED')))||
   (op==='timezone'&&(p.marketStatus!=='PROVISIONING'||p.assignmentStatus!=='ACTIVE'||typeof p.selection!=='string'||!/^[A-Za-z0-9_+/-]{1,100}$/.test(p.selection)))||
   (op==='lifecycle'&&!['ACTIVE','SUSPENDED'].includes(p.selection))||
   (op==='assignment'&&(!['ACTIVE','SUSPENDED','ENDED'].includes(p.selection)||!['ACTIVE','SUSPENDED'].includes(p.assignmentStatus))))return null;
  return p;
 }catch{return null;}
}
function centralMarketHeaders(p){
 return {'X-Management-Preparation':'market-v43',...(p.marketId?{'X-Management-Market-Id':p.marketId}:{}),
 ...(p.assignmentId?{'X-Management-Assignment':p.assignmentId}:{}),...(p.marketStatus?{'X-Management-Market-Status':p.marketStatus}:{}),
 ...(p.assignmentStatus?{'X-Management-Assignment-Status':p.assignmentStatus}:{})};
}
async function recoverCentralMarket(actor,scope,current,authority){
 const storage=window.localStorage,locks=window.navigator?.locks,key=centralJournal(actor);
 if(!locks?.request||!current())throw Error('Contexte de reprise indisponible.');
 return locks.request(key,{ifAvailable:true},async lock=>{
  if(!lock||!current()||await centralIdentity()!==actor)throw Error('Acteur ou contexte modifié.');
  await authority();
  const raw=storage.getItem(key),p=centralMarketPreparation(raw,actor,scope);
  if(!p)throw Error('Préparation marché non rapprochable.');
  const headers={Accept:'application/json','X-Delegation-Actor':actor,'X-Correlation-Id':p.id,...centralMarketHeaders(p),'X-Recovery-Market-Operation':p.marketOperation,'X-Recovery-Market-Selection':p.selection};
  const response=await fetch('/api/admin/markets/'+p.target+'/control-plane',{credentials:'same-origin',cache:'no-store',headers});
  const data=await response.json().catch(()=>null),f=data?.market_recovery,provisioning=['provision','reprovision'].includes(p.marketOperation),document=['attest','revoke'].includes(p.marketOperation);
  if(!response.ok||data?.market?.code!==p.target||f?.state!=='COMMITTED'||f.actor_id!==actor||f.correlation_id!==p.id||
   f.operation!==p.marketOperation||f.market_code!==p.target||f.market_id!==p.marketId||f.assignment_id!==p.assignmentId||
   f.market_status!==p.marketStatus||f.assignment_status!==p.assignmentStatus||f.selection!==p.selection||!centralLeadUuid(f.result_market_id)||
   (p.marketId!==null&&f.result_market_id!==p.marketId)||(provisioning?(!centralLeadUuid(f.result_assignment_id)||f.result_assignment_id===p.assignmentId):f.result_assignment_id!==p.assignmentId)||
   !centralLeadUuid(f.object_id)||(!document&&f.object_id!==f.result_market_id)||(p.marketOperation==='revoke'&&f.object_id!==p.selection))
   throw Error('Aucune preuve terminale exacte. Préparation conservée.');
  await authority();
  if(await centralIdentity()!==actor||!current()||storage.getItem(key)!==raw)throw Error('Préparation ou contexte modifié.');
  storage.removeItem(key);return f;
 });
}
const managementFenceVersion='v43-fence-1';
function managementCancelInput(p,family,spec){
 if(p?.fenceVersion!==managementFenceVersion)return null;
 return {protocol:managementFenceVersion,family,correlationId:p.id,spec};
}
function sameManagementProof(a,b){
 if(a===b)return true;
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>sameManagementProof(x,b[i]));
 return !!a&&!!b&&typeof a==='object'&&typeof b==='object'&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&sameManagementProof(a[k],b[k]));
}
function centralMarketCancelInput(raw,actor,scope){
 const lead=centralLeadPreparation(raw,actor,scope);
 if(lead)return managementCancelInput(lead,'lead',{marketCode:scope,expectedAssignment:lead.assignment_id,fromMembershipId:lead.from_membership_id,toMembershipId:lead.to_membership_id});
 const p=centralMarketPreparation(raw,actor,scope);
 return p?managementCancelInput(p,'market',{marketCode:p.target,operation:p.marketOperation,selection:p.selection,marketId:p.marketId,assignmentId:p.assignmentId,marketStatus:p.marketStatus,assignmentStatus:p.assignmentStatus}):null;
}
function centralUserCancelInput(raw,actor){
 const p=centralUserPreparation(raw,actor);
 return p?managementCancelInput(p,'user',{operation:p.userOperation,targetId:p.target,marketCodes:p.marketCodes,scopeRole:p.scopeRole,...(p.userOperation==='role'?{targetRole:p.targetRole}:{})}):null;
}
async function requestManagementCancellation(actor,input){
 if(!input)throw Error('Préparation non clôturable.');
 const response=await fetch('/api/market-delegation/management/recovery/cancel',{method:'POST',credentials:'same-origin',cache:'no-store',
  headers:{Accept:'application/json','Content-Type':'application/json','X-Delegation-Actor':actor},body:JSON.stringify(input)});
 const data=await response.json().catch(()=>null);
 const expected={state:'NOT_EXECUTED',actor_id:actor,...input};
 if(!response.ok||!sameManagementProof(data?.recovery,expected))
  throw Error(data?.error||'Aucune preuve terminale exacte. Préparation conservée.');
 return data.recovery;
}
async function cancelCentralPreparation(actor,current,authority,parse){
 const storage=window.localStorage,locks=window.navigator?.locks,key=centralJournal(actor);
 if(!locks?.request||!current())throw Error('Contexte de reprise indisponible.');
 return locks.request(key,{ifAvailable:true},async lock=>{
  if(!lock||!current()||await centralIdentity()!==actor)throw Error('Acteur ou contexte modifié.');
  await authority();
  const raw=storage.getItem(key),input=parse(raw);
  if(!input)throw Error('Préparation non clôturable.');
  if(!window.confirm('Clôturer définitivement cette préparation si elle n’a pas été exécutée ? Le serveur interdira ensuite son exécution tardive.'))return false;
  await requestManagementCancellation(actor,input);
  await authority();
  if(await centralIdentity()!==actor||!current()||storage.getItem(key)!==raw)throw Error('Préparation ou contexte modifié.');
  storage.removeItem(key);return true;
 });
}
async function centralWrite(actor,action,target,run){
 const storage=window.localStorage,locks=window.navigator?.locks;
 const key=centralJournal(actor);
 if(!locks?.request)throw Error('Protection inter-onglets indisponible.');
 return locks.request(key,{ifAvailable:true},async lock=>{
  if(!lock||storage.getItem(key))throw Error('Une opération centrale reste à rapprocher côté serveur.');
  if(await centralIdentity()!==actor)throw Error('Acteur central modifié.');
  const id=window.crypto.randomUUID();
  let entry=JSON.stringify({id,actor,action,target,started:new Date().toISOString(),fenceVersion:managementFenceVersion});
  const prepare=proof=>{
   if(action==='replace-lead'){
    const {assignment_id,from_membership_id,to_membership_id}=proof||{};
    entry=JSON.stringify({...JSON.parse(entry),assignment_id,from_membership_id,to_membership_id});
    if(!centralLeadPreparation(entry,actor,target))throw Error('Préparation de transfert invalide.');
   }else if(proof?.userOperation){
    const {userOperation,marketCodes,scopeRole,targetRole}=proof;
    entry=JSON.stringify({...JSON.parse(entry),userOperation,marketCodes,scopeRole,...(userOperation==='role'?{targetRole}:{})});
    if(!centralUserPreparation(entry,actor))throw Error('Préparation utilisateur invalide.');
   }else if(proof?.marketOperation){
    const {marketOperation,marketId,assignmentId,marketStatus,assignmentStatus,selection}=proof;
    entry=JSON.stringify({...JSON.parse(entry),marketOperation,marketId,assignmentId,marketStatus,assignmentStatus,selection});
    if(!centralMarketPreparation(entry,actor,target))throw Error('Préparation marché invalide.');
   }
   storage.setItem(key,entry);
  };
  try{
   const result=await run({Accept:'application/json','X-Delegation-Actor':actor,'X-Correlation-Id':id},prepare);
   if(await centralIdentity()!==actor||storage.getItem(key)!==entry)throw Error('Préparation ou acteur modifié.');
   storage.removeItem(key);
   return result;
  }catch(error){
   if(storage.getItem(key)===entry)throw Error('Rapprochement serveur requis · '+id);
   throw error;
  }
 });
}
// V44 market post: reuse canonical components in the visible document, not a nested frame.
const v44MarketAssets=new Map();
function v44MarketAsset(name){
 if(!['admin-context','v44-interaction','markets-management','market-team','market-network','market-autonomy','market-team-mode'].includes(name))return Promise.reject(Error('MARKET_ASSET_NOT_ALLOWED'));
 if(v44MarketAssets.has(name))return v44MarketAssets.get(name);
 const promise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/dashboards/canonical/js/'+name+'.js';let settled=false;const finish=ok=>{if(settled)return;settled=true;clearTimeout(timer);if(ok)resolve();else{script.remove();reject(Error('MARKET_ASSET_UNAVAILABLE_'+name));}};const timer=setTimeout(()=>finish(false),12000);script.onload=()=>finish(true);script.onerror=()=>finish(false);document.head.append(script);});
 v44MarketAssets.set(name,promise);promise.catch(()=>v44MarketAssets.delete(name));return promise;
}
async function v44MarketInlineLoad(root,names){
 for(const name of names){if(!root.isConnected)throw Error('MARKET_POST_CLOSED');await v44MarketAsset(name);}
 if(!root.isConnected)throw Error('MARKET_POST_CLOSED');return window;
}
function v44MarketOpen(panel,dialog,root,title){
 // One visible dossier; the underlying register is restored only on close/reload.
 panel=main;dialog.dataset.v44MarketPost='';if(!dialog.hasAttribute('aria-label')&&!dialog.hasAttribute('aria-labelledby'))dialog.setAttribute('aria-label',title);
 const h=document.createElement('h2');h.textContent=title;dialog.prepend(h);
 const before=[...panel.children];before.forEach(n=>{n.hidden=true;});panel.append(dialog);
 dialog.addEventListener('close',()=>{before.forEach(n=>{if(n.isConnected)n.hidden=false;});},{once:true});
 if(!document.getElementById('v44-market-post-style')){const style=document.createElement('style');style.id='v44-market-post-style';style.textContent=`
 [data-v44-market-post][open]{position:relative;inset:auto;display:block;width:100%;max-width:none;max-height:none;box-sizing:border-box;margin:0;padding:16px;border:1px solid #e6ded3;border-radius:12px;background:#fdfaf5;color:#1f2924;box-shadow:none;overflow:visible}
 [data-v44-market-post] h2{font-size:19px;margin:0 0 12px}[data-v44-market-post]>h2{min-height:40px;display:flex;align-items:center;padding-right:110px}[data-v44-market-post]>h2+button{position:absolute;top:14px;right:16px;margin:0}
 [data-v44-market-post] .kmc-market-atelier-title,[data-v44-market-post] .kmc-market-atelier:has(.kmc-market-atelier-slot>.kmc-team-help:only-child),[data-v44-market-post] [data-market-network]>.kmc-section-title{display:none}
 [data-v44-market-post] .kmc-market-workbench:has(.kmc-market-atelier-slot>.kmc-team-help:only-child){grid-template-columns:minmax(0,1fr)}
[data-v44-market-post] h3{font-size:16px;margin:8px 0}
 [data-v44-market-post] p{font-size:13px;line-height:1.45;margin:6px 0 12px}[data-v44-market-post] [role=status]{color:#2a7a3e}
 [data-v44-market-post] button{font:inherit;font-size:13px;font-weight:600;cursor:pointer;border:1px solid #cfc7bc;background:#f7f4ee;color:#1f2924;border-radius:7px;padding:8px 12px;margin:3px 4px 3px 0}
 [data-v44-market-post] button.is-primary,[data-v44-market-post] .kmc-workspace-action:not(.is-secondary){background:#2a7a3e;color:#fff;border-color:#2a7a3e}
 [data-v44-market-post] button:disabled{opacity:.5;cursor:default}[data-v44-market-post] .kmc-section{padding:0;margin:12px 0}
 [data-v44-market-post] .kmc-team-summary{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}[data-v44-market-post] .kmc-team-pill{display:inline-block;border-radius:5px;background:#f7f4ee;padding:4px 8px;font-size:12px}
 [data-v44-market-post] .kmc-team-member,[data-v44-market-post] .kmc-team-invite{border:1px solid #e6ded3;border-radius:8px;padding:10px 12px;margin:6px 0;background:#fff;min-width:0}
 [data-v44-market-post] .kmc-team-member-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}[data-v44-market-post] .kmc-team-member-copy{display:grid;gap:4px;overflow-wrap:anywhere}
 [data-v44-market-post] .kmc-team-form-row,[data-v44-market-post] .kmc-team-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
 [data-v44-market-post] .kmc-team-capabilities,[data-v44-market-post] .kmc-markets-mgmt-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px;align-items:end}
 [data-v44-market-post] label{font-size:12px;font-weight:600;min-width:0}[data-v44-market-post] label.kmc-markets-mgmt-field{display:grid;gap:5px}
 [data-v44-market-post] input:not([type=checkbox]),[data-v44-market-post] select{max-width:100%;min-width:0;box-sizing:border-box;background:#fff;border:1px solid #e6ded3;border-radius:6px;padding:8px;font:inherit;font-size:13px}
 [data-v44-market-post] .kmc-markets-mgmt-field input,[data-v44-market-post] .kmc-markets-mgmt-field select{width:100%}
 [data-v44-market-post] details{margin:8px 0}[data-v44-market-post] summary{cursor:pointer;font-size:13px;font-weight:600;color:#1f2924}
 main > [hidden],[data-v44-market-post] [hidden]{display:none!important}[data-v44-market-post] .kmc-team-member[data-v44-selected=true]{border-color:#1f2924;background:#f7f4ee}
 [data-v44-market-post] .kmc-markets-mgmt-form>p{grid-column:1/-1}[data-v44-market-post] table{max-width:100%;border-collapse:collapse;font-size:13px}[data-v44-market-post] td,[data-v44-market-post] th{padding:8px;text-align:left;border-bottom:1px solid #e6ded3}
 [data-v44-market-post][open]{padding:clamp(10px,2vw,20px);border:1px solid #e6ded3;border-radius:12px;background:#fdfaf5}
 @media(max-width:767px){[data-v44-market-post] .kmc-team-member>.kmc-team-member-head{display:flex;flex-wrap:wrap;justify-content:flex-start}[data-v44-market-post] .kmc-market-workbench[data-v44-grammar]{grid-template-columns:minmax(0,1fr)}[data-v44-market-post] .kmc-team-member>.kmc-team-member-head>.kmc-team-member-copy{flex:1 0 100%}[data-v44-market-post] .kmc-team-capabilities{grid-template-columns:minmax(0,1fr)}[data-v44-market-post] .kmc-team-invite{max-width:100%;box-sizing:border-box}}
 [data-v44-market-post] > h2{margin:0 0 8px;letter-spacing:-.02em}
 [data-v44-market-post] > button:first-of-type{background:white;border-color:#e6ded3}
 [data-v44-market-post] .kmc-team-section{display:grid;gap:8px;margin:6px 0}
 [data-v44-market-post] .kmc-team-section > h2,[data-v44-market-post] .kmc-team-section > p{margin:0}
 [data-v44-market-post] .kmc-team-list{display:grid;gap:4px;min-width:0}
 [data-v44-market-post] .kmc-team-member{margin:0;padding:8px 12px;border-radius:7px}
 [data-v44-market-post] .kmc-team-member-head{min-height:36px;gap:8px;flex-wrap:wrap}
 [data-v44-market-post] .kmc-team-member-copy{flex:1;min-width:120px}
 [data-v44-market-post] .kmc-team-member-copy small{color:#5f6b63;font-size:12px;line-height:1.35}
 [data-v44-market-post] .kmc-team-member[data-v44-selected=true]{border:1px solid #2a7a3e;background:white}
 [data-v44-market-post] .kmc-team-invite{margin:6px 0;padding:12px;background:white;width:100%;max-width:760px;box-sizing:border-box;justify-self:start}
 [data-v44-market-post].km-central-users-dialog[data-mode]{width:100%;max-width:none;padding:0;background:transparent}
 [data-v44-market-post] .km-central-user-content{display:block;width:100%;max-width:none;min-width:0;box-sizing:border-box;padding:20px;border:1px solid var(--km-color-line,#e6ded3);border-radius:8px;background:var(--km-color-surface,#fff);overflow-wrap:anywhere}
 [data-v44-market-post] .km-central-user-content h2{margin:0 48px 8px 0}
 [data-v44-market-post] .km-central-user-content h3:not(.km-invite h3){margin:20px 0 6px;font-size:14px}
 [data-v44-market-post] .km-central-user-content .km-user-identity{display:flex;flex-wrap:wrap;gap:4px 20px;color:var(--km-color-muted,#5f6b63)}
 [data-v44-market-post] .km-central-user-content .km-user-identity p,[data-v44-market-post] .km-central-user-content .km-user-relay-binding p{margin:0}
 [data-v44-market-post] .km-central-user-content ul{margin:0;padding-left:18px;font-size:13px}
 [data-v44-market-post] .km-central-user-content .km-user-context-action,[data-v44-market-post] .km-central-user-content .km-user-context-action.km-central-user-danger{margin:12px 0 0;padding:0;border:1px solid var(--km-color-line,#e6ded3);border-radius:8px;background:#fff}
 [data-v44-market-post] .km-central-user-content .km-user-context-action>summary{min-height:44px;padding:8px 14px;border:0;border-radius:8px;background:transparent;font-size:14px}
 [data-v44-market-post] .km-central-user-content .km-user-context-action.km-central-user-danger>summary{color:var(--km-color-danger,#9b302a)}
 [data-v44-market-post] .km-central-user-content :is(.v4-form,.km-user-action-fields){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:14px 16px;max-width:720px;margin:0}
 [data-v44-market-post] .km-central-user-content .km-user-context-action[open]>.km-user-action-fields{margin:0;padding:6px 14px 16px}
 [data-v44-market-post] .km-central-user-content :is(.v4-form,.km-user-action-fields)>:is(p,form,fieldset,button){grid-column:1/-1;margin:0}
 [data-v44-market-post] .km-central-user-content label:has(>:is(input:not([type=checkbox]),select)){display:grid;grid-template-columns:minmax(0,1fr);gap:6px;width:100%;margin:0;font-size:13px}
 [data-v44-market-post] .km-central-user-content label>:is(input:not([type=checkbox]),select){width:100%;font-size:14px}
 [data-v44-market-post] .km-central-user-content fieldset:not(.km-invite-countries){display:flex;flex-wrap:wrap;gap:4px 18px;min-width:0;padding:8px 14px;border:1px solid var(--km-color-line,#e6ded3);border-radius:8px}
 [data-v44-market-post] .km-central-user-content fieldset[hidden]{display:none!important}
 [data-v44-market-post] .km-central-user-content legend{padding:0 6px;font-size:13px;font-weight:600}
 [data-v44-market-post] .km-central-user-content fieldset:not(.km-invite-countries) label{display:flex;align-items:center;gap:6px;font-size:13px}
 [data-v44-market-post] .km-central-user-content button.primary{justify-self:start;border-color:var(--km-color-accent,#2a7a3e);background:var(--km-color-accent,#2a7a3e);color:#fff}
 [data-v44-market-post] .km-central-user-content .km-central-user-danger button{justify-self:start;border-color:var(--km-color-danger,#9b302a);background:#fff;color:var(--km-color-danger,#9b302a)}
 @media(max-width:767px){[data-v44-market-post] .km-central-user-content{padding:16px 12px}[data-v44-market-post] .km-central-user-content :is(.v4-form,.km-user-action-fields){grid-template-columns:minmax(0,1fr)}[data-v44-market-post] .km-central-user-content label>:is(input:not([type=checkbox]),select){font-size:16px}}
 [data-v44-market-post] .kmc-team-invite:has(input[type=email]){max-width:560px}
 [data-v44-market-post] .kmc-team-invite:has(input[placeholder="Nom du prestataire"]){max-width:560px}
 [data-v44-market-post] .kmc-team-invite .kmc-team-form-row > input{flex:0 1 270px;max-width:100%}
 [data-v44-market-post] .kmc-team-member-editor{max-width:760px}
 [data-v44-market-post] .kmc-team-capabilities{max-width:720px}
 [data-v44-market-post] :has(>.kmc-markets-onboarding)>:is(h2,p.kmc-access-muted,button,table){display:none}
 [data-v44-market-post] .kmc-markets-onboarding{width:100%;box-sizing:border-box}
 [data-v44-market-post] .kmc-team-member-head{min-width:0}
 [data-v44-market-post] .kmc-team-member-copy{overflow-wrap:anywhere;min-width:0}
 [data-v44-market-post] .kmc-autonomy-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
 [data-v44-market-post] .kmc-autonomy-toolbar input{width:min(100%,320px)}
 [data-v44-market-post] .kmc-autonomy-table td{vertical-align:middle}
 [data-v44-market-post] .kmc-autonomy-table tr:not(.is-expanded) :is(.kmc-autonomy-reason,.kmc-autonomy-actions){visibility:hidden}
 [data-v44-market-post] .kmc-autonomy-table tr:not(.is-expanded) .kmc-autonomy-global-price{opacity:.8}
 [data-v44-market-post] .kmc-autonomy-table tr:not(.is-expanded) td input{display:none}
 @media(max-width:600px){[data-v44-market-post] .kmc-team-invite{padding:10px;max-width:100%}[data-v44-market-post] .kmc-team-invite .kmc-team-form-row>input{width:100%;min-width:0;max-width:100%}[data-v44-market-post] .kmc-team-member{padding:8px}[data-v44-market-post] .kmc-team-capabilities{grid-template-columns:1fr}[data-v44-market-post] .kmc-autonomy-table,[data-v44-market-post] .kmc-autonomy-table tbody,[data-v44-market-post] .kmc-autonomy-row{display:block;width:100%}[data-v44-market-post] .kmc-autonomy-table thead{display:none}[data-v44-market-post] .kmc-autonomy-row[hidden]{display:none!important}[data-v44-market-post] .kmc-autonomy-row td{display:block}[data-v44-market-post] .kmc-autonomy-table tr:not(.is-expanded) :is(.kmc-autonomy-reason,.kmc-autonomy-actions){display:none}}
 [data-v44-market-post] .kmc-team-capabilities{grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));align-items:start;gap:8px 12px}
 [data-v44-market-post] .kmc-team-capability{display:flex;align-items:center;gap:5px;line-height:1.35}
 [data-v44-market-post] .kmc-team-capability:has(input:not([type=checkbox])),[data-v44-market-post] .kmc-team-capability:has(select){display:grid;grid-template-columns:1fr;gap:4px}
 [data-v44-market-post] .kmc-team-capability input:not([type=checkbox]),[data-v44-market-post] .kmc-team-capability select{width:100%;min-height:34px}
 [data-v44-market-post] .kmc-team-form-row > input,[data-v44-market-post] .kmc-team-form-row > select{flex:1;min-width:min(100%,145px)}
 [data-v44-market-post] input:not([type=checkbox]),[data-v44-market-post] select{min-height:34px;font-size:13px;padding:6px 9px}
 [data-v44-market-post] .kmc-team-help{font-size:12px;color:#5f6b63;margin:4px 0 8px}
 [data-v44-market-post] .kmc-team-member details{padding:7px 0;border-top:1px solid #e6ded3}
 [data-v44-market-post] .kmc-team-member details > summary{margin-bottom:4px}
 [data-v44-market-post] [data-v44-market-create]{justify-self:start;background:#1f2924;color:#fff;border-color:#1f2924}
 [data-v44-market-post] [data-v44-market-select]{margin:0;background:#fff}
 [data-v44-market-post] [data-v44-market-tabs]{display:flex;gap:5px;border-bottom:1px solid #e6ded3;margin:6px 0;flex-wrap:wrap}
 [data-v44-market-post] [data-v44-market-tabs] button{margin:0 0 4px;background:transparent;border-color:transparent}
 [data-v44-market-post] [data-v44-market-tabs] button[aria-pressed=true]{background:#edf7ef;color:#1f2924;border-color:#cfc7bc}
 [data-v44-market-post] .kmc-market-workbench{display:grid;grid-template-columns:minmax(0,3fr) minmax(300px,2fr);gap:16px;align-items:start}
 [data-v44-market-post] aside{position:sticky;top:12px;bottom:auto;width:auto;overflow:visible;padding:14px 16px;border:1px solid #e6ded3;border-radius:9px;background:#fff;color:inherit}
 [data-v44-market-post] aside button{display:inline-flex;width:auto}
 @media(max-width:1000px){[data-v44-market-post] .kmc-market-workbench{grid-template-columns:1fr}[data-v44-market-post] aside{position:static}}
 [data-v44-market-post] :has(>.kmc-markets-onboarding)>:is(h2,p.kmc-access-muted,button,table){display:none}
 [data-v44-market-post] .kmc-markets-onboarding{background:#fff;border:1px solid #e6ded3;border-radius:9px;padding:14px;max-width:900px}
 [data-v44-market-post] .kmc-markets-mgmt-form{grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:10px 14px}
 [data-v44-market-post] .kmc-markets-mgmt-form>button{justify-self:start;align-self:end}
 [data-v44-market-post] .kmc-markets-mgmt-form>label{margin:0;gap:4px}
 [data-v44-market-post] .kmc-markets-mgmt-form>label:has([name=business_timezone]){grid-column:1/-1}
 @media(max-width:600px){[data-v44-market-post][open]{padding:10px}[data-v44-market-post] .kmc-markets-mgmt-form{grid-template-columns:1fr}[data-v44-market-post] .kmc-team-form-row{display:grid;grid-template-columns:1fr}}
 `;document.head.append(style);}
 dialog.show();dialog.scrollIntoView({block:'start'});
}
function v44MarketRegister(root){
 let selected=null,tab='relais';const decorated=new WeakSet();
 function choose(node){const old=selected;selected=selected===node?null:node;if(old&&old!==selected)for(const d of old.querySelectorAll('details[open]'))d.open=false;paint();}
 function paint(){if(!root.isConnected){observer.disconnect();return;}
  if(selected&&!selected.isConnected)selected=null;
  for(const section of root.querySelectorAll('[data-market-team],[data-market-network]')){
   const network=section.hasAttribute('data-market-network'),providersOnly=network&&!section.querySelector('article.kmc-team-invite input[required],article.kmc-team-member [data-agent-select]')&&section.querySelector('[data-market-providers]')&& !section.querySelector('.kmc-team-summary:not([data-market-providers])');
   if(network&&!providersOnly&&section.querySelector('[data-market-providers]')&&!section.querySelector('[data-v44-market-tabs]')){
    const tabs=document.createElement('nav');tabs.dataset.v44MarketTabs='';tabs.setAttribute('aria-label','Registres du réseau');
    for(const [key,label] of [['relais','Relais et agents'],['providers','Prestataires']]){const b=document.createElement('button');b.type='button';b.dataset.v44NetworkTab=key;b.textContent=label;b.addEventListener('click',()=>{tab=key;selected=null;paint();});tabs.append(b);}
    const first=section.querySelector('.kmc-team-summary');if(first)first.before(tabs);
   }
   for(const form of [...section.children].filter(n=>n.matches('article.kmc-team-invite'))){
    if(!decorated.has(form)){decorated.add(form);const b=document.createElement('button');b.type='button';b.dataset.v44MarketCreate='';b.textContent='+ '+(form.querySelector('strong')?.textContent||'Nouveau dossier');b.addEventListener('click',()=>choose(form));form.before(b);}
    form.hidden=selected!==form;
   }
   if(network&&section.querySelector('[data-v44-market-tabs]')){
    // Relais et prestataires partagent un même registre : on trie ses lignes, pas la page.
    let family='relais';for(const node of (section.querySelector('.kmc-market-registry')||section).children){if(node.hasAttribute('data-v44-market-tabs')||node.matches('h2,p.kmc-workspace-note'))continue;if(node.hasAttribute('data-market-providers'))family='providers';node.dataset.v44NetworkFamily=family;node.hidden=family!==tab||(node.matches('article.kmc-team-invite')&&selected!==node);}
    for(const b of section.querySelectorAll('[data-v44-network-tab]'))b.setAttribute('aria-pressed',String(b.dataset.v44NetworkTab===tab));
   }
   for(const item of section.querySelectorAll('article.kmc-team-member')){
    const head=item.querySelector(':scope > .kmc-team-member-head');if(!head)continue;
    if(!decorated.has(item)){decorated.add(item);const b=document.createElement('button');b.type='button';b.dataset.v44MarketSelect='';b.textContent='Ouvrir le dossier';b.addEventListener('click',()=>choose(item));head.append(b);for(const detail of item.querySelectorAll(':scope > details'))detail.addEventListener('toggle',()=>{if(detail.open&&selected===item)for(const other of item.querySelectorAll(':scope > details[open]'))if(other!==detail)other.open=false;});}
    const active=selected===item;item.dataset.v44Selected=String(active);const button=head.querySelector('[data-v44-market-select]'),label=active?'Fermer le dossier':'Ouvrir le dossier';if(button.textContent!==label)button.textContent=label;for(const child of item.children){if(child!==head)child.hidden=!active;}
   }
  }
 }
 const observer=new MutationObserver(paint);observer.observe(root,{childList:true,subtree:true});paint();
}

async function v44PreparationPost(){
 const v=version,snapshot=state;
 try{
  await v44MarketAsset('admin-context');
  const raw=await fetchJson('/api/admin/dashboard/context');
  const context=window.KomerceAdminContext.validateAdminContext(raw);
  if(v!==version||state!==snapshot||context.actor.role!=='market_operator'||context.access.mode!=='market')return;
  const prepared=Object.entries(context.access.preparation||{}).filter(([code])=>context.access.allowedMarkets.includes(code));
  if(!prepared.length)return;
  snapshot.v44Preparation=Object.create(null);
  const host=document.createElement('section');host.dataset.v44Preparation='';host.className='panel';
  const add=(p,t,text)=>{const n=document.createElement(t);if(text)n.textContent=text;p.append(n);return n;};
  add(host,'h2','Préparation de mon marché');add(host,'p','La boutique reste fermée. Complétez les prérequis locaux ; seule la Direction peut ouvrir le marché.');
  for(const [code,checklist] of prepared){
   const rights=context.access.delegatedCapabilities[code]||[];
   const networkActions=rights.includes('network.read')&&rights.some(x=>['network.create','network.update','network.suspend'].includes(x));
   const teamActions=rights.includes('team.read')&&rights.some(x=>['team.invite','team.grant','team.revoke'].includes(x));
   snapshot.v44Preparation[code]={code,networkActions,teamActions};
   const card=add(host,'section');card.className='card';card.dataset.preparationMarket=code;add(card,'h3','Marché '+code);
   for(const item of checklist.items){const p=add(card,'p',item.label+' · '+({ready:'Conforme',blocked:'À traiter',pending:'À vérifier'}[item.status]||'À vérifier'));p.dataset.preparationItem=item.id;}
   for(const [kind,label,allowed] of [['network','Préparer le réseau',networkActions],['team','Préparer mon équipe',teamActions]])if(allowed){const b=add(card,'button',label);b.type='button';b.className='button primary';b.dataset.b5MarketManager=kind;b.dataset.marketCode=code;}
   if(rights.includes('pricing.read')&&rights.includes('pricing.decide')){const b=add(card,'button','Préparer un prix local');b.type='button';b.className='button primary';b.dataset.v44PreparationPrice=code;b.addEventListener('click',()=>void v44PreparationPrice(code,v,snapshot));}
  }
  if(v===version&&state===snapshot&&!main.querySelector('[data-v44-preparation]'))main.prepend(host);
 }catch(e){if(v===version&&state===snapshot)console.warn('V44_MARKET_COMPONENT',String(e?.message||'PREPARATION_CONTEXT_FAILED'));}
}
async function v44PreparationPrice(code,v,snapshot){
 if(v!==version||state!==snapshot||!snapshot.v44Preparation?.[code]||main.querySelector('dialog[open]'))return;
 const dialog=document.createElement('dialog'),root=document.createElement('div'),status=document.createElement('p'),close=document.createElement('button');root.className='kmc-workspace';status.setAttribute('role','status');close.type='button';close.textContent='Fermer';
 close.addEventListener('click',()=>dialog.close());dialog.addEventListener('close',()=>{dialog.remove();if(v===version&&state===snapshot)void draw();},{once:true});
 dialog.append(close,status,root);v44MarketOpen(main,dialog,root,'Préparer les prix · '+code);
 try{
  const fresh=window.KomerceAdminContext.validateAdminContext(await fetchJson('/api/admin/dashboard/context'));
  if(v!==version||state!==snapshot||!root.isConnected||fresh.actor.role!=='market_operator'||!fresh.access.preparation?.[code]||!['pricing.read','pricing.decide'].every(x=>fresh.access.delegatedCapabilities[code]?.includes(x)))throw Error('PREPARATION_PRICE_AUTHORITY_CHANGED');
  await v44MarketInlineLoad(root,['market-autonomy']);
  if(!root.isConnected||v!==version)return;
  await window.KomerceMarketLocalPrices.mount({root,marketCode:code});
  if(!root.querySelector('#market-local-prices'))throw Error('PREPARATION_PRICE_COMPONENT_EMPTY');
  const select=event=>{const b=event.target.closest('.kmc-autonomy-toggle');if(!b)return;const row=b.closest('tr');for(const other of root.querySelectorAll('tr.is-expanded'))if(other!==row){other.classList.remove('is-expanded');const t=other.querySelector('.kmc-autonomy-toggle');if(t){t.setAttribute('aria-expanded','false');t.textContent='Gérer le prix';}}};root.addEventListener('click',select);
 }catch(e){if(root.isConnected){status.textContent=String(e?.message||'PREPARATION_PRICE_FAILED');console.warn('V44_MARKET_COMPONENT',status.textContent);}}
}
let controlOpening=false;
async function openCentralMarket(action,panel=main){
 if(id!=='markets'||!state?.central||controlOpening||main.querySelector('dialog[open]'))return;
 const adapter=window.V43B5Adapter;
 const row=state.selected;
 const scope=action==='new'?'ALL':row?.code;
 if(!scope||!['new','prepare','ACTIVE','SUSPENDED'].includes(action))return;
 // The new-market action has explicit ALL scope and rechecks central authority. The list filter grants no authority.
 if(action!=='new'&&(!/^[A-Z]{2}$/.test(scope)||!state.marketRows?.some(m=>m.code===scope)))return;
 const v=version;
 controlOpening=true;
 const dialog=document.createElement('dialog'),root=document.createElement('div'),status=document.createElement('p'),close=document.createElement('button');
 root.className='kmc-access-panel kmc-markets-mgmt';status.setAttribute('role','status');
 close.type='button';close.className='button';close.textContent='Fermer';
 let active=true,busy=false,uncertain=false,actor;
 const current=()=>active&&v===version&&root.isConnected&&state?.central===true;
 const base='/api/admin/markets';
 const read=async url=>{
  if(!current())throw Error('Contexte fermé ou modifié');
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(actor?{'X-Delegation-Actor':actor}:{})}});
  const body=await response.json().catch(()=>null);
  if(!current())throw Error('Contexte modifié');
  return {response,body};
 };
 const checked=async url=>{
  const {response,body}=await read(url);
  if(!response.ok||!body)throw Object.assign(Error(body?.error||'Lecture refusée'),{status:response.status,code:body?.code});
  return body;
 };
 const authority=async()=>{
  const caps=await checked('/api/market-delegation/session/capabilities');
  if(caps.role!=='admin'||caps.central!==true||!caps.destinations?.includes('markets'))throw Error('Autorité centrale indisponible.');
 };
 const recoverButton=document.createElement('button');
 recoverButton.type='button';recoverButton.className='button';recoverButton.textContent='Relire la preuve de remplacement';recoverButton.hidden=true;
 const cancelButton=document.createElement('button');cancelButton.type='button';cancelButton.className='button';cancelButton.textContent='Clôturer si non exécutée';cancelButton.hidden=true;
 const cancelInput=raw=>centralMarketCancelInput(raw,actor,scope);
 const showRecovery=()=>{try{
  const raw=window.localStorage.getItem(centralJournal(actor)),lead=centralLeadPreparation(raw,actor,scope),prepared=centralMarketPreparation(raw,actor,scope);
  recoverButton.hidden=!(lead||prepared);recoverButton.textContent=lead?'Relire la preuve de remplacement':'Relire la preuve de décision';cancelButton.hidden=!cancelInput(raw);
 }catch{recoverButton.hidden=true;cancelButton.hidden=true;}};
 recoverButton.addEventListener('click',async()=>{
  if(busy||!current())return;
  busy=true;close.disabled=true;recoverButton.disabled=true;
  try{
   const raw=window.localStorage.getItem(centralJournal(actor));
   if(centralLeadPreparation(raw,actor,scope)){
    await recoverCentralLead(actor,scope,current,authority);
    status.textContent='Remplacement confirmé par audit. Fermez puis rouvrez le dossier pour relire le titulaire actuel. Aucun nouvel envoi.';
   }else{
    const f=await recoverCentralMarket(actor,scope,current,authority);
    status.textContent='Décision marché traitée · '+f.object_id+' · Fermez puis rouvrez le dossier pour relire son état actuel. Aucun nouvel envoi.';
   }
   uncertain=false;
  }catch(e){if(current())status.textContent=e.message;}
  finally{busy=false;close.disabled=false;recoverButton.disabled=false;showRecovery();}
 });
 cancelButton.addEventListener('click',async()=>{
  if(busy||!current())return;
  busy=true;close.disabled=true;cancelButton.disabled=true;recoverButton.disabled=true;
  try{
   if(await cancelCentralPreparation(actor,current,authority,cancelInput)){uncertain=false;status.textContent='Non-exécution confirmée et préparation interdite côté serveur. Aucun nouvel envoi. Fermez puis rouvrez le dossier.';}
  }catch(e){if(current())status.textContent=e.message;}
  finally{busy=false;close.disabled=false;cancelButton.disabled=false;recoverButton.disabled=false;showRecovery();}
 });
 const allowedRead=url=>url===base||url===base+'/central-authority'||/^\/api\/admin\/markets\/[A-Z]{2}\/(?:control-plane|exit-readiness)$/.test(url)&&(scope==='ALL'||url.split('/')[4]===scope);
 const guardedFetch=async(url,options={})=>{
  if(!current())throw Error('Contexte fermé ou modifié');
  const method=options.method||'GET';
  if(method==='GET'){
   if(!allowedRead(url))throw Error('Lecture hors périmètre.');
   const {response,body}=await read(url);
   if(response.ok&&url.endsWith('/control-plane')&&body?.market?.code!==url.split('/')[4])throw Error('Marché divergent.');
   return {ok:response.ok,status:response.status,json:async()=>body};
  }
  let body;try{body=JSON.parse(options.body);}catch{throw Error('Données invalides.');}
  const plan=adapter.centralMarketPlan(scope,url,method,body);
  if(!plan||busy||uncertain)throw Error('Décision indisponible : relire avant reprise.');
  busy=true;close.disabled=true;
  try{
   return await centralWrite(actor,plan.kind,plan.code,async (headers,prepare)=>{
   await authority();
   let before=null;
   if(plan.kind==='provision'){
    const list=await checked(base);
    if(!Array.isArray(list.markets)||list.markets.some(m=>m.code===plan.code))throw Error('Marché déjà existant ou liste incomplète.');
   }else before=await checked(plan.url);
   if(!adapter.centralMarketAllowed(plan,before,body))throw Error('Préparation ou transition non autorisée.');
   if(plan.kind==='assignment'&&body.status==='ENDED'){
    const exit=await checked(base+'/'+plan.code+'/exit-readiness');
    if(exit.market_code!==plan.code||exit.assignment?.id!==before.assignment.id||exit.ready_to_end!==true)throw Error('Fin de mandat refusée par le serveur.');
   }
   if(!current())throw Error('Contexte modifié');
   let preparation=body,preparedHeaders={};
   if(plan.kind!=='replace-lead'){
    const selection=['provision','reprovision'].includes(plan.kind)?body.central_referent_user_id:plan.kind==='timezone'?body.business_timezone:
      ['lifecycle','assignment'].includes(plan.kind)?body.status:plan.kind==='attest'?body.carrier_id:url.split('/')[6];
    preparation={marketOperation:plan.kind,marketId:before?.market?.id??null,assignmentId:before?.assignment?.id??null,
      marketStatus:before?.market?.lifecycle_status??null,assignmentStatus:before?.assignment?.status??null,selection};
    preparedHeaders=centralMarketHeaders(preparation);
   }
   uncertain=true;prepare(preparation);
   const response=await fetch(url,{...options,headers:{...options.headers,...headers,...preparedHeaders},credentials:'same-origin',cache:'no-store'});
   const receipt=await response.json().catch(()=>null);
   if(!current())throw Error('Contexte modifié');
   if(!response.ok)throw Object.assign(Error(receipt?.error||'Décision refusée'),{status:response.status,code:receipt?.code});
   const proof=adapter.centralMarketPlan(scope,url,method,body,receipt);
   if(!proof||(plan.kind==='replace-lead'&&receipt?.correlation_id!==headers['X-Correlation-Id'])||!proof.verify(await checked(proof.url),before))throw Error('Accusé reçu, résultat non confirmé par le contrôle serveur.');
   uncertain=false;status.textContent='État confirmé par relecture du marché '+plan.code+'.';
   return {ok:true,status:response.status,json:async()=>receipt};
   });
  }catch(e){if(current()){status.textContent=e.message;showRecovery();}throw e;}
  finally{busy=false;close.disabled=false;}
 };
 close.addEventListener('click',()=>{if(!busy)dialog.close();});
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 dialog.addEventListener('close',()=>{active=false;dialog.remove();if(v===version&&state)void draw();},{once:true});
 dialog.append(close,status,recoverButton,cancelButton,root);v44MarketOpen(panel,dialog,root,'Administration du marché');
 let legacy;
 try{
  actor=await centralIdentity();
  await authority();
  legacy=await v44MarketInlineLoad(root,['admin-context','markets-management']);
  if(!current())throw Error('Contexte modifié');
  const pending=JSON.parse(window.localStorage.getItem(centralJournal(actor))||'null');
  if(pending){status.textContent='Rapprochement serveur requis · '+pending.id;showRecovery();}
  if(['ACTIVE','SUSPENDED'].includes(action)){
   const currentMarket=await checked(base+'/'+scope+'/control-plane');
   const target=action;
   if(adapter.centralMarketAllowed({code:scope,kind:'lifecycle'},currentMarket,{status:target})&&window.confirm(legacy.KomerceMarketsManagement.confirmMessage(currentMarket.market,{target}))){
    await guardedFetch(base+'/'+scope+'/lifecycle',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({status:target})});
   }else status.textContent='Transition non exécutée. Consultez les prérequis.';
  }
 }catch(e){if(current()&&!uncertain)status.textContent=e.message;}
 try{
  if(current()&&legacy)await legacy.KomerceMarketsManagement.mount(root,{document:legacy.document,fetch:guardedFetch,confirm:window.confirm.bind(window),marketCode:scope==='ALL'?null:scope,openWizard:action==='new',verifiedManagement:true});}
 catch(e){if(current())status.textContent=e.message;}
 finally{controlOpening=false;}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-b5-market-control]');
 if(button&&main.contains(button))void openCentralMarket(button.dataset.b5MarketControl,button.closest('details')||main);
});
// V44 native administration. Frozen B5 reference remains a read projection.
function mountUserRegisters(){
 // Use the common responsive register; preserve every column and native action.
 for(const table of main.querySelectorAll('.sheet > table.table')){
  const headings=[...table.querySelectorAll('thead th')];
  if(!headings.length)continue;
  table.classList.add('km-business-table','km-user-register');
  table.closest('.sheet')?.classList.add('km-business-register');
  const stateAt=headings.findIndex(th=>th.textContent.trim()==='État');
  for(const row of table.querySelectorAll('tbody tr')){
   if(row.cells.length!==headings.length)continue;
   if(stateAt>=0)etat(row.cells[stateAt],{Actif:'ok','Activation requise':'attente','Invité':'attente','En attente':'attente'}[row.cells[stateAt].textContent.trim()]||'clos');
   for(let i=0;i<row.cells.length;i++)row.cells[i].dataset.label=headings[i].textContent.trim();
  }
 }
}
function mountNativeUserEntries(){
 const create=main.querySelector('.toolbar button.primary[disabled]');
 if(create){create.disabled=false;create.removeAttribute('title');create.textContent='+ Inviter un responsable marché';create.dataset.b5CentralUsers='invite';}
 for(const tr of main.querySelectorAll('.l5-identities tbody tr')){
  const identity=tr.querySelector('.l5-identity'),email=identity?.querySelector('span')?.textContent;
  const matches=state.users.filter(u=>u.id&&u.email===email);
  if(matches.length!==1)continue;
  const u=matches[0],name=identity.querySelector('strong');
  // Une personne supprimée n'encombre plus la liste ; son historique reste en base.
  if(u.state==='Compte anonymisé'){tr.hidden=true;continue;}
  if(tr.cells[3]?.textContent.trim()===u.state)tr.cells[3].textContent=userStates[u.state]||u.state;
  if(!name||name.textContent!==u.name)continue;
  const button=document.createElement('button');button.type='button';button.className='km-user-identity';button.textContent=u.name;
  button.dataset.b5CentralUsers=u.id;name.replaceWith(button);
  if(u.relayAssignment){
   const binding=document.createElement('small');binding.className='km-user-relay-binding';
   const a=u.relayAssignment;
   binding.textContent=[a.market_code,a.short_code,a.name,a.is_active===false?'Relais suspendu':null].filter(Boolean).join(' · ');
   identity.append(binding);
  }
  // Même libellé que la fiche et les équipes locales.
  if(u.role==='market_operator'&&tr.cells[1])tr.cells[1].textContent='Responsable marché';
  const actions=tr.querySelector('.l5-user-actions');
  if(actions){
   const open=document.createElement('button');open.type='button';open.className='km-user-open';open.textContent='Ouvrir la fiche';
   open.setAttribute('aria-label','Ouvrir la fiche de '+u.name);open.dataset.b5CentralUsers=u.id;actions.replaceChildren(open);
  }
 }
 // Équipes locales : même fiche, seulement si le nom et le marché désignent une seule identité.
 const localRoles={market_operator:'Responsable marché',agent_relais:'Agent relais',agent_hub:'Agent Hub',agent_transitaire:'Transitaire',admin:'Administration',finance:'Finance',sourcing:'Sourcing',support:'Assistance'};
 const localStates={ACTIVE:'Actif',SUSPENDED:'Suspendu',REVOKED:'Retiré',INVITED:'Invité'};
 for(const table of main.querySelectorAll('.sheet > table.table:not(.l5-identities)'))for(const tr of table.querySelectorAll('tbody tr')){
  const [name,role,market,status]=tr.cells;if(!status)continue;
  const matches=state.users.filter(u=>u.id&&u.name===name.textContent&&u.role===role.textContent&&u.scopes?.includes(market.textContent));
  if(Object.hasOwn(localRoles,role.textContent))role.textContent=localRoles[role.textContent];
  if(Object.hasOwn(localStates,status.textContent))status.textContent=localStates[status.textContent];
  if(matches.length!==1)continue;
  const button=document.createElement('button');button.type='button';button.className='km-user-identity';button.textContent=name.textContent;
  button.dataset.b5CentralUsers=matches[0].id;name.replaceChildren(button);
 }
 // Ce bouton quitte la page : il ne doit pas se lire comme « ouvrir la personne ».
 for(const link of main.querySelectorAll('.line [data-km-nav="markets"]'))link.textContent='Aller à la page Marchés →';
}
const userStates={'Activation requise':'À activer','Activation non requise':'Actif','Compte anonymisé':'Supprimé'};
async function mountNativeCentralUser(root,{allowed,selectedUser,guardedFetch,current,actor}){
 const doc=root.ownerDocument;
 const add=(parent,tag,text)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;parent.append(n);return n;};
 const markets=allowed.markets.filter(m=>/^[A-Z]{2}$/.test(m.code||''));
 const labels={client:'Client',agent_relais:'Agent relais',agent_hub:'Agent Hub',agent_transitaire:'Transitaire',admin:'Administration',market_operator:'Responsable marché',finance:'Finance',sourcing:'Sourcing',support:'Assistance'};
 const msg=add(root,'p','');msg.setAttribute('role','status');
 const btn=(p,label,action)=>{const n=add(p,'button',label);n.type='button';n.className='button';n.addEventListener('click',action);return n;};
 const field=(p,label,type,max)=>{const l=add(p,'label',label),n=add(l,'input');n.type=type;n.required=true;n.maxLength=max;n.setAttribute('aria-label',label);return n;};
 const select=(p,label,choices)=>{const l=add(p,'label',label),n=add(l,'select');n.setAttribute('aria-label',label);for(const [v,t] of choices){const o=add(n,'option',t);o.value=v;}return n;};
 const options={credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json'}};
 let busy=false,uncertain=false;
 const run=async(action)=>{
  if(busy||uncertain||!current())return;
  busy=true;const controls=[...root.querySelectorAll('button,input,select')];controls.forEach(n=>n.disabled=true);
  try{await action();}catch(e){uncertain=true;if(current())msg.textContent=e.message+' — fermer et relire le registre avant toute reprise.';}
  finally{busy=false;if(current()&&!uncertain)controls.forEach(n=>{if(n.isConnected)n.disabled=false;});}
 };
 const write=async(url,method,body)=>{
  const response=await guardedFetch(url,{...options,method,...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw Error('Geste refusé ('+response.status+').');
  return response.json();
 };
 if(!selectedUser){
  const shell=add(root,'div');shell.className='km-invite';
  const card=add(shell,'section');card.className='km-invite-card';
  add(card,'h2','Inviter un responsable marché');
  const lead=add(card,'p','Il gérera son pays : produits, prix, équipe, relais et argent.');lead.className='km-invite-lead';
  const form=add(card,'form');form.className='km-invite-form';
  const who=add(form,'div');who.className='km-invite-who';
  const name=field(who,'Nom complet','text',120),email=field(who,'Adresse e-mail','email',254);
  name.autocomplete='name';email.autocomplete='email';name.placeholder='Prénom et nom';email.placeholder='nom@exemple.com';
  const group=add(form,'fieldset');group.className='km-invite-countries';add(group,'legend','Quel pays va-t-il gérer ?');
  const grid=add(group,'div');grid.className='km-invite-grid';
  // Les pays créés par les tests automatiques ne se confient à personne.
  const boxes=markets.filter(m=>!/^E2E(?:[ _-]|$)/i.test(String(m.name||''))).map(m=>{const label=add(grid,'label'),input=add(label,'input');input.type='checkbox';input.value=m.code;input.setAttribute('aria-label',m.name||m.code);const title=add(label,'strong'),flag=add(title,'img');flag.className='km-flag';flag.src='/dashboards/canonical/assets/flags/'+m.code+'.svg';flag.alt='';flag.addEventListener('error',()=>flag.remove());title.append(root.ownerDocument.createTextNode(m.name||m.code));return input;});
  const hint=add(form,'p','');hint.className='km-invite-hint';hint.setAttribute('role','status');
  const send=add(form,'button','Créer son accès');send.type='submit';send.className='primary';send.disabled=!boxes.length;
  const aside=add(shell,'aside');aside.className='km-invite-steps';add(aside,'h3','Et ensuite ?');const steps=add(aside,'ol');
  for(const text of ['Vous copiez son lien d’activation et le lui envoyez, par WhatsApp ou par e-mail.','Il choisit son mot de passe.','Il se connecte et ne voit que son pays.'])add(steps,'li',text);
  // Le compte existe : le lien et le message sont prêts sur place, sans rouvrir la fiche.
  const created=async(user,codes,sent)=>{
   card.replaceChildren();aside.remove();
   const places=codes.map(c=>markets.find(m=>m.code===c)?.name||c).join(', ');
   const head=add(card,'div');head.className='km-invite-done';add(head,'span','✓').setAttribute('aria-hidden','true');const text=add(head,'div');add(text,'h2','L’accès de '+user.full_name+' est créé');add(text,'p',places+' · '+user.email);
   if(sent)add(card,'p','Le lien d’activation lui a été envoyé par e-mail.');
   const proof=await guardedFetch('/api/admin/users/'+encodeURIComponent(user.id)+'/market-scopes',options).then(r=>r.ok?r.json():null).catch(()=>null);
   if(!current())return;
   const actions=add(card,'div');actions.className='km-invite-actions';
   if(proof?.activation_link_available===true){
    const say=add(card,'p','');say.className='km-invite-hint';say.setAttribute('role','status');
    const out=add(card,'textarea');out.readOnly=true;out.hidden=true;out.rows=13;out.setAttribute('aria-label','Message à envoyer');out.addEventListener('focus',()=>out.select());
    btn(actions,'Préparer le message à lui envoyer',()=>void run(async()=>{
     const result=await write('/api/admin/users/'+encodeURIComponent(user.id)+'/resend-invitation','POST',{delivery:'link'});
     if(!result.activation_link)throw Error('Lien non reçu');
     out.value='Bonjour '+user.full_name.split(' ')[0]+',\n\nVotre accès Komerce ('+places+') est prêt.\n\n1. Ouvrez ce lien sur votre ordinateur et choisissez votre mot de passe : '+result.activation_link+'\n\n2. Connectez-vous ensuite sur komerce.co/admin avec '+user.email+'.\n\n3. Pour découvrir votre espace : menu « Réglages & aide », puis « Ma recette ».\n\nLe lien est personnel. Il reste bon jusqu’à ce que vous l’utilisiez, une seule fois.';out.hidden=false;
     let copied=false;try{await navigator.clipboard.writeText(out.value);copied=true;}catch{/* Copie refusée : le message reste sélectionnable. */}
     say.textContent=copied?'Message copié. Collez-le dans WhatsApp ou dans un e-mail, à '+user.email+' uniquement.':'Message prêt : sélectionnez-le et copiez-le.';
    })).className='primary';
   }else if(!sent)add(card,'p','L’e-mail n’est pas parti. Ouvrez sa fiche dans la liste pour renvoyer l’invitation.');
   btn(actions,'Inviter une autre personne',()=>{if(busy||!current())return;shell.remove();msg.remove();void mountNativeCentralUser(root,{allowed,selectedUser:null,guardedFetch,current,actor});});
  };
  form.addEventListener('input',()=>{hint.textContent='';});
  form.addEventListener('submit',e=>{e.preventDefault();const codes=boxes.filter(x=>x.checked).map(x=>x.value);
   if(!name.value.trim()){hint.textContent='Indiquez son nom.';name.focus?.();return;}
   if(!codes.length){hint.textContent='Choisissez au moins un pays.';boxes[0]?.focus?.();return;}
   send.textContent='Création en cours…';
   void run(async()=>{let result;try{result=await write('/api/admin/users','POST',{full_name:name.value.trim(),email:email.value.trim(),role:'market_operator',market_codes:codes,invite:true});}finally{send.textContent='Créer son accès';}if(!current())return;await created(result,codes,result.invitation_sent===true);});
  });return;
 }
 const endpoint='/api/admin/users/'+encodeURIComponent(selectedUser.id)+'/market-scopes';
 const read=async()=>{const r=await guardedFetch(endpoint,options),data=r.ok?await r.json():null;if(!current()||data?.user?.id!==selectedUser.id||!Array.isArray(data.active)||!Array.isArray(data.history))throw Error('Fiche utilisateur indisponible.');return data;};
 const detail=add(root,'section');detail.className='km-central-user-detail';
 // Preserve the actual writer DOM and recovery guards; only disclose an
 // action when requested. A pending action cannot change disclosure.
 const contextual=(parent,label,cls='km-central-user-section')=>{
  const section=add(parent,'details');section.className=cls+' km-user-context-action';
  const summary=add(section,'summary',label);
  summary.addEventListener('click',event=>{
   if(busy||uncertain){event.preventDefault();return;}
   const clearSecrets=panel=>panel.querySelectorAll('input[type="password"]').forEach(input=>{input.value='';});
   if(section.open)clearSecrets(section);
   else for(const other of parent.querySelectorAll(':scope > .km-user-context-action[open]')){
    if(other!==section){clearSecrets(other);other.open=false;}
   }
  });
  const fields=add(section,'div');fields.className='km-user-action-fields';
  return fields;
 };
 const render=async()=>{
  const data=await read();if(!current())return;
  detail.replaceChildren();add(detail,'h2',data.user.full_name||data.user.email);const identity=add(detail,'div');identity.className='km-user-identity';add(identity,'p',data.user.email);const roleText=add(identity,'p','Profil : '+(labels[data.user.role]||'Profil non reconnu'));roleText.title=data.user.role||'';add(identity,'p',data.user.email==='deleted_'+data.user.id+'@komerce.deleted'?'Supprimé':userStates[selectedUser.state]||selectedUser.state);
  // Ce qui reste à faire vient en premier ; les réglages suivent, l'effacement définitif ferme la fiche.
  const place=()=>{
   const actions=[...detail.children].filter(n=>n.classList.contains('km-user-context-action'));
   const assignment=actions.find(n=>n.querySelector('summary')?.textContent==='Gérer les affectations');
   if(assignment&&actions[0]!==assignment)actions[0].before(assignment);
   const danger=actions.find(n=>n.classList.contains('km-central-user-danger'));if(danger)detail.append(danger);
  };
  if(selectedUser.state==='Activation requise'&&data.user.email!=='deleted_'+data.user.id+'@komerce.deleted'){
   const gate=add(detail,'section');gate.className='km-user-activation';gate.setAttribute('aria-label','Activation du compte');
   add(gate,'h3','Ce compte n’est pas encore activé');
   add(gate,'p','Son titulaire doit ouvrir un lien et choisir son mot de passe. Il se connectera ensuite avec '+data.user.email+'.');
   if(data.activation_link_available===true)btn(gate,'Copier le lien d’activation',()=>{if(window.confirm('Créer un nouveau lien pour '+data.user.email+' ? L’ancien lien ne marchera plus.'))void run(async()=>{
   const result=await write('/api/admin/users/'+encodeURIComponent(selectedUser.id)+'/resend-invitation','POST',{delivery:'link'});
   if(!result.activation_link)throw Error('Lien non reçu');
   gate.querySelector('[data-activation-link]')?.remove();
   const box=add(gate,'label','Lien à envoyer à '+data.user.email+' uniquement'),out=add(box,'input');box.dataset.activationLink='';out.readOnly=true;out.value=result.activation_link;out.addEventListener('focus',()=>out.select());
   let copied=false;try{await navigator.clipboard.writeText(result.activation_link);copied=true;}catch{/* Copie refusée : le lien reste sélectionnable. */}
   msg.textContent=(copied?'Lien copié':'Lien prêt à copier')+'. Bon jusqu’à son utilisation. Un nouveau lien annule celui-ci.';
  });}).className='primary';
   btn(gate,'Renvoyer l’invitation par e-mail',()=>{if(window.confirm('Renvoyer le lien d’activation à '+data.user.email+' ?'))void run(async()=>{const result=await write('/api/admin/users/'+encodeURIComponent(selectedUser.id)+'/resend-invitation','POST');msg.textContent=result.invitation_sent?'Invitation envoyée.':'Invitation non envoyée ; identité relue.';});});
  }
  if(data.user.email==='deleted_'+data.user.id+'@komerce.deleted'){add(detail,'p','Utilisateur supprimé : accès coupé et coordonnées effacées.');return;}
  add(detail,'h3','Pays gérés');
  const list=add(detail,'ul');list.setAttribute('aria-label','Affectations actives');if(!data.active.length)add(list,'li',data.user.role==='market_operator'?'Aucune délégation de marché active.':'Aucune délégation de marché enregistrée pour ce profil.');
  if(data.user.role==='agent_relais'){
   const a=data.user.relay_assignment;
   const box=add(detail,'section');box.className='km-user-relay-binding';
   add(box,'h3','Rattachement opérationnel');
   if(a&&a.market_code&&a.relais_id){
    add(box,'p','Marché : '+a.market_code);
    add(box,'p','Relais : '+[a.short_code,a.name].filter(Boolean).join(' · '));
    add(box,'p',a.is_active===true?'Relais actif':a.is_active===false?'Relais suspendu':'État du relais non disponible');
   }else add(box,'p','Rattachement au relais non disponible.');
  }else if(data.user.role==='agent_hub')add(detail,'p','Le rattachement opérationnel au Hub relève du référentiel des équipes locales. Cette lecture ne certifie pas son absence.');
  for(const scope of data.active)add(list,'li',scope.market_code+' · '+(scope.scope_role==='manager'?'Gestion':scope.scope_role==='viewer'?'Lecture':scope.scope_role));
  if(data.user.id!==actor){
   const profile=contextual(detail,'Modifier le profil');
   const roleChoices=Object.entries(labels).filter(([key])=>key!=='support');
   const role=select(profile,'Nouveau profil',roleChoices);role.value=data.user.role;
   const group=add(profile,'fieldset');add(group,'legend','Marchés du nouveau responsable');
   const boxes=markets.map(m=>{const label=add(group,'label'),input=add(label,'input');input.type='checkbox';input.value=m.code;add(label,'span',m.name?m.name+' · '+m.code:m.code);return input;});
   const sync=()=>{group.hidden=role.value!=='market_operator'||role.value===data.user.role;};
   role.addEventListener('change',sync);sync();
   const change=btn(profile,'Confirmer le changement de profil',()=>{
    if(role.value===data.user.role){msg.textContent='Sélectionnez un profil différent.';return;}
    const codes=boxes.filter(x=>x.checked).map(x=>x.value);
    if(role.value==='market_operator'&&!codes.length){msg.textContent='Sélectionnez au moins un marché.';return;}
    if(!window.confirm('Modifier le profil de '+data.user.email+' vers '+labels[role.value]+' ?'+(data.user.role==='market_operator'?' Les affectations marché existantes seront retirées.':'')))return;
    void run(async()=>{await write('/api/admin/users/'+encodeURIComponent(selectedUser.id)+'/role','PUT',{role:role.value,...(role.value==='market_operator'?{market_codes:codes}:{})});await render();msg.textContent='Profil et affectations enregistrés et relus.';});
   });
   change.className='primary';
  }else add(detail,'p','Modification de votre propre profil indisponible.');
  if(data.user.id!==actor){
   const security=detail;
   if(selectedUser.state==='Activation non requise'){
    const reset=contextual(security,'Réinitialiser le mot de passe');
    const form=add(reset,'form');form.className='v4-form';const password=field(form,'Nouveau mot de passe','password',72);
    password.autocomplete='new-password';password.minLength=8;password.pattern='(?=.*[A-Z])(?=.*[0-9]).{8,}';
    const again=field(form,'Confirmer le mot de passe','password',72);again.autocomplete='new-password';
    const send=add(form,'button','Réinitialiser le mot de passe');send.type='submit';send.className='primary';
    form.addEventListener('submit',e=>{e.preventDefault();
     if(password.value!==again.value){msg.textContent='Les mots de passe doivent correspondre.';return;}
     if(!window.confirm('Réinitialiser le mot de passe de '+data.user.email+' ? Les anciennes sessions et liens seront invalidés.'))return;
     const secret=password.value;password.value='';again.value='';
     void run(async()=>{await write('/api/admin/users/'+encodeURIComponent(selectedUser.id)+'/password','PUT',{password:secret});msg.textContent='Mot de passe réinitialisé ; preuve serveur relue.';});
    });
   }
   if(data.user.role!=='admin'){
    const removal=contextual(security,'Supprimer l’utilisateur','km-central-user-danger');
    add(removal,'p','Son accès est coupé tout de suite, son nom et ses coordonnées sont effacés, et son adresse e-mail peut resservir. Les opérations déjà faites restent dans l’historique, sans son nom. Impossible à annuler.');
    const confirm=field(removal,'Saisir l’adresse e-mail du compte pour confirmer','text',254);
    btn(removal,'Supprimer définitivement',()=>{
     if(confirm.value.trim()!==data.user.email){msg.textContent='Confirmation d’identité incorrecte.';return;}
     if(!window.confirm('Supprimer définitivement '+data.user.email+' ? Impossible à annuler.'))return;
     void run(async()=>{await write('/api/admin/users/'+encodeURIComponent(selectedUser.id),'DELETE');await render();msg.textContent='Utilisateur supprimé.';});
    });
   }else add(security,'p','Un administrateur ne peut pas être supprimé ici.');
  }
  if(data.user.role!=='market_operator'){place();return;}
  if(markets.length){
   const assignment=contextual(detail,'Gérer les affectations');
   const code=select(assignment,'Marché',markets.map(m=>[m.code,m.name?m.name+' · '+m.code:m.code]));
   const level=select(assignment,'Niveau',[['viewer','Lecture'],['manager','Gestion']]);
   btn(assignment,'Enregistrer l’affectation',()=>run(async()=>{await write(endpoint,'POST',{market_code:code.value,scope_role:level.value});await render();msg.textContent='Affectation enregistrée et relue.';}));
   const removable=data.active.filter(s=>markets.some(m=>m.code===s.market_code));
   if(removable.length){const revoke=select(assignment,'Affectation à retirer',removable.map(s=>[s.market_code,s.market_code+' · '+(s.scope_role==='manager'?'Gestion':s.scope_role==='viewer'?'Lecture':s.scope_role)]));btn(assignment,'Retirer cette affectation',()=>{if(window.confirm('Retirer l’affectation '+revoke.value+' de '+data.user.email+' ?'))void run(async()=>{await write(endpoint+'/'+encodeURIComponent(revoke.value),'DELETE');await render();msg.textContent='Retrait enregistré et relu.';});});}
  }
  place();
 };
 await render();
}
// La coque V44 masque ce qui ne concerne pas la personne tant que sa fiche est ouverte.
const userSheet=open=>{try{if(window.parent!==window)window.parent.dispatchEvent(new window.parent.CustomEvent('km-v44-user-sheet',{detail:{open}}));}catch{/* Coque absente : la fiche reste complète. */}};
let openingUsers=false;
async function openCentralUsers(panel=main,selection='invite'){
 if(id!=='users'||!state?.central||!state.canManageUsers||openingUsers||main.querySelector('dialog[open]')){console.warn('V44_MARKET_COMPONENT USER_POST_ENTRY_GUARD');return;}
 const selectedUser=selection==='invite'?null:state.users?.find(u=>u.id===selection);
 if(selection!=='invite'&&!selectedUser)return;
 const v=version;
 openingUsers=true;
 let dialog,active=false;
 try{
  // Revalidate the canonical global grant before mounting; cached role is not authority.
  const allowed=await fetchJson('/api/admin/users/markets');console.info('V44_MARKET_COMPONENT USER_POST_AUTHORITY_READ');
  if(v!==version||!state?.central||!state.canManageUsers)return;
  if(!Array.isArray(allowed?.markets)||!allowed.markets.length){await draw();return;}
  dialog=document.createElement('dialog');
  dialog.className='km-central-users-dialog';dialog.dataset.mode=selectedUser?'detail':'invite';dialog.setAttribute('aria-label',selectedUser?'Fiche utilisateur':'Invitation et affectation');
  const root=document.createElement('div'),close=document.createElement('button');root.className='km-central-user-content';
  close.type='button';close.className='button km-user-dialog-close';close.textContent='← Retour aux utilisateurs';
  const heading=document.createElement('strong');heading.textContent=selectedUser?'Fiche utilisateur':'Invitation et affectation';
  const actor=await centralIdentity();
  const status=document.createElement('p');status.setAttribute('role','status');
  const pending=JSON.parse(window.localStorage.getItem(centralJournal(actor))||'null');
  if(pending)status.textContent='Rapprochement serveur requis · '+pending.id;
  let pendingWrites=0;
  const current=()=>active&&v===version&&root.isConnected&&state?.central===true;
  const authority=async()=>{
   const r=await fetch('/api/admin/users/markets',{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Delegation-Actor':actor}});
   if(!r.ok||!current())throw Error('Autorité centrale indisponible.');
  };
  const recoverButton=document.createElement('button');
  recoverButton.type='button';recoverButton.className='button';recoverButton.textContent='Relire la preuve utilisateur';recoverButton.hidden=true;
  const cancelButton=document.createElement('button');cancelButton.type='button';cancelButton.className='button';cancelButton.textContent='Clôturer si non exécutée';cancelButton.hidden=true;
  const cancelInput=raw=>centralUserCancelInput(raw,actor);
  const showRecovery=()=>{try{const raw=window.localStorage.getItem(centralJournal(actor));recoverButton.hidden=!centralUserPreparation(raw,actor);cancelButton.hidden=!cancelInput(raw);}catch{recoverButton.hidden=true;cancelButton.hidden=true;}};
  recoverButton.addEventListener('click',async()=>{
   if(pendingWrites||!current())return;
   pendingWrites++;close.disabled=true;recoverButton.disabled=true;
   try{
    const f=await recoverCentralUser(actor,current,authority);
    status.textContent='Décision utilisateur traitée · '+f.user_id+' · '+(['invite','resend'].includes(f.operation)?'Lien non récupéré ; émission et réception non établies. ':'')+'Fermez puis rouvrez le dossier pour relire son état actuel. Aucun nouvel envoi.';
   }catch(error){if(current())status.textContent=error.message;}
   finally{pendingWrites--;close.disabled=pendingWrites>0;recoverButton.disabled=false;showRecovery();}
  });
  cancelButton.addEventListener('click',async()=>{
   if(pendingWrites||!current())return;
   pendingWrites++;close.disabled=true;cancelButton.disabled=true;recoverButton.disabled=true;
   try{if(await cancelCentralPreparation(actor,current,authority,cancelInput))status.textContent='Non-exécution confirmée et préparation interdite côté serveur. Aucun nouvel envoi. Fermez puis rouvrez le dossier.';}
   catch(e){if(current())status.textContent=e.message;}
   finally{pendingWrites--;close.disabled=pendingWrites>0;cancelButton.disabled=false;recoverButton.disabled=false;showRecovery();}
  });
  const guardedFetch=async(url,options={})=>{
   if(!current())throw Error('Contexte fermé ou modifié');
   const method=(options.method||'GET').toUpperCase();
   if(method==='GET')return fetch(url,{...options,headers:{...options.headers,'X-Delegation-Actor':actor}});
   const base='/api/admin/users';
   const match=/^\/api\/admin\/users\/([0-9a-f-]{36})\/(market-scopes|resend-invitation|role|password)(?:\/([A-Z]{2}))?$/i.exec(url);
   const create=method==='POST'&&url===base;
   const grant=method==='POST'&&match?.[2]==='market-scopes'&&!match[3];
   const revoke=method==='DELETE'&&match?.[2]==='market-scopes'&&match[3];
   const resend=method==='POST'&&match?.[2]==='resend-invitation'&&!match[3];
   const roleChange=method==='PUT'&&match?.[2]==='role'&&!match[3]&&match[1]===selectedUser?.id&&match[1]!==actor;
   const passwordReset=method==='PUT'&&match?.[2]==='password'&&!match[3]&&match[1]===selectedUser?.id&&match[1]!==actor;
   const anonymize=method==='DELETE'&&selectedUser?.id&&selectedUser.id!==actor&&url===base+'/'+selectedUser.id;
   if(!create&&!grant&&!revoke&&!resend&&!roleChange&&!passwordReset&&!anonymize)throw Error('Geste central hors périmètre.');
   const body=JSON.parse(options.body||'{}');
   if(create&&(body.role!=='market_operator'||body.invite!==true))throw Error('Invitation hors périmètre.');
   pendingWrites++;close.disabled=true;
   try{
    return await centralWrite(actor,method+' '+(anonymize?'anonymize':match?.[2]||'invitation'),anonymize?selectedUser.id:match?.[1]||null,async (headers,prepare)=>{
     const authority=await fetch(base+'/markets',{credentials:'same-origin',cache:'no-store',headers});
     if(!authority.ok||!current())throw Error('Autorité centrale indisponible.');
     const userOperation=create?'invite':grant?'grant':revoke?'revoke':roleChange?'role':passwordReset?'password':anonymize?'anonymize':'resend';
     const marketCodes=create?body.market_codes:grant?[body.market_code]:revoke?[match[3]]:roleChange&&body.role==='market_operator'?body.market_codes:[];
     const scopeRole=create||roleChange&&body.role==='market_operator'?'manager':grant?body.scope_role:null;
     prepare({userOperation,marketCodes,scopeRole,...(roleChange?{targetRole:body.role}:{})});
     const response=await fetch(url,{...options,credentials:'same-origin',cache:'no-store',headers:{...options.headers,...headers,'X-Management-Preparation':'user-v43'}});
     const receipt=await response.clone().json().catch(()=>null);
     if(!response.ok||!receipt)throw Error('Accusé central indisponible.');
     const userId=create?receipt.id:anonymize?selectedUser.id:match[1];
     if(!/^[0-9a-f-]{36}$/i.test(userId||''))throw Error('Identité non confirmée.');
     if(create&&(receipt.role!==body.role||receipt.full_name!==body.full_name||receipt.email!==String(body.email).trim().toLowerCase()))throw Error('Invitation divergente.');
     if(resend&&(receipt.user_id!==userId||typeof receipt.invitation_sent!=='boolean'))throw Error('Renvoi divergent.');
     if((grant||revoke)&&receipt.success!==true)throw Error('Affectation non confirmée.');
     if(roleChange&&(receipt.success!==true||receipt.user?.id!==userId||receipt.user.role!==body.role))throw Error('Profil non confirmé.');
     if(passwordReset||anonymize){
      if(receipt.success!==true||receipt.user_id!==userId||(anonymize&&receipt.type!=='soft_delete'))throw Error('Accusé de sécurité divergent.');
      const proof=await fetch(base+'/markets',{credentials:'same-origin',cache:'no-store',headers:{...headers,'X-Management-Preparation':'user-v43','X-Recovery-User-Operation':userOperation,'X-Recovery-User-Target':userId}});
      const fact=proof.ok?(await proof.json()).user_recovery:null;
      if(!current()||!sameManagementProof(fact,{state:'COMMITTED',actor_id:actor,correlation_id:headers['X-Correlation-Id'],operation:userOperation,target_id:userId,market_codes:[],scope_role:null,user_id:userId,invitation_sent:null}))throw Error('Preuve de sécurité non confirmée.');
      if(anonymize){
       const r=await fetch(base+'/'+userId+'/market-scopes',{credentials:'same-origin',cache:'no-store',headers}),d=r.ok?await r.json():null;
       if(!current()||d?.user?.id!==userId||d.user.email!=='deleted_'+userId+'@komerce.deleted'||!Array.isArray(d.active)||d.active.length)throw Error('Anonymisation non relue.');
      }
      return response;
     }
     const check=await fetch(base+'/'+userId+'/market-scopes',{credentials:'same-origin',cache:'no-store',headers});
     const data=check.ok?await check.json():null;
     if(!current()||data?.user?.id!==userId||data.user.role!==(roleChange?body.role:'market_operator')||!Array.isArray(data.active))throw Error('Identité ou périmètre non relu.');
     const has=(code,level)=>data.active.filter(s=>s.market_code===code&&s.scope_role===level).length===1;
     if((create&&(data.active.length!==body.market_codes.length||!body.market_codes.every(code=>has(code,'manager'))))
       ||(roleChange&&(data.active.length!==marketCodes.length||!marketCodes.every(code=>has(code,'manager'))))||(grant&&!has(body.market_code,body.scope_role))||(revoke&&data.active.some(s=>s.market_code===match[3])))throw Error('Affectation divergente.');
     return response;
    });
   }catch(error){if(current()){status.textContent=error.message;showRecovery();}throw error;}
   finally{pendingWrites--;close.disabled=pendingWrites>0;}
  };
  const disableEntries=()=>{for(const entry of main.querySelectorAll('[data-b5-central-users]'))entry.disabled=true;};
  close.addEventListener('click',()=>{if(!pendingWrites){disableEntries();dialog.close();}});
  dialog.addEventListener('cancel',event=>{if(pendingWrites)event.preventDefault();else disableEntries();});
  dialog.addEventListener('close',()=>{
   active=false;dialog.remove();
   if(v===version&&state){
    disableEntries();
    void draw().then(()=>{
     if(!state||main.querySelector('dialog[open]'))return;
     const entry=[...main.querySelectorAll('[data-b5-central-users]')].find(n=>n.dataset.b5CentralUsers===selection);
     entry?.focus({preventScroll:true});
    });
   }
  },{once:true});
  const header=document.createElement('header');header.className='km-central-users-header';header.append(close);
  dialog.append(header,status,recoverButton,cancelButton,root);v44MarketOpen(panel,dialog,root,selectedUser?'Gestion utilisateur':'Nouvel utilisateur');userSheet(true);dialog.addEventListener('close',()=>userSheet(false),{once:true});active=true;showRecovery();console.info('V44_MARKET_COMPONENT USER_POST_OPEN');
  if(current()){await mountNativeCentralUser(root,{allowed,selectedUser,guardedFetch,current,actor});console.info('V44_MARKET_COMPONENT USER_POST_MOUNTED');}
 }catch(error){
  console.warn('V44_MARKET_COMPONENT USER_POST_FAILED '+(error?.name||'Error'));
  if(dialog&&active){const status=dialog.querySelector('[role=status]');if(status)status.textContent='Lecture de la fiche indisponible. Fermez puis relisez le registre.';dialog.querySelector('.km-central-user-content')?.replaceChildren();}
  else if(v===version&&state){await draw();}
 }finally{openingUsers=false;}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-b5-central-users]');
 if(button&&main.contains(button))void openCentralUsers(main,button.dataset.b5CentralUsers);
});
async function openMarketManager(kind,code,panel=main){
 // The extracted market dossier identifies its selected market in state.
 if(!code&&id==='markets')code=state?.selected?.code;
 const marketDetails=kind==='provider'&&id==='providers'
  ?state?.providerMarkets?.find(entry=>entry.code===code):id==='markets'?state?.selected:id==='docs'?state?.v44Preparation?.[code]:null;
 const canManage=kind==='team'?marketDetails?.teamActions:kind==='provider'?marketDetails?.canManage:kind==='network'&&marketDetails?.networkActions;
 if(!canManage||marketDetails.code!==code||main.querySelector('dialog[open]'))return;
 const v=version,dialog=document.createElement('dialog'),root=document.createElement('div'),status=document.createElement('p'),close=document.createElement('button');
 root.className='kmc-workspace';root.setAttribute('aria-live','polite');status.setAttribute('role','status');
 close.type='button';close.className='button';close.textContent='Fermer';
 let active=true,busy=false,actor=null,storeKey=null,storage=null,locks=null;
 const validId=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
 const pending=()=>storage.getItem(storeKey);
 const pendingMessage=()=>{try{const p=JSON.parse(pending());return 'Décision non confirmée · référence '+(validId(p?.id)?p.id:'non disponible')+' · vérification serveur requise. Aucun nouvel envoi.';}catch{return 'Préparation locale illisible. Aucun nouvel envoi.';}};
 const identity=async()=>{
  const response=await fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store'});
  const me=response.ok?await response.json():null;
  if(!current()||!validId(me?.id)||(actor&&me.id!==actor))throw Error('Acteur modifié.');
  return me.id;
 };
 const current=()=>active&&v===version&&root.isConnected;
 const prefix='/api/market-delegation/markets/'+code+'/';
 const readPaths=kind==='team'?['team']:kind==='provider'?['network/providers']:['network/relais','network/providers','network/relais-agents'];
 const read=async url=>{
  if(!current())throw Error('Contexte fermé ou modifié');
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(actor?{'X-Delegation-Actor':actor}:{})}});
  const data=await response.json().catch(()=>null);
  if(!current())throw Error('Contexte fermé ou modifié');
  if(!response.ok||!data)throw Object.assign(Error(data?.error||'Lecture refusée'),{status:response.status,code:data?.code});
  if(url!=='/api/admin/dashboard/context'&&url!==prefix+'network/relais-agents'&&data?.market?.code!==code)throw Error('Marché relu divergent');
  return data;
 };
 // Only the correlated invitation audit can release this journal, never a list match.
 const recoverButton=document.createElement('button');
 recoverButton.type='button';recoverButton.className='button';recoverButton.textContent=kind==='team'||kind==='provider'?'Relire la preuve de gestion':'Relire la preuve de création';recoverButton.hidden=true;
 const relayPreparation=raw=>{
  try{
   const p=JSON.parse(raw);
   const match=typeof p?.url==='string'&&p.url.match(/^\/api\/market-delegation\/markets\/([A-Z]{2})\/network\/relais\/([a-f0-9-]{36})\/agents\/invite$/i);
   if(kind!=='network'||p?.kind!=='network'||p.method!=='POST'||p.actor!==actor||p.market!==code||!validId(p.id)||!validId(p.assignment)||!match||match[1]!==code||!validId(match[2]))return null;
   return {...p,relais:match[2]};
  }catch{return null;}
 };
 const teamPreparation=raw=>{
  try{
   const p=JSON.parse(raw);
   if(kind!=='team'||p?.kind!=='team'||p.actor!==actor||p.market!==code||!validId(p.id)||!validId(p.assignment)||typeof p.url!=='string'||!p.url.startsWith(prefix+'team/'))return null;
   const parts=p.url.slice(prefix.length).split('/');
   if(p.method==='POST'&&parts.length===2&&parts[1]==='invitations')return {...p,operation:'invite',target:null};
   if(p.method==='PUT'&&parts.length===3&&validId(parts[1])&&parts[2]==='capabilities')return {...p,operation:'capabilities',target:parts[1]};
   if(p.method==='DELETE'&&parts.length===2&&validId(parts[1]))return {...p,operation:'revoke_member',target:parts[1]};
   if(p.method==='DELETE'&&parts.length===3&&parts[1]==='invitations'&&validId(parts[2]))return {...p,operation:'revoke_invitation',target:parts[2]};
   return null;
  }catch{return null;}
 };
 const networkPreparation=raw=>{
  try{
   const p=JSON.parse(raw);
   if(!['network','provider'].includes(kind)||p?.kind!==kind||p.actor!==actor||p.market!==code||!validId(p.id)||!validId(p.assignment)||typeof p.url!=='string'||!p.url.startsWith(prefix+'network/'))return null;
   const parts=p.url.slice(prefix.length).split('/'),domain=parts[1]==='relais'?'relay':parts[1]==='providers'?'provider':null;
   if(!domain||(kind==='provider'&&domain!=='provider'))return null;
   const reader='network/'+parts[1],result=(operation,target=null,agent=null)=>({...p,networkOperation:domain+'_'+operation,target,agent,reader});
   if(p.method==='POST'&&parts.length===2)return result('create');
   if(!validId(parts[2]))return null;
   if(p.method==='PUT'&&parts.length===3)return result('update',parts[2]);
   if(p.method==='POST'&&parts.length===4&&['activate','suspend'].includes(parts[3]))return result(parts[3],parts[2]);
   if(domain==='relay'&&p.method==='POST'&&parts.length===4&&parts[3]==='agents'&&validId(p.agent))return result('assign',parts[2],p.agent);
   return null;
  }catch{return null;}
 };
 const recoveryPreparation=raw=>relayPreparation(raw)||teamPreparation(raw)||networkPreparation(raw);
 const cancelButton=document.createElement('button');cancelButton.type='button';cancelButton.className='button';cancelButton.textContent='Clôturer si non exécutée';cancelButton.hidden=true;
 const cancelInput=raw=>{
  const p=recoveryPreparation(raw);
  if(p?.fenceVersion!=='v43-fence-1')return null;
  const scope={marketCode:code,expectedAssignment:p.assignment};
  const family=p.networkOperation?'network':p.operation?'team':'relay_invite';
  const spec=p.networkOperation?{...scope,operation:p.networkOperation,targetId:p.target,agentId:p.agent}:p.operation?{...scope,operation:p.operation,targetId:p.target}:{...scope,relaisId:p.relais};
  return {protocol:'v43-fence-1',family,correlationId:p.id,spec};
 };
 const showRecovery=()=>{const raw=storage&&pending();recoverButton.hidden=!recoveryPreparation(raw);cancelButton.hidden=!cancelInput(raw);};
 cancelButton.addEventListener('click',async()=>{
  if(busy||!current()||!storage||!locks||!actor)return;
  busy=true;close.disabled=true;recoverButton.disabled=true;cancelButton.disabled=true;
  try{
   await locks.request(storeKey,{mode:'exclusive'},async()=>{
    await identity();
    const raw=pending(),input=cancelInput(raw);
    if(!input)throw Error('Préparation non clôturable.');
    if(!window.confirm('Clôturer définitivement cette préparation si elle n’a pas été exécutée ? Le serveur interdira ensuite son exécution tardive.'))return;
    await requestManagementCancellation(actor,input);
    await identity();
    if(!current()||pending()!==raw)throw Error('Préparation ou contexte modifié.');
    storage.removeItem(storeKey);status.textContent='Non-exécution confirmée et préparation interdite côté serveur. Aucun nouvel envoi. Fermez puis rouvrez le dossier.';
   });
  }catch(e){if(current())status.textContent=e.message;}
  finally{busy=false;close.disabled=false;recoverButton.disabled=false;cancelButton.disabled=false;showRecovery();}
 });
 recoverButton.addEventListener('click',async()=>{
  if(busy||!current()||!storage||!locks||!actor)return;
  busy=true;close.disabled=true;recoverButton.disabled=true;
  try{
   await locks.request(storeKey,{mode:'exclusive'},async()=>{
    await identity();
    const raw=pending(),p=recoveryPreparation(raw);
    if(!p)throw Error('Préparation de reprise invalide.');
    if(p.networkOperation){
     const headers={Accept:'application/json','X-Delegation-Actor':actor,'X-Delegation-Assignment':p.assignment,'X-Correlation-Id':p.id,'X-Recovery-Network-Operation':p.networkOperation,...(p.target?{'X-Recovery-Network-Target':p.target}:{}),...(p.agent?{'X-Recovery-Network-Agent':p.agent}:{})};
     const response=await fetch(prefix+p.reader,{credentials:'same-origin',cache:'no-store',headers});
     const data=await response.json().catch(()=>null),fact=data?.network_recovery;
     if(!response.ok||data?.market?.code!==code||data.assignment_id!==p.assignment||fact?.state!=='COMMITTED'||fact.actor_id!==actor||fact.assignment_id!==p.assignment||fact.correlation_id!==p.id||fact.operation!==p.networkOperation||fact.target_id!==p.target||fact.agent_id!==p.agent||!validId(fact.object_id)||(p.target!==null&&fact.object_id!==p.target))
      throw Error('Aucune preuve terminale exacte. Préparation conservée.');
     await identity();
     if(!current()||pending()!==raw)throw Error('Préparation ou contexte modifié.');
     storage.removeItem(storeKey);recoverButton.hidden=true;cancelButton.hidden=true;
     status.textContent='Décision réseau traitée · '+fact.object_id+' · Fermez puis rouvrez le dossier pour relire son état actuel. Aucun nouvel envoi.';
     return;
    }
    if(p.operation){
     const headers={Accept:'application/json','X-Delegation-Actor':actor,'X-Delegation-Assignment':p.assignment,'X-Correlation-Id':p.id,'X-Recovery-Team-Operation':p.operation,...(p.target?{'X-Recovery-Team-Target':p.target}:{})};
     const response=await fetch(prefix+'team',{credentials:'same-origin',cache:'no-store',headers});
     const data=await response.json().catch(()=>null),fact=data?.team_recovery;
     const outcomes={invite:['membership','invitation'],capabilities:['capabilities'],revoke_member:['revoked_membership'],revoke_invitation:['revoked_invitation']};
     if(!response.ok||data?.market?.code!==code||data.assignment_id!==p.assignment||fact?.state!=='COMMITTED'||fact.actor_id!==actor||fact.assignment_id!==p.assignment||fact.correlation_id!==p.id||fact.operation!==p.operation||fact.target_id!==p.target||!outcomes[p.operation].includes(fact.outcome)||!validId(fact.object_id)||(p.target!==null&&fact.object_id!==p.target))
      throw Error('Aucune preuve terminale exacte. Préparation conservée.');
     await identity();
     if(!current()||pending()!==raw)throw Error('Préparation ou contexte modifié.');
     storage.removeItem(storeKey);recoverButton.hidden=true;cancelButton.hidden=true;
     status.textContent='Gestion confirmée par audit · '+fact.object_id+' · '+(fact.outcome==='invitation'?'Lien non récupéré ; émission et réception non établies. ':'')+'Fermez puis rouvrez le dossier pour relire son état actuel. Aucun nouvel envoi.';
     return;
    }
    const response=await fetch(prefix+'network/relais',{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Delegation-Actor':actor,'X-Delegation-Assignment':p.assignment,'X-Correlation-Id':p.id,'X-Recovery-Relay':p.relais}});
    const data=await response.json().catch(()=>null),fact=data?.invitation_recovery;
    if(!response.ok||data?.market?.code!==code||data.assignment_id!==p.assignment||fact?.state!=='COMMITTED'||fact.actor_id!==actor||fact.assignment_id!==p.assignment||fact.correlation_id!==p.id||fact.relais_id!==p.relais||fact.role!=='agent_relais'||!validId(fact.user_id)||!validId(fact.membership_id)||fact.invitation_sent!==null)
      throw Error('Aucune preuve terminale exacte. Préparation conservée.');
    await identity();
    if(!current()||pending()!==raw)throw Error('Préparation ou contexte modifié.');
    storage.removeItem(storeKey);recoverButton.hidden=true;cancelButton.hidden=true;
    status.textContent='Création confirmée par audit · '+fact.user_id+' · envoi et réception du lien non établis. Aucun nouvel envoi.';
   });
  }catch(e){if(current())status.textContent=e.message;}
  finally{busy=false;close.disabled=false;recoverButton.disabled=false;}
 });
 const requestImpl=async(url,options={})=>{
  if(!current())throw Error('Contexte fermé ou modifié');
  const method=options.method||'GET';
  if(method==='GET'){
   if(url!=='/api/admin/dashboard/context'&&!readPaths.some(p=>url===prefix+p))throw Error('Lecture hors périmètre');
   return read(url);
  }
  const plan=window.V43B5Adapter.managementPlan(code,kind,url,method,options.body);
  if(!plan||busy||!storage||!locks||!actor)throw Error('Geste indisponible : protection de reprise requise.');
  busy=true;close.disabled=true;
  try{
   return await locks.request(storeKey,{mode:'exclusive'},async()=>{
    await identity();
    if(pending())throw Error('Une décision reste à vérifier côté serveur. Aucun nouvel envoi.');
    const fresh=await read(plan.authorityUrl||plan.url);
    if(!validId(fresh.assignment_id)||!plan.capabilities.every(c=>fresh.actor_capabilities?.includes(c))||(plan.requiresInvitation&&fresh.can_invite_agent!==true))throw Error('Droits ou affectation insuffisants.');
    await identity();
    const entry={id:window.crypto.randomUUID(),actor,market:code,assignment:fresh.assignment_id,kind,method,url,started:new Date().toISOString(),fenceVersion:'v43-fence-1'};
    if(kind==='network'&&method==='POST'&&url.startsWith(prefix+'network/relais/')&&url.endsWith('/agents')&&validId(options.body?.user_id))entry.agent=options.body.user_id;
    const serialized=JSON.stringify(entry);
    storage.setItem(storeKey,serialized);
    const response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json','X-Delegation-Actor':actor,'X-Delegation-Assignment':fresh.assignment_id,'X-Correlation-Id':entry.id},body:options.body==null?undefined:JSON.stringify(options.body)});
    const receipt=await response.json().catch(()=>null);
    if(!current())throw Error('Contexte modifié');
    if(!response.ok||receipt?.success!==true)throw Object.assign(Error(receipt?.error||'Accusé indisponible'),{status:response.status,code:receipt?.code});
    const proof=window.V43B5Adapter.managementPlan(code,kind,url,method,options.body,receipt,fresh);
    if(!proof||(plan.requiresInvitation&&receipt.correlation_id!==entry.id)||!proof.verify(await read(proof.url)))throw Error('Accusé reçu, état non confirmé par la relecture.');
    const after=await read(plan.authorityUrl||plan.url);
    if(after.assignment_id!==fresh.assignment_id||!plan.capabilities.every(c=>after.actor_capabilities?.includes(c)))throw Error('Affectation ou capacité modifiée.');
    await identity();
    if(pending()!==serialized)throw Error('Préparation locale modifiée.');
    storage.removeItem(storeKey);status.textContent='État relu sur le marché '+code+'.';
    return receipt;
   });
  }catch(e){if(current()){status.textContent=storage&&pending()?pendingMessage():e.message;showRecovery();}throw e;}
  finally{busy=false;close.disabled=false;}
 };
 close.addEventListener('click',()=>{if(!busy)dialog.close();});
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 dialog.addEventListener('close',()=>{active=false;dialog.remove();if(v===version&&state)void draw();},{once:true});
 dialog.append(close,status,recoverButton,cancelButton,root);v44MarketOpen(panel,dialog,root,kind==='team'?'Équipe et accès · '+code:kind==='provider'?'Prestataires · '+code:'Réseau et relais · '+code);
 try{
  actor=await identity();storage=window.localStorage;locks=window.navigator?.locks;storeKey='km-v43-management:'+actor;
  if(!locks?.request||!window.crypto?.randomUUID)throw Error('Protection inter-onglets indisponible.');
  if(pending()){status.textContent=pendingMessage();showRecovery();}
 }catch(e){if(current())status.textContent=e.message;storage=null;locks=null;}
 try {
  const legacy=await v44MarketInlineLoad(root,['admin-context','v44-interaction',kind==='team'?'market-team':'market-network']);
  const component=kind==='team'?legacy.KomerceMarketTeam:legacy.KomerceMarketNetwork;
  if(current())await component.mount({root,marketCode:marketDetails.code,requestImpl,providersOnly:kind==='provider'});
  if(current()&&!root.childElementCount)throw Error('MARKET_COMPONENT_EMPTY');if(current())v44MarketRegister(root);
 }catch(e){if(current()){root.textContent='Gestion indisponible pour ce marché.';status.textContent=String(e?.message||'MARKET_COMPONENT_FAILED');console.warn('V44_MARKET_COMPONENT',String(e?.message||'MARKET_COMPONENT_FAILED'));}}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-b5-market-manager]');
 if(button&&main.contains(button))openMarketManager(button.dataset.b5MarketManager,button.dataset.marketCode,button.closest('details')||main);
});
document.addEventListener('click',ev=>{if(!state)return;if(id==='communications'){const order=ev.target.closest('[data-b5-cc-order]');if(order&&main.contains(order)){const row=state.communicationRows?.find(r=>r.id===order.dataset.b5CcOrder);const target=communicationOrderTarget(row);if(target&&window.parent!==window)window.parent.postMessage({type:'km-v43-order-open',...target},location.origin);return;}const t=ev.target.closest('[data-b5-cc-tab]');if(t){tab=t.dataset.b5CcTab;communicationFilter.cat='';communicationFilter.channel='';communicationFilter.state='';communicationSelected='';renderState();return;}if(ev.target.closest('[data-b5-cc-reset]')){communicationFilter=emptyCommunicationFilter();communicationSelected='';if(orderReference)communicationFilter.context=orderReference;renderState();return;}const o=ev.target.closest('[data-b5-cc-open]');if(o){communicationSelected=o.dataset.b5CcOpen;renderState();return;}const d=ev.target.closest('[data-b5-cc-download]');if(d){downloadCommunication(d.dataset.b5CcDownload);return;}}if(id==='markets'){const open=ev.target.closest('[data-b5-market-open]');if(open){selected=open.dataset.b5MarketOpen;detailTab='overview';draw();return;}if(ev.target.closest('[data-b5-market-back]')){selected='';detailTab='overview';draw();return;}const f=ev.target.closest('[data-b5-market-filter]');if(f){filter=f.dataset.b5MarketFilter;renderState();return;}const t=ev.target.closest('[data-b5-market-tab]');if(t){detailTab=t.dataset.b5MarketTab;renderState();return;}if(ev.target.closest('[data-b5-market-search]')){query=String(document.getElementById('mk-q')?.value||'');renderState();return;}}const b=ev.target.closest('[data-b5-tab]');if(b){tab=b.dataset.b5Tab;draw();return;}const nav=ev.target.closest('[data-km-nav]');if(nav&&state.allowed(nav.dataset.kmNav)){window.parent.postMessage({type:'km-v43-navigate',page:nav.dataset.kmNav},location.origin);return;}if(ev.target.closest('[data-b5-golden]')&&state.central&&id==='docs')window.top.location.assign('/admin/golden-e2e?guide=hub#extendedRecipe');});
window.addEventListener('message',ev=>{
 if(ev.origin!==location.origin||ev.source!==window.parent||ev.data?.type!=='km-v43-b5-market')return;
 const {market:next,orderReference:ref='',clientId:client=''}=ev.data;
 if(typeof next!=='string'||(next!=='ALL'&&!/^[A-Z]{2}$/.test(next)))return;
 if(typeof ref!=='string'||!/^[A-Za-z0-9_-]{0,80}$/.test(ref)||typeof client!=='string'||
   (client&&!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(client))||(ref&&client))return;
 if(next===market&&ref===orderReference&&client===clientId&&state)return;
 orderReference=id==='communications'?ref:'';
 clientId=id==='communications'?client:'';
 market=next;query='';selected='';filter='all';detailTab='overview';communicationSelected='';
 communicationFilter=emptyCommunicationFilter();
 if(orderReference)communicationFilter.context=orderReference;
 state=null;main.innerHTML='';draw();
});
if(window.parent!==window){window.parent.postMessage({type:'km-v43-b5-ready',destination:id},location.origin);}else await draw();
})();
