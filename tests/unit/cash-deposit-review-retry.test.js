'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({getClient:jest.fn()}));
jest.mock('../../services/cash-deposit-service',()=>({CashDepositError:class extends Error{},verifyDeposit:jest.fn(),disputeDeposit:jest.fn()}));
jest.mock('../../services/cash-custody-service',()=>({}));
jest.mock('../../services/market-delegation-service',()=>({audit:jest.fn(async()=>{})}));
const db=require('../../db'),deposit=require('../../services/cash-deposit-service'),{audit}=require('../../services/market-delegation-service'),service=require('../../services/finance-accounting-workspace');
const actor={id:'00000000-0000-4000-8000-000000000001'},market={id:'00000000-0000-4000-8000-000000000002',code:'KM'},key='00000000-0000-4000-8000-000000000003',ref='KDP-000001';
const recovery={key,actor:actor.id},original={id:'deposit',deposit_ref:ref,agent_id:'another',status:'pending',amount_kmf:'100.00',notes:null},date='2026-12-03T10:00:00.000Z';
function fixture(rows=[],old=original){
 const calls=[],client={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('FROM market_delegation_audit')?rows:sql.includes('FROM cash_deposits cd')?[old]:[]};},release:()=>{}};
 db.getClient.mockResolvedValue(client);audit.mockClear();deposit.verifyDeposit.mockClear();deposit.disputeDeposit.mockClear();return {calls,client};
}
for(const c of [{method:'verifyDeposit',target:'verified',body:{},note:null,action:'CASH_DEPOSIT_VERIFIED'},{method:'disputeDeposit',target:'disputed',body:{reason:'Motif réel'},note:'Motif réel',action:'CASH_DEPOSIT_DISPUTED'}]){
 const request={actor:actor.id,market:market.id,deposit_ref:ref,target:c.target,note:c.note};
 const result={deposit_ref:ref,status:c.target,verified_at:date};
 test(c.method+' : écriture et audit unique dans la transaction',async()=>{
  const x=fixture();deposit[c.method].mockResolvedValue({...original,status:c.target,verified_at:new Date(date)});
  expect(await service[c.method](ref,c.body,market,actor,recovery)).toEqual(result);
  expect(x.calls[0].sql).toBe('BEGIN');expect(x.calls[1].sql).toBe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  expect(deposit[c.method].mock.calls.length).toBe(1);expect(audit.mock.calls.length).toBe(1);
  expect(audit.mock.calls[0][1].after.review_request).toEqual(request);expect(audit.mock.calls[0][1].after.review_result).toEqual(result);
  expect(x.calls[x.calls.length-1].sql).toBe('COMMIT');
 });
 test(c.method+' : rejeu historique exact sans nouvelle mutation',async()=>{
  const row={request,result,same_scope:true,same_request:true,action:c.action,audited_ref:ref,audited_status:c.target,previous_status:'pending',audited_note:c.note,deposit_ref:ref,agent_id:'another',movement_kind:'LEGACY',current_market:market.id};
  const x=fixture([row],{...original,status:'verified'});
  expect(await service[c.method](ref,c.body,market,actor,recovery)).toEqual(result);
  expect(deposit[c.method].mock.calls.length).toBe(0);expect(audit.mock.calls.length).toBe(0);
  expect(await service.reviewOperationProof(x.client,{actorId:actor.id,marketId:market.id,operationKey:key})).toEqual({request,result});
  row.same_request=false;let e;try{await service[c.method](ref,c.body,market,actor,recovery);}catch(err){e=err;}expect(e.code).toBe('deposit_review_operation_conflict');
  expect(deposit[c.method].mock.calls.length).toBe(0);
 });
}
test('acteur changé, auto-revue et transition interdite restent refusés',async()=>{
 let e;fixture();try{await service.verifyDeposit(ref,{},market,actor,{...recovery,actor:'other'});}catch(err){e=err;}expect(e.code).toBe('deposit_review_actor_changed');
 fixture([],{...original,agent_id:actor.id});try{await service.verifyDeposit(ref,{},market,actor,recovery);}catch(err){e=err;}expect(e.code).toBe('deposit_self_review_forbidden');
 fixture([],{...original,status:'verified'});try{await service.disputeDeposit(ref,{reason:'Motif réel'},market,actor,recovery);}catch(err){e=err;}expect(e.code).toBe('deposit_transition_forbidden');
 expect(deposit.disputeDeposit.mock.calls.length).toBe(0);expect(audit.mock.calls.length).toBe(0);
});
