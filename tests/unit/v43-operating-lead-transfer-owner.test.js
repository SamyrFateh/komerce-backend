'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const svc=require('../../services/market-delegation-service');
const from='33333333-3333-4333-8333-333333333333',to='44444444-4444-4444-8444-444444444444',assignment='22222222-2222-4222-8222-222222222222',actor='11111111-1111-4111-8111-111111111111',market='55555555-5555-4555-8555-555555555555';
const args={assignmentId:assignment,marketId:market,fromMembershipId:from,toMembershipId:to,actorUserId:actor,correlationId:'66666666-6666-4666-8666-666666666666',reason:'Passation',handoverReference:'REM-1'};
function fixture(stale=false){
 const writes=[];
 const db={query:async(sql,params)=>{
  if(sql.includes('id=ANY'))return {rows:stale?[]:[{id:from,user_id:'old',is_operating_lead:true},{id:to,user_id:'new',is_operating_lead:false}]};
  if(sql.includes("status='ACTIVE'")&&sql.includes('LIMIT 1 FOR UPDATE')&&sql.startsWith('SELECT'))return {rows:[{id:from,assignment_id:assignment,user_id:'old'}]};
  if(sql.includes('FROM membership_capabilities')&&sql.startsWith('SELECT'))return {rows:[{capability:'team.grant'}]};
  if(sql.includes('AS has_other_grantor'))return {rows:[{has_other_grantor:true}]};
  if(sql.includes("SET status='REVOKED'")){writes.push(['revoke',params]);return {rows:[{id:from,assignment_id:assignment}]};}
  if(sql.includes('UPDATE membership_capabilities')){writes.push(['caps',params]);return {rows:[]};}
  if(sql.includes('SET is_operating_lead=TRUE')){writes.push(['lead',params]);return {rows:[{id:to,user_id:'new'}]};}
  if(sql.includes('INSERT INTO market_delegation_audit')){writes.push(['audit',params]);return {rows:[]};}
  throw Error('unexpected '+sql);
 }};
 return {db,writes};
}
test('owner : révocation du seul sortant puis désignation du successeur, audit exact',async()=>{
 const x=fixture();const result=await svc.replaceOperatingLeadMembership(x.db,args);
 expect(result.from_membership_id).toBe(from);expect(result.to_membership_id).toBe(to);
 expect(x.writes.map(w=>w[0])).toEqual(['revoke','caps','audit','lead','audit']);
 expect(x.writes[0][1][0]).toBe(from);expect(x.writes[1][1][0]).toBe(from);
 expect(x.writes[3][1]).toEqual([to,assignment]);expect(x.writes[4][1][4]).toBe('OPERATING_LEAD_REPLACED');
 expect(JSON.parse(x.writes[4][1][6]).handover_reference).toBe('REM-1');
});
test('owner : titulaire divergent n’écrit rien',async()=>{
 const x=fixture(true);let code;try{await svc.replaceOperatingLeadMembership(x.db,args);}catch(e){code=e.code;}
 expect(code).toBe('LEAD_TRANSFER_STALE');expect(x.writes.length).toBe(0);
});
