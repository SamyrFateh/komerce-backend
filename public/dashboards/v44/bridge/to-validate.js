(function(root){
 'use strict';
 // « À valider » : une fiche simple à la fois, un geste. Le prix reste la décision de chaque responsable de marché.
 const API='/api/admin/workspaces/catalog',PRICE='/api/admin/workspaces/pricing/market/';
 const TABS=[['todo','À valider'],['done','Validés'],['rejected','Écartés'],['local','Supervision locale']];
 const FACT_MAX=3;
 const STATUS={REAL:'Réel',ESTIMATED:'Estimé',COMPUTED:'Calculé',MISSING:'Manquant',NOT_NEEDED:'Non nécessaire'};
 const amountOf=text=>{const n=Number(String(text||'').replace(/[\s\u202f\u00a0]/g,'').replace(',','.'));return n>0?n:null;};
 // Outils communs aux deux fiches : Direction et responsable de marché.
 function kit(host,win){
  const doc=host.ownerDocument;host.dataset.v44ToValidate='';
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const btn=(text,parent,fn,cls)=>{const n=el('button',text,parent,cls);n.type='button';if(cls==='tv-back'){n.setAttribute('aria-label','Fermer la fiche');n.title='Fermer la fiche';}n.addEventListener('click',fn);return n;};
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
 // Read-only boutique preview: reuse the installed customer's markup and CSS, never the cart runtime.
 let boutiqueTemplate;
 // Open the existing canonical media only after an explicit human gesture. No embeds, autoplay or provider API calls.
 function safeMediaUrl(raw,win,{blob=false}={}){
  try{if(typeof raw!=='string'||!raw.trim())return null;const u=new win.URL(raw,win.location.href);return (u.protocol==='https:'||(['http:','https:'].includes(u.protocol)&&u.origin===win.location.origin)||(blob&&u.protocol==='blob:'&&u.origin===win.location.origin))&&!u.username&&!u.password?u.href:null;}catch(_){return null;}
 }
 function showMedia(parent,media,{el,btn,win}){
  const src=safeMediaUrl(media.url,win,{blob:media.kind!=='video'});if(!src)return;
  const doc=parent.ownerDocument,d=el('dialog',null,doc.body,'tv-preview-zoom tv-media-dialog'),close=btn('×',d,()=>d.close(),'tv-preview-zoom-close');
  close.setAttribute('aria-label','Fermer le média');const before=doc.activeElement;
  if(media.kind==='video'){
   const v=el('video',null,d);v.controls=true;v.preload='none';v.playsInline=true;v.src=src;
   const msg=el('p','',d,'tv-note');const a=el('a','Ouvrir la vidéo source',d);a.href=src;a.target='_blank';a.rel='noopener noreferrer';
   v.addEventListener('error',()=>{msg.textContent='Lecture intégrée indisponible pour ce format ou cette connexion.';});
   d.addEventListener('close',()=>{v.pause();v.removeAttribute('src');v.load();},{once:true});
  }else{const img=el('img',null,d);img.src=src;img.alt=media.label||'Photo produit';}
  d.addEventListener('close',()=>{d.remove();if(before?.isConnected)before.focus();},{once:true});d.addEventListener('click',e=>{if(e.target===d)d.close();});d.showModal();close.focus();
 }
 function sheetHeader(body,title,ref,close,{el,btn}){
  const dialog=el('dialog',null,body,'tv-sheet-dialog'),head=el('header',null,dialog,'tv-sheet-header'),identity=el('div',null,head);
  const label=el('strong',title,identity);label.id='tv-sheet-heading';dialog.setAttribute('aria-labelledby',label.id);if(ref)el('small',ref,identity);
  const cross=btn('×',head,close,'tv-back');dialog.addEventListener('cancel',e=>{e.preventDefault();cross.click();});
  const content=el('div',null,dialog,'tv-sheet-content'),footer=el('footer',null,dialog,'tv-sheet-footer'),notice=el('p','',footer,'tv-status');notice.setAttribute('role','status');
  return {dialog,content,footer,cross};
 }
 function focusSheet(card,win){win.requestAnimationFrame(()=>{const dialog=card.closest('.tv-sheet-dialog');if(!dialog?.isConnected)return;if(!dialog.open)dialog.showModal();dialog.querySelector('.tv-sheet-content').scrollTop=0;dialog.querySelector('.tv-back').focus({preventScroll:true});});}
 function mirrorStatus(body,status,text,bad){status.textContent=text;status.classList.toggle('is-error',bad);const n=body.querySelector('.tv-sheet-dialog .tv-status');if(n){n.textContent=text;n.classList.toggle('is-error',bad);}}
 // Same source of truth as the real boutique, never translate SKU keys/values sent to business services.
 let optionDisplayPromise;
 function optionLabels(win){if(!optionDisplayPromise)optionDisplayPromise=import('/boutique/js/modal-option-display.js').catch(()=>{optionDisplayPromise=null;return null;});return optionDisplayPromise;}
 function formatChoices(choices,formatter){
  return (choices||[]).map(c=>{const axis={key:c.axis,values:(c.values||[]).map(value=>({value}))};return {axis:formatter?formatter.displayAxisLabel(axis):c.axis,values:(c.values||[]).map(v=>formatter?formatter.displayOption(axis,v):v)};});
 }
 function photoStatus(f){
  if(f.staged)return 'Nouvelle · privée';
  if(f.text)return 'Texte signalé';
  if(['NO_RELEVANT_TEXT_REVIEWED','FR_PRESENTATION_REVIEWED'].includes(f.review_state))return 'Relue';
  return 'À vérifier';
 }
 function marketGroups(prices){
  const live=[],technical=[];for(const m of prices||[]){(/^E2E(?:[ _-]|$)/i.test(String(m.name||''))?technical:live).push(m);}return {live,technical};
 }
 function mediaGallery(parent,{photos=[],video=null,removed=new Set(),onChange=()=>{},onSelect=()=>{},onCover=null,onVideo=null,readOnly=false,el,btn,win}){
  const box=el('section',null,parent,'tv-media-panel'),head=el('div',null,box,'tv-head');el('h3','Médias',head);const count=el('span','',head,'tv-note'),grid=el('div',null,box,'tv-media-grid');
  let focused=null;const cover=onCover?btn('Définir principale',head,()=>{if(focused&&!removed.has(focused)){onCover(focused);repaint();}},'tv-cover-action'):null;
  const paints=[];const repaint=()=>{if(cover)cover.disabled=!focused||removed.has(focused)||photos.find(x=>!removed.has(x.id))?.id===focused;count.textContent=photos.length?(readOnly?photos.length+' photos':(photos.length-removed.size)+' / '+photos.length+' sélectionnées · '+photos.filter(f=>!removed.has(f.id)&&photoStatus(f)==='À vérifier').length+' à vérifier'):'Aucune photo';paints.forEach(f=>f());};
  photos.forEach((f,i)=>{
   const tile=el('div',null,grid,'tv-media-tile'),thumb=btn(null,tile,()=>{if(!removed.has(f.id)){focused=f.id;onSelect(f.url);repaint();}showMedia(tile,{kind:'photo',url:f.url,label:'Photo '+(i+1)},{el,btn,win});},'tv-media-thumb');
   thumb.setAttribute('aria-label','Agrandir photo '+(i+1));const img=el('img',null,thumb);img.src=f.url;img.alt='';img.loading='lazy';
   const mark=el('small','',tile,'tv-media-cover');if(!readOnly){const st=el('small',photoStatus(f),tile,'tv-photo-state');st.classList.toggle('is-pending',photoStatus(f)!=='Relue');tile.classList.toggle('is-unreviewed',photoStatus(f)==='À vérifier');}
   const toggle=readOnly?null:btn('',tile,()=>{if(removed.has(f.id)){if(f.text){win.alert('Cette photo a un contrôle texte défavorable. Corrigez sa qualification visuelle avant de la remettre.');return;}removed.delete(f.id);}else removed.add(f.id);repaint();onChange();},'tv-media-toggle');
   paints.push(()=>{const out=removed.has(f.id),primary=photos.find(x=>!removed.has(x.id))?.id===f.id;tile.classList.toggle('is-out',out);mark.textContent=primary?'1re photo':'';mark.hidden=!primary;if(toggle){toggle.textContent=f.text?'Écartée':out?'Remettre':'Retirer';toggle.disabled=!!f.text;toggle.setAttribute('aria-label',(out?'Remettre':'Retirer')+' photo '+(i+1));toggle.setAttribute('aria-pressed',String(out));}});
  });
  const videoTile=el('div',null,grid,'tv-media-tile tv-media-video');videoTile.hidden=!video;
  function setVideo(v){
   video=v;videoTile.hidden=!video;if(!video)return;videoTile.replaceChildren();
   const play=btn(null,videoTile,()=>showMedia(videoTile,{kind:'video',url:video.url},{el,btn,win}),'tv-media-thumb');play.setAttribute('aria-label','Visionner la vidéo');
   if(video.poster_url){const poster=el('img',null,play);poster.src=video.poster_url;poster.alt='';}el('span','▶',play,'tv-video-play');
   el('small','Vidéo',videoTile,'tv-media-cover');if(onVideo){
    const select=el('select',null,videoTile,'tv-video-decision');select.setAttribute('aria-label','Décision sur la vidéo');
    for(const [v,l] of [['','Sans décision'],['APPROVED','Garder — vérifiée'],['REJECTED','Écarter']])el('option',l,select).value=v;
    select.value='';if(video.state)el('small',({APPROVED:'Validée',REJECTED:'Écartée',PENDING:'À vérifier'})[video.state]||video.state,videoTile,'tv-note');select.addEventListener('change',()=>{if(select.value==='APPROVED'&&!win.confirm('Confirmez-vous avoir regardé la vidéo et vérifié qu’elle montre bien ce produit ?'))select.value='';onVideo(select.value);});
   }else el('small',video.state==='APPROVED'?'Validée':'À vérifier',videoTile,'tv-note');
  }
  setVideo(video);repaint();
  const tiles=[...grid.children].filter(x=>!x.hidden),pageSize=16;
  if(tiles.length>pageSize){const nav=el('div',null,box,'tv-media-nav'),prev=btn('‹',nav,()=>{page--;paginate();}),counter=el('span','',nav),next=btn('›',nav,()=>{page++;paginate();});let page=0;
   const paginate=()=>{const max=Math.ceil(tiles.length/pageSize);page=Math.max(0,Math.min(max-1,page));tiles.forEach((t,i)=>{t.hidden=i<page*pageSize||i>=(page+1)*pageSize;});counter.textContent=(page+1)+' / '+max;prev.disabled=page===0;next.disabled=page===max-1;};paginate();
  }
  return {setVideo,repaint};
 }
 function previewSheet(left,read,{el,btn,win}){
  const doc=left.ownerDocument,host=el('div',null,null,'tv-preview');left.prepend(host);
  el('h3','Aperçu boutique',host);el('small','Version mobile',host,'tv-note');
  const stage=el('div',null,host,'tv-preview-stage'),notice=el('p','Chargement du gabarit…',stage,'tv-note');
  let frame=null,active=0,images=[],last='',observer=null,removal=null,formatter=null;
  const zoom=btn('Agrandir la photo',host,()=>{if(images[active])showMedia(host,{kind:'photo',url:images[active],label:read().name},{el,btn,win});},'tv-link');zoom.disabled=true;
  const resize=()=>{if(!frame?.isConnected)return;const d=frame.contentDocument,n=d?.querySelector('#k-modal');if(n)frame.style.height=Math.ceil(n.getBoundingClientRect().height+2)+'px';};
  const paint=()=>{
   if(!host.isConnected)return;
   const data=read(),next=(data.images||[]).filter(Boolean);
   if(next.join('\n')!==images.join('\n')){const old=images[active];images=next;active=Math.max(0,images.indexOf(old));last='';}
   const key=JSON.stringify([data,active]);if(key===last&&frame?.contentDocument?.querySelector('#k-modal'))return;
   zoom.disabled=!images.length;
   const d=frame?.contentDocument;if(!d?.querySelector('#k-modal'))return;
   last=key;
   const put=(id,v)=>{const n=d.getElementById(id);if(n){n.textContent=v||'';n.hidden=!v;}};
   put('k-modal-name',data.name||'Nom du produit');put('k-modal-sku',data.ref);put('k-modal-cat',data.category);
   put('k-modal-price',data.price||'');put('k-modal-desc',data.description);
   const img=d.getElementById('k-modal-img'),wrap=d.querySelector('.k-modal-img-wrap');wrap.hidden=!images.length;
   if(images.length){img.src=images[active];img.alt=data.name||'Photo produit';}else img.removeAttribute('src');
   const variants=d.getElementById('k-modal-variants');variants.replaceChildren();
   for(const choice of formatChoices(data.choices,formatter)){const g=d.createElement('div'),label=d.createElement('strong');label.textContent=choice.axis||'Variantes';g.append(label);const row=d.createElement('div');for(const v of choice.values||[]){const chip=d.createElement('span');chip.textContent=v;row.append(chip);}g.append(row);variants.append(g);}
   const enriched=d.getElementById('k-modal-enriched-content');enriched.replaceChildren();
   for(const f of data.facts||[]){const box=d.createElement('div'),svg=d.createElementNS('http://www.w3.org/2000/svg','svg'),path=d.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',f.icon||'');svg.append(path);const span=d.createElement('span');span.textContent=f.label;box.append(svg,span);enriched.append(box);}
   enriched.hidden=!enriched.children.length;resize();
  };
  if(!boutiqueTemplate)boutiqueTemplate=win.fetch('/boutique/',{credentials:'same-origin',cache:'no-store'}).then(async r=>{
   if(!r.ok)throw Error('template');const parsed=new win.DOMParser().parseFromString(await r.text(),'text/html'),zone=parsed.querySelector('#k-modal .k-modal-product-zone');if(!zone)throw Error('template');
   const z=zone.cloneNode(true);z.querySelectorAll('button,script,iframe,object,embed,.k-modal-actions,.k-modal-suggestions,.k-modal-long-details,#k-modal-discovery-detail,#k-modal-delivery,#k-modal-trust,#k-modal-share-row,#k-modal-stock-bar,#k-modal-aed-price,#k-modal-stock,#k-local-stock-badge-slot,.k-modal-dots,.k-modal-promo-badge').forEach(n=>n.remove());
   z.querySelectorAll('*').forEach(n=>{for(const a of [...n.attributes])if(/^on/i.test(a.name)||['src','href','srcset','style'].includes(a.name))n.removeAttribute(a.name);});
   const links=[...parsed.querySelectorAll('link[href]')].map(n=>n.getAttribute('href')).filter(h=>/^\/boutique\/css\/dist\/(base|components|desktop)\.css(?:\?[^"<>]*)?$/.test(h));if(!links.some(h=>h.includes('components.css')))throw Error('styles');
   return {markup:z.outerHTML,links:[...new Set(links)]};
  }).catch(e=>{boutiqueTemplate=null;throw e;});
  boutiqueTemplate.then(({markup,links})=>{
   if(!host.isConnected)return;
   frame=el('iframe',null,stage,'tv-preview-frame');frame.title='Aperçu de la fiche boutique mobile';frame.setAttribute('sandbox','allow-same-origin');frame.setAttribute('scrolling','no');
   frame.addEventListener('load',()=>{
    if(!frame.isConnected)return;const d=frame.contentDocument,n=d?.querySelector('#k-modal');if(!n)return;
    const style=d.createElement('style');style.textContent='html,body{margin:0!important;padding:0!important;height:auto!important;min-height:0!important;overflow:visible!important;background:white!important;}#k-modal{position:relative!important;inset:auto!important;display:block!important;width:100%!important;max-width:none!important;height:auto!important;min-height:0!important;max-height:none!important;transform:none!important;animation:none!important;overflow:visible!important;border:0!important;box-shadow:none!important;}#k-modal .k-modal-body,#k-modal .k-modal-scroll{display:block!important;height:auto!important;max-height:none!important;overflow:visible!important;padding-bottom:0!important;}#k-modal .k-modal-product-zone{display:block!important;}#k-modal .k-modal-img-wrap{position:relative!important;height:auto!important;max-height:none!important;aspect-ratio:1/1!important;}#k-modal .k-modal-img-wrap[hidden],#k-modal [hidden]{display:none!important;}#k-modal .k-modal-carousel,#k-modal .k-modal-carousel-track{height:100%!important;}#k-modal #k-modal-img{width:100%!important;height:100%!important;object-fit:contain!important;cursor:zoom-in;}#k-modal .k-modal-right-rail,#k-modal .k-modal-buybox{display:block!important;}#k-modal .k-modal-details{padding:10px 14px!important;}#k-modal .k-modal-configurator{padding:0 14px 10px!important;}#k-modal-variants>div{margin:6px 0;}#k-modal-variants>div>div{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;}#k-modal-variants span{border:1px solid #dbe3ec;border-radius:6px;padding:3px 7px;font-size:12px;}#k-modal-enriched-content:not([hidden]){display:flex!important;gap:8px;flex-wrap:wrap;padding:6px 14px 12px;}#k-modal-enriched-content>div{display:flex;align-items:center;gap:4px;font-size:12px;}#k-modal-enriched-content svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.6;}';d.head.append(style);
    notice.remove();const img=d.getElementById('k-modal-img');img.addEventListener('click',()=>zoom.click());img.addEventListener('load',resize);img.addEventListener('error',resize);
    if(win.ResizeObserver){observer=new win.ResizeObserver(resize);observer.observe(n);removal=new win.MutationObserver(()=>{if(!host.isConnected){observer.disconnect();removal.disconnect();}});removal.observe(doc.body,{childList:true,subtree:true});}
    last='';paint();resize();
   });
   const css=links.map(h=>'<link rel="stylesheet" href="'+h.replace(/&/g,'&amp;')+'">').join('');
   frame.srcdoc='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body><div id="k-modal" class="k-modal"><div class="k-modal-body"><div class="k-modal-scroll k-modal-main">'+markup+'</div></div></div></body></html>';
  }).catch(()=>{notice.textContent='Aperçu boutique indisponible. Les médias restent accessibles dans la galerie.';});
  optionLabels(win).then(f=>{formatter=f;last='';paint();});
  paint.select=url=>{const i=images.indexOf(url);if(i>=0){active=i;paint();}};return paint;
 }
 /**
  * Nouvelle fiche, la même pour la Direction et le responsable : seulement ce que la personne est seule à savoir.
  * Référence, codes SKU, langue, description, douane et poids sont remplis ou laissés inconnus par le serveur.
  */
 function drawNewSheet(body,{el,btn,icon,call,win,form,base,local,submitUrl,say,onDone,onBack}){
  body.replaceChildren();const sheet=sheetHeader(body,local?'Nouveau produit local':'Nouveau produit Hub','',()=>{if(!send.disabled&&win.confirm('Fermer la fiche non enregistrée ?'))onBack?.();},{el,btn});const card=el('form',null,sheet.content,'tv-card'),left=el('section',null,card,'tv-photos'),right=el('section',null,card,'tv-sheet');card.noValidate=true;card.id='tv-new-sheet-form';let refreshPreview=()=>{};focusSheet(card,win);
  // Les fichiers s'ajoutent en plusieurs fois et se retirent un par un.
  const picker=(parent,title,name,max)=>{
   const files=[],drop=el('label',null,parent,'tv-drop'),file=el('input',null,drop),hint=el('strong',title,drop),shown=el('div',null,parent,'tv-grid');
   shown.dataset.previewFiles=name;file.type='file';file.accept='image/jpeg,image/png,image/webp';file.multiple=true;file.dataset.files=name;file.setAttribute('aria-label',title);
   let urls=[];const paint=()=>{urls.forEach(u=>win.URL.revokeObjectURL(u));urls=[];shown.replaceChildren();hint.textContent=files.length?title+' · '+files.length+' sur '+max:title;files.forEach((f,i)=>{const box=el('div',null,shown),img=el('img',null,box);img.alt=f.name;img.src=win.URL.createObjectURL(f);urls.push(img.src);if(name==='photos'){img.addEventListener('click',()=>{refreshPreview.select?.(img.src);showMedia(box,{kind:'photo',url:img.src,label:f.name},{el,btn,win});});img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label','Agrandir '+f.name);img.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();img.click();}});}
    btn('Retirer',box,()=>{files.splice(i,1);paint();}).setAttribute('aria-label','Retirer '+f.name);if(name==='photos'){if(i===0)el('small','Principale',box);else btn('Principale',box,()=>{files.unshift(files.splice(i,1)[0]);paint();});if(i>0)btn('↑',box,()=>{[files[i-1],files[i]]=[files[i],files[i-1]];paint();});if(i<files.length-1)btn('↓',box,()=>{[files[i+1],files[i]]=[files[i],files[i+1]];paint();});}});refreshPreview();};
   file.addEventListener('change',()=>{for(const f of file.files)if(files.length<max&&!files.some(x=>x.name===f.name&&x.size===f.size))files.push(f);file.value='';paint();});
   return files;
  };
  const mediaBox=el('section',null,right,'tv-media-panel tv-new-media');el('h3','Médias produit',mediaBox);const photos=picker(mediaBox,'Ajouter des photos','photos',5);
  const field=(parent,label,name,more={})=>{const l=el('label',label,parent),i=el(more.options?'select':'input',null,l);i.name=name;if(more.options)for(const [v,t] of more.options)el('option',t,i).value=v;if(more.number)i.inputMode='decimal';if(more.max)i.maxLength=more.max;if(more.hint)i.placeholder=more.hint;return i;};
  const name=field(right,'Nom pour le client','name',{max:40,hint:'ex. : Panier tressé'}),drawn=el('div',null,right,'tv-facts');drawn.hidden=true;
  const descLabel=el('label','Description (facultative)',right),description=el('textarea',null,descLabel);description.name='description';
  const shelfLabel=el('label','Rayon',right),shelf=el('select',null,shelfLabel),shelfNote=el('span','',right,'tv-note');shelf.name='shelf';shelfNote.hidden=true;el('option','Choisir…',shelf).value='';const groups={};let chosen=false,turn=0,timer=null;
  for(const x of form.shelves){const g=groups[x.category]||(groups[x.category]=Object.assign(el('optgroup',null,shelf),{label:x.category_label}));el('option',x.label,g).value=x.category+'|'+x.subcategory;}
  shelf.addEventListener('change',()=>{chosen=true;shelfNote.hidden=true;});
  name.addEventListener('input',()=>{win.clearTimeout(timer);timer=win.setTimeout(async()=>{
   const mine=++turn,out=name.value.trim().length<3?null:await call(base+'/suggest?name='+encodeURIComponent(name.value.trim())).catch(()=>null);if(mine!==turn)return;
   drawn.replaceChildren();drawn.hidden=!out?.facts?.length;for(const f of out?.facts||[]){const n=el('div',null,drawn);icon(f.icon,n);el('span',f.label,n);}
   if(!chosen){shelf.value=out?.shelf?out.shelf.category+'|'+out.shelf.subcategory:'';if(shelf.selectedIndex<0)shelf.value='';shelfNote.hidden=!shelf.value;shelfNote.textContent=shelf.value?'Rayon proposé par Komerce ('+out.shelf.origin+'). Changez-le s’il est faux.':'';}refreshPreview();
  },400);});
  // Prix et quantités
  const two=el('div',null,right,'tv-two'),buy=field(two,form.currencies.length===1?'Prix d’achat, une pièce ('+form.currencies[0]+')':'Prix d’achat, une pièce','price',{number:true}),
   money=form.currencies.length>1?field(two,'Monnaie','currency',{options:form.currencies.map(c=>[c,c])}):null,count=field(two,'Nombre de pièces achetées','quantity',{number:true});
  const list=el('div',null,right,'tv-variants'),variants=[];
  const sync=()=>{count.parentNode.hidden=variants.length>0;more.textContent=variants.length?'+ Une autre variante':'+ Plusieurs tailles ou couleurs';};
  const more=btn('',right,()=>{const row=el('div',null,list,'tv-two'),label=field(row,'Taille ou couleur','',{max:40,hint:'ex. : Rouge'}),pieces=field(row,'Pièces','',{number:true}),unitPrice=field(row,'Prix d’achat variante','',{number:true}),unitRef=field(row,'Référence fournisseur variante','',{max:120}),item={label,pieces,unitPrice,unitRef};label.removeAttribute('name');pieces.removeAttribute('name');unitPrice.removeAttribute('name');unitRef.removeAttribute('name');
   btn('Retirer',row,()=>{variants.splice(variants.indexOf(item),1);row.remove();sync();});variants.push(item);sync();label.focus();},'tv-link');sync();
  // Vendeur : registre unique, création sur place
  const seller=form.suppliers.length?field(right,'Acheté à','supplier_id',{options:[...form.suppliers.map(x=>[x.id,x.name]),['','+ Nouveau vendeur…']]}):null;
  const fresh=el('div',null,right,'tv-two'),vendor=field(fresh,'Nom du vendeur','supplier_name',{max:120}),phone=field(fresh,'Téléphone (facultatif)','supplier_phone',{max:40});phone.type='tel';
  const swap=()=>{fresh.hidden=Boolean(seller&&seller.value);};if(seller)seller.addEventListener('change',swap);swap();
  const video=field(mediaBox,'Lien vidéo fournisseur (HTTPS, facultatif)','video_url');video.type='url';
   const watch=btn('▶ Visionner la vidéo',mediaBox,()=>showMedia(mediaBox,{kind:'video',url:video.value.trim()},{el,btn,win}),'tv-video-new');watch.hidden=true;video.addEventListener('input',()=>{watch.hidden=!safeMediaUrl(video.value.trim(),win)||!/^https:\/\//i.test(video.value.trim());});
  const supplierRef=field(right,'Référence produit fournisseur (facultative)','reference',{max:120});right.append(mediaBox);
  const ref=field(right,'Facture ou reçu : numéro, ou photo ci-dessous','proof',{max:200});const proofs=picker(right,'Ajouter une photo de facture ou de reçu','proofs',5);
  if(!local){field(right,'Poids d’une pièce en grammes (facultatif)','weight_g',{number:true});const dims=el('div',null,right,'tv-two');for(const [k,l] of [['l_cm','Longueur (cm)'],['w_cm','Largeur (cm)'],['h_cm','Hauteur (cm)']])field(dims,l,k,{number:true});}
  const photoMap=el('div',null,right);btn('Associer les photos aux variantes',photoMap,()=>{photoMap.querySelectorAll('label').forEach(x=>x.remove());photos.forEach((f,i)=>{const label=el('label',f.name,photoMap),pick=el('select',null,label);pick.dataset.photoName=f.name;el('option','Toutes les variantes',pick).value='';for(const v of variants)if(v.label.value.trim())el('option',v.label.value.trim(),pick).value=v.label.value.trim();});});
  el('span','Komerce remplit seul la référence, les codes SKU et la description. Il ne devine jamais un poids ni une douane.',right,'tv-note');
  refreshPreview=previewSheet(left,()=>({name:name.value,description:description.value,category:shelf.value?shelf.selectedOptions[0]?.textContent:'',images:[...mediaBox.querySelectorAll('[data-preview-files="photos"] img')].map(x=>x.src),choices:variants.length?[{axis:'Variantes',values:variants.map(v=>v.label.value).filter(Boolean)}]:[],facts:[...drawn.querySelectorAll('div')].map(n=>({label:n.textContent,icon:n.querySelector('path')?.getAttribute('d')}))}),{el,btn,win});
  card.addEventListener('input',refreshPreview);card.addEventListener('change',refreshPreview);card.addEventListener('click',()=>win.queueMicrotask(refreshPreview));refreshPreview();
  const purchaseEntered=()=>Boolean(buy.value.trim()||(!variants.length&&count.value.trim())||variants.some(v=>v.pieces.value.trim()||v.unitPrice.value.trim())||ref.value.trim()||proofs.length);
  const actions=el('div',null,sheet.footer,'tv-actions'),send=el('button','Enregistrer le brouillon',actions,'is-primary');send.type='submit';send.setAttribute('form',card.id);
  const syncAction=()=>{send.textContent=purchaseEntered()?(local?'Créer le produit local':'Créer la fiche'):'Enregistrer le brouillon';};
  el('span','Sans achat ni justificatif, enregistrez le brouillon. Complétez toute saisie d’achat avant de créer l’offre.',right,'tv-note');
  card.addEventListener('input',syncAction);card.addEventListener('change',syncAction);card.addEventListener('click',()=>win.queueMicrotask(syncAction));syncAction();
  card.addEventListener('submit',async event=>{
   event.preventDefault();if(send.disabled)return;send.disabled=true;say('Envoi…');
   try{
    const [category,subcategory]=shelf.value.split('|'),out=new win.FormData(),put=(k,v)=>{if(v!==''&&v!=null)out.set(k,String(v));};
    if(!purchaseEntered())put('draft_only','true');
    put('video_url',video.value.trim());put('description',description.value.trim());put('reference',supplierRef.value.trim());put('name',name.value.trim());put('category',category);put('subcategory',subcategory);put('price',amountOf(buy.value));put('currency',money?.value);put('proof',ref.value.trim());
    if(variants.length)put('variants',JSON.stringify(variants.map(v=>({label:v.label.value.trim(),quantity:v.pieces.value.trim()===''?null:Number(v.pieces.value),price:amountOf(v.unitPrice.value),reference:v.unitRef.value.trim()}))));else put('quantity',count.value.trim()===''?null:Number(count.value));
    if(seller&&seller.value)put('supplier_id',seller.value);else{put('supplier_name',vendor.value.trim());put('supplier_phone',phone.value.trim());}
    const weight=card.elements.weight_g;if(weight)put('weight_g',amountOf(weight.value));for(const k of ['l_cm','w_cm','h_cm'])if(card.elements[k])put(k,amountOf(card.elements[k].value));put('photo_variants',JSON.stringify(photos.map(f=>[...photoMap.querySelectorAll('select')].find(x=>x.dataset.photoName===f.name)?.value||'')));
    for(const f of photos)out.append('photos',f);for(const f of proofs)out.append('proofs',f);
    const res=await win.fetch(submitUrl,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},body:out}),answer=await res.json().catch(()=>null);
    if(!res.ok)throw Error(answer?.error||'Envoi refusé ('+res.status+').');
    await onDone(answer.result);
   }catch(error){say(error.message,true);send.disabled=false;}
  });
 }
 // Shared compact queue; no business writes from the list.
 function scrollOwner(node){
  const w=node.ownerDocument.defaultView;for(let p=node.parentElement;p&&p!==node.ownerDocument.body;p=p.parentElement){if(/auto|scroll/.test(w.getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight+1)return p;}return w;
 }
 function compact(body,{el,btn,items,state,describe,choose,total,filterKeys=null}){
  body.replaceChildren();const tools=el('div',null,body,'tv-compact-tools'),search=el('input',null,tools);search.type='search';search.placeholder='Nom ou référence';search.setAttribute('aria-label','Rechercher un produit');search.value=state.query;
  state.filters ||= {};const attrs=[['origin','Origine'],['supplier','Fournisseur'],['circuit','Circuit'],['market_code','Marché'],['category','Rayon'],['status','Statut']].filter(([key])=>!filterKeys||filterKeys.includes(key));
  const value=(i,k)=>k==='status'?describe(i).status:i[k]||'';
  for(const [key,label] of attrs){const select=el('select',null,tools);select.setAttribute('aria-label',label);el('option',label+' : tous',select).value='';const values=[...new Set(items.flatMap(i=>key==='market_code'?[i.market_code,...(i.markets||[])]:[value(i,key)]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr'));for(const x of values)el('option',x,select).value=x;select.value=state.filters[key]||'';select.addEventListener('change',()=>{state.filters[key]=select.value;paint();});}
  const sort=el('select',null,tools);sort.setAttribute('aria-label','Tri');for(const [k,l] of [['','Ordre initial'],['name','Nom A–Z'],['ref','Référence']])el('option',l,sort).value=k;sort.value=state.sort||'';sort.addEventListener('change',()=>{state.sort=sort.value;paint();});
  const count=el('span','',tools,'tv-note'),list=el('div',null,body,'tv-compact-list');
  const paint=()=>{list.replaceChildren();const q=state.query.toLocaleLowerCase('fr').trim();let visible=0;
   const all=[...items];if(state.sort)all.sort((a,b)=>String(describe(a)[state.sort]||'').localeCompare(String(describe(b)[state.sort]||''),'fr'));
   for(const item of all){const d=describe(item);if(![d.name,d.ref,item.supplier,item.origin,item.circuit].join(' ').toLocaleLowerCase('fr').includes(q)||attrs.some(([k])=>state.filters[k]&&(k==='market_code'?![item.market_code,...(item.markets||[])].includes(state.filters[k]):value(item,k)!==state.filters[k])))continue;visible++;
    const row=choose?btn(null,list,()=>{const sc=scrollOwner(body);state.scroll=sc===body.ownerDocument.defaultView?sc.scrollY:sc.scrollTop;state.ref=d.ref;choose(item);},'tv-compact-row'):el('div',null,list,'tv-compact-row');row.dataset.productRef=d.ref;
    const thumb=el('span',null,row,'tv-thumb');if(item.image_url){const img=el('img',null,thumb);img.src=item.image_url;img.alt='';img.loading='lazy';}
    const identity=el('span',null,row,'tv-identity');el('strong',d.name||d.ref,identity);el('small',[d.ref,d.meta].filter(Boolean).join(' · '),identity);const status=el('span',d.status,identity,'tv-row-status');status.classList.add(d.tone||'is-pending');const metadata=el('span',null,row,'tv-row-meta');el('strong',item.supplier||'Fournisseur non renseigné',metadata);el('small',[item.origin,item.circuit,item.market_code,item.category].filter(Boolean).join(' · '),metadata);if(choose)el('span','›',row,'tv-chevron');
   }count.textContent=visible+' / '+items.length+' affichés'+(total>items.length?' · '+total+' au total (liste partielle)':'');if(!visible)el('p','Aucun produit trouvé.',list);
  };search.addEventListener('input',()=>{state.query=search.value;state.scroll=0;paint();});paint();if(state.ref)body.ownerDocument.defaultView.requestAnimationFrame(()=>{const sc=scrollOwner(body);if(sc===body.ownerDocument.defaultView)sc.scrollTo(0,state.scroll||0);else sc.scrollTop=state.scroll||0;});
  const previous=Array.from(list.children).find(n=>n.dataset.productRef===state.ref);if(previous?.tagName==='BUTTON')previous.focus({preventScroll:true});
 }
 function drawPurchase(parent,{el,btn,call,market=false,url,run,say,before=null}){
    const purchase=el('section',null,parent,'tv-media-panel');if(before)parent.insertBefore(purchase,before);el('h3','Offre fournisseur',purchase);
    const fields=el('div',null,purchase,'tv-two'),inputs=[];const field=(parent,label)=>{const l=el('label',label,parent),i=el('input',null,l);inputs.push(i);return i;};
    const amount=field(fields,'Prix d’achat de base');amount.inputMode='decimal';const proof=field(fields,'Référence du devis, bon ou reçu');proof.maxLength=200;
    let currencyInput=null;const rows=el('div',null,purchase),lines=[];const saveOffer=btn(market?'Confirmer et approuver l’offre':'Enregistrer l’offre Hub',purchase,()=>run(async()=>{
      if(!amount.value.trim()||!proof.value.trim()||lines.some(l=>!l.quantity.value.trim()))throw Error('Complétez le prix, la référence et toutes les quantités.');
      const payload={price:amountOf(amount.value),proof:proof.value,...(!market?{currency:currencyInput?.value}:{}),offers:lines.map(l=>({id:l.id,quantity:l.quantity.value,price:l.price.value.trim()?amountOf(l.price.value):null}))};
      if(lines.some((l,i)=>l.price.value.trim()&&!payload.offers[i].price))throw Error('Prix variante invalide.');
      saveOffer.disabled=true;try{const result=await call(url,payload);for(const i of inputs)i.disabled=true;saveOffer.remove();el('p',market?'Offre enregistrée. Aucun stock créé. Rouvrez la fiche pour actualiser les contrôles.':'Disponibilité fournisseur enregistrée, aucun stock physique reçu. Rouvrez la fiche pour actualiser les contrôles.',purchase,'tv-note');say(market?'Offre approuvée, fiche non validée.':'Offre Hub enregistrée — sourcing : '+(result.sourcing_decision||'À examiner')+'. Fiche non validée.');}catch(e){saveOffer.disabled=false;throw e;}
    }),'is-primary');saveOffer.disabled=true;
    call(url).then(data=>{if(!purchase.isConnected)return;if(market)el('span',data.currency,purchase,'tv-note');else{const label=el('label','Devise d’achat',fields);currencyInput=el('select',null,label);inputs.push(currencyInput);for(const c of data.currencies||[])el('option',c,currencyInput).value=c;currencyInput.value=data.currency; if(!currencyInput.value&&currencyInput.options.length)currencyInput.selectedIndex=0;}for(const o of data.offers||[]){const row=el('div',null,rows,'tv-two');el('strong',o.label,row);const quantity=field(row,'Quantité annoncée');quantity.inputMode='numeric';const price=field(row,'Prix variante (facultatif)');price.inputMode='decimal';lines.push({id:o.id,quantity,price});}saveOffer.disabled=!lines.length;}).catch(e=>{if(purchase.isConnected)el('p',e.message,purchase,'tv-alert');});
 }
 async function mount(host,{win=root,onCatalogue=()=>{},localMarket:market=null,onBack=null}={}){
  const localBase=market?'/api/market-delegation/markets/'+encodeURIComponent(market)+'/local-products':null,reviewBase=localBase?localBase+'/review':API+'/to-validate',sheetBase=localBase||API+'/product-sheet';
  const {el,btn,icon,call}=kit(host,win);
  let tab='todo',queue=null,form=null,skipped=[],revision=0;const states={todo:{query:'',scroll:0},done:{query:'',scroll:0},rejected:{query:'',scroll:0},local:{query:'',scroll:0}};
  const say=(text,bad=false)=>mirrorStatus(body,status,text,bad);
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),body=el('div',null,host);
  status.setAttribute('role','status');
  function drawBar(){
   bar.replaceChildren();el('h2','Produits',bar);const group=el('div',null,bar,'tv-tabs');
   if(onBack)btn('← Catalogue du marché',group,onBack);
   for(const [key,label] of TABS.filter(([k])=>!market||k==='todo'||k==='done')){const b=btn(label+' · '+(queue?.counts?.[key]??'…'),group,()=>{tab=key;status.textContent='';void load();});b.setAttribute('aria-pressed',String(tab===key));}
   if(form&&!market)btn('+ Produit Hub',group,()=>{++revision;tab='new';onCatalogue(false);drawBar();say('');
    drawNewSheet(body,{el,btn,icon,call,win,form,base:API+'/product-sheet',local:false,submitUrl:API+'/product-sheet',say,onBack:()=>{tab='todo';void load();},onDone:async out=>{states.todo.query='';states.todo.ref=out.product_ref||null;form=await call(API+'/product-sheet/form').catch(()=>form);tab='todo';await load();
     say(out.status==='TO_APPROVE'?(out.draft_only?'Brouillon enregistré. Complétez la fiche et le sourcing.':'Fiche créée. Vérifiez et validez.'):'Produit gardé au Sourcing : '+out.reason);}});}).setAttribute('aria-pressed',String(tab==='new'));
   if(!market)btn('Catalogue complet',group,()=>{++revision;tab='catalogue';drawBar();body.replaceChildren();status.textContent='';onCatalogue(true);}).setAttribute('aria-pressed',String(tab==='catalogue'));
  }
  async function load(){
   const mine=++revision;onCatalogue(false);drawBar();body.replaceChildren(el('p','Chargement…'));
   try{queue=await call(reviewBase+'?view='+tab);}catch(error){if(mine!==revision)return false;body.replaceChildren(el('p',error.message));return false;}
   if(mine!==revision)return false;drawBar();
   list();return true;
  }
  function list(){
   const items=queue.items.filter(i=>tab!=='todo'||!skipped.includes(i.product_ref));
   compact(body,{el,btn,items,state:states[tab],total:queue.counts?.[tab],describe:i=>({name:i.name,ref:i.product_ref,tone:tab==='done'&&i.markets?.length?'is-positive':tab==='rejected'?'is-negative':'',status:tab==='local'?i.lifecycle_status:tab==='todo'?'À valider':tab==='done'?(i.markets?.length?'En vente : '+i.markets.join(', '):'En attente du prix des marchés'):'Écarté'}),choose:['todo','done'].includes(tab)?i=>{say('');void open(i.product_ref,++revision,i);}:null});
   if(tab==='todo'&&!items.length)el('p',queue.items.length?'Les autres sont gardés pour plus tard':'Tout est traité',body);
   if(tab==='todo'&&skipped.length)btn('Les reprendre',body,()=>{skipped=[];list();});
  }
  async function open(ref,mine,meta){
   let p;try{p=await call(reviewBase+'/'+encodeURIComponent(ref)+(tab==='done'?'/revision':''));}catch(error){if(mine===revision){list();say(error.message,true);}return;}
   if(mine===revision)draw(p,meta);
  }
  function draw(p,meta={}){
   const editing=!!p.revision;body.replaceChildren();const sheet=sheetHeader(body,editing?'Modifier la fiche':'À valider',p.product_ref,()=>{if(!busy){++revision;list();say('');}},{el,btn});const card=el('div',null,sheet.content,'tv-card tv-review-card'),left=el('section',null,card,'tv-photos'),right=el('section',null,card,'tv-sheet');
   const removed=new Set(editing&&p.revision.removed_photos?p.revision.removed_photos:p.photos.filter(f=>f.text).map(f=>f.id));let facts=p.facts.slice(0,FACT_MAX),busy=false,refreshPreview=()=>{};let coverMediaId=p.revision?.cover_media_id||null;
   focusSheet(card,win);let videoDecision='';
   // Nom
   const identityFields=el('div',null,right,'tv-editorial-identity');
   const nameLabel=el('label','Nom pour le client',identityFields,'tv-product-name-field'),name=el('input',null,nameLabel);name.value=p.name;name.maxLength=40;name.name='name';
   const editorial=el('details',null,identityFields,'tv-auto tv-designed-details tv-editorial-description');el('summary','Description client · modifier',editorial);
   const descLabel=el('label','Description en français',editorial),description=el('textarea',null,descLabel);description.name='description';description.value=p.description||'';description.maxLength=4000;description.rows=3;
   description.addEventListener('input',()=>refreshPreview());

   if(!p.sure)el('p',p.name?'Nom à vérifier : le titre du fournisseur est ambigu.':'Aucun nom trouvé : écrivez-le en deux ou trois mots.',right,'tv-alert');
   const learn=el('div',null,right,'tv-learn');learn.hidden=true;el('label','Retenir ce nom quand le fournisseur écrit',learn).htmlFor='tv-learn';
   const term=el('input',null,learn);term.id='tv-learn';term.placeholder='facultatif, ex. : watch box';
   name.addEventListener('input',()=>{learn.hidden=p.already_french||name.value.trim()===p.name||!name.value.trim();});
   // Dessins
   const pictograms=el('section',null,null,'tv-option-field tv-pictogram-field');el('h3','Pictogrammes',pictograms);const drawn=el('div',null,pictograms,'tv-facts');
   const paintFacts=()=>{drawn.replaceChildren();
    facts.forEach(f=>{const b=btn(null,drawn,()=>{facts=facts.filter(x=>x!==f);paintFacts();});icon(f.icon,b);el('span',f.label,b);b.setAttribute('aria-label',f.label+'. Retirer');});
    if(facts.length<FACT_MAX){const box=el('div',null,drawn,'tv-add'),pick=el('select',null,box);pick.setAttribute('aria-label','Ajouter un dessin');el('option','+ Ajouter un dessin',pick).value='';
     p.fact_options.filter(o=>!facts.some(f=>f.key===o.key)).sort((a,b)=>a.label.localeCompare(b.label,'fr')).forEach(o=>{el('option',o.label,pick).value=o.key;});
     pick.addEventListener('change',()=>{const o=p.fact_options.find(x=>x.key===pick.value);if(o){facts=[...facts,o];paintFacts();}});}refreshPreview();};
   paintFacts();
   // Rayon, fournisseur, choix
   const rows=el('dl',null,right,'tv-rows tv-field-grid'),row=label=>{const r=el('div',null,rows,'tv-data-field');el('dt',label,r);return el('dd',null,r);};
   const shelf=el('select',null,row('Rayon'));shelf.name='shelf';shelf.setAttribute('aria-label','Rayon');el('option','Choisir…',shelf).value='';
   for(const c of p.categories){const g=el('optgroup',null,shelf);g.label=c.label;for(const s of c.subcategories)el('option',s.label,g).value=c.key+'|'+s.key;}
   shelf.value=p.category&&p.subcategory?p.category+'|'+p.subcategory:'';if(shelf.selectedIndex<0)shelf.value='';if(p.shelf_origin)el('small','proposé : '+p.shelf_origin,shelf.parentNode);
   let customs=null;if(p.customs){customs=el('select',null,row('Douane'));customs.setAttribute('aria-label','Catégorie de douane');el('option','Choisir…',customs).value='';for(const c of p.customs.options)el('option',c.label,customs).value=c.key;customs.value=p.customs.value;if(customs.selectedIndex<0)customs.value='';}
   const supplierField=row('Fournisseur');el('strong',p.supplier.name||'Non renseigné',supplierField,'tv-field-value');
   if(p.supplier.automatic)el('small','Rattachement proposé',supplierField,'tv-field-subtle');
   else if(!p.supplier.linked)el('small','À rattacher',supplierField,'tv-field-warning');
   const circuitField=row('Origine / circuit'),circuits=[p.origin||meta.origin,p.circuit||meta.circuit,p.only_market].filter(x=>x&&x!=='Non renseigné');
   if(circuits.length){const tags=el('div',null,circuitField,'tv-circuit-tags');for(const [i,value] of circuits.entries())el('span',value,tags,i===0?'tv-origin-tag':'tv-circuit-tag');}else el('span','Non renseigné',circuitField);
   const options=el('div',null,right,'tv-product-options'),variantField=el('section',null,options,'tv-option-field');el('h3','Variantes',variantField);
   const choiceNode=el('div',p.choices.length?'Chargement des libellés…':'Modèle unique',variantField,'tv-choice-values');options.append(pictograms);
   optionLabels(win).then(f=>{choiceNode.replaceChildren();if(!p.choices.length){el('span','Modèle unique',choiceNode);return;}for(const c of formatChoices(p.choices,f)){const group=el('div',null,choiceNode,'tv-choice-group');el('span',c.axis||'Variantes',group,'tv-choice-axis');for(const value of c.values)el('span',value,group,'tv-choice-chip');}if(!f)choiceNode.title='Libellés source non traduits';});
   const variantData=p.revision?.variants;
   let variantChanges=(p.revision?.variant_changes||[]).map(x=>({...x})),variantAttest=null,variantDiscard=false;
   if(editing&&(variantData||p.revision.variant_changes_stale)){
    const controls=el('div',null,variantField,'tv-choice-values');
    if(p.revision.variant_changes_stale){el('p','Brouillon de variantes obsolète : les conditions ont changé.',controls,'tv-alert');btn('Abandonner les anciennes décisions',controls,()=>{variantDiscard=true;variantChanges=[];paintVariants();});}
    let expanded=variantChanges.length>0;
    const toggle=btn('Modifier les variantes',controls,()=>{expanded=!expanded;paintVariants();});
    const editor=el('div',null,controls,'tv-choice-values');
    const paintVariants=()=>{
     editor.replaceChildren();variantAttest=null;if(!expanded&&!variantChanges.length)return;
     if(!variantData){el('p','Structure à revoir au Sourcing.',editor);return;}
     for(const k of variantData.items){
      const line=el('div',null,editor,'tv-choice-group'),retired=variantChanges.some(x=>x.action==='RETIRE'&&x.sku_id===k.id);
      el('span',k.label+' · '+k.sku,line,'tv-choice-chip');
      const b=btn(retired?'Conserver':'Retirer',line,()=>{variantChanges=retired?variantChanges.filter(x=>x.sku_id!==k.id):[...variantChanges,{action:'RETIRE',sku_id:k.id}];paintVariants();});
      b.disabled=!k.retirable&&!retired;if(b.disabled)b.title='Disponibilité ou stock non nul';
     }
     variantChanges.filter(x=>x.action==='ADD').forEach(x=>{const line=el('div',null,editor,'tv-choice-group');el('span','+ '+Object.values(x.combo).join(' · ')+' · '+x.reference,line,'tv-choice-chip');btn('Annuler',line,()=>{variantChanges=variantChanges.filter(y=>y!==x);paintVariants();});});
     if(variantData.add_terms){
      const box=el('div',null,editor,'tv-two'),fields={};
      const currentAxis=variantChanges.find(x=>x.action==='ADD')?.combo;
      let selector=null;
      const axes=variantData.axes.length?variantData.axes:currentAxis?Object.keys(currentAxis):[];
      if(!axes.length){const l=el('label','Axe',box);selector=el('select',null,l);for(const v of ['Couleur','Taille','Modèle'])el('option',v,selector).value=v;}
      for(const axis of axes.length?axes:['Choix']){const l=el('label',axis,box);fields[axis]=el('input',null,l);fields[axis].maxLength=50;}
      const r=el('label','Référence fournisseur distincte',box),reference=el('input',null,r);reference.maxLength=120;
      const pf=el('label','Justificatif fournisseur',box),proof=el('input',null,pf);proof.maxLength=200;
      el('small','Même coût confirmé : '+variantData.add_terms.price+' '+variantData.add_terms.currency+' · disponibilité initiale 0.',editor);
      btn('+ Ajouter une variante',editor,()=>{if(!reference.value.trim()||!proof.value.trim()||Object.values(fields).some(f=>!f.value.trim())){say('Renseignez le choix, la référence et le justificatif.',true);return;}const combo=selector?{[selector.value]:fields.Choix.value.trim()}:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value.trim()]));variantChanges.push({action:'ADD',combo,reference:reference.value.trim(),proof:proof.value.trim()});paintVariants();});
      if(!variantData.axes.length)el('small','Modèle unique : retirez-le et préparez au moins deux choix distincts. Aucun SKU existant ne change de sens.',editor);
     }else el('small','Coûts différents : nouvelle offre à qualifier au Sourcing.',editor);
     if(variantChanges.length){const l=el('label',null,editor,'tv-confirm');variantAttest=el('input',null,l);variantAttest.type='checkbox';el('span','Je confirme les références, les mêmes conditions et caractéristiques logistiques, la disponibilité nulle des ajouts et les photos des choix proposés.',l);}else variantAttest=null;
    };
    if(!variantData)toggle.hidden=true;
    paintVariants();
   }
   mediaGallery(right,{photos:p.photos,video:p.video,removed,onChange:()=>{ok.checked=false;if(newPhotoConsent)newPhotoConsent.checked=false;if(removed.has(coverMediaId))coverMediaId=null;refreshPreview();},onSelect:url=>refreshPreview.select?.(url),
    onCover:id=>{const i=p.photos.findIndex(x=>x.id===id);if(i<0||removed.has(id))return;coverMediaId=id;p.photos.unshift(p.photos.splice(i,1)[0]);refreshPreview();},
    onVideo:editing?null:v=>{videoDecision=v;},el,btn,win});
   let newPhotoConsent=null;
   if(editing){
    const box=el('div',null,right,'tv-two'),label=el('label','Nouvelle photo',box),file=el('input',null,label);file.type='file';file.accept='image/jpeg,image/png,image/webp,image/gif';
    let sku=null;if(p.revision.media_options?.length){const l=el('label','Photo pour',box);sku=el('select',null,l);el('option','Tout le produit',sku).value='';for(const k of p.revision.media_options)el('option',k.label,sku).value=k.id;}
    const addPhoto=btn('Ajouter au brouillon',right,()=>run(async()=>{
      if(!file.files?.length)throw Error('Choisissez une photo.');
      addPhoto.disabled=true;try{
        const saved=await call(revisionUrl,revisionPayload());p.revision.version=saved.version;
        const formData=new win.FormData();formData.set('image',file.files[0]);formData.set('base_token',p.revision.base_token);formData.set('version',String(p.revision.version));if(sku?.value)formData.set('sku_id',sku.value);
        const res=await win.fetch(revisionUrl+'/photos',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},body:formData});const answer=await res.json().catch(()=>null);
        if(!res.ok)throw Error(answer?.error||'Photo refusée ('+res.status+').');
        p.revision.version=answer.version;await open(p.product_ref,++revision,meta);say('Photo ajoutée au brouillon privé, sans publication.');
      }finally{addPhoto.disabled=false;}
    }),'tv-save-draft');
   }
   let videoAction=null,videoUrl=null,videoAttest=null;
   if(editing){
    const l=el('label','Vidéo',right),action=el('select',null,l);action.setAttribute('aria-label','Vidéo');videoAction=action;
    el('option','Conserver la vidéo actuelle',action).value='KEEP';
    el('option','Ajouter / remplacer / confirmer',action).value='REPLACE';
    if(p.video)el('option','Retirer la vidéo',action).value='REMOVE';
    const panel=el('div',null,right,'tv-two'),urlLabel=el('label','Adresse HTTPS de la vidéo',panel),url=el('input',null,urlLabel);url.type='url';url.maxLength=2048;videoUrl=url;
    const play=btn('Visionner la vidéo',panel,()=>{try{const u=new win.URL(url.value.trim());if(u.protocol!=='https:'||u.username||u.password)throw Error();showMedia(panel,{kind:'video',url:u.toString()},{el,btn,win});}catch{say('Adresse HTTPS de la vidéo invalide.',true);}},'tv-save-draft');
    const attestLabel=el('label',null,panel,'tv-confirm');videoAttest=el('input',null,attestLabel);videoAttest.type='checkbox';el('span','J’ai regardé cette vidéo et vérifié qu’elle présente ce produit.',attestLabel);
    action.value=p.revision.video_action||'KEEP';if(!action.value)action.value='KEEP';url.value=p.revision.video_url||p.video?.url||'';
    const refresh=()=>{panel.hidden=action.value!=='REPLACE';videoAttest.checked=false;};refresh();action.addEventListener('change',refresh);url.addEventListener('input',()=>{videoAttest.checked=false;});
   }
   el('p',editing?(p.revision.stale?'Brouillon obsolète : les données qualifiées actuelles sont affichées.':'Le brouillon reste privé. Seule la revalidation remplace la fiche qualifiée.'):'Retraits de photos et décisions vidéo enregistrés uniquement à la validation.',right,'tv-note tv-save-scope');

   // Tout ce que Komerce a rempli : visible, avec son origine, jamais demandé.
   const auto=el('details',null,right,'tv-auto tv-detail-secondary tv-designed-details'),gaps=p.technical.filter(t=>t.status==='MISSING').map(t=>t.label.toLowerCase());
   el('summary','Données techniques'+(gaps.length?' · à compléter ('+gaps.length+')':' · complètes')+' / références fournisseur',auto);const autoRows=el('dl',null,auto,'tv-rows');
   if(p.source_title!==p.name){const rr=el('div',null,autoRows);el('dt','Titre fournisseur',rr);el('dd',p.source_title,rr);}if(p.choices.length){const rr=el('div',null,autoRows);el('dt','Valeurs fournisseur (inchangées)',rr);el('dd',p.choices.map(c=>c.axis+' : '+c.values.join(', ')).join(' · '),rr);}
   for(const t of p.technical){const r=el('div',null,autoRows);el('dt',t.label,r);const d=el('dd',t.value||(t.status==='NOT_NEEDED'?'Sans objet':'Inconnu'),r,t.status==='MISSING'?'is-warning':'');el('small',STATUS[t.status]+(t.origin?' · '+t.origin:''),d);}
   if(p.proofs){const files=p.proofs.files||[],r=el('div',null,autoRows);el('dt','Justificatifs',r);const d=el('dd',p.proofs.reference||'',r);files.forEach((f,n)=>{const a=el('a',(n||p.proofs.reference?' ':'')+'Pièce '+(n+1),d);if(f.private){a.removeAttribute('href');a.textContent='Justificatif privé reçu';}else{a.href=f.url;a.target='_blank';a.rel='noopener noreferrer';}});}
   if(p.checks.length){const box=el('div',null,right,'tv-alert');el('strong','À vérifier',box);const ul=el('ul',null,box);p.checks.forEach(c=>el('li',c,ul));}
   if(p.only_market)el('p','Produit local, vendu seulement dans ce pays : '+p.only_market+'. ',right,'tv-note');
   // Prix : un conseil. Chaque responsable décide du sien sur son marché.
   {const marketPrices=el('section',null,right,'tv-market-prices');el('h3',p.only_market?'Prix conseillé':'Prix conseillés aux marchés',marketPrices);const prices=el('div',null,marketPrices,'tv-prices');
   const {live,technical}=marketGroups(p.prices),show=(parent,items)=>{for(const m of items){const box=el('div',null,parent);el('span',m.name,box);el('strong',m.amount==null?'À calculer':money(m.amount,m.currency),box);}};show(prices,live);
   if(technical.length){const more=el('details',null,marketPrices,'tv-auto');el('summary','Marchés de test ('+technical.length+')',more);show(el('div',null,more,'tv-prices'),technical);}
   }
   if(p.blockers.length)el('p',(editing?'Contrôles de requalification : ':'Pas encore vendable : ')+p.blockers.join(' ; ')+'.',right,'tv-alert');
   const okLabel=el('label',null,sheet.footer,'tv-confirm'),ok=el('input',null,okLabel);ok.type='checkbox';el('span',editing?'J’ai vérifié les photos du produit, les choix et leur présentation française.':'J’ai vérifié toutes les photos sélectionnées : bon produit, sans texte étranger',okLabel);
   if(editing&&p.photos.some(f=>f.staged)){const label=el('label',null,sheet.footer,'tv-confirm');newPhotoConsent=el('input',null,label);newPhotoConsent.type='checkbox';el('span','Les nouvelles photos conservées montrent ce produit et ne comportent aucun texte client à qualifier.',label);}
   const actions=el('div',null,sheet.footer,'tv-actions');
   const run=async work=>{if(busy)return;busy=true;for(const b of actions.children)b.disabled=true;try{await work();}catch(error){say(error.message,true);}finally{busy=false;for(const b of actions.children)b.disabled=false;}};
   if(p.purchase_pending)drawPurchase(right,{el,btn,call,market,url:reviewBase+'/'+encodeURIComponent(p.product_ref)+'/purchase',run,say,before:auto});
   const editorialPayload=()=>{const [category,subcategory]=shelf.value.split('|');return {name:name.value,description:description.value,category,subcategory,facts:facts.map(f=>f.key),...(coverMediaId?{cover_media_id:coverMediaId}:{})};};
   const revisionUrl=reviewBase+'/'+encodeURIComponent(p.product_ref)+'/revision';
   const revisionPayload=()=>{if(p.revision.variant_changes_stale&&!variantDiscard)throw Error('Abandonnez les anciennes décisions de variantes.');return {...editorialPayload(),base_token:p.revision.base_token,version:p.revision.version,removed_photos:[...removed],...(videoAction?{video_action:videoAction.value,...(videoAction.value==='REPLACE'?{video_url:videoUrl.value}: {})}:{}),...(variantData||variantDiscard?{variant_changes:variantChanges,variant_token:variantData?.token}: {})};};
   btn('Enregistrer',actions,()=>run(async()=>{say('Enregistrement…');
    if(editing){if(p.revision.variant_changes_stale&&!variantDiscard)throw Error('Abandonnez les anciennes décisions de variantes.');const r=await call(revisionUrl,revisionPayload());p.revision.version=r.version;say('Brouillon privé enregistré. Fiche qualifiée inchangée.');}
    else {await call(reviewBase+'/'+encodeURIComponent(p.product_ref)+'/save',editorialPayload());say('Brouillon enregistré, sans validation.');}
   }),'tv-save-draft');
   const valid=btn(editing?'Revalider la fiche':'Valider la fiche',actions,()=>run(async()=>{
    const [category,subcategory]=shelf.value.split('|');
    if(!ok.checked)throw Error('Cochez la vérification des photos.');if(!p.photos.some(f=>!removed.has(f.id)))throw Error('Gardez au moins une photo.');
    say('Validation…');
    if(editing){if(variantChanges.length&&!variantAttest?.checked)throw Error('Confirmez les changements de variantes.');if(p.revision.variant_changes_stale&&!variantDiscard)throw Error('Abandonnez les anciennes décisions de variantes.');if(videoAction?.value==='REPLACE'&&!videoAttest?.checked)throw Error('Regardez et confirmez la vidéo.');if(p.photos.some(f=>f.staged&&!removed.has(f.id))&&!newPhotoConsent?.checked)throw Error('Confirmez les nouvelles photos.');await call(revisionUrl+'/validate',{...revisionPayload(),photos_without_text:true,...(variantChanges.length?{variants_confirmed:variantAttest.checked}:{}),...(newPhotoConsent?{new_photos_without_text:newPhotoConsent.checked}:{}),...(videoAction?.value==='REPLACE'?{video_confirmed:videoAttest.checked}:{})});await load();say(variantChanges.length?'Fiche requalifiée. Variantes enregistrées, identités existantes conservées.':'Fiche requalifiée. Identité, prix, stock et exposition conservés.');return;}
    await call(reviewBase+'/'+encodeURIComponent(p.product_ref)+'/validate',{...editorialPayload(),...(description.value.trim()?{}:{description:undefined}),removed_photos:[...removed],photos_without_text:true,...(videoDecision?{video_decision:videoDecision,video_url:p.video.url,...(videoDecision==='APPROVED'?{video_confirmed:true}:{})}:{}),...(customs?{customs_category:customs.value}:{}),...(!learn.hidden&&term.value.trim()?{learn_term:term.value.trim()}:{})});
    const text=name.value.trim()+' : validé. '+(market?'Comptez les pièces puis décidez du prix.':'Les responsables de marché peuvent décider de leur prix.');
    await load();say(text);
   }),'is-primary');
   refreshPreview=previewSheet(left,()=>({name:name.value,ref:p.product_ref,category:shelf.value?shelf.selectedOptions[0]?.textContent:'',description:description.value,images:p.photos.filter(f=>!removed.has(f.id)).map(f=>f.url),choices:p.choices,facts}),{el,btn,win});
   name.addEventListener('input',refreshPreview);shelf.addEventListener('change',refreshPreview);refreshPreview();
   valid.disabled=false;
   if(!editing)btn('Plus tard',actions,()=>{skipped.push(p.product_ref);say('Gardé pour plus tard.');void load();});
   if(!market&&!editing)btn('Écarter',actions,()=>run(async()=>{if(!win.confirm('Écarter « '+(name.value.trim()||p.source_title)+' » ?'))return;
    await call(API+'/approval/'+encodeURIComponent(p.product_ref)+'/reject',{reason:'Écarté sur la fiche À valider'});await load();say('Produit écarté.');}),'is-danger');
  }
  form=await call(sheetBase+'/form').catch(()=>null);
  const ready=await load();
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
  let data=null,form=null,skipped=[],full=false,revision=0;const state={query:'',scroll:0};
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),body=el('div',null,host);status.setAttribute('role','status');
  const say=(text,bad=false)=>mirrorStatus(body,status,text,bad);
  function drawBar(){
   bar.replaceChildren();el('h2','Nouveaux produits',bar);const group=el('div',null,bar,'tv-tabs');
   btn('À publier · '+(data?.pagination?.total??'…'),group,()=>{full=false;say('');void load();}).setAttribute('aria-pressed',String(full===false));
   if(form)btn('À valider localement',group,()=>{++revision;full='review';drawBar();body.replaceChildren();void mount(body,{win,localMarket:market,onBack:()=>{full=false;void load();}});});
   if(form)btn('+ Produit local',group,()=>{++revision;full=null;onCatalogue(false);drawBar();say('');newSheet();}).setAttribute('aria-pressed',String(full===null));
   btn('Catalogue complet',group,()=>{++revision;full=true;drawBar();body.replaceChildren();say('');onCatalogue(true);}).setAttribute('aria-pressed',String(full));
  }
  async function load(){
   const mine=++revision;onCatalogue(false);drawBar();
   try{const out=await call(MARKET+'?price_state=undecided&limit=200&offset=0');if(mine!==revision)return false;data=out.ready_to_sell;
    while(data.pagination?.has_more){const offset=data.items.length,next=(await call(MARKET+'?price_state=undecided&limit=200&offset='+offset)).ready_to_sell;if(mine!==revision)return false;if(!next.items.length)break;data={...next,items:[...data.items,...next.items]};}}
   catch(error){if(mine===revision)body.replaceChildren(el('p',error.message));return false;}
   drawBar();list();return true;
  }
  function list(){
   const items=data.items.filter(i=>!skipped.includes(i.product_id));
   compact(body,{el,btn,items,state,total:data.pagination?.total,describe:i=>({name:i.product_name,ref:i.product_ref,meta:i.proposed_price?.amount==null?null:money(i.proposed_price.amount,i.proposed_price.currency),status:i.decision_state?.key==='BLOCKED'?'À vérifier':i.proposed_price?.amount==null?'Prix à définir':'À publier',tone:i.decision_state?.key==='BLOCKED'?'is-negative':''}),choose:i=>{say('');draw(i);}});
   if(!items.length)el('p',data.items.length?'Les autres sont gardés pour plus tard':'Tout est publié',body);
   if(skipped.length)btn('Les reprendre',body,()=>{skipped=[];list();});
  }
  function draw(item){
   body.replaceChildren();const sheet=sheetHeader(body,'À publier',item.product_ref,()=>{if(!busy){++turn;win.clearTimeout(timer);list();say('');}},{el,btn});const card=el('div',null,sheet.content,'tv-card'),left=el('section',null,card,'tv-photos'),right=el('section',null,card,'tv-sheet'),currency=item.proposed_price.currency;

   focusSheet(card,win);el('strong',item.product_name,right,'tv-name');if(item.description)el('p',item.description,right,'tv-note');if(item.supplier||item.origin||item.circuit)el('small',[item.supplier,item.origin,item.circuit].filter(Boolean).join(' · '),right,'tv-note');
   const stock=el('p','Disponible chez le fournisseur : '+Number(item.stock||0).toLocaleString('fr-FR')+' pièces',right,'tv-note'),pieces=el('div',null,right,'tv-pieces');pieces.hidden=true;
   const label=el('label','Votre prix en '+currency,right),price=el('input',null,label);price.name='price';price.inputMode='decimal';
   const advised=item.proposed_price.amount==null?null:currency==='EUR'?Math.ceil(item.proposed_price.amount*100)/100:Math.ceil(item.proposed_price.amount);
   price.value=advised==null?'':advised.toLocaleString('fr-FR');
   const galleryPhotos=(item.photos?.length?[...item.photos]:(item.image_url?[{id:'cover',url:item.image_url}]:[]));const coverIndex=galleryPhotos.findIndex(f=>f.url===item.image_url);if(coverIndex>0)galleryPhotos.unshift(galleryPhotos.splice(coverIndex,1)[0]);
   const refreshPreview=previewSheet(left,()=>({name:item.product_name,ref:item.product_ref,description:item.description,category:item.category,images:galleryPhotos.map(f=>f.url),price:amountOf(price.value)?money(amountOf(price.value),currency):''}),{el,btn,win});price.addEventListener('input',refreshPreview);refreshPreview();
   mediaGallery(right,{photos:galleryPhotos,video:item.video||null,readOnly:true,onSelect:url=>refreshPreview.select(url),el,btn,win});
   el('span',advised==null?'Pas de prix conseillé pour ce produit.':'Prix conseillé : '+money(advised,currency),right,'tv-note');
   const answer=el('p','',right,'tv-verdict');answer.setAttribute('role','status');
   const rival=el('span','',right,'tv-note');rival.hidden=true;
   const actions=el('div',null,sheet.footer,'tv-actions'),base=PRICE+encodeURIComponent(market)+'/products/'+encodeURIComponent(item.product_ref)+'/local-price';
   let checked=null,busy=false,held=true,turn=0,timer=null;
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
    let out;try{out=await call(LOCAL+'/'+encodeURIComponent(item.product_id));}catch(error){if(item.origin==='Full Local'){say(error.message,true);return;}}if(!card.isConnected)return;if(!out?.offers?.length){held=item.origin==='Full Local';publish.disabled=!checked||held;return;}
    if(out.stock?.exposed){held=false;publish.disabled=!checked||busy;stock.textContent='Stock compté dans votre pays : '+out.stock.quantity+' pièces';return;}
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
  const newSheet=()=>drawNewSheet(body,{el,btn,icon,call,win,form,base:LOCAL,local:true,submitUrl:LOCAL,say,onBack:()=>{full=false;void load();},onDone:async out=>{
   form=await call(LOCAL+'/form').catch(()=>form);full=false;await load();
   if(out.status==='TO_APPROVE'){full='review';drawBar();body.replaceChildren();await mount(body,{win,localMarket:market,onBack:()=>{full=false;void load();}});say(out.draft_only?'Brouillon enregistré. Complétez la fiche et l’offre locale.':'Fiche créée. Validez-la ici, sans Direction.');}else say('Fiche à compléter : '+out.reason,true);}});
  form=await call(LOCAL+'/form').catch(()=>null);
  const ready=await load();
  return ready;
 }
 async function mountHub(host,{win=root}={}){
  const {el,btn,icon,call}=kit(host,win),base='/api/hub-station/product-sheet',form=await call(base+'/form').catch(()=>null);if(!form)return false;
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),body=el('div',null,host);status.setAttribute('role','status');
  const say=(t,bad=false)=>mirrorStatus(body,status,t,bad);
  let busy=false,revision=0;const state={query:'',scroll:0};
  const run=async work=>{if(busy)return;busy=true;try{await work();}catch(e){say(e.message,true);}finally{busy=false;}};
  async function loadPurchases(){
   if(busy)return;const mine=++revision;body.replaceChildren(el('p','Chargement…'));say('');
   try{const queue=await call(base+'/purchases');if(mine!==revision)return;
    compact(body,{el,btn,items:queue.items,state,filterKeys:['supplier'],describe:i=>({name:i.name,ref:i.product_ref,status:'Offre à compléter'}),choose:i=>openPurchase(i)});
   }catch(e){if(mine===revision){body.replaceChildren();say(e.message,true);}}
  }
  function openPurchase(item){
   ++revision;body.replaceChildren();say('');const sheet=sheetHeader(body,item.name||'Offre fournisseur',item.product_ref,()=>{if(!busy)void loadPurchases();},{el,btn});
   if(item.supplier)el('p',item.supplier,sheet.content,'tv-note');
   drawPurchase(sheet.content,{el,btn,call,url:base+'/'+encodeURIComponent(item.product_ref)+'/purchase',run,say});
   focusSheet(sheet.content,win);
  }
  btn('+ Produit Hub',bar,()=>{if(busy)return;++revision;drawNewSheet(body,{el,btn,icon,call,win,form,base,local:false,submitUrl:base,say,onBack:()=>{body.replaceChildren();say('');},onDone:async out=>{
   if(out.status==='TO_APPROVE'&&out.draft_only){state.query='';state.ref=out.product_ref;openPurchase({product_ref:out.product_ref});say('Brouillon enregistré. Vous pouvez compléter l’offre maintenant ou plus tard.');return;}
   body.replaceChildren();say(out.status==='TO_APPROVE'?'Fiche transmise à la Direction : '+out.product_ref:'Fiche à compléter : '+out.reason,out.status!=='TO_APPROVE');
  }});});
  btn('Offres à compléter',bar,()=>void loadPurchases());return true;
 }
 const api={mount,mountMarket,mountHub,amountOf,verdict};
 if(typeof module!=='undefined'&&module.exports)module.exports={...api,marketGroups,safeMediaUrl,photoStatus,formatChoices};else root.V44ToValidate=api;
})(typeof window!=='undefined'?window:globalThis);
