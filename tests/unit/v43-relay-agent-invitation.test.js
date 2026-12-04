'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockActor='11111111-1111-4111-8111-111111111111',mockAssignment='22222222-2222-4222-8222-222222222222',mockRelay='33333333-3333-4333-8333-333333333333',mockUser='44444444-4444-4444-8444-444444444444',mockMember='55555555-5555-4555-8555-555555555555',mockKey='66666666-6666-4666-8666-666666666666',mockMarket='77777777-7777-4777-8777-777777777777';
const actor=mockActor,assignment=mockAssignment,relay=mockRelay,user=mockUser,member=mockMember,key=mockKey,market=mockMarket;
const args={marketCode:'KM',relaisId:relay,actorUserId:actor,actorRole:'market_operator',expectedActor:actor,expectedAssignment:assignment,correlationId:key,body:{full_name:'Agent Test',email:'agent@example.invalid',phone:null}};
const mockState={};const mockWrites=[];
jest.mock('../../services/market-delegation-service',()=>({
 resolveActiveAssignmentByMarketCode:async()=>({market_id:mockMarket,assignment_id:mockAssignment,market_code:'KM',lifecycle_status:'ACTIVE',currency:'KMF'}),
 resolveAuthorization:async(db,{requiredCapability})=>{
  if(mockState.denied===requiredCapability)throw Object.assign(Error('denied'),{code:'MARKET_CAPABILITY_REQUIRED',status:403});
  return {assignment_id:mockAssignment,membership_id:mockMember};
 },
 assertGrantAllowed:async()=>{if(mockState.ceilingDenied)throw Object.assign(Error('denied'),{code:'MARKET_DELEGATION_CAPABILITY_ABOVE_CEILING'});},
 addMembership:async(db,input)=>{mockWrites.push(['membership',input]);return {id:mockMember};},
 audit:async(db,input)=>{mockWrites.push(['audit',input]);mockState.prior=input.after;},
}));
jest.mock('../../services/user-mutation-service',()=>({
 createAdminUser:async(db,input)=>{mockWrites.push(['user',input]);return {rows:[{id:mockUser}]};},
 assignAgentRelais:async(db,input)=>{mockWrites.push(['relay',input]);return {status:'assigned'};},
 markUserPendingActivation:async(db,id)=>{mockWrites.push(['pending',id]);},
}));
jest.mock('../../services/credential-action-store',()=>({createActionToken:async(db,input)=>{mockWrites.push(['token',input]);return {token:'internal-token'};}}));
jest.mock('bcryptjs',()=>({hash:async()=> 'hashed'}));
const network=require('../../services/market-delegation-network-service');
function reset(){for(const k of Object.keys(mockState))delete mockState[k];mockWrites.length=0;mockState.calls=[];}
const db={query:async(sql,params)=>{
 mockState.calls.push({sql,params});
 if(sql.includes('FROM dashboard_global_access_grants'))return {rows:mockState.noGlobal?[]:[{}]};
 if(sql.includes('FROM market_operating_assignments'))return {rows:[{id:assignment}]};
 if(sql.includes('FROM assignment_memberships'))return {rows:[{id:member}]};
 if(sql.includes('FROM membership_capabilities')||sql.includes('FROM assignment_capability_ceiling'))return {rows:[]};
 if(sql.includes('FROM market_delegation_audit'))return {rows:mockState.prior?[{payload_after:mockState.prior}]:[]};
 if(sql.includes('FROM relais'))return {rows:mockState.foreignRelay?[]:[{id:relay}]};
 if(sql.includes('FROM users'))return {rows:mockState.duplicate?[{id:user}]:[]};
 throw Error('unexpected '+sql);
}};
async function code(fn){try{await fn();return null;}catch(e){return e.code;}}
test('invitation agent : profil fixe, rattachement, activation, audit et rejeu sans effet',async()=>{
 reset();
 const first=await network.inviteRelayAgent(db,args);
 expect(first.fact.role).toBe('agent_relais');expect(first.fact.relais_id).toBe(relay);
 expect(first.fact.assignment_id).toBe(assignment);expect(first.fact.correlation_id).toBe(key);
 expect(mockWrites.map(x=>x[0])).toEqual(['user','membership','relay','pending','token','audit']);
 expect(mockWrites[0][1].role).toBe('agent_relais');
 expect(mockWrites[1][1].capabilities).toEqual(['execution.parcel.receive','execution.parcel.collect']);
 expect(mockWrites[1][1].actorIsCentral).toBe(false);
 expect(JSON.stringify(mockWrites[5][1]).includes('internal-token')).toBe(false);
 expect(JSON.stringify(mockWrites[5][1]).includes(args.body.email)).toBe(false);
 const second=await network.inviteRelayAgent(db,args);
 expect(second.replayed).toBe(true);expect(second.fact).toEqual(first.fact);expect(second.token).toBe(undefined);
 expect(mockWrites.length).toBe(6);
 expect(await code(()=>network.inviteRelayAgent(db,{...args,body:{...args.body,full_name:'Autre'}}))).toBe('RELAY_INVITE_CONFLICT');
 expect(mockWrites.length).toBe(6);
});
test('refus avant création : rôle, acteur, mandat, élévation de rôle, droits, plafond, relais et doublon',async()=>{
 for(const [delta,state,expected] of [
  [{actorRole:'agent_hub'}, {},'RELAY_INVITE_ROLE'],
  [{expectedActor:user},{},'RELAY_INVITE_PREPARATION'],
  [{expectedAssignment:member},{},'RELAY_INVITE_ASSIGNMENT'],
  [{body:{...args.body,role:'admin'}},{},'RELAY_INVITE_INPUT'],
  [{body:{...args.body,market_id:market}},{},'RELAY_INVITE_INPUT'],
  [{},{denied:'network.update'},'MARKET_CAPABILITY_REQUIRED'],
  [{},{denied:'team.grant'},'MARKET_CAPABILITY_REQUIRED'],
  [{},{ceilingDenied:true},'RELAY_INVITE_CAPABILITIES'],
  [{},{foreignRelay:true},'NETWORK_RELAIS_NOT_FOUND'],
  [{},{duplicate:true},'RELAY_INVITE_DUPLICATE'],
  [{actorRole:'admin'},{noGlobal:true},'RELAY_INVITE_GLOBAL_REQUIRED'],
 ]){
  reset();Object.assign(mockState,state);
  expect(await code(()=>network.inviteRelayAgent(db,{...args,...delta}))).toBe(expected);expect(mockWrites.length).toBe(0);
 }
});
test('admin avec grant : même profil minimal, aucun droit client fourni',async()=>{
 reset();const result=await network.inviteRelayAgent(db,{...args,actorRole:'admin'});
 expect(result.fact.role).toBe('agent_relais');expect(mockWrites[1][1].actorIsCentral).toBe(true);
 expect(await network.canInviteRelayAgent(db,{marketCode:'KM',actorRole:'agent_hub',actorUserId:actor})).toBe(false);
});
