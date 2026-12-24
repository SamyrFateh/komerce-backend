/** @komerce-arch-lite
 * @role local-recipe-ergo-layout-check
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Controle Chromium headless 1440 (mobile differe) d'une page (zero debordement horizontal, controles >= 40 px) ; lecture seule, aucune ecriture metier.
 * @impact-areas recette, ergonomie
 */
'use strict';
const fs=require('node:fs');
// Canon UI V44 : desktop et mobile obligatoires.
const VP=Object.freeze([
 {name:'desktop-1280',width:1280,height:900,min:40},
 {name:'desktop',width:1440,height:900,min:40},
 {name:'desktop-1920',width:1920,height:1080,min:40},
 {name:'mobile-390',width:390,height:844,min:44}
]);
const POSTES=Object.freeze([{poste:"Economie",grammar:"gestion",scope:".kmc-economic-cockpit,.kmc-v13-workspace"},{poste:"Responsable Marche",grammar:"gestion",scope:"[class*=\"kmc-team-\"],[class*=\"kmc-local-offer\"],[class*=\"kmc-network\"],.kmc-market-context"},{poste:"Agent Hub",grammar:"operations",scope:".kmc-hub-app,.kmc-hub-work,.kmc-hub-scanner"},{poste:"Relais",grammar:"operations",scope:"[class*=\"kmc-relay-\"]"},{poste:"Finance",grammar:"pilotage",scope:"[class*=\"kmc-finance-\"],[class*=\"kmc-accounting-\"],[class*=\"kmc-journal-\"]"},{poste:"Transitaire",grammar:"operations",scope:".kmc-import-runtime,[class*=\"kmc-customs-\"],[class*=\"kmc-forwarder-\"]"},{poste:"Sourcing",grammar:"gestion",scope:".kmc-sourcing-workspace,[class*=\"kmc-sourcing-\"],.kmc-catalog-registry"},{poste:"Direction Hub",grammar:"pilotage",scope:".kmc-hub-board,.kmc-hub-global"},{poste:"Administration",grammar:"gestion",scope:".kmc-admin-primary,[class*=\"kmc-users-\"],[class*=\"kmc-admin-\"]"},{poste:"Direction Groupe",grammar:"pilotage",scope:"[class*=\"kmc-group-\"],.kmc-domain-cockpit,.kmc-decision-dashboard"}]);
const SCOPE=POSTES.map(p=>p.scope).join(',');
/** Execute dans la page : debordement du document + controles visibles trop petits dans le perimetre des postes. */
const MEASURE=({scope,min})=>{
 const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.visibility!=='hidden'&&c.display!=='none';};
 const small=[...document.querySelectorAll(scope)].flatMap(r=>[...r.querySelectorAll('button,select,input:not([type=checkbox]):not([type=radio]):not([type=hidden]),summary')]).filter(vis).filter(e=>e.getBoundingClientRect().height+0.6<min).map(e=>({tag:e.tagName,name:e.name||e.textContent.trim().slice(0,30),h:Math.round(e.getBoundingClientRect().height*10)/10}));
 const ta=[...document.querySelectorAll(scope)].flatMap(r=>[...r.querySelectorAll('textarea')]).filter(vis).filter(e=>e.getBoundingClientRect().height+0.6<88).length;
 const roots=[...document.querySelectorAll(scope)].filter(vis);
 const controls=[...new Set(roots.flatMap(r=>[...r.querySelectorAll('button,select,input:not([type=hidden]),textarea,summary')]))].filter(vis);
 return {sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,small,smallTextareas:ta,visibleRoots:roots.length,visibleControls:controls.length};
};
function findChromium(){
 for(const p of [process.env.KOMERCE_CHROMIUM,'/opt/pw-browsers/chromium-1243/chrome-linux64/chrome','/usr/bin/google-chrome'])if(p&&fs.existsSync(p))return p;
 return null;
}
function verdict(results){
 const v=[];
 if(!results.length)v.push({code:'ERGO_NO_RESULTS'});
 for(const r of results){
  if(!r.m.visibleRoots||!r.m.visibleControls)v.push({code:'ERGO_SCOPE_NOT_PROVEN',poste:r.poste,viewport:r.viewport});
  if(r.m.sw>r.m.cw+1)v.push({code:'ERGO_HORIZONTAL_OVERFLOW',poste:r.poste,viewport:r.viewport,sw:r.m.sw,cw:r.m.cw});
  for(const s of r.m.small)v.push({code:'ERGO_CONTROL_TOO_SMALL',poste:r.poste,viewport:r.viewport,...s});
  if(r.m.smallTextareas)v.push({code:'ERGO_JUSTIFICATION_TOO_SMALL',poste:r.poste,viewport:r.viewport});
 }
 return {state:v.length?'FAIL':'PASS',violations:v};
}
/** pages = [{poste,url}] (url http(s):// ou file://) ; jamais d'ecriture : navigation et mesure seulement. */
async function check(pages,{cookies=[]}={}){
 const exe=findChromium();if(!exe)return {state:'RESERVE',reason:'P16_ERGO_CHROMIUM_UNAVAILABLE',violations:[]};
 const {chromium}=require('playwright');const b=await chromium.launch({executablePath:exe,headless:true,args:['--no-sandbox']});const results=[];
 try{for(const vp of VP){const ctx=await b.newContext({viewport:{width:vp.width,height:vp.height}});if(cookies.length)await ctx.addCookies(cookies);
  for(const pg of pages){const page=await ctx.newPage();await page.route('**/*',r=>['GET','HEAD'].includes(r.request().method())?r.continue():r.abort());
   await page.goto(pg.url,{waitUntil:'load'});await page.waitForTimeout(pg.settleMs||300);
   results.push({poste:pg.poste,viewport:vp.name,m:await page.evaluate(MEASURE,{scope:SCOPE,min:vp.min})});await page.close();}
  await ctx.close();}}
 finally{await b.close();}
 return {...verdict(results),results};
}
module.exports={POSTES,VP,SCOPE,MEASURE,check,verdict,findChromium};
