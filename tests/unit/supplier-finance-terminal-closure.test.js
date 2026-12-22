'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const service=require('../../services/supplier-payment-settlement-service');
const {supplierRecovery}=require('../../public/dashboards/canonical/js/finance-journal-workspace');
const actor='22222222-2222-4222-8222-222222222222',payment='11111111-1111-4111-8111-111111111111',key='finance-ui:op:55555555-5555-4555-8555-555555555555';
const body={kind:'payment',currency:'USD',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2.00',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1',idempotency_key:key};
const input={acknowledgement:'EXTERNAL_ACTION_RECONCILED',content:body};
function fixture(){
 let terminal=null,fact=false;const calls=[];
 const db={query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql==='SELECT pg_advisory_xact_lock(hashtextextended($1, 0))'){
   expect(params).toEqual([JSON.stringify([null,'finance_payment',payment])]);return {rows:[]};
  }
  if(sql.startsWith('SELECT actor_id,session_token FROM hub_task_leases')&&sql.endsWith('FOR UPDATE')){
   expect(params).toEqual([null,'finance_payment',payment]);return {rows:[]};
  }
  if(sql.includes('FOR UPDATE'))return {rows:[{id:payment,currency:'USD'}]};
  if(sql.includes('AS authorized'))return {rows:[{authorized:true,same_actor:false,reconciliation_status:'matched'}]};
  if(sql.includes('FROM supplier_payment_settlements'))return {rows:fact?[{id:'fact'}]:[]};
  if(sql.startsWith('SELECT')&&sql.includes('finance_operation_closures'))return {rows:terminal?[{...terminal,same_request:params.length===2&&JSON.stringify(terminal.request)===params[1]}]:[]};
  if(sql.startsWith('INSERT INTO finance_operation_closures')){terminal={actor_id:params[1],request:JSON.parse(params[2]),closed_at:'2026-12-04T00:00:00Z'};return {rows:[terminal]};}
  throw Error('unexpected '+sql);
 }};
 return {db,calls,fact:()=>{fact=true;}};
}
async function code(fn){try{await fn();return null;}catch(e){return e.code;}}
test('supplier : same payment lock, terminal exact and late write blocked',async()=>{
 const x=fixture();const p=await service.closeFinanceOperation(x.db,payment,input,actor,actor);
 expect(p.terminal.status).toBe('CLOSED_NOT_EXECUTED');expect(p.terminal.operation_key).toBe(key);
 expect(x.calls[0].sql.includes('FOR UPDATE')).toBe(true);
 expect(await service.closeFinanceOperation(x.db,payment,input,actor,actor)).toEqual(p);
 expect(x.calls.filter(c=>c.sql.startsWith('INSERT INTO finance_operation_closures')).length).toBe(1);
 expect(await code(()=>service.recordSettlement(x.db,payment,body,actor,{requireB4:true,expectedActor:actor}))).toBe('FINANCE_SETTLEMENT_OPERATION_CLOSED');
 expect(await code(()=>service.closeFinanceOperation(x.db,payment,{...input,content:{...body,amount_currency:'13'}},actor,actor))).toBe('SETTLEMENT_IDEMPOTENCY_CONFLICT');
 expect(await code(()=>service.closeFinanceOperation(x.db,payment,input,actor,'other'))).toBe('FINANCE_SETTLEMENT_ACTOR_CHANGED');
});
test('existing fact wins and no terminal inserted',async()=>{
 const x=fixture();x.fact();expect(await code(()=>service.closeFinanceOperation(x.db,payment,input,actor,actor))).toBe('FINANCE_SETTLEMENT_OPERATION_HAS_FACT');
 expect(x.calls.some(c=>c.sql.startsWith('INSERT INTO finance_operation_closures'))).toBe(false);
});
test('client keeps preparation on lost or divergent closure, exact terminal releases only after re-read',async()=>{
 const x=fixture(),terminal=await service.closeFinanceOperation(x.db,payment,input,actor,actor);
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 let attempt=0,reads=0;
 const r=supplierRecovery({storage,locks:{request:async(k,o,fn)=>fn()},actor,request:async(url,b,headers)=>{
  expect(url.endsWith('/finance-settlements/close')).toBe(true);expect(b).toEqual(input);expect(headers['X-Finance-Actor']).toBe(actor);
  if(++attempt===1)throw Error('lost');
  if(attempt===2)return {terminal:{...terminal.terminal,actor_id:'other'}};
  return terminal;
 }});
 const p=r.create(payment,body);
 for(let i=0;i<2;i++){let err;try{await r.close(p,async()=>{},async()=>{reads++;});}catch(e){err=e;}expect(!!err).toBe(true);expect(r.load()).toEqual(p);}
 expect(await r.close(p,async()=>{},async()=>{reads++;})).toEqual(terminal.terminal);expect(reads).toBe(1);expect(r.load()).toBe(null);
});
