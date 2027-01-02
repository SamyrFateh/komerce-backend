/**
 * @komerce-arch-lite
 * @role          boutique-on-demand
 * @domain        boutique
 * @layer         ui-component
 * @owner         public/boutique/js/b-on-demand.js
 * @purpose       Client request inbox and private conversation, using existing identity.
 * @impact-areas  boutique, notifications, market-delegation
 */
'use strict';
import {requireIdentity} from './b-identity.js';
import {bus} from './b-bus.js';
import {state} from './b-store.js';
const BASE='/api/client-requests';
const STATUS={new:'Nouvelle',in_progress:'En cours',closed:'Clôturée'};
let recentHost=null,installed=false,dialog=null,session=0,timer=null,opening=false;
function node(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e}
async function request(path,method='GET',body,type){
  const res=await fetch(path,{method,body,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(type?{'Content-Type':type}:{})}});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(new Error(data.error||'Demande indisponible.'),{status:res.status});
  return data;
}
function path(ref){return BASE+'/'+encodeURIComponent(ref)}
function marketCode(){return window.KomerceMarket?.get()?.code||null}
function stop(){if(timer)clearInterval(timer);timer=null}
function shell(){if(dialog)return dialog;dialog=node('dialog',null,'k-on-demand');dialog.setAttribute('aria-labelledby','k-on-demand-title');dialog.addEventListener('close',()=>{session++;stop();dispose();dialog.replaceChildren();if(trigger?.isConnected)trigger.focus();trigger=null;if(recentHost?.isConnected)void renderRecentRequests(recentHost)});dialog.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();dialog.close()}});document.body.append(dialog);return dialog}

// Un seul parcours pour tous les besoins : photos, commentaire facultatif, conversation.
const MAX=5*1024*1024,MAX_PHOTOS=6,CALL_ME='Je souhaite être rappelé.';
const ICONS={
 camera:['M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z','M12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z'],
 gallery:['M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z','M8.5 7a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z','m21 15-5-5L5 21'],
 send:['m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13'],
 call:['M22 16.9v3a2 2 0 0 1-2.2 2 18 18 0 0 1-7.9-2.8 18 18 0 0 1-5.5-5.5 18 18 0 0 1-2.8-7.9A2 2 0 0 1 5.6 3.5h3a2 2 0 0 1 2 1.7l.7 3.4-2 2a14 14 0 0 0 5.1 5.1l2-2 3.4.7a2 2 0 0 1 1.7 2Z']
};
function icon(name){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','k-od-svg');for(const d of ICONS[name]){const e=document.createElementNS(ns,'path');e.setAttribute('d',d);svg.append(e)}return svg}
/** Photo agrandie : indispensable pour relire une référence gravée. */
function enlarge(src){const v=node('dialog',null,'k-od-viewer'),img=node('img');img.src=src;img.alt='Photo agrandie';v.setAttribute('aria-label','Photo agrandie');v.append(img,button('Fermer',()=>v.close()));v.addEventListener('close',()=>v.remove());document.body.append(v);v.showModal()}
function photo(src,alt){const img=node('img');img.src=src;img.alt=alt;img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label',alt+', agrandir');img.addEventListener('click',()=>enlarge(src));img.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();enlarge(src)}});return img}
let cleanup=null,trigger=null;
function dispose(){if(cleanup){cleanup();cleanup=null}}
function button(text,fn,style='secondary'){const b=node('button',text,'k-od-btn k-od-'+style);b.type='button';b.addEventListener('click',()=>fn());return b}
function header(title,back,subtitle='Échange privé · Votre conseiller'){
 const h=node('header',null,'k-on-demand-head');
 if(back){const b=button('‹',back,'icon');b.setAttribute('aria-label','Retour');h.append(b)}
 const avatar=node('span','K','k-od-avatar');avatar.setAttribute('aria-hidden','true');
 const copy=node('div',null,'k-od-heading'),t=node('h2',title);t.id='k-on-demand-title';t.tabIndex=-1;copy.append(t,node('small',subtitle));
 const close=button('×',()=>shell().close(),'icon');close.setAttribute('aria-label','Fermer');h.append(avatar,copy,close);return h
}
function active(s){return session===s&&dialog?.open}
function feedback(){const e=node('p',null,'k-on-demand-feedback');e.setAttribute('role','status');return e}
function panel(){return node('div',null,'k-od-scroll')}
function focusTitle(){shell().querySelector('#k-on-demand-title')?.focus({preventScroll:true})}
function helper(text){const e=node('div',null,'k-od-helper');e.append(node('small','Aide à la demande'),node('p',text));return e}
function textField(value,change,placeholder){
 const wrap=node('label',null,'k-od-field'),input=node('textarea');input.name='body';input.rows=2;input.maxLength=2000;input.placeholder=placeholder;input.value=value;input.setAttribute('aria-label','Votre message');input.addEventListener('input',()=>change(input.value));wrap.append(input);return wrap
}
function draft(motif='other',body='',productId=null,skuId=null){return {motif,body,productId,skuId,market:marketCode(),photos:[],busy:false,photoBusy:false,disposed:false}}
function resetPhotos(d){d.photos=[]}
function readPreview(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Aperçu de la photo indisponible.'));reader.readAsDataURL(file)})}
function ownDraft(d){dispose();cleanup=()=>{d.disposed=true;resetPhotos(d)}}
async function preparePhoto(file){
 if(!file?.type?.startsWith('image/'))throw Error('Choisissez une image.');
 if(typeof createImageBitmap!=='function'){
  // Navigateur ancien : la photo part telle quelle si le serveur sait la lire.
  const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type];
  if(!ext||file.size>MAX)throw Error('Choisissez une photo JPEG, PNG ou WebP de moins de 5 Mo.');
  return new File([file],'photo.'+ext,{type:file.type})
 }
 // Toujours redessinée : elle arrive à l'endroit (le serveur retire l'orientation EXIF) et plus légère.
 // 2560 px de grand côté gardent lisible une référence gravée.
 let bitmap;try{bitmap=await createImageBitmap(file)}catch{throw Error('Photo non lisible. Essayez une autre photo.')}
 try{for(const [edge,quality] of [[2560,.92],[2048,.88],[1600,.84]]){
  const ratio=Math.min(1,edge/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
  const ctx=canvas.getContext('2d');if(!ctx)break;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.size<=MAX)return new File([blob],'photo.jpg',{type:'image/jpeg'})
 }}finally{bitmap.close()}
 throw Error('Photo trop volumineuse. Essayez une photo plus légère.')
}
function picker(d,msg,changed=()=>{},compact=false){
 const box=node('div',null,'k-od-photos'+(compact?' is-compact':'')),preview=node('div',null,'k-od-previews'),tools=node('div',null,'k-od-photo-actions');
 const gallery=node('input'),camera=node('input');gallery.type=camera.type='file';gallery.accept=camera.accept='image/*';gallery.multiple=true;camera.setAttribute('capture','environment');gallery.hidden=camera.hidden=true;
 gallery.setAttribute('aria-label','Choisir des photos');camera.setAttribute('aria-label','Prendre une photo');
 const source=(name,title,hint,input)=>{const b=button('',()=>input.click(),compact?'icon':'source');b.classList.add('k-od-'+name);b.append(icon(name));if(compact){b.setAttribute('aria-label',hint);b.title=title}else b.append(node('span',title),node('small',hint));return b};
 const take=source('camera','Appareil photo','Prendre une photo',camera),choose=source('gallery','Galerie','Choisir des photos',gallery);
 tools.append(take,choose);
 const count=node('small',null,'k-od-muted');
 if(!compact){const top=node('div',null,'k-od-photo-top');top.append(node('strong','Photos'),count);box.append(top)}
 box.append(preview);if(!compact)box.append(tools);box.append(gallery,camera);
 const redraw=()=>{preview.replaceChildren();for(const item of d.photos){const tile=node('div',null,'k-od-preview');const b=button('×',()=>{if(d.busy)return;d.photos=d.photos.filter(p=>p!==item);msg.textContent='';redraw();changed()},'remove');b.setAttribute('aria-label','Retirer la photo');tile.append(photo(item.url,'Photo à envoyer'),b);preview.append(tile)}count.textContent=d.photoBusy?'Préparation…':d.photos.length+' / '+MAX_PHOTOS;choose.disabled=take.disabled=d.photos.length>=MAX_PHOTOS||d.busy||d.photoBusy};
 async function add(files){
  if(!files.length||d.photoBusy||d.busy||d.disposed)return;d.photoBusy=true;msg.textContent='';redraw();changed();
  let problem='';
  // Une photo illisible n'empêche pas les suivantes d'être ajoutées.
  for(const file of files){if(d.disposed)break;if(d.photos.length>=MAX_PHOTOS){problem='Maximum '+MAX_PHOTOS+' photos par envoi.';break}
   try{const result=await preparePhoto(file),url=await readPreview(result);if(d.disposed)break;d.photos.push({file:result,url})}catch(e){problem=e.message}
  }
  d.photoBusy=false;if(!d.disposed){msg.textContent=problem;redraw();changed()}
 }
 for(const input of [gallery,camera])input.addEventListener('change',()=>{const files=[...input.files];input.value='';void add(files)});
 box.addEventListener('dragover',e=>{if(e.dataTransfer?.types?.includes('Files'))e.preventDefault()});
 box.addEventListener('drop',e=>{e.preventDefault();void add([...e.dataTransfer.files])});
 redraw();return {box,tools,add,redraw}
}
function bindPaste(input,p){input.addEventListener('paste',e=>{const files=[...(e.clipboardData?.files||[])];if(files.length){e.preventDefault();void p.add(files)}})}
function payload(d,create){
 const data=new FormData(),body=d.body.trim();
 if(!body&&!d.photos.length)throw Error('Ajoutez une photo ou écrivez un mot.');
 if(body.length>2000)throw Error('Votre message est trop long (2 000 caractères maximum).');
 data.append('body',body);for(const item of d.photos)data.append('photos',item.file);
 if(create){const market=d.market;if(!market||market!==marketCode())throw Error('Le marché a changé. Ouvrez une nouvelle demande.');data.append('market',market);data.append('motif',d.motif);if(d.motif==='express'&&d.productId){data.append('product_id',d.productId);if(d.skuId)data.append('sku_id',d.skuId)}}
 return data
}
function startRequest(seed={}){
 stop();const s=++session,d=draft(seed.motif||'other',seed.body||'',seed.productId||null,seed.skuId||null);ownDraft(d);
 const content=panel(),msg=feedback(),bottom=node('div',null,'k-od-bottom');
 const ready=()=>{send.disabled=d.busy||d.photoBusy||(!d.photos.length&&!d.body.trim())};
 const send=button('Envoyer ma demande',async()=>{
  if(d.busy||d.photoBusy)return;let data;try{data=payload(d,true)}catch(e){msg.textContent=e.message;return}
  d.busy=true;ready();p.redraw();msg.textContent='Envoi…';
  // En cas de coupure, photos et commentaire restent là : il suffit de renvoyer.
  try{const result=await request(BASE,'POST',data);if(active(s)){dispose();await thread(result.request.reference)}}catch(e){if(active(s))msg.textContent=e.message}finally{d.busy=false;if(!d.disposed){ready();p.redraw()}}
 },'primary');
 send.append(icon('send'));
 const p=picker(d,msg,ready),input=textField(d.body,value=>{d.body=value;ready()},'Facultatif');
 input.prepend(node('span','Référence ou commentaire'));input.querySelector('textarea').setAttribute('aria-label','Référence ou commentaire');bindPaste(input,p);
 shell().replaceChildren(header('Déposer une demande',()=>inbox(),d.market||'Komerce'),content,bottom);
 content.append(node('p','Montrez-nous ce que vous cherchez. Une photo suffit.','k-od-lead'),p.box,input);
 bottom.append(msg,send);ready();focusTitle()
}
function compose({submit}){
 const d=draft(),f=node('form',null,'k-on-demand-compose'),msg=feedback(),send=node('button',null,'k-od-btn k-od-primary k-od-send');send.type='submit';send.setAttribute('aria-label','Envoyer le message');send.append(icon('send'));ownDraft(d);
 const ready=()=>{send.disabled=d.busy||d.photoBusy||(!d.photos.length&&!d.body.trim())};
 const input=textField('',value=>{d.body=value;ready()},'Votre message…'),p=picker(d,msg,ready,true);input.querySelector('textarea').rows=1;bindPaste(input,p);
 const row=node('div',null,'k-od-send-row');row.append(p.tools,input,send);f.append(p.box,row,msg);ready();
 f.addEventListener('submit',async e=>{e.preventDefault();if(d.busy||d.photoBusy)return;let data;try{data=payload(d,false)}catch(err){msg.textContent=err.message;return}
  d.busy=true;ready();p.redraw();msg.textContent='Envoi…';
  try{await submit(data);if(!d.disposed){resetPhotos(d);d.body='';input.querySelector('textarea').value='';msg.textContent='Envoyé.'}}
  catch(err){if(!d.disposed)msg.textContent=err.message}finally{d.busy=false;if(!d.disposed){ready();p.redraw()}}
 });return f
}
function renderMessages(host,ref,messages,prepend=false){
  const fragment=document.createDocumentFragment();for(const m of messages){if(m.visibility!=='client')continue;const item=node('article',null,'k-on-demand-message'+(m.author_side==='client'?' is-own':''));item.dataset.messageId=m.id;item.append(node('small',m.author_side==='client'?'Vous':'Conseiller'));if(m.attachments?.length){const grid=node('div',null,'k-od-message-photos');for(const a of m.attachments){const img=photo(path(ref)+'/attachments/'+encodeURIComponent(a.id),'Photo jointe');img.loading='lazy';grid.append(img)}item.append(grid)}if(m.body)item.append(node('p',m.body));fragment.append(item)}
  if(prepend)host.prepend(fragment);else{host.replaceChildren(fragment);host.scrollTop=host.scrollHeight}
}

function requestTitle(r){const day=r.created_at?new Date(r.created_at):null;return 'Demande'+(day&&!Number.isNaN(day.getTime())?' du '+day.toLocaleDateString('fr-FR',{day:'numeric',month:'long'}):'')}
async function inbox(seed=null){
 stop();dispose();const s=++session,content=panel(),list=node('div',null,'k-on-demand-list'),msg=feedback(),create=button('Déposer une demande',()=>startRequest(seed||{}),'primary');
 create.disabled=true;shell().replaceChildren(header('Votre conseiller Komerce'),content);focusTitle();
 content.append(node('p','Montrez-nous ce que vous cherchez, nous vous répondons ici.','k-od-lead'),create,node('h3','Mes demandes'),list,msg);
 let oldest=null;
 async function load(append=false){try{const data=await request(BASE+(append&&oldest?'?before='+encodeURIComponent(oldest):''));if(!active(s))return;create.disabled=false;const rows=data.requests||[];if(!append)list.replaceChildren();if(!rows.length&&!append)list.append(node('p','Aucune demande pour le moment.','k-od-muted'));list.querySelector('[data-more]')?.remove();for(const r of rows){const b=button('',()=>thread(r.reference),'conversation');b.append(node('strong',requestTitle(r)),node('small',STATUS[r.status]||r.status),node('span','›'));list.append(b)}oldest=rows.at(-1)?.reference||null;if(rows.length===50){const more=button('Demandes précédentes',()=>load(true));more.dataset.more='1';list.append(more)}}catch(err){if(active(s))msg.textContent=err.message}}
 await load();if(seed&&active(s)&&!msg.textContent)startRequest(seed)
}
async function thread(ref){
  stop();dispose();const s=++session;const d=shell();const title=header('Votre demande',()=>inbox());const bar=node('div',null,'k-od-thread-bar'),state=node('p',null,'k-od-state');const log=node('div',null,'k-on-demand-thread');log.setAttribute('role','log');const msg=feedback();const controls=node('div',null,'k-od-bottom');let last='',older=false,loading=false,offered='';const offer=node('div',null,'k-od-offer');
  const call=button('Appelez-moi',async()=>{if(call.disabled)return;call.disabled=true;const data=new FormData();data.append('body',CALL_ME);try{await request(path(ref)+'/messages','POST',data);if(active(s)){await load(true);msg.textContent='Votre conseiller est prévenu.'}}catch(err){if(active(s)){call.disabled=false;msg.textContent=err.message}}},'call');call.prepend(icon('call'));bar.append(state,call);
  const earlier=button('Messages précédents',async()=>{const first=log.firstElementChild?.dataset.messageId;if(!first)return;try{const data=await request(path(ref)+'?before='+encodeURIComponent(first));if(active(s)){older=true;renderMessages(log,ref,data.messages||[],true)}}catch(err){msg.textContent=err.message}});earlier.hidden=true;
  d.replaceChildren(title,bar,earlier,log,offer,controls,msg);
  focusTitle();const form=compose({submit:async data=>{await request(path(ref)+'/messages','POST',data);if(active(s))await load(true)}});controls.append(form);
  async function load(force=false){if(loading)return;loading=true;try{const data=await request(path(ref));if(!active(s))return;const r=data.request;state.textContent=requestTitle(r)+' · '+(STATUS[r.status]||r.status);form.hidden=call.hidden=r.status==='closed';const mark=JSON.stringify([r.proposal||null,r.ordering||null]);if(mark!==offered){offered=mark;offer.replaceChildren(...(r.proposal?[proposalCard(ref,r.proposal,r.ordering,()=>load(true),msg)]:[]))}const messages=data.messages||[];if(!older)earlier.hidden=messages.length<100;const signature=JSON.stringify(messages.map(m=>[m.id,m.attachments?.map(a=>a.id)]));if(force||signature!==last){if(!older||force){renderMessages(log,ref,messages);older=false}else{const known=new Set([...log.children].map(e=>e.dataset.messageId));for(const m of messages.filter(m=>!known.has(m.id))){const temp=node('div');renderMessages(temp,ref,[m]);log.append(...temp.children)}}last=signature}msg.textContent=''}catch(err){if(active(s)){msg.textContent=err.message;if([401,403,404].includes(err.status)){stop();form.hidden=true;log.replaceChildren()}}}finally{loading=false}}
  await load();if(active(s))timer=setInterval(()=>{if(document.visibilityState==='visible')load()},30000);
}

const PROPOSAL={accepted:'Vous avez accepté. Votre conseiller vous recontacte pour la commande.',declined:'Vous avez refusé cette proposition.',expired:'Cette proposition a expiré. Écrivez-nous pour en recevoir une autre.'};
/** La proposition en cours : le prix, le délai, et deux réponses. */
function proposalCard(ref,p,ordering,reload,msg){
 const box=node('div',null,'k-od-proposal');box.dataset.proposal=String(p.version);
 box.append(node('strong',p.label),node('p',Number(p.amount).toLocaleString('fr-FR')+' '+p.currency,'k-od-price'),node('small','Livraison sous '+p.delay_days+' jours'));
 if(p.status!=='sent'){box.append(node('p',p.status==='accepted'&&ordering?'Vous avez accepté.':PROPOSAL[p.status]||''));if(p.status==='accepted')orderBlock(box,ref,p,ordering,reload,msg);return box}
 box.append(node('small','Valable jusqu’au '+new Date(p.expires_at).toLocaleDateString('fr-FR',{day:'numeric',month:'long'})));
 const row=node('div',null,'k-od-proposal-actions');
 const answer=decision=>async()=>{for(const b of row.children)b.disabled=true;try{await request(path(ref)+'/proposal','POST',JSON.stringify({version:p.version,decision}),'application/json');await reload()}catch(e){msg.textContent=e.message;for(const b of row.children)b.disabled=false}};
 row.append(button('Non merci',answer('decline')),button('J’accepte',answer('accept'),'primary'));box.append(row);return box
}

/** Après l'accord : le relais, puis « Commander ». On paie en retirant. */
function orderBlock(box,ref,p,ordering,reload,msg){
 if(!ordering)return;
 if(ordering.order_reference){box.append(node('p','Commande '+ordering.order_reference+' enregistrée. Suivez-la dans « Commandes ».'));return}
 if(ordering.waiting_supplier){box.append(node('p','Nous validons le fournisseur. Vous pourrez commander ici.'));return}
 if(ordering.expired){box.append(node('p','L’offre n’est plus disponible. Écrivez à votre conseiller.'));return}
 if(!ordering.relays?.length)return;
 const label=node('label','Où retirer ?'),relay=node('select');
 for(const r of ordering.relays){const o=node('option',r.name);o.value=r.id;relay.append(o)}
 label.append(relay);
 const go=button('Commander · payer au relais',async()=>{go.disabled=true;try{await request(path(ref)+'/order','POST',JSON.stringify({version:p.version,relais_id:relay.value}),'application/json');await reload()}catch(e){msg.textContent=e.message;go.disabled=false}},'primary');
 box.append(label,go)
}

/** Les dernières demandes, lisibles d'un coup d'œil dans Mon Komerce ; un appui ouvre la conversation. */
export async function renderRecentRequests(host){
 if(!host)return;recentHost=host;
 try{
  const rows=(await request(BASE)).requests||[];
  host.replaceChildren(...rows.slice(0,10).map(r=>{const b=button('',()=>{openOnDemand(r.reference,b).catch(()=>{})},'conversation');b.append(node('strong',requestTitle(r)),node('small',STATUS[r.status]||r.status),node('span','›'));return b}));
 }catch{host.replaceChildren()} // « Voir mes demandes » reste disponible et dira l'erreur.
}

export async function openOnDemand(ref=null,origin=null,seed=null){
 if(opening)return;opening=true;try{
  const user=await requireIdentity({reason:'contacter un conseiller Komerce',title:'Confirmer votre identité',returnFocusTo:origin});if(!user)return;
  const d=shell();if(d.open&&!ref&&!seed){d.querySelector('[aria-label="Fermer"]')?.focus();return}trigger=origin;if(!d.open){if(typeof d.show==='function'&&window.matchMedia?.('(min-width: 900px)').matches)d.show();else d.showModal()}
  if(user.role!=='client'){
   stop();dispose();session++;const content=panel();content.append(helper('Vous utilisez une session interne. Pour envoyer une demande commerciale, ouvrez la boutique dans une session client séparée.'));const link=node('a','Accéder à mon espace professionnel','k-od-btn k-od-primary');link.href='/admin';content.append(link);d.replaceChildren(header('Votre conseiller Komerce'),content);focusTitle();return
  }
  if(ref)await thread(ref);else await inbox(seed)
 }finally{opening=false}
}
/** Décalage vertical (px, ≤ 0) qui dégage la bulle des boutons « + » et favoris qu'elle recouvrirait. */
function fabShift(fab,controls,gap=6){
 let shift=0;
 for(let i=0;i<4;i++){
  const top=fab.top+shift,bottom=fab.bottom+shift;
  const hit=controls.find(c=>c.right+gap>fab.left&&c.left-gap<fab.right&&c.bottom+gap>top&&c.top-gap<bottom);
  if(!hit)return shift;
  shift=Math.floor(hit.top-gap-fab.bottom);
 }
 return shift;
}
// La bulle flotte au-dessus de la grille : sans cela elle prend le clic destiné au bouton d'ajout placé dessous.
function keepFabClear(){
 const fab=document.getElementById('k-wa-fab');if(!fab||typeof requestAnimationFrame!=='function')return;
 let queued=false,shift=0;
 const place=()=>{queued=false;const b=fab.getBoundingClientRect();if(!b.width)return;
  const base={left:b.left,right:b.right,top:b.top-shift,bottom:b.bottom-shift};
  const near=[...document.querySelectorAll('.k-card-add,.k-card-fav')].map(n=>n.getBoundingClientRect()).filter(r=>r.width&&r.bottom>base.top-260&&r.top<base.bottom+20);
  const next=fabShift(base,near);if(next!==shift){shift=next;fab.style.marginBottom=shift?-shift+'px':'';}
 };
 const ask=()=>{if(!queued){queued=true;requestAnimationFrame(place)}};
 window.addEventListener('scroll',ask,{passive:true,capture:true});window.addEventListener('resize',ask,{passive:true});
 bus.on('cart:update',ask);document.addEventListener('click',ask);ask();
 // Les cartes arrivent après le premier calcul : replacer la bulle à chaque rendu de la grille.
 const grid=document.getElementById('k-grid');
 if(grid&&typeof MutationObserver==='function')new MutationObserver(ask).observe(grid,{childList:true});
}
export function setupOnDemand(){
 if(installed)return;installed=true;
 keepFabClear();
 document.addEventListener('click',e=>{const b=e.target.closest?.('[data-on-demand]');if(!b)return;e.preventDefault();
  let seed=b.dataset.onDemand==='new'?{motif:'other'}:b.dataset.onDemand==='search'?{motif:'other',body:document.getElementById('k-search-input')?.value?.trim()||''}:null;
  if(b.dataset.onDemand==='product'&&state.modalOpen&&state.modalProduct?.id){const p=state.modalProduct;seed={motif:'express',body:p.name||'',productId:String(p.id),skuId:state.modalSelection?.selected_sku_id||null}}
  if(b.dataset.onDemand==='search')document.getElementById('k-search-dropdown')?.classList.remove('open');
  openOnDemand(null,b,seed).catch(()=>{})
 });
 bus.on('on-demand:open',payload=>openOnDemand(payload?.reference||null).catch(()=>{}));
 window.addEventListener('komerce:identity-cleared',()=>{if(dialog?.open)dialog.close()})
}
