(function(root){
 'use strict';
 const API='/api/admin/users';
 const reasonOk=r=>typeof r==='string'&&r.trim().length>=5&&r.trim().length<=500;
 function errorText(body,status){
  const map={SOURCING_ACCESS_REASON_REQUIRED:'Motif obligatoire (5 à 500 caractères).',SOURCING_ACCESS_ROLE_NOT_ELIGIBLE:'Seuls les rôles admin et sourcing peuvent recevoir cet accès.',SOURCING_ACCESS_ADMIN_ONLY:'Réservé au rôle admin.'};
  return map[body&&body.code]||('Geste refusé ('+status+').');
 }
 // Succès affiché seulement si la relecture serveur confirme l'état attendu.
 const verified=(list,userId,active)=>list&&list.scope==='sourcing_global_access'&&Array.isArray(list.users)&&list.users.some(u=>u.user_id===userId&&u.active===active);
 async function getList(fetcher){
  const r=await fetcher(API+'/sourcing-access',{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  if(!r.ok)throw Error('Lecture indisponible ('+r.status+').');return r.json();
 }
 async function mount(host,{fetcher=root.fetch.bind(root),win=root}={}){
  const doc=host.ownerDocument;
  const el=(t,x,p)=>{const n=doc.createElement(t);if(x!=null)n.textContent=x;if(p)p.append(n);return n;};
  const section=el('section',null,host);section.className='panel';section.dataset.sourcingAccessAdmin='true';
  el('h2','Accès Sourcing global',section);
  el('p','Autorité distincte du rôle : sans elle, un compte admin ou sourcing ne peut pas opérer le Sourcing.',section);
  const status=el('p','Chargement…',section);status.setAttribute('role','status');
  let list;try{list=await getList(fetcher);}catch(e){status.textContent='Lecture indisponible ou accès refusé.';return;}
  const label=el('label','Compte ',section);const select=el('select',null,label);el('br',null,section);
  const rl=el('label','Motif ',section);const reason=el('input',null,rl);reason.type='text';reason.maxLength=500;el('br',null,section);
  const grantB=el('button','Accorder l’accès',section),revokeB=el('button','Retirer l’accès',section);
  grantB.type=revokeB.type='button';
  const render=()=>{
   const keep=select.value;select.replaceChildren();
   const o0=el('option','— Choisir —',select);o0.value='';
   for(const u of list.users){const o=el('option',u.full_name+' ('+u.role+') — '+(u.active?'accès actif':'sans accès'),select);o.value=u.user_id;}
   select.value=keep;
   status.textContent=list.users.length?'Prêt.':'Aucun compte admin ou sourcing.';
  };
  render();
  async function act(method,active){
   const id=select.value;
   if(!id){status.textContent='Choisissez un compte.';return;}
   if(!reasonOk(reason.value)){status.textContent=errorText({code:'SOURCING_ACCESS_REASON_REQUIRED'});return;}
   if(win.confirm&&!win.confirm((active?'Accorder':'Retirer')+' l’accès Sourcing global à ce compte ?'))return;
   grantB.disabled=revokeB.disabled=true;
   try{
    const r=await fetcher(API+'/'+encodeURIComponent(id)+'/sourcing-access',{method,credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({reason:reason.value.trim()})});
    const body=await r.json().catch(()=>({}));
    if(!r.ok)throw Error(errorText(body,r.status));
    list=await getList(fetcher);render();
    if(!verified(list,id,active))throw Error('Le serveur ne confirme pas le changement : rien n’est validé.');
    select.value=id;reason.value='';
    status.textContent=active?'Accès accordé, relu côté serveur.':'Accès retiré, relu côté serveur.';
   }catch(e){status.textContent=e.message;}finally{grantB.disabled=revokeB.disabled=false;}
  }
  grantB.addEventListener('click',()=>act('POST',true));
  revokeB.addEventListener('click',()=>act('DELETE',false));
 }
 const api={reasonOk,errorText,verified,mount};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44SourcingAccessAdmin=api;
})(typeof window!=='undefined'?window:globalThis);
