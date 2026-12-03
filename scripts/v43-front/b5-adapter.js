/* B5 — projection pure, GET uniquement. Aucun secret ni donnée non autorisée. */
(function(root){'use strict';
const NP='Non projeté';
const esc=x=>String(x==null?NP:x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ids=['docs','settings','providers','users'];
const STAFF_ROLES=['admin','agent_hub','agent_relais','agent_transitaire','market_operator','finance','sourcing'];
const central=c=>c?.role==='admin'&&c.central===true;
const allowed=(caps,id)=>Array.isArray(caps?.destinations)&&caps.destinations.includes(id);
function scopes(caps,id,market){
  const cap=id==='settings'?'market_config.read':'network.read';
  const codes=(caps.markets||[]).filter(m=>central(caps)||(m.capabilities||[]).includes(cap)).map(m=>m.market_code).filter(c=>/^[A-Z]{2}$/.test(c));
  if(market==='ALL')return codes;
  return codes.includes(market)?[market]:null;
}
function projectUsers(raw,market,codes){
 if(!Array.isArray(raw))return null;
 return raw.filter(u=>STAFF_ROLES.includes(u.role)).map(u=>{
   const scopes=Array.isArray(u.market_scopes)?u.market_scopes.map(s=>s.market_code).filter(c=>codes.includes(c)):[];
   return {name:u.full_name??NP,email:u.email??NP,role:u.role,scopes,state:u.account_activation_required===true?'Activation requise':u.account_activation_required===false?'Activation non requise':NP};
 }).filter(u=>market==='ALL'||u.scopes.includes(market));
}
function projectTeams(raw,codes){
 if(raw?.authority!=='dashboard_global_access_grants'||!Array.isArray(raw.markets))return null;
 return raw.markets.filter(m=>codes.includes(m.market?.code)).flatMap(m=>Array.isArray(m.members)?m.members.map(u=>[u.full_name??NP,u.user_role??NP,m.market.code,u.status??NP]):[[NP,NP,m.market.code,NP]]);
}
async function loadStaff(fetchJson){
 const all=[];
 for(const role of STAFF_ROLES){
  let offset=0;
  for(let page=0;;page++){
   if(page>=20)return null;
   const response=await fetchJson('/api/admin/users?role='+role+'&limit=100&offset='+offset);
   if(!Array.isArray(response?.users)||!Number.isSafeInteger(response.total)||response.total<0||response.users.some(u=>u.role!==role))return null;
   all.push(...response.users);
   offset+=response.users.length;
   if(offset>=response.total)break;
   if(!response.users.length)return null;
  }
 }
 return all;
}
function build({caps,id,market='ALL',tab='',data={}}){
  if(!ids.includes(id)||!allowed(caps,id)||(id==='users'&&!central(caps)))return{denied:true};
  const codes=id==='docs'?[]:scopes(caps,id,market);
  if(codes===null)return{denied:true};
  const configRows=Array.isArray(data.config)?data.config.map(({code,result})=>result?.market_code===code?[code,result.name??NP,result.created_at??NP]:[code,NP,NP]):null;
  const networkRows=Array.isArray(data.network)?data.network.flatMap(({code,result})=>result?.market?.code===code&&Array.isArray(result.relais)?result.relais.map(r=>[r.name??NP,code,r.address??NP,r.is_active===true?'Actif':r.is_active===false?'Suspendu':NP]):[[NP,code,NP,NP]]):null;
  const certificationRows=Array.isArray(data.certifications?.providers)?data.certifications.providers.flatMap(p=>Array.isArray(p.records)?p.records.map(r=>[p.provider??NP,r.capability??NP,r.highest_proof??NP,r.runtime_decision?.allowed===true?'Autorisé':r.runtime_decision?.allowed===false?'Refusé · '+(r.runtime_decision.reason??NP):NP]):[]):null;
  return{denied:false,id,market,tab,query:'',users:id==='users'?projectUsers(data.users,market,codes):null,localRows:id==='users'?projectTeams(data.teams,codes):null,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market,central:central(caps),allowed:k=>allowed(caps,k),codes,configRows,networkRows,certificationRows,esc,notProjected:()=>'<div class="note" data-projection="non-projete">Non projeté : lecture serveur indisponible.</div>'};
}
async function load(fetchJson,{caps,id,market='ALL',tab=''}){
  if(!caps)caps=await fetchJson('/api/market-delegation/session/capabilities');
  const first=build({caps,id,market,tab});if(first.denied)return first;
  const safe=async u=>{try{return await fetchJson(u);}catch{return null;}};
  const data={};const perMarket=async suffix=>Promise.all(first.codes.map(async code=>({code,result:await safe('/api/market-delegation/markets/'+encodeURIComponent(code)+suffix)})));
  if(id==='settings'&&!first.central&&['','Marché'].includes(tab)&&first.codes.length)data.config=await perMarket('/config');
  if(id==='providers'&&first.central)data.certifications=await safe('/api/admin/providers/capabilities');
  if(id==='users'&&first.central){[data.users,data.teams]=await Promise.all([loadStaff(fetchJson).catch(()=>null),safe('/api/market-delegation/central/team-matrix')]);}
  return{...build({caps,id,market,tab,data}),caps};
}
const api={build,load};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43B5Adapter=api;
})(typeof window!=='undefined'?window:globalThis);
