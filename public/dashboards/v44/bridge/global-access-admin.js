(function(root){
 'use strict';
 const API='/api/admin/users';
 const DOMAINS=[['catalog','Catalogue','catalog'],['dashboard','Tableau de bord','dashboard'],['decision_signal','Signal de décision','decision-signal'],['pricing','Prix','pricing'],['sourcing','Sourcing','sourcing']];
 const seg=d=>d.replace(/_/g,'-')+'-access';
 const reasonOk=r=>typeof r==='string'&&r.trim().length>=5&&r.trim().length<=500;
 function errorText(body,status){
  const c=String((body&&body.code)||'');
  if(/_ACCESS_REASON_REQUIRED$/.test(c))return 'Motif obligatoire (5 à 500 caractères).';
  if(/_ACCESS_ROLE_NOT_ELIGIBLE$/.test(c))return 'Ce rôle ne peut pas recevoir cet accès.';
  if(/_ACCESS_ADMIN_ONLY$/.test(c))return 'Réservé au rôle admin.';
  return 'Geste refusé ('+status+').';
 }
 // Succès affiché seulement si la relecture serveur confirme l'état attendu.
 const verified=(list,userId,active,domain)=>list&&list.scope===(domain||'sourcing')+'_global_access'&&Array.isArray(list.users)&&list.users.some(u=>u.user_id===userId&&u.active===active);
 async function getList(fetcher,domain){
  const r=await fetcher(API+'/'+seg(domain),{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  if(!r.ok)throw Error('Lecture indisponible ('+r.status+').');return r.json();
 }
 async function mount(host,{fetcher=root.fetch.bind(root),win=root}={}){
  const doc=host.ownerDocument;
  const el=(t,x,p)=>{const n=doc.createElement(t);if(x!=null)n.textContent=x;if(p)p.append(n);return n;};
  const section=el('section',null,host);section.className='panel';section.dataset.sourcingAccessAdmin='true';
  el('h2','Accès global',section);
  el('p','Autorité distincte du rôle : sans elle, un compte admin ne peut pas opérer le domaine choisi.',section);
  const status=el('p','Chargement…',section);status.setAttribute('role','status');
  const dl=el('label','Domaine ',section);const dsel=el('select',null,dl);el('br',null,section);
  for(const [k,l] of DOMAINS){const o=el('option',l,dsel);o.value=k;}
  let list;try{list=await getList(fetcher,dsel.value);}catch(e){status.textContent='Lecture indisponible ou accès refusé.';return;}
  const label=el('label','Compte ',section);const select=el('select',null,label);el('br',null,section);
  const rl=el('label','Motif ',section);const reason=el('input',null,rl);reason.type='text';reason.maxLength=500;el('br',null,section);
  const grantB=el('button','Accorder l’accès',section),revokeB=el('button','Retirer l’accès',section);
  grantB.type=revokeB.type='button';
  const render=()=>{
   const keep=select.value;select.replaceChildren();
   const o0=el('option','— Choisir —',select);o0.value='';
   for(const u of list.users){const o=el('option',u.full_name+' ('+u.role+') — '+(u.active?'accès actif':'sans accès'),select);o.value=u.user_id;}
   select.value=keep;
   status.textContent=list.users.length?'Prêt.':'Aucun compte éligible.';
  };
  render();section.dataset.domainReady=dsel.value;
  async function act(method,active){
   if(section.dataset.domainReady!==dsel.value)return;
   const id=select.value,dom=dsel.value;
   if(!id){status.textContent='Choisissez un compte.';return;}
   if(!reasonOk(reason.value)){status.textContent=errorText({code:'X_ACCESS_REASON_REQUIRED'});return;}
   if(win.confirm&&!win.confirm((active?'Accorder':'Retirer')+' l’accès global « '+dsel.options[dsel.selectedIndex].text+' » à ce compte ?'))return;
   grantB.disabled=revokeB.disabled=true;
   try{
    const r=await fetcher(API+'/'+encodeURIComponent(id)+'/'+seg(dom),{method,credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({reason:reason.value.trim()})});
    const body=await r.json().catch(()=>({}));
    if(!r.ok)throw Error(errorText(body,r.status));
    list=await getList(fetcher,dom);render();
    if(!verified(list,id,active,dom))throw Error('Le serveur ne confirme pas le changement : rien n’est validé.');
    select.value=id;reason.value='';
    status.textContent=active?'Accès accordé, relu côté serveur.':'Accès retiré, relu côté serveur.';
   }catch(e){status.textContent=e.message;}finally{grantB.disabled=revokeB.disabled=false;}
  }
  dsel.addEventListener('change',async()=>{const domain=dsel.value;section.dataset.domainReady='';dsel.disabled=select.disabled=grantB.disabled=revokeB.disabled=true;select.value='';status.textContent='Chargement…';try{list=await getList(fetcher,domain);render();section.dataset.domainReady=domain;}catch(e){status.textContent='Lecture indisponible.';}finally{dsel.disabled=false;const ready=section.dataset.domainReady===dsel.value;select.disabled=grantB.disabled=revokeB.disabled=!ready;}});
  grantB.addEventListener('click',()=>act('POST',true));
  revokeB.addEventListener('click',()=>act('DELETE',false));
 }
 const api={reasonOk,errorText,verified,mount,DOMAINS};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else {root.V44SourcingAccessAdmin=api;root.V44GlobalAccessAdmin=api;}
})(typeof window!=='undefined'?window:globalThis);
