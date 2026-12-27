(function(root){
 'use strict';
 // Espace Fournisseurs : liste, fiche et offres d'un fournisseur, sur le registre lu par les achats.
 const API='/api/admin/workspaces/sourcing/suppliers';
 const PLATFORM={local:'Local',whatsapp:'WhatsApp',cj:'CJdropshipping',aliexpress:'AliExpress',allegro:'Allegro',noon:'Noon',amazon_uae:'Amazon UAE'};
 const OFFER={SKU_REQUIRED:['Code SKU à créer','is-warning'],TO_CONFIRM:['À confirmer','is-warning'],TO_APPROVE:['À approuver','is-warning'],TO_RENEW:['À renouveler bientôt','is-warning'],EXPIRED:['Expirée','is-suspended'],ORDERABLE:['Commandable','is-valid'],API_MANAGED:['Suivie par l’API','']};
 const NEXT={TO_CONFIRM:'Confirmer l’offre',TO_APPROVE:'Examiner et approuver',TO_RENEW:'Actualiser l’offre',EXPIRED:'Actualiser l’offre',ORDERABLE:'Actualiser l’offre'};
 const money=o=>o.price==null?'Non renseigné':Number(o.price).toLocaleString('fr-FR')+' '+(o.currency||'');
 function filterSuppliers(rows,{q='',mode='',inactive=false,recipe=false}={}){
  const needle=q.trim().toLocaleLowerCase('fr');
  return rows.filter(s=>(recipe||s.recipe!==true)&&(inactive||s.is_active)&&(!mode||s.acquisition===mode)&&
   (!needle||[s.name,s.contact_name,s.contact_phone,PLATFORM[s.platform]||s.platform].join(' ').toLocaleLowerCase('fr').includes(needle)));
 }
 function fieldsFrom(form){
  const v=Object.fromEntries(['name','contact_name','contact_phone','contact_email','lead_time_days','notes'].map(k=>[k,form.elements[k].value.trim()]));
  if(v.lead_time_days==='')delete v.lead_time_days;else v.lead_time_days=Number(v.lead_time_days);
  return v;
 }
 async function mount(host,{request,actor=null,isAdmin=false,onView=()=>{},win=root}={}){
  const doc=host.ownerDocument,canWrite=Boolean(actor);host.dataset.v44SupplierRegistry='';
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const btn=(text,parent,fn,cls='sl-btn')=>{const n=el('button',text,parent,cls);n.type='button';n.addEventListener('click',fn);return n;};
  const view={q:'',mode:'',inactive:false,recipe:false};let rows=[],busy=false,revision=0;
  async function read(url){const res=await request(url,{headers:{Accept:'application/json'}});const data=await res.json().catch(()=>null);if(!res.ok||data?.scope!=='supplier_registry')throw Error(data?.error||'Fournisseurs indisponibles ou accès refusé.');return data;}
  async function send(url,body,status){
   if(busy)return null;busy=true;host.setAttribute('aria-busy','true');status.textContent='Enregistrement…';
   try{
    const res=await request(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body||{})});
    const data=await res.json().catch(()=>null);if(!res.ok)throw Error(data?.error||'Geste refusé ('+res.status+').');return data.result;
   }catch(e){status.textContent=e.message;return null;}finally{busy=false;host.removeAttribute('aria-busy');}
  }
  function editor(parent,supplier,onSaved){
   const form=el('form',null,parent,'panel v44-qualification-form');form.noValidate=true;
   el('h2',supplier?'Modifier la fiche':'Nouveau fournisseur',form);
   const status=el('p',null,form);status.setAttribute('role','status');
   const field=(label,name,type='text')=>{const l=el('label',null,form,'v44-qualification-field');el('span',label,l);const i=el('input',null,l);i.name=name;i.type=type;i.value=supplier?.[name]??'';return i;};
   const name=field('Nom','name');
   let platform=null;
   if(!supplier){const l=el('label',null,form,'v44-qualification-field');el('span','Comment le contactez-vous ?',l);platform=el('select',null,l);platform.name='platform';for(const [v,t] of [['local','Magasin, téléphone ou visite'],['whatsapp','WhatsApp']]){const o=el('option',t,platform);o.value=v;}}
   field('Contact','contact_name');field('Téléphone ou WhatsApp','contact_phone','tel');field('Adresse e-mail','contact_email','email');
   const days=field('Délai annoncé (jours)','lead_time_days','number');days.min='0';days.step='1';
   field('Conditions de paiement et notes','notes');
   const actions=el('div',null,form,'sl-row sl-wrap');el('button',supplier?'Enregistrer':'Créer le fournisseur',actions,'primary').type='submit';btn('Annuler',actions,()=>form.remove());
   form.addEventListener('submit',async ev=>{ev.preventDefault();const body=fieldsFrom(form);if(!body.name){status.textContent='Indiquez le nom du fournisseur.';name.focus();return;}
    if(platform)body.platform=platform.value;const saved=await send(supplier?API+'/'+supplier.supplier_id+'/update':API,body,status);if(saved&&host.isConnected)onSaved(saved);});
   name.focus();
  }
  async function list(message=''){
   const n=++revision;host.replaceChildren();onView('list');
   const bar=el('div',null,host,'sl-row sl-wrap');el('h2','Fournisseurs',bar);el('div',null,bar,'grow');
   const slot=el('div',null,host);
   if(canWrite)btn('+ Nouveau fournisseur',bar,()=>{if(!slot.firstChild)editor(slot,null,s=>void open(s.supplier_id,'Fournisseur créé. Rattachez maintenant ses produits.'));},'primary');
   const filters=el('div',null,host,'v44-supplier-filters'),search=el('input',null,filters),mode=el('select',null,filters);
   search.type='search';search.placeholder='Nom, contact, téléphone…';search.value=view.q;search.setAttribute('aria-label','Rechercher un fournisseur');
   mode.setAttribute('aria-label','Mode d’acquisition');for(const [v,t] of [['','API et manuels'],['API','API'],['MANUAL','Manuels']]){const o=el('option',t,mode);o.value=v;}mode.value=view.mode;
   const check=(text,key)=>{const l=el('label',null,filters,'v44-source-filter'),i=el('input',null,l);i.type='checkbox';i.checked=view[key];el('span',text,l);i.addEventListener('change',()=>{view[key]=i.checked;draw();});};
   check('Afficher les inactifs','inactive');if(isAdmin)check('Afficher les données de recette','recipe');
   const status=el('p',message||'Chargement…',host);status.setAttribute('role','status');
   const wrap=el('div',null,host),table=el('table',null,wrap,'v44-business-table');wrap.style.overflowX='auto';table.dataset.v44SourcingRegistry='suppliers';
   const labels=['Fournisseur','Acquisition','Contact','Délai','Produits','État'],hr=el('tr',null,el('thead',null,table));for(const l of labels)el('th',l,hr).scope='col';
   const body=el('tbody',null,table);
   function draw(){
    const shown=filterSuppliers(rows,view),masked=rows.filter(s=>s.recipe).length;
    status.textContent=[message,shown.length+' fournisseur(s)',isAdmin&&masked&&!view.recipe?masked+' de recette masqué(s)':''].filter(Boolean).join(' · ');
    body.replaceChildren(...shown.map(s=>{const tr=doc.createElement('tr');
     const cells=[null,(s.acquisition==='API'?'API':'Manuel')+' · '+(PLATFORM[s.platform]||s.platform),s.contact_name||s.contact_phone||s.contact_email||'Non renseigné',s.lead_time_days==null?'Non renseigné':s.lead_time_days+' j',s.products_count,s.is_active?'Actif':'Inactif'];
     cells.forEach((v,i)=>{const td=el('td',v,tr);td.dataset.label=labels[i];if(i===0){btn(s.name,td,()=>void open(s.supplier_id),'v44-object-link');if(s.recipe)el('span',' Recette',td,'muted');}if(i===5)td.className='v44-business-status '+(s.is_active?'is-valid':'is-suspended');});return tr;}));
    if(!shown.length){const td=el('td','Aucun fournisseur ne correspond.',el('tr',null,body),'v44-empty');td.colSpan=labels.length;}
   }
   search.addEventListener('input',()=>{view.q=search.value;draw();});mode.addEventListener('change',()=>{view.mode=mode.value;draw();});
   try{const data=await read(API);if(n!==revision||!host.isConnected)return;rows=data.suppliers;draw();}catch(e){if(n===revision)status.textContent=e.message;}
  }
  async function open(id,message=''){
   const n=++revision;host.replaceChildren();onView('record');btn('← Tous les fournisseurs',host,()=>void list());
   const status=el('p','Chargement de la fiche…',host);status.setAttribute('role','status');
   let data;try{data=await read(API+'/'+encodeURIComponent(id));}catch(e){if(n===revision)status.textContent=e.message;return;}
   if(n!==revision||!host.isConnected)return;
   const s=data.supplier,manual=s.acquisition==='MANUAL';status.textContent=message;
   const head=el('div',null,host,'sl-row sl-wrap');el('h2',s.name,head);el('span',manual?'Manuel':'API',head,'sl-tag');el('span',s.is_active?'Actif':'Inactif',head,'sl-tag'+(s.is_active?' ok':''));
   const info=el('section',null,host,'panel');el('h2','Fiche',info);const dl=el('dl',null,info,'v44-source-facts');
   for(const [k,v] of [['Canal',PLATFORM[s.platform]||s.platform],['Contact',s.contact_name],['Téléphone ou WhatsApp',s.contact_phone],['Adresse e-mail',s.contact_email],['Délai annoncé',s.lead_time_days==null?null:s.lead_time_days+' jours'],['Paiement et notes',s.notes]]){const w=el('div',null,dl);el('dt',k,w);el('dd',v||'Non renseigné',w);}
   const slot=el('div',null,host);
   if(canWrite&&!s.system){const row=el('div',null,info,'sl-row sl-wrap');btn('Modifier la fiche',row,()=>{if(!slot.firstChild)editor(slot,s,()=>void open(id,'Fiche enregistrée.'));});
    btn(s.is_active?'Désactiver':'Réactiver',row,async()=>{if(!win.confirm((s.is_active?'Désactiver ':'Réactiver ')+s.name+' ?'+(s.is_active?' Aucun nouvel achat ne pourra lui être confié.':'')))return;const done=await send(API+'/'+s.supplier_id+(s.is_active?'/deactivate':'/activate'),null,status);if(done&&host.isConnected)void open(id,s.is_active?'Fournisseur désactivé.':'Fournisseur réactivé.');});}
   const panel=el('section',null,host,'panel');el('h2','Produits et offres',panel);
   const work=el('div',null,host,'v44-offer-review');
   if(!data.offers.length){el('p',manual?'Aucun produit rattaché. Ouvrez la fiche du produit dans le Catalogue, puis « Rattachement fournisseur ».':'Aucun produit rattaché pour l’instant.',panel);return;}
   if(data.offers_truncated)el('p','Seules les 100 premières variantes sont affichées.',panel,'muted');
   const wrap=el('div',null,panel),table=el('table',null,wrap,'v44-business-table');wrap.style.overflowX='auto';table.dataset.v44SourcingRegistry='offers';
   const labels=['Produit','Référence fournisseur','Prix d’achat','Disponible','Preuve','État','Action'],hr=el('tr',null,el('thead',null,table));for(const l of labels)el('th',l,hr).scope='col';
   const body=el('tbody',null,table);
   for(const o of data.offers){
    const tr=el('tr',null,body),cell=(i,t)=>{const td=el('td',t,tr);td.dataset.label=labels[i];return td;};
    const p=cell(0);el('strong',o.product_name,p);el('div',[o.option_label,o.sku].filter(Boolean).join(' · ')||o.product_ref,p,'muted');
    cell(1,o.supplier_sku||'Non renseignée');cell(2,money(o));cell(3,o.stock_available??'—');
    const proof=cell(4,o.proof_url?null:'—');if(o.proof_url){const a=el('a','Voir',proof);a.href=o.proof_url;a.target='_blank';a.rel='noopener noreferrer';}
    const [label,tone]=OFFER[o.state]||['État non reconnu',''],state=cell(5,label);state.className='v44-business-status '+tone;if(o.reason)state.title=o.reason;
    const action=cell(6);if(canWrite&&s.is_active&&NEXT[o.state])btn(NEXT[o.state],action,()=>void treat(o),o.state==='ORDERABLE'?'sl-btn':'primary');
   }
   async function treat(o){
    work.replaceChildren();
    if(o.state==='TO_APPROVE'){await root.V44QualifiedOfferApproval.mount(work,o);}
    else await root.V44HumanSupplierQualification.mount(work,{actor,isAdmin,preset:{supplier_id:s.supplier_id,product_ref:o.product_ref,sku:o.sku},onQualified:()=>{if(host.isConnected)void open(id,'Offre confirmée. Il reste à l’approuver.');}});
    btn('Fermer et actualiser la fiche',work,()=>void open(id));work.scrollIntoView?.({block:'nearest'});
   }
  }
  await list();
 }
 const api={filterSuppliers,mount,OFFER,NEXT};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44SuppliersCockpit=api;
})(typeof window!=='undefined'?window:globalThis);
