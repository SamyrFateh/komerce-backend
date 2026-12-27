(function(root){
 'use strict';
 // « À valider » : une fiche simple à la fois, un geste. Le prix reste la décision de chaque responsable de marché.
 const API='/api/admin/workspaces/catalog',PRICE='/api/admin/workspaces/pricing/market/';
 const TABS=[['todo','À valider'],['done','Validés'],['rejected','Écartés']];
 const FACT_MAX=3;
 const STATUS={REAL:'Réel',ESTIMATED:'Estimé',COMPUTED:'Calculé',MISSING:'Manquant',NOT_NEEDED:'Non nécessaire'};
 const amountOf=text=>{const n=Number(String(text||'').replace(/[\s\u202f\u00a0]/g,'').replace(',','.'));return n>0?n:null;};
 // Outils communs aux deux fiches : Direction et responsable de marché.
 function kit(host,win){
  const doc=host.ownerDocument;host.dataset.v44ToValidate='';
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const btn=(text,parent,fn,cls)=>{const n=el('button',text,parent,cls);n.type='button';n.addEventListener('click',fn);return n;};
  const icon=(d,parent)=>{const s=doc.createElementNS('http://www.w3.org/2000/svg','svg'),p=doc.createElementNS('http://www.w3.org/2000/svg','path');
   s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');p.setAttribute('d',d||'');s.append(p);parent.append(s);};
  const call=async(url,body,method)=>{
   const res=await win.fetch(url,{method:method||(body?'POST':'GET'),credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json',Accept:'application/json'}:{Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   const out=await res.json().catch(()=>null);
   if(!res.ok)throw Object.assign(Error(out?.error||'Action refusée ('+res.status+').'),{status:res.status});
   return out;
  };
  return {el,btn,icon,call};
 }
 /**
  * Nouvelle fiche, la même pour la Direction et le responsable : seulement ce que la personne est seule à savoir.
  * Référence, codes SKU, langue, description, douane et poids sont remplis ou laissés inconnus par le serveur.
  */
 function drawNewSheet(body,{el,btn,icon,call,win,form,base,local,submitUrl,say,onDone}){
  body.replaceChildren();const card=el('form',null,body,'tv-card'),left=el('section',null,card,'tv-photos'),right=el('section',null,card,'tv-sheet');card.noValidate=true;
  // Les fichiers s'ajoutent en plusieurs fois et se retirent un par un.
  const picker=(parent,title,name,max)=>{
   const files=[],drop=el('label',null,parent,'tv-drop'),file=el('input',null,drop),hint=el('strong',title,drop),shown=el('div',null,parent,'tv-grid');
   file.type='file';file.accept='image/jpeg,image/png,image/webp';file.multiple=true;file.dataset.files=name;file.setAttribute('aria-label',title);
   const paint=()=>{shown.replaceChildren();hint.textContent=files.length?title+' · '+files.length+' sur '+max:title;files.forEach((f,i)=>{const b=btn(null,shown,()=>{files.splice(i,1);paint();}),img=el('img',null,b);img.alt='';img.src=win.URL.createObjectURL(f);el('span','Retirer',b);b.setAttribute('aria-label','Retirer '+f.name);});};
   file.addEventListener('change',()=>{for(const f of file.files)if(files.length<max&&!files.some(x=>x.name===f.name&&x.size===f.size))files.push(f);file.value='';paint();});
   return files;
  };
  const photos=picker(left,'Ajouter des photos','photos',5);
  const field=(parent,label,name,more={})=>{const l=el('label',label,parent),i=el(more.options?'select':'input',null,l);i.name=name;if(more.options)for(const [v,t] of more.options)el('option',t,i).value=v;if(more.number)i.inputMode='decimal';if(more.max)i.maxLength=more.max;if(more.hint)i.placeholder=more.hint;return i;};
  const name=field(right,'Nom pour le client','name',{max:40,hint:'ex. : Panier tressé'}),drawn=el('div',null,right,'tv-facts');drawn.hidden=true;
  const shelfLabel=el('label','Rayon',right),shelf=el('select',null,shelfLabel),shelfNote=el('span','',right,'tv-note');shelf.name='shelf';shelfNote.hidden=true;el('option','Choisir…',shelf).value='';const groups={};let chosen=false,turn=0,timer=null;
  for(const x of form.shelves){const g=groups[x.category]||(groups[x.category]=Object.assign(el('optgroup',null,shelf),{label:x.category_label}));el('option',x.label,g).value=x.category+'|'+x.subcategory;}
  shelf.addEventListener('change',()=>{chosen=true;shelfNote.hidden=true;});
  name.addEventListener('input',()=>{win.clearTimeout(timer);timer=win.setTimeout(async()=>{
   const mine=++turn,out=name.value.trim().length<3?null:await call(base+'/suggest?name='+encodeURIComponent(name.value.trim())).catch(()=>null);if(mine!==turn)return;
   drawn.replaceChildren();drawn.hidden=!out?.facts?.length;for(const f of out?.facts||[]){const n=el('div',null,drawn);icon(f.icon,n);el('span',f.label,n);}
   if(!chosen){shelf.value=out?.shelf?out.shelf.category+'|'+out.shelf.subcategory:'';if(shelf.selectedIndex<0)shelf.value='';shelfNote.hidden=!shelf.value;shelfNote.textContent=shelf.value?'Rayon proposé par Komerce ('+out.shelf.origin+'). Changez-le s’il est faux.':'';}
  },400);});
  // Prix et quantités
  const two=el('div',null,right,'tv-two'),buy=field(two,form.currencies.length===1?'Prix d’achat, une pièce ('+form.currencies[0]+')':'Prix d’achat, une pièce','price',{number:true}),
   money=form.currencies.length>1?field(two,'Monnaie','currency',{options:form.currencies.map(c=>[c,c])}):null,count=field(two,'Nombre de pièces achetées','quantity',{number:true});
  const list=el('div',null,right,'tv-variants'),variants=[];
  const sync=()=>{count.parentNode.hidden=variants.length>0;more.textContent=variants.length?'+ Une autre variante':'+ Plusieurs tailles ou couleurs';};
  const more=btn('',right,()=>{const row=el('div',null,list,'tv-two'),label=field(row,'Taille ou couleur','',{max:40,hint:'ex. : Rouge'}),pieces=field(row,'Pièces','',{number:true}),item={label,pieces};label.removeAttribute('name');pieces.removeAttribute('name');
   btn('Retirer',row,()=>{variants.splice(variants.indexOf(item),1);row.remove();sync();});variants.push(item);sync();label.focus();},'tv-link');sync();
  // Vendeur : registre unique, création sur place
  const seller=form.suppliers.length?field(right,'Acheté à','supplier_id',{options:[...form.suppliers.map(x=>[x.id,x.name]),['','+ Nouveau vendeur…']]}):null;
  const fresh=el('div',null,right,'tv-two'),vendor=field(fresh,'Nom du vendeur','supplier_name',{max:120}),phone=field(fresh,'Téléphone (facultatif)','supplier_phone',{max:40});phone.type='tel';
  const swap=()=>{fresh.hidden=Boolean(seller&&seller.value);};if(seller)seller.addEventListener('change',swap);swap();
  const ref=field(right,'Facture ou reçu : numéro, ou photo ci-dessous','proof',{max:200});const proofs=picker(right,'Ajouter une photo de facture ou de reçu','proofs',5);
  if(!local)field(right,'Poids d’une pièce en grammes (seulement si vous le connaissez)','weight_g',{number:true});
  el('span','Komerce remplit seul la référence, les codes SKU et la description. Il ne devine jamais un poids ni une douane.',right,'tv-note');
  const actions=el('div',null,right,'tv-actions'),send=el('button',local?'Envoyer à la Direction':'Créer la fiche',actions,'is-primary');send.type='submit';
  card.addEventListener('submit',async event=>{
   event.preventDefault();if(send.disabled)return;send.disabled=true;say('Envoi…');
   try{
    const [category,subcategory]=shelf.value.split('|'),out=new win.FormData(),put=(k,v)=>{if(v!==''&&v!=null)out.set(k,String(v));};
    put('name',name.value.trim());put('category',category);put('subcategory',subcategory);put('price',amountOf(buy.value));put('currency',money?.value);put('proof',ref.value.trim());
    if(variants.length)put('variants',JSON.stringify(variants.map(v=>({label:v.label.value.trim(),quantity:v.pieces.value.trim()===''?null:Number(v.pieces.value)}))));else put('quantity',amountOf(count.value));
    if(seller&&seller.value)put('supplier_id',seller.value);else{put('supplier_name',vendor.value.trim());put('supplier_phone',phone.value.trim());}
    const weight=card.elements.weight_g;if(weight)put('weight_g',amountOf(weight.value));
    for(const f of photos)out.append('photos',f);for(const f of proofs)out.append('proofs',f);
    const res=await win.fetch(submitUrl,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},body:out}),answer=await res.json().catch(()=>null);
    if(!res.ok)throw Error(answer?.error||'Envoi refusé ('+res.status+').');
    await onDone(answer.result);
   }catch(error){say(error.message,true);send.disabled=false;}
  });
 }
 async function mount(host,{win=root,onCatalogue=()=>{}}={}){
  const {el,btn,icon,call}=kit(host,win);
  let tab='todo',queue=null,form=null,skipped=[],revision=0,first=null;
  const say=(text,bad=false)=>{status.classList.toggle('is-error',bad);status.textContent=text;};
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),body=el('div',null,host);
  status.setAttribute('role','status');
  function drawBar(){
   bar.replaceChildren();el('h2','Produits',bar);const group=el('div',null,bar,'tv-tabs');
   for(const [key,label] of TABS){const b=btn(label+' · '+(queue?.counts?.[key]??'…'),group,()=>{tab=key;status.textContent='';void load();});b.setAttribute('aria-pressed',String(tab===key));}
   if(form)btn('+ Produit',group,()=>{++revision;tab='new';onCatalogue(false);drawBar();say('');
    drawNewSheet(body,{el,btn,icon,call,win,form,base:API+'/product-sheet',local:false,submitUrl:API+'/product-sheet',say,onDone:async out=>{first=out.product_ref||null;form=await call(API+'/product-sheet/form').catch(()=>form);tab='todo';await load();
     say(out.status==='TO_APPROVE'?'Fiche créée. Vérifiez et validez.':'Produit gardé au Sourcing : '+out.reason);}});}).setAttribute('aria-pressed',String(tab==='new'));
   btn('Catalogue complet',group,()=>{tab='catalogue';drawBar();body.replaceChildren();status.textContent='';onCatalogue(true);}).setAttribute('aria-pressed',String(tab==='catalogue'));
  }
  async function load(){
   const mine=++revision;onCatalogue(false);drawBar();body.replaceChildren(el('p','Chargement…'));
   try{queue=await call(API+'/to-validate?view='+tab);}catch(error){if(mine!==revision)return false;body.replaceChildren(el('p',error.message));return false;}
   if(mine!==revision)return false;drawBar();
   if(tab!=='todo'){list();return true;}
   const next=queue.items.find(i=>i.product_ref===first)||queue.items.find(i=>!skipped.includes(i.product_ref));first=null;
   if(next)await open(next.product_ref,mine);else empty();
   return true;
  }
  function empty(){
   body.replaceChildren();const box=el('div',null,body,'tv-card tv-empty');el('strong',queue.items.length?'Les autres sont gardés pour plus tard':'Tout est traité',box);
   if(queue.items.length)btn('Les reprendre',box,()=>{skipped=[];void load();});
  }
  function list(){
   body.replaceChildren();if(!queue.items.length){el('p','Rien ici pour le moment.',body);return;}
   const grid=el('div',null,body,'tv-list');
   for(const item of queue.items){const card=el('div',null,grid,'tv-item');if(item.image_url){const img=el('img',null,card);img.src=item.image_url;img.alt='';img.loading='lazy';}
    el('strong',item.name,card);if(tab==='done')el('span',item.markets.length?'En vente : '+item.markets.join(', '):'En attente du prix des marchés',card,item.markets.length?'':'is-warning');}
  }
  async function open(ref,mine){
   let p;try{p=await call(API+'/to-validate/'+encodeURIComponent(ref));}catch(error){if(mine===revision)body.replaceChildren(el('p',error.message));return;}
   if(mine===revision)draw(p);
  }
  function draw(p){
   body.replaceChildren();const card=el('div',null,body,'tv-card'),left=el('section',null,card,'tv-photos'),right=el('section',null,card,'tv-sheet');
   const removed=new Set(p.photos.filter(f=>f.text).map(f=>f.id));let facts=p.facts.slice(0,FACT_MAX),busy=false;
   // Photos
   const head=el('div',null,left,'tv-head');el('h3','Photos',head);const count=el('span','',head),grid=el('div',null,left,'tv-grid');
   const recount=()=>{const kept=p.photos.length-removed.size;count.textContent=kept+' gardée'+(kept>1?'s':'')+' sur '+p.photos.length;};
   p.photos.forEach((f,i)=>{const b=btn(null,grid,()=>{if(removed.has(f.id))removed.delete(f.id);else removed.add(f.id);paint();}),img=el('img',null,b),tag=el('span','',b);img.src=f.url;img.alt='';
    const paint=()=>{const out=removed.has(f.id);b.classList.toggle('is-out',out);b.setAttribute('aria-pressed',String(!out));b.setAttribute('aria-label','Photo '+(i+1)+(out?', retirée. Remettre':', gardée. Retirer'));tag.textContent=out?(f.text?'Texte vu · retirée':'Retirée'):'Gardée';recount();};paint();});
   if(!p.photos.length)el('p','Aucune photo.',left);recount();
   el('p','Touchez une photo pour la retirer ou la remettre. Retirez celles qui portent du texte étranger ou une marque.',left,'tv-note');
   // Nom
   const nameLabel=el('label','Nom pour le client',right),name=el('input',null,nameLabel);name.value=p.name;name.maxLength=40;name.name='name';
   if(p.source_title!==p.name)el('span','Chez le fournisseur : '+p.source_title,right,'tv-note');
   if(!p.sure)el('p',p.name?'Nom à vérifier : le titre du fournisseur est ambigu.':'Aucun nom trouvé : écrivez-le en deux ou trois mots.',right,'tv-alert');
   const learn=el('div',null,right,'tv-learn');learn.hidden=true;el('label','Retenir ce nom quand le fournisseur écrit',learn).htmlFor='tv-learn';
   const term=el('input',null,learn);term.id='tv-learn';term.placeholder='facultatif, ex. : watch box';
   name.addEventListener('input',()=>{learn.hidden=p.already_french||name.value.trim()===p.name||!name.value.trim();});
   // Dessins
   el('h3','Ce que le client comprend en images',right);const drawn=el('div',null,right,'tv-facts');
   const paintFacts=()=>{drawn.replaceChildren();
    facts.forEach(f=>{const b=btn(null,drawn,()=>{facts=facts.filter(x=>x!==f);paintFacts();});icon(f.icon,b);el('span',f.label,b);b.setAttribute('aria-label',f.label+'. Retirer');});
    if(facts.length<FACT_MAX){const box=el('div',null,drawn,'tv-add'),pick=el('select',null,box);pick.setAttribute('aria-label','Ajouter un dessin');el('option','+ Ajouter un dessin',pick).value='';
     p.fact_options.filter(o=>!facts.some(f=>f.key===o.key)).sort((a,b)=>a.label.localeCompare(b.label,'fr')).forEach(o=>{el('option',o.label,pick).value=o.key;});
     pick.addEventListener('change',()=>{const o=p.fact_options.find(x=>x.key===pick.value);if(o){facts=[...facts,o];paintFacts();}});}};
   paintFacts();
   // Rayon, fournisseur, choix
   const rows=el('dl',null,right,'tv-rows'),row=label=>{const r=el('div',null,rows);el('dt',label,r);return el('dd',null,r);};
   const shelf=el('select',null,row('Rayon'));shelf.name='shelf';shelf.setAttribute('aria-label','Rayon');el('option','Choisir…',shelf).value='';
   for(const c of p.categories){const g=el('optgroup',null,shelf);g.label=c.label;for(const s of c.subcategories)el('option',s.label,g).value=c.key+'|'+s.key;}
   shelf.value=p.category&&p.subcategory?p.category+'|'+p.subcategory:'';if(shelf.selectedIndex<0)shelf.value='';if(p.shelf_origin)el('small','proposé : '+p.shelf_origin,shelf.parentNode);
   let customs=null;if(p.customs){customs=el('select',null,row('Douane'));customs.setAttribute('aria-label','Catégorie de douane');el('option','Choisir…',customs).value='';for(const c of p.customs.options)el('option',c.label,customs).value=c.key;customs.value=p.customs.value;if(customs.selectedIndex<0)customs.value='';}
   el('span',(p.supplier.name||'Inconnu')+(p.supplier.automatic?', rattaché seul':p.supplier.linked?'':' · à rattacher'),row('Fournisseur'));
   el('span',p.choices.length?p.choices.map(c=>c.axis+' : '+c.values.slice(0,6).join(', ')+(c.values.length>6?'…':'')).join(' · '):'Modèle unique',row('Choix'));
   // Tout ce que Komerce a rempli : visible, avec son origine, jamais demandé.
   const auto=el('details',null,right,'tv-auto'),gaps=p.technical.filter(t=>t.status==='MISSING').map(t=>t.label.toLowerCase());
   el('summary','Données techniques'+(gaps.length?' · inconnu : '+gaps.join(', '):' · complètes'),auto);const autoRows=el('dl',null,auto,'tv-rows');
   for(const t of p.technical){const r=el('div',null,autoRows);el('dt',t.label,r);const d=el('dd',t.value||(t.status==='NOT_NEEDED'?'Sans objet':'Inconnu'),r,t.status==='MISSING'?'is-warning':'');el('small',STATUS[t.status]+(t.origin?' · '+t.origin:''),d);}
   if(p.proofs){const files=p.proofs.files||[],r=el('div',null,autoRows);el('dt','Justificatifs',r);const d=el('dd',p.proofs.reference||'',r);files.forEach((f,n)=>{const a=el('a',(n||p.proofs.reference?' ':'')+'Pièce '+(n+1),d);a.href=f.url;a.target='_blank';a.rel='noopener noreferrer';});}
   if(p.checks.length){const box=el('div',null,right,'tv-alert');el('strong','À vérifier',box);const ul=el('ul',null,box);p.checks.forEach(c=>el('li',c,ul));}
   if(p.only_market)el('p','Produit local, vendu seulement dans ce pays : '+p.only_market+'. ',right,'tv-note');
   // Prix : un conseil. Chaque responsable décide du sien sur son marché.
   {el('h3',p.only_market?'Prix conseillé':'Prix conseillés aux marchés',right);const prices=el('div',null,right,'tv-prices');
   for(const m of p.prices){const box=el('div',null,prices);el('span',m.name,box);el('strong',m.amount==null?'À calculer':money(m.amount,m.currency),box);}
   el('span','Chaque responsable garde ou change ce prix, puis met en vente dans son pays.',right,'tv-note');}
   if(p.blockers.length)el('p','Pas encore vendable : '+p.blockers.join(' ; ')+'.',right,'tv-alert');
   const okLabel=el('label',null,right,'tv-confirm'),ok=el('input',null,okLabel);ok.type='checkbox';el('span','Les photos gardées montrent bien ce produit, sans texte étranger',okLabel);
   const actions=el('div',null,right,'tv-actions');
   const run=async work=>{if(busy)return;busy=true;for(const b of actions.children)b.disabled=true;try{await work();}catch(error){status.textContent=error.message;status.classList.add('is-error');}finally{busy=false;for(const b of actions.children)b.disabled=false;}};
   const valid=btn('Valider la fiche',actions,()=>run(async()=>{
    const [category,subcategory]=shelf.value.split('|');
    if(!ok.checked)throw Error('Cochez la vérification des photos.');
    say('Validation…');
    await call(API+'/to-validate/'+encodeURIComponent(p.product_ref)+'/validate',{name:name.value,facts:facts.map(f=>f.key),category,subcategory,removed_photos:[...removed],photos_without_text:true,...(customs?{customs_category:customs.value}:{}),...(!learn.hidden&&term.value.trim()?{learn_term:term.value.trim()}:{})});
    const text=name.value.trim()+' : validé. Les responsables de marché peuvent décider de leur prix.';
    await load();say(text);
   }),'is-primary');
   valid.disabled=false;
   btn('Plus tard',actions,()=>{skipped.push(p.product_ref);say('Gardé pour plus tard.');void load();});
   btn('Écarter',actions,()=>run(async()=>{if(!win.confirm('Écarter « '+(name.value.trim()||p.source_title)+' » ?'))return;
    await call(API+'/approval/'+encodeURIComponent(p.product_ref)+'/reject',{reason:'Écarté sur la fiche À valider'});await load();say('Produit écarté.');}),'is-danger');
  }
  form=await call(API+'/product-sheet/form').catch(()=>null);
  const ready=await load();
  if(ready&&!queue.items.length&&tab==='todo'){tab='catalogue';drawBar();body.replaceChildren();onCatalogue(true);}
  return ready;
 }
 const money=(value,currency)=>Number(value).toLocaleString('fr-FR',{maximumFractionDigits:currency==='EUR'?2:0})+' '+currency;
 /** L'essentiel pour décider : ce qu'il reste, et si le prix est trop bas. Tous les chiffres viennent du serveur. */
 function verdict(v){
  if(v.below_variable)return {tone:'is-bad',text:v.variable_cost_local==null?'Coût inconnu : la vente est bloquée.':'À perte : ce produit vous coûte '+money(v.variable_cost_local,v.currency)+'.'};
  const left='Il vous reste '+money(v.contribution_local,v.currency)+' par pièce.';
  if(v.requires_market_gate)return {tone:'is-low',text:left+' Prix risqué : restez au-dessus de '+money(v.minimum_safe_price_local,v.currency)+'.'};
  return {tone:'is-good',text:left};
 }
 // Responsable de marché : la fiche est déjà faite. Un prix, puis publier ; ou pas dans son pays.
 async function mountMarket(host,{market,win=root,onCatalogue=()=>{}}={}){
  const {el,btn,icon,call}=kit(host,win),MARKET='/api/market-delegation/markets/'+encodeURIComponent(market)+'/catalog/exposure';
  const LOCAL='/api/market-delegation/markets/'+encodeURIComponent(market)+'/local-products';
  let data=null,form=null,skipped=[],full=false,revision=0;
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),body=el('div',null,host);status.setAttribute('role','status');
  const say=(text,bad=false)=>{status.classList.toggle('is-error',bad);status.textContent=text;};
  function drawBar(){
   bar.replaceChildren();el('h2','Nouveaux produits',bar);const group=el('div',null,bar,'tv-tabs');
   btn('À publier · '+(data?.pagination?.total??'…'),group,()=>{full=false;say('');void load();}).setAttribute('aria-pressed',String(full===false));
   if(form)btn('+ Produit local',group,()=>{++revision;full=null;onCatalogue(false);drawBar();say('');newSheet();}).setAttribute('aria-pressed',String(full===null));
   btn('Catalogue complet',group,()=>{full=true;drawBar();body.replaceChildren();say('');onCatalogue(true);}).setAttribute('aria-pressed',String(full));
  }
  async function load(){
   const mine=++revision;onCatalogue(false);drawBar();
   try{const out=await call(MARKET+'?price_state=undecided');if(mine!==revision)return false;data=out.ready_to_sell;}
   catch(error){if(mine===revision)body.replaceChildren(el('p',error.message));return false;}
   drawBar();const item=data.items.find(i=>!skipped.includes(i.product_id));if(item)draw(item);else empty();return true;
  }
  function empty(){
   body.replaceChildren();const box=el('div',null,body,'tv-card tv-empty');el('strong',data.items.length?'Les autres sont gardés pour plus tard':'Tout est publié',box);
   if(data.items.length)btn('Les reprendre',box,()=>{skipped=[];void load();});
  }
  function draw(item){
   body.replaceChildren();const card=el('div',null,body,'tv-card'),left=el('section',null,card,'tv-photos'),right=el('section',null,card,'tv-sheet'),currency=item.proposed_price.currency;
   if(item.image_url){const img=el('img',null,left,'tv-photo');img.src=item.image_url;img.alt='';}else el('p','Aucune photo.',left);
   el('strong',item.product_name,right,'tv-name');if(item.description)el('p',item.description,right,'tv-note');
   const stock=el('p','Disponible chez le fournisseur : '+Number(item.stock||0).toLocaleString('fr-FR')+' pièces',right,'tv-note'),pieces=el('div',null,right,'tv-pieces');pieces.hidden=true;
   const label=el('label','Votre prix en '+currency,right),price=el('input',null,label);price.name='price';price.inputMode='decimal';
   const advised=item.proposed_price.amount==null?null:currency==='EUR'?Math.ceil(item.proposed_price.amount*100)/100:Math.ceil(item.proposed_price.amount);
   price.value=advised==null?'':advised.toLocaleString('fr-FR');
   el('span',advised==null?'Pas de prix conseillé pour ce produit.':'Prix conseillé : '+money(advised,currency),right,'tv-note');
   const answer=el('p','',right,'tv-verdict');answer.setAttribute('role','status');
   const rival=el('span','',right,'tv-note');rival.hidden=true;
   const actions=el('div',null,right,'tv-actions'),base=PRICE+encodeURIComponent(market)+'/products/'+encodeURIComponent(item.product_ref)+'/local-price';
   let checked=null,busy=false,held=false,turn=0,timer=null;
   const run=async work=>{if(busy)return;busy=true;for(const b of actions.children)b.disabled=true;try{await work();}catch(error){say(error.message,true);}finally{busy=false;for(const b of actions.children)b.disabled=false;publish.disabled=!checked||held;}};
   const publish=btn('Publier',actions,()=>run(async()=>{
    const reason='Prix décidé par le responsable du marché';
    await call(base,{amount:checked,reason});await call(base+'/activate',{reason});
    const text=item.product_name+' : en vente à '+money(checked,currency)+'.';await load();say(text);
   }),'is-primary');
   btn('Plus tard',actions,()=>{skipped.push(item.product_id);say('Gardé pour plus tard.');void load();});
   btn('Pas dans mon pays',actions,()=>run(async()=>{if(!win.confirm('Ne pas vendre « '+item.product_name+' » dans votre pays ?'))return;
    await call(MARKET+'/'+encodeURIComponent(item.product_id),{commercial_exposure:'DISABLED'},'PUT');await load();say(item.product_name+' ne sera pas vendu dans votre pays.');}),'is-danger');
   const check=async()=>{
    const mine=++turn,amount=amountOf(price.value);checked=null;publish.disabled=true;answer.className='tv-verdict';answer.textContent=amount?'Calcul…':'Indiquez votre prix.';rival.hidden=true;if(!amount)return;
    try{const v=await call(base+'/price-preview',{amount});if(mine!==turn)return;const r=verdict(v);answer.textContent=r.text;answer.classList.add(r.tone);
     if(v.market_low&&v.market_high){rival.hidden=false;rival.textContent='Chez les autres : de '+money(v.market_low,currency)+' à '+money(v.market_high,currency)+'.';}
     if(v.can_proceed&&item.can_approve){checked=amount;publish.disabled=busy||held;}
     if(!item.can_approve)answer.textContent+=' Vous n’avez pas le droit de publier.';
    }catch(error){if(mine===turn){answer.textContent=error.message;answer.classList.add('is-bad');}}
   };
   price.addEventListener('input',()=>{checked=null;publish.disabled=true;win.clearTimeout(timer);timer=win.setTimeout(check,350);});
   // Produit local : les pièces d'abord, le prix conseillé en dépend.
   const local=async()=>{
    const out=await call(LOCAL+'/'+encodeURIComponent(item.product_id)).catch(()=>null);if(!out?.offers?.length||!card.isConnected)return;
    if(out.stock?.exposed){stock.textContent='Stock compté dans votre pays : '+out.stock.quantity+' pièces';return;}
    held=true;publish.disabled=true;stock.textContent=out.offers[0].supplier+' annonce '+out.offers.reduce((n,o)=>n+o.quantity_available,0)+' pièces. Rien n’est encore en stock : comptez-les au relais.';pieces.hidden=false;
    const counts=out.offers.map(o=>{const l=el('label','Pièces comptées'+(o.label?' · '+o.label:''),pieces),i=el('input',null,l);i.inputMode='numeric';i.value=o.quantity_available;return {o,i};});
    const relayLabel=el('label','Où sont-elles ?',pieces),relay=el('select',null,relayLabel);if(out.relais.length!==1)el('option','Choisir le relais…',relay).value='';for(const r of out.relais)el('option',r.name,relay).value=r.id;
    const key='fiche-'+win.crypto.randomUUID();
    btn('J’ai les pièces',pieces,()=>run(async()=>{
     const res=await win.fetch(LOCAL+'/'+encodeURIComponent(item.product_id)+'/receive',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json','Idempotency-Key':key},body:JSON.stringify({relais_id:relay.value,pieces:counts.map(x=>({offer_id:x.o.id,quantity:amountOf(x.i.value)||0}))})});
     const answer=await res.json().catch(()=>null);if(!res.ok)throw Error(answer?.error||'Refusé ('+res.status+').');
     const gap=answer.result.receipts.filter(x=>x.announced!==x.counted);await load();say(answer.result.quantity+' pièces comptées et enregistrées.'+(gap.length?' Écart avec l’annonce du vendeur noté.':'')+' Fixez votre prix.');
    }),'is-primary');
   };
   void local();
   if(item.decision_state.key==='BLOCKED'){price.disabled=true;publish.disabled=true;answer.textContent='Ce produit ne peut pas encore recevoir de prix.';answer.classList.add('is-bad');}else void check();
  }
  const newSheet=()=>drawNewSheet(body,{el,btn,icon,call,win,form,base:LOCAL,local:true,submitUrl:LOCAL,say,onDone:async out=>{
   form=await call(LOCAL+'/form').catch(()=>form);full=false;await load();
   say(out.status==='TO_APPROVE'?'Envoyé à la Direction. Après sa validation, le produit revient ici pour vos pièces et votre prix.':'Produit gardé au Sourcing : '+out.reason);}});
  form=await call(LOCAL+'/form').catch(()=>null);
  const ready=await load();
  if(ready&&!data.pagination.total){full=true;drawBar();body.replaceChildren();onCatalogue(true);}
  return ready;
 }
 const api={mount,mountMarket,amountOf,verdict};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44ToValidate=api;
})(typeof window!=='undefined'?window:globalThis);
