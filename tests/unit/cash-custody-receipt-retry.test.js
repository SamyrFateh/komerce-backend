'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-delegation-service',()=>({audit:jest.fn(async()=>{}),resolveAuthorization:jest.fn()}));
const service=require('../../services/cash-custody-service');
const {audit}=require('../../services/market-delegation-service');
const actor='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002',key='00000000-0000-4000-8000-000000000003',market='00000000-0000-4000-8000-000000000004';
const base={actorId:actor,marketId:market,depositRef:'D1',operationKey:key,expectedActor:actor};
const cases=[
 {method:'recordReceipt',type:'receipt',args:{outcome:'received',receivedAmount:50,proofRef:'TX1'},request:{outcome:'received',received_amount:50,proof_ref:'TX1',proof_url:null,reason:null},kind:'RECEIVED',action:'CASH_TRANSFER_RECEIVED',result:{deposit_ref:'D1',state:'TO_CONTROL',receipt_id:id,received_kmf:50,received_currency:'KMF',discrepancy_kmf:50},fact:{amount_kmf:'50.00',received_amount:'50.00',received_currency:'KMF',proof_ref:'TX1',proof_url:null,reason:null}},
 {method:'recordReceipt',type:'receipt',args:{outcome:'refused',reason:'Refus motivé'},request:{outcome:'refused',received_amount:null,proof_ref:null,proof_url:null,reason:'Refus motivé'},kind:'REFUSED',action:'CASH_TRANSFER_REFUSED',result:{deposit_ref:'D1',state:'REFUSED',receipt_id:id},fact:{amount_kmf:'0.00',reason:'Refus motivé'}},
 {method:'recordControl',type:'control',args:{controlledKmf:50},request:{controlled_kmf:50,reason:null},kind:'CONTROL',action:'CASH_FINAL_CONTROLLED',result:{deposit_ref:'D1',state:'CLOSED',control_id:id,controlled_kmf:50},fact:{amount_kmf:'50.00',reason:null}},
 {method:'recordControl',type:'control',args:{controlledKmf:0,reason:'Écart constaté'},request:{controlled_kmf:0,reason:'Écart constaté'},kind:'CONTROL',action:'CASH_FINAL_CONTROLLED',result:{deposit_ref:'D1',state:'CONTROL_REJECTED',control_id:id,controlled_kmf:0},fact:{amount_kmf:'0.00',reason:'Écart constaté'}}
];
for(const c of cases){
 const request={actor,market,type:c.type,deposit_ref:'D1',...c.request};
 test(c.result.state+' : insertion unique et preuve atomique',async()=>{
  audit.mockClear();const calls=[];
  const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('pg_advisory')||sql.includes('FROM market_delegation_audit')||sql.includes('finance_operation_closures')?[]:sql.includes('INSERT INTO cash_custody_receipts')?[{id,...c.fact}]:sql.includes(' AS net')?[{net:50}]:[{id:'deposit',movement_kind:'FINAL',amount_kmf:'100.00'}]};}};
  const out=await service[c.method](db,{...base,...c.args});
  expect(out).toEqual(c.result);expect(calls.filter(x=>x.sql.includes('INSERT INTO cash_custody_receipts')).length).toBe(1);
  expect(audit.mock.calls.length).toBe(1);const after=audit.mock.calls[0][1].after;
  expect(after.receipt_operation_key).toBe(key);expect(after.receipt_request).toEqual(request);expect(after.receipt_result).toEqual(c.result);
 });
 test(c.result.state+' : rejeu exact même après évolution de la garde',async()=>{
  audit.mockClear();const calls=[];
  const row={request,result:c.result,same_scope:true,same_request:true,action:c.action,kind:c.kind,receipt_id:id,actor_id:actor,deposit_ref:'D1',announced_kmf:'100.00',movement_kind:'FINAL',...c.fact};
  const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('pg_advisory')?[]:[row]};}};
  expect(await service[c.method](db,{...base,...c.args})).toEqual(c.result);
  expect(calls.length).toBe(2);expect(audit.mock.calls.length).toBe(0);
  expect(await service.receiptOperationProof(db,{actorId:actor,marketId:market,operationKey:key,type:c.type})).toEqual({request,result:c.result});
  row.same_request=false;let error;try{await service[c.method](db,{...base,...c.args});}catch(e){error=e;}
  expect(error.code).toBe('custody_receipt_operation_conflict');
  row.same_request=true;row.actor_id='other';try{await service[c.method](db,{...base,...c.args});}catch(e){error=e;}
  expect(error.code).toBe('custody_receipt_operation_conflict');
 });
}
test('acteur changé et montant non exact : refus avant toute requête',async()=>{
 let calls=0;const db={query:async()=>{calls++;return {rows:[]};}};
 for(const [args,code] of [[{...base,expectedActor:'other',outcome:'refused'},'custody_actor_changed'],[{...base,outcome:'received',receivedAmount:1.001},'custody_receipt_payload_invalid']]){
  let e;try{await service.recordReceipt(db,args);}catch(err){e=err;}expect(e.code).toBe(code);
 }
 expect(calls).toBe(0);
});

test('aucune preuve ou montant ignoré dans un refus à clé ; preuve de réception incohérente refusée',async()=>{
 let calls=0;const db={query:async()=>{calls++;return {rows:[]};}};
 let err;try{await service.recordReceipt(db,{...base,outcome:'refused',reason:'Refus',receivedAmount:10});}catch(e){err=e;}
 expect(err.code).toBe('custody_receipt_payload_invalid');expect(calls).toBe(0);
 const c=cases[0],row={request:{actor,market,type:'receipt',deposit_ref:'D1',...c.request},result:{...c.result,discrepancy_kmf:0},same_scope:true,same_request:true,action:c.action,kind:c.kind,receipt_id:id,actor_id:actor,deposit_ref:'D1',announced_kmf:'100.00',movement_kind:'FINAL',...c.fact};
 try{await service.receiptOperationProof({query:async()=>({rows:[row]})},{actorId:actor,marketId:market,operationKey:key,type:'receipt'});}catch(e){err=e;}
 expect(err.code).toBe('custody_receipt_operation_conflict');
});
