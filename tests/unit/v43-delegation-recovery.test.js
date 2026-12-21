'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const adapter=require('../../scripts/v43-front/b5-adapter');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
const actor='22222222-2222-4222-8222-222222222222',assignment='33333333-3333-4333-8333-333333333333',operation='44444444-4444-4444-8444-444444444444',id='11111111-1111-4111-8111-111111111111';
const mk=tag=>({tag,dataset:{},prepend(...n){this.children.unshift(...n)},show(){this.open=true},scrollIntoView(){},isConnected:true,children:[],listeners:{},childElementCount:1,append(...n){this.children.push(...n)},replaceChildren(){this.children=[]},attributes:new Map(),setAttribute(k,v){this.attributes.set(k,String(v))},hasAttribute(k){return this.attributes.has(k)},getAttribute(k){return this.attributes.get(k)??null},addEventListener(k,fn){const old=this.listeners[k];this.listeners[k]=old?(...a)=>{old(...a);return fn(...a)}:fn},showModal(){this.open=true},close(){this.open=false;this.listeners.close?.()},remove(){this.isConnected=false}});
function fixture(){
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 let held=false;
 const locks={async request(k,o,fn){if(held)throw Error('locked');held=true;try{return await fn({});}finally{held=false;}}};
 return {mem,storage,locks};
}
const response=(body,status=200)=>({ok:status<300,status,json:async()=>body});
async function error(fn){try{await fn();return null;}catch(e){return e.message;}}
function manager(shared){
 const source=read('scripts/v43-front/b5-boot.js'),start=source.indexOf('async function openMarketManager('),end=source.indexOf("document.addEventListener('click',event=>{\n const button=event.target.closest('[data-b5-market-manager]')",start);
 const main=mk('main');main.querySelector=()=>main.children.find(x=>x.open)||null;
 let request,posts=0,mode='lost',currentActor=actor;
 const user={email:'test@example.invalid',capabilities:['team.read']};
 const before={market:{code:'KM'},assignment_id:assignment,actor_capabilities:['team.invite'],members:[],invitations:[]};
 const invitation={id,status:'PENDING',email:user.email,requested_capabilities:user.capabilities};
 let sent=false;
 const window={V43B5LegacyFrame:async()=>window,KomerceMarketTeam:{mount:async args=>{request=args.requestImpl}},V43B5Adapter:adapter,localStorage:shared.storage,navigator:{locks:shared.locks},crypto:{randomUUID:()=>operation}};
 const fetch=async(url,o)=>{
  if(url==='/api/auth/me')return response({id:currentActor,role:'market_operator'});
  if(o.method==='POST'){posts++;sent=true;if(mode==='lost')throw Error('lost');return response({success:true,kind:'invitation',invitation});}
  return response({...before,invitations:sent?[invitation]:[]});
 };
 const open=new Function('window','document','main','state','id','version','fetch','draw',source.slice(source.indexOf("function v44MarketOpen("),source.indexOf("function v44MarketRegister("))+"const v44MarketInlineLoad=async()=>window.V43B5LegacyFrame();const v44MarketRegister=()=>{};"+source.slice(start,end)+'\nreturn openMarketManager;')(window,{createElement:mk,getElementById:()=>null,head:mk("head")},main,{selected:{code:'KM',teamActions:true}},'markets',1,fetch,()=>{});
 return {open:()=>open('team','KM'),close:()=>main.querySelector().close(),post:()=>request('/api/market-delegation/markets/KM/team/invitations',{method:'POST',body:user}),posts:()=>posts,mode:v=>mode=v,actor:v=>currentActor=v};
}
test('invitation incertaine : fermeture, réouverture et autre onglet ne réémettent pas',async()=>{
 const x=fixture(),a=manager(x),b=manager(x);await a.open();
 expect(await error(a.post)).toBe('lost');expect(x.mem.size).toBe(1);const saved=[...x.mem.values()][0];
 expect(saved.includes('test@example.invalid')).toBe(false);expect(JSON.parse(saved).assignment).toBe(assignment);
 a.close();await a.open();expect(Boolean(await error(a.post))).toBe(true);
 await b.open();expect(Boolean(await error(b.post))).toBe(true);expect(a.posts()+b.posts()).toBe(1);expect([...x.mem.values()][0]).toBe(saved);
});
test('invitation exacte : succès après lecture ; changement acteur interdit avant POST',async()=>{
 const x=fixture(),a=manager(x);a.mode('ok');await a.open();expect((await a.post()).success).toBe(true);expect(x.mem.size).toBe(0);
 a.actor(id);expect(await error(a.post)).toBe('Acteur modifié.');expect(a.posts()).toBe(1);
});
function local(shared,status=404){
 const source=read('scripts/v43-front/catalog/catalog-boot.js');
 const start=source.indexOf('  function receiptMatches('),end=source.indexOf('  async function decide(',start);
 let request,posts=0,proof=false,readActor=actor,changeAfterRead=false;
 const document={createElement:mk,body:mk('body')};
 const body={product_id:id,sku_id:null,relais_id:assignment,qty_received:2,proof_ref:'P-1',note:null};
 const base='/api/markets/KM/local-stock';
 const window={localStorage:shared.storage,navigator:{locks:shared.locks},confirm:()=>true,V43B5LegacyFrame:async()=>window,KomerceMarketLocalOffer:{mount:async opts=>{request=opts.requestImpl}}};
 const fetchJson=async()=>({id:readActor});
 const fetch=async(url,o)=>{
  if(url===base+'/receipts'&&o.method==='POST'){posts++;return response({error:'refus'},status);}
  if(url.startsWith(base+'/receipts/'))return proof?response({market:{code:'KM'},idempotency_key:operation,receipt:{...body,location:'KM_MAIN',qty_before:3,qty_after:5}}):response({},404);
  if(url===base){if(changeAfterRead)readActor=id;return response({market:{code:'KM'},stock:[]});}
  throw Error('unexpected '+url);
 };
 const open=new Function('window','document','fetch','fetchJson','show','source','const others={querySelector:()=>document.body};let scope="KM",generation=1,deciding=false,priceDialog=null,view={};'+source.slice(source.indexOf("function v44MarketOpen("),source.indexOf("function v44MarketRegister("))+"const v44MarketInlineLoad=async()=>window.V43B5LegacyFrame();const v44MarketRegister=()=>{};"+source.slice(start,end)+'\nreturn openLocalOffer;')(window,document,fetch,fetchJson,()=>{},source);
 const resume=()=>document.body.children.find(n=>n.open).children.find(n=>n.textContent==='Relire / reprendre la réception').listeners.click();
 return {open,post:()=>request(base+'/receipts',{method:'POST',headers:{'Idempotency-Key':operation},body}),posts:()=>posts,proof:()=>{proof=true;},change:()=>{changeAfterRead=true;},resume};
}
test('réception : 400/403/404/422 sans preuve conservent la même clé',async()=>{
 for(const status of [400,403,404,422]){
  const x=fixture(),a=local(x,status);await a.open();expect(Boolean(await error(a.post))).toBe(true);
  expect(x.mem.size).toBe(1);expect(JSON.parse([...x.mem.values()][0]).key).toBe(operation);
  expect(Boolean(await error(a.post))).toBe(true);expect(a.posts()).toBe(1);
  a.proof();await a.resume();expect(x.mem.size).toBe(0);expect(a.posts()).toBe(1);
 }
});
test('réception : identité modifiée après relecture du pool interdit la libération',async()=>{
 const x=fixture(),a=local(x);await a.open();await error(a.post);a.proof();a.change();await a.resume();expect(x.mem.size).toBe(1);expect(a.posts()).toBe(1);
});

// Actual extracted transport; all external dependencies are simulated.
async function relayRecoveryFixture(source,adapter,mk,fixture,response,error,actor,assignment,operation,id,assert){
 const x=fixture(),main=mk('main');main.querySelector=()=>main.children.find(n=>n.open)||null;
 let request,posts=0,mode='absent',currentActor=actor;
 const url='/api/market-delegation/markets/KM/network/relais/'+id+'/agents/invite';
 const key='km-v43-management:'+actor;
 const fact={state:'COMMITTED',actor_id:actor,correlation_id:operation,assignment_id:assignment,relais_id:id,user_id:id,membership_id:assignment,role:'agent_relais',invitation_sent:null};
 const body={full_name:'Test',email:'private@example.invalid'};
 const window={V43B5LegacyFrame:async()=>window,KomerceMarketNetwork:{mount:async args=>{request=args.requestImpl}},V43B5Adapter:adapter,localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>operation}};
 const fetch=async(u,o)=>{
  if(u==='/api/auth/me')return response({id:currentActor,role:'market_operator'});
  if(o.method==='POST'){posts++;throw Error('lost');}
  if(o.headers?.['X-Recovery-Relay']){
   assert(u.endsWith('/network/relais')&&!o.method&&o.headers['X-Correlation-Id']===operation&&o.headers['X-Delegation-Assignment']===assignment,'exact GET');
   if(mode==='denied')return response({},403);
   if(mode==='changed')currentActor=id;
   return response({market:{code:'KM'},assignment_id:assignment,invitation_recovery:mode==='absent'?null:mode==='wrong'?{...fact,relais_id:actor}:fact});
  }
  return response({market:{code:'KM'},assignment_id:assignment,actor_capabilities:['network.update'],can_invite_agent:true});
 };
 const start=source.indexOf('async function openMarketManager('),end=source.indexOf("document.addEventListener('click',event=>{\n const button=event.target.closest('[data-b5-market-manager]')",start);
 const open=new Function('window','document','main','state','id','version','fetch','draw',source.slice(source.indexOf("function v44MarketOpen("),source.indexOf("function v44MarketRegister("))+"const v44MarketInlineLoad=async()=>window.V43B5LegacyFrame();const v44MarketRegister=()=>{};"+source.slice(start,end)+'\nreturn openMarketManager;')(window,{createElement:mk,getElementById:()=>null,head:mk("head")},main,{selected:{code:'KM',networkActions:true}},'markets',1,fetch,()=>{});
 await open('network','KM');await error(()=>request(url,{method:'POST',body}));
 const saved=x.storage.getItem(key);assert(posts===1&&saved&&!saved.includes(body.email),'journal without personal data');
 main.querySelector().close();await open('network','KM');
 const button=main.querySelector().children.find(n=>n.textContent==='Relire la preuve de création');
 assert(button&&!button.hidden,'reopen recovery');
 for(const m of ['absent','wrong','denied','changed']){
  mode=m;await button.listeners.click();assert(x.storage.getItem(key)===saved&&posts===1,'preserved '+m);currentActor=actor;
 }
 mode='committed';await button.listeners.click();assert(x.storage.getItem(key)===null&&posts===1&&button.hidden,'exact audit releases once');
 assert(main.querySelector().children.some(n=>n.textContent?.includes('réception du lien non établis')),'no email claim');
}
test('A3 : preuve de création relais après perte de réponse, lecture seule et refus conservatoires',async()=>{
 await relayRecoveryFixture(read('scripts/v43-front/b5-boot.js'),adapter,mk,fixture,response,error,actor,assignment,operation,id,(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function relayAuditFixture(source,assert){
 const start=source.indexOf('async function readRelayInvitationRecovery('),end=source.indexOf('\nasync function inviteRelayAgent(',start);
 const U='11111111-1111-4111-8111-111111111111',A='22222222-2222-4222-8222-222222222222',R='33333333-3333-4333-8333-333333333333',K='44444444-4444-4444-8444-444444444444',M='55555555-5555-4555-8555-555555555555';
 let rows=[{payload_after:{relais_id:R,assignment_id:A,correlation_id:K,role:'agent_relais',user_id:U,membership_id:M,digest:'PRIVATE',email:'PRIVATE'}}],queries=[],denied=false;
 const reader=Function('requireExecutor','UUID','invitationError','relayAgentAuthority',source.slice(source.indexOf("function v44MarketOpen("),source.indexOf("function v44MarketRegister("))+"const v44MarketInlineLoad=async()=>window.V43B5LegacyFrame();const v44MarketRegister=()=>{};"+source.slice(start,end)+'\nreturn readRelayInvitationRecovery;')(x=>x,/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,(code,msg,status)=>Object.assign(Error(msg),{code,status}),async()=>{if(denied)throw Error('denied');return {market_code:'KM',market_id:M,assignment_id:A};});
 const db={query:async(sql,params)=>{queries.push({sql,params});return {rows};}};
 const args={marketCode:'KM',relaisId:R,actorUserId:U,actorRole:'market_operator',expectedActor:U,expectedAssignment:A,correlationId:K};
 const err=async f=>{try{await f();return false;}catch{return true;}};
 const fact=await reader(db,args);
 assert(fact.invitation_recovery.state==='COMMITTED','committed');assert(fact.invitation_recovery.invitation_sent===null,'email unknown');assert(!JSON.stringify(fact).includes('PRIVATE'),'no private data');assert(JSON.stringify(queries[0].params)===JSON.stringify([U,M,A,K]),'scope');assert(queries[0].sql.startsWith('SELECT'),'read only');
 rows=[];assert((await reader(db,args)).invitation_recovery===null,'absence');assert(await err(()=>reader(db,{...args,expectedActor:R})),'actor');
 denied=true;assert(await err(()=>reader(db,args)),'authority');denied=false;
 rows=[{payload_after:{...fact.invitation_recovery,relais_id:M}}];assert(await err(()=>reader(db,args)),'relay');
 rows=[{payload_after:fact.invitation_recovery},{payload_after:fact.invitation_recovery}];assert(await err(()=>reader(db,args)),'duplicate');
}
test('A3 : audit relais terminal exact et aucune donnée personnelle projetée',async()=>{
 await relayAuditFixture(read('services/market-delegation-network-service.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function centralLeadRecoveryFixture(source,server,assert){
 const U='11111111-1111-4111-8111-111111111111',A='22222222-2222-4222-8222-222222222222',F='33333333-3333-4333-8333-333333333333',T='44444444-4444-4444-8444-444444444444',K='55555555-5555-4555-8555-555555555555',M='66666666-6666-4666-8666-666666666666';
 const x=fixture(),key='km-v43-central-management:'+U;
 let identity=U,mode='absent',active=true,authorized=true,calls=0;
 const window={localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 const fact={state:'COMMITTED',actor_id:U,assignment_id:A,correlation_id:K,from_membership_id:F,to_membership_id:T};
 const fetch=async(url,o)=>{
  calls++;assert(url==='/api/admin/markets/KM/control-plane'&&!o.method&&o.headers['X-Recovery-Lead-From']===F&&o.headers['X-Recovery-Lead-To']===T&&o.headers['X-Correlation-Id']===K,'exact GET');
  if(mode==='changed')identity=T;
  if(mode==='changedJournal')x.storage.setItem(key,'different');
  return response({market:{code:mode==='market'?'CM':'KM'},lead_recovery:mode==='absent'?null:mode==='wrong'?{...fact,to_membership_id:F}:fact},mode==='denied'?403:200);
 };
 const a=source.indexOf('const centralJournal='),b=source.indexOf('let controlOpening=',a);
 const helpers=Function('window','centralIdentity','fetch',source.slice(a,b)+'\nreturn {centralWrite,recoverCentralLead,centralLeadPreparation};')(window,async()=>identity,fetch);
 const authority=async()=>{if(!authorized)throw Error('authority');};
 const body={assignment_id:A,from_membership_id:F,to_membership_id:T,reason:'PRIVATE',handover_reference:'PRIVATE'};
 await error(()=>helpers.centralWrite(U,'replace-lead','KM',async(h,prepare)=>{prepare(body);throw Error('lost');}));
 const raw=x.storage.getItem(key);
 assert(raw&&!raw.includes('PRIVATE')&&JSON.parse(raw).from_membership_id===F,'exact journal without free text');
 assert(helpers.centralLeadPreparation(raw,U,'CM')===null,'market mismatch');
 assert(helpers.centralLeadPreparation(JSON.stringify({id:K,actor:U,action:'replace-lead',target:'KM'}),U,'KM')===null,'legacy journal conservative');
 const recover=()=>helpers.recoverCentralLead(U,'KM',()=>active,authority);
 for(const m of ['absent','wrong','market','denied','changed']){
  mode=m;assert(Boolean(await error(recover))&&x.storage.getItem(key)===raw,'retained '+m);identity=U;
 }
 authorized=false;const beforeCalls=calls;assert(Boolean(await error(recover))&&calls===beforeCalls,'authority required');authorized=true;
 active=false;assert(Boolean(await error(recover))&&calls===beforeCalls,'closed context');active=true;
 mode='changedJournal';assert(Boolean(await error(recover))&&x.storage.getItem(key)==='different','journal race');x.storage.setItem(key,raw);
 mode='committed';assert((await recover()).state==='COMMITTED'&&x.storage.getItem(key)===null,'release exact once');
 let rows=[{payload_after:{...fact,reason:'PRIVATE',handover_reference:'PRIVATE'}}],grant=true,scope=A,locked=true,queries=[];
 const p=server.indexOf('async function readOperatingLeadRecovery('),q=server.indexOf('async function replaceOperatingLead(',p);
 const reader=Function('LEAD_UUID','provisionError','leadTransferAuthority','delegation',server.slice(p,q)+'\nreturn readOperatingLeadRecovery;')(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,(code,msg,status)=>Object.assign(Error(msg),{code,status}),async(db,u,role,lock)=>{assert(lock===true,'authority lock');if(!grant||role!=='admin')throw Error('denied');},{resolveActiveAssignmentByMarketCode:async()=>({assignment_id:scope,market_id:M})});
 const db={query:async(sql,params)=>{queries.push({sql,params});return {rows:sql.includes('FOR SHARE')?(locked?[{id:A}]:[]):rows};}};
 const args={marketCode:'KM',actorUserId:U,actorRole:'admin',expectedActor:U,correlationId:K,expectedAssignment:A,fromMembershipId:F,toMembershipId:T};
 const proof=await reader(db,args);
 assert(proof.lead_recovery.state==='COMMITTED'&&!JSON.stringify(proof).includes('PRIVATE'),'minimal committed fact');
 assert(JSON.stringify(queries[1].params)===JSON.stringify([U,M,A,K])&&queries.every(q=>q.sql.startsWith('SELECT')),'actor market mandate correlation read only');
 rows=[];assert((await reader(db,args)).lead_recovery===null,'absence not terminal');
 rows=[{payload_after:{...fact,to_membership_id:F}}];assert(Boolean(await error(()=>reader(db,args))),'divergent target');
 rows=[{payload_after:fact},{payload_after:fact}];assert(Boolean(await error(()=>reader(db,args))),'duplicate');
 grant=false;assert(Boolean(await error(()=>reader(db,args))),'grant required');grant=true;
 assert(Boolean(await error(()=>reader(db,{...args,actorRole:'market_operator'}))),'admin only');
 assert(Boolean(await error(()=>reader(db,{...args,expectedActor:T}))),'actor exact');
 scope=T;assert(Boolean(await error(()=>reader(db,args))),'mandate changed');scope=A;
 locked=false;assert(Boolean(await error(()=>reader(db,args))),'mandate lock');
}
test('A3 : preuve historique exacte de remplacement sans réécriture ni données libres',async()=>{
 await centralLeadRecoveryFixture(read('scripts/v43-front/b5-boot.js'),read('services/market-provisioning-service.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function teamOperationRecoveryFixture(front,server,assert){
 const U='11111111-1111-4111-8111-111111111111',A='22222222-2222-4222-8222-222222222222',T='33333333-3333-4333-8333-333333333333',K='44444444-4444-4444-8444-444444444444',M='55555555-5555-4555-8555-555555555555';
 const a=server.indexOf('const TEAM_OPERATION_UUID='),b=server.indexOf('module.exports =',a);
 let scope=A,caps=['team.read','team.invite','team.grant','team.revoke'],rows=[],locked=true,queries=[],audits=[];
 const core=Function('requireExecutor','delegationError','resolveAuthorization','audit',server.slice(a,b)+'\nreturn {authorizeTeamOperation,recordTeamOperation,readTeamOperation};')(x=>x,(code,msg,status)=>Object.assign(Error(msg),{code,status}),async(db,o)=>{if(!caps.includes(o.requiredCapability))throw Error('denied');return {assignment_id:scope,market_id:M,market_code:'KM',membership_id:U,lifecycle_status:'ACTIVE',capabilities:caps};},async(db,o)=>{audits.push(o);rows=[{payload_after:o.after}];});
 const db={query:async(sql,params)=>{queries.push({sql,params});return {rows:sql.includes('FOR SHARE')?(locked?[{id:A}]:[]):rows};}};
 const args={marketCode:'KM',actorUserId:U,expectedActor:U,expectedAssignment:A,correlationId:K};
 for(const [operation,targetId,outcome] of [['invite',null,'membership'],['invite',null,'invitation'],['capabilities',T,'capabilities'],['revoke_member',T,'revoked_membership'],['revoke_invitation',T,'revoked_invitation']]){
  rows=[];const input={...args,operation,targetId};
  assert((await core.readTeamOperation(db,input)).team_recovery===null,'absence not a terminal fact');
  const {preparation}=await core.authorizeTeamOperation(db,{...input,forWrite:true});
  await core.recordTeamOperation(db,preparation,{outcome,objectId:T});
  const proof=await core.readTeamOperation(db,input);
  assert(proof.team_recovery.outcome===outcome&&proof.team_recovery.object_id===T,'exact fact '+outcome);
  assert(Boolean(await error(()=>core.authorizeTeamOperation(db,{...input,forWrite:true}))),'duplicate blocked');
  assert(Boolean(await error(()=>core.readTeamOperation(db,{...input,expectedActor:T}))),'actor refused');
 }
 const input={...args,operation:'capabilities',targetId:T};rows=[];
 assert(queries.some(x=>x.sql.includes('pg_advisory_xact_lock')),'operation key serialized');
 assert(audits.every(x=>x.action==='TEAM_OPERATION_COMMITTED'&&x.marketId===M&&!Object.hasOwn(x.after,'email')&&!Object.hasOwn(x.after,'token')),'audit minimal');
 scope=T;assert(Boolean(await error(()=>core.readTeamOperation(db,input))),'mandate refused');scope=A;
 caps=['team.read','team.grant'];assert(Boolean(await error(()=>core.readTeamOperation(db,input))),'revoke required');caps=['team.read','team.grant','team.revoke'];
 locked=false;assert(Boolean(await error(()=>core.readTeamOperation(db,input))),'mandate lock');locked=true;
 const x=fixture(),main=mk('main');main.querySelector=()=>main.children.find(n=>n.open)||null;
 let mode='lost',request,posts=0,actorNow=U;
 const key='km-v43-management:'+U,url='/api/market-delegation/markets/KM/team/invitations';
 const fact={state:'COMMITTED',actor_id:U,assignment_id:A,correlation_id:K,operation:'invite',target_id:null,outcome:'invitation',object_id:T};
 const window={V43B5LegacyFrame:async()=>window,KomerceMarketTeam:{mount:async args=>{request=args.requestImpl}},V43B5Adapter:{managementPlan:()=>({url:'/api/market-delegation/markets/KM/team',capabilities:['team.invite']})},localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 const fetch=async(u,o)=>{
  if(u==='/api/auth/me')return response({id:actorNow,role:'market_operator'});
  if(o.method==='POST'){posts++;throw Error('lost');}
  if(o.headers?.['X-Recovery-Team-Operation']){
   assert(u.endsWith('/team')&&!o.method&&o.headers['X-Correlation-Id']===K,'read-only exact correlation');
   if(mode==='actor')actorNow=T;
   return response({market:{code:'KM'},assignment_id:A,team_recovery:mode==='absent'?null:mode==='wrong'?{...fact,operation:'revoke_member'}:fact},mode==='denied'?403:200);
  }
  return response({market:{code:'KM'},assignment_id:A,actor_capabilities:['team.invite']});
 };
 const start=front.indexOf('async function openMarketManager('),end=front.indexOf("document.addEventListener('click',event=>{\n const button=event.target.closest('[data-b5-market-manager]')",start);
 const open=Function('window','document','main','state','id','version','fetch','draw',front.slice(front.indexOf("function v44MarketOpen("),front.indexOf("function v44MarketRegister("))+"const v44MarketInlineLoad=async()=>window.V43B5LegacyFrame();const v44MarketRegister=()=>{};"+front.slice(start,end)+'\nreturn openMarketManager;')(window,{createElement:mk,getElementById:()=>null,head:mk("head")},main,{selected:{code:'KM',teamActions:true}},'markets',1,fetch,()=>{});
 await open('team','KM');await error(()=>request(url,{method:'POST',body:{email:'private@example.invalid',capabilities:['team.read']}}));
 const raw=x.storage.getItem(key);assert(raw&&!raw.includes('private@example.invalid'),'journal no PII');
 main.querySelector().close();await open('team','KM');
 const button=main.querySelector().children.find(n=>n.textContent==='Relire la preuve de gestion');
 assert(button&&!button.hidden,'reopen team recovery');
 for(const m of ['absent','wrong','denied','actor']){
  mode=m;await button.listeners.click();assert(x.storage.getItem(key)===raw&&posts===1,'conservative '+m);actorNow=U;
 }
 mode='committed';await button.listeners.click();
 assert(x.storage.getItem(key)===null&&posts===1,'release without repeat');
 assert(main.querySelector().children.some(n=>n.textContent?.includes('Lien non récupéré')),'no recovered token claim');
}
test('A3 : preuve terminale équipe, quatre gestes et reprise sans nouvel envoi',async()=>{
 await teamOperationRecoveryFixture(read('scripts/v43-front/b5-boot.js'),read('services/market-delegation-team-service.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function networkOperationRecoveryFixture(front,server,assert){
 const U='11111111-1111-4111-8111-111111111111',A='22222222-2222-4222-8222-222222222222',T='33333333-3333-4333-8333-333333333333',K='44444444-4444-4444-8444-444444444444',M='55555555-5555-4555-8555-555555555555',G='66666666-6666-4666-8666-666666666666';
 let rows=[],scope=A,capable=true,global=true,locked=true,writes=0,audits=[],queries=[];
 const authority=async()=>({assignment_id:scope,market_id:M,market_code:'KM',membership_id:U,lifecycle_status:'ACTIVE',capabilities:['network.read','network.create','network.update','network.suspend','provider.manage']});
 const mod={exports:{}};
 Function('require','module',server)(()=>({resolveAuthorization:async()=>{if(!capable)throw Error('denied');return authority();},resolveActiveAssignmentByMarketCode:authority,delegationError:(code,msg,status)=>Object.assign(Error(msg),{code,status}),audit:async(db,a)=>{audits.push(a);rows=[{payload_after:a.after}];}}),mod);
 const core=mod.exports;
 const db={query:async(sql,params)=>{queries.push(sql);if(sql.includes('dashboard_global_access_grants'))return {rows:global?[{}]:[]};if(sql.includes('FOR SHARE'))return {rows:locked?[{id:A}]:[]};return {rows};}};
 const args={marketCode:'KM',actorUserId:U,actorRole:'market_operator',expectedActor:U,expectedAssignment:A,correlationId:K};
 for(const op of ['relay_create','relay_update','relay_activate','relay_suspend','relay_assign','provider_create','provider_update','provider_activate','provider_suspend']){
  rows=[];const input={...args,operation:op,targetId:op.endsWith('_create')?null:T,agentId:op==='relay_assign'?G:null};
  const result=op==='relay_assign'?{relais_id:T,user_id:G,status:'already'}:{id:T,market_id:M,is_active:op!=='relay_suspend',status:op==='provider_suspend'?'suspended':op==='provider_activate'?'active':'pending',phone:'PRIVATE'};
  assert((await core.readNetworkOperation(db,input)).network_recovery===null,'absence not proof '+op);
  await core.executeNetworkOperation(db,input,async()=>{writes++;return result;});
  const proof=await core.readNetworkOperation(db,input);
  assert(proof.network_recovery.object_id===T&&proof.network_recovery.operation===op&&!JSON.stringify(proof).includes('PRIVATE'),'minimal exact '+op);
  const count=writes;assert(Boolean(await error(()=>core.executeNetworkOperation(db,input,async()=>{writes++;})))&&writes===count,'no duplicate '+op);
  assert(Boolean(await error(()=>core.readNetworkOperation(db,{...input,expectedActor:T}))),'actor refused '+op);
 }
 rows=[];const input={...args,operation:'relay_assign',targetId:T,agentId:G};
 assert(Boolean(await error(()=>core.executeNetworkOperation(db,input,async()=>({user_id:U,relais_id:T,status:'assigned'})))),'wrong agent result');
 assert(rows.length===0,'no committed proof for wrong agent');
 scope=T;assert(Boolean(await error(()=>core.readNetworkOperation(db,input))),'mandate mismatch');scope=A;
 capable=false;assert(Boolean(await error(()=>core.readNetworkOperation(db,input))),'capability refused');capable=true;
 locked=false;assert(Boolean(await error(()=>core.readNetworkOperation(db,input))),'mandate lock');locked=true;
 global=false;assert(Boolean(await error(()=>core.readNetworkOperation(db,{...input,actorRole:'admin'}))),'explicit global grant required');global=true;
 const legacy=await core.executeNetworkOperation(db,{...input,expectedAssignment:undefined},async()=>({legacy:true}));
 assert(legacy.legacy===true,'legacy writer unchanged');
 assert(audits.length===9&&audits.every(a=>a.action==='NETWORK_OPERATION_COMMITTED'&&a.marketId===M),'one fact per command including no-op');
 assert(queries.some(s=>s.includes('pg_advisory_xact_lock')),'serialized correlation');
 const x=fixture(),main=mk('main');main.querySelector=()=>main.children.find(n=>n.open)||null;
 let mode='lost',request,posts=0,actorNow=U;
 const key='km-v43-management:'+U,url='/api/market-delegation/markets/KM/network/relais/'+T+'/agents';
 const fact={state:'COMMITTED',actor_id:U,assignment_id:A,correlation_id:K,operation:'relay_assign',target_id:T,agent_id:G,object_id:T};
 const window={V43B5LegacyFrame:async()=>window,KomerceMarketNetwork:{mount:async args=>{request=args.requestImpl}},V43B5Adapter:{managementPlan:()=>({url:'/api/market-delegation/markets/KM/network/relais',capabilities:['network.update']})},localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 const fetch=async(u,o)=>{
  if(u==='/api/auth/me')return response({id:actorNow,role:'market_operator'});
  if(o.method==='POST'){posts++;throw Error('lost');}
  if(o.headers?.['X-Recovery-Network-Operation']){
   assert(u.endsWith('/network/relais')&&!o.method&&o.headers['X-Recovery-Network-Agent']===G&&o.headers['X-Recovery-Network-Target']===T&&o.headers['X-Correlation-Id']===K,'exact read only');
   if(mode==='actor')actorNow=T;
   return response({market:{code:'KM'},assignment_id:A,network_recovery:mode==='absent'?null:mode==='wrong'?{...fact,agent_id:U}:fact},mode==='denied'?403:200);
  }
  return response({market:{code:'KM'},assignment_id:A,actor_capabilities:['network.update']});
 };
 const start=front.indexOf('async function openMarketManager('),end=front.indexOf("document.addEventListener('click',event=>{\n const button=event.target.closest('[data-b5-market-manager]')",start);
 const open=Function('window','document','main','state','id','version','fetch','draw',front.slice(front.indexOf("function v44MarketOpen("),front.indexOf("function v44MarketRegister("))+"const v44MarketInlineLoad=async()=>window.V43B5LegacyFrame();const v44MarketRegister=()=>{};"+front.slice(start,end)+'\nreturn openMarketManager;')(window,{createElement:mk,getElementById:()=>null,head:mk("head")},main,{selected:{code:'KM',networkActions:true}},'markets',1,fetch,()=>{});
 await open('network','KM');await error(()=>request(url,{method:'POST',body:{user_id:G}}));
 const raw=x.storage.getItem(key);assert(JSON.parse(raw).agent===G,'agent exact in journal');
 main.querySelector().close();await open('network','KM');
 const button=main.querySelector().children.find(n=>n.textContent==='Relire la preuve de création');
 assert(button&&!button.hidden,'reopen network recovery');
 for(const m of ['absent','wrong','denied','actor']){
  mode=m;await button.listeners.click();assert(x.storage.getItem(key)===raw&&posts===1,'conservative '+m);actorNow=U;
 }
 mode='committed';await button.listeners.click();assert(x.storage.getItem(key)===null&&posts===1,'release without repeat');
}
test('A3 : preuve réseau et prestataires, neuf gestes et rattachement exact',async()=>{
 await networkOperationRecoveryFixture(read('scripts/v43-front/b5-boot.js'),read('services/market-delegation-network-operation-service.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function centralUserOperationFixture(front,server,assert){
 const U='11111111-1111-4111-8111-111111111111',T='22222222-2222-4222-8222-222222222222',K='33333333-3333-4333-8333-333333333333';
 let rows=[],global=true,audits=[],queries=[];
 const mod={exports:{}};
 Function('require','module',server)(()=>({delegationError:(code,msg,status)=>Object.assign(Error(msg),{code,status}),audit:async(db,a)=>{audits.push(a);rows=[{payload_after:a.after}];}}),mod);
 const core=mod.exports,db={query:async(sql,params)=>{queries.push(sql);return {rows:sql.includes('dashboard_global_access_grants')?(global?[{}]:[]):rows};}};
 const args={actorUserId:U,actorRole:'admin',expectedActor:U,correlationId:K,marker:'user-v43'};
 for(const [operation,targetId,marketCodes,scopeRole,targetRole] of [['invite',null,['KM','CM'],'manager'],['grant',T,['KM'],'viewer'],['revoke',T,['KM'],null],['resend',T,[],null],['role',T,[],null,'finance'],['role',T,['KM','CM'],'manager','market_operator'],['password',T,[],null],['anonymize',T,[],null]]){
  rows=[];const input={...args,operation,targetId,marketCodes,scopeRole,...(targetRole?{targetRole}:{})};
  assert((await core.readCentralUserOperation(db,input)).user_recovery===null,'absence not terminal '+operation);
  const p=await core.prepareCentralUserOperation(db,input);
  const scopes=marketCodes.map(code=>({user_id:T,market_code:code,scope_role:scopeRole,email:'PRIVATE'}));
  if(operation==='role')assert(Boolean(await error(()=>core.recordCentralUserOperation(db,p,{userId:T,scopes,resultRole:'admin'}))),'wrong role refused');
  if(['password','anonymize'].includes(operation)){
   assert(Boolean(await error(()=>core.recordCentralUserOperation(db,p,{userId:T,scopes}))),'missing security fact refused');
   assert(Boolean(await error(()=>core.prepareCentralUserOperation(db,{...input,targetId:U}))),'self action refused');
  }
  await core.recordCentralUserOperation(db,p,{userId:T,scopes,revoked:{market_code:'KM',revoked_at:'date'},resultRole:targetRole,credentialChanged:operation==='password',anonymized:operation==='anonymize'});
  const f=(await core.readCentralUserOperation(db,input)).user_recovery;
  assert(f.state==='COMMITTED'&&f.user_id===T&&f.invitation_sent===null&&f.target_role===targetRole&&!JSON.stringify(f).includes('PRIVATE'),'minimal exact '+operation);
  assert(Boolean(await error(()=>core.prepareCentralUserOperation(db,input))),'duplicate blocked');
  assert(Boolean(await error(()=>core.readCentralUserOperation(db,{...input,expectedActor:T}))),'actor refused');
 }
 rows=[];const input={...args,operation:'grant',targetId:T,marketCodes:['KM'],scopeRole:'viewer'};
 const p=await core.prepareCentralUserOperation(db,input);
 assert(Boolean(await error(()=>core.recordCentralUserOperation(db,p,{userId:T,scopes:[{user_id:T,market_code:'CM',scope_role:'viewer'}]}))),'wrong scope refused');
 global=false;assert(Boolean(await error(()=>core.readCentralUserOperation(db,input))),'global grant required');global=true;
 assert(Boolean(await error(()=>core.readCentralUserOperation(db,{...input,actorRole:'market_operator'}))),'admin only');
 assert(await core.prepareCentralUserOperation(db,{...input,marker:undefined})===null,'legacy unchanged');
 assert(audits.length===8&&audits.every(a=>a.action==='CENTRAL_USER_OPERATION_COMMITTED'&&!Object.hasOwn(a,'marketId')),'global exact facts not attributed to arbitrary market');
 assert(queries.some(q=>q.includes('pg_advisory_xact_lock')),'serialized correlation');
 const x=fixture(),key='km-v43-central-management:'+U;
 let mode='lost',identity=U,active=true,calls=0;
 const window={localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 const f={state:'COMMITTED',actor_id:U,correlation_id:K,operation:'grant',target_id:T,market_codes:['KM'],scope_role:'viewer',user_id:T,invitation_sent:null};
 const fetch=async(url,o)=>{
  calls++;assert(url==='/api/admin/users/markets'&&!o.method&&o.headers['X-Recovery-User-Operation']==='grant'&&o.headers['X-Recovery-User-Markets']==='KM'&&o.headers['X-Recovery-User-Target']===T&&o.headers['X-Recovery-User-Scope']==='viewer','exact GET');
  if(mode==='actor')identity=T;
  return response({user_recovery:mode==='absent'?null:mode==='wrong'?{...f,scope_role:'manager'}:f},mode==='denied'?403:200);
 };
 const a=front.indexOf('const centralJournal='),b=front.indexOf('let controlOpening=',a);
 const helpers=Function('window','centralIdentity','fetch',front.slice(a,b)+'\nreturn {centralWrite,recoverCentralUser,centralUserPreparation};')(window,async()=>identity,fetch);
 await error(()=>helpers.centralWrite(U,'POST market-scopes',T,async(h,prepare)=>{prepare({userOperation:'grant',marketCodes:['KM'],scopeRole:'viewer',email:'PRIVATE'});throw Error('lost');}));
 const raw=x.storage.getItem(key);assert(raw&&!raw.includes('PRIVATE')&&JSON.parse(raw).scopeRole==='viewer','minimal journal');
 assert(helpers.centralUserPreparation(JSON.stringify({actor:U,id:K,action:'POST market-scopes',target:T}),U)===null,'legacy journal conservative');
 const recover=()=>helpers.recoverCentralUser(U,()=>active,async()=>{});
 for(const m of ['absent','wrong','denied','actor']){
  mode=m;assert(Boolean(await error(recover))&&x.storage.getItem(key)===raw,'retained '+m);identity=U;
 }
 active=false;const beforeCalls=calls;assert(Boolean(await error(recover))&&calls===beforeCalls,'closed context');active=true;
 mode='committed';assert((await recover()).user_id===T&&x.storage.getItem(key)===null,'exact release');
}
test('V44 : reprise du changement de profil, preuve divergente refusée et clôture exacte',async()=>{
 const U='11111111-1111-4111-8111-111111111111',T='22222222-2222-4222-8222-222222222222',K='33333333-3333-4333-8333-333333333333';
 const x=fixture(),key='km-v43-central-management:'+U,front=read('scripts/v43-front/b5-boot.js');
 const w={localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 let wrong=true;
 const f={state:'COMMITTED',actor_id:U,correlation_id:K,operation:'role',target_id:T,market_codes:[],scope_role:null,target_role:'finance',user_id:T,invitation_sent:null};
 const fetch=async(url,o)=>{expect(o.headers['X-Recovery-User-Role']).toBe('finance');expect(o.headers['X-Recovery-User-Operation']).toBe('role');return response({user_recovery:wrong?{...f,target_role:'admin'}:f});};
 const h=Function('window','centralIdentity','fetch',front.slice(front.indexOf('const centralJournal='),front.indexOf('let controlOpening='))+'\nreturn {centralWrite,recoverCentralUser,centralUserCancelInput};')(w,async()=>U,fetch);
 await expect(h.centralWrite(U,'PUT role',T,async(_headers,prepare)=>{prepare({userOperation:'role',marketCodes:[],scopeRole:null,targetRole:'finance'});throw Error('lost');})).rejects.toThrow('Rapprochement');
 const raw=x.storage.getItem(key);expect(h.centralUserCancelInput(raw,U).spec).toEqual({operation:'role',targetId:T,marketCodes:[],scopeRole:null,targetRole:'finance'});
 await expect(h.recoverCentralUser(U,()=>true,async()=>{})).rejects.toThrow('Aucune preuve');
 expect(x.storage.getItem(key)).toBe(raw);wrong=false;
 await expect(h.recoverCentralUser(U,()=>true,async()=>{})).resolves.toEqual(f);expect(x.storage.getItem(key)).toBeNull();
});
test.each([['password','PUT password'],['anonymize','DELETE anonymize']])('V44 : reprise %s sans secret ni réémission',async(operation,action)=>{
 const U='11111111-1111-4111-8111-111111111111',T='22222222-2222-4222-8222-222222222222',K='33333333-3333-4333-8333-333333333333';
 const x=fixture(),key='km-v43-central-management:'+U,front=read('scripts/v43-front/b5-boot.js');
 const w={localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 const f={state:'COMMITTED',actor_id:U,correlation_id:K,operation,target_id:T,market_codes:[],scope_role:null,user_id:T,invitation_sent:null};
 const fetch=jest.fn(async(url,o)=>{expect(o.method).toBeUndefined();expect(o.headers['X-Recovery-User-Operation']).toBe(operation);return response({user_recovery:f});});
 const h=Function('window','centralIdentity','fetch',front.slice(front.indexOf('const centralJournal='),front.indexOf('let controlOpening='))+'\nreturn {centralWrite,recoverCentralUser,centralUserCancelInput};')(w,async()=>U,fetch);
 await expect(h.centralWrite(U,action,T,async(_headers,prepare)=>{prepare({userOperation:operation,marketCodes:[],scopeRole:null,password:'TEST_SECRET_NOT_PERSISTED'});throw Error('lost');})).rejects.toThrow('Rapprochement');
 const raw=x.storage.getItem(key);expect(raw).not.toContain('TEST_SECRET_NOT_PERSISTED');
 expect(h.centralUserCancelInput(raw,U).spec).toEqual({operation,targetId:T,marketCodes:[],scopeRole:null});
 await expect(h.recoverCentralUser(U,()=>true,async()=>{})).resolves.toEqual(f);expect(x.storage.getItem(key)).toBeNull();expect(fetch).toHaveBeenCalledTimes(1);
});
test('A3 : preuve centrale utilisateur, affectations exactes et aucun renvoi',async()=>{
 await centralUserOperationFixture(read('scripts/v43-front/b5-boot.js'),read('services/central-user-operation-service.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function centralMarketOperationFixture(front,server,assert){
 const U='11111111-1111-4111-8111-111111111111',M='22222222-2222-4222-8222-222222222222',A='33333333-3333-4333-8333-333333333333',K='44444444-4444-4444-8444-444444444444',T='55555555-5555-4555-8555-555555555555',N='66666666-6666-4666-8666-666666666666';
 let rows=[],role='admin',market=null,assignment=null,audits=[],queries=[],writes=0;
 const mod={exports:{}};
 Function('require','module',server)(()=>({delegationError:(code,msg,status)=>Object.assign(Error(msg),{code,status}),audit:async(db,a)=>{audits.push(a);rows=[{market_id:a.marketId,assignment_id:a.assignmentId,payload_after:a.after}];}}),mod);
 const core=mod.exports,db={query:async(sql,params)=>{queries.push(sql);return {rows:sql.includes('FROM users')?[{role}]:sql.includes('FROM markets WHERE')?(market?[market]:[]):sql.includes('FROM market_operating_assignments')?(assignment?[assignment]:[]):rows};}};
 const args={actorUserId:U,actorRole:'admin',expectedActor:U,correlationId:K,marker:'market-v43',marketCode:'KM'};
 const cases=[
 ['provision',null,null,null,null,T,{market:{id:M,code:'KM',lifecycle_status:'PROVISIONING',is_active:false},assignment_id:N,central_referent_user_id:T,lead:{kind:'membership'}}],
 ['reprovision',M,A,'PROVISIONING','ENDED',T,{market:{id:M,code:'KM',lifecycle_status:'PROVISIONING',is_active:false},assignment_id:N,central_referent_user_id:T,lead:{kind:'membership'}}],
 ['timezone',M,A,'PROVISIONING','ACTIVE','Indian/Comoro',{market:{id:M,code:'KM',business_timezone:'Indian/Comoro'}}],
 ['lifecycle',M,A,'ACTIVE','ACTIVE','SUSPENDED',{after:{id:M,code:'KM',lifecycle_status:'SUSPENDED',is_active:true}}],
 ['assignment',M,A,'ACTIVE','ACTIVE','ENDED',{assignment_id:A,status:'ENDED'}],
 ['attest',M,A,'ACTIVE','ACTIVE',T,{id:N,market_id:M,carrier_id:T,evidence_ref:'PRIVATE'}],
 ['revoke',M,A,'ACTIVE','ACTIVE',T,{id:T,market_id:M,revoked_at:'date'}]
 ];
 for(const [operation,marketId,assignmentId,marketStatus,assignmentStatus,selection,result] of cases){
  rows=[];market=marketId?{id:marketId,lifecycle_status:marketStatus}:null;assignment=assignmentId?{id:assignmentId,status:assignmentStatus}:null;
  const input={...args,operation,marketId,assignmentId,marketStatus,assignmentStatus,selection};
  assert((await core.readCentralMarketOperation(db,input)).market_recovery===null,'absence not terminal '+operation);
  await core.executeCentralMarketOperation(db,input,async()=>{writes++;return result;});
  // A historical proof remains valid after a legitimate later mandate/state change.
  market={id:M,lifecycle_status:'CLOSED'};assignment={id:N,status:'ENDED'};
  const f=(await core.readCentralMarketOperation(db,input)).market_recovery;
  assert(f.state==='COMMITTED'&&f.result_market_id===M&&f.operation===operation&&!JSON.stringify(f).includes('PRIVATE'),'minimal exact '+operation);
  const count=writes;assert(Boolean(await error(()=>core.executeCentralMarketOperation(db,input,async()=>{writes++;})))&&writes===count,'duplicate blocked');
  assert(Boolean(await error(()=>core.readCentralMarketOperation(db,{...input,expectedActor:T}))),'actor refused');
 }
 rows=[];market={id:M,lifecycle_status:'ACTIVE'};assignment={id:N,status:'ACTIVE'};
 const input={...args,operation:'assignment',marketId:M,assignmentId:A,marketStatus:'ACTIVE',assignmentStatus:'ACTIVE',selection:'ENDED'};
 assert(Boolean(await error(()=>core.executeCentralMarketOperation(db,input,async()=>{throw Error('must not call writer');}))),'mandate mismatch');
 role='market_operator';assert(Boolean(await error(()=>core.readCentralMarketOperation(db,input))),'current role required');role='admin';
 assert((await core.executeCentralMarketOperation(db,{...input,marker:undefined},async()=>({legacy:true}))).legacy===true,'legacy unchanged');
 assert(audits.length===7&&audits.every(a=>a.action==='CENTRAL_MARKET_OPERATION_COMMITTED'&&a.marketId===M),'exact historical audit');
 assert(queries.some(q=>q.includes('pg_advisory_xact_lock')),'serialized correlation');
 const x=fixture(),key='km-v43-central-management:'+U;
 let mode='lost',identity=U,active=true,calls=0;
 const window={localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K}};
 const f={state:'COMMITTED',actor_id:U,correlation_id:K,operation:'assignment',market_code:'KM',market_id:M,assignment_id:A,market_status:'ACTIVE',assignment_status:'ACTIVE',selection:'ENDED',result_market_id:M,result_assignment_id:A,object_id:M};
 const fetch=async(url,o)=>{
  calls++;assert(url==='/api/admin/markets/KM/control-plane'&&!o.method&&o.headers['X-Recovery-Market-Operation']==='assignment'&&o.headers['X-Management-Assignment']===A&&o.headers['X-Recovery-Market-Selection']==='ENDED','exact GET');
  if(mode==='actor')identity=T;
  return response({market:{code:'KM'},market_recovery:mode==='absent'?null:mode==='wrong'?{...f,result_assignment_id:N}:f},mode==='denied'?403:200);
 };
 const a=front.indexOf('const centralJournal='),b=front.indexOf('let controlOpening=',a);
 const helpers=Function('window','centralIdentity','fetch',front.slice(a,b)+'\nreturn {centralWrite,recoverCentralMarket,centralMarketPreparation};')(window,async()=>identity,fetch);
 await error(()=>helpers.centralWrite(U,'assignment','KM',async(h,prepare)=>{prepare({marketOperation:'assignment',marketId:M,assignmentId:A,marketStatus:'ACTIVE',assignmentStatus:'ACTIVE',selection:'ENDED',reason:'PRIVATE'});throw Error('lost');}));
 const raw=x.storage.getItem(key);assert(raw&&!raw.includes('PRIVATE')&&JSON.parse(raw).assignmentId===A,'minimal journal');
 assert(helpers.centralMarketPreparation(raw,U,'CM')===null,'market mismatch');
 const recover=()=>helpers.recoverCentralMarket(U,'KM',()=>active,async()=>{});
 for(const m of ['absent','wrong','denied','actor']){
  mode=m;assert(Boolean(await error(recover))&&x.storage.getItem(key)===raw,'retained '+m);identity=U;
 }
 active=false;const beforeCalls=calls;assert(Boolean(await error(recover))&&calls===beforeCalls,'closed context');active=true;
 mode='committed';assert((await recover()).object_id===M&&x.storage.getItem(key)===null,'exact release');
}
test('A3 : preuve centrale marché, sept gestes et mandat préparé',async()=>{
 await centralMarketOperationFixture(read('scripts/v43-front/b5-boot.js'),read('services/central-market-operation-service.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});

async function cancelCentralFixture(front,assert){
 const U='11111111-1111-4111-8111-111111111111',T='22222222-2222-4222-8222-222222222222',K='33333333-3333-4333-8333-333333333333';
 const x=fixture(),key='km-v43-central-management:'+U;
 let mode='lost',identity=U,active=true,confirm=true,calls=0;
 const window={localStorage:x.storage,navigator:{locks:x.locks},crypto:{randomUUID:()=>K},confirm:()=>confirm};
 const fetch=async(url,o)=>{
  calls++;const input=JSON.parse(o.body);
  assert(url==='/api/market-delegation/management/recovery/cancel'&&o.method==='POST'&&o.headers['X-Delegation-Actor']===U,'explicit cancellation only');
  if(mode==='lost')throw Error('lost');
  if(mode==='actor')identity=T;
  const fact={state:'NOT_EXECUTED',actor_id:U,...input};
  return response({recovery:mode==='wrong'?{...fact,correlationId:T}:fact},mode==='denied'?403:200);
 };
 const a=front.indexOf('const centralJournal='),b=front.indexOf('let controlOpening=',a);
 const helpers=Function('window','centralIdentity','fetch',front.slice(a,b)+'\nreturn {centralWrite,cancelCentralPreparation,centralUserCancelInput};')(window,async()=>identity,fetch);
 await error(()=>helpers.centralWrite(U,'POST market-scopes',T,async(h,prepare)=>{prepare({userOperation:'grant',marketCodes:['KM'],scopeRole:'viewer'});throw Error('lost');}));
 const raw=x.storage.getItem(key);assert(JSON.parse(raw).fenceVersion==='v43-fence-1','new prepared protocol');
 const parse=raw=>helpers.centralUserCancelInput(raw,U);
 assert(parse(JSON.stringify({...JSON.parse(raw),fenceVersion:undefined}))===null,'old preparation not canceled');
 const cancel=()=>helpers.cancelCentralPreparation(U,()=>active,async()=>{},parse);
 confirm=false;assert(await cancel()===false&&calls===0&&x.storage.getItem(key)===raw,'confirmation required');confirm=true;
 for(const m of ['lost','wrong','denied','actor']){
  mode=m;assert(Boolean(await error(cancel))&&x.storage.getItem(key)===raw,'retain '+m);identity=U;
 }
 active=false;const count=calls;assert(Boolean(await error(cancel))&&calls===count,'closed context');active=true;
 mode='ok';assert(await cancel()===true&&x.storage.getItem(key)===null,'exact non-execution releases');
}
test('A3 : abandon explicite confirmé, référence exacte, refus et journal ancien conservés',async()=>{
 await cancelCentralFixture(read('scripts/v43-front/b5-boot.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});
