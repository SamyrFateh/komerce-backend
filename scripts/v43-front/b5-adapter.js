/* B5 — projection pure, GET uniquement. Aucun secret ni donnée non autorisée. */
(function(root){'use strict';
const NP='Non disponible';
const esc=x=>String(x==null?NP:x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ids=['docs','settings','providers','users','markets','communications'];
const ROLE_LABELS={agent_hub:'Agent Hub',agent_relais:'Agent relais',agent_transitaire:'Transitaire',finance:'Finance',sourcing:'Sourcing',support:'Support',admin:'Administrateur'};
  const roleLabel=role=>role==='market_operator'?'Responsable ou collaborateur marché':ROLE_LABELS[role]??role??NP;
  const STATE_LABELS={ACTIVE:'Actif',SUSPENDED:'Suspendu',REVOKED:'Retiré',PENDING:'En attente',EXPIRED:'Expiré',INACTIVE:'Inactif',active:'Actif',suspended:'Suspendu',pending:'En attente',inactive:'Inactif'};
  const stateLabel=value=>STATE_LABELS[value]??value??NP;
  const dayLabel=value=>{const at=new Date(value??NaN);return Number.isFinite(at.getTime())?at.toLocaleDateString('fr-FR',{timeZone:'UTC'}):NP;};
  const STAFF_ROLES=['admin','agent_hub','agent_relais','agent_transitaire','market_operator','finance','sourcing'];
const central=c=>c?.role==='admin'&&c.central===true;
const allowed=(caps,id)=>Array.isArray(caps?.destinations)&&caps.destinations.includes(id);
function scopes(caps,id,market){
  const cap=id==='settings'?'market_config.read':(id==='markets'||id==='users')?'team.read':id==='communications'?'client.read':['network.read','provider.manage'];
  const codes=(caps.markets||[]).filter(m=>central(caps)||[cap].flat().some(key=>(m.capabilities||[]).includes(key))).map(m=>m.market_code).filter(c=>/^[A-Z]{2}$/.test(c));
  if(market==='ALL')return codes;
  return codes.includes(market)?[market]:null;
}
function projectUsers(raw,market,codes){
 if(!Array.isArray(raw))return null;
 return raw.filter(u=>STAFF_ROLES.includes(u.role)).map(u=>{
   const scopes=Array.isArray(u.market_scopes)?u.market_scopes.map(s=>s.market_code).filter(c=>codes.includes(c)):[];
   const assignment=u.role==='agent_relais'&&u.relay_assignment&&codes.includes(u.relay_assignment.market_code)?u.relay_assignment:null;
   return {...(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(u.id||'')?{id:u.id}:{}),name:u.full_name??NP,email:u.email??NP,role:u.role,scopes,...(assignment?{relayAssignment:assignment}:{}),state:u.id&&u.email==='deleted_'+u.id+'@komerce.deleted'?'Compte anonymisé':u.account_activation_required===true?'Activation requise':u.account_activation_required===false?'Activation non requise':NP};
 }).filter(u=>market==='ALL'||u.scopes.includes(market)||u.relayAssignment?.market_code===market);
}
function projectTeams(raw,codes){
 if(raw?.authority!=='dashboard_global_access_grants'||!Array.isArray(raw.markets))return null;
 return raw.markets.filter(m=>codes.includes(m.market?.code)).flatMap(m=>Array.isArray(m.members)?m.members.map(u=>[u.full_name??NP,roleLabel(u.user_role),m.market.code,stateLabel(u.status)]):[[NP,NP,m.market.code,NP]]);
}
function projectLocalTeams(raw){
 if(!Array.isArray(raw)||raw.some(({code,result})=>result?.market?.code!==code||!Array.isArray(result.members)))return null;
 return raw.flatMap(({code,result})=>result.members.map(user=>[user.full_name??NP,roleLabel(user.user_role),code,stateLabel(user.status)]));
}
async function loadStaff(fetchJson){
 const all=[];
 const ids=new Set();
 const limit=100;
 for(const role of STAFF_ROLES){
  let offset=0,total=null;
  do{
   const response=await fetchJson('/api/admin/users?role='+role+'&limit='+limit+'&offset='+offset);
   if(!Array.isArray(response?.users)||!Number.isSafeInteger(response.total)||response.total<0||
     (total!==null&&total!==response.total)||response.users.length!==Math.min(limit,response.total-offset))return null;
   for(const user of response.users){
    if(user?.role!==role||(user.id&&ids.has(user.id)))return null;
    if(user.id)ids.add(user.id);
   }
   total=response.total;
   all.push(...response.users);
   offset+=response.users.length;
  }while(offset<total);
 }
 return all;
}
function projectMarkets(raw,teams,centralScope,codes){
 if(!Array.isArray(raw))return null;
 const matrix=teams?.authority==='dashboard_global_access_grants'&&Array.isArray(teams.markets)?teams.markets:null;
 return raw.filter(m=>/^[A-Z]{2}$/.test(m.code)&&(centralScope||codes.includes(m.code))).map(m=>{
  const team=matrix?.find(t=>t.market?.code===m.code);
  const known=Array.isArray(team?.members),lead=known?team.members.find(u=>u.is_operating_lead===true):null;
  return {code:m.code,name:m.name??NP,currency:m.currency??NP,tz:m.business_timezone??null,status:m.lifecycle_status??NP,lead:lead?.full_name??null,leadKnown:known,assignment:m.assignment_status??null,checks:{},history:[],team:known?team.members.map(u=>({name:u.full_name??NP,isLead:u.is_operating_lead===true,level:null})):[],limits:null,ready:null,payment:NP,referent:NP};
 });
}
function projectReadiness(value){
 const group=v=>{
  if(typeof v?.ready!=='boolean'||!Array.isArray(v.blockers)||v.ready!==(v.blockers.length===0)||
    v.blockers.some(b=>typeof b?.code!=='string'||!b.code||typeof b.message!=='string'||!b.message))return null;
  return {ready:v.ready,blockers:v.blockers.map(b=>({code:b.code,message:b.message}))};
 };
 const platform=group(value?.platform),operations=group(value?.operations);
 if(!platform||!operations||typeof value?.ready_for_activation!=='boolean'||
    value.ready_for_activation!==(platform.ready&&operations.ready))return null;
 return {platform,operations,ready:value.ready_for_activation};
}
function marketDetail(row,raw,team,network,agents,config){
 if(!row)return null;
 const own=config?.market_code===row.code?config:null;
 if(raw&&raw.market?.code!==row.code)return null;
 if(team&&team.market?.code!==row.code)return null;
 if(network&&network.market?.code!==row.code)return null;
 const members=Array.isArray(team?.members)?team.members:null;
 const checks={};
 const readiness=projectReadiness(raw?.readiness);
 const relays=Array.isArray(network?.relais)?network.relais.map(r=>({id:r.id,ref:NP,name:r.name??NP,address:r.address??NP,state:r.is_active===true?'Actif':r.is_active===false?'Suspendu':NP})):null;
 // The network reader establishes market membership and current relay binding, not account activation.
 const relayAgents=Array.isArray(agents?.agents)?agents.agents.map(u=>({name:u.full_name??NP,email:u.email??NP,relayId:u.relais_id??null})):null;
 const byRelay=new Map((relays||[]).map(r=>[r.id,r.name]));
 const localTeam=members===null?null:[
   ...members.map(u=>({name:u.full_name??NP,email:u.email??NP,profile:u.user_role==='market_operator'?'Collaborateur marché':ROLE_LABELS[u.user_role]??u.user_role??NP,relay:NP,state:stateLabel(u.status)})),
   ...(Array.isArray(team?.invitations)?team.invitations.map(u=>({name:NP,email:u.email??NP,profile:'Collaborateur marché',relay:NP,state:u.status??NP})):[]),
   ...(relayAgents||[]).filter(u=>!members.some(m=>m.email===u.email)).map(u=>({name:u.name,email:u.email,profile:'Agent relais',relay:byRelay.get(u.relayId)??NP,state:'Actif'}))
 ];
 // The readiness contract is not identical to the six checks in the mock: do not infer missing fields.
 const teamActions = ['team.invite','team.grant','team.revoke'].some(cap => team?.actor_capabilities?.includes(cap));
 const networkActions = ['network.create','network.update','network.suspend','provider.manage'].some(cap =>
   network?.actor_capabilities?.includes(cap));
 // Responsable : relu sur la matrice centrale (Direction) ou sur l'équipe du marché (responsable local), jamais supposé.
 const leadKnown=row.leadKnown||Boolean(members?.length&&members.every(u=>typeof u.is_operating_lead==='boolean'));
 const lead=row.leadKnown?row.lead:leadKnown?members.find(u=>u.is_operating_lead&&u.status==='ACTIVE')?.full_name??null:null;
 return {...row,leadKnown,lead,status:row.status===NP?own?.lifecycle_status??NP:row.status,openedAt:own?dayLabel(own.created_at):null,relays,relayAgents,localTeam,teamActions,networkActions,tz:raw?.market?.business_timezone??own?.business_timezone??row.tz,assignment:stateLabel(raw?.assignment?.status??row.assignment),checks,readiness,ready:readiness?.ready??null,team:row.leadKnown?row.team:members?members.map(u=>({name:u.full_name??NP,isLead:leadKnown?u.is_operating_lead:null,level:roleLabel(u.user_role)})):row.team};
}
function marketButtonAttrs(act,disabled,canControl=false){
 if(disabled)return 'disabled';
 const open=/^mkOpen\('([A-Z]{2})'\)$/.exec(act);
 if(open)return 'data-b5-market-open="'+open[1]+'"';
 if(act==='mkBack()')return 'data-b5-market-back';
 if(act==='mkSearch()')return 'data-b5-market-search';
 if(act==="mkTab('access')")return 'data-b5-market-tab="access"';
 if(canControl&&act==='mkStart()')return 'data-b5-market-control="new"';
 if(canControl&&/^mkStart\('[A-Z]{2}'\)$/.test(act))return 'data-b5-market-control="prepare"';
 if(canControl&&act==="mkAsk('ACTIVE')")return 'data-b5-market-control="ACTIVE"';
 if(canControl&&act==="mkAsk('SUSPENDED')")return 'data-b5-market-control="SUSPENDED"';
 return 'disabled title="Action non raccordée"';
}
// « 15000.00 XAF » lu au serveur, écrit « 15 000 XAF » : aucun calcul, seulement la présentation.
const formatAmount=value=>{const m=/^(-?\d+(?:\.\d+)?) ([A-Z]{3})$/.exec(value??'');return m?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(Number(m[1]))+' '+m[2]:value??null;};
const EVENT_LABELS={"order_created":"Commande enregistrée","order.created":"Commande enregistrée","order.confirmed":"Commande confirmée","payment_confirmed":"Paiement confirmé","payment.confirmed":"Paiement confirmé","payment.failed":"Paiement échoué","order_shipped":"Commande expédiée","order.shipped":"Commande expédiée","order_delivered":"Commande livrée","order_collected":"Commande retirée","order.collected":"Commande retirée","order.available":"Commande disponible","order.in_transit":"Commande en transit","parcel_created":"Colis créé","parcel_status":"Suivi du colis","parcel_shipped":"Colis expédié","parcel_delivered":"Colis livré","parcel_collected":"Colis retiré","order_cancelled":"Commande annulée","order.cancelled":"Commande annulée","refund_confirmed":"Remboursement confirmé","refund.completed":"Remboursement terminé","backorder_cancelled":"Article indisponible annulé","client_request":"Demande client","client.request.updated":"Demande client mise à jour","anomaly_alert":"Anomalie signalée","loyalty_earned":"Points gagnés","loyalty_redeemed":"Points utilisés","otp_sent":"Code de connexion","magic_link_sent":"Lien de connexion"};
function projectCommunications(raw,market,codes,isCentral){
 if(!Array.isArray(raw))return null;
 const ids=new Set();
 const rows=[];
 for(const r of raw){
  if(!/^(invoice|transaction|inapp|outbound):[0-9a-f-]{36}$/i.test(r.id||'')||ids.has(r.id)||!['doc','notif'].includes(r.kind)||typeof r.category!=='string')return null;
  if((market!=='ALL'&&r.market_code!==market)||(!isCentral&&!codes.includes(r.market_code)))return null;
  ids.add(r.id);
  const date=typeof r.emitted_at==='string'&&Number.isFinite(Date.parse(r.emitted_at))?new Date(r.emitted_at).toISOString().replace('T',' ').slice(0,19):NP;
  rows.push({id:r.id,reference:r.reference??null,kind:r.kind,cat:r.category,m:r.market_code??NP,client:r.client_name&&r.client_id&&r.market_code&&r.order_reference?String(r.client_name)+' · '+r.client_id:r.client_id??NP,clientName:r.client_name&&r.client_id&&r.market_code&&r.order_reference?String(r.client_name):null,clientId:r.client_id??null,ord:r.order_reference??NP,date,event:EVENT_LABELS[r.event]??r.event??null,channel:r.channel??null,state:r.state??'unknown',amount:formatAmount(r.amount),pdfReady:isCentral&&r.kind==='doc'&&r.pdf_ready===true});
 }
 return rows;
}
async function loadCommunications(fetchJson,market,{orderReference,clientId}){
 if(typeof orderReference!=='string'||!/^[A-Za-z0-9_-]{0,80}$/.test(orderReference)||
    typeof clientId!=='string'||(clientId&&!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(clientId))||(orderReference&&clientId))return null;
 const rows=[];
 const limit=200;
 const scope=new URLSearchParams({limit:String(limit),offset:'0'});
 if(market!=='ALL')scope.set('market',market);
 if(orderReference)scope.set('order_reference',orderReference);
 if(clientId)scope.set('client_id',clientId.toLowerCase());
 let total=null;
 do {
  const offset=rows.length;
  scope.set('offset',String(offset));
  const result=await fetchJson('/api/admin/communications?'+scope);
  if(!Array.isArray(result?.records)||!Number.isSafeInteger(result.total)||result.total<0||result.market_code!==(market==='ALL'?null:market))return null;
  if(total!==null&&total!==result.total)return null;
  if(result.records.some(row=>(orderReference&&row.order_reference!==orderReference)||(clientId&&row.client_id!==clientId.toLowerCase())))return null;
  if(result.records.length!==Math.min(limit,result.total-offset))return null;
  total=result.total;
  rows.push(...result.records);
 } while(rows.length<total);
 return rows;
}
function projectProviders(raw){
 if(!Array.isArray(raw))return null;
 return raw.map(({code,result})=>({code,
  rows:result?.market?.code===code&&Array.isArray(result.providers)
   ?result.providers.map(provider=>[provider.name??NP,stateLabel(provider.status)]):null,
  canManage:result?.market?.code===code&&result.actor_capabilities?.includes('provider.manage')===true,
 }));
}
function build({caps,id,market='ALL',tab='',data={}}){
  if(!ids.includes(id)||!allowed(caps,id))return{denied:true};
  const codes=id==='docs'?[]:scopes(caps,id,market);
  if(codes===null||(id==='users'&&!central(caps)&&!codes.length))return{denied:true};
  const marketRows=id==='markets'?projectMarkets(data.markets,data.teams,central(caps),codes):null;
  const configRows=Array.isArray(data.config)?data.config.map(({code,result})=>result?.market_code===code?[code,result.name??NP,dayLabel(result.created_at)]:[code,NP,NP]):null;
  const networkRows=Array.isArray(data.network)?data.network.flatMap(({code,result})=>result?.market?.code===code&&Array.isArray(result.relais)?result.relais.map(r=>[r.name??NP,code,r.address??NP,r.is_active===true?'Actif':r.is_active===false?'Suspendu':NP]):[[NP,code,NP,NP]]):null;
  const certificationRows=Array.isArray(data.certifications?.providers)?data.certifications.providers.flatMap(p=>Array.isArray(p.records)?p.records.map(r=>[p.provider??NP,r.capability??NP,r.highest_proof??NP,r.runtime_decision?.allowed===true?'Autorisé':r.runtime_decision?.allowed===false?'Refusé · '+(r.runtime_decision.reason??NP):NP]):[]):null;
  return{denied:false,id,market,tab,communicationRows:id==='communications'?projectCommunications(data.communications,market,codes,central(caps)):null,marketRows,selected:marketDetail(marketRows?.find(m=>m.code===data.selected),data.control,data.team,data.networkDetail,data.relayAgents,data.ownConfig),canLocal:false,canManageUsers:id==='users'&&central(caps)&&Array.isArray(data.usersManagement?.markets)&&data.usersManagement.markets.length>0,buttonAttrs:(act,disabled)=>marketButtonAttrs(act,disabled||(act==='mkStart()'&&market!=='ALL'),id==='markets'&&central(caps)),readinessCell:()=>'<small>Non disponible</small>',readinessLabel:m=>m.ready===true?'Prêt à l’ouverture':m.ready===false?'Préparation non conforme':NP,readinessProgress:()=>'',leadCell:m=>m.leadKnown?(m.lead?esc(m.lead):'<span class="chip warn">Non désigné</span>'):NP,query:'',users:id==='users'?projectUsers(data.users,market,codes):null,localRows:id==='users'?(central(caps)?projectTeams(data.teams,codes):projectLocalTeams(data.localTeams)):null,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market,central:central(caps),allowed:k=>allowed(caps,k),codes,configRows,networkRows,providerMarkets:projectProviders(data.providers),certificationRows,esc,notProjected:()=>'<div class="note" data-projection="non-projete">Non disponible : lecture serveur indisponible.</div>'};
}
async function load(fetchJson,{caps,id,market='ALL',tab='',selected='',orderReference='',clientId=''}){
  if(!caps)caps=await fetchJson('/api/market-delegation/session/capabilities');
  if(id==='users'&&central(caps))market='ALL';
  const first=build({caps,id,market,tab});if(first.denied)return first;
  const safe=async u=>{try{return await fetchJson(u);}catch{return null;}};
  const data={};const perMarket=async suffix=>Promise.all(first.codes.map(async code=>({code,result:await safe('/api/market-delegation/markets/'+encodeURIComponent(code)+suffix)})));
  if(id==='settings'&&!first.central&&['','Marché'].includes(tab)&&first.codes.length)data.config=await perMarket('/config');
  if(id==='providers'&&!first.central&&tab!=='Certifications'&&first.codes.length)data.providers=await perMarket('/network/providers');
  if(id==='providers'&&first.central)data.certifications=await safe('/api/admin/providers/capabilities');
  if(id==='users'&&first.central){[data.users,data.teams,data.usersManagement]=await Promise.all([loadStaff(fetchJson).catch(()=>null),safe('/api/market-delegation/central/team-matrix'),safe('/api/admin/users/markets')]);}
  if(id==='users'&&!first.central)data.localTeams=await perMarket('/team');
  if(id==='markets'){
   if(first.central){
    const [list,teams]=await Promise.all([safe('/api/admin/markets'),safe('/api/market-delegation/central/team-matrix')]);data.markets=list?.markets;data.teams=teams;
   }else{
    const rows=await Promise.all(first.codes.map(async code=>({code,result:await safe('/api/market-delegation/markets/'+code+'/team')})));
    if(rows.some(x=>x.result?.market?.code!==x.code))data.markets=null;
    else data.markets=rows.map(({result})=>({code:result.market.code,name:result.market.name,currency:result.market.currency}));
   }
   const rows=projectMarkets(data.markets,data.teams,first.central,first.codes);
   const target=selected||(!first.central&&rows?.length===1?rows[0].code:'');
   if(target&&rows?.some(m=>m.code===target)){
    data.selected=target;
    if(first.central)data.control=await safe('/api/admin/markets/'+target+'/control-plane');
    if(!first.central||first.codes.includes(target))data.team=await safe('/api/market-delegation/markets/'+target+'/team');
    if(!first.central&&(caps.markets||[]).some(m=>m.market_code===target&&m.capabilities.includes('market_config.read')))data.ownConfig=await safe('/api/market-delegation/markets/'+target+'/config');
    const networkAllowed=first.central?first.codes.includes(target):(caps.markets||[]).some(m=>m.market_code===target&&m.capabilities.includes('network.read'));
    if(networkAllowed)[data.networkDetail,data.relayAgents]=await Promise.all([safe('/api/market-delegation/markets/'+target+'/network/relais'),safe('/api/market-delegation/markets/'+target+'/network/relais-agents')]);
   }
  }
  if(id==='communications')data.communications=await loadCommunications(fetchJson,market,{orderReference,clientId}).catch(()=>null);
  return{...build({caps,id,market,tab,data}),caps};
}
// An existing mutation and the independent canonical read that proves its result.
function managementPlan(market,kind,url,method,body,receipt,before){
 if(!/^[A-Z]{2}$/.test(market)||!['team','network','provider'].includes(kind))return null;
 const prefix='/api/market-delegation/markets/'+market+'/';
 if(typeof url!=='string'||!url.startsWith(prefix))return null;
 const p=url.slice(prefix.length).split('/');
 const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
 const set=(x,y)=>Array.isArray(x)&&Array.isArray(y)&&x.length===y.length&&[...x].sort().every((v,i)=>v===[...y].sort()[i]);
 const plan=(reader,capabilities,verify)=>({url:prefix+reader,capabilities,verify:d=>d?.market?.code===market&&Boolean(verify(d))});
 if(kind==='team'&&p[0]==='team'){
  if(method==='POST'&&p.length===2&&p[1]==='invitations'&&Array.isArray(body?.capabilities)&&typeof body.email==='string'){
   const email=body.email.trim().toLowerCase();
   if(receipt?.kind==='membership'){
    const id=receipt.membership?.id||receipt.membership?.membership_id;
    const previous=before?.members?.filter(m=>m.status==='ACTIVE'&&String(m.email).toLowerCase()===email)||[];
    const expected=previous.length<=1&&Array.isArray(before?.members)&&(!previous.length||Array.isArray(previous[0].capabilities))
      ? [...new Set([...(previous[0]?.capabilities||[]),...body.capabilities])]:null;
    return plan('team',['team.invite'],d=>uuid(id)&&expected&&set(receipt.capabilities,expected)&&
      (!previous.length||previous[0].membership_id===id)&&d.members?.some(m=>m.membership_id===id&&m.status==='ACTIVE'&&String(m.email).toLowerCase()===email&&set(m.capabilities,expected)));
   }
   const id=receipt?.invitation?.id;
   return plan('team',['team.invite'],d=>uuid(id)&&d.invitations?.some(i=>i.id===id&&i.status==='PENDING'&&String(i.email).toLowerCase()===email&&set(i.requested_capabilities,body.capabilities)));
  }
  if(method==='PUT'&&p.length===3&&uuid(p[1])&&p[2]==='capabilities'&&Array.isArray(body?.capabilities))
   return plan('team',['team.grant','team.revoke'],d=>d.members?.some(m=>m.membership_id===p[1]&&m.status==='ACTIVE'&&set(m.capabilities,body.capabilities)));
  if(method==='DELETE'&&p.length===2&&uuid(p[1]))return plan('team',['team.revoke'],d=>d.members?.some(m=>m.membership_id===p[1]&&m.status==='REVOKED'));
  if(method==='DELETE'&&p.length===3&&p[1]==='invitations'&&uuid(p[2]))return plan('team',['team.revoke'],d=>d.invitations?.some(i=>i.id===p[2]&&i.status==='REVOKED'));
  return null;
 }
 if(kind==='team'||p[0]!=='network')return null;
 const relay=p[1]==='relais',provider=p[1]==='providers';
 if((!relay&&!provider)||(kind==='provider'&&!provider))return null;
 const reader='network/'+p[1],field=relay?'relais':'provider',rows=p[1];
 const normalize=(k,value)=>{const text=String(value??'').trim();return k==='island_code'?text.toUpperCase()||null:['agent_name','island','zone','hours','photo_url'].includes(k)?text||null:text;};
 const fieldsFor=relay?['name','agent_name','phone','address','island','island_code','zone']:['name','phone'];
 const matchesFields=(actual,expected)=>actual&&Object.entries(expected).every(([k,v])=>Object.hasOwn(actual,k)&&actual[k]===v);
 if(method==='POST'&&p.length===2){
  if(!body||Object.keys(body).some(k=>!fieldsFor.includes(k)&&body[k]!==undefined)||!['name','phone',...(relay?['address']:[])].every(k=>typeof body[k]==='string'&&body[k].trim()))return null;
  const id=receipt?.[field]?.id,expected=Object.fromEntries(fieldsFor.filter(k=>body[k]!==undefined).map(k=>[k,normalize(k,body[k])]));
  return plan(reader,[relay?'network.create':'provider.manage'],d=>uuid(id)&&matchesFields(receipt[field],expected)&&
    (relay?receipt[field].is_active===true:receipt[field].status==='pending')&&d[rows]?.some(x=>x.id===id&&matchesFields(x,expected)&&(relay?x.is_active===true:x.status==='pending')));
 }
 if(!uuid(p[2]))return null;
 if(method==='PUT'&&p.length===3){
  const fields=Object.keys(body||{});
  const permitted=fieldsFor;
  if(!fields.length||fields.some(k=>!permitted.includes(k)||typeof body[k]!=='string'))return null;
  const expected=Object.fromEntries(fields.map(k=>[k,normalize(k,body[k])]));
  return plan(reader,[relay?'network.update':'provider.manage'],d=>receipt?.[field]?.id===p[2]&&matchesFields(receipt[field],expected)&&d[rows]?.some(x=>x.id===p[2]&&matchesFields(x,expected)));
 }
 if(method==='POST'&&p.length===4&&['activate','suspend'].includes(p[3])){
  const active=p[3]==='activate';
  return plan(reader,[relay?(active?'network.update':'network.suspend'):'provider.manage'],d=>d[rows]?.some(x=>x.id===p[2]&&(relay?x.is_active===active:x.status===(active?'active':'suspended'))));
 }
 if(relay&&method==='POST'&&p.length===5&&p[3]==='agents'&&p[4]==='invite'&&typeof body?.full_name==='string'&&typeof body?.email==='string'){
  return {url:prefix+'network/relais-agents',authorityUrl:prefix+reader,capabilities:['network.update'],requiresInvitation:true,
    verify:d=>uuid(receipt?.user_id)&&receipt.role==='agent_relais'&&receipt.relais_id===p[2]&&receipt.assignment_id===before?.assignment_id&&
      Array.isArray(d?.agents)&&d.agents.some(x=>x.id===receipt.user_id&&x.relais_id===p[2]&&x.email===body.email.trim().toLowerCase()&&x.full_name===body.full_name.trim())};
 }
 if(relay&&method==='POST'&&p.length===4&&p[3]==='agents'&&uuid(body?.user_id)){
  return {url:prefix+'network/relais-agents',authorityUrl:prefix+reader,capabilities:['network.update'],verify:d=>Array.isArray(d?.agents)&&d.agents.some(x=>x.id===body.user_id&&x.relais_id===p[2])};
 }
 return null;
}
// Central control-plane: closed action vocabulary, exact independent control read.
function centralMarketPlan(scope,url,method,body,receipt){
 const base='/api/admin/markets',uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
 if(method!=='POST'||!body||typeof url!=='string')return null;
 const fresh=(code,kind,verify)=>({code,kind,url:base+'/'+code+'/control-plane',verify:(after,before)=>after?.market?.code===code&&Boolean(verify(after,before))});
 const p=url===base?[]:url.startsWith(base+'/')?url.slice(base.length+1).split('/'):null;
 if(!p)return null;
 const code=p.length?p[0]:body.code;
 if(!/^[A-Z]{2}$/.test(code)||scope!=='ALL'&&scope!==code)return null;
 if(!p.length||p.length===2&&p[1]==='reprovision'){
  if(p.length&&body.operation==='complete_timezone')
   return fresh(code,'timezone',after=>after.market.business_timezone===body.business_timezone&&receipt?.market?.code===code&&receipt.market.business_timezone===body.business_timezone);
  if(body.code!==code||body.operation||!body.lead||!uuid(body.central_referent_user_id))return null;
  return fresh(code,p.length?'reprovision':'provision',after=>{
   const lead=receipt?.lead;
   return receipt?.market?.code===code&&after.market.id===receipt.market.id&&after.market.lifecycle_status==='PROVISIONING'&&after.market.is_active===false
    &&after.market.business_timezone===body.business_timezone&&after.market.currency===body.currency
    &&after.assignment?.id===receipt.assignment_id&&after.assignment.status==='ACTIVE'
    &&after.assignment.central_referent_user_id===body.central_referent_user_id
    &&lead?.kind==='membership'&&after.team?.some(m=>m.membership_id===lead.membership?.id&&m.user_id===lead.user?.id&&m.is_operating_lead===true);
  });
 }
 if(p.length===2&&p[1]==='lifecycle'&&['ACTIVE','SUSPENDED'].includes(body.status))
  return fresh(code,'lifecycle',after=>receipt?.after?.code===code&&receipt.after.lifecycle_status===body.status&&after.market.id===receipt.after.id&&after.market.lifecycle_status===body.status&&receipt.after.is_active===true&&after.market.is_active===true);
 if(p.length===3&&p[1]==='assignment'&&p[2]==='replace-lead'&&uuid(body.assignment_id)&&uuid(body.from_membership_id)&&uuid(body.to_membership_id)&&body.from_membership_id!==body.to_membership_id&&body.handover_confirmed===true&&typeof body.reason==='string'&&typeof body.handover_reference==='string')
  return fresh(code,'replace-lead',(after,before)=>receipt?.assignment_id===body.assignment_id&&receipt.from_membership_id===body.from_membership_id&&receipt.to_membership_id===body.to_membership_id&&receipt.reason===body.reason.trim()&&receipt.handover_reference===body.handover_reference.trim()&&
   before?.lead_transfer?.outgoing?.membership_id===body.from_membership_id&&after.assignment?.id===body.assignment_id&&after.assignment.status==='ACTIVE'&&
   after.team?.filter(m=>m.is_operating_lead===true).length===1&&after.team.some(m=>m.membership_id===body.to_membership_id&&m.is_operating_lead===true)&&!after.team.some(m=>m.membership_id===body.from_membership_id));
 if(p.length===3&&p[1]==='assignment'&&p[2]==='status'&&['ACTIVE','SUSPENDED','ENDED'].includes(body.status))
  return fresh(code,'assignment',(after,before)=>uuid(receipt?.assignment_id)&&before?.assignment?.id===receipt.assignment_id&&after.assignment?.id===receipt.assignment_id&&after.assignment.status===body.status&&receipt.status===body.status);
 if(p.length===2&&p[1]==='delivery-attestations')
  return fresh(code,'attest',after=>uuid(receipt?.id)&&after.market.id===receipt.market_id&&after.deliveryProof?.proven===true&&after.deliveryProof.attestation?.id===receipt.id&&after.deliveryProof.attestation.evidence_ref===receipt.evidence_ref);
 if(p.length===4&&p[1]==='delivery-attestations'&&uuid(p[2])&&p[3]==='revoke')
  return fresh(code,'revoke',(after,before)=>receipt?.id===p[2]&&receipt.market_id===after.market.id&&Boolean(receipt.revoked_at)&&before?.deliveryProof?.attestation?.id===p[2]&&after.deliveryProof?.attestation?.id!==p[2]);
 return null;
}
function centralMarketAllowed(plan,before,body){
 if(!plan)return false;
 if(plan.kind==='provision')return before===null;
 if(before?.market?.code!==plan.code)return false;
 if(plan.kind==='reprovision')return before.market.lifecycle_status==='PROVISIONING'&&(!before.assignment||before.assignment.status==='ENDED');
 if(plan.kind==='timezone')return before.market.lifecycle_status==='PROVISIONING'&&before.assignment?.status==='ACTIVE'&&before.market.business_timezone===null;
 if(plan.kind==='lifecycle')return body.status==='ACTIVE'?['PROVISIONING','SUSPENDED'].includes(before.market.lifecycle_status)&&before.readiness?.ready_for_activation===true:before.market.lifecycle_status==='ACTIVE';
 if(plan.kind==='replace-lead')return before.assignment?.id===body.assignment_id&&before.assignment.status==='ACTIVE'&&before.lead_transfer?.assignment_id===body.assignment_id&&before.lead_transfer.outgoing?.membership_id===body.from_membership_id&&before.lead_transfer.candidates?.some(m=>m.membership_id===body.to_membership_id);
 if(plan.kind==='assignment')return Boolean(before.assignment?.id)&&['ACTIVE','SUSPENDED'].includes(before.assignment.status)&&before.assignment.status!==body.status;
 return ['attest','revoke'].includes(plan.kind);
}
const api={build,load,managementPlan,centralMarketPlan,centralMarketAllowed};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43B5Adapter=api;
})(typeof window!=='undefined'?window:globalThis);
