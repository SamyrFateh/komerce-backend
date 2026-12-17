(function(root){
 'use strict';
 const API='/api/admin/workspaces/sourcing';
 function offerPath(item){
  if(!/^[a-z0-9_:-]{1,128}$/i.test(item?.product_ref||'')||typeof item?.sku!=='string'||!item.sku.trim()||item.sku.length>300||['.','..'].includes(item.sku))throw Error('Référence invalide');
  return API+'/offer-continuity/'+encodeURIComponent(item.product_ref)+'/'+encodeURIComponent(item.sku);
 }
 function policyFromHours(max,renew){
  if(!String(max).trim()||!String(renew).trim())throw Error('Durées requises');
  const max_age_ms=Number(max)*3600000,renew_before_ms=Number(renew)*3600000;
  if(!Number.isSafeInteger(max_age_ms)||max_age_ms<=0||!Number.isSafeInteger(renew_before_ms)||renew_before_ms<0||renew_before_ms>=max_age_ms)throw Error('Le délai de rappel doit être inférieur à la durée de validité.');
  return {max_age_ms,renew_before_ms};
 }
 function verifiedReview(r,item){
  if(r?.product_ref!==item.product_ref||r?.sku!==item.sku||!r.supplier_unit_ref||! /^[a-f0-9]{64}$/.test(r.review_token||'')||typeof r.approved_current_observation!=='boolean'||typeof r.candidate_verdict?.sellable!=='boolean')throw Error('Relecture incohérente');
  return r;
 }
 function canApprove(r){return r?.candidate_verdict?.sellable===true&&!r.approved_current_observation;}
 async function getJson(fetcher,url,opts={}){
  const res=await fetcher(url,{credentials:'same-origin',cache:'no-store',...opts});
  if(!res.ok)throw Error('Opération indisponible ('+res.status+').');return res.json();
 }
 async function authority(fetcher,tools){
  const caps=await getJson(fetcher,'/api/market-delegation/session/capabilities');
  if(!tools.canOperate(caps))return null;
  const a=await getJson(fetcher,API+'/operation-actor');
  return a.role===caps.role&&typeof a.actor==='string'&&a.actor?{role:a.role,actor:a.actor}:null;
 }
 async function mount(host,item,{win=root,fetcher=root.fetch.bind(root),tools=root.KomerceSourcingOperationTools}={}){
  const doc=host.ownerDocument;
  const el=(tag,t,parent=host)=>{const n=doc.createElement(tag);if(t!=null)n.textContent=t;parent.append(n);return n;};
  host.replaceChildren();el('h3','Revue de l’offre · '+item.product_ref+' / '+item.sku);
  const message=el('p','Chargement…');message.setAttribute('role','status');
  const detail=el('div',null),actions=el('div',null);
  const recheck=el('button','Relire la preuve serveur',actions);recheck.type='button';recheck.hidden=true;
  const refresh=el('button','Actualiser la revue',actions);refresh.type='button';refresh.disabled=true;
  const fields=el('div',null);let user,request,journal,review,busy=false;
  const controls=[];let taskLease=null;
  const loadGlobalTaskUi=()=>globalThis.KomerceGlobalTaskLease?Promise.resolve(globalThis.KomerceGlobalTaskLease):new Promise((resolve,reject)=>{const script=doc.createElement('script');script.src='/dashboards/canonical/js/global-task-lease-ui.js';script.onload=()=>resolve(globalThis.KomerceGlobalTaskLease);script.onerror=()=>reject(Error('Réservation indisponible.'));doc.head.append(script);});
  function updateButtons(){for(const b of controls)b.disabled=busy||Boolean(journal?.get())||!user||!taskLease?.mine()||(b.dataset.approve==='true'&&!canApprove(review));refresh.disabled=busy;}
  async function load(){review=verifiedReview(await getJson(fetcher,offerPath(item),user?{headers:{'X-Sourcing-Actor':user.actor}}:{}),item);detail.replaceChildren();fields.replaceChildren();controls.length=0;
   for(const [k,v] of [['Référence fournisseur',review.supplier_unit_ref],['Coût observé',String(review.purchase_price??'Non renseigné')+' '+(review.currency||'')],['Disponibilité',review.stock_available],['Observation',review.observed_at],['État',review.continuity?.reason||review.continuity?.state],['Observation approuvée',review.approved_current_observation?'Oui':'Non']])el('p',k+' : '+(v??'Non renseigné'),detail);
   if(!user){message.textContent='Consultation uniquement.';return;}
   el('p','Politique commune à toutes les offres de ce fournisseur (en heures).',fields);
   const input=(label,value)=>{const l=el('label',label,fields);const i=el('input',null,l);i.type='number';i.min='0';i.step='any';i.value=value==null?'':String(value/3600000);return i;};
   const age=input('Durée de validité ',review.policy?.max_age_ms),renew=input('Rappel avant échéance ',review.policy?.renew_before_ms);
   const save=el('button','Enregistrer la politique',fields),approve=el('button','Approuver cette observation',fields);
   for(const b of [save,approve]){b.type='button';controls.push(b);}approve.dataset.approve='true';
   save.addEventListener('click',()=>{try{const p=policyFromHours(age.value,renew.value);if(win.confirm('Appliquer cette politique à toutes les offres de ce fournisseur ?'))void write('policy',p);}catch(e){message.textContent=e.message;}});
   approve.addEventListener('click',()=>{if(canApprove(review)&&win.confirm('Approuver les conditions observées affichées ?'))void write('approve',{review_token:review.review_token});});
   message.textContent='Revue chargée. Les prix proviennent de l’observation fournisseur.';updateButtons();
  }
  async function write(action,body){if(busy||!request||journal.get()||!taskLease?.mine())return;busy=true;updateButtons();try{
   const response=await request(offerPath(item)+'/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Task-Session':taskLease.token},body:JSON.stringify(body)});
   if(!response.ok)throw Error('Geste refusé ou résultat non vérifié ('+response.status+').');
   await load();message.textContent='Geste confirmé par relecture serveur.';
  }catch(e){message.textContent=e.message;}finally{busy=false;updateButtons();}}
  function notify(entry){recheck.hidden=!entry||entry.actor!==user?.actor||entry.state!=='acknowledged';recheck.dataset.operationId=entry?.id||'';if(entry)message.textContent='Une opération Sourcing reste à vérifier. Aucun nouvel envoi automatique.';updateButtons();}
  try{
   if(tools){user=await authority(fetcher,tools);if(user&&win.navigator?.locks){journal=tools.mutationJournal(win.localStorage);request=tools.scopedFetch(fetcher,win.location.origin,user,journal,win.navigator.locks,notify);}else user=null;}
   if(user){const adapter=await loadGlobalTaskUi();const taskHost=el('div',null,actions);taskLease=adapter.attach({host:taskHost,url:offerPath(item)+'/task-lease',fetcher,controls:()=>controls,busy:()=>busy,onChange:()=>updateButtons()});}
   await load();refresh.disabled=false;if(journal)notify(journal.get());
   recheck.addEventListener('click',async()=>{if(request&&await request.recheck(recheck.dataset.operationId)){await load();message.textContent='Preuve serveur relue.';}else message.textContent='La preuve reste indisponible.';});
   refresh.addEventListener('click',async()=>{if(busy)return;busy=true;updateButtons();try{await load();if(journal)notify(journal.get());}catch(e){message.textContent=e.message;}finally{busy=false;updateButtons();}});
  }catch(e){message.textContent=e.message;}
 }
 const api={offerPath,policyFromHours,verifiedReview,canApprove,authority,mount};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44QualifiedOfferApproval=api;
})(typeof window!=='undefined'?window:globalThis);
