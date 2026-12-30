(function(root){
 'use strict';
 // Espace Fournisseurs : liste, fiche et offres d'un fournisseur, sur le registre lu par les achats.
 const CENTRAL='/api/admin/workspaces/sourcing';
 const COUNTRY={KM:'Comores',CM:'Cameroun',CG:'Congo',YT:'Mayotte',DJ:'Djibouti'};
 const CURRENCY=['AED','EUR','USD','KMF','PLN'];
 const PLATFORM={local:'Local',whatsapp:'WhatsApp',cj:'CJdropshipping',aliexpress:'AliExpress',allegro:'Allegro',noon:'Noon',amazon_uae:'Amazon UAE'};
 const OFFER={SKU_REQUIRED:['Code SKU à créer','is-warning'],TO_CONFIRM:['À confirmer','is-warning'],TO_APPROVE:['À approuver','is-warning'],TO_RENEW:['À renouveler bientôt','is-warning'],EXPIRED:['Expirée','is-suspended'],ORDERABLE:['Commandable','is-valid'],API_MANAGED:['Suivie par l’API','']};
 const NEXT={TO_CONFIRM:'Confirmer l’offre',TO_APPROVE:'Examiner et approuver',TO_RENEW:'Actualiser l’offre',EXPIRED:'Actualiser l’offre',ORDERABLE:'Actualiser l’offre'};
 const money=o=>o.price==null?'Non renseigné':Number(o.price).toLocaleString('fr-FR')+' '+(o.currency||'');
 function filterSuppliers(rows,{q='',mode='',inactive=false,recipe=false}={}){
  const needle=q.trim().toLocaleLowerCase('fr');
  return rows.filter(s=>(recipe||s.recipe!==true)&&(inactive||s.is_active)&&(!mode||s.acquisition===mode)&&
   (!needle||[s.name,s.contact_name,s.contact_phone,PLATFORM[s.platform]||s.platform].join(' ').toLocaleLowerCase('fr').includes(needle)));
 }
 // Une ligne collée : référence ; nom ; prix ; devise. Une ligne illisible bloque l'envoi, elle n'est jamais ignorée.
 function parseLines(text,fallback){
  const rows=String(text||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map((line,i)=>{
   const [reference,name,price,currency]=line.split(/[;\t]/).map(v=>v.trim());const amount=Number(String(price||'').replace(/\s/g,'').replace(',','.'));
   return !reference||!name||!(amount>0)?{error:i+1}:{reference,name,price:amount,currency:(currency||fallback).toUpperCase()};});
  const bad=rows.filter(r=>r.error).map(r=>r.error);
  if(!rows.length)throw Error('Ajoutez au moins une ligne.');
  if(bad.length)throw Error('Ligne '+bad.join(', ')+' : attendu « référence ; nom ; prix ; devise ».');
  return rows;
 }
 function fieldsFrom(form){
  const v=Object.fromEntries(['name','contact_name','contact_phone','contact_email','lead_time_days','notes'].map(k=>[k,form.elements[k].value.trim()]));
  if(v.lead_time_days==='')delete v.lead_time_days;else v.lead_time_days=Number(v.lead_time_days);
  return v;
 }
 const categoryPairs=data=>(Array.isArray(data)?data:data?.categories||[]).filter(c=>!c.filter_type).flatMap(c=>(c.subcategories||[]).map(x=>[(c.key||c.category)+'|'+(x.key||x.subcategory),(c.label||c.key)+' › '+(x.label||x.key)]));
 async function mount(host,{request,actor=null,isAdmin=false,market=null,onView=()=>{},win=root}={}){
  const doc=host.ownerDocument,canWrite=Boolean(actor);
  // Même écran pour les deux postes : la Direction (tous les fournisseurs) et le responsable (les siens, dans son pays).
  const BASE=market?'/api/market-delegation/markets/'+encodeURIComponent(market):CENTRAL,API=BASE+'/suppliers';
  let currencies=CURRENCY;
 host.dataset.v44SupplierRegistry='';
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const btn=(text,parent,fn,cls='sl-btn')=>{const n=el('button',text,parent,cls);n.type='button';n.addEventListener('click',fn);return n;};
  const view={q:'',mode:'',inactive:false,recipe:false};let rows=[],busy=false,revision=0;
  const managedBy=s=>s.system?'Système':s.managed_by_market?'Responsable '+(COUNTRY[s.managed_by_market]||s.managed_by_market):s.hub_scoped?'Hub':'Direction';
  const editable=s=>canWrite&&!s.system&&(market?s.editable===true:!s.managed_by_market);
  async function read(url){const res=await request(url,{headers:{Accept:'application/json'}});const data=await res.json().catch(()=>null);if(!res.ok||data?.scope!=='supplier_registry')throw Error(data?.error||'Fournisseurs indisponibles ou accès refusé.');if(data.currency)currencies=[...new Set([data.currency,'EUR','USD','AED'])];return data;}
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
   const bar=el('div',null,host,'sl-row sl-wrap');el('h2',market?'Fournisseurs locaux · '+(COUNTRY[market]||market):'Fournisseurs',bar);el('div',null,bar,'grow');
   const slot=el('div',null,host);
   if(canWrite)btn('+ Nouveau fournisseur',bar,()=>{if(!slot.firstChild)editor(slot,null,s=>void open(s.supplier_id,'Fournisseur créé. Rattachez maintenant ses produits.'));},'primary');
   const filters=el('div',null,host,'v44-supplier-filters'),search=el('input',null,filters),mode=el('select',null,filters);
   search.type='search';search.placeholder='Nom, contact, téléphone…';search.value=view.q;search.setAttribute('aria-label','Rechercher un fournisseur');
   mode.setAttribute('aria-label','Mode d’acquisition');for(const [v,t] of [['','API et manuels'],['API','API'],['MANUAL','Manuels']]){const o=el('option',t,mode);o.value=v;}mode.value=view.mode;
   const check=(text,key)=>{const l=el('label',null,filters,'v44-source-filter'),i=el('input',null,l);i.type='checkbox';i.checked=view[key];el('span',text,l);i.addEventListener('change',()=>{view[key]=i.checked;draw();});};
   check('Afficher les inactifs','inactive');if(isAdmin)check('Afficher les données de recette','recipe');
   const status=el('p',message||'Chargement…',host);status.setAttribute('role','status');
   const wrap=el('div',null,host),table=el('table',null,wrap,'v44-business-table');wrap.style.overflowX='auto';table.dataset.v44SourcingRegistry='suppliers';
   const labels=['Fournisseur','Acquisition','Géré par','Contact','Délai','Produits','État'],hr=el('tr',null,el('thead',null,table));for(const l of labels)el('th',l,hr).scope='col';
   const body=el('tbody',null,table);
   function draw(){
    const shown=filterSuppliers(rows,view),masked=rows.filter(s=>s.recipe).length;
    status.textContent=[message,shown.length+' fournisseur(s)',isAdmin&&masked&&!view.recipe?masked+' de recette masqué(s)':''].filter(Boolean).join(' · ');
    body.replaceChildren(...shown.map(s=>{const tr=doc.createElement('tr');
     const cells=[null,(s.acquisition==='API'?'API':'Manuel')+' · '+(PLATFORM[s.platform]||s.platform),managedBy(s),s.contact_name||s.contact_phone||s.contact_email||'Non renseigné',s.lead_time_days==null?'Non renseigné':s.lead_time_days+' j',s.products_count,s.is_active?'Actif':'Inactif'];
     cells.forEach((v,i)=>{const td=el('td',v,tr);td.dataset.label=labels[i];if(i===0){btn(s.name,td,()=>void open(s.supplier_id),'v44-object-link');if(s.recipe)el('span',' Recette',td,'muted');}if(i===6){td.className='v44-business-status '+(s.is_active?'is-valid':'is-suspended');const chip=el('span',v,null,'km-etat');chip.dataset.etat=s.is_active?'ok':'clos';td.replaceChildren(chip);}});return tr;}));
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
   for(const [k,v] of [['Canal',PLATFORM[s.platform]||s.platform],['Contact',s.contact_name],['Téléphone ou WhatsApp',s.contact_phone],['Adresse e-mail',s.contact_email],['Délai annoncé',s.lead_time_days==null?null:s.lead_time_days+' jours'],['Géré par',managedBy(s)],['Paiement et notes',s.notes]]){const w=el('div',null,dl);el('dt',k,w);el('dd',v||'Non renseigné',w);}
   const slot=el('div',null,host);
   if(editable(s)){const row=el('div',null,info,'sl-row sl-wrap');btn('Modifier la fiche',row,()=>{if(!slot.firstChild)editor(slot,s,()=>void open(id,'Fiche enregistrée.'));});
    btn(s.is_active?'Désactiver':'Réactiver',row,async()=>{if(!win.confirm((s.is_active?'Désactiver ':'Réactiver ')+s.name+' ?'+(s.is_active?' Aucun nouvel achat ne pourra lui être confié.':'')))return;const done=await send(API+'/'+s.supplier_id+(s.is_active?'/deactivate':'/activate'),null,status);if(done&&host.isConnected)void open(id,s.is_active?'Fournisseur désactivé.':'Fournisseur réactivé.');});
    if(!market&&manual)localMarkets(s,data.available_markets||[],info,status);}
   const panel=el('section',null,host,'panel'),bar=el('div',null,panel,'sl-row sl-wrap');el('h2','Produits et offres',bar);el('div',null,bar,'grow');
   const work=el('div',null,host,'v44-offer-review');
   const show=()=>{work.replaceChildren();work.scrollIntoView?.({block:'nearest'});return work;};
   const back=message=>{if(host.isConnected)void open(id,message);};
   const canAdd=canWrite&&s.is_active&&manual&&(market||editable(s));
   if(canAdd)btn('+ Ajouter un produit',bar,()=>chooseWay(s,show(),back),'primary');
   el('p',market?'Circuit local : offre, facture, réception au relais, stock local. Ni Hub, ni transport international, ni douane.':'Via Hub : commande d’achat, réception et contrôle au Hub, transport, relais. Les offres locales sont gérées par le responsable du pays.',panel,'muted');
   if(!data.offers.length){el('p',canAdd?'Aucun produit rattaché. Commencez par « Ajouter un produit ».':'Aucun produit rattaché pour l’instant.',panel);return;}
   if(data.offers_truncated)el('p','Seules les 100 premières variantes sont affichées.',panel,'muted');
   const wrap=el('div',null,panel),table=el('table',null,wrap,'v44-business-table');wrap.style.overflowX='auto';table.dataset.v44SourcingRegistry='offers';
   const labels=['Produit','Circuit','Référence fournisseur','Prix d’achat','Disponible','Preuve','État','Action'],hr=el('tr',null,el('thead',null,table));for(const l of labels)el('th',l,hr).scope='col';
   const body=el('tbody',null,table);
   for(const o of data.offers){
    const local=o.circuit==='LOCAL',tr=el('tr',null,body),cell=(i,t)=>{const td=el('td',t,tr);td.dataset.label=labels[i];return td;};
    const p=cell(0);el('strong',o.product_name,p);el('div',[o.option_label,o.sku].filter(Boolean).join(' · ')||o.product_ref,p,'muted');
    cell(1,local?'Local · '+(COUNTRY[o.market]||o.market):'Via Hub');cell(2,o.supplier_sku||'Non renseignée');cell(3,money(o));cell(4,o.stock_available??'—');
    const proof=cell(5,o.proof_url?null:o.proof_ref||'—');if(o.proof_url){const a=el('a','Voir',proof);a.href=o.proof_url;a.target='_blank';a.rel='noopener noreferrer';}
    const [label,tone]=OFFER[o.state]||['État non reconnu',''],state=cell(6,label);state.className='v44-business-status '+tone;if(o.reason)state.title=o.reason;
    const action=cell(7);if(!canWrite||!s.is_active)continue;
    if(local&&market){
     if(o.state==='TO_CONFIRM')btn('Confirmer l’offre',action,()=>confirmLocal(o,show(),back),'primary');
     else if(o.state==='TO_APPROVE')btn('Approuver',action,()=>void approveLocal(o,status,back),'primary');
     else{btn('Déclarer une réception',action,()=>receive(o,data.relais||[],show(),back),'primary');btn('Changer les conditions',action,()=>confirmLocal(o,show(),back));}
    }else if(!local&&!market&&NEXT[o.state])btn(NEXT[o.state],action,()=>void treat(o),o.state==='ORDERABLE'?'sl-btn':'primary');
   }
   async function treat(o){
    show();
    if(o.state==='TO_APPROVE'){await root.V44QualifiedOfferApproval.mount(work,o);}
    else await root.V44HumanSupplierQualification.mount(work,{actor,isAdmin,preset:{supplier_id:s.supplier_id,product_ref:o.product_ref,sku:o.sku},onQualified:()=>back('Offre confirmée. Il reste à l’approuver.')});
    btn('Fermer et actualiser la fiche',work,()=>void open(id));
   }
  }
  // Petit formulaire commun : libellés visibles, erreur dans le formulaire, un seul envoi à la fois.
  function sheet(parent,title,intro,submitLabel,onSubmit){
   const form=el('form',null,parent,'panel v44-qualification-form');form.noValidate=true;el('h2',title,form);if(intro)el('p',intro,form,'muted');
   const status=el('p',null,form);status.setAttribute('role','status');
   const field=(label,name,{type='text',value='',options=null,multiple=false}={})=>{const l=el('label',null,form,'v44-qualification-field');el('span',label,l);const i=el(options?'select':type==='area'?'textarea':'input',null,l);i.name=name;
    if(options)for(const [v,t] of options)el('option',t,i).value=v;else if(type!=='area')i.type=type;if(type==='number'){i.min='0';i.step='any';}if(type==='area')i.rows=4;if(multiple)i.multiple=true;if(type!=='file')i.value=value??'';return i;};
   const end=()=>{const row=el('div',null,form,'sl-row sl-wrap');el('button',submitLabel,row,'primary').type='submit';btn('Annuler',row,()=>form.remove());};
   form.addEventListener('submit',async ev=>{ev.preventDefault();try{await onSubmit(form.elements,status);}catch(e){status.textContent=e.message;}});
   return {form,field,end,status};
  }
  function chooseWay(s,parent,back){
   const box=el('section',null,parent,'panel');el('h2','Ajouter un produit',box);const row=el('div',null,box,'v44-ways');
   const way=(title,text,fn)=>{const b=btn(null,row,()=>{parent.replaceChildren();fn();},'v44-way');el('strong',title,b);el('span',text,b);};
   way('Rattacher','Le produit existe déjà chez Komerce.',()=>attach(s,parent,back));
   if(!market&&isAdmin)way('Créer','Vous avez toutes les informations et les photos.',()=>createProduct(s,parent,back));
   if(!market||s.editable)way(market?'Proposer':'Importer',market?'Le produit n’existe pas encore. La Direction approuve sa fiche.':'Une liste brute à nettoyer en Raffinerie.',()=>importLines(s,parent,back));
  }
  function attach(s,parent,back){
   const box=el('section',null,parent,'panel');el('h2','Rattacher un produit existant',box);
   const l=el('label',null,box,'v44-qualification-field');el('span','Nom, référence ou SKU',l);const q=el('input',null,l);q.type='search';
   const status=el('p','Saisissez au moins 2 caractères.',box),results=el('div',null,box);status.setAttribute('role','status');let n=0;
   q.addEventListener('input',()=>{const turn=++n;setTimeout(async()=>{if(turn!==n)return;results.replaceChildren();if(q.value.trim().length<2){status.textContent='Saisissez au moins 2 caractères.';return;}
    try{const data=await read(BASE+'/supplier-products?search='+encodeURIComponent(q.value.trim()));if(turn!==n)return;
     // Circuit Hub : le rattachement porte sur le produit entier. Circuit local : sur la variante achetée.
     const rows=market?data.products:data.products.filter((r,i,all)=>all.findIndex(x=>x.product_ref===r.product_ref)===i);status.textContent=rows.length?'':'Aucun produit trouvé.';
     for(const r of rows){const line=el('div',null,results,'sl-row sl-wrap');el('strong',r.product_name+(market&&r.option_label?' · '+r.option_label:''),line);el('span',r.product_ref,line,'muted');el('div',null,line,'grow');btn('Choisir',line,()=>{results.replaceChildren();q.disabled=true;pick(r);});}
    }catch(e){status.textContent=e.message;}},300);});
   q.focus();
   function pick(r){
    const {field,end}=sheet(box,r.product_name+(market&&r.option_label?' · '+r.option_label:''),'Le prix et la preuve se saisissent ensuite, une seule fois.','Rattacher',async(f,status)=>{
     const supplier_sku=f.supplier_sku.value.trim();if(!supplier_sku)throw Error('Indiquez la référence chez le fournisseur.');
     if(await send(API+'/'+s.supplier_id+'/products',market?{sku_id:r.sku_id,supplier_sku}:{product_ref:r.product_ref,supplier_sku},status))back('Produit rattaché. Il reste à confirmer l’offre.');});
    field('Référence chez le fournisseur','supplier_sku').focus();end();
   }
  }
  function importLines(s,parent,back){
   const money=currencies[0],{field,end}=sheet(parent,market?'Proposer des produits':'Importer une liste','Une ligne par produit : référence ; nom ; prix ; devise. Le fournisseur reste attaché à chaque ligne.',market?'Envoyer à la Direction':'Envoyer en Raffinerie',async(f,status)=>{
    const done=await send(API+'/'+s.supplier_id+'/imports',{items:parseLines(f.lines.value,money)},status);if(done)back(done.accepted+' produit(s) envoyé(s) en Raffinerie.');});
   field('Produits','lines',{type:'area'}).placeholder='SAC-01 ; Sac tissé grand modèle ; 4000 ; '+money;end();
  }
  async function createProduct(s,parent,back){
   let pairs=[];try{const res=await win.fetch('/api/categories',{credentials:'same-origin'});pairs=categoryPairs(await res.json());}catch{}
   const {form,field,end}=sheet(parent,'Créer un produit complet','Complet, il part directement à l’approbation. Sinon il reste en Raffinerie avec son fournisseur.','Créer le produit',async(f,status)=>{
    if(busy)return;const data=new win.FormData(form),[category,subcategory]=String(f.pair.value).split('|');data.delete('pair');data.set('category',category||'');data.set('subcategory',subcategory||'');
    busy=true;status.textContent='Création en cours…';
    try{const res=await win.fetch(API+'/'+s.supplier_id+'/new-product',{method:'POST',credentials:'same-origin',headers:{'X-Sourcing-Actor':actor,Accept:'application/json'},body:data});
     const out=await res.json().catch(()=>null);if(!res.ok)throw Error(out?.error||'Création refusée ('+res.status+').');
     back(out.result.status==='TO_APPROVE'?'Produit '+out.result.product_ref+' créé et rattaché. Il attend l’approbation du Catalogue.':'Produit gardé en Raffinerie : '+out.result.reason);
    }finally{busy=false;}});
   field('Nom','name');field('Catégorie','pair',{options:[['','Choisir…'],...pairs]});field('Description (20 caractères au moins)','description',{type:'area'});
   field('Référence chez le fournisseur','reference');field('Variantes, séparées par des virgules (facultatif)','variants');field('Poids (g)','weight_g',{type:'number'});
   field('Prix d’achat par pièce','price',{type:'number'});field('Devise','currency',{options:currencies.map(c=>[c,c]),value:currencies[0]});field('Quantité disponible par variante','stock',{type:'number'});
   const photos=field('Photos (5 au maximum)','photos',{type:'file',multiple:true});photos.accept='image/jpeg,image/png,image/webp';end();
  }
  function confirmLocal(o,parent,back){
   const {field,end}=sheet(parent,'Confirmer l’offre · '+o.product_name+(o.option_label?' · '+o.option_label:''),o.state==='ORDERABLE'?'De nouvelles conditions demandent une nouvelle approbation.':null,'Confirmer',async(f,status)=>{
    if(!(Number(f.unit_price.value)>0))throw Error('Indiquez un prix supérieur à 0.');if(f.quantity.value.trim()==='')throw Error('Indiquez la quantité disponible.');if(!f.proof.value.trim())throw Error('Indiquez la facture, le bon ou le devis.');
    if(await send(BASE+'/supplier-offers/'+o.local_offer_id+'/confirm',{unit_price:Number(f.unit_price.value),currency:f.currency.value,quantity_available:Number(f.quantity.value),proof_ref:f.proof.value.trim()},status))back('Offre confirmée. Il reste à l’approuver.');});
   field('Prix d’achat par pièce','unit_price',{type:'number',value:o.price}).focus();field('Devise','currency',{options:currencies.map(c=>[c,c]),value:o.currency||currencies[0]});
   field('Quantité disponible','quantity',{type:'number',value:o.stock_available}).step='1';field('Facture, bon ou devis','proof',{value:o.proof_ref});end();
  }
  async function approveLocal(o,status,back){
   if(win.confirm('Approuver '+o.product_name+(o.option_label?' · '+o.option_label:'')+' à '+money(o)+' ?')&&await send(BASE+'/supplier-offers/'+o.local_offer_id+'/approve',null,status))back('Offre approuvée. Vous pouvez déclarer la réception.');
  }
  function receive(o,relais,parent,back){
   // Une clé par formulaire : renvoyer après une coupure ne compte jamais deux fois la même réception.
   const key='rec-'+win.crypto.randomUUID();
   const {field,end}=sheet(parent,'Réception · '+o.product_name+(o.option_label?' · '+o.option_label:''),o.product_active?'Comptez les pièces reçues au relais.':'La fiche de ce produit n’est pas encore approuvée : la réception sera refusée.','Enregistrer la réception',async(f,status)=>{
    const qty=Number(f.qty.value);if(!Number.isInteger(qty)||qty<=0)throw Error('Indiquez le nombre de pièces reçues.');if(!f.relais_id.value)throw Error('Choisissez le relais.');if(!f.proof.value.trim())throw Error('Indiquez la facture ou le bon de livraison.');
    if(busy)return;busy=true;status.textContent='Enregistrement…';
    try{const res=await win.fetch('/api/markets/'+encodeURIComponent(market)+'/local-stock/receipts',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json','Idempotency-Key':key},
      body:JSON.stringify({product_id:o.product_id,sku_id:o.sku_id,relais_id:f.relais_id.value,qty_received:qty,proof_ref:f.proof.value.trim(),local_offer_id:o.local_offer_id})});
     const out=await res.json().catch(()=>null);if(!res.ok)throw Error(out?.error||'Réception refusée ('+res.status+').');back('Réception enregistrée : '+qty+' pièce(s) ajoutée(s) au stock local.');
    }finally{busy=false;}});
   field('Pièces reçues','qty',{type:'number'}).step='1';field('Relais','relais_id',{options:[['','Choisir…'],...relais.map(r=>[r.id,r.name])]});field('Facture ou bon de livraison','proof',{value:o.proof_ref});end();
  }
  function localMarkets(s,available,parent,status){
   const box=el('fieldset',null,parent,'v44-supplier-markets');el('legend','Vente locale autorisée dans',box);
   const checks=available.map(code=>{const l=el('label',null,box,'v44-source-filter'),i=el('input',null,l);i.type='checkbox';i.value=code;i.checked=s.local_markets.includes(code);el('span',COUNTRY[code]||code,l);return i;});
   btn('Enregistrer les pays',box,async()=>{if(await send(API+'/'+s.supplier_id+'/markets',{markets:checks.filter(i=>i.checked).map(i=>i.value)},status)&&host.isConnected)void open(s.supplier_id,'Pays enregistrés. Les responsables concernés voient ce fournisseur.');});
  }
  await list();
 }
 const api={filterSuppliers,parseLines,categoryPairs,mount,OFFER,NEXT};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44SuppliersCockpit=api;
})(typeof window!=='undefined'?window:globalThis);
