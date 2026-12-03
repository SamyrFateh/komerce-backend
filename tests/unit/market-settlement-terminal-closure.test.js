'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const service=require('../../services/market-settlement-service');
const actor='00000000-0000-4000-8000-000000000001',market='00000000-0000-4000-8000-000000000002',assignment='00000000-0000-4000-8000-000000000003',id='00000000-0000-4000-8000-000000000004',key='00000000-0000-4000-8000-000000000005';
const snapshot={market_id:market,assignment_id:assignment,currency:'KMF'};
const content={amount:'125',source_reference:null,period_start:null,period_end:null,attestation_note:null};
const args={marketId:market,assignmentId:assignment,actorUserId:actor,action:'READY',operationKey:key,expectedContext:actor+':'+assignment,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',currency:'KMF',settlement_id:null,content}};
function fixture(){
 const calls=[];let terminal=null,fact=false;
 const db={query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('JOIN market_operating_assignments'))return {rows:[snapshot]};
  if(sql.includes('pg_advisory'))return {rows:[]};
  if(sql.includes('FROM market_settlement_events'))return {rows:fact?[{same_request:true,id,market_id:market,assignment_id:assignment,status:'READY'}]:[]};
  if(sql.startsWith('SELECT')&&sql.includes('finance_operation_closures'))return {rows:terminal?[{...terminal,same_request:params.length===3&&JSON.stringify(terminal.request)===params[2]}]:[]};
  if(sql.startsWith('INSERT INTO finance_operation_closures')){
   terminal={namespace:params[0],operation_key:params[1],actor_id:params[2],market_id:params[3],assignment_id:params[4],action:params[5],request:JSON.parse(params[6]),closed_at:'2026-12-04T00:00:00Z'};return {rows:[terminal]};
  }
  if(sql.includes('FROM market_settlements'))return {rows:[{id,market_id:market,assignment_id:assignment,currency:'KMF',status:'REQUESTED'}]};
  if(sql.includes('INSERT INTO market_settlements')||sql.includes('UPDATE market_settlements'))throw Error('unexpected money writer');
  return {rows:[]};
 }};
 return {db,calls,setFact:()=>{fact=true;}};
}
async function errorCode(fn){try{await fn();return null;}catch(e){return e.code;}}
test('close READY persists once, exact repeat returns same proof, late writer cannot insert',async()=>{
 const x=fixture();const p=await service.closeOperation(x.db,args);
 expect(p.status).toBe('CLOSED_NOT_EXECUTED');expect(p.actor_id).toBe(actor);expect(p.request.amount).toBe('125');
 expect(x.calls[1].params).toEqual(['market-settlement-ready:'+key]);
 expect(await service.closeOperation(x.db,args)).toEqual(p);
 expect(x.calls.filter(c=>c.sql.startsWith('INSERT INTO finance_operation_closures')).length).toBe(1);
 expect(await errorCode(()=>service.createReadySettlement(x.db,{marketId:market,assignmentId:assignment,actorUserId:actor,amount:'125',idempotencyKey:key,expectedContext:args.expectedContext}))).toBe('SETTLEMENT_OPERATION_CLOSED');
 expect(await errorCode(()=>service.closeOperation(x.db,{...args,body:{...args.body,content:{...content,amount:'126'}}}))).toBe('SETTLEMENT_IDEMPOTENCY_CONFLICT');
});
test('existing fact wins, no terminal insert; changed context or invalid acknowledgement rejected',async()=>{
 const x=fixture();x.setFact();
 expect(await errorCode(()=>service.closeOperation(x.db,args))).toBe('SETTLEMENT_OPERATION_HAS_FACT');
 expect(x.calls.some(c=>c.sql.startsWith('INSERT INTO finance_operation_closures'))).toBe(false);
 expect(await errorCode(()=>service.closeOperation(x.db,{...args,expectedContext:'other:'+assignment}))).toBe('SETTLEMENT_CONTEXT_CHANGED');
 expect(await errorCode(()=>service.closeOperation(x.db,{...args,body:{...args.body,acknowledgement:'no'}}))).toBe('SETTLEMENT_CLOSURE_INVALID');
});
test('PAID terminal uses the transition key lock; late markPaid cannot update',async()=>{
 const x=fixture();const p=await service.closeOperation(x.db,{...args,action:'PAID',body:{...args.body,settlement_id:id,content:{payment_reference:'BANK'}}});
 expect(p.action).toBe('PAID');expect(p.request.settlement).toBe(id);
 expect(x.calls[1].params).toEqual(['market-settlement-transition:'+key]);
 expect(await errorCode(()=>service.markPaid(x.db,{settlementId:id,actorUserId:actor,paymentReference:'BANK',idempotencyKey:key,expectedContext:args.expectedContext}))).toBe('SETTLEMENT_OPERATION_CLOSED');
});
