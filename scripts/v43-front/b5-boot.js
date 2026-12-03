/* B5 : navigation et lectures serveur, aucun writer. */
(async function(){'use strict';
const main=document.getElementById('main'),id=document.body.dataset.destination;
const fetchJson=async url=>{const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'}});if(!r.ok)throw Error('Lecture refusée');return r.json();};
let caps=null,market='ALL',tab='',version=0,state=null,query='',selected='',filter='all',detailTab='overview',communicationSelected='',orderReference='',clientId='',communicationFilter=emptyCommunicationFilter();
function emptyCommunicationFilter(){return{q:'',cat:'',channel:'',state:'',from:'',to:'',context:''};}
const denied=()=>{main.innerHTML='<section class="panel" data-v43-denied><h2>Accès indisponible</h2><p class="muted">Lecture non autorisée ou indisponible.</p></section>';};
async function draw(){const v=++version;try{const next=await window.V43B5Adapter.load(url=>{if(v!==version)throw Error('Périmètre modifié');return fetchJson(url);},{caps,id,market,tab,selected,orderReference,clientId});if(v!==version)return;if(next.denied){state=null;denied();return;}state=next;caps=state.caps;renderState();}catch(e){if(v===version){state=null;denied();}}}
function renderState(){const ref=window.V43B5Reference({...state,tab,query,filter,detailTab,communicationSelected,communicationFilter,title:document.body.dataset.title,subtitle:document.body.dataset.subtitle});const body=ref.body();tab=ref.tab();const context=id!=='communications'?'':orderReference?'<p class="note">Commande '+state.esc(orderReference)+'</p>':clientId?'<p class="note">Client sélectionné</p>':'';main.innerHTML=context+ref.heading()+body;if(id==='users'&&state.canManageUsers&&window.KomerceCanonicalUsersAdmin){main.insertAdjacentHTML('beforeend','<details><summary>Autres actions</summary><p class="note">Administration centrale · tous marchés autorisés.</p><button class="button" data-b5-central-users>Invitations et affectations</button></details>');}}
document.addEventListener('change',ev=>{if(id==='communications'&&state&&ev.target.matches('[data-b5-cc-filter]')&&ev.target.dataset.b5CcFilter!=='q'){const k=ev.target.dataset.b5CcFilter;if(Object.hasOwn(communicationFilter,k)){communicationFilter[k]=String(ev.target.value);communicationSelected='';renderState();}return;}if(id==='markets'&&state&&ev.target.matches('[data-b5-market-filter-select]')){filter=ev.target.value;renderState();return;}if(id==='users'&&state&&ev.target.matches('[data-b5-user-query]')){query=String(ev.target.value);renderState();}});
document.addEventListener('input',ev=>{if(id==='communications'&&state&&ev.target.matches('[data-b5-cc-filter="q"]')){communicationFilter.q=String(ev.target.value);communicationSelected='';renderState();const q=document.getElementById('cc-query');q?.focus();q?.setSelectionRange(communicationFilter.q.length,communicationFilter.q.length);}});
async function downloadCommunication(key){const v=version;const row=state?.communicationRows?.find(r=>r.id===key&&r.pdfReady);if(!row||!state.central||communicationSelected!==key)return;try{const response=await fetch('/api/admin/communications/'+encodeURIComponent(key)+'/download'+(market==='ALL'?'':'?market='+encodeURIComponent(market)),{credentials:'same-origin'});if(v!==version||!state||communicationSelected!==key)return;if(!response.ok||!response.headers.get('Content-Type')?.startsWith('application/pdf'))throw Error('PDF indisponible');const blob=await response.blob();if(v!==version||!state||communicationSelected!==key)return;const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='document.pdf';a.click();URL.revokeObjectURL(url);}catch(e){if(v===version&&communicationSelected===key){const note=document.querySelector('[data-b5-cc-download-status]');if(note)note.textContent='PDF indisponible.';}}}
let openingUsers=false;
async function openCentralUsers(){
 if(id!=='users'||!state?.central||!state.canManageUsers||openingUsers||main.querySelector('dialog[open]'))return;
 const component=window.KomerceCanonicalUsersAdmin;
 if(typeof component?.render!=='function')return;
 const v=version;
 openingUsers=true;
 let dialog,active=false;
 try{
  // Revalidate the canonical global grant before mounting; cached role is not authority.
  const allowed=await fetchJson('/api/admin/users/markets');
  if(v!==version||!state?.central||!state.canManageUsers)return;
  if(!Array.isArray(allowed?.markets)||!allowed.markets.length){await draw();return;}
  dialog=document.createElement('dialog');
  const root=document.createElement('div'),close=document.createElement('button');
  close.type='button';close.className='button';close.textContent='Fermer';
  const heading=document.createElement('p');heading.textContent='Administration centrale · tous marchés autorisés.';
  let pendingWrites=0;
  const current=()=>active&&v===version&&root.isConnected&&state?.central===true;
  const guardedFetch=async(url,options={})=>{
   if(!current())throw Error('Contexte fermé ou modifié');
   const write=(options.method||'GET').toUpperCase()!=='GET';
   if(write){pendingWrites++;close.disabled=true;}
   try{return await fetch(url,options);}
   finally{if(write){pendingWrites--;close.disabled=pendingWrites>0;}}
  };
  close.addEventListener('click',()=>{if(!pendingWrites)dialog.close();});
  dialog.addEventListener('cancel',event=>{if(pendingWrites)event.preventDefault();});
  dialog.addEventListener('close',()=>{active=false;dialog.remove();if(v===version&&state)void draw();},{once:true});
  dialog.append(heading,close,root);main.append(dialog);dialog.showModal();active=true;
  await component.render(root,{document,ui:window.KomerceDecisionUI,fetch:guardedFetch,verifiedManagement:true});
 }catch{
  if(dialog&&active){dialog.close();}
  else if(v===version&&state){await draw();}
 }finally{openingUsers=false;}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-b5-central-users]');
 if(button&&main.contains(button))void openCentralUsers();
});
function openMarketManager(kind,code){
 // The extracted market dossier identifies its selected market in state.
 if(!code&&id==='markets')code=state?.selected?.code;
 const marketDetails=kind==='provider'&&id==='providers'
  ?state?.providerMarkets?.find(entry=>entry.code===code):id==='markets'?state?.selected:null;
 const canManage=kind==='team'?marketDetails?.teamActions:kind==='provider'?marketDetails?.canManage:kind==='network'&&marketDetails?.networkActions;
 const component=kind==='team'?window.KomerceMarketTeam:window.KomerceMarketNetwork;
 if(!canManage||!component||marketDetails.code!==code||main.querySelector('dialog[open]'))return;
 const v=version,dialog=document.createElement('dialog'),root=document.createElement('div'),status=document.createElement('p'),close=document.createElement('button');
 root.className='kmc-workspace';root.setAttribute('aria-live','polite');status.setAttribute('role','status');
 close.type='button';close.className='button';close.textContent='Fermer';
 let active=true,busy=false,uncertain=false;
 const current=()=>active&&v===version&&root.isConnected;
 const prefix='/api/market-delegation/markets/'+code+'/';
 const readPaths=kind==='team'?['team']:kind==='provider'?['network/providers']:['network/relais','network/providers','network/relais-agents'];
 const read=async url=>{
  if(!current())throw Error('Contexte fermé ou modifié');
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  const data=await response.json().catch(()=>null);
  if(!current())throw Error('Contexte fermé ou modifié');
  if(!response.ok||!data)throw Object.assign(Error(data?.error||'Lecture refusée'),{status:response.status,code:data?.code});
  if(url!=='/api/admin/dashboard/context'&&url!==prefix+'network/relais-agents'&&data?.market?.code!==code)throw Error('Marché relu divergent');
  return data;
 };
 const requestImpl=async(url,options={})=>{
  if(!current())throw Error('Contexte fermé ou modifié');
  const method=options.method||'GET';
  if(method==='GET'){
   if(url!=='/api/admin/dashboard/context'&&!readPaths.some(p=>url===prefix+p))throw Error('Lecture hors périmètre');
   return read(url);
  }
  const plan=window.V43B5Adapter.managementPlan(code,kind,url,method,options.body);
  if(!plan||busy||uncertain)throw Error('Geste indisponible : relisez le dossier avant reprise.');
  busy=true;close.disabled=true;
  try{
   const fresh=await read(plan.authorityUrl||plan.url);
   if(!plan.capabilities.every(c=>fresh.actor_capabilities?.includes(c)))throw Error('Droits insuffisants.');
   if(!current())throw Error('Contexte modifié');
   uncertain=true;
   const response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json'},body:options.body==null?undefined:JSON.stringify(options.body)});
   const receipt=await response.json().catch(()=>null);
   if(!current())throw Error('Contexte modifié');
   if(!response.ok||receipt?.success!==true)throw Object.assign(Error(receipt?.error||'Accusé indisponible'),{status:response.status,code:receipt?.code});
   const proof=window.V43B5Adapter.managementPlan(code,kind,url,method,options.body,receipt);
   if(!proof||!(proof.verify(await read(proof.url))))throw Error('Accusé reçu, état non confirmé par la relecture.');
   uncertain=false;status.textContent='État relu sur le marché '+code+'.';
   return receipt;
  }catch(e){if(current())status.textContent=uncertain?'Décision non confirmée. Fermez puis rouvrez le dossier avant toute reprise.':e.message;throw e;}
  finally{busy=false;close.disabled=false;}
 };
 close.addEventListener('click',()=>{if(!busy)dialog.close();});
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 dialog.addEventListener('close',()=>{active=false;dialog.remove();if(v===version&&state)void draw();},{once:true});
 dialog.append(close,status,root);main.append(dialog);dialog.showModal();
 component.mount({root,marketCode:marketDetails.code,requestImpl,providersOnly:kind==='provider'}).then(()=>{
  if(current()&&!root.childElementCount)root.textContent='Gestion indisponible pour ce marché.';
 }).catch(()=>{if(current())root.textContent='Gestion indisponible pour ce marché.';});
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-b5-market-manager]');
 if(button&&main.contains(button))openMarketManager(button.dataset.b5MarketManager,button.dataset.marketCode);
});
document.addEventListener('click',ev=>{if(!state)return;if(id==='communications'){const t=ev.target.closest('[data-b5-cc-tab]');if(t){tab=t.dataset.b5CcTab;communicationFilter.cat='';communicationFilter.channel='';communicationFilter.state='';communicationSelected='';renderState();return;}if(ev.target.closest('[data-b5-cc-reset]')){communicationFilter=emptyCommunicationFilter();communicationSelected='';if(orderReference)communicationFilter.context=orderReference;renderState();return;}const o=ev.target.closest('[data-b5-cc-open]');if(o){communicationSelected=o.dataset.b5CcOpen;renderState();return;}const d=ev.target.closest('[data-b5-cc-download]');if(d){downloadCommunication(d.dataset.b5CcDownload);return;}}if(id==='markets'){const open=ev.target.closest('[data-b5-market-open]');if(open){selected=open.dataset.b5MarketOpen;detailTab='overview';draw();return;}if(ev.target.closest('[data-b5-market-back]')){selected='';detailTab='overview';draw();return;}const f=ev.target.closest('[data-b5-market-filter]');if(f){filter=f.dataset.b5MarketFilter;renderState();return;}const t=ev.target.closest('[data-b5-market-tab]');if(t){detailTab=t.dataset.b5MarketTab;renderState();return;}if(ev.target.closest('[data-b5-market-search]')){query=String(document.getElementById('mk-q')?.value||'');renderState();return;}}const b=ev.target.closest('[data-b5-tab]');if(b){tab=b.dataset.b5Tab;draw();return;}const nav=ev.target.closest('[data-km-nav]');if(nav&&state.allowed(nav.dataset.kmNav)){window.parent.postMessage({type:'km-v43-navigate',page:nav.dataset.kmNav},location.origin);return;}if(ev.target.closest('[data-b5-golden]')&&state.central&&id==='docs')window.top.location.assign('/admin/golden-e2e?guide=hub#extendedRecipe');});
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
