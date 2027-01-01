/* Kits de l'Atelier : on part d'un article, on ajoute ce qui va avec, on choisit les pays. Le client ajuste tout ensuite. */
(function(root){
 'use strict';
 const API='/api/product-kits',at=id=>API+'/'+encodeURIComponent(id);
 const money=(value,currency)=>Number(value).toLocaleString('fr-FR',{maximumFractionDigits:currency==='EUR'?2:0})+' '+currency;
 /** Total des articles cochés dans un pays ; `missing` = cochés mais pas en vente là-bas. */
 function totals(items,markets){
  return markets.map(m=>{const base=items.filter(i=>i.included),sold=base.filter(i=>i.prices?.[m.code]);
   return {...m,ready:sold.length>1,sold:sold.length,missing:base.filter(i=>!i.prices?.[m.code]).map(i=>i.name),amount:sold.reduce((n,i)=>n+i.prices[m.code].amount*i.quantity,0)};});
 }
 async function mount(body,{el,btn,call,win,say}){
  let turn=0;
  const thumb=(parent,url)=>{const box=el('span',null,parent,'tv-thumb');if(url){const img=el('img',null,box);img.alt='';img.loading='lazy';img.addEventListener('error',()=>{img.remove();box.dataset.missing='';});img.src=url;}else box.dataset.missing='';};
  const priceLine=(prices,markets)=>markets.map(m=>m.name+' : '+(prices?.[m.code]?money(prices[m.code].amount,prices[m.code].currency):'pas en vente')).join(' · ');
  async function list(){
   const mine=++turn;body.replaceChildren(el('p','Chargement…'));let data;
   try{data=await call(API);}catch(error){if(mine===turn)body.replaceChildren(el('p',error.message));return false;}
   if(mine!==turn)return true;body.replaceChildren();
   const top=el('div',null,body,'tv-bar');el('p','Un kit réunit des articles déjà au catalogue. Il s’affiche dans la fiche de chacun d’eux ; le client ajoute ou enlève ce qu’il veut.',top,'tv-note');
   btn(['+ Nouveau kit','kit.creer'],top,()=>edit(null,data.markets),'is-create');
   if(!data.kits.length){el('p','Aucun kit pour le moment.',body,'tv-empty');return true;}
   const rows=el('div',null,body,'tv-compact-list');
   for(const k of data.kits){const row=btn(null,rows,()=>void open(k.id),'tv-compact-row');thumb(row,k.image_url);const id=el('span',null,row,'tv-identity');el('strong',k.name||'Sans nom',id);
    el('small',[k.kit_ref,k.items+(k.items>1?' articles':' article')].join(' · '),id);const live=k.markets.length?'En vente : '+k.markets.join(', '):'Brouillon';el('span',live,id,'tv-row-status '+(k.markets.length?'is-positive':'is-pending'));
    const meta=el('span',null,row,'tv-row-meta');el('small',k.mine?'':'par '+(k.author||'un collègue'),meta);el('span','›',row,'tv-chevron');}
   return true;
  }
  async function open(id){const mine=++turn;try{const kit=await call(at(id));if(mine===turn)edit(kit,kit.markets);}catch(error){say(error.message,true);}}
  function edit(saved,markets){
   ++turn;say('');const kit=saved?{...saved,items:saved.items.map(i=>({...i}))}:{id:win.crypto.randomUUID(),revision:0,name:'',description:'',items:[],published:[]};let dirty=false,busy=false,query=0;
   body.replaceChildren();const bar=el('div',null,body,'tv-bar');btn(['← Tous les kits','kit.retour'],bar,()=>{if(!busy&&(!dirty||win.confirm('Quitter sans enregistrer ce kit ?'))){say('');void list();}});el('strong',kit.kit_ref||'Nouveau kit',bar);
   const grid=el('div',null,body,'tv-kit'),left=el('section',null,grid),right=el('section',null,grid,'tv-kit-side');
   const startTitle=el('h3','',left),find=el('input',null,left);find.type='search';find.placeholder='Nom ou référence';const found=el('div',null,left,'tv-kit-found');
   const lines=el('div',null,left,'tv-kit-lines'),near=el('div',null,left);near.hidden=true;
   const field=(text,tag,max)=>{const label=el('label',text,right),input=el(tag,null,label);input.maxLength=max;return input;};
   const name=field('Nom du kit','input',120),text=field('Description (facultatif)','textarea',1000);name.value=kit.name;name.placeholder='Mariage';text.value=kit.description;text.rows=3;
   for(const [input,key] of [[name,'name'],[text,'description']])input.addEventListener('input',()=>{kit[key]=input.value;dirty=true;});
   const sale=el('fieldset',null,right),actions=el('div',null,right,'tv-actions'),publish=btn(['Enregistrer','kit.enregistrer'],actions,()=>void save(),'is-primary');
   if(saved)btn(['Supprimer le kit','kit.supprimer'],actions,async()=>{if(busy||!win.confirm('Supprimer définitivement ce kit ? Les articles restent au catalogue.'))return;busy=true;try{await call(at(kit.id),null,'DELETE');await list();say('Kit supprimé.');}catch(error){say(error.message,true);}finally{busy=false;}},'is-danger');
   const has=id=>kit.items.some(i=>i.product_id===id);
   function add(p){if(has(p.product_id))return;kit.items.push({product_id:p.product_id,product_ref:p.product_ref,name:p.name,image_url:p.image_url,prices:p.prices,quantity:1,included:true});dirty=true;find.value='';found.replaceChildren();say('');paint();void suggest();}
   const offer=(parent,p,note)=>{const row=el('div',null,parent,'tv-kit-offer');thumb(row,p.image_url);const id=el('span',null,row);el('strong',p.name,id);el('small',note||priceLine(p.prices,markets),id);const b=btn(has(p.product_id)?'Ajouté':'Ajouter',row,()=>add(p));b.disabled=has(p.product_id);b.setAttribute('aria-label',(has(p.product_id)?'Ajouté : ':'Ajouter ')+p.name);};
   async function search(){const mine=++query,q=find.value.trim();if(q.length<2){found.replaceChildren();return;}
    try{const out=await call(API+'/products?q='+encodeURIComponent(q));if(mine!==query)return;found.replaceChildren();if(!out.products.length)el('p','Aucun article en vente ne correspond.',found,'tv-note');for(const p of out.products.slice(0,8))offer(found,p);}
    catch(error){if(mine===query)found.replaceChildren(el('p',error.message));}}
   let timer;find.addEventListener('input',()=>{win.clearTimeout(timer);timer=win.setTimeout(search,250);});
   async function suggest(){const ids=kit.items.map(i=>i.product_id).join(',');near.replaceChildren();near.hidden=true;if(!ids)return;const out=await call(API+'/together?ids='+ids).catch(()=>null);if(ids!==kit.items.map(i=>i.product_id).join(','))return;const rest=(out?.products||[]).filter(p=>!has(p.product_id));if(!rest.length)return;near.hidden=false;near.replaceChildren();el('h3','Déjà commandés avec ces articles',near);for(const p of rest)offer(near,p,p.orders+' commandes');}
   function paint(){
    startTitle.textContent=kit.items.length?'Ajouter un article':'Partir d’un article';find.setAttribute('aria-label',startTitle.textContent);
    lines.replaceChildren();if(kit.items.length)el('h3','Dans le kit · '+kit.items.length,lines);
    for(const i of kit.items){const row=el('div',null,lines,'tv-kit-line');thumb(row,i.image_url);const id=el('div',null,row);el('strong',i.name,id);el('small',priceLine(i.prices,markets),id);
     const tools=el('div',null,row,'tv-kit-tools'),step=(d,label)=>btn(d>0?'+':'−',tools,()=>{i.quantity=Math.min(99,Math.max(1,i.quantity+d));dirty=true;paint();}).setAttribute('aria-label',label+i.name);
     step(-1,'Une unité de moins : ');el('b',String(i.quantity),tools);step(1,'Une unité de plus : ');
     const label=el('label',null,tools,'tv-kit-check'),box=el('input',null,label);box.type='checkbox';box.checked=i.included;label.append('Coché d’avance');box.setAttribute('aria-label','Coché d’avance : '+i.name);box.addEventListener('change',()=>{i.included=box.checked;dirty=true;paint();});
     btn('Enlever',tools,()=>{kit.items=kit.items.filter(x=>x!==i);dirty=true;paint();void suggest();}).setAttribute('aria-label','Enlever '+i.name);}
    sale.replaceChildren();el('legend','En vente dans',sale);
    for(const m of totals(kit.items,markets)){const label=el('label',null,sale,'tv-kit-check'),box=el('input',null,label),on=kit.published.includes(m.code);box.type='checkbox';box.checked=on;box.disabled=!m.ready&&!on;
     const copy=el('span',null,label);el('strong',m.name+(m.sold?' · '+money(m.amount,m.currency):''),copy);el('small',!m.ready?'Il faut au moins deux articles cochés et en vente dans ce pays.':m.missing.length?'Sans : '+m.missing.join(', ')+' (pas en vente ici)':'Tous les articles sont en vente',copy);
     box.addEventListener('change',()=>{kit.published=box.checked?[...kit.published,m.code]:kit.published.filter(c=>c!==m.code);dirty=true;paint();});}
    el('p','Chaque article garde son prix : le total est leur somme.',sale,'tv-note');publish.textContent=kit.published.length?'Enregistrer et mettre en vente':'Enregistrer le brouillon';
   }
   async function save(){if(busy)return;busy=true;publish.disabled=true;
    try{const out=await call(at(kit.id),{revision:kit.revision,name:kit.name,description:kit.description,published:kit.published,items:kit.items.map(({product_id,quantity,included})=>({product_id,quantity,included}))});dirty=false;await list();say(out.published.length?'Kit en vente : '+out.published.join(', ')+'.':'Brouillon enregistré.');}
    catch(error){say(error.message,true);}finally{busy=false;publish.disabled=false;}}
   paint();if(kit.items.length)void suggest();else find.focus({preventScroll:true});
  }
  return list();
 }
 const api={mount,totals};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44Kits=api;
})(typeof window!=='undefined'?window:globalThis);
