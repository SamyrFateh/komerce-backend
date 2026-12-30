'use strict';
// Local fixture only: all browser requests intercepted; no DB, no business writes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
const [root,stage,chrome]=process.argv.slice(2);
const req=createRequire(path.join(root,'package.json'));
const {chromium}=req('playwright');
const origin='http://127.0.0.1:3919',bridge='public/dashboards/v44/bridge/';
const photo=origin+'/__photo.png';
const queue={counts:{todo:1,done:0,rejected:0},items:[{product_ref:'KPR-000260',name:'Brosse nettoyante visage en silicone',supplier:'CJdropshipping',origin:'Import API',circuit:'Hub central'}]};
const product={product_ref:'KPR-000260',name:queue.items[0].name,source_title:'Electric Facial Cleansing Brush',description:'Brosse nettoyante visage en silicone.',sure:true,facts:[{key:'silicone',label:'En silicone',icon:'M0 0h1'}],fact_options:[],photos:Array.from({length:14},(_,i)=>({id:String(i),url:photo+'?i='+i,text:i<6,review_state:i<6?'TRANSCRIBED_REVIEW_REQUIRED':i===6?'NOT_INSPECTED':'NO_RELEVANT_TEXT_REVIEWED'})),category:'beauty',subcategory:'skin',categories:[{key:'beauty',label:'Beauté',subcategories:[{key:'skin',label:'Beauté & Bien-être'}]}],supplier:{name:'CJdropshipping',linked:true},origin:'Import API',circuit:'Hub central',choices:[{axis:'cj_color',values:['Pink','Upgrade light blue','Rose red','Upgrade pink','Blue']}],technical:[{label:'Poids',status:'REAL',value:'80 g'}],prices:['Congo','Cameroun','Comores','Mayotte','E2E-CASH Test 1','E2E-CASH Test 2'].map((name,i)=>({name,amount:[7987,7987,5990,13,7987,7987][i],currency:['XAF','XAF','KMF','EUR','XAF','XAF'][i]})),checks:[],blockers:[],video:{url:origin+'/__video.mp4',state:'PENDING'}};
async function main(){
 const b=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run']});
 try{
 for(const [width,height] of [[1440,900],[1920,900],[390,844]]){
  const page=await b.newPage({viewport:{width,height},serviceWorkers:'block'});let writes=[];
  try{
   await page.route('**/*',async r=>{
    const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();
    if(r.request().method()!=='GET'){writes.push({path:u.pathname,body:r.request().postDataJSON()});if(r.request().method()==='POST'&&u.pathname.endsWith('/to-validate/KPR-000260/save'))return r.fulfill({json:{ok:true,result:{saved:true,approved:false}}});return r.abort();}
    const p=u.pathname;
    if(p==='/__ux_v8')return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="fr"><head><meta charset="utf-8"></head><body style="margin:0;font:14px Arial"><main style="padding:16px"><div id="host"></div></main></body></html>'});
    if(p==='/boutique/')return r.fulfill({contentType:'text/html',path:path.join(root,'public/boutique/index.html')});
    if(p==='/boutique/js/modal-option-display.js')return r.fulfill({contentType:'text/javascript',path:path.join(stage,'public/boutique/js/modal-option-display.js')});
    if(/^\/boutique\/css\/dist\/(base|components|desktop)\.css$/.test(p))return r.fulfill({contentType:'text/css',path:path.join(root,'public',p.slice(1))});
    if(p==='/__photo.png')return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#c6e4dc"/><ellipse cx="150" cy="150" rx="70" ry="105" fill="#388678"/></svg>'});
    if(p.endsWith('/product-sheet/form'))return r.fulfill({json:{}});
    if(p.endsWith('/to-validate/KPR-000260'))return r.fulfill({json:product});
    if(p.endsWith('/to-validate'))return r.fulfill({json:queue});
    return r.abort();
   });
   await page.goto(origin+'/__ux_v8');
   await page.addStyleTag({path:path.join(stage,bridge,'transaction-forms.css')});
   await page.addScriptTag({path:path.join(stage,bridge,'to-validate.js')});
   await page.evaluate(()=>window.V44ToValidate.mount(document.getElementById('host')));
   await page.getByRole('searchbox').fill('Brosse');
   await page.getByRole('button',{name:/KPR-000260/}).click();
   await page.locator('.tv-sheet-dialog[open]').waitFor({state:'visible'});
   await page.frameLocator('.tv-preview-frame').getByText('Rose',{exact:true}).waitFor({state:'visible',timeout:15000});
   await page.waitForFunction(()=>{const e=document.querySelector('.tv-preview-frame');return e&&parseInt(e.style.height,10)>200;});
   await page.locator('.tv-media-panel').getByText('8 / 14 sélectionnées · 1 à vérifier',{exact:true}).waitFor();
   assert.equal(await page.locator('.tv-media-tile.is-out').count(),6);
   assert.equal(await page.locator('.tv-media-grid').count(),1);
   assert.equal(await page.frameLocator('.tv-preview-frame').locator('#k-modal-price').isVisible(),false,'UNSET_PRICE_VISIBLE');
   assert.equal(await page.locator('.tv-field-grid .tv-data-field').count(),3);
   assert.equal(await page.locator('.tv-choice-chip').count(),5);
   assert.equal(await page.locator('.tv-product-options .tv-pictogram-field').count(),1);
   const fields=await page.locator('.tv-field-grid .tv-data-field').evaluateAll(nodes=>nodes.map(n=>{const a=n.querySelector('dt').getBoundingClientRect(),b=n.querySelector('dd').getBoundingClientRect();return a.bottom<=b.top+1;}));
   assert(fields.every(Boolean),'DATA_LABEL_VALUE_OVERLAP');

   const geometry=await page.evaluate(()=>{
    const d=document.querySelector('.tv-sheet-dialog'),h=d.querySelector('.tv-sheet-header'),b=d.querySelector('.tv-sheet-content'),f=d.querySelector('.tv-sheet-footer'),p=d.querySelector('.tv-preview-stage');
    const box=n=>{const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width};};
    return {dialog:box(d),header:box(h),body:box(b),footer:box(f),preview:box(p),scroll:b.scrollHeight,client:b.clientHeight,overflow:getComputedStyle(document.documentElement).overflowY,scrollX:b.scrollWidth,clientX:b.clientWidth};
   });
   console.log(width+'x'+height+' '+JSON.stringify(geometry));
   assert(geometry.header.top>=0&&geometry.footer.bottom<=height+1,'HEADER_FOOTER_OUTSIDE_VIEWPORT');
   assert(geometry.header.bottom<=geometry.body.top+1&&geometry.body.bottom<=geometry.footer.top+1,'HEADER_FOOTER_OVERLAP');
   assert.equal(geometry.overflow,'hidden');
   assert(geometry.scrollX<=geometry.clientX+2,'HORIZONTAL_OVERFLOW');
   assert(geometry.preview.width<=278,'PREVIEW_TOO_WIDE');
   if(width>=1440){
     if(geometry.scroll>geometry.client+3)console.error('DESKTOP_BLOCKS '+JSON.stringify(await page.locator('.tv-review-card>section').evaluateAll(sections=>sections.map(section=>({section:section.className, height:section.getBoundingClientRect().height, blocks:[...section.children].filter(e=>!e.hidden&&getComputedStyle(e).display!=='none').map(e=>({class:e.className,height:Math.round(e.getBoundingClientRect().height)}))})))));
     assert(geometry.scroll<=geometry.client+3,'DESKTOP_SHEET_SCROLLS');
   }
   await page.getByRole('button',{name:'Sélectionner photo 8'}).click();await page.getByRole('button',{name:'Agrandir photo 8'}).click();
   await page.locator('.tv-media-dialog[open] img').waitFor();
   await page.getByRole('button',{name:'Fermer le média'}).click();
   await page.getByRole('button',{name:'Définir principale'}).click();
   await page.getByText('Description client · modifier',{exact:true}).click();
   await page.getByRole('textbox',{name:'Description en français'}).fill('Brosse douce en silicone pour le visage.');
   await page.getByRole('button',{name:'Enregistrer',exact:true}).click();
   await page.locator('.tv-sheet-footer .tv-status').filter({hasText:'Brouillon enregistré, sans validation.'}).waitFor();
   assert.equal(writes.length,1);assert(writes[0].path.endsWith('/save'));assert.equal(writes[0].body.cover_media_id,'7');
   assert.equal(writes[0].body.description,'Brosse douce en silicone pour le visage.');
   assert.equal(writes[0].body.photos_without_text,undefined);
   await page.keyboard.press('Escape');
   await page.locator('.tv-sheet-dialog').waitFor({state:'detached'});
   assert.equal(await page.getByRole('searchbox').inputValue(),'Brosse');
   assert.equal(writes.length,1);
   console.log('[PASS] CHROMIUM '+width+'x'+height+' dialogue, champs, galerie, enregistrement sans visa, retour');
  }finally{await page.close();}
 }
 }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
