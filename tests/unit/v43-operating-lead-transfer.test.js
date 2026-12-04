'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockState={},mockWrites=[];
const mockId=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
const mockActor=mockId(1),mockAssignment=mockId(2),mockFrom=mockId(3),mockTo=mockId(4),mockMarket=mockId(5),mockKey=mockId(6),mockOldUser=mockId(7),mockNewUser=mockId(8);
jest.mock('../../services/market-delegation-service',()=>({
 resolveActiveAssignmentByMarketCode:async()=>({assignment_id:mockAssignment,market_id:mockMarket}),
 activeMembershipCapabilities:async()=>mockState.missingCap?['team.read']:['team.read','team.grant'],
 replaceOperatingLeadMembership:async(db,input)=>{
  mockWrites.push(['replace',input]);const fact={assignment_id:input.assignmentId,from_membership_id:input.fromMembershipId,to_membership_id:input.toMembershipId,from_user_id:mockOldUser,to_user_id:mockNewUser,reason:input.reason,handover_reference:input.handoverReference,correlation_id:input.correlationId};
  mockState.prior=fact;return fact;
 }
}));
jest.mock('../../services/market-operator-provisioning',()=>({targetCapabilitiesForScope:async()=>['team.read','team.grant']}));
jest.mock('../../services/market-scope-projector',()=>({projectAssignment:async(db,id)=>{mockWrites.push(['project',id]);}}));
jest.mock('../../services/market-control-plane',()=>({getExitReadiness:async()=>({assignment:{id:mockAssignment},ready_to_end:!mockState.exitBlocked})}));
const svc=require('../../services/market-provisioning-service');
const args={marketCode:'KM',actorRole:'admin',actorUserId:mockActor,expectedActor:mockActor,correlationId:mockKey,body:{assignment_id:mockAssignment,from_membership_id:mockFrom,to_membership_id:mockTo,reason:'Passation',handover_reference:'REM-1',handover_confirmed:true}};
function reset(){for(const k of Object.keys(mockState))delete mockState[k];mockWrites.length=0;mockState.calls=[];}
const db={query:async(sql,params)=>{
 mockState.calls.push({sql,params});
 if(sql.includes('FROM dashboard_global_access_grants'))return {rows:mockState.noGrant?[]:[{}]};
 if(sql.includes('FROM market_operating_assignments'))return {rows:mockState.stale?[]:[{id:mockAssignment}]};
 if(sql.includes('FROM market_delegation_audit'))return {rows:mockState.prior?[{payload_after:mockState.prior}]:[]};
 if(sql.includes('FROM assignment_memberships'))return {rows:[
  {membership_id:mockFrom,user_id:mockOldUser,role:'market_operator',is_operating_lead:!mockState.noLead,full_name:'Sortant',unexpired:true,account_activation_required:false},
  {membership_id:mockTo,user_id:mockNewUser,role:mockState.wrongRole?'agent_relais':'market_operator',is_operating_lead:false,full_name:'Successeur',unexpired:true,account_activation_required:!!mockState.pending},
 ]};
 if(sql.includes('SELECT NOT EXISTS'))return {rows:[{valid:!mockState.badLimit}]};
 if(sql.includes('FROM membership_capabilities')||sql.includes('FROM assignment_capability_ceiling'))return {rows:[]};
 throw Error('unexpected '+sql);
}};
async function code(fn){try{await fn();return null;}catch(e){return e.code;}}
test('remplacement : même mandat, même préparation et pas de seconde mutation au rejeu',async()=>{
 reset();
 const options=await svc.leadTransferOptions(db,args);
 expect(options.outgoing.membership_id).toBe(mockFrom);expect(options.candidates.map(c=>c.membership_id)).toEqual([mockTo]);
 const a=await svc.replaceOperatingLead(db,args);
 expect(a.assignment_id).toBe(mockAssignment);expect(a.from_membership_id).toBe(mockFrom);expect(a.to_membership_id).toBe(mockTo);expect(a.replayed).toBe(false);
 expect(mockWrites.map(w=>w[0])).toEqual(['replace','project']);expect(mockWrites[1][1]).toBe(mockAssignment);
 expect((await svc.replaceOperatingLead(db,args)).replayed).toBe(true);expect(mockWrites.length).toBe(2);
 expect(await code(()=>svc.replaceOperatingLead(db,{...args,body:{...args.body,reason:'Autre'}}))).toBe('LEAD_TRANSFER_CONFLICT');
 expect(mockWrites.length).toBe(2);
});
test('refus avant écriture du transfert : rôle, identité, grant, mandat, titulaire, candidat et remise',async()=>{
 for(const [delta,state,expected] of [
  [{actorRole:'market_operator'},{},'LEAD_TRANSFER_ADMIN_ONLY'],
  [{expectedActor:mockTo},{},'LEAD_TRANSFER_PREPARATION'],
  [{body:{...args.body,handover_confirmed:false}},{},'LEAD_TRANSFER_PREPARATION'],
  [{body:{...args.body,assignment_id:mockMarket}},{},'LEAD_TRANSFER_STALE'],
  [{},{noGrant:true},'LEAD_TRANSFER_GLOBAL_REQUIRED'],
  [{},{stale:true},'LEAD_TRANSFER_STALE'],
  [{},{noLead:true},'LEAD_TRANSFER_CURRENT_REQUIRED'],
  [{},{wrongRole:true},'LEAD_TRANSFER_STALE'],
  [{},{pending:true},'LEAD_TRANSFER_STALE'],
  [{},{missingCap:true},'LEAD_TRANSFER_STALE'],
  [{},{badLimit:true},'LEAD_TRANSFER_STALE'],
  [{},{exitBlocked:true},'LEAD_TRANSFER_EXIT_BLOCKED'],
 ]){
  reset();Object.assign(mockState,state);expect(await code(()=>svc.replaceOperatingLead(db,{...args,...delta}))).toBe(expected);expect(mockWrites.length).toBe(0);
 }
});
