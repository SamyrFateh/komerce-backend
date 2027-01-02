(function(root){
 'use strict';
 // « À valider » : une fiche simple à la fois, un geste. Le prix reste la décision de chaque responsable de marché.
 const API='/api/admin/workspaces/catalog',PRICE='/api/admin/workspaces/pricing/market/';
 const TABS=[['todo','À valider'],['done','Validés'],['rejected','Écartés'],['local','Supervision locale']];
 const FACT_MAX=3,PHOTO_MAX=30;
 const STATUS={REAL:'Réel',ESTIMATED:'Estimé',COMPUTED:'Calculé',MISSING:'Manquant',NOT_NEEDED:'Non nécessaire'};
 const amountOf=text=>{const n=Number(String(text||'').replace(/[\s\u202f\u00a0]/g,'').replace(',','.'));return n>0?n:null;};
 // Outils communs aux deux fiches : Direction et responsable de marché.
 /** Une page restée ouverte pendant une mise en ligne garde l'ancienne feuille avec ce nouvel écran : la feuille est relue une fois avec lui. */
 const STYLES='/dashboards/v44/bridge/transaction-forms.css',dressed=new WeakSet();
 function freshStyles(doc){
  const old=[...doc.querySelectorAll('link[rel=stylesheet][href^="'+STYLES+'"]')];if(!old.length||dressed.has(doc))return;dressed.add(doc);
  const link=doc.createElement('link');link.rel='stylesheet';link.href=STYLES+'?v='+Date.now();link.onload=()=>old.forEach(x=>x.remove());link.onerror=()=>link.remove();old[old.length-1].after(link);
 }
 function kit(host,win){
  const doc=host.ownerDocument;host.dataset.v44ToValidate='';freshStyles(doc);
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  // [libellé, empreinte] : l'empreinte (data-geste) reste quand le libellé change.
  const btn=(label,parent,fn,cls)=>{const [text,geste]=Array.isArray(label)?label:[label];const n=el('button',text,parent,cls);if(geste)n.dataset.geste=geste;n.type='button';if(cls==='tv-back'){n.setAttribute('aria-label','Fermer la fiche');n.title='Fermer la fiche';}n.addEventListener('click',fn);return n;};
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
  try{if(typeof raw!=='string'||!raw.trim())return null;if(blob&&raw.length<=6990572&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(raw))return raw;const u=new win.URL(raw,win.location.href);return (u.protocol==='https:'||(['http:','https:'].includes(u.protocol)&&u.origin===win.location.origin)||(blob&&u.protocol==='blob:'&&u.origin===win.location.origin))&&!u.username&&!u.password?u.href:null;}catch(_){return null;}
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
 // Le poste Direction est un poste ordinateur ; le responsable, lui, crée et publie au téléphone.
 function markFiche(sheet,el,{mobile=false}={}){sheet.dialog.dataset.ficheV3a='';if(mobile){sheet.dialog.dataset.ficheMobile='';return;}const gate=el('p','La fiche universelle est disponible dans le back-office sur ordinateur.',sheet.dialog,'tv-v3a-desktop-only');gate.setAttribute('role','status');sheet.dialog.insertBefore(gate,sheet.content);}
 function focusSheet(card,win){win.requestAnimationFrame(()=>{const dialog=card.closest('.tv-sheet-dialog');if(!dialog?.isConnected)return;if(!dialog.open)dialog.showModal();dialog.querySelector('.tv-sheet-content').scrollTop=0;dialog.querySelector('.tv-back').focus({preventScroll:true});});}
 function mirrorStatus(body,status,text,bad){status.textContent=text;status.classList.toggle('is-error',bad);const n=body.querySelector('.tv-sheet-dialog .tv-sheet-footer .tv-status');if(n){n.textContent=text;n.classList.toggle('is-error',bad);}}
 // Rubriques de la saisie : une à la fois, sans dépliant. Un bloc '*' reste toujours visible.
 const RUBRIQUES={produit:['Produit','fiche.rubrique-produit'],photos:['Photos','fiche.rubrique-photos'],variantes:['Variantes','fiche.rubrique-variantes'],prix:['Prix','fiche.rubrique-prix'],fournisseur:['Fournisseur','fiche.rubrique-fournisseur'],logistique:['Logistique','fiche.rubrique-logistique']};
 function rubriques(editor,{el,btn}){
  const nav=el('div',null,null,'tabs tv-rubriques');nav.setAttribute('role','group');nav.setAttribute('aria-label','Rubriques de la fiche');let current='produit';
  // Tout bloc ajouté depuis l'appel précédent appartient à cette rubrique.
  const take=key=>{for(const node of editor.children)if(node!==nav&&!node.dataset.rubrique)node.dataset.rubrique=key;};
  const show=key=>{if(![...nav.children].some(b=>b.dataset.rubriqueCible===key))return;current=key;for(const node of editor.children)if(node!==nav)node.classList.toggle('tv-rubrique-off',node.dataset.rubrique!=='*'&&node.dataset.rubrique!==key);for(const b of nav.children)b.setAttribute('aria-pressed',String(b.dataset.rubriqueCible===key));};
  const ready=before=>{for(const [key,label] of Object.entries(RUBRIQUES))if([...editor.children].some(node=>node.dataset.rubrique===key)){const b=btn(label,nav,()=>show(key));b.dataset.rubriqueCible=key;}if(before)before.after(nav);else editor.prepend(nav);show(current);};
  return {take,show,ready,refresh:()=>show(current)};
 }
 /** Un seul bouton : la fiche montre la page client ; « Modifier » ouvre la saisie à gauche, puis ramène à la fiche. */
 function sheetMode(sheet,initial,{btn}){
  const set=mode=>{const editing=mode==='modifier';sheet.dialog.dataset.ficheMode=mode;toggle.textContent=editing?'Revenir à la fiche':'Modifier';toggle.setAttribute('aria-pressed',String(editing));};
  const get=()=>sheet.dialog.dataset.ficheMode,toggle=btn(['Modifier','fiche.modifier'],null,()=>set(get()==='modifier'?'voir':'modifier'),'tv-mode');
  sheet.cross.before(toggle);set(initial);return {set,get};
 }
 /** Onglet Fournisseur : les mêmes blocs, dans le même ordre, à la création (Hub ou locale) et sur une fiche existante. */
 const BLOCS={fournisseur:'Fournisseur',achat:'Achat',logistique:'Logistique et douane',references:'Références'};
 function bloc(parent,key,{el}){const s=el('section',null,parent,'tv-v3a-line tv-bloc');s.dataset.bloc=key;el('h2',BLOCS[key],s);const grid=el('dl',null,s,'tv-field-grid');
  return {s,grid,tile:(label,value,{note='',tone='',wide=false}={})=>{const t=el('div',null,grid,'tv-data-field'+(wide?' is-wide':'')+(tone?' is-'+tone:''));el('dt',label,t);const d=el('dd',null,t);if(value!=null)el('span',value,d,'tv-field-value');if(note)el('small',note,d,'tv-field-subtle');return d;}};}
 /** Dépôt de fichiers : glisser, ou cliquer pour choisir. Même zone à la création, à la validation et après. */
 function dropZone(parent,{label,hint,accept,geste,name,onFiles},{el,btn}){
  const zone=el('div',null,parent,'tv-v3a-drop tv-drop'),input=el('input',null,zone);input.type='file';input.multiple=true;input.accept=accept;input.hidden=true;if(name)input.dataset.files=name;
  btn([label,geste],zone,()=>input.click());el('small',hint,zone,'tv-note');
  const send=files=>{const list=[...files];if(list.length)void onFiles(list);};
  input.addEventListener('change',()=>{send(input.files);input.value='';});
  zone.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('is-dragover');});zone.addEventListener('dragleave',()=>zone.classList.remove('is-dragover'));
  zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('is-dragover');send(e.dataTransfer.files);});return zone;
 }
 /** Photo ramenée à 1200 px en WebP avant l'envoi : une photo de téléphone passe toujours sous la limite du serveur. */
 async function optimizePhoto(file,win){
  const url=await new Promise((resolve,reject)=>{const reader=new win.FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('photo illisible'));reader.readAsDataURL(file);});
  const image=new win.Image();image.src=url;try{await image.decode();}catch{throw Error('photo illisible');}
  const scale=Math.min(1,1200/Math.max(image.naturalWidth,image.naturalHeight)),canvas=win.document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.86));if(!blob)throw Error('photo illisible');
  return new win.File([blob],String(file.name||'photo').replace(/\.[^.]*$/,'')+'.webp',{type:'image/webp'});
 }
 // Same source of truth as the real boutique, never translate SKU keys/values sent to business services.
 let optionDisplayPromise;
 function optionLabels(win){if(!optionDisplayPromise)optionDisplayPromise=import('/boutique/js/modal-option-display.js').catch(()=>{optionDisplayPromise=null;return null;});return optionDisplayPromise;}
 function formatChoices(choices,formatter){
  return (choices||[]).map(c=>{const axis={key:c.axis,display_name:c.display_name,values:(c.values||[]).map(value=>({value}))};return {axis:formatter?formatter.displayAxisLabel(axis):c.axis,values:(c.values||[]).map(v=>formatter?formatter.displayOption(axis,v):v)};});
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
  const box=el('div',null,parent,'tv-v3a-line tv-media-panel'),head=el('div',null,box,'tv-v3a-row');el('h2','Photos et vidéos',head);const count=el('small','',head,'tv-note'),grid=el('div',null,box,'tv-v3a-gallery tv-media-grid');
  const pageSize=20,tiles=new Map(),painted=new Map();let page=0,focused=(photos.filter(f=>f.fresh||f.staged).at(-1)||photos.find(f=>!removed.has(f.id))||photos[0])?.id??null;
  const nav=el('div',null,box,'tv-v3a-row tv-media-nav'),prev=btn('‹',nav,()=>{page--;repaint();}),counter=el('span','',nav),next=btn('›',nav,()=>{page++;repaint();});prev.setAttribute('aria-label','Photos précédentes');next.setAttribute('aria-label','Photos suivantes');
  // Une barre pour la photo choisie, au lieu de deux boutons sous chacune.
  const bar=el('div',null,box,'tv-v3a-row tv-media-bar'),picked=el('small','',bar,'tv-photo-state'),current=()=>photos.find(f=>f.id===focused),at=f=>photos.indexOf(f)+1;
  const cover=onCover?btn('Mettre en premier',bar,()=>{if(focused&&!removed.has(focused)){onCover(focused);repaint();}},'tv-cover-action'):null;
  const enlarge=btn('Agrandir',bar,()=>{const f=current();if(f)showMedia(bar,{kind:'photo',url:f.url,label:'Photo '+at(f)},{el,btn,win});});
  const toggle=readOnly?null:btn('Retirer',bar,()=>{const f=current();if(!f)return;if(removed.has(f.id))removed.delete(f.id);else removed.add(f.id);repaint();onChange();},'tv-media-toggle');
  const repaint=()=>{const kept=photos.filter(f=>!removed.has(f.id)),primary=kept[0]?.id,f=current(),out=f&&removed.has(f.id);
   count.textContent=photos.length?(readOnly?photos.length+(photos.length>1?' photos':' photo'):kept.length+' / '+photos.length+' sélectionnées · '+kept.filter(x=>photoStatus(x)==='À vérifier').length+' à vérifier'):'Aucune photo';
   bar.hidden=!f;if(f){picked.textContent='Photo '+at(f)+(out?' · écartée':f.id===primary?' · principale':'')+(readOnly?'':' · '+photoStatus(f).toLowerCase());enlarge.setAttribute('aria-label','Agrandir photo '+at(f));
    if(cover)cover.disabled=out||f.id===primary;if(toggle){toggle.textContent=f.text?'Texte signalé':out?'Remettre':'Retirer';toggle.disabled=!!f.text;toggle.setAttribute('aria-label',(out?'Remettre':'Retirer')+' photo '+at(f));}}
   photos.forEach(x=>{grid.append(tiles.get(x.id));painted.get(x.id)();});grid.append(videoTile);
   const all=[...photos.map(x=>tiles.get(x.id)),...(video?[videoTile]:[])],max=Math.max(1,Math.ceil(all.length/pageSize));page=Math.max(0,Math.min(max-1,page));for(const [i,t] of all.entries())t.hidden=i<page*pageSize||i>=(page+1)*pageSize;if(!video)videoTile.hidden=true;nav.hidden=max<=1;counter.textContent=(page+1)+' / '+max;prev.disabled=page===0;next.disabled=page===max-1;
  };
  photos.forEach((f,i)=>{const tile=el('div',null,grid,'tv-v3a-tile tv-media-tile');tiles.set(f.id,tile);tile.dataset.mediaId=String(f.id);
   const thumb=btn(null,tile,()=>{focused=f.id;if(!removed.has(f.id))onSelect(f.url);repaint();},'tv-v3a-thumb');thumb.setAttribute('aria-label','Sélectionner photo '+(i+1));const img=el('img',null,thumb);img.src=f.url;img.alt='Photo '+(i+1);img.loading='lazy';
   if(f.option_values&&Object.keys(f.option_values).length)optionLabels(win).then(fmt=>{thumb.title=fmt?.displayCombo?fmt.displayCombo(f.option_values):Object.values(f.option_values).join(' · ');});
   painted.set(f.id,()=>{const out=removed.has(f.id);tile.classList.toggle('is-out',out);tile.classList.toggle('is-cover',photos.find(x=>!removed.has(x.id))?.id===f.id);tile.classList.toggle('is-focused',focused===f.id);tile.classList.toggle('is-unreviewed',!readOnly&&!out&&photoStatus(f)!=='Relue');thumb.setAttribute('aria-pressed',String(focused===f.id));});
  });
  const videoTile=el('div',null,grid,'tv-v3a-tile tv-media-tile tv-media-video'),decision=el('div',null,box,'tv-v3a-row');decision.hidden=true;
  function setVideo(v){video=v;videoTile.replaceChildren();decision.replaceChildren();decision.hidden=!video;if(video){const play=btn(null,videoTile,()=>showMedia(videoTile,{kind:'video',url:video.url},{el,btn,win}),'tv-v3a-thumb');play.setAttribute('aria-label','Visionner la vidéo');if(video.poster_url){const poster=el('img',null,play);poster.src=video.poster_url;poster.alt='';}el('span','▶',play,'tv-play');
    el('small','Vidéo · '+(({APPROVED:'validée',REJECTED:'écartée',PENDING:'à vérifier'})[video.state]||'à vérifier'),decision,'tv-photo-state');
    if(onVideo){const select=el('select',null,decision,'tv-video-decision');select.setAttribute('aria-label','Décision sur la vidéo');for(const [v,l] of [['','Sans décision'],['APPROVED','Garder — vérifiée'],['REJECTED','Écarter']])el('option',l,select).value=v;select.value='';select.addEventListener('change',()=>{if(select.value==='APPROVED'&&!win.confirm('Confirmez-vous avoir regardé la vidéo et vérifié qu’elle montre bien ce produit ?'))select.value='';onVideo(select.value);});}}repaint();}
  setVideo(video);return {setVideo,repaint,box};
 }
 function previewSheet(left,read,{el,btn,win}){
  const host=el('div',null,null,'tv-preview');left.prepend(host);
  const toolbar=el('div',null,host,'tv-v3a-row');el('h2','Aperçu boutique',toolbar);
  let mode=win.innerWidth<980?'mobile':'desktop',frame=null,last='',observer=null,failed=false,ready=false,selected=null,full=false;const buttons={};
  const room=el('div',null,host,'tv-preview-room'),stage=el('div',null,room,'tv-preview-stage'),notice=el('p','Chargement du moteur PDP…',stage,'tv-note');
  el('small','Brouillon · prix, stock et publication non certifiés.',host,'tv-note');
  // La page client est affichée entière : elle prend la largeur et la hauteur disponibles, sans barre de défilement.
  const fit=()=>{if(!frame?.isConnected)return;const width=room.clientWidth,phone=win.innerWidth<980&&!full,height=phone?0:room.clientHeight;if(!width)return;
   const w=mode==='desktop'?(full?Math.max(1024,Math.min(1440,width)):1280):390,natural=mode==='desktop'?900:844;
   const h=mode==='desktop'&&height?Math.max(760,Math.min(1000,Math.round(w*height/width))):natural,scale=Math.min(1,width/w,height?height/h:1);
   stage.style.setProperty('--pdp-width',w+'px');stage.style.setProperty('--pdp-height',h+'px');stage.style.setProperty('--pdp-scale',String(scale));stage.style.width=Math.floor(w*scale)+'px';stage.style.height=Math.floor(h*scale)+'px';};
  for(const [k,l] of [['desktop','Desktop'],['mobile','Mobile']]){const b=btn(l,toolbar,()=>{mode=k;host.dataset.previewMode=mode;for(const [key,n] of Object.entries(buttons))n.setAttribute('aria-pressed',String(key===mode));fit();});buttons[k]=b;b.setAttribute('aria-pressed',String(k===mode));}
  host.dataset.previewMode=mode;
  const expand=btn('Voir en taille réelle',toolbar,()=>{full=!full;host.dataset.fullscreen=String(full);expand.textContent=full?'Réduire':'Voir en taille réelle';expand.setAttribute('aria-pressed',String(full));fit();});
  expand.setAttribute('aria-pressed','false');
  host.addEventListener('keydown',e=>{if(full&&e.key==='Escape'){e.preventDefault();e.stopPropagation();expand.click();expand.focus();}},true);
  function paint(){if(!host.isConnected||!ready||failed)return;const data=read(),key=JSON.stringify(data,(k,v)=>typeof v==='string'&&v.startsWith('data:')?v.length+v.slice(-48):v);if(last===key)return;try{frame.contentWindow.KomercePdpDraftPreview.render(data);last=key;}catch(e){fail(e);}}
  function fail(e){failed=true;ready=false;frame?.remove();stage.style.height='auto';notice.hidden=false;notice.textContent='Moteur PDP indisponible : aperçu non certifiable.';win.console.warn('[Fiche V3b]',e);}
  if(!boutiqueTemplate)boutiqueTemplate=win.fetch('/boutique/',{credentials:'same-origin',cache:'no-store'}).then(async r=>{
   if(!r.ok)throw Error('PDP HTTP');const parsed=new win.DOMParser().parseFromString(await r.text(),'text/html'),modal=parsed.querySelector('#k-modal');if(!modal?.querySelector('#k-modal-carousel-track')||!modal.querySelector('#k-modal-variants'))throw Error('PDP canonique absent');
   const z=modal.cloneNode(true),cart=parsed.querySelector('#k-side-cart'),slot=z.querySelector('#k-modal-cart-slot');
   if(!cart||!slot||!z.querySelector('.k-modal-topbar')||!z.querySelector('.k-modal-actions'))throw Error('Coque boutique canonique absente');
   const cartClone=cart.cloneNode(true);cartClone.classList.add('k-side-cart--in-modal');slot.append(cartClone);
   z.querySelectorAll('script,iframe,object,embed').forEach(n=>n.remove());z.querySelectorAll('*').forEach(n=>{for(const a of [...n.attributes])if(/^on/i.test(a.name))n.removeAttribute(a.name);});
   const links=[...parsed.querySelectorAll('link[href]')].map(n=>n.getAttribute('href')).filter(h=>/^\/boutique\/(?:css|build)\/dist\/(?:base|components|desktop)(?:-[0-9a-f]+)?\.css(?:\?[^"<>]*)?$/.test(h));if(!links.some(h=>/\/components[.-]/.test(h)))throw Error('CSS PDP absent');
   // Le staging sert la boutique construite (noms à empreinte) ; ses polices font partie du rendu.
   links.push(...[...parsed.querySelectorAll('link[href]')].map(n=>n.getAttribute('href')).filter(h=>/^https:\/\/fonts\.googleapis\.com\/css2\?[^"<>]+$/.test(h)));
   return {markup:z.outerHTML,links:[...new Set(links)]};
  }).catch(e=>{boutiqueTemplate=null;throw e;});
  boutiqueTemplate.then(({markup,links})=>{
   if(!host.isConnected)return;frame=el('iframe',null,stage,'tv-preview-frame');frame.title='Aperçu PDP natif';frame.setAttribute('sandbox','allow-scripts allow-same-origin');frame.setAttribute('referrerpolicy','no-referrer');fit();
   const css=links.map(h=>'<link rel="stylesheet" href="'+h.replace(/&/g,'&amp;')+'">').join('');
   // No replacement of the native modal grid, topbar, scroll or actions. Only iframe containment and explicit non-commercial draft status.
   const shell='html,body{margin:0;width:100%;height:100%;overflow:hidden}#k-modal.k-modal{animation:none!important}#k-modal [hidden]{display:none!important}#k-modal .k-modal-price-row [data-draft-price]{font-size:0.92rem;font-weight:600;color:var(--text-muted)}#k-modal [data-draft-inert]{cursor:default}#k-modal #k-modal-selection-message{display:none!important}#k-modal #k-sc-items .k-sc-empty{padding:16px;text-align:center}@media(max-width:899px){#k-modal #k-modal-long-details,#k-modal #k-modal-enriched-content{display:none!important}}';
   frame.addEventListener('load',()=>{if(!frame?.isConnected)return;let n=0;const wait=()=>{if(!frame?.isConnected)return;if(frame.contentWindow.KomercePdpDraftPreview){ready=true;notice.hidden=true;
    frame.contentWindow.KomercePdpDraftPreview.onSelection((choices,mediaIds)=>{
     const editor=host.closest('.tv-fiche-v3a')?.querySelector('[data-fiche-pane=editor]');
     if(!editor)return;
     for(const b of editor.querySelectorAll('[data-pdp-choice-axis]'))b.setAttribute('aria-pressed',String(choices[b.dataset.pdpChoiceAxis]===b.dataset.pdpChoiceValue));
     for(const t of editor.querySelectorAll('[data-media-id]'))t.classList.toggle('is-preview-related',Object.keys(choices).length>0&&mediaIds.includes(t.dataset.mediaId));
    });
    // Toucher un élément de la page client ouvre sa rubrique dans la saisie.
    frame.contentDocument?.addEventListener('click',e=>{const zone=[['#k-modal-variants','variantes'],['.k-modal-price-row,#k-modal-price','prix'],['#k-modal-carousel,[class*=thumb]','photos'],['#k-modal-name,#k-modal-desc,#k-modal-details,#k-modal-long-details,#k-modal-sku,[class*=fact]','produit']].find(([css])=>e.target.closest?.(css));if(zone)host.dispatchEvent(new win.CustomEvent('tv-rubrique',{bubbles:true,detail:zone[1]}));},true);
    paint();if(selected)frame.contentWindow.KomercePdpDraftPreview.selectPhoto(selected);fit();}else if(++n<100)win.setTimeout(wait,100);else fail(Error('PDP module absent'));};wait();},{once:true});
   const origin=win.location.origin;frame.srcdoc='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src '+origin+'; style-src '+origin+' https://fonts.googleapis.com \'unsafe-inline\'; img-src '+origin+' https: blob: data:; font-src '+origin+' https://fonts.gstatic.com data:; media-src '+origin+' https: blob:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">'+css+'<style>'+shell+'</style></head><body class="modal-open"><div id="k-modal-overlay" class="k-modal-overlay open">'+markup+'</div><script type="module" src="/boutique/js/b-pdp-draft-preview.js"><\/script></body></html>';
   if(win.ResizeObserver){observer=new win.ResizeObserver(()=>{if(!host.isConnected){observer.disconnect();return;}fit();});observer.observe(room);}
  }).catch(fail);
  paint.select=url=>{selected=url;if(ready)frame.contentWindow.KomercePdpDraftPreview.selectPhoto(url);};
  paint.choose=(axis,value)=>{selected=null;if(ready)frame.contentWindow.KomercePdpDraftPreview.choose(axis,value);};
  return paint;
 }
 /** Couleurs reconnues à la saisie ; un mot inconnu reste accepté, sans pastille. */
 const TINTS={blanc:'#fff',noir:'#1b1b1b',rouge:'#c62828',bleu:'#2159b5','bleu nuit':'#182447','bleu marine':'#182447','bleu ciel':'#8cc3ea',vert:'#2e7d44',jaune:'#f2c230',orange:'#ef7d22',rose:'#e889a8',violet:'#73419b',marron:'#6d4630',gris:'#8d8d8d',beige:'#dcc7a2',creme:'#f5ecd7',dore:'#c79a3b',argente:'#bfc3c8',turquoise:'#25a8a4',bordeaux:'#741526',kaki:'#77754a',multicolore:'linear-gradient(135deg,#c62828,#f2c230,#2159b5)',black:'#1b1b1b',white:'#fff',red:'#c62828',blue:'#2159b5',green:'#2e7d44',pink:'#e889a8',grey:'#8d8d8d'};
 const SIZES=['XXS','XS','S','M','L','XL','XXL','XXXL'],SHADES=/ (?:nuit|marine|ciel|roi|clair|fonce|pastel)$/;
 const SIZE_SETS={'S à XL':['S','M','L','XL'],'XS à XXL':['XS','S','M','L','XL','XXL'],'36 à 44':['36','38','40','42','44'],'2 à 12 ans':['2 ans','4 ans','6 ans','8 ans','10 ans','12 ans']};
 const plain=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const tintOf=x=>{const k=plain(x);for(const c of [k,k.replace(SHADES,'')])for(const v of [c,c.replace(/e$/,''),c.replace(/che$/,'c'),c.replace(/te$/,'t')])if(TINTS[v])return TINTS[v];return null;};
 const isSize=x=>SIZES.includes(x.trim().toUpperCase())||/^(?:taille unique|\d+(?:[.,]\d+)? ?(?:ans|mois|cm|m))$/i.test(x.trim());
 const isNumber=x=>/^\d+(?:[.,]\d+)?$/.test(x);
 const tidy=x=>{const t=String(x||'').trim().replace(/\s+/g,' ').slice(0,40);return SIZES.includes(t.toUpperCase())?t.toUpperCase():t.charAt(0).toUpperCase()+t.slice(1);};
 /**
  * Lit une liste tapée ou collée (texte, réponse d'un assistant, lignes de tableur) et la range dans `model`.
  * Rien n'est inventé : un mot inconnu devient une couleur ou un modèle selon ce que la personne a choisi.
  */
 function readVariantList(model,source){
  const cells=[];
  const addRow=(name,axis)=>{const t=tidy(name);if(!t)return null;if(!model.axis)model.axis=axis;const old=model.rows.find(x=>plain(x.name)===plain(t));if(old)return old;const row={name:t,off:[]};model.rows.push(row);return row;};
  const addSize=name=>{const t=tidy(name);if(!t)return null;model.sized=true;const old=model.sizes.find(x=>plain(x)===plain(t));if(old)return old;model.sizes.push(t);if(model.sizes.every(x=>SIZES.includes(x)))model.sizes.sort((a,b)=>SIZES.indexOf(a)-SIZES.indexOf(b));return t;};
  for(let line of String(source||'').split(/\r?\n/)){
   line=line.replace(/^[\s*•-]+/,'').trim();if(!line)continue;let forced=null;
   const head=line.match(/^(couleurs?|tailles?|pointures?|mod[eè]les?)\s*:\s*(.*)$/i);
   if(head){forced=/^c/i.test(head[1])?'Couleur':/^m/i.test(head[1])?'Modèle':'Taille';line=head[2];}
   if(/à préciser/i.test(line))continue;
   if(!forced||forced==='Taille'){const range=line.match(/^(\w+)\s*(?:à|a|-|→)\s*(\w+)$/i);if(range){const a=SIZES.indexOf(range[1].toUpperCase()),b=SIZES.indexOf(range[2].toUpperCase()),x=Number(range[1]),y=Number(range[2]);
    if(a>=0&&b>a){SIZES.slice(a,b+1).forEach(addSize);continue;}
    if(x>0&&y>x&&y-x<=24){for(let i=x;i<=y;i+=x%2===0&&y%2===0?2:1)addSize(String(i));continue;}}}
   let parts=line.split(line.includes('\t')?/\t/:/[;|,/]+/).map(x=>x.trim()).filter(Boolean);
   // « Rouge 38 4 » : découpé aux espaces seulement si chaque mot est reconnu.
   if(parts.length===1&&!forced&&!tintOf(line)&&!isSize(line)){const words=line.split(/\s+/),out=[];for(let i=0;i<words.length;i++)out.push(words[i+1]&&tintOf(words[i])&&SHADES.test(' '+plain(words[i+1]))?words[i]+' '+words[++i]:words[i]);if(out.every(x=>tintOf(x)||isSize(x)||isNumber(x)))parts=out;}
   if(forced){for(const x of parts)if(forced==='Taille')addSize(x);else {model.axis||=forced;addRow(x,forced);}continue;}
   const tints=parts.filter(tintOf),sizes=parts.filter(isSize),numbers=parts.filter(isNumber),words=parts.filter(x=>!tintOf(x)&&!isSize(x)&&!isNumber(x)&&!/^(couleurs?|tailles?|modeles?|pieces?|quantites?|prix)$/.test(plain(x)));
   const names=[...tints,...words];
   // Une ligne de tableur : un choix, une taille, puis pièces et prix d'achat.
   if(numbers.length&&names.length<=1&&sizes.length<=1&&names.length+sizes.length>0){if(names.length&&!sizes.length&&numbers.length>1)sizes.push(numbers.shift());
    const row=names[0]?addRow(names[0],tints.length?'Couleur':'Modèle'):null,size=sizes[0]?addSize(sizes[0]):null;cells.push({row,size,pieces:numbers[0],price:numbers[1]});continue;}
   for(const x of parts)if(tints.includes(x))addRow(x,'Couleur');else if(sizes.includes(x))addSize(x);else if(words.includes(x))addRow(x,'Modèle');else if(isNumber(x))addSize(x);
  }
  for(const row of new Set(cells.map(c=>c.row).filter(Boolean))){const mine=cells.filter(c=>c.row===row&&c.size);if(mine.length)row.off=model.sizes.filter(x=>!mine.some(c=>c.size===x));}
  for(const c of cells)model.data[variantKey(c.row?.name,c.size)]={...(model.data[variantKey(c.row?.name,c.size)]||{}),pieces:c.pieces,...(c.price?{price:c.price}:{})};
  return model;
 }
 const variantKey=(name,size)=>(name||'')+'|'+(size||'');
 /** Variantes réellement disponibles : chaque couleur (ou modèle) avec ses seules tailles cochées. */
 function variantCombos(model){
  const rows=model.axis&&model.rows.length?model.rows:[null],sizes=model.sized&&model.sizes.length?model.sizes:[null];
  return rows.flatMap(row=>sizes.filter(size=>!size||!row||!row.off.includes(size)).map(size=>({key:variantKey(row?.name,size),label:[row?.name,size].filter(Boolean).join(' · '),options:{...(row?{[model.axis]:row.name}:{}),...(size?{Taille:size}:{})}}))).filter(x=>x.label);
 }
 /** Saisie des variantes : on dit ce qui existe, on colle la liste, on touche les tailles disponibles. L'aperçu client suit. */
 function variantEditor(host,{el,btn,win,media,onChange,onSelect,productName}){
  let model={axis:null,sized:false,rows:[],sizes:[],data:{}},moving=null,detailed=false;const past=[],byHand=new Map(),autos=new Map();
  const doc=host.ownerDocument,box=el('div',null,host,'tv-var'),choices=el('div',null,box,'tv-var-kinds');
  const row=el('div',null,box,'tv-var-paste'),label=el('label','Ajouter ou coller',row),input=el('textarea',null,label);input.rows=2;input.placeholder='Bordeaux, Vert, Bleu nuit\nS à XL';
  const tools=el('div',null,box,'tv-v3a-row'),body=el('div',null,box,'tv-var-body');
  const keep=()=>{past.push(JSON.stringify(model));if(past.length>30)past.shift();};
  const photoOf=entry=>{const name=byHand.has(entry)?byHand.get(entry):autos.get(entry)||'';return model.axis&&model.rows.some(x=>x.name===name)?name:'';};
  // Une photo se range seule quand son nom de fichier contient la couleur ; le nom le plus long gagne (« bleu nuit » avant « bleu »).
  const sortPhotos=()=>{const names=model.rows.map(x=>x.name).sort((a,b)=>b.length-a.length);for(const entry of media.photos()){const name=names.find(x=>(' '+plain(entry.original)+' ').includes(' '+plain(x)+' '));if(name)autos.set(entry,name);else autos.delete(entry);}};
  const change=()=>{sortPhotos();paint();onChange();};
  const range=()=>{if(!input.value.trim())return;keep();readVariantList(model,input.value);input.value='';change();const last=model.rows[model.rows.length-1];if(last)onSelect(model.axis,last.name);};
  btn('Ranger',tools,range);const undo=btn('Annuler',tools,()=>{if(past.length){model=JSON.parse(past.pop());change();}});
  btn('Copier la demande pour GPT',tools,async e=>{const ask='Pour le produit « '+(productName()||'à préciser')+' », prépare les variantes et les photos.\n1. Réponds seulement avec ces lignes :\nCouleurs : couleur 1, couleur 2\nTailles : S, M, L\nSi les tailles diffèrent selon la couleur, ou si tu connais les quantités, ajoute une ligne par variante : couleur, taille, nombre de pièces\n2. Nomme chaque photo avec sa couleur, par exemple : produit-bordeaux-face.webp\nN’invente ni couleur, ni taille, ni quantité : écris « à préciser ».';
   try{await win.navigator.clipboard.writeText(ask);status.textContent='Demande copiée. Collez ensuite la réponse ici.';}catch{input.value=ask;input.select();status.textContent='Copiez ce texte pour GPT, puis collez sa réponse ici.';}});
  const status=el('p','',box,'tv-note');status.setAttribute('role','status');tools.after(status);
  input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();range();}});
  // Un texte collé est rangé tout de suite ; des fichiers collés suivent le chemin des photos.
  input.addEventListener('paste',e=>{if(!e.clipboardData?.files?.length)win.setTimeout(range);});
  const place=(entry,name)=>{byHand.set(entry,name);moving=null;change();if(name)onSelect(model.axis,name);};
  const thumb=(entry,parent)=>{const b=btn(null,parent,()=>{moving=moving===entry?null:entry;paint();},'tv-var-photo');b.setAttribute('aria-label','Déplacer '+entry.original);b.setAttribute('aria-pressed',String(moving===entry));const img=el('img',null,b);img.src=media.url(entry);img.alt='';b.draggable=true;b.addEventListener('dragstart',e=>{moving=entry;e.dataTransfer.setData('text/plain',entry.original);});return b;};
  const target=(node,name)=>{node.addEventListener('dragover',e=>{e.preventDefault();node.classList.add('is-dragover');});node.addEventListener('dragleave',()=>node.classList.remove('is-dragover'));node.addEventListener('drop',e=>{e.preventDefault();node.classList.remove('is-dragover');const files=[...e.dataTransfer.files];if(files.length)void media.add(files,name);else if(moving)place(moving,name);});};
  function paint(){
   choices.replaceChildren();undo.disabled=!past.length;
   for(const [key,text] of [['Couleur','Couleurs'],['Taille','Tailles'],['Modèle','Autre (motif, forme)']]){const on=key==='Taille'?model.sized:model.axis===key;const b=btn(text,choices,()=>{keep();if(key==='Taille'){model.sized=!on;if(on){model.sizes=[];for(const x of model.rows)x.off=[];}}else if(on){model.axis=null;model.rows=[];}else model.axis=key;model.data=on?{}:model.data;change();input.focus();});b.setAttribute('aria-pressed',String(on));}
   body.replaceChildren();
   if(model.sized){const line=el('div',null,body,'tv-v3a-row');el('h3','Tailles',line);if(model.sizes.length)for(const size of model.sizes){const b=btn(size+' ×',line,()=>{keep();model.sizes=model.sizes.filter(x=>x!==size);for(const x of model.rows)x.off=x.off.filter(o=>o!==size);change();});b.setAttribute('aria-label','Retirer la taille '+size);}
    else for(const name of Object.keys(SIZE_SETS))btn(name,line,()=>{keep();model.sizes=[...SIZE_SETS[name]];change();});}
   if(model.axis){
    if(!model.rows.length)el('small',model.axis==='Couleur'?'Écrivez les couleurs ci-dessus.':'Écrivez les modèles ci-dessus.',body,'tv-note');
    for(const item of model.rows){const card=el('div',null,body,'tv-var-row');card.dataset.variantRow=item.name;target(card,item.name);const top=el('div',null,card,'tv-v3a-row');
     const pick=btn(null,top,()=>onSelect(model.axis,item.name),'tv-var-name');pick.dataset.pdpChoiceAxis=model.axis;pick.dataset.pdpChoiceValue=item.name;const tint=model.axis==='Couleur'&&tintOf(item.name);if(tint)el('span',null,pick,'tv-var-dot').style.background=tint;el('span',item.name,pick);
     if(moving)btn('Placer ici',top,()=>place(moving,item.name)).setAttribute('aria-label','Placer la photo sur '+item.name);else{for(const entry of media.photos())if(photoOf(entry)===item.name)thumb(entry,top);btn('+ Photo',top,()=>media.choose(item.name)).setAttribute('aria-label','Ajouter des photos à '+item.name);}
     btn('×',top,()=>{keep();model.rows=model.rows.filter(x=>x!==item);change();}).setAttribute('aria-label','Retirer '+item.name);
     if(model.sized&&model.sizes.length){const sizes=el('div',null,card,'tv-var-sizes');sizes.setAttribute('role','group');sizes.setAttribute('aria-label','Tailles disponibles en '+item.name);for(const size of model.sizes){const on=!item.off.includes(size);const b=btn(size,sizes,()=>{keep();item.off=on?[...item.off,size]:item.off.filter(x=>x!==size);change();onSelect(model.axis,item.name);});b.setAttribute('aria-pressed',String(on));}if(item.off.length===model.sizes.length)el('small','Aucune taille disponible : ce choix ne sera pas enregistré.',card,'tv-note');}
    }
    const common=media.photos().filter(x=>!photoOf(x));if(model.rows.length&&media.photos().length){const tray=el('div',null,body,'tv-var-row is-common');target(tray,'');const line=el('div',null,tray,'tv-v3a-row');el('h3','Photos communes',line);if(moving)btn('Placer ici',line,()=>place(moving,'')).setAttribute('aria-label','Placer la photo dans les photos communes');else for(const entry of common)thumb(entry,line);el('small',moving?'Choisissez où placer cette photo.':'Glissez une photo sur sa couleur, ou touchez-la puis « Placer ici ».',tray,'tv-note');}
   }
   const combos=variantCombos(model);if(!combos.length)return;
   const sheet=el('div',null,body,'tv-var-stock'),head=el('div',null,sheet,'tv-v3a-row');el('h3',combos.length+(combos.length>1?' variantes':' variante'),head);el('small','Pièces : facultatif pour un brouillon.',head,'tv-note');
   if(combos.length>60)el('p','60 variantes au plus : retirez-en '+(combos.length-60)+'.',sheet,'tv-note is-error');
   const cell=(parent,c,field,aria,numeric)=>{const i=el('input',null,parent);i.value=model.data[c.key]?.[field]||'';if(numeric)i.inputMode='decimal';else i.maxLength=120;i.setAttribute('aria-label',aria+' '+c.label);i.addEventListener('input',()=>{(model.data[c.key]||={})[field]=i.value.trim();});return i;};
   const table=el('table',null,sheet),top=el('tr',null,el('thead',null,table)),rows=el('tbody',null,table),grid=!detailed&&model.axis&&model.rows.length&&model.sized&&model.sizes.length;
   for(const text of grid?['',...model.sizes]:detailed?['Variante','Pièces','Prix d’achat','Référence']:['Variante','Pièces'])el('th',text,top);
   if(grid)for(const item of model.rows){const line=el('tr',null,rows);el('th',item.name,line);for(const size of model.sizes){const c=combos.find(x=>x.key===variantKey(item.name,size)),td=el('td',null,line);if(c)cell(td,c,'pieces','Pièces',true);else el('span','—',td);}}
   else for(const c of combos){const line=el('tr',null,rows);el('th',c.label,line);cell(el('td',null,line),c,'pieces','Pièces',true);if(detailed){cell(el('td',null,line),c,'price','Prix d’achat',true);cell(el('td',null,line),c,'reference','Référence fournisseur');}}
   btn(detailed?'Masquer prix et références':'Prix ou référence par variante',sheet,()=>{detailed=!detailed;paint();});
  }
  paint();
  return {repaint:change,hand:(entry,name)=>byHand.set(entry,name),handOf:entry=>byHand.has(entry)?byHand.get(entry):null,state:()=>JSON.parse(JSON.stringify(model)),load:saved=>{model=saved;change();},
   list:()=>variantCombos(model).map(c=>({...c,...(model.data[c.key]||{})})),
   photo:entry=>{const name=photoOf(entry);return name&&variantCombos(model).some(c=>c.options[model.axis]===name)?name:'';},
   preview:images=>{const combos=variantCombos(model),axes=[...new Set(combos.flatMap(c=>Object.keys(c.options)))];
    return {choices:axes.map(axis=>({axis,values:[...new Set(combos.map(c=>c.options[axis]))]})),combinations:combos.map(c=>({option_values:c.options,media_ids:images.filter(x=>x.choice&&x.choice===c.options[model.axis]).map(x=>x.id)})),
     images:images.map(x=>({...x,...(x.choice?{option_values:{[model.axis]:x.choice}}:{})}))};}};
 }
 /**
  * Fiches commencées, gardées dans ce navigateur : textes, variantes, photos, justificatifs et vidéo.
  * Rien n'est exigé pour garder ; rien ne part au serveur avant que la personne enregistre.
  */
 const drafts={
  open(win){return new Promise((ok,no)=>{if(!win.indexedDB)return no(Error('stockage indisponible'));const q=win.indexedDB.open('komerce-fiches',1);q.onupgradeneeded=()=>{q.result.createObjectStore('fiches',{keyPath:'id'});q.result.createObjectStore('fichiers',{keyPath:'cle'});};q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);});},
  async run(win,mode,work){const db=await this.open(win);try{return await new Promise((ok,no)=>{const t=db.transaction(['fiches','fichiers'],mode),out=work(t.objectStore('fiches'),t.objectStore('fichiers'));t.oncomplete=()=>ok(out&&'result' in out?out.result:undefined);t.onerror=t.onabort=()=>no(t.error||Error('enregistrement refusé'));});}finally{db.close();}},
  // Un fichier n'est écrit qu'une fois : la frappe ne recopie ni photos ni vidéo.
  async save(win,record,files,written){const fresh=files.filter(x=>written.get(x.cle)!==x.file),keep=new Set(files.map(x=>x.cle)),gone=[...written.keys()].filter(k=>!keep.has(k));
   await this.run(win,'readwrite',(a,b)=>{for(const x of fresh)b.put({cle:record.id+'/'+x.cle,file:x.file});for(const k of gone)b.delete(record.id+'/'+k);a.put(record);});
   for(const x of fresh)written.set(x.cle,x.file);for(const k of gone)written.delete(k);},
  async list(win,base){return ((await this.run(win,'readonly',a=>a.getAll()))||[]).filter(x=>x.base===base).sort((a,b)=>b.at-a.at);},
  range:(win,id)=>win.IDBKeyRange.bound(id+'/',id+'/\uffff'),
  async files(win,id){return new Map(((await this.run(win,'readonly',(a,b)=>b.getAll(this.range(win,id))))||[]).map(x=>[x.cle.slice(id.length+1),x.file]));},
  remove(win,id){return this.run(win,'readwrite',(a,b)=>{a.delete(id);b.delete(this.range(win,id));});}
 };
 const SHARED='/api/product-sheet-drafts';
 const newDraftId=win=>{const b=win.crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');};
 /**
  * Fiches commencées : le serveur fait foi et les rend sur tout appareil. Le navigateur ne prend le relais que si le serveur ne répond pas.
  * `ctx` est l'écran qui ouvre la fiche ; ses sorties (Hub, marchés) viennent du serveur.
  */
 const shelfOf=ctx=>{const {win,call}=ctx,at=id=>SHARED+'/'+encodeURIComponent(id),send=async(url,method,body)=>{const res=await win.fetch(url,{method,credentials:'same-origin',headers:{Accept:'application/json'},body});if(!res.ok)throw Object.assign(Error((await res.json().catch(()=>null))?.error||'Enregistrement refusé ('+res.status+').'),{status:res.status});return res;};
  return {
   exits:()=>ctx.exits||=call(SHARED+'/destinations').then(x=>Array.isArray(x?.destinations)?x.destinations:[],()=>[]),
   async list(){const [far,near]=await Promise.all([call(SHARED).then(x=>Array.isArray(x?.drafts)?x.drafts:[],()=>[]),drafts.list(win,ctx.base).catch(()=>[])]);
    return [...far.map(x=>({...x,at:new Date(x.updated_at).getTime()})),...near.filter(x=>!far.some(y=>y.id===x.id)).map(x=>({id:x.id,name:x.fields?.name,at:x.at,photos:x.photos?.length||0,mine:true,near:x}))].sort((a,b)=>b.at-a.at);},
   async open(x){if(x.near)return {...x.near,revision:0,files:await drafts.files(win,x.id)};
    const d=await call(at(x.id)),files=new Map();await Promise.all(d.files.map(async f=>{const res=await send(at(d.id)+'/files/'+f.key,'GET');files.set(f.key,new win.File([await res.blob()],f.name,{type:f.type}));}));
    return {...d.payload,id:d.id,revision:d.revision,destination:d.destination,files,shared:true};},
   // Rend 'shared' ou 'near' ; un conflit remonte, pour ne jamais écraser le travail d'un collègue.
   async save(record,files,written,state){try{
     if(!(await this.exits()).length)throw Error('serveur indisponible');
     const out=await call(at(record.id),{...record,revision:state.revision});state.revision=out.revision;
     for(const x of files)if(written.get(x.cle)!==x.file){const form=new win.FormData();form.set(x.cle==='video'?'video':'image',x.file,x.file.name);await send(at(record.id)+(x.cle==='video'?'/video':'/files/'+x.cle),'POST',form);written.set(x.cle,x.file);}
     for(const k of [...written.keys()])if(!files.some(x=>x.cle===k)){await send(at(record.id)+'/files/'+k,'DELETE');written.delete(k);}
     void drafts.remove(win,record.id).catch(()=>{});return 'shared';
    }catch(error){if(error.status===409)throw error;await drafts.save(win,{...record,base:ctx.base},files,new Map());return 'near';}},
   async remove(x){await drafts.remove(win,x.id).catch(()=>{});if(!x.near)await send(at(x.id),'DELETE');}
  };};
 /** Ouvre la fiche vers sa sortie. Sans le droit de la finir, la personne la prépare puis la transmet. */
 async function openSheet(ctx,resume=null){
  const store=shelfOf(ctx),exits=(await store.exits()).map(x=>({...x})),home=exits.find(x=>x.key===(ctx.market||'HUB'));
  if(!home)return drawNewSheet(ctx.body,{...ctx,store,resume,exits:[]});
  Object.assign(home,{base:ctx.base,review_base:ctx.reviewUrl,can_finish:true});
  const exit=exits.find(x=>x.key===resume?.destination)||home;
  try{const form=exit===home?ctx.form:exit.can_finish?await ctx.call(exit.base+'/form'):{shelves:ctx.form.shelves,suppliers:[],currencies:exit.currencies};
   drawNewSheet(ctx.body,{...ctx,store,form,exit,exits,resume,base:exit.can_finish?exit.base:ctx.base,local:exit.key!=='HUB',submitUrl:exit.base,reviewUrl:exit.review_base,onExit:record=>openSheet(ctx,record),
    onDone:exit===home?ctx.onDone:async()=>{if(exit.key!=='HUB'&&ctx.onCountry){await ctx.onCountry(exit,'review');return;}ctx.onBack();ctx.say('Fiche créée · '+exit.label+'.');}});
  }catch(error){ctx.onBack();ctx.say(error.message,true);}
 }
 /** Bandeau au-dessus de la liste : reprendre ou supprimer une fiche commencée. */
 async function drawStarted(box,ctx,resume){
  const {el,btn,win}=ctx,store=shelfOf(ctx),turn=box.dataset.turn=String(Number(box.dataset.turn||0)+1),[found,exits]=await Promise.all([store.list(),store.exits()]);if(box.dataset.turn!==turn)return;
  box.replaceChildren();box.hidden=!found.length;box.className='tv-started';if(!found.length)return;
  el('strong',found.length>1?'Fiches commencées':'Fiche commencée',box);
  for(const x of found){const line=el('div',null,box,'tv-started-row'),title=x.name||'Sans nom',where=x.near?'sur cet ordinateur':exits.find(e=>e.key===x.destination)?.label||x.destination;
   el('span',[title,new Date(x.at).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),x.photos?x.photos+(x.photos>1?' photos':' photo'):'',where,x.mine===false&&x.author?'par '+x.author:''].filter(Boolean).join(' · '),line);
   btn('Reprendre',line,async e=>{e.currentTarget.disabled=true;try{resume(await store.open(x));}catch{el('small','Cette fiche ne peut pas être relue.',line);}},'is-primary').setAttribute('aria-label','Reprendre '+(x.name||'la fiche sans nom'));
   btn('Supprimer',line,async()=>{if(!win.confirm('Supprimer définitivement cette fiche commencée ?'))return;try{await store.remove(x);}catch(error){el('small',error.message,line);return;}void drawStarted(box,ctx,resume);}).setAttribute('aria-label','Supprimer '+(x.name||'la fiche sans nom'));}
 }
 /**
  * Atelier : une barre d'étapes, puis les produits en photo. Toute la carte ouvre la fiche.
  * Chaque étape se charge seule ; une panne reste dans la sienne et se dit. `ctx.step` garde l'étape au retour d'une fiche.
  */
 async function drawBoard(box,ctx,{resume,columns}){
  const {el,btn,win}=ctx,store=shelfOf(ctx);box.replaceChildren();
  const head=el('div',null,box,'tv-steps'),nav=el('div',null,head,'tv-steps-nav'),search=el('input',null,head),note=el('p','',box,'tv-note is-error'),grid=el('div',null,box,'tv-tiles');note.setAttribute('role','alert');
  nav.setAttribute('role','group');nav.setAttribute('aria-label','Étapes');search.type='search';search.placeholder='Nom ou référence';search.setAttribute('aria-label','Rechercher une fiche');grid.setAttribute('aria-live','polite');
  let max=24,chosen=Boolean(ctx.step);
  const steps=[{key:'started',title:'En cours',empty:'Aucune fiche commencée.'},...columns].map(s=>({...s,cards:null,total:null,error:null}));
  const shown=()=>steps.find(s=>s.key===ctx.step)||steps[0];
  const tally=s=>s.cards?String(s.total??s.cards.length)+(s.partial?'+':''):s.error?'!':'…';
  function paint(){
   if(!grid.isConnected)return;const now=shown(),q=search.value.trim().toLocaleLowerCase('fr'),cards=(now.cards||[]).filter(c=>[c.name,c.meta].join(' ').toLocaleLowerCase('fr').includes(q));
   for(const s of steps){s.tab.setAttribute('aria-pressed',String(s===now));s.count.textContent=tally(s);}
   search.hidden=!(now.cards?.length>6)&&!q;note.textContent=now.error||'';grid.setAttribute('aria-label',now.title);grid.replaceChildren();
   if(!now.cards){if(!now.error)el('p','Chargement…',grid,'tv-tiles-empty');return;}
   if(!cards.length){el('p',q?'Aucune fiche trouvée.':now.empty,grid,'tv-tiles-empty');return;}
   for(const c of cards.slice(0,max))tile(c);
   if(cards.length>max)btn('Voir les '+(cards.length-max)+' suivantes',grid,()=>{max+=24;paint();},'tv-tiles-more');
  }
  function tile(c){
   const own=el('article',null,grid,'tv-tile'),[label,go]=c.open,guard=work=>async e=>{const b=e.currentTarget;b.disabled=true;try{await work();}catch(error){note.textContent=error.message||'Action refusée.';}finally{b.disabled=false;}};
   const face=btn(null,own,guard(go),'tv-tile-open');face.setAttribute('aria-label',label+' : '+c.name);if(c.ref)face.dataset.productRef=c.ref;const photo=el('span',null,face,'tv-thumb');
   if(c.image){const img=el('img',null,photo);img.alt='';img.loading='lazy';img.addEventListener('error',()=>{img.remove();photo.dataset.missing='';});img.src=c.image;}else photo.dataset.missing='';
   el('strong',c.name,face);if(c.meta)el('small',c.meta,face);if(!c.more?.length)el('span',label,face,'tv-tile-go');
   if(c.more?.length){const row=el('div',null,own,'tv-tile-more');if(c.lead)el('small',c.lead,row);for(const [text,work] of c.more)btn(text,row,guard(work)).setAttribute('aria-label',text+' : '+c.name);}
  }
  for(const s of steps){s.tab=btn(null,nav,()=>{chosen=true;ctx.step=s.key;max=24;search.value='';paint();});el('span',s.title,s.tab);s.count=el('b','…',s.tab);}
  search.addEventListener('input',()=>{max=24;paint();});
  steps[0].load=async()=>{const [found,exits]=await Promise.all([store.list(),store.exits()]);
   return {cards:found.map(x=>({name:x.name||'Sans nom',image:x.cover?SHARED+'/'+encodeURIComponent(x.id)+'/files/'+x.cover:null,meta:[x.near?'Sur cet ordinateur':exits.find(e=>e.key===x.destination)?.label||x.destination,new Date(x.at).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),x.mine===false&&x.author?'par '+x.author:''].filter(Boolean).join(' · '),
    open:['Reprendre',async()=>resume(await store.open(x).catch(()=>{throw Error('Cette fiche ne peut pas être relue.');}))],
    more:[['Reprendre',async()=>resume(await store.open(x).catch(()=>{throw Error('Cette fiche ne peut pas être relue.');}))],['Supprimer',async()=>{if(!win.confirm('Supprimer définitivement cette fiche commencée ?'))return;await store.remove(x);await read(steps[0]);}]]}))};};
  const read=async s=>{try{Object.assign(s,{error:null,partial:false,total:null},await s.load());}catch(error){s.error=error.message||'Étape indisponible.';}
   // À l'arrivée, on montre la première étape qui attend un geste.
   if(!chosen&&steps.every(x=>x.cards||x.error)){chosen=true;ctx.step=(steps.find(x=>x.cards?.length)||steps[0]).key;}paint();};
  paint();await Promise.all(steps.map(read));
 }
 /** Module annexe, chargé à la demande. */
 const loadModule=(win,key,file,refusal)=>win[key]?Promise.resolve():new Promise((ok,ko)=>{const doc=win.document,s=doc.createElement('script');s.src='/dashboards/v44/bridge/'+file;s.onload=ok;s.onerror=()=>{s.remove();ko(Error(refusal));};doc.head.append(s);});
 function openKits(body,ctx){
  const {win,el}=ctx;body.replaceChildren(el('p','Chargement…'));
  const ready=loadModule(win,'V44Kits','kits.js','Les kits ne se chargent pas. Rechargez la page.');
  return ready.then(()=>win.V44Kits.mount(body,ctx)).catch(error=>{body.replaceChildren(el('p',error.message));});
 }
 const toCheck=(i,go,where='')=>({name:i.name||i.product_ref,meta:[where.replace(/^Local · /,''),i.product_ref].filter(Boolean).join(' · '),ref:i.product_ref,image:i.image_url,open:['Vérifier',go]});
 const exposureOf=market=>'/api/market-delegation/markets/'+encodeURIComponent(market)+'/catalog/exposure?price_state=undecided&price_page=1';
 /**
  * Nouvelle fiche, la même pour la Direction et le responsable : seulement ce que la personne est seule à savoir.
  * Référence, codes SKU, langue, description, douane et poids sont remplis ou laissés inconnus par le serveur.
  */
 function drawNewSheet(body,{el,btn,icon,call,win,form,base,local,market=null,submitUrl,reviewUrl,say,onDone,onBack,resume=null,store,exit=null,exits=[],onExit=null}){
  const finishes=exit?.can_finish!==false;
  body.replaceChildren();let send,refreshPreview=()=>{},processing=0,dirty=false,disposed=false;
  const sheet=sheetHeader(body,exits.length>1?'Nouvelle fiche produit':local?'Nouveau produit local':'Nouveau produit Hub','',()=>{if(!send?.disabled)void leave();},{el,btn});
  const card=el('form',null,sheet.content,'tv-card tv-fiche-v3a');card.id='tv-new-sheet-form';card.noValidate=true;markFiche(sheet,el,{mobile:local});
  const editor=el('section',null,card,'tv-sheet tv-v3a-editor'),preview=el('section',null,card,'tv-photos tv-v3a-preview');
  editor.dataset.fichePane='editor';preview.dataset.fichePane='preview';
  const heading=el('h1','Nouveau produit',editor),parts=rubriques(editor,{el,btn});heading.dataset.rubrique='*';card.addEventListener('tv-rubrique',e=>parts.show(e.detail));
  const doc=editor.ownerDocument,field=(parent,label,name,more={})=>{const l=el('label',label,parent),i=el(more.options?'select':'input',null,l);i.name=name;if(more.options)for(const [v,t] of more.options)el('option',t,i).value=v;if(more.number)i.inputMode='decimal';if(more.max)i.maxLength=more.max;if(more.hint)i.placeholder=more.hint;return i;};
  const section=(title,parent=editor)=>{const s=el('div',null,parent,'tv-v3a-line');const row=el('div',null,s,'tv-v3a-row');el('h2',title,row);return {s,row};};
  const name=field(editor,'Nom commercial','name',{max:40,hint:'Ex. Casque sans fil'});
  const shelf=field(editor,'Rayon','shelf',{options:[['','Choisir…']]}),shelfNote=el('small','',editor,'tv-note');shelfNote.hidden=true;
  const groups={};for(const x of form.shelves){const g=groups[x.category]||(groups[x.category]=Object.assign(el('optgroup',null,shelf),{label:x.category_label}));el('option',x.label,g).value=x.category+'|'+x.subcategory;}
  const description=el('textarea',null,el('label','Description',editor));description.name='description';description.rows=3;description.maxLength=4000;
  const characteristic=section('Caractéristiques'),drawn=el('div',null,characteristic.s,'tv-facts');el('small','Suggestions Komerce ; sélection manuelle lors de la validation de la fiche.',characteristic.s,'tv-note');
  let clip=null,chosen=false,turn=0,timer=null,shelfHint=()=>{};let currentFacts=[];shelf.addEventListener('change',()=>{chosen=true;shelfNote.hidden=true;});
  const suggest=async()=>{const mine=++turn,text=name.value.trim();let out=null;try{if(text.length>=3)out=await call(base+'/suggest?name='+encodeURIComponent(text));}catch{}if(mine!==turn||!card.isConnected)return;currentFacts=out?.facts||[];drawn.replaceChildren();for(const f of currentFacts){const n=el('div',null,drawn);icon(f.icon,n);el('span',f.label,n);}if(!chosen){shelf.value=out?.shelf?out.shelf.category+'|'+out.shelf.subcategory:'';if(shelf.selectedIndex<0)shelf.value='';shelfNote.hidden=!shelf.value;shelfNote.textContent=shelf.value?'Rayon proposé par Komerce ('+out.shelf.origin+'). Changez-le s’il est faux.':'';shelfHint();}refreshPreview();};
  name.addEventListener('input',()=>{turn++;win.clearTimeout(timer);timer=win.setTimeout(suggest,400);});
  parts.take('produit');
  const variant=section('Variantes');let variants=null,count=null;
  const syncVariants=()=>{if(count)count.parentNode.hidden=Boolean(variants?.list().length);refreshPreview();};
  parts.take('variantes');
  const media=section('Photos et vidéos');let serial=0;
  const photoStatus=el('p','',media.s,'tv-status');photoStatus.setAttribute('role','status');
  // The actual admin CSP authorizes data: raster images, not blob:. Keep uploads as File objects; only transient previews are data URLs.
  const urlFor=f=>new Promise((resolve,reject)=>{const reader=new win.FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(Error('Lecture photo impossible.'));reader.onerror=()=>reject(Error('Lecture photo impossible.'));reader.onabort=()=>reject(Error('Lecture photo annulée.'));reader.readAsDataURL(f);});
  const loadImage=async file=>{const im=new win.Image();im.src=await urlFor(file);await im.decode();return im;};
  const encode=async (canvas,filename)=>{const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.86));if(!blob||blob.type!=='image/webp')throw Error('Optimisation WebP indisponible.');return new win.File([blob],filename,{type:'image/webp'});};
  const optimize=async f=>{const im=await loadImage(f),scale=Math.min(1,1200/Math.max(im.naturalWidth,im.naturalHeight));const c=doc.createElement('canvas');c.width=Math.max(1,Math.round(im.naturalWidth*scale));c.height=Math.max(1,Math.round(im.naturalHeight*scale));c.getContext('2d').drawImage(im,0,0,c.width,c.height);return encode(c,'photo-'+(++serial)+'.webp');};
  const photos=[],proofs=[],imageUrls=new Map(),origKeys=new Set();let gallery,drop,photoMore,photoTarget=null;
  const busy=(d)=>{processing+=d;if(send)hold(processing>0);};
  const crop=async entry=>{let im;try{im=await loadImage(entry.file);}catch(e){say('Photo illisible.',true);return;}if(!card.isConnected)return;const d=el('dialog',null,doc.body,'tv-v3a-crop'),canvas=el('canvas',null,d),h=el('h2','Recadrer la photo',d);d.prepend(h);let angle=0;canvas.width=canvas.height=600;const range=(t,min,max,step,v)=>{const i=el('input',null,el('label',t,d));i.type='range';i.min=min;i.max=max;i.step=step;i.value=v;return i;};const zoom=range('Zoom',1,3,.05,1),cx=range('Horizontal',0,1,.01,.5),cy=range('Vertical',0,1,.01,.5);
   const draw=(dst=canvas)=>{const w=im.naturalWidth,h=im.naturalHeight,c=doc.createElement('canvas'),rot=angle%180!==0;c.width=rot?h:w;c.height=rot?w:h;const ctx=c.getContext('2d');ctx.translate(c.width/2,c.height/2);ctx.rotate(angle*Math.PI/180);ctx.drawImage(im,-w/2,-h/2);const size=Math.min(c.width,c.height)/Number(zoom.value),x=(c.width-size)*Number(cx.value),y=(c.height-size)*Number(cy.value);dst.getContext('2d').clearRect(0,0,dst.width,dst.height);dst.getContext('2d').drawImage(c,x,y,size,size,0,0,dst.width,dst.height);};for(const i of [zoom,cx,cy])i.addEventListener('input',()=>draw());const row=el('div',null,d,'tv-v3a-row');btn('Pivoter 90°',row,()=>{angle=(angle+90)%360;draw();});btn('Annuler',row,()=>d.close());const apply=btn('Appliquer',row,async()=>{apply.disabled=true;busy(1);try{const out=doc.createElement('canvas');out.width=out.height=Math.min(1200,Math.max(im.naturalWidth,im.naturalHeight));draw(out);const f=await encode(out,entry.file.name);if(f.size>5*1024*1024)throw Error('Photo optimisée trop lourde.');if(!photos.includes(entry)||!card.isConnected)return;const previewUrl=await urlFor(f);if(!photos.includes(entry)||!card.isConnected)return;entry.file=f;imageUrls.set(entry,previewUrl);dirty=true;paintPhotos();d.close();}catch(e){say(e.message,true);apply.disabled=false;}finally{busy(-1);}} ,'is-primary');d.addEventListener('close',()=>d.remove(),{once:true});draw();d.showModal();};
  const paintPhotos=()=>{gallery.replaceChildren();drop.hidden=photos.length>0;photoMore.hidden=photos.length===0||photos.length>=PHOTO_MAX;for(const [i,entry] of photos.entries()){const tile=el('div',null,gallery,'tv-v3a-tile');tile.classList.toggle('is-cover',i===0);const im=el('img',null,tile);im.src=imageUrls.get(entry);im.alt=entry.original;const view=btn('Agrandir',tile,()=>{refreshPreview.select?.(im.src);showMedia(tile,{kind:'photo',url:im.src,label:entry.original},{el,btn,win});});view.setAttribute('aria-label','Agrandir '+entry.original);if(i===0)el('small','Principale',tile);else btn('Principale',tile,()=>{photos.unshift(photos.splice(i,1)[0]);dirty=true;paintPhotos();});btn('Recadrer',tile,()=>void crop(entry));if(i>0)btn('↑',tile,()=>{[photos[i-1],photos[i]]=[photos[i],photos[i-1]];dirty=true;paintPhotos();});if(i<photos.length-1)btn('↓',tile,()=>{[photos[i+1],photos[i]]=[photos[i],photos[i+1]];dirty=true;paintPhotos();});btn('Retirer',tile,()=>{photos.splice(i,1);origKeys.delete(entry.key);imageUrls.delete(entry);dirty=true;paintPhotos();}).setAttribute('aria-label','Retirer '+entry.original);}if(variants)variants.repaint();else refreshPreview();};
  drop=el('div',null,media.s,'tv-v3a-drop');icon('M3 3h18v18H3z M3 17l6-6 4 4 4-4 4 4',drop);const photoFile=el('input',null,media.s);photoFile.type='file';photoFile.accept='image/jpeg,image/png,image/webp';photoFile.multiple=true;photoFile.hidden=true;photoFile.dataset.files='photos';btn(['Ajouter des photos','fiche.photos'],drop,()=>{photoTarget=null;photoFile.click();});el('small','Glisser-déposer ou parcourir les fichiers',drop,'tv-note');el('small','JPEG, PNG, WebP · optimisation WebP, maximum 1200 px · '+PHOTO_MAX+' photos',drop,'tv-note');photoMore=btn('+ Ajouter des photos',media.s,()=>{photoTarget=null;photoFile.click();});photoMore.hidden=true;gallery=el('div',null,media.s,'tv-v3a-gallery');gallery.dataset.previewFiles='photos';
  // Une photo choisie pendant l'optimisation des précédentes attend son tour : elle n'est jamais perdue en silence.
  let queued=Promise.resolve();const add=(incoming,choice=null)=>(queued=queued.then(()=>addNow([...incoming].filter(f=>f.type.startsWith('video/')?(reviewUrl&&setVideo(f),false):true),choice)));
  const addNow=async (incoming,choice)=>{if(disposed)return;busy(1);try{const rejected=[];for(const f of incoming){const key=f.name+'|'+f.size+'|'+f.lastModified;if(photos.length>=PHOTO_MAX){rejected.push(f.name+' : limite de '+PHOTO_MAX+' photos');continue;}if(!['image/jpeg','image/png','image/webp'].includes(f.type)){rejected.push(f.name+' : format non accepté ('+(f.type||'inconnu')+')');continue;}if(f.size>20*1024*1024){rejected.push(f.name+' : plus de 20 Mo');continue;}if(origKeys.has(key))continue;try{const file=await optimize(f);if(file.size>5*1024*1024)throw Error('photo optimisée supérieure à 5 Mo');const previewUrl=await urlFor(file);if(!card.isConnected||disposed)return;const entry={id:'n'+serial,file,key,original:f.name};if(choice!==null)variants.hand(entry,choice);photos.push(entry);origKeys.add(key);imageUrls.set(entry,previewUrl);dirty=true;}catch(error){rejected.push(f.name+' : '+(error?.message||'photo illisible'));}}photoStatus.textContent=rejected.length?rejected.join(' · '):'';paintPhotos();sync();}finally{busy(-1);}};
  photoFile.addEventListener('change',()=>{const incoming=[...photoFile.files];photoFile.value='';const to=photoTarget;photoTarget=null;void add(incoming,to);});drop.addEventListener('dragover',e=>{e.preventDefault();drop.classList.add('is-dragover');});drop.addEventListener('dragleave',()=>drop.classList.remove('is-dragover'));drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('is-dragover');void add([...e.dataTransfer.files]);});
  el('h3','Vidéo du produit',media.s);const videoActions=el('div',null,media.s,'tv-v3a-row');const videoFile=el('input',null,media.s),videoNote=el('p','',media.s,'tv-note');videoFile.type='file';videoFile.accept='video/mp4,video/webm,video/quicktime';videoFile.hidden=true;videoFile.dataset.files='video';videoNote.setAttribute('role','status');
  const videoPick=btn('Importer une vidéo',videoActions,()=>videoFile.click()),videoDrop=btn('Retirer la vidéo',videoActions,()=>setVideo(null));
  // Même dépôt que sur une fiche enregistrée : le fichier part juste après le brouillon, puis la vidéo se regarde et se valide.
  function setVideo(f){if(f&&(!/^video\/(mp4|webm|quicktime)$/.test(f.type)||f.size>40*1024*1024)){videoNote.textContent=f.name+' : vidéo MP4, WebM ou MOV, 40 Mo au plus.';return;}clip=f;dirty=true;videoDrop.hidden=!f;videoPick.textContent=f?'Changer la vidéo':'Importer une vidéo';videoNote.textContent=f?'Vidéo prête : '+f.name+' ('+Math.max(1,Math.round(f.size/1048576))+' Mo). Vous la regarderez et la validerez juste après l’enregistrement.':'MP4, WebM ou MOV, 40 Mo au plus.';video.parentNode.hidden=Boolean(f);if(f)video.value='';}
  videoFile.addEventListener('change',()=>{const f=videoFile.files[0];videoFile.value='';if(f)setVideo(f);});
  const video=field(media.s,'Lien vidéo HTTPS','video_url',{hint:'https://…'});video.type='url';const watch=btn('Visionner la vidéo',media.s,()=>showMedia(media.s,{kind:'video',url:video.value.trim()},{el,btn,win}));watch.hidden=true;video.addEventListener('input',()=>{watch.hidden=!/^https:\/\//i.test(video.value.trim())||!safeMediaUrl(video.value.trim(),win);});setVideo(null);dirty=false;
  // Poste Hub : le dépôt de fichier appartient à la validation ; le lien reste possible ici.
  if(!reviewUrl){videoActions.hidden=true;videoNote.textContent='Le fichier vidéo s’ajoute ensuite, dans « À valider ».';}
  parts.take('photos');
  const checks=el('p','',editor,'tv-note tv-reste');checks.setAttribute('role','status');const needs=el('div',null,editor,'tv-needs');needs.hidden=true;parts.take('*');heading.after(checks,needs);
  const vendorBloc=bloc(editor,'fournisseur',{el});vendorBloc.grid.remove();const supplier={s:vendorBloc.s};const seller=form.suppliers.length?field(supplier.s,'Acheté à','supplier_id',{options:[...form.suppliers.map(x=>[x.id,x.name]),['','+ Nouveau vendeur…']]}):null;
  const sellerNote=el('small','',supplier.s,'tv-note');
  const fresh=el('div',null,supplier.s,'tv-two'),vendor=field(fresh,'Nom du vendeur','supplier_name',{max:120}),phone=field(fresh,'Téléphone (facultatif)','supplier_phone',{max:40});phone.type='tel';
  const purchase=bloc(editor,'achat',{el}).s;purchase.querySelector('dl').remove();el('small','Facultatif pour un brouillon.',purchase,'tv-note');const two=el('div',null,purchase,'tv-two'),buy=field(two,form.currencies.length===1?'Prix d’achat, une pièce ('+form.currencies[0]+')':'Prix d’achat, une pièce','price',{number:true}),money=form.currencies.length>1?field(two,'Monnaie','currency',{options:form.currencies.map(c=>[c,c])}):null;
  const pieces=el('div',null,purchase,'tv-two');count=field(pieces,'Nombre de pièces achetées','quantity',{number:true});syncVariants();const ref=field(pieces,'N° de facture ou de reçu','proof',{max:200});
  // Ce que Komerce sait déjà du vendeur choisi ; une monnaie choisie à la main n'est plus remplacée.
  let moneyTouched=false;money?.addEventListener('change',()=>{moneyTouched=true;});
  const swap=()=>{const known=form.suppliers.find(x=>x.id===seller?.value);fresh.hidden=Boolean(known);sellerNote.textContent=known?[known.phone,known.used?(known.currency?'dernier achat en '+known.currency:'déjà utilisé'):'premier produit chez ce vendeur'].filter(Boolean).join(' · '):'';sellerNote.hidden=!known;if(money&&!moneyTouched&&known?.currency)money.value=known.currency;};if(seller)seller.addEventListener('change',swap);swap();
  const proofList=el('div',null,null,'tv-v3a-row'),paintProof=()=>{proofList.replaceChildren();for(const f of proofs){const tile=el('span',f.name+' ',proofList,'tv-file-tag');btn('Retirer',tile,()=>{proofs.splice(proofs.indexOf(f),1);paintProof();sync();});}};
  dropZone(purchase,{label:'Ajouter la facture ou le reçu',hint:'Photo, 5 au plus',accept:'image/jpeg,image/png,image/webp',geste:'fiche.justificatifs',name:'proofs',onFiles:files=>{const refused=[];for(const f of files){if(proofs.length>=5)refused.push(f.name+' : cinq au plus');else if(!['image/jpeg','image/png','image/webp'].includes(f.type))refused.push(f.name+' : photo JPG, PNG ou WebP');else if(f.size>5*1024*1024)refused.push(f.name+' : 5 Mo au plus');else proofs.push(f);}if(refused.length)say(refused.join(' · '),true);paintProof();dirty=true;sync();}},{el,btn});purchase.append(proofList);
  // Mettre en vente depuis la fiche : réservé à qui peut aussi valider et fixer le prix. Un pays laissé vide décidera plus tard.
  const countries=!finishes||!reviewUrl?[]:local?(Array.isArray(form.relais)?[{code:exit?.key||market,name:exit?.label.replace(/^Local · /,'')||'votre pays',currency:form.currencies[0]}]:[]):exits.filter(x=>x.key!=='HUB'&&x.can_finish&&!/^Local · (?:E2E|Test)\b/i.test(x.label)).map(x=>({code:x.key,name:x.label.replace(/^Local · /,''),currency:x.currencies[0]})),sells=countries.length>0;
  const saleFields=[];let relay=null,customs=null,weight=null;
  const saleParts=()=>{if(!sells)return;const s=section('Prix de vente').s,grid=el('div',null,s,'tv-two');for(const c of countries)saleFields.push({...c,input:field(grid,c.name+' ('+c.currency+')','sale_'+c.code,{number:true})});
   if(!local)el('small','Un seul pays suffit. Un pays laissé vide n’est pas mis en vente ; son prix se décide plus tard.',s,'tv-note');
   else{relay=field(s,'Où sont les pièces ?','relais_id',{options:form.relais.length===1?form.relais.map(x=>[x.id,x.name]):[['','Choisir le relais…'],...form.relais.map(x=>[x.id,x.name])]});el('small','Les pièces achetées entrent dans le stock de ce relais à la mise en vente.',s,'tv-note');}parts.take('prix');};
  const refs=bloc(editor,'references',{el});refs.grid.remove();const supplierRef=field(refs.s,'Référence du produit chez le vendeur (facultatif)','reference',{max:120,hint:'Laissé vide, Komerce en crée une'});
  parts.take('fournisseur');saleParts();
  const logistic=bloc(editor,'logistique',{el});
  if(local)logistic.tile('Poids, dimensions et douane','Sans objet',{note:'inutile pour un achat sur place',wide:true});
  else{logistic.grid.remove();weight=field(logistic.s,'Poids d’une pièce, en grammes','weight_g',{number:true});const estimate=el('small','',logistic.s,'tv-note'),dims=el('div',null,logistic.s,'tv-two');for(const [k,l] of [['l_cm','Longueur (cm)'],['w_cm','Largeur (cm)'],['h_cm','Hauteur (cm)']])field(dims,l,k,{number:true});
   // Une moyenne reste une estimation : elle s'affiche en indication, jamais comme une valeur saisie.
   const hint=()=>{const x=form.shelves.find(v=>v.category+'|'+v.subcategory===shelf.value),grams=Math.round(Number(x?.estimated_weight_kg||0)*1000);weight.placeholder=grams?'Estimé : '+grams:'';estimate.textContent=!x?'Choisissez le rayon : Komerce propose le poids moyen et la douane.':[grams?'Laissé vide, le poids sera estimé à '+grams+' g':null,x.customs_label?'Douane proposée : '+x.customs_label:sells?null:'Douane à choisir à la validation'].filter(Boolean).join(' · ');};if(sells&&form.customs){customs=field(logistic.s,'Douane','customs_category',{options:[['','Choisir…'],...form.customs.map(x=>[x.key,x.label])]});}
   shelfHint=()=>{hint();if(customs)customs.parentNode.hidden=!shelf.value||Boolean(form.shelves.find(v=>v.category+'|'+v.subcategory===shelf.value)?.customs_label);};shelf.addEventListener('change',shelfHint);shelfHint();}
  variants=variantEditor(variant.s,{el,btn,win,productName:()=>name.value.trim(),media:{photos:()=>photos,url:entry=>imageUrls.get(entry),add,choose:to=>{photoTarget=to;photoFile.click();}},onChange:()=>{dirty=true;syncVariants();},onSelect:(axis,value)=>refreshPreview.choose?.(axis,value)});
  dirty=false;
  // Coller des images ou une vidéo n'importe où dans la fiche, comme on les glisse.
  card.addEventListener('paste',e=>{const files=[...(e.clipboardData?.files||[])];if(files.length){e.preventDefault();void add(files);}});
  parts.take('logistique');parts.ready(needs);
  refreshPreview=previewSheet(preview,()=>({name:name.value,description:description.value,category:shelf.value?shelf.selectedOptions[0]?.textContent:'',...variants.preview(photos.map(x=>({id:x.id,url:imageUrls.get(x),choice:variants.photo(x)}))),facts:currentFacts,video:video.value.trim()}),{el,btn,win});
  const purchaseEntered=()=>Boolean(buy.value.trim()||(!variants.list().length&&count.value.trim())||variants.list().some(v=>v.pieces||v.price)||ref.value.trim()||proofs.length);
  const actions=el('div',null,sheet.footer,'tv-actions'),later=btn(['Enregistrer le brouillon','fiche.garder-brouillon'],actions,async()=>{if(later.disabled||saving)return;later.disabled=true;try{await queued;await leave();}finally{later.disabled=false;}});let saving=false;send=el('button','Créer la fiche',actions,'is-primary');send.type='submit';send.dataset.geste='fiche.creer-enregistrer';send.setAttribute('form',card.id);let sell=null,seen=null,seenPhotos='';
  if(sells){send.className='';sell=btn(['Mettre en vente','fiche.mettre-en-vente'],actions,()=>void submit(true),'is-primary');const l=el('label',null,sheet.footer,'tv-confirm');actions.before(l);seen=el('input',null,l);seen.type='checkbox';el('span','J’ai vérifié les photos et la vidéo : bon produit, sans texte étranger',l);seen.addEventListener('change',()=>sync());}
  // La fiche est la même pour tous ; c'est ici que se choisit la sortie.
  if(exits.length>1){const l=el('label','Publier par',null,'tv-exit'),i=el('select',null,l);actions.prepend(l);for(const x of exits)if(x===exit||!/^Local · (?:E2E|Test)\b/i.test(x.label))el('option',x.label,i).value=x.key;i.value=exit.key;i.addEventListener('change',()=>void leaveBy(exits.find(x=>x.key===i.value)));}
  // Ce qui manque, avec l'endroit où le saisir. Le serveur refait ses propres contrôles.
  const shelfFacts=()=>form.shelves.find(v=>v.category+'|'+v.subcategory===shelf.value);
  const lacking=(sale=false)=>{const buying=sale||purchaseEntered(),lines=variants.list(),whole=x=>/^\d+$/.test(x||''),pieces=lines.length?lines.every(v=>whole(v.pieces)):whole(count.value.trim()),total=lines.length?lines.reduce((n,v)=>n+Number(v.pieces||0),0):Number(count.value.trim()||0),wrong=saleFields.find(x=>x.input.value.trim()&&!amountOf(x.input.value));
   return [[name.value.trim().length>=2,'le nom commercial','produit',name],[shelf.value,'le rayon','produit',shelf],[photos.length,'une photo','photos',photoMore],[seller?.value||vendor.value.trim(),'le fournisseur','fournisseur',seller||vendor],
   ...(buying?[[amountOf(buy.value),'le prix d’achat','fournisseur',buy],[pieces&&(!sale||total>0),lines.length?'les pièces de chaque variante':'le nombre de pièces',lines.length?'variantes':'fournisseur',lines.length?null:count],[ref.value.trim()||proofs.length,'la facture ou le reçu','fournisseur',ref]]:[]),
   ...(sale?[[!wrong&&saleFields.some(x=>amountOf(x.input.value)),wrong?'le prix de vente ('+wrong.name+')':'le prix de vente','prix',(wrong||saleFields[0]).input],...(local?[[relay.value,'le relais où sont les pièces','prix',relay]]:[[amountOf(weight.value)||!shelf.value||Number(shelfFacts()?.estimated_weight_kg)>0,'le poids','logistique',weight],[!customs||!shelf.value||shelfFacts()?.customs_label||customs.value,'la douane','logistique',customs]]),[seen.checked,'la vérification des photos','photos',seen]]:[])].filter(([ok])=>!ok);};
  const reach=gap=>{parts.show(gap[2]);gap[3]?.focus();};
  /** Le reste à remplir : un bouton par valeur, un point sur l'onglet concerné, un contour sur le champ. */
  let shownNeeds='';const paintNeeds=gaps=>{needs.hidden=!gaps.length;const key=gaps.map(x=>x[1]).join('|');
   // Inchangée, la liste reste en place : quitter un champ ne doit pas faire perdre le clic en cours.
   if(key!==shownNeeds){shownNeeds=key;needs.replaceChildren();for(const gap of gaps)btn(gap[1].replace(/^(?:le |la |les |une )/,'').replace(' ou le ',' ou ').replace(/^./,c=>c.toUpperCase()),needs,()=>reach(gap));}
   for(const b of editor.querySelectorAll('.tv-rubriques>button'))b.toggleAttribute('data-manque',gaps.some(x=>x[2]===b.dataset.rubriqueCible));
   for(const n of sheet.dialog.querySelectorAll('[aria-invalid]'))n.removeAttribute('aria-invalid');for(const x of gaps)if(x[3]?.matches?.('input,select'))x[3].setAttribute('aria-invalid','true');};
  const sync=()=>{
   if(seen){const now=photos.map(x=>x.id+x.file.size).join()+'|'+(clip?.name||video.value.trim());if(now!==seenPhotos){seenPhotos=now;seen.checked=false;}}
   const gaps=lacking(sells);send.textContent=!finishes?(exit.key==='HUB'?'Transmettre au Hub':'Transmettre au responsable'):sells?'Créer sans vendre':local?'Créer le produit local':'Créer la fiche';
   if(sells){checks.textContent=gaps.length?'Pour mettre en vente, il manque '+(gaps.length>1?gaps.length+' éléments':'un élément')+' :':'Tout est rempli : la fiche peut être mise en vente.';paintNeeds(gaps);}
   else checks.textContent=gaps.length?'À compléter : '+gaps.map(x=>x[1]).join(', ')+'.':'Informations principales renseignées. Contrôles serveur à l’enregistrement.';refreshPreview();keepSoon();};
  let told=false;
  const draftId=/^[0-9a-f-]{36}$/.test(resume?.id||'')?resume.id:newDraftId(win),written=new Map(resume?.shared?resume.files:[]),version={revision:resume?.revision||0};let keepTimer=null,finished=false,stale=false,keeping=Promise.resolve(resume?.shared?'shared':'near');
  const snapshot=()=>{const fields={...(resume?.fields||{})};for(const i of card.elements)if(i.name&&i.type!=='file')fields[i.name]=i.value;
   return [{id:draftId,at:Date.now(),destination:exit?.key,fields,variants:variants.state(),photos:photos.map(x=>({id:x.id,key:x.key,original:x.original,hand:variants.handOf(x)})),proofs:proofs.map((f,n)=>'p'+n),clip:Boolean(clip)},
    [...photos.map(x=>({cle:x.id,file:x.file})),...proofs.map((file,n)=>({cle:'p'+n,file})),...(clip?[{cle:'video',file:clip}]:[])]];};
  const keepNow=()=>{win.clearTimeout(keepTimer);keepTimer=null;if(finished||!dirty)return keeping;const [record,files]=snapshot();dirty=false;return keeping=keeping.then(()=>store.save(record,files,written,version)).then(async kept=>{if(resume&&resume.id!==draftId)await drafts.remove(win,resume.id).catch(()=>{});return kept;}).catch(error=>{dirty=true;if(error.status===409){finished=stale=true;say('Cette fiche a été modifiée ailleurs. Fermez-la puis reprenez-la pour voir la dernière version.',true);return 'conflict';}return false;});};
  const keepSoon=()=>{if(finished||!dirty||!card.isConnected)return;win.clearTimeout(keepTimer);keepTimer=win.setTimeout(keepNow,1200);};
  async function leave(text=null){const typed=dirty||keepTimer!==null||resume||version.revision,kept=await keepNow();if(typed&&!kept&&!win.confirm('La fiche ne peut pas être gardée. Fermer et perdre la saisie ?'))return;finished=true;onBack?.();if(kept==='conflict')return;if(typed)say(text&&kept==='shared'?text:kept==='shared'?'Brouillon enregistré. Vous le retrouverez sur tout appareil.':'Serveur injoignable : brouillon gardé sur cet ordinateur. Touchez « Reprendre » pour finir.');}
  /** Changer de sortie garde tout. Le vendeur devient un nom ; un prix ne suit que si la monnaie existe de l'autre côté. */
  async function leaveBy(next){if(!next||next===exit||saving||stale)return;await queued;win.clearTimeout(keepTimer);await keeping;
   const [record,files]=snapshot(),known=form.suppliers.find(x=>x.id===seller?.value),currency=money?.value||form.currencies[0];
   if(known)Object.assign(record.fields,{supplier_name:known.name,supplier_phone:known.phone||''});record.fields.supplier_id='';
   if(next.currencies.includes(currency))record.fields.currency=currency;else {record.fields.currency='';record.fields.price='';for(const x of Object.values(record.variants.data||{}))delete x.price;}
   record.destination=next.key;finished=true;let shared=false;try{shared=await store.save(record,files,written,version)==='shared';}catch(error){finished=false;say(error.message,true);return;}
   await onExit({...record,revision:version.revision,shared,files:new Map(files.map(x=>[x.cle,x.file]))});
  }
  const typed=()=>{dirty=true;if(told){told=false;say('');}sync();};card.addEventListener('input',typed);card.addEventListener('change',typed);card.addEventListener('click',()=>win.queueMicrotask(sync));if(resume)void restore();else sync();focusSheet(card,win);
  async function restore(){busy(1);try{
   for(const i of card.elements)if(i.name&&i.type!=='file'&&resume.fields[i.name]!=null){i.value=resume.fields[i.name];if(i.tagName==='SELECT'&&i.selectedIndex<0)i.value='';}
   // Le même vendeur existe peut-être déjà de ce côté.
   if(seller&&!seller.value&&resume.fields.supplier_name){const same=form.suppliers.find(x=>plain(x.name)===plain(resume.fields.supplier_name));if(same)seller.value=same.id;}
   if(money&&!money.value)money.selectedIndex=0;
   chosen=Boolean(shelf.value);moneyTouched=Boolean(resume.fields.currency);swap();shelfHint();
   for(const x of resume.photos||[]){const file=resume.files.get(x.id);if(!file)continue;const url=await urlFor(file),entry={id:x.id,file,key:x.key,original:x.original};serial=Math.max(serial,Number(x.id.slice(1))||0);photos.push(entry);origKeys.add(x.key);imageUrls.set(entry,url);if(x.hand!==null)variants.hand(entry,x.hand);}
   for(const k of resume.proofs||[])if(resume.files.get(k))proofs.push(resume.files.get(k));paintProof();if(resume.clip&&resume.files.get('video'))setVideo(resume.files.get('video'));
   variants.load(resume.variants);paintPhotos();void suggest();
  }catch(e){say('Une partie de la fiche n’a pas pu être relue : '+e.message,true);}finally{busy(-1);dirty=false;sync();}}
  // Quitter la page autrement que par la croix garde aussi la saisie.
  const removal=new win.MutationObserver(()=>{if(!card.isConnected){if(!finished)void keepNow();disposed=true;removal.disconnect();win.clearTimeout(timer);imageUrls.clear();photos.length=0;}});removal.observe(doc.body,{childList:true,subtree:true});
  card.addEventListener('submit',event=>{event.preventDefault();void submit(false);});
  function hold(on){send.disabled=on;if(sell)sell.disabled=on;}
  async function submit(sale){if(stale){say('Cette fiche a été modifiée ailleurs. Fermez-la puis reprenez-la pour voir la dernière version.',true);return;}if(!finishes){if(!send.disabled&&!processing)await leave('Fiche transmise · '+exit.label+'.');return;}if(send.disabled||processing||(!local&&!win.matchMedia('(min-width:980px)').matches))return;
   const gaps=lacking(sale);if(gaps.length){say('Il manque : '+gaps.map(x=>x[1]).join(', ')+'. Votre saisie est gardée.',true);told=true;reach(gaps[0]);void keepNow();return;}
   saving=true;hold(true);say('Envoi…');try{if(sale)await loadModule(win,'V44SellNow','sell-now.js','La mise en vente ne se charge pas. Rechargez la page.');
    const [category,subcategory]=shelf.value.split('|'),out=new win.FormData(),put=(k,v)=>{if(v!==''&&v!=null)out.set(k,String(v));};
    if(!purchaseEntered())put('draft_only','true');put('video_url',video.value.trim());put('description',description.value.trim());put('reference',supplierRef.value.trim());put('name',name.value.trim());put('category',category);put('subcategory',subcategory);put('price',amountOf(buy.value));put('currency',money?.value||form.currencies[0]);put('proof',ref.value.trim());
    const lines=variants.list();if(lines.length)put('variants',JSON.stringify(lines.map(v=>({label:v.label,options:v.options,quantity:v.pieces?Number(v.pieces):null,price:amountOf(v.price),reference:v.reference||''}))));else put('quantity',count.value.trim()===''?null:Number(count.value));
    if(seller&&seller.value)put('supplier_id',seller.value);else{put('supplier_name',vendor.value.trim());put('supplier_phone',phone.value.trim());}
    if(weight)put('weight_g',amountOf(weight.value));for(const k of ['l_cm','w_cm','h_cm'])if(card.elements[k])put(k,amountOf(card.elements[k].value));put('photo_variants',JSON.stringify(photos.map(f=>variants.photo(f))));
    for(const f of photos)out.append('photos',f.file);for(const f of proofs)out.append('proofs',f);
    const res=await win.fetch(submitUrl,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},body:out}),answer=await res.json().catch(()=>null);if(!res.ok)throw Error(answer?.error||'Envoi refusé ('+res.status+').');
    let refusal='';if(clip&&answer.result?.product_ref){say('Envoi de la vidéo…');const form=new win.FormData();form.set('video',clip);try{const sent=await win.fetch(reviewUrl+'/'+encodeURIComponent(answer.result.product_ref)+'/video',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},body:form});if(!sent.ok)throw Error((await sent.json().catch(()=>null))?.error||'refusée ('+sent.status+')');}catch(e){refusal=e.message;}}
    else if(clip)refusal='la fiche reste à compléter';
    win.clearTimeout(keepTimer);finished=true;await keeping;await store.remove({id:draftId,near:!version.revision}).catch(()=>{});
    if(sale&&answer.result?.status==='TO_APPROVE')return await finishSale(answer.result,{category,subcategory},refusal).catch(error=>say('Fiche créée, mais la mise en vente s’est arrêtée : '+error.message+' Reprenez-la dans l’Atelier.',true));await onDone(answer.result);if(refusal)say('Produit enregistré, mais la vidéo n’est pas passée : '+refusal+'. Ajoutez-la depuis la fiche.',true);
   }catch(error){void keepNow();say(error.message+' Votre saisie est gardée.',true);hold(false);saving=false;}}
  /** La fiche existe : ce qui suit ne se perd plus. Un refus laisse le produit à l'étape où il s'est arrêté. */
  async function finishSale(made,shelfKeys,refusal){
   say('Mise en vente…');const title=name.value.trim(),post=async(url,data,key)=>{const res=await win.fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json','Idempotency-Key':key},body:JSON.stringify(data)});if(!res.ok)throw Error((await res.json().catch(()=>null))?.error||'Refusé ('+res.status+').');};
   const out=await win.V44SellNow.run({call,send:post,key:'vente-'+draftId,reviewUrl,localBase:local?submitUrl:null,priceBase:PRICE,verdict},{ref:made.product_ref,productId:made.product_id,name:title,description:description.value.trim(),...shelfKeys,customs:customs?.parentNode.hidden?'':customs?.value,relais:relay?.value,prices:saleFields.filter(x=>amountOf(x.input.value)).map(x=>({market:x.code,name:x.name,currency:x.currency,amount:amountOf(x.input.value)}))});
   if(out.stage==='validate')await onDone(made);else await onBack?.();
   const text=win.V44SellNow.summary(title,out,priceText);say(text+(refusal?' La vidéo n’est pas passée : '+refusal+'.':''),Boolean(out.stage||out.held.length||refusal));
  }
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
    const thumb=el('span',null,row,'tv-thumb');if(item.image_url){const img=el('img',null,thumb);img.alt='';img.loading='lazy';img.addEventListener('error',()=>{img.remove();thumb.dataset.missing='';});img.src=item.image_url;}else thumb.dataset.missing='';
    const identity=el('span',null,row,'tv-identity');el('strong',d.name||d.ref,identity);el('small',[d.ref,d.meta].filter(Boolean).join(' · '),identity);const status=el('span',d.status,identity,'tv-row-status');status.classList.add(d.tone||'is-pending');const metadata=el('span',null,row,'tv-row-meta');el('strong',item.supplier||'Fournisseur non renseigné',metadata);el('small',[item.origin,item.circuit,item.market_code,item.category].filter(Boolean).join(' · '),metadata);if(choose)el('span','›',row,'tv-chevron');
   }count.textContent=visible+' / '+items.length+' affichés'+(total>items.length?' · '+total+' au total (liste partielle)':'');if(!visible)el('p','Aucun produit trouvé.',list,'tv-empty');
  };search.addEventListener('input',()=>{state.query=search.value;state.scroll=0;paint();});paint();if(state.ref)body.ownerDocument.defaultView.requestAnimationFrame(()=>{const sc=scrollOwner(body);if(sc===body.ownerDocument.defaultView)sc.scrollTo(0,state.scroll||0);else sc.scrollTop=state.scroll||0;});
  const previous=Array.from(list.children).find(n=>n.dataset.productRef===state.ref);if(previous?.tagName==='BUTTON')previous.focus({preventScroll:true});
 }
 function drawPurchase(parent,{el,btn,call,market=false,url,run,say,before=null}){
    const purchase=el('div',null,parent,'tv-purchase');if(before)before.after(purchase);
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
 async function mount(host,{win=root,onCatalogue=()=>{},localMarket:market=null,onBack=null,onRegistryReady=null,start=null,onMessage=null}={}){
  const localBase=market?'/api/market-delegation/markets/'+encodeURIComponent(market)+'/local-products':null,reviewBase=localBase?localBase+'/review':API+'/to-validate',sheetBase=localBase||API+'/product-sheet';
  const {el,btn,icon,call}=kit(host,win);
  let tab=start==='board'?'board':'todo',queue=null,form=null,skipped=[],revision=0,registryEntry=null,back=null;// back : retour au tableau après une fiche ouverte depuis une carte.
  const states={todo:{query:'',scroll:0},done:{query:'',scroll:0},rejected:{query:'',scroll:0},local:{query:'',scroll:0}};
  const say=(text,bad=false)=>{if(onMessage&&!body.isConnected)onMessage(text,bad);else mirrorStatus(body,status,text,bad);};
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),started=el('div',null,host),body=el('div',null,host);
  status.setAttribute('role','status');started.hidden=true;
  const sheetCtx={body,el,btn,icon,call,win,say,base:API+'/product-sheet',market:null,exits:null};
  let startSheet=()=>{};
  function drawBar(){
   // Dans le Catalogue d'un marché, le titre et le retour sont déjà au-dessus.
   bar.replaceChildren();el('h2',market?'À valider localement':'Atelier produits',bar);const group=el('div',null,bar,'tv-tabs');
   if(onBack&&!market)btn('Retour au catalogue',group,onBack);
   const steps=start==='board'&&form&&!market;// Les étapes remplacent les onglets équivalents.
   if(form&&!market)btn(steps?'Fiches':'Atelier',group,()=>{back=null;tab='board';status.textContent='';void load();}).setAttribute('aria-pressed',String(tab==='board'));
   if(form&&!market)btn(['Kits','atelier.kits'],group,()=>{back=null;++revision;tab='kits';onCatalogue(false);drawBar();say('');const own=el('div',null);body.replaceChildren(own);void openKits(own,sheetCtx);}).setAttribute('aria-pressed',String(tab==='kits'));
   for(const [key,label] of TABS.filter(([k])=>steps?k!=='todo':!market||k==='todo'||k==='done')){const b=btn(label+(!queue?.counts?.[key]&&(steps||queue?.counts?.[key]===0)?'':' · '+(queue?.counts?.[key]??'…')),group,()=>{back=null;tab=key;status.textContent='';void load();});b.setAttribute('aria-pressed',String(tab===key));}
   const create=startSheet=resume=>{back=tab==='board'?toBoard:null;++revision;tab='new';onCatalogue(false);drawBar();say('');
    void openSheet({...sheetCtx,form,local:false,onCountry:openCountry,submitUrl:API+'/product-sheet',reviewUrl:API+'/to-validate',say,onBack:()=>{tab='todo';void load();},onDone:async out=>{states.todo.query='';states.todo.ref=out.product_ref||null;form=await call(API+'/product-sheet/form').catch(()=>form);tab='todo';await load();
     say(out.status==='TO_APPROVE'?(out.draft_only?'Brouillon enregistré. Complétez la fiche et le sourcing.':'Fiche créée. Vérifiez et validez.'):'Produit gardé au Sourcing : '+out.reason);}},resume);};
   started.hidden=true;if(form&&!market){btn(['+ Nouvelle fiche','fiche.creer'],group,()=>create(null),'is-create').setAttribute('aria-pressed',String(tab==='new'));if(tab==='todo')void drawStarted(started,sheetCtx,create);}
   if(!market)btn('Catalogue complet',group,()=>{back=null;++revision;tab='catalogue';drawBar();body.replaceChildren();status.textContent='';onCatalogue(true);}).setAttribute('aria-pressed',String(tab==='catalogue'));
  }
  async function load(){
   if(registryEntry){leaveRegistry();return true;}
   if(back){const go=back;back=null;return go();}
   const mine=++revision;onCatalogue(false);drawBar();body.replaceChildren(el('p','Chargement…'));
   try{queue=await call(reviewBase+'?view='+(tab==='board'?'todo':tab));}catch(error){if(mine!==revision)return false;body.replaceChildren(el('p',error.message));return false;}
   if(mine!==revision)return false;drawBar();
   if(tab==='board'){void board();return true;}
   list();if(tab==='local'&&!market)void drawCountries(mine);return true;
  }
  const toBoard=()=>{tab='board';return load();};
  /** Le tableau de la Direction : le Hub et les pays qu'elle peut finir, réunis. */
  async function board(){
   const ready=shelfOf(sheetCtx).exits().then(x=>x.filter(e=>e.key!=='HUB'&&e.can_finish&&!/^Local · (?:E2E|Test)\b/i.test(e.label))),short=x=>x.label.replace(/^Local · /,'');
   const each=async read=>{const all=await ready,out=await Promise.allSettled(all.map(read)),down=all.filter((x,i)=>out[i].status==='rejected');return {found:out.flatMap((o,i)=>o.status==='fulfilled'?[[all[i],o.value]]:[]),error:down.length?'Indisponible : '+down.map(short).join(', ')+'.':null};};
   const open2=(exit,step)=>{back=null;return openCountry(exit,step,toBoard);};
   await drawBoard(body,sheetCtx,{resume:record=>startSheet(record),columns:[
    {key:'check',title:'À valider',empty:'Rien à valider.',async load(){const {found,error}=await each(x=>call(x.review_base+'?view=todo'));
      return {error,total:(queue.counts?.todo??queue.items.length)+found.reduce((n,[,q])=>n+(q.counts?.todo??q.items.length),0),cards:[...queue.items.map(i=>toCheck(i,()=>{back=toBoard;tab='todo';drawBar();return open(i.product_ref,++revision,i);},'Hub')),...found.flatMap(([x,q])=>q.items.map(i=>toCheck(i,()=>open2(x,{review:i.product_ref}),x.label)))]};}},
    {key:'price',title:'Prix à fixer',empty:'Aucun prix à fixer.',async load(){const {found,error}=await each(x=>call(exposureOf(x.key)).then(d=>d.ready_to_sell)),products=new Map();
      for(const [x,q] of found)for(const i of q.items){const p=products.get(i.product_ref)||{item:i,where:[]};p.where.push(x);products.set(i.product_ref,p);}
      return {error,partial:found.some(([,q])=>q.pagination?.has_more),cards:[...products.values()].map(({item:i,where})=>({name:i.product_name||i.product_ref,meta:i.product_ref,ref:i.product_ref,image:i.image_url,open:['Fixer le prix'+(where.length>1?'':' · '+short(where[0])),()=>open2(where[0],{price:i.product_ref})],lead:'Fixer le prix',more:where.length>1?where.map(x=>[short(x),()=>open2(x,{price:i.product_ref})]):[]}))};}}]});
  }
  /** La Direction ouvre l'écran complet d'un pays : valider, recevoir, fixer le prix et vendre. Les droits sont revus par le serveur. */
  async function openCountry(exit,start=false,leave=null){
   ++revision;onCatalogue(false);started.hidden=true;status.textContent='';bar.replaceChildren();btn(leave?'← Atelier':'← Tous les produits',bar,()=>{status.textContent='';if(leave)void leave();else{tab='todo';void load();}});el('strong',exit.label,bar);
   body.replaceChildren();const own=el('div',null,body);await mountMarket(own,{market:exit.key,win,start,onCatalogue,onBack:leave,onMessage:say});
  }
  function list(){
   if(back){void load();return;}
   const items=queue.items.filter(i=>tab!=='todo'||!skipped.includes(i.product_ref));
   compact(body,{el,btn,items,state:states[tab],total:queue.counts?.[tab],describe:i=>({name:i.name,ref:i.product_ref,tone:tab==='done'&&i.markets?.length?'is-positive':tab==='rejected'?'is-negative':'',status:tab==='local'?i.lifecycle_status:tab==='todo'?'À valider':tab==='done'?(i.markets?.length?'En vente : '+i.markets.join(', '):'Prix à fixer'):'Écarté'}),choose:['todo','done'].includes(tab)?i=>{say('');void open(i.product_ref,++revision,i);}:null});
   if(tab==='todo'&&!items.length)el('p',queue.items.length?'Les autres sont gardés pour plus tard':'Tout est traité',body,'tv-note');
   if(tab==='todo'&&skipped.length)btn('Les reprendre',body,()=>{skipped=[];list();});
  }
  async function drawCountries(mine){const countries=(await shelfOf(sheetCtx).exits()).filter(x=>x.key!=='HUB'&&x.can_finish);if(mine!==revision||tab!=='local'||!countries.length)return;const line=el('div',null,null,'tv-tabs');body.prepend(line);for(const x of countries)btn('Gérer · '+x.label,line,()=>void openCountry(x));}
  function leaveRegistry(technical=false){
   const entry=registryEntry;if(!entry)return;registryEntry=null;++revision;tab='catalogue';body.replaceChildren();drawBar();say('');onCatalogue(true);
   if(technical)entry.onTechnical?.();else entry.onReturn?.();
  }
  function catalogueError(error){leaveRegistry();say(error.message||'Fiche indisponible.',true);}
  // Read-only mode of the same universal sheet: server dossier, no editable fields or mutation controls.
  function drawCatalogueReadOnly(d){
   body.replaceChildren();const a=d.availability||{},i=d.identity||{},supplier=d.supplier||{};
   const title=i.title_fr||d.product_ref,description=i.description_fr||'';
   const photos=(d.media?.gallery||[]).filter(m=>safeMediaUrl(m.url,win,{blob:true})).map((m,index)=>({id:m.media_id||m.source_media_id||'display-'+index,url:m.url,option_values:m.option_values||{},text:false}));
   const axes=new Map();const variants=(d.variants?.rows||[]).filter(x=>x.is_active!==false);
   for(const v of variants){const combo=v.variant_combo&&typeof v.variant_combo==='object'?v.variant_combo:v.variant_type&&v.variant_value?{[v.variant_type]:v.variant_value}:{};for(const [axis,value] of Object.entries(combo)){if(value==null)continue;if(!axes.has(axis))axes.set(axis,new Set());axes.get(axis).add(String(value));}}
   const choices=[...axes].map(([axis,values])=>({axis,values:[...values]}));
   const shelf=(form?.shelves||[]).find(c=>c.category===i.boutique_category_key&&c.subcategory===i.boutique_subcategory_key)?.label||i.boutique_subcategory_key||'';
   const video=d.media?.supplier_video||null;
   const sheet=sheetHeader(body,'Consulter la fiche',d.product_ref,()=>leaveRegistry(),{el,btn});
   const card=el('div',null,sheet.content,'tv-card tv-fiche-v3a tv-fiche-review');const editor=el('section',null,card,'tv-sheet tv-v3a-editor'),left=el('section',null,card,'tv-photos tv-v3a-preview');editor.dataset.fichePane='editor';left.dataset.fichePane='preview';markFiche(sheet,el);
   el('h1',title,editor);el('p',a.lifecycle_status==='rejected'?'Produit écarté · consultation uniquement':a.is_active===true?'Produit existant · consultation uniquement':'Consultation uniquement · modification non autorisée ou non disponible',editor,'tv-note');
   const field=(label,value,parent=editor)=>{const box=el('div',null,parent,'tv-v3a-line');el('h2',label,box);el('p',value==null||value===''?'Non renseigné':String(value),box);};
   field('Rayon',shelf);field('Description',description);const vf=el('div',null,editor,'tv-v3a-line');el('h2','Variantes',vf);if(choices.length){optionLabels(win).then(fmt=>{for(const c of formatChoices(choices,fmt)){const row=el('div',null,vf,'tv-choice-group');el('span',c.axis,row);for(const value of c.values)el('span',value,row,'tv-choice-chip');}});}else el('span',a.has_variants?'Variantes non renseignées':'Modèle unique',vf);
   let refresh=()=>{};mediaGallery(editor,{photos,video,readOnly:true,onSelect:url=>refresh.select?.(url),el,btn,win});
   if(d.media?.gallery_truncated)el('p','Galerie partielle : consulter le dossier technique pour les autres médias.',editor,'tv-note');
   const technical=el('section',null,editor,'tv-v3a-line');el('h2','Fournisseur et données techniques',technical);field('Fournisseur',supplier.name||supplier.internal_source_label,technical);field('Référence fournisseur',supplier.reference,technical);field('Poids',a.weight_kg==null?null:a.weight_kg+' kg',technical);if(a.stock_is_authoritative===true&&a.stock!=null)field('Stock exact',a.stock,technical);
   refresh=previewSheet(left,()=>({name:title,ref:d.product_ref,category:shelf,description,images:photos,choices,facts:[],video}),{el,btn,win});refresh();focusSheet(card,win);
   const actions=el('div',null,sheet.footer,'tv-actions');btn('Dossier technique',actions,()=>leaveRegistry(true));btn('Fermer',actions,()=>leaveRegistry(),'is-primary');
  }
  function openFromRegistry(ref,{onReturn,onTechnical}={}){
   if(market||tab!=='catalogue'||registryEntry||!host.isConnected||typeof ref!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(ref))return false;
   const entry={ref,onReturn,onTechnical};registryEntry=entry;const mine=++revision;onCatalogue(false);body.replaceChildren(el('p','Chargement de la fiche…'));say('');
   const current=()=>registryEntry===entry&&revision===mine&&host.isConnected;
   void (async()=>{
    try{
     // This existing dossier enforces both Catalogue and Sourcing read scope. No fallback on denial.
     const d=await call(API+'?dossier_product_ref='+encodeURIComponent(ref));if(!current())return;if(d?.product_ref!==ref)throw Error('Référence Catalogue non confirmée.');
     const authority=await call(API+'?write_authority=1');if(!current())return;
     const a=d.availability||{};const candidate=a.lifecycle_status==='candidate'&&a.is_active===false,active=a.lifecycle_status==='active'&&a.is_active===true;
     if(authority?.can_write===true&&(candidate||active)){
      try{const p=await call(reviewBase+'/'+encodeURIComponent(ref)+(active?'/revision':''));if(!current())return;if(p?.product_ref!==ref||!!p.revision!==active)throw Error('État de fiche non confirmé.');tab=active?'done':'todo';draw(p,{});return;}
      catch(error){if(!current())return;if(error.status!==404)throw error;}
     }
     drawCatalogueReadOnly(d);
    }catch(error){if(current())catalogueError(error);}
   })();return true;
  }
  async function open(ref,mine,meta){
   let p;try{p=await call(reviewBase+'/'+encodeURIComponent(ref)+(tab==='done'?'/revision':''));}catch(error){if(mine===revision){if(registryEntry)catalogueError(error);else{list();say(error.message,true);}}return;}
   if(mine===revision)draw(p,meta);
  }
  function draw(p,meta={}){
   const editing=!!p.revision;body.replaceChildren();const sheet=sheetHeader(body,editing?'Fiche produit':'À valider',p.product_ref,()=>{if(!busy){if(registryEntry)leaveRegistry();else{++revision;list();say('');}}},{el,btn});const card=el('div',null,sheet.content,'tv-card tv-fiche-v3a tv-fiche-review'),right=el('section',null,card,'tv-sheet tv-v3a-editor'),left=el('section',null,card,'tv-photos tv-v3a-preview');right.dataset.fichePane='editor';left.dataset.fichePane='preview';el('h1',editing?'Modifier le produit':'Vérifier le produit',right);
   // Validé mais vendu nulle part : la suite est un prix, pas une attente. Chaque pays ouvre directement son écran de prix.
   if(editing&&!market&&Array.isArray(meta.markets)&&!meta.markets.length){const box=el('div',null,null,'tv-needs tv-to-price');card.before(box);el('strong','Pas encore en vente. Fixer le prix :',box);
    void shelfOf(sheetCtx).exits().then(all=>{if(!box.isConnected)return;const places=all.filter(x=>x.key!=='HUB'&&x.can_finish&&!/^Local · (?:E2E|Test)\b/i.test(x.label)&&(!p.only_market||x.label==='Local · '+p.only_market));
     if(!places.length){box.firstChild.textContent='Pas encore en vente. Le responsable de chaque pays fixe son prix.';return;}
     for(const x of places)btn([x.label.replace(/^Local · /,''),'fiche.fixer-prix'],box,()=>{if(!busy)void openCountry(x,{price:p.product_ref},()=>{tab='done';return load();});});});}
   const removed=new Set(editing&&p.revision.removed_photos?p.revision.removed_photos:p.photos.filter(f=>f.text).map(f=>f.id));let facts=p.facts.slice(0,FACT_MAX),busy=false,refreshPreview=()=>{};let coverMediaId=p.revision?.cover_media_id||null,previewPrice='',shownPrice='';
   markFiche(sheet,el);focusSheet(card,win);let videoDecision='';
   const parts=rubriques(right,{el,btn}),heading=right.firstElementChild;heading.dataset.rubrique='*';const mode=sheetMode(sheet,meta.mode||(editing?'voir':'modifier'),{el,btn});
   card.addEventListener('tv-rubrique',e=>{if(mode.get()==='modifier')parts.show(e.detail);});
   // Nom
   const identityFields=right;
   const nameLabel=el('label','Nom commercial',identityFields,'tv-product-name-field'),name=el('input',null,nameLabel);name.value=p.name;name.maxLength=40;name.name='name';
   const descLabel=el('label','Description',null),description=el('textarea',null,descLabel);description.name='description';description.value=p.description||'';description.maxLength=4000;description.rows=3;
   description.addEventListener('input',()=>refreshPreview());

   if(!p.sure)el('p',p.name?'Nom à vérifier : le titre du fournisseur est ambigu.':'Aucun nom trouvé : écrivez-le en deux ou trois mots.',right,'tv-alert');
   const learn=el('div',null,right,'tv-learn');learn.hidden=true;el('label','Retenir ce nom quand le fournisseur écrit',learn).htmlFor='tv-learn';
   const term=el('input',null,learn);term.id='tv-learn';term.placeholder='facultatif, ex. : watch box';
   name.addEventListener('input',()=>{learn.hidden=p.already_french||name.value.trim()===p.name||!name.value.trim();});
   // Dessins
   const pictograms=el('div',null,right,'tv-v3a-line');el('h2','Caractéristiques',pictograms);const drawn=el('div',null,pictograms,'tv-facts');
   const paintFacts=()=>{drawn.replaceChildren();
    facts.forEach(f=>{const b=btn(null,drawn,()=>{facts=facts.filter(x=>x!==f);paintFacts();});icon(f.icon,b);el('span',f.label,b);b.setAttribute('aria-label',f.label+'. Retirer');});
    if(facts.length<FACT_MAX){const box=el('div',null,drawn,'tv-add'),pick=el('select',null,box);pick.setAttribute('aria-label','Ajouter un dessin');el('option','+ Ajouter un dessin',pick).value='';
     p.fact_options.filter(o=>!facts.some(f=>f.key===o.key)).sort((a,b)=>a.label.localeCompare(b.label,'fr')).forEach(o=>{el('option',o.label,pick).value=o.key;});
     pick.addEventListener('change',()=>{const o=p.fact_options.find(x=>x.key===pick.value);if(o){facts=[...facts,o];paintFacts();}});}refreshPreview();};
   paintFacts();
   // Rayon, fournisseur, choix
   const source=el('div',null,null,'tv-blocs'),blocs=Object.fromEntries(Object.keys(BLOCS).map(k=>[k,bloc(source,k,{el})]));
   const shelfLabel=el('label','Rayon',null),shelf=el('select',null,shelfLabel);right.insertBefore(shelfLabel,pictograms);right.insertBefore(descLabel,pictograms);shelf.name='shelf';shelf.setAttribute('aria-label','Rayon');el('option','Choisir…',shelf).value='';
   for(const c of p.categories){const g=el('optgroup',null,shelf);g.label=c.label;for(const s of c.subcategories)el('option',s.label,g).value=c.key+'|'+s.key;}
   shelf.value=p.category&&p.subcategory?p.category+'|'+p.subcategory:'';if(shelf.selectedIndex<0)shelf.value='';if(p.shelf_origin)el('small','proposé : '+p.shelf_origin,shelfLabel);
   let customs=null;if(p.customs){customs=el('select',null,blocs.logistique.tile('Douane',null,{note:p.customs.value?'proposée d’après le rayon':'à choisir',tone:p.customs.value?'':'missing'}));customs.setAttribute('aria-label','Catégorie de douane');el('option','Choisir…',customs).value='';for(const c of p.customs.options)el('option',c.label,customs).value=c.key;customs.value=p.customs.value;if(customs.selectedIndex<0)customs.value='';}
   const link=p.supplier.automatic?'Rattachement proposé':p.supplier.linked?'':'À rattacher';
   blocs.fournisseur.tile('Fournisseur',p.supplier.name||'Non renseigné',{note:[p.supplier.phone,link].filter(Boolean).join(' · '),tone:p.supplier.name&&link!=='À rattacher'?'':'missing'});
   const circuits=[...new Set([p.origin||meta.origin,p.circuit||meta.circuit,p.only_market].filter(x=>x&&x!=='Non renseigné'))];
   const circuitField=blocs.fournisseur.tile('Origine / circuit',circuits.length?null:'Non renseigné');
   if(circuits.length){const tags=el('div',null,circuitField,'tv-circuit-tags');for(const [i,value] of circuits.entries())el('span',value,tags,i===0?'tv-origin-tag':'tv-circuit-tag');}
   parts.take('produit');
   const variantField=el('div',null,right,'tv-v3a-line');el('h2','Variantes',variantField);
   const choiceNode=el('div',p.choices.length?'Chargement des libellés…':'Modèle unique',variantField,'tv-choice-values');
   optionLabels(win).then(f=>{choiceNode.replaceChildren();if(!p.choices.length){el('span','Modèle unique',choiceNode);return;}for(const c of p.choices){const formatted=formatChoices([{...c,display_name:p.preview_axes?.find(a=>a.key===c.axis)?.display_name}],f)[0],group=el('div',null,choiceNode,'tv-choice-group');el('span',formatted.axis||'Variantes',group,'tv-choice-axis');for(const [i,value] of c.values.entries()){const b=btn(formatted.values[i],group,()=>{refreshPreview.choose?.(c.axis,value);for(const n of group.querySelectorAll('button'))n.setAttribute('aria-pressed',String(n===b));},'tv-choice-chip');b.dataset.pdpChoiceAxis=c.axis;b.dataset.pdpChoiceValue=value;b.setAttribute('aria-pressed','false');}}if(!f)choiceNode.title='Libellés source non traduits';});
   const variantData=p.revision?.variants;
   let variantChanges=(p.revision?.variant_changes||[]).map(x=>({...x})),variantAttest=null,variantDiscard=false;
   if(editing&&(variantData||p.revision.variant_changes_stale)){
    const controls=el('div',null,variantField,'tv-choice-values');
    if(p.revision.variant_changes_stale){el('p','Brouillon de variantes obsolète : les conditions ont changé.',controls,'tv-alert');btn('Abandonner les anciennes décisions',controls,()=>{variantDiscard=true;variantChanges=[];paintVariants();});}
    let expanded=variantChanges.length>0;
    const toggle=btn('Modifier les variantes',controls,()=>{expanded=!expanded;paintVariants();});
    const editor=el('div',null,controls,'tv-choice-values');
    const paintVariants=()=>{
     refreshPreview();editor.replaceChildren();variantAttest=null;if(!expanded&&!variantChanges.length)return;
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
   parts.take('variantes');
   const reviewUrl=reviewBase+'/'+encodeURIComponent(p.product_ref);let newPhotoConsent=null;
   const recheck=()=>{ok.checked=false;if(newPhotoConsent)newPhotoConsent.checked=false;refreshPreview();};
   const mediaHost=el('div',null,null,'tv-media-host'),drawGallery=()=>{mediaHost.replaceChildren();return mediaGallery(mediaHost,{photos:p.photos,video:p.video,removed,onChange:()=>{if(removed.has(coverMediaId))coverMediaId=null;recheck();},onSelect:url=>refreshPreview.select?.(url),
    onCover:id=>{const i=p.photos.findIndex(x=>x.id===id);if(i<0||removed.has(id))return;coverMediaId=id;p.photos.unshift(p.photos.splice(i,1)[0]);recheck();},
    onVideo:editing?null:v=>{videoDecision=v;refreshPreview();},el,btn,win});};
   const send=async(url,field,file,extra={})=>{const form=new win.FormData();form.set(field,file);for(const [k,v] of Object.entries(extra))form.set(k,v);
    const res=await win.fetch(url,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},body:form}),answer=await res.json().catch(()=>null);if(!res.ok)throw Error(answer?.error||'refusé ('+res.status+')');return answer;};
   let sku=null;
   // Même zone avant et après la validation : photos et vidéo ensemble, plusieurs fichiers à la fois.
   dropZone(right,{label:'Ajouter photos ou vidéo',hint:'Glissez-les ici, ou cliquez pour les choisir',accept:'image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime',geste:'fiche.photos',name:'media',onFiles:files=>run(async()=>{
    const refused=[];let added=0,video=null,saved=false;
    for(const [i,file] of files.entries()){say('Envoi '+(i+1)+' / '+files.length+'…');try{
     if(file.type.startsWith('video/')){
      if(file.size>40*1024*1024)throw Error('40 Mo au plus');
      video=(await send((editing?revisionUrl:reviewUrl)+'/video','video',file)).video;
      if(editing){videoAction.value='REPLACE';videoUrl.value=video.url;videoAction.dispatchEvent(new win.Event('change'));}else p.video=video;
     }else if(/^image\/(jpeg|png|webp)$/.test(file.type)){
      const photo=await optimizePhoto(file,win);
      if(editing){if(!saved){p.revision.version=(await call(revisionUrl,revisionPayload())).version;saved=true;}p.revision.version=(await send(revisionUrl+'/photos','image',photo,{base_token:p.revision.base_token,version:String(p.revision.version),...(sku?.value?{sku_id:sku.value}:{})})).version;}
      else {const {photo:row}=await send(reviewUrl+'/photos','image',photo);p.photos.push({...row,option_values:{},preview_url:row.url,fresh:true});}
      added++;
     }else throw Error('format non accepté');
    }catch(error){refused.push(file.name+' : '+error.message);}}
    if(editing&&video&&!added)p.revision.version=(await call(revisionUrl,revisionPayload())).version;
    const text=[added?added+' photo(s) ajoutée(s)':null,video?'vidéo ajoutée, à regarder puis confirmer':null,...refused].filter(Boolean).join(' · ');
    if(editing&&added){await open(p.product_ref,++revision,{...meta,mode:'modifier',rubrique:'photos'});}else if(!editing&&(added||video)){drawGallery();recheck();}
    say(text,!added&&!video);
   })},{el,btn});
   if(editing&&p.revision.media_options?.length){const l=el('label','Photos ajoutées pour',right);sku=el('select',null,l);el('option','Tout le produit',sku).value='';for(const k of p.revision.media_options)el('option',k.label,sku).value=k.id;}
   right.append(mediaHost);drawGallery();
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
    const refresh=()=>{panel.hidden=action.value!=='REPLACE';videoAttest.checked=false;};refresh();action.addEventListener('change',()=>{refresh();refreshPreview();});url.addEventListener('input',()=>{videoAttest.checked=false;refreshPreview();});
   }
   el('p',editing?(p.revision.stale?'Brouillon obsolète : les données qualifiées actuelles sont affichées.':'Le brouillon reste privé. Seule la revalidation remplace la fiche qualifiée.'):'Les photos ajoutées sont enregistrées tout de suite ; les retraits et la décision vidéo, à la validation.',right,'tv-note tv-save-scope');
   parts.take('photos');

   if(p.checks.length){const assistant=el('section',null,right,'tv-v3a-line');el('h2','À vérifier avant validation',assistant);const ul=el('ul',null,assistant);p.checks.forEach(c=>el('li',c,ul));parts.take('produit');}right.append(source);
   // Tout ce que Komerce a rempli : visible, avec son origine, jamais demandé.
   const auto=blocs.achat.s,shown=p.technical.filter(t=>!(p.customs&&t.label==='Douane')&&!(p.purchase_pending&&['Prix d’achat','Annoncé par le vendeur','Disponible chez le fournisseur'].includes(t.label))),gaps=shown.filter(t=>t.status==='MISSING').map(t=>t.label);
   source.prepend(el('p',gaps.length?'À compléter : '+gaps.join(' · '):'Tout est renseigné.',null,'tv-note tv-gaps'));
   // Réel : la valeur seule. Estimé, calculé ou manquant : c'est écrit sous la valeur.
   for(const t of shown){const target=blocs[t.group]||blocs.references,missing=t.status==='MISSING';target.tile(t.label,t.value||(t.status==='NOT_NEEDED'?'Sans objet':'Inconnu'),{note:missing?'':t.status==='REAL'||t.status==='NOT_NEEDED'?t.origin&&t.origin!=='fournisseur'?t.origin:'':STATUS[t.status]+(t.origin?' · '+t.origin:''),tone:missing?'missing':'',wide:t.group==='references'});}
   right.append(blocs.logistique.s);blocs.logistique.s.dataset.rubrique='logistique';
   if(p.source_title!==p.name)blocs.references.tile('Titre d’origine',p.source_title,{wide:true});
   if(p.choices.length)blocs.references.tile('Valeurs d’origine',p.choices.map(c=>c.axis+' : '+c.values.join(', ')).join(' · '),{wide:true});
   if(p.proofs){const files=p.proofs.files||[],d=blocs.achat.tile('Justificatifs',p.proofs.reference||null,{wide:true});files.forEach((f,n)=>{const a=el('a',(n||p.proofs.reference?' ':'')+'Pièce '+(n+1),d);if(f.private){a.removeAttribute('href');a.textContent='Justificatif privé reçu';}else{a.href=f.url;a.target='_blank';a.rel='noopener noreferrer';}});}
   if(p.only_market)el('p','Produit local, vendu seulement dans ce pays : '+p.only_market+'. ',right,'tv-note');
   // Prix : un conseil. Chaque responsable décide du sien sur son marché.
   parts.take('fournisseur');
   {const marketPrices=el('section',null,right,'tv-v3a-line');el('h2',p.only_market?'Prix conseillé':'Prix conseillés aux marchés',marketPrices);const prices=el('div',null,marketPrices,'tv-prices');
   const {live,technical}=marketGroups(p.prices),show=(parent,items)=>{for(const m of items){const text=m.amount==null?null:money(m.amount,m.currency);
    // Toucher un pays montre son prix conseillé dans la page client. Rien n'est enregistré : le responsable décide.
    const box=text?btn(null,parent,()=>{shownPrice=shownPrice===text+m.name?'':text+m.name;for(const n of marketPrices.querySelectorAll('.tv-prices>button'))n.setAttribute('aria-pressed',String(n===box&&!!shownPrice));previewPrice=shownPrice?text:'';refreshPreview();}):el('div',null,parent);if(text)box.setAttribute('aria-pressed','false');el('span',m.name,box);el('strong',text||'À calculer',box);}};show(prices,live);
   if(technical.length){const more=el('div',null,marketPrices,'tv-auto');el('h3','Marchés de test ('+technical.length+')',more);show(el('div',null,more,'tv-prices'),technical);}
   }
   parts.take('prix');
   if(p.blockers.length)el('p',(editing?'Contrôles de requalification : ':'Pas encore vendable : ')+p.blockers.join(' ; ')+'.',right,'tv-alert').dataset.rubrique='produit';
   const okLabel=el('label',null,sheet.footer,'tv-confirm'),ok=el('input',null,okLabel);ok.type='checkbox';el('span',editing?'J’ai vérifié les photos du produit, les choix et leur présentation française.':'J’ai vérifié toutes les photos sélectionnées : bon produit, sans texte étranger',okLabel);
   if(editing&&p.photos.some(f=>f.staged)){const label=el('label',null,sheet.footer,'tv-confirm');newPhotoConsent=el('input',null,label);newPhotoConsent.type='checkbox';el('span','Les nouvelles photos conservées montrent ce produit et ne comportent aucun texte client à qualifier.',label);}
   const actions=el('div',null,sheet.footer,'tv-actions');
   const run=async work=>{if(busy)return;busy=true;for(const b of actions.children)b.disabled=true;try{await work();}catch(error){say(error.message,true);}finally{busy=false;for(const b of actions.children)b.disabled=false;}};
   if(p.purchase_pending)drawPurchase(auto,{el,btn,call,market,url:reviewBase+'/'+encodeURIComponent(p.product_ref)+'/purchase',run,say,before:auto.querySelector('h2')});
   {const offer=right.querySelector(':scope > section:not([data-rubrique])');if(offer)offer.dataset.rubrique='fournisseur';}
   parts.take('*');parts.ready(heading);if(meta.rubrique)parts.show(meta.rubrique);
   // Un contrôle manquant ouvre la rubrique où il se règle.
   const stop=(key,text)=>{mode.set('modifier');parts.show(key);throw Error(text);};
   const editorialPayload=()=>{const [category,subcategory]=shelf.value.split('|');return {name:name.value,description:description.value,category,subcategory,facts:facts.map(f=>f.key),...(coverMediaId?{cover_media_id:coverMediaId}:{})};};
   const revisionUrl=reviewUrl+'/revision';
   const revisionPayload=()=>{if(p.revision.variant_changes_stale&&!variantDiscard)throw Error('Abandonnez les anciennes décisions de variantes.');return {...editorialPayload(),base_token:p.revision.base_token,version:p.revision.version,removed_photos:[...removed],...(videoAction?{video_action:videoAction.value,...(videoAction.value==='REPLACE'?{video_url:videoUrl.value}: {})}:{}),...(variantData||variantDiscard?{variant_changes:variantChanges,variant_token:variantData?.token}: {})};};
   btn(['Enregistrer','fiche.enregistrer'],actions,()=>run(async()=>{say('Enregistrement…');
    if(editing){if(p.revision.variant_changes_stale&&!variantDiscard)throw Error('Abandonnez les anciennes décisions de variantes.');const r=await call(revisionUrl,revisionPayload());p.revision.version=r.version;say('Brouillon privé enregistré. Fiche qualifiée inchangée.');}
    else {await call(reviewBase+'/'+encodeURIComponent(p.product_ref)+'/save',editorialPayload());say('Brouillon enregistré, sans validation.');}
   }),'tv-save-draft');
   const valid=btn([editing?'Revalider la fiche':'Valider la fiche','fiche.valider'],actions,()=>run(async()=>{
    const [category,subcategory]=shelf.value.split('|');
    if(!ok.checked)stop('photos','Cochez la vérification des photos.');if(!p.photos.some(f=>!removed.has(f.id)))stop('photos','Gardez au moins une photo.');
    say('Validation…');
    if(editing){if(variantChanges.length&&!variantAttest?.checked)stop('variantes','Confirmez les changements de variantes.');if(p.revision.variant_changes_stale&&!variantDiscard)throw Error('Abandonnez les anciennes décisions de variantes.');if(videoAction?.value==='REPLACE'&&!videoAttest?.checked)stop('photos','Regardez et confirmez la vidéo.');if(p.photos.some(f=>f.staged&&!removed.has(f.id))&&!newPhotoConsent?.checked)stop('photos','Confirmez les nouvelles photos.');await call(revisionUrl+'/validate',{...revisionPayload(),photos_without_text:true,...(variantChanges.length?{variants_confirmed:variantAttest.checked}:{}),...(newPhotoConsent?{new_photos_without_text:newPhotoConsent.checked}:{}),...(videoAction?.value==='REPLACE'?{video_confirmed:videoAttest.checked}:{})});await load();say(variantChanges.length?'Fiche requalifiée. Variantes enregistrées, identités existantes conservées.':'Fiche requalifiée. Identité, prix, stock et exposition conservés.');return;}
    await call(reviewBase+'/'+encodeURIComponent(p.product_ref)+'/validate',{...editorialPayload(),...(description.value.trim()?{}:{description:undefined}),removed_photos:[...removed],photos_without_text:true,...(videoDecision?{video_decision:videoDecision,video_url:p.video.url,...(videoDecision==='APPROVED'?{video_confirmed:true}:{})}:{}),...(customs?{customs_category:customs.value}:{}),...(!learn.hidden&&term.value.trim()?{learn_term:term.value.trim()}:{})});
    const text=name.value.trim()+' : validé. '+(market?'Comptez les pièces puis décidez du prix.':'Les responsables de marché peuvent décider de leur prix.');
    await load();say(text);
   }),'is-primary');
   function previewChoices(){
    if(!editing||!variantData||!variantChanges.length)return p.choices;
    const kept=variantData.items.filter(k=>!variantChanges.some(x=>x.action==='RETIRE'&&x.sku_id===k.id));
    if(kept.some(k=>!k.combo)&&p.choices.length!==1)return p.choices;
    const axes=new Map();for(const combo of [...kept.map(k=>k.combo||{[p.choices[0].axis]:k.label}),...variantChanges.filter(x=>x.action==='ADD').map(x=>x.combo)])
     for(const [axis,value] of Object.entries(combo||{})){if(!axes.has(axis))axes.set(axis,new Set());axes.get(axis).add(String(value));}
    return [...axes].map(([axis,values])=>({axis,values:[...values]}));
   }
   refreshPreview=previewSheet(left,()=>({name:name.value,ref:p.product_ref,...(previewPrice?{price:previewPrice}:{}),category:shelf.value?shelf.selectedOptions[0]?.textContent:'',description:description.value,images:p.photos.filter(f=>!removed.has(f.id)).map(f=>({id:String(f.id),url:f.preview_url||f.url,source_url:f.url,option_values:f.option_values,presentation_fr:f.presentation_fr})),choices:previewChoices().map(c=>({...c,display_name:p.preview_axes?.find(a=>a.key===c.axis)?.display_name,options:p.preview_axes?.find(a=>a.key===c.axis)?.values})),combinations:editing&&variantChanges.length?[]:p.preview_combinations,facts,video:editing?(videoAction?.value==='REMOVE'?'':videoAction?.value==='REPLACE'?videoUrl?.value||'':p.video?.url||''):(videoDecision==='REJECTED'?'':p.video?{...p.video,state:videoDecision==='APPROVED'?'APPROVED':p.video.state}:'')}),{el,btn,win});
   const publicMarkets=marketGroups(p.prices).live.filter(m=>/^[A-Z]{2}$/.test(m.market||''));
   if(publicMarkets.length&&/^[A-Za-z0-9-]{3,60}$/.test(p.product_ref||'')){
    const row=el('div',null,left.querySelector('.tv-preview'),'tv-v3a-row'),market=el('select',null,row);market.setAttribute('aria-label','Marché de comparaison boutique');for(const m of publicMarkets)el('option',m.name,market).value=m.market;
    const link=el('a','Comparer en boutique publiée',row);link.target='_blank';link.rel='noopener noreferrer';
    const update=()=>{link.href='/'+market.value+'/produit/'+encodeURIComponent(p.product_ref);};market.addEventListener('change',update);update();link.title='Ouverture de la fiche client réelle, uniquement si publiée sur ce marché.';
   }

   name.addEventListener('input',refreshPreview);shelf.addEventListener('change',refreshPreview);refreshPreview();
   valid.disabled=false;
   if(registryEntry)btn('Dossier technique',actions,()=>{if(!busy&&win.confirm('Ouvrir le dossier technique ? Les modifications non enregistrées de cette fiche seront perdues.'))leaveRegistry(true);});
   if(!editing)btn(['Plus tard','fiche.plus-tard'],actions,()=>{skipped.push(p.product_ref);say('Gardé pour plus tard.');void load();});
   if(!market&&!editing)btn(['Écarter','fiche.ecarter'],actions,()=>run(async()=>{if(!win.confirm('Écarter « '+(name.value.trim()||p.source_title)+' » ?'))return;
    await call(API+'/approval/'+encodeURIComponent(p.product_ref)+'/reject',{reason:'Écarté sur la fiche À valider'});await load();say('Produit écarté.');}),'is-danger');
  }
  form=await call(sheetBase+'/form').catch(()=>null);if(!form&&tab==='board')tab='todo';
  const ready=await load(),mounted=ready||(tab==='catalogue'&&!!queue);
  if(mounted&&!market&&typeof onRegistryReady==='function')onRegistryReady(openFromRegistry);
  if(ready&&start?.review){back=onBack;await open(start.review,++revision,queue.items.find(i=>i.product_ref===start.review)||{});}
  return mounted;
 }
 const money=(value,currency)=>Number(value).toLocaleString('fr-FR',{maximumFractionDigits:currency==='EUR'?2:0})+' '+currency;
 const priceText=money;
 /** L'essentiel pour décider : ce qu'il reste, et si le prix est trop bas. Tous les chiffres viennent du serveur. */
 function verdict(v){
  if(v.below_variable)return {tone:'is-bad',text:v.variable_cost_local==null?'Coût inconnu : la vente est bloquée.':'À perte : ce produit vous coûte '+money(v.variable_cost_local,v.currency)+'.'};
  const left='Il vous reste '+money(v.contribution_local,v.currency)+' par pièce.';
  if(v.requires_market_gate)return {tone:'is-low',text:left+' Prix risqué : restez au-dessus de '+money(v.minimum_safe_price_local,v.currency)+'.'};
  return {tone:'is-good',text:left};
 }
 // Responsable de marché : la fiche est déjà faite. Un prix, puis publier ; ou pas dans son pays.
 async function mountMarket(host,{market,win=root,onCatalogue=()=>{},start=false,onBack=null,onMessage=null}={}){
  const {el,btn,icon,call}=kit(host,win),MARKET='/api/market-delegation/markets/'+encodeURIComponent(market)+'/catalog/exposure';
  const LOCAL='/api/market-delegation/markets/'+encodeURIComponent(market)+'/local-products';
  let data=null,form=null,skipped=[],full=start==='board'?'board':false,revision=0,listed=false,started=null,back=null,startSheet=()=>{};const state={query:'',scroll:0},counts={};
  const sheetCtx={el,btn,icon,call,win,base:LOCAL,market,exits:null};
  // full : false = à publier, 'sale' = en vente, 'review' = à valider, null = création, true = catalogue complet.
  const onSale=()=>full==='sale';
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status');started=el('div',null,host);started.hidden=true;const body=el('div',null,host);status.setAttribute('role','status');
  const say=(text,bad=false)=>{if(onMessage&&!body.isConnected)onMessage(text,bad);else mirrorStatus(body,status,text,bad);};Object.assign(sheetCtx,{body,say});
  function drawBar(){
   bar.replaceChildren();el('h2','Atelier produits',bar);const group=el('div',null,bar,'tv-tabs');
   const open=mode=>()=>{back=null;full=mode;data=null;state.query='';state.filters={};state.scroll=0;state.ref=null;say('');void load();};
   const steps=start==='board'&&form;
   if(form)btn(steps?'Fiches':'Atelier',group,open('board')).setAttribute('aria-pressed',String(full==='board'));
   if(form)btn(['Kits','atelier.kits'],group,()=>{back=null;++revision;full='kits';onCatalogue(false);drawBar();say('');const own=el('div',null);body.replaceChildren(own);void openKits(own,sheetCtx);}).setAttribute('aria-pressed',String(full==='kits'));
   if(!steps)btn('À publier'+(counts.undecided===0?'':' · '+(counts.undecided??'…')),group,open(false)).setAttribute('aria-pressed',String(full===false));
   btn('En vente'+(counts.decided?' · '+counts.decided:''),group,open('sale')).setAttribute('aria-pressed',String(onSale()));
   if(form&&!steps)btn('À valider localement',group,()=>{back=null;void review();});
   const create=startSheet=resume=>{back=full==='board'?toBoard:null;++revision;full=null;onCatalogue(false);drawBar();say('');newSheet(resume);};started.hidden=true;if(form&&full!==null&&full!=='board'&&full!=='kits')void drawStarted(started,sheetCtx,create);
   if(form)btn(['+ Nouvelle fiche','fiche.creer'],group,()=>create(null),'is-create').setAttribute('aria-pressed',String(full===null));
   btn('Catalogue complet',group,()=>{back=null;++revision;full=true;drawBar();body.replaceChildren();say('');onCatalogue(true);}).setAttribute('aria-pressed',String(full===true));
  }
  /** Première page aussitôt affichée ; les suivantes complètent la liste sans fermer une fiche ouverte. */
  async function load(){
   if(back){const go=back;back=null;return go();}
   const mine=++revision,kind=onSale()?'decided':'undecided',page=async n=>(await call(MARKET+'?price_state='+kind+'&price_page='+n)).ready_to_sell;onCatalogue(false);drawBar();if(!data)body.replaceChildren(el('p','Chargement…'));
   // Remplacée par un clic plus récent : l'écran reste en place, ce n'est pas un échec de chargement.
   try{const out=await page(1);if(mine!==revision)return true;data=out;counts[kind]=out.pagination?.total;}
   catch(error){if(mine!==revision)return true;body.replaceChildren(el('p',error.message));return false;}
   drawBar();if(full==='board'){void board();return true;}list();if(data.pagination?.has_more)void more(mine,page);return true;
  }
  const toBoard=()=>{full='board';data=null;state.query='';state.ref=null;return load();};
  const review=(ref=null,leave=null)=>{++revision;full='review';drawBar();body.replaceChildren();return mount(body,{win,localMarket:market,start:ref?{review:ref}:null,onMessage:say,onBack:leave||(()=>{full=false;void load();})});};
  /** Le tableau du responsable : ses fiches, ses validations, ses prix. */
  const board=()=>drawBoard(body,sheetCtx,{resume:record=>startSheet(record),columns:[
   {key:'check',title:'À valider',empty:'Rien à valider.',async load(){const q=await call(LOCAL+'/review?view=todo');return {total:q.counts?.todo,cards:q.items.map(i=>toCheck(i,()=>review(i.product_ref,toBoard)))};}},
   {key:'price',title:'Prix à fixer',empty:'Aucun prix à fixer.',async load(){return {total:data.pagination?.total,cards:data.items.map(i=>({name:i.product_name||i.product_ref,meta:i.product_ref,ref:i.product_ref,image:i.image_url,open:['Fixer le prix',()=>{say('');back=toBoard;draw(i);}]}))};}}]});
  async function more(mine,page){
   try{for(let n=2;data.pagination?.has_more;n++){const next=await page(n);if(mine!==revision)return;const known=new Set(data.items.map(i=>i.product_id)),fresh=next.items.filter(i=>!known.has(i.product_id));if(!fresh.length)return;
     data={...next,items:[...data.items,...fresh]};if(listed)list();}}
   catch(error){if(mine===revision)say('Liste incomplète : '+error.message,true);}
  }
  /** État de vente d'un produit déjà décidé dans ce pays. */
  const saleStatus=i=>i.exposure_enabled?(i.local_price_active?'En vente':'Sans prix actif'):'Retiré de la vente';
  function list(){
   if(back){void load();return;}
   listed=true;const items=data.items.filter(i=>!skipped.includes(i.product_id));
   compact(body,{el,btn,items,state,total:data.pagination?.total,describe:i=>({name:i.product_name,ref:i.product_ref,meta:i.proposed_price?.amount==null?null:money(i.proposed_price.amount,i.proposed_price.currency)+(onSale()&&i.contribution_at_proposed_local!=null?' · reste '+money(i.contribution_at_proposed_local,i.proposed_price.currency)+' par pièce':''),status:onSale()?saleStatus(i):i.decision_state?.key==='BLOCKED'?'À vérifier':i.proposed_price?.amount==null?'Prix à définir':'À publier',tone:onSale()?(i.exposure_enabled&&i.local_price_active?'is-positive':'is-negative'):i.decision_state?.key==='BLOCKED'?'is-negative':''}),choose:i=>{say('');draw(i);}});
   if(!items.length)el('p',onSale()?'Aucun produit en vente.':data.items.length?'Les autres sont gardés pour plus tard':'Tout est publié',body);
   if(skipped.length)btn('Les reprendre',body,()=>{skipped=[];list();});
  }
  function draw(item){
   listed=false;body.replaceChildren();const active=item.local_price_active===true,decided=onSale(),shown=item.exposure_enabled===true;const sheet=sheetHeader(body,decided?saleStatus(item):'À publier',item.product_ref,()=>{if(!busy){++turn;win.clearTimeout(timer);list();say('');}},{el,btn});const card=el('div',null,sheet.content,'tv-card tv-fiche-v3a tv-fiche-publication'),right=el('section',null,card,'tv-sheet tv-v3a-editor'),left=el('section',null,card,'tv-photos tv-v3a-preview'),currency=item.proposed_price.currency;right.dataset.fichePane='editor';left.dataset.fichePane='preview';

   markFiche(sheet,el,{mobile:true});focusSheet(card,win);el('strong',item.product_name,right,'tv-name');if(item.description)el('p',item.description,right,'tv-note');if(item.supplier||item.origin||item.circuit)el('small',[item.supplier,item.origin,item.circuit].filter(Boolean).join(' · '),right,'tv-note');
   const stock=el('p','Disponible chez le fournisseur : '+Number(item.stock||0).toLocaleString('fr-FR')+' pièces',right,'tv-note'),pieces=el('div',null,right,'tv-pieces');pieces.hidden=true;
   const label=el('label','Votre prix en '+currency,right),price=el('input',null,label);price.name='price';price.inputMode='decimal';
   const advised=item.proposed_price.amount==null?null:currency==='EUR'?Math.ceil(item.proposed_price.amount*100)/100:Math.ceil(item.proposed_price.amount);
   price.value=advised==null?'':advised.toLocaleString('fr-FR');
   const galleryPhotos=(item.photos?.length?[...item.photos]:(item.image_url?[{id:'cover',url:item.image_url}]:[]));const coverIndex=galleryPhotos.findIndex(f=>f.url===item.image_url);if(coverIndex>0)galleryPhotos.unshift(galleryPhotos.splice(coverIndex,1)[0]);
   const refreshPreview=previewSheet(left,()=>({name:item.product_name,ref:item.product_ref,description:item.description,category:item.category,images:galleryPhotos.map(f=>f.url),price:amountOf(price.value)?money(amountOf(price.value),currency):''}),{el,btn,win});price.addEventListener('input',refreshPreview);refreshPreview();
   mediaGallery(right,{photos:galleryPhotos,video:item.video||null,readOnly:true,onSelect:url=>refreshPreview.select(url),el,btn,win});
   el('span',active?'Prix actuel : '+money(advised,currency):advised==null?'Pas de prix conseillé pour ce produit.':'Prix conseillé : '+money(advised,currency),right,'tv-note');
   const answer=el('p','',right,'tv-verdict');answer.setAttribute('role','status');
   // Promo datée : seulement sur un produit en vente ; le bloc reste absent tant qu'elle n'est pas activée.
   if(active){const slot=el('div',null,right,'tv-promo');void loadModule(win,'V44Promo','promo.js','La promo ne se charge pas. Rechargez la page.').then(()=>win.V44Promo.mount(slot,{el,btn,call,say,money,amountOf,url:PRICE+encodeURIComponent(market)+'/products/'+encodeURIComponent(item.product_ref)+'/promotion',switchUrl:PRICE+encodeURIComponent(market)+'/features/dated-promo'})).catch(e=>say(e.message,true));}
   const rival=el('span','',right,'tv-note');rival.hidden=true;
   const actions=el('div',null,sheet.footer,'tv-actions'),base=PRICE+encodeURIComponent(market)+'/products/'+encodeURIComponent(item.product_ref)+'/local-price';
   let checked=null,busy=false,held=true,turn=0,timer=null;
   const run=async work=>{if(busy)return;busy=true;for(const b of actions.children)b.disabled=true;try{await work();}catch(error){say(error.message,true);}finally{busy=false;for(const b of actions.children)b.disabled=false;publish.disabled=!checked||held;}};
   // Produit déjà en vente : même fiche, le prix change sans interrompre la vente ; un prix atypique demande un second clic.
   let warned=null,risky=false;
   const publish=active?btn(['Enregistrer le prix','fiche.prix'],actions,()=>run(async()=>{
    if(risky&&warned!==checked){warned=checked;publish.textContent='Confirmer ce prix';say('Prix inhabituel par rapport au marché ou au prix actuel : confirmez pour l’enregistrer.');return;}
    await call(base+'/change-active',{amount:checked,expected_amount:item.proposed_price.amount,acknowledged_risk:risky});
    const text=item.product_name+' : nouveau prix '+money(checked,currency)+'.';await load();say(text);
   }),'is-primary'):btn(['Publier','fiche.publier'],actions,()=>run(async()=>{
    const reason='Prix décidé par le responsable du marché';
    await call(base,{amount:checked,reason});await call(base+'/activate',{reason});
    const text=item.product_name+' : en vente à '+money(checked,currency)+'.';await load();say(text);
   }),'is-primary');
   if(decided&&(active||shown))btn(shown?['Retirer de la vente','fiche.retirer']:['Remettre en vente','fiche.remettre'],actions,()=>run(async()=>{if(shown&&!win.confirm('Retirer « '+item.product_name+' » de la vente dans votre pays ?'))return;
    await call(MARKET+'/'+encodeURIComponent(item.product_id),{commercial_exposure:shown?'DISABLED':'ENABLED'},'PUT');await load();say(item.product_name+(shown?' est retiré de la vente.':' est de nouveau en vente.'));}),shown?'is-danger':'');
   if(!decided)btn(['Plus tard','fiche.plus-tard'],actions,()=>{skipped.push(item.product_id);say('Gardé pour plus tard.');void load();});
   if(!decided)btn(['Pas dans mon pays','fiche.refuser-marche'],actions,()=>run(async()=>{if(!win.confirm('Ne pas vendre « '+item.product_name+' » dans votre pays ?'))return;
    await call(MARKET+'/'+encodeURIComponent(item.product_id),{commercial_exposure:'DISABLED'},'PUT');await load();say(item.product_name+' ne sera pas vendu dans votre pays.');}),'is-danger');
   const check=async()=>{
    const mine=++turn,amount=amountOf(price.value);checked=null;risky=false;warned=null;if(active)publish.textContent='Enregistrer le prix';publish.disabled=true;answer.className='tv-verdict';answer.textContent=amount?'Calcul…':'Indiquez votre prix.';rival.hidden=true;if(!amount)return;
    try{const v=await call(base+'/price-preview',{amount});if(mine!==turn)return;const r=verdict(v);answer.textContent=r.text;answer.classList.add(r.tone);
     if(v.market_low&&v.market_high){rival.hidden=false;rival.textContent='Chez les autres : de '+money(v.market_low,currency)+' à '+money(v.market_high,currency)+'.';}
     risky=v.requires_acknowledgement===true;if(v.can_proceed&&item.can_approve&&!(active&&amount===item.proposed_price.amount)){checked=amount;publish.disabled=busy||held;}
     if(!item.can_approve)answer.textContent+=active?' Vous n’avez pas le droit de changer ce prix.':' Vous n’avez pas le droit de publier.';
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
    btn(['J’ai les pièces','fiche.compter'],pieces,()=>run(async()=>{
     const res=await win.fetch(LOCAL+'/'+encodeURIComponent(item.product_id)+'/receive',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json','Idempotency-Key':key},body:JSON.stringify({relais_id:relay.value,pieces:counts.map(x=>({offer_id:x.o.id,quantity:amountOf(x.i.value)||0}))})});
     const answer=await res.json().catch(()=>null);if(!res.ok)throw Error(answer?.error||'Refusé ('+res.status+').');
     const gap=answer.result.receipts.filter(x=>x.announced!==x.counted);await load();say(answer.result.quantity+' pièces comptées et enregistrées.'+(gap.length?' Écart avec l’annonce du vendeur noté.':'')+' Fixez votre prix.');
    }),'is-primary');
   };
   void local();
   if(item.decision_state.key==='BLOCKED'){price.disabled=true;publish.disabled=true;answer.textContent='Ce produit ne peut pas encore recevoir de prix.';answer.classList.add('is-bad');}else void check();
  }
  const newSheet=(resume=null)=>openSheet({...sheetCtx,form,local:true,submitUrl:LOCAL,reviewUrl:LOCAL+'/review',say,onBack:()=>{full=false;void load();},onDone:async out=>{
   back=null;form=await call(LOCAL+'/form').catch(()=>form);full=false;await load();
   if(out.status==='TO_APPROVE'){await review();say(out.draft_only?'Brouillon enregistré. Complétez la fiche et l’offre locale.':'Fiche créée. Validez-la ici, sans Direction.');}else say('Fiche à compléter : '+out.reason,true);}},resume);
  form=await call(LOCAL+'/form').catch(()=>null);
  if(!form&&full==='board')full=false;
  if(start?.review&&form){const leave=onBack||toBoard;await review(start.review,leave);return true;}
  const ready=await load();
  if(start==='review'&&form){await review();say('Fiche créée. Validez-la ici.');}
  if(start?.price&&ready){const item=data.items.find(i=>i.product_ref===start.price);if(item){back=onBack;draw(item);}else{state.query=start.price;list();}}
  return ready;
 }
 async function mountHub(host,{win=root}={}){
  const {el,btn,icon,call}=kit(host,win),base='/api/hub-station/product-sheet',form=await call(base+'/form').catch(()=>null);if(!form)return false;
  const bar=el('div',null,host,'tv-bar'),status=el('p','',host,'tv-status'),started=el('div',null,host),body=el('div',null,host);status.setAttribute('role','status');started.hidden=true;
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
  const sheetCtx={body,el,btn,icon,call,win,say,base,market:null,exits:null};
  const create=(resume=null)=>{if(busy)return;++revision;started.hidden=true;void openSheet({...sheetCtx,form,local:false,submitUrl:base,reviewUrl:null,onBack:()=>{body.replaceChildren();say('');void drawStarted(started,sheetCtx,create);},onDone:async out=>{
   void drawStarted(started,sheetCtx,create);
   if(out.status==='TO_APPROVE'&&out.draft_only){state.query='';state.ref=out.product_ref;openPurchase({product_ref:out.product_ref});say('Brouillon enregistré. Vous pouvez compléter l’offre maintenant ou plus tard.');return;}
   body.replaceChildren();say(out.status==='TO_APPROVE'?'Fiche transmise à la Direction : '+out.product_ref:'Fiche à compléter : '+out.reason,out.status!=='TO_APPROVE');
  }},resume);};
  btn(['+ Nouvelle fiche','fiche.creer'],bar,()=>create());void drawStarted(started,sheetCtx,create);
  btn('Offres à compléter',bar,()=>void loadPurchases());void loadPurchases();return true;
 }
 const api={mount,mountMarket,mountHub,amountOf,verdict};
 if(typeof module!=='undefined'&&module.exports)module.exports={...api,marketGroups,safeMediaUrl,photoStatus,formatChoices};else root.V44ToValidate=api;
})(typeof window!=='undefined'?window:globalThis);
