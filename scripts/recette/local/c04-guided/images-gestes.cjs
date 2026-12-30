/** @komerce-arch-lite
 * @role c04-gesture-pictures
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Preload for the local autopilot (node -r): photographs the real V44 screen just before each decisive click of an agent, target outlined, so the guided journey can show other trades' gestures. Local P16 fictitious data only; no click, field or request is added.
 * @db-read none
 * @db-write none
 * @impact-areas recette
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const out=process.env.KOMERCE_GESTES_DIR;
if(!out||!process.env.KOMERCE_RECIPE_RUNTIME)throw Error('GESTES_DIR_ET_RUNTIME_REQUIS');
fs.mkdirSync(out,{recursive:true});
let step=null,count=0;
const file=path.join(__dirname,'gestes.cjs'),build=require(file);
require.cache[require.resolve(file)].exports=options=>{const api=build(options),play=api.play;return {...api,play:async(id,context)=>{step=id;count=0;try{return await play(id,context);}finally{step=null;}}};};
const {chromium}=createRequire(path.join(process.env.KOMERCE_RECIPE_RUNTIME,'package.json'))('playwright'),launch=chromium.launch.bind(chromium);
let patched=false;
/** Postes à la douchette : aucun clic, l'image est prise quand l'écran a répondu au scan. */
const scans=page=>{const press=page.keyboard.press.bind(page.keyboard);
 page.keyboard.press=async(key,...rest)=>{await press(key,...rest);
  if(step&&key==='Enter'&&page.url().includes('/admin/hub-poste'))try{await page.waitForTimeout(1200);const id=step,n=String(++count).padStart(2,'0');
   await page.screenshot({path:path.join(out,id+'-'+n+'.jpg'),type:'jpeg',quality:88});fs.appendFileSync(path.join(out,'index.tsv'),[id,n,'scan : '+(await page.locator('#instruction').innerText()).replace(/\s+/g,' ')].join('\t')+'\n');}catch{/* Une image manquée n'arrête jamais le geste. */}};};
const patch=page=>{scans(page);if(patched)return;patched=true;const proto=Object.getPrototypeOf(page.locator('body')),click=proto.click;
 proto.click=async function(...args){
  if(step)try{const label=(await this.innerText({timeout:1500})).replace(/\s+/g,' ').trim();
   if(label&&label.length<60&&!/^(Libérer|Tableau|Kanban|←)/.test(label)){const id=step,n=String(++count).padStart(2,'0');
    await this.scrollIntoViewIfNeeded({timeout:1500});await this.evaluate(e=>{e.dataset.photoStyle=e.style.cssText;e.style.outline='4px solid #fb7a24';e.style.outlineOffset='3px';});
    await this.page().screenshot({path:path.join(out,id+'-'+n+'.jpg'),type:'jpeg',quality:88});fs.appendFileSync(path.join(out,'index.tsv'),[id,n,label].join('\t')+'\n');
    await this.evaluate(e=>{e.style.cssText=e.dataset.photoStyle;delete e.dataset.photoStyle;});}}catch{/* Une image manquée n'arrête jamais le geste. */}
  return click.apply(this,args);};};
chromium.launch=async(...a)=>{const browser=await launch(...a),context=browser.newContext.bind(browser);browser.newContext=async(...b)=>{const c=await context(...b);c.on('page',patch);return c;};return browser;};
