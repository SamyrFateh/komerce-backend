'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-delegation-service',()=>({audit:jest.fn(async()=>{}),resolveAuthorization:jest.fn()}));
const service=require('../../services/cash-custody-service');
const {audit}=require('../../services/market-delegation-service');
const actor='00000000-0000-4000-8000-000000000001',target='00000000-0000-4000-8000-000000000002',reversal='00000000-0000-4000-8000-000000000003',key='00000000-0000-4000-8000-000000000004';
const args={actorId:actor,marketId:'market',receiptId:target,lossId:target,amountKmf:'25.00',reason:'Correction motivée',operationKey:key,expectedActor:actor};
for(const [method,kind,depositRef] of [['reverseReceipt','REVERSAL','D1'],['reverseLoss','LOSS_REVERSAL',null]]){
 test(method+' première correction : audit exact et un INSERT',async()=>{
  audit.mockClear();const calls=[];
  const db={query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('pg_advisory')||sql.includes('finance_operation_closures'))return {rows:[]};if(sql.includes('FROM market_delegation_audit'))return {rows:[]};if(sql.includes('INSERT INTO'))return {rows:[{id:reversal}]};return {rows:[{id:'deposit',movement_kind:'FINAL',holder_id:'holder'}]};}};
  const out=await service[method](db,{...args,depositRef});
  expect(out.reversal_id).toBe(reversal);expect(calls.filter(x=>x.sql.includes('INSERT INTO')).length).toBe(1);
  expect(audit.mock.calls.length).toBe(1);expect(audit.mock.calls[0][1].after.reversal_operation_key).toBe(key);
  expect(audit.mock.calls[0][1].after.reversal_request.amount_kmf).toBe('25.00');
 });
 test(method+' reprise prouvée : aucun nouvel INSERT ni audit',async()=>{
  audit.mockClear();const calls=[];const proof={reversal_id:reversal,target_id:target,kind,actor_id:actor,deposit_ref:depositRef,amount_kmf:'25.00',reason:args.reason};
  const db={query:async(sql)=>{calls.push(sql);return {rows:sql.includes('pg_advisory')?[]:sql.includes('FROM market_delegation_audit')?[{same_request:true,reversal_id:reversal}]:[proof]};}};
  expect((await service[method](db,{...args,depositRef})).reversal_id).toBe(reversal);
  expect(calls.length).toBe(3);expect(audit.mock.calls.length).toBe(0);
  proof.reason='Autre motif';
  let err;try{await service[method](db,{...args,depositRef});}catch(e){err=e;}
  expect(err.code).toBe('custody_operation_proof_mismatch');
 });
 test(method+' conflits et acteur changé : refus avant écriture',async()=>{
  let calls=0;const db={query:async(sql)=>{calls++;return {rows:sql.includes('pg_advisory')?[]:[{same_request:false,reversal_id:reversal}]};}};
  for(const [change,code] of [[{expectedActor:'other'},'custody_actor_changed'],[{amountKmf:'25.001'},'custody_reversal_payload_invalid'],[{},'custody_operation_conflict']]){
   let err;try{await service[method](db,{...args,depositRef,...change});}catch(e){err=e;}
   expect(err.code).toBe(code);
  }
  expect(calls).toBe(2);
 });
}
