(function(root){
 'use strict';
 const API='/api/admin/workspaces/sourcing/human-supplier-qualifications';
 const MAX_PROOF=5*1024*1024;
 const PROOF_TYPES=['image/jpeg','image/png','image/webp','image/gif'];
 function validate(v,file){
  const e=[];
  if(!v.supplier_id)e.push('Choisissez le fournisseur.');
  if(!v.unit)e.push('Choisissez le produit et la variante.');
  const price=Number(v.supplier_price);
  if(!String(v.supplier_price||'').trim()||!Number.isFinite(price)||price<=0)e.push('Prix fournisseur invalide.');
  if(!v.currency)e.push('Choisissez la devise du fournisseur.');
  if(!/^\d+$/.test(String(v.stock_available??'').trim()))e.push('Disponibilité : entier supérieur ou égal à 0.');
  if(!file)e.push('La preuve (capture WhatsApp, facture ou bon) est obligatoire.');
  else if(!PROOF_TYPES.includes(file.type)||file.size>MAX_PROOF||file.size<=0)e.push('Preuve : image JPG, PNG, WebP ou GIF de 5 Mo maximum.');
  return e;
 }
 function buildFormData(v,file,FormDataCtor=root.FormData){
  const [product_ref,sku]=JSON.parse(v.unit);
  const f=new FormDataCtor();
  f.append('supplier_id',v.supplier_id);f.append('product_ref',product_ref);f.append('sku',sku);
  f.append('supplier_price',String(v.supplier_price).trim());f.append('currency',v.currency);
  f.append('stock_available',String(v.stock_available).trim());
  if(v.note&&v.note.trim())f.append('note',v.note.trim());
  f.append('proof',file);
  return f;
 }
 // Succès affiché uniquement si le serveur relit l'unité comme qualifiée pour CE fournisseur.
 function verifiedByReread(options,unit){
  const [product_ref,sku]=JSON.parse(unit);
  return options?.scope==='human_supplier_qualification'&&Array.isArray(options.units)
   &&options.units.some(u=>u.product_ref===product_ref&&u.sku===sku&&u.qualified===true);
 }
 function errorText(body,status){
  const map={HUMAN_QUALIFICATION_SUPPLIER_MAPPING_REQUIRED:'Ce produit n’est pas rattaché à ce fournisseur.',HUMAN_QUALIFICATION_IDENTITY_CONFLICT:'Cette unité porte déjà une autre identité fournisseur.',HUMAN_QUALIFICATION_PROOF_REQUIRED:'La preuve est obligatoire.',HUMAN_QUALIFICATION_NOT_RESOLVED:'Le serveur n’a pas pu relire l’unité : rien n’a été validé.'};
  return map[body?.code]||('Qualification refusée ('+status+').');
 }
 async function getJson(fetcher,url){
  const res=await fetcher(url,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
  if(!res.ok)throw Error('Lecture indisponible ('+res.status+').');return res.json();
 }
 async function mount(host,{fetcher=root.fetch.bind(root),actor=null,isAdmin=false,preset=null,onQualified=null,win=root}={}){
  const doc=host.ownerDocument;
  const el=(tag,text,parent)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(parent)parent.append(n);return n;};
  const section=el('section',null,host);section.className='panel';section.dataset.humanSupplierQualification='true';
  el('h2','Confirmer l’offre du fournisseur',section);
  el('p','Prix, disponibilité et preuve pour cette variante. Elle devient commandable après approbation.',section);
  const status=el('p','Chargement…',section);status.setAttribute('role','status');
  let options;
  try{options=await getJson(fetcher,API+'/options');}catch(e){status.textContent='Lecture indisponible ou accès refusé.';return;}
  if(!actor){status.textContent='Consultation uniquement : vous n’avez pas le droit de qualifier.';return;}
  const form=el('form',null,section);form.noValidate=true;form.className='v44-human-qualification-form v44-qualification-form';
  const field=(label,node)=>{const l=el('label',null,form);l.className='v44-qualification-field';el('span',label,l);l.append(node);return node;};
  const supplier=field('Fournisseur',doc.createElement('select'));
  const unit=field('Produit et variante',doc.createElement('select'));
  const price=field('Prix d’achat par pièce',doc.createElement('input'));price.type='number';price.min='0';price.step='any';
  const currency=field('Devise du fournisseur',doc.createElement('select'));
  const stock=field('Disponibilité confirmée (quantité)',doc.createElement('input'));stock.type='number';stock.min='0';stock.step='1';
  const proof=field('Preuve (capture WhatsApp, facture ou bon)',doc.createElement('input'));proof.type='file';proof.accept=PROOF_TYPES.join(',');
  const note=field('Note',doc.createElement('input'));note.type='text';note.maxLength=1000;
  const submit=el('button','Confirmer cette offre',form);submit.type='submit';submit.className='v44-qualification-submit primary';
  const opt=(sel,value,text,disabled)=>{const o=el('option',text,sel);o.value=value;if(disabled)o.disabled=true;return o;};
  const fillSuppliers=recipe=>{supplier.replaceChildren();opt(supplier,'','— Choisir —');for(const s of options.suppliers)if(recipe||s.recipe!==true)opt(supplier,s.supplier_id,s.name+' ('+(s.provider==='whatsapp'?'WhatsApp':'Local')+')'+(s.recipe===true?' · Recette':''));};
  fillSuppliers(Boolean(preset));
  const operational=options.suppliers.filter(s=>s.recipe!==true).length;
  if(!preset&&isAdmin&&options.suppliers.length>operational){const l=el('label',null,null);l.className='v44-source-filter';const c=el('input',null,l);c.type='checkbox';el('span','Afficher les fournisseurs de recette',l);form.before(l);c.addEventListener('change',()=>{fillSuppliers(c.checked);supplier.dispatchEvent(new win.Event('change'));});}
  opt(currency,'','— Choisir —');for(const c of options.currencies)opt(currency,c,c);
  const resetUnits=t=>{unit.replaceChildren();opt(unit,'',t);};resetUnits('Choisissez d’abord un fournisseur');
  status.textContent=operational?'Choisissez un fournisseur.':'Aucun fournisseur local ou WhatsApp enregistré. Créez-en un depuis « Importer et traiter des produits » (Candidats).';
  let supplierRevision=0,presetReady=null;
  supplier.addEventListener('change',async()=>{
   const revision=++supplierRevision,selected=supplier.value;
   resetUnits('Chargement…');unit.disabled=true;if(!selected)return resetUnits('Choisissez d’abord un fournisseur');
   try{
    const data=await getJson(fetcher,API+'/options?supplier_id='+encodeURIComponent(selected));
    if(revision!==supplierRevision||supplier.value!==selected||!section.isConnected)return;
    resetUnits(data.units.length?'— Choisir —':'Aucun produit rattaché à ce fournisseur');
    status.dataset.feedbackState='';status.textContent=data.units.length?'Choisissez le produit et la variante.':'Aucun produit rattaché à ce fournisseur. Ouvrez la fiche du produit dans le Catalogue, puis « Rattachement fournisseur ».';
    for(const u of data.units)opt(unit,JSON.stringify([u.product_ref,u.sku]),u.product_name+' · '+u.sku+(u.option_label?' ('+u.option_label+')':'')+(u.qualified?' — déjà qualifiée':''));
   }catch(e){if(revision===supplierRevision&&section.isConnected)resetUnits('Lecture indisponible');}
   finally{if(revision===supplierRevision&&section.isConnected){unit.disabled=false;presetReady?.();}}
  });
  // Ouverture depuis une offre précise : fournisseur et variante sont déjà connus et ne se changent pas ici.
  if(preset){
   supplier.value=preset.supplier_id;supplier.dispatchEvent(new win.Event('change'));supplier.disabled=true;
   const wanted=JSON.stringify([preset.product_ref,preset.sku]);
   const lockUnit=()=>{unit.value=wanted;unit.disabled=true;if(unit.value!==wanted){status.dataset.feedbackState='error';status.textContent='Cette variante n’est plus rattachée à ce fournisseur.';submit.disabled=true;}else{status.textContent='Renseignez le prix, la disponibilité et la preuve.';}};
   presetReady=lockUnit;
  }
  let busy=false;
  form.addEventListener('submit',async ev=>{
   ev.preventDefault();if(busy)return;
   const values={supplier_id:supplier.value,unit:unit.value,supplier_price:price.value,currency:currency.value,stock_available:stock.value,note:note.value};
   const file=proof.files&&proof.files[0]||null;
   const errors=validate(values,file);
   if(errors.length){status.dataset.feedbackState='error';status.textContent=errors.join(' ');return;}
   if(win.confirm&&!win.confirm('Confirmer cette offre avec ces conditions et cette preuve ?'))return;
   busy=true;submit.disabled=true;form.setAttribute('aria-busy','true');status.dataset.feedbackState='pending';status.textContent='Qualification en cours…';
   try{
    const res=await fetcher(API,{method:'POST',credentials:'same-origin',headers:{'X-Sourcing-Actor':actor,Accept:'application/json'},body:buildFormData(values,file)});
    const body=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(errorText(body,res.status));
    const reread=await getJson(fetcher,API+'/options?supplier_id='+encodeURIComponent(values.supplier_id));
    if(!verifiedByReread(reread,values.unit))throw Error('Le serveur ne confirme pas la qualification : rien n’est validé.');
    status.dataset.feedbackState='verified';
    status.textContent=(body?.result?.idempotent?'Déjà qualifiée à l’identique. ':'Unité qualifiée et relue côté serveur. ')+'Prochaine étape : politique et approbation de l’offre (surveillance ci-dessous).';
    if(onQualified){onQualified();return;}
    form.reset();supplierRevision++;resetUnits('Choisissez d’abord un fournisseur');unit.disabled=true;
   }catch(e){status.dataset.feedbackState='error';status.textContent=e.message;}finally{busy=false;submit.disabled=false;form.removeAttribute('aria-busy');}
  });
 }
 const api={validate,buildFormData,verifiedByReread,errorText,mount};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44HumanSupplierQualification=api;
})(typeof window!=='undefined'?window:globalThis);
