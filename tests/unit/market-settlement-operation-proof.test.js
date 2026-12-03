'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const service=require('../../services/market-settlement-service');
const actor='actor',market='market',assignment='assignment',operationKey='key-0000000000000001';
const args={marketId:market,actorUserId:actor,action:'PAID',operationKey};
const row={id:'settlement',market_id:market,assignment_id:assignment,paid_by:actor,status:'PAID',operation_request:{actor,market,assignment,action:'PAID',settlement:'settlement',content:{payment_reference:'BANK'}}};
test('preuve limitée à acteur, marché, acte et clé ; affectation historique centrale',async()=>{
 const calls=[];const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:[row]};}};
 const p=await service.readOperationProof(db,args);expect(p.operation_key).toBe(operationKey);expect(p.settlement.paid_by).toBe(actor);expect(p.request).toEqual(row.operation_request);
 expect(calls[0].params).toEqual([market,actor,null,'PAID',operationKey]);
 expect(calls[0].sql.includes('e.actor_user_id=$2::uuid')).toBe(true);
 expect(calls[0].sql.includes('s.assignment_id=$3::uuid')).toBe(true);
});
test('refus incohérence acteur et affectation, absence non inventée',async()=>{
 let err;try{await service.readOperationProof({query:async()=>({rows:[{...row,paid_by:'other'}]})},args);}catch(e){err=e;}expect(err.code).toBe('SETTLEMENT_PROOF_CONFLICT');
 try{await service.readOperationProof({query:async()=>({rows:[row]})},{...args,assignmentId:'new'});}catch(e){err=e;}expect(err.code).toBe('SETTLEMENT_PROOF_CONFLICT');
 expect(await service.readOperationProof({query:async()=>({rows:[]})},args)).toBe(null);
});
