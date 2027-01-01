/**
 * @komerce-arch-lite
 * @role          product-detail-b-pdp-draft-preview
 * @domain        catalog
 * @layer         ui-component
 * @owner         public/dashboards/v44/bridge/to-validate.js
 * @purpose       rend une fiche brouillon avec la vraie PDP client, sans achat ni appel réseau
 * @impact-areas  catalog, boutique
 * @version       2026-12
 */
'use strict';

/** Back-office draft adapter for the native PDP. No shop bootstrap or checkout. */
import { state, dom, initDom } from './b-store.js';
import { renderDesktopProductDetail } from './b-modal-desktop-product.js';
import { renderMobileProductDetail } from './b-modal-mobile-product.js';
import { createDraftPreviewSelection, selectModalOption } from './view-models/modal-selection-model.js';
import { goToSlide, _syncScrollPadding } from './b-modal-product.js';
import { isDesktop } from './b-scroll-owner.js';
import { bus } from './b-bus.js';
const SIZE = /^(?:xxs|xs|s|m|l|xl|xxl|xxxl|\d+(?:[.,]\d+)?(?: ?(?:cm|mm|m|l|ml|kg|g|ans|mois))?|petite?|moyen(?:ne)?|grande?)$/i;
const COLOUR = /^(?:blanc|blanche|noir|noire|rouge|bleu|bleue|vert|verte|jaune|orange|rose|violet|violette|marron|gris|grise|beige|doré|dorée|argenté|argentée|turquoise|bordeaux|kaki|multicolore)(?: (?:clair|claire|foncé|foncée))?$/i;
const axisOf = labels => (labels.every(l => SIZE.test(l)) ? 'Taille' : labels.every(l => COLOUR.test(l)) ? 'Couleur' : 'Modèle');
const text=v=>typeof v==='string'?v.trim():'';
function safeUrl(v,blob=false){
 try{if(typeof v!=='string'||!v.trim())return null;if(blob&&v.length<=6990572&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(v))return v;const u=new URL(v,document.baseURI);return !u.username&&!u.password&&(u.protocol==='https:'||(u.origin===new URL(document.baseURI).origin&&(u.protocol==='http:'||blob&&u.protocol==='blob:')))?u.href:null;}catch{return null;}
}
function project(data){
 const axes=(data.choices||[]).map(x=>{const values=[...new Set((x.values||[]).map(text).filter(Boolean))];const key=text(x.axis)||axisOf(values);return {key,display_name:text(x.display_name)||key,values:values.map(value=>({value,thumbnail_url:safeUrl(x.options?.find(o=>o.value===value)?.thumbnail_url,true)}))};}).filter(x=>x.values.length);
 const media=(data.images||[]).map((x,i)=>{const entry=typeof x==='string'?{url:x}:x||{};const url=safeUrl(entry.url,true);if(!url)return null;const axis=axes.length===1&&axes[0].values.some(v=>v.value===entry.choice)?axes[0]:null;const supplied=Object.fromEntries(Object.entries(entry.option_values||{}).filter(([key,value])=>axes.some(a=>a.key===key&&a.values.some(v=>v.value===value))));
 return {id:text(entry.id)||'draft-'+i,url,source_url:safeUrl(entry.source_url,true),role:'PRODUCT',alt:text(data.name),option_values:axis?{[axis.key]:entry.choice}:supplied,...(entry.presentation_fr?{presentation_fr:entry.presentation_fr}:{})};}).filter(Boolean);
 // Sans miniature annoncée, un choix ne prend jamais celle d'un autre : seule une photo rattachée à lui le représente.
 for(const axis of axes)for(const option of axis.values){const m=option.thumbnail_url?media.find(m=>m.url===option.thumbnail_url||m.source_url===option.thumbnail_url):media.find(m=>m.option_values[axis.key]===option.value);option.thumbnail_url=m?.url||null;}const demo=safeUrl(typeof data.video==='string'?data.video:data.video?.url);const poster=safeUrl(data.video?.poster_url,true);const video=data.video?.state==='APPROVED'&&demo&&poster?{url:demo,poster_url:poster}:null;
 return {contract_version:'1',inventory_model:null,product:{id:null,reference:text(data.ref)||null,name:text(data.name)||'Nom du produit',description:text(data.description)||null,category:text(data.category)||null,subcategory:null,series:null},pricing:{price_kmf:null,old_price_kmf:null,promo_pct:null},media,option_axes:axes,sellable_units:[],draft_combinations:(data.combinations||[]).filter(c=>c.option_values&&Array.isArray(c.media_ids)&&axes.every(a=>a.values.some(v=>v.value===c.option_values[a.key]))).map(c=>({option_values:c.option_values,media_ids:c.media_ids.filter(id=>media.some(m=>m.id===id))})),delivery_options:[],content:{highlights:(data.facts||[]).filter(f=>text(f.label)&&text(f.icon)).map(f=>({key:text(f.key),label:text(f.label),icon:text(f.icon)}))},...(video?{video}:demo&&demo.startsWith('https:')?{demonstration_url:demo}:{})};
}
initDom();
let current=null,selectionListener=null,draftPrice='';
const q=(selector)=>document.querySelector(selector);
const commercial='a,form,.k-modal-actions,.k-modal-topbar,#k-side-cart,#k-modal-share-row,#k-modal-share-fab,#k-modal-fav-btn,.k-od-search-link,#k-modal-delivery,#k-modal-payment';
function notifySelection(){selectionListener?.({...state.modalSelection?.selected_options},(state.modalSelection?.selected_media||[]).map(m=>m.id));}
// Native renderers can repaint on option clicks without calling paint(). Reapply the same guard after every native selection render.
bus.on('modal:selection-rendered',()=>{neutralizeCommerce();notifySelection();});
function composeShell(){
 const actions=q('.k-modal-actions'),home=q('#k-modal-configurator'),modal=q('#k-modal');
 if(actions&&home&&modal){const parent=isDesktop()?home:modal;if(actions.parentElement!==parent)parent.append(actions);_syncScrollPadding();}
 // The native mobile shell has a single exit; keep the cart icon and cross in its normal topbar.
 q('#k-modal-back')?.classList.add('k-modal-back--exit');
 const cart=q('#k-side-cart');if(cart){cart.classList.toggle('k-side-cart--in-modal',isDesktop());cart.hidden=!isDesktop();}
}
function neutralizeCommerce(){
 // Keep actual commercial chrome visible, but do not fabricate price, stock, recommendations or transact.
 const price=q('#k-modal-price');if(price){price.hidden=false;price.dataset.draftPrice='';price.textContent=draftPrice||'Prix à confirmer';}
 const row=q('.k-modal-price-row');if(row)row.hidden=false;
 const stock=q('#k-modal-stock');if(stock){stock.hidden=true;stock.textContent='';}
 for(const n of document.querySelectorAll('#k-modal-delivery,#k-modal-payment,#k-modal-suggestions,#k-modal-stock-pill,#k-modal-stock-bar,#k-modal-aed-price,.k-mdm-info-strip'))n.hidden=true;
 const items=q('#k-sc-items');if(items&&!items.firstElementChild){const empty=document.createElement('div');empty.className='k-sc-empty';empty.setAttribute('role','status');const title=document.createElement('strong');title.textContent='Panier de prévisualisation';const note=document.createElement('span');note.textContent='Aucun achat possible depuis cet aperçu.';empty.append(title,note);items.append(empty);}
 const total=q('#k-sc-total');if(total)total.textContent='—';
 const cart=q('#k-modal-cart-btn');if(cart)cart.hidden=false;
 const share=q('#k-modal-share-fab');if(share)share.hidden=false;
 for(const n of document.querySelectorAll('button,a,input,select,textarea,[role=button]')){
   if(n.closest(commercial)){
     n.setAttribute('aria-disabled','true');n.dataset.draftInert='';n.tabIndex=-1;if('disabled' in n)n.disabled=true;
   }
 }
}
function paint(force=false){if(!current)return;composeShell();const fn=isDesktop()?renderDesktopProductDetail:renderMobileProductDetail;fn(current,state.modalSelection,{forceMedia:force});neutralizeCommerce();}
function render(raw){
 const previous=state.modalSelection?.selected_options||{};draftPrice=text(raw.price)?text(raw.price)+' (saisi)':'';current=project(raw);state.modalProduct={id:null,name:current.product.name,has_variants:current.option_axes.length>0};state.modalOpen=true;
 let selection=createDraftPreviewSelection(current);for(const [key,val] of Object.entries(previous))if(current.option_axes.some(a=>a.key===key&&a.values.some(v=>v.value===val)))selection=selectModalOption(current,selection,key,val);
 state.modalSelection=selection;paint(true);notifySelection();
}
function choose(key,value){if(!current)return;const axis=current.option_axes.find(a=>a.key===key)||(!key&&current.option_axes.length===1?current.option_axes[0]:null);if(!axis?.values.some(v=>v.value===value))return;state.modalSelection=selectModalOption(current,state.modalSelection,axis.key,value);paint();notifySelection();}
function selectPhoto(raw){
 const url=safeUrl(raw,true),match=current?.media?.find(m=>m.url===url||m.source_url===url);if(!match)return;
 // An explicitly associated photograph can change the draft choice, not a SKU.
 if(!state.modalSelection.selected_media.some(m=>m.id===match.id)){
   const combination=current.draft_combinations?.find(c=>c.media_ids.includes(match.id))?.option_values||match.option_values;
   state.modalSelection=createDraftPreviewSelection(current);
   for(const [key,value] of Object.entries(combination||{}))choose(key,value);
   paint(true);notifySelection();
 }
 const i=state.modalSelection.selected_media.findIndex(m=>m.id===match.id);if(i>=0)goToSlide(i);
}
document.addEventListener('click',e=>{if(e.target.closest(commercial)){e.preventDefault();e.stopImmediatePropagation();}},true);
document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);
document.addEventListener('keydown',e=>{if(e.target.closest?.(commercial)&&(e.key==='Enter'||e.key===' ')){e.preventDefault();e.stopImmediatePropagation();}},true);
window.addEventListener('resize',()=>{if(current)paint(true);});
window.KomercePdpDraftPreview={render,choose,selectPhoto,onSelection:fn=>{selectionListener=fn;}};
