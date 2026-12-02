/* B5 — projection pure, GET uniquement. Aucun secret ni donnée non autorisée. */
(function(root){'use strict';
const NP='Non projeté';
const esc=x=>String(x==null?NP:x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ids=['docs','settings','providers'];
const central=c=>c?.role==='admin'&&c.central===true;
const allowed=(caps,id)=>Array.isArray(caps?.destinations)&&caps.destinations.includes(id);
function scopes(caps,id,market){
  const cap=id==='settings'?'market_config.read':'network.read';
  const codes=(caps.markets||[]).filter(m=>central(caps)||(m.capabilities||[]).includes(cap)).map(m=>m.market_code).filter(c=>/^[A-Z]{2}$/.test(c));
  if(market==='ALL')return codes;
  return codes.includes(market)?[market]:null;
}
function build({caps,id,market='ALL',tab='',data={}}){
  if(!ids.includes(id)||!allowed(caps,id))return{denied:true};
  const codes=id==='docs'?[]:scopes(caps,id,market);
  if(codes===null)return{denied:true};
  const configRows=Array.isArray(data.config)?data.config.map(({code,result})=>result?.market_code===code?[code,result.name??NP,result.created_at??NP]:[code,NP,NP]):null;
  const networkRows=Array.isArray(data.network)?data.network.flatMap(({code,result})=>result?.market?.code===code&&Array.isArray(result.relais)?result.relais.map(r=>[r.name??NP,code,r.address??NP,r.is_active===true?'Actif':r.is_active===false?'Suspendu':NP]):[[NP,code,NP,NP]]):null;
  const certificationRows=Array.isArray(data.certifications?.providers)?data.certifications.providers.flatMap(p=>Array.isArray(p.records)?p.records.map(r=>[p.provider??NP,r.capability??NP,r.highest_proof??NP,r.runtime_decision?.allowed===true?'Autorisé':r.runtime_decision?.allowed===false?'Refusé · '+(r.runtime_decision.reason??NP):NP]):[]):null;
  return{denied:false,id,market,tab,central:central(caps),allowed:k=>allowed(caps,k),codes,configRows,networkRows,certificationRows,esc,notProjected:()=>'<div class="note" data-projection="non-projete">Non projeté : lecture serveur indisponible.</div>'};
}
async function load(fetchJson,{caps,id,market='ALL',tab=''}){
  if(!caps)caps=await fetchJson('/api/market-delegation/session/capabilities');
  const first=build({caps,id,market,tab});if(first.denied)return first;
  const safe=async u=>{try{return await fetchJson(u);}catch{return null;}};
  const data={};const perMarket=async suffix=>Promise.all(first.codes.map(async code=>({code,result:await safe('/api/market-delegation/markets/'+encodeURIComponent(code)+suffix)})));
  if(id==='settings'&&['','Marchés','Marché'].includes(tab)&&first.codes.length)data.config=await perMarket('/config');
  if(id==='providers'&&first.central&&['','Réseau & relais'].includes(tab)&&first.codes.length)data.network=await perMarket('/network/relais');
  if(id==='providers'&&first.central&&tab==='Certifications')data.certifications=await safe('/api/admin/providers/capabilities');
  return{...build({caps,id,market,tab,data}),caps};
}
const api={build,load};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43B5Adapter=api;
})(typeof window!=='undefined'?window:globalThis);
