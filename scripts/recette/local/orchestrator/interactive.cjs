/** @komerce-arch-lite
 * @role local-recipe-interactive
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Business explanation banner and step-by-step prompt for the visible Chromium recipe; browser error and interface-generation tracking.
 * @impact-areas recette
 */
'use strict';
function banner({id,title,metier,market,role,object,contract}){
 return ['','=== ETAPE '+id+' ===',title?'Etape   : '+title:null,'Metier  : '+(metier||'-'),'Role    : '+(role||'-'),'Marche  : '+(market||'Groupe (central)'),'Objet   : '+(object||'-'),contract?'Attendu : '+contract:null].filter(x=>x!==null).join('\n');
}
/** gate(stdin) resolves when the operator presses Enter (or types q to stop). Disabled unless stepByStep. */
function makeGate({stepByStep,input=process.stdin,output=process.stdout}){
 if(!stepByStep)return async()=>true;
 const rl=require('node:readline').createInterface({input,output});
 return async()=>new Promise(res=>rl.question('[Entree] continuer, [q] arreter : ',a=>res(String(a).trim().toLowerCase()!=='q')));
}
/** Collect JS and HTTP errors of a Playwright page; documents under /admin carry the interface generation header. */
function trackPage(page,origin,sink){
 sink.jsErrors=sink.jsErrors||[];sink.httpErrors=sink.httpErrors||[];sink.generations=sink.generations||[];
 page.on('pageerror',e=>sink.jsErrors.push(String(e&&e.message||e).slice(0,200)));
 page.on('response',r=>{try{
  const u=new URL(r.url());if(u.origin!==origin)return;
  if(r.status()>=500)sink.httpErrors.push({status:r.status(),path:u.pathname});
  if(r.request().resourceType()==='document'&&u.pathname.startsWith('/admin'))sink.generations.push({path:u.pathname,generation:r.headers()['x-admin-generation']||null,main:r.frame()===page.mainFrame(),embed:u.searchParams.get('v44_embed')==='1'});
 }catch{}});
}
/** No silent mixing: every main-frame /admin document must declare the V44 generation (else FAIL); framed documents of another generation must be V44 embeds (else RESERVE). */
function interfaceVerdict(generations){
 if(generations.length===0)return {state:'NOT_EXECUTED',reason:'NO_ADMIN_DOCUMENT_OBSERVED'};
 const main=generations.filter(g=>g.main!==false),framed=generations.filter(g=>g.main===false);
 const badMain=[...new Set(main.filter(g=>g.generation!=='v44-r0').map(g=>(g.generation||'none')+'@'+g.path))];
 if(badMain.length)return {state:'FAIL',reason:'INTERFACE_MIX_MAIN_FRAME_NOT_V44:'+badMain.join(',')};
 const badFrame=[...new Set(framed.filter(g=>g.generation!=='v44-r0'&&!g.embed).map(g=>(g.generation||'none')+'@'+g.path))];
 if(badFrame.length)return {state:'RESERVE',reason:'INTERFACE_FRAMED_DOCUMENT_NOT_V44_EMBED:'+badFrame.join(',')};
 return {state:'PASS'};
}
module.exports={banner,makeGate,trackPage,interfaceVerdict};
