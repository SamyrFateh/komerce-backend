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
 // Un seul geste possible : celui que l'état relu du compte autorise (null = aucun compte choisi).
 const nextAction=u=>!u?null:u.active===true?{method:'DELETE',active:false,label:'Retirer l’accès',className:'btn ghost'}:{method:'POST',active:true,label:'Accorder l’accès',className:'btn primary'};
 async function getList(fetcher,domain){
  const r=await fetcher(API+'/'+seg(domain),{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  if(!r.ok)throw Error('Lecture indisponible ('+r.status+').');return r.json();
 }
 async function mount(host,{fetcher=root.fetch.bind(root),win=root}={}){
  const doc=host.ownerDocument;
  const el=(t,x,p)=>{const n=doc.createElement(t);if(x!=null)n.textContent=x;if(p)p.append(n);return n;};
  // Structure canonique V44 : carte [data-wform] + grille .v4-form (transaction-forms.css), sans style propre à l'écran.
  host.dataset.v44TransactionForms='global-access';
  // Réglage rare et transversal : une ligne visible, le formulaire dans sa fenêtre.
  const line=el('div',null,host),what=el('span',null,line),open=el('button','Gérer',line);line.className='v44-global-access';
  el('strong','Droits étendus par domaine',what);el('small','Catalogue, prix, sourcing : pour tous les pays',what);open.type='button';
  const fold=el('dialog',null,host);fold.className='v44-global-access-dialog';fold.setAttribute('aria-label','Droits étendus par domaine');
  const close=el('button','Fermer',fold);close.type='button';close.addEventListener('click',()=>fold.close());open.addEventListener('click',()=>fold.showModal());
  const section=el('section',null,fold);section.dataset.wform='globalAccess';section.dataset.sourcingAccessAdmin='true';
  el('h3','Accès global',section);
  const intro=el('p','Donne à une personne le droit d’agir sur tout un domaine, pour tous les pays. À utiliser à une prise de poste, à retirer à un départ.',section);intro.className='v44-form-intro';
  const form=el('form',null,section);form.className='v4-form';form.noValidate=true;
  const field=(text,tag)=>{const l=el('label',null,form);el('span',text,l);return el(tag,null,l);};
  const dsel=field('Domaine','select');
  for(const [k,l] of DOMAINS){const o=el('option',l,dsel);o.value=k;}
  const select=field('Compte','select');
  const reason=field('Motif (obligatoire)','input');reason.type='text';reason.maxLength=500;reason.required=true;reason.placeholder='Ex. : prise de poste catalogue';
  const submit=el('button','Accorder l’accès',form);submit.type='submit';submit.className='btn primary';
  const status=el('p','Chargement…',form);status.dataset.wOut='';status.setAttribute('role','status');
  const setBusy=b=>{select.disabled=reason.disabled=submit.disabled=b;};
  setBusy(true);
  let list;try{list=await getList(fetcher,dsel.value);}catch(e){status.textContent='Lecture indisponible ou accès refusé.';return;}
  const current=()=>list.users.find(u=>u.user_id===select.value);
  const syncAction=()=>{const a=nextAction(current());submit.textContent=a?a.label:'Accorder l’accès';submit.className=a?a.className:'btn primary';submit.disabled=!a;};
  const render=()=>{
   const keep=select.value;select.replaceChildren();
   const o0=el('option','— Choisir un compte —',select);o0.value='';
   for(const [active,title] of [[true,'Accès actif'],[false,'Sans accès']]){
    const users=list.users.filter(u=>(u.active===true)===active);if(!users.length)continue;
    const g=el('optgroup',null,select);g.label=title;
    for(const u of users){const o=el('option',u.full_name+(u.email?' · '+u.email:''),g);o.value=u.user_id;}
   }
   select.value=list.users.some(u=>u.user_id===keep)?keep:'';
   status.textContent=list.users.length?'':'Aucun compte éligible.';
  };
  render();setBusy(false);syncAction();section.dataset.domainReady=dsel.value;
  async function act(method,active){
   if(section.dataset.domainReady!==dsel.value)return;
   const id=select.value,dom=dsel.value;
   if(!id){status.textContent='Choisissez un compte.';return;}
   if(!reasonOk(reason.value)){status.textContent=errorText({code:'X_ACCESS_REASON_REQUIRED'});return;}
   if(win.confirm&&!win.confirm((active?'Accorder':'Retirer')+' l’accès global « '+dsel.options[dsel.selectedIndex].text+' » à ce compte ?'))return;
   dsel.disabled=true;setBusy(true);
   try{
    const r=await fetcher(API+'/'+encodeURIComponent(id)+'/'+seg(dom),{method,credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({reason:reason.value.trim()})});
    const body=await r.json().catch(()=>({}));
    if(!r.ok)throw Error(errorText(body,r.status));
    list=await getList(fetcher,dom);render();select.value=id;
    if(!verified(list,id,active,dom))throw Error('Le serveur ne confirme pas le changement : rien n’est validé.');
    reason.value='';
    status.textContent=active?'Accès accordé, relu côté serveur.':'Accès retiré, relu côté serveur.';
   }catch(e){status.textContent=e.message;}finally{dsel.disabled=false;setBusy(false);syncAction();}
  }
  select.addEventListener('change',()=>{status.textContent='';syncAction();});
  dsel.addEventListener('change',async()=>{
   const domain=dsel.value;section.dataset.domainReady='';dsel.disabled=true;setBusy(true);select.value='';status.textContent='Chargement…';
   try{list=await getList(fetcher,domain);render();section.dataset.domainReady=domain;}
   catch(e){status.textContent='Lecture indisponible.';}
   finally{dsel.disabled=false;if(section.dataset.domainReady===dsel.value){setBusy(false);syncAction();}}
  });
  form.addEventListener('submit',ev=>{ev.preventDefault();const a=nextAction(current());if(a)return act(a.method,a.active);status.textContent='Choisissez un compte.';});
 }
 const api={reasonOk,errorText,verified,nextAction,mount,DOMAINS};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else {root.V44SourcingAccessAdmin=api;root.V44GlobalAccessAdmin=api;}
})(typeof window!=='undefined'?window:globalThis);
