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
  if(r.request().resourceType()==='document'&&u.pathname.startsWith('/admin'))sink.generations.push({path:u.pathname,generation:r.headers()['x-admin-generation']||null});
 }catch{}});
}
/** No silent mixing: all /admin documents must declare the same V44 generation. */
function interfaceVerdict(generations){
 const seen=[...new Set(generations.map(g=>g.generation))];
 if(seen.length===0)return {state:'NOT_EXECUTED',reason:'NO_ADMIN_DOCUMENT_OBSERVED'};
 if(seen.length===1&&seen[0]==='v44-r0')return {state:'PASS'};
 return {state:'RESERVE',reason:'INTERFACE_GENERATION_NOT_UNIFORM_V44:'+seen.map(x=>x||'none').join(',')};
}
module.exports={banner,makeGate,trackPage,interfaceVerdict};
