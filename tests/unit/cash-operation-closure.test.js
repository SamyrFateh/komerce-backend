'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const closure=require('../../services/cash-operation-closure');
const actor='22222222-2222-4222-8222-222222222222',market='11111111-1111-4111-8111-111111111111',key='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
function fixture(){
 const rows=new Map(),calls=[];let fact=false;
 const db={query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('pg_advisory'))return {rows:[]};
  if(sql.includes('market_delegation_audit'))return {rows:fact?[{}]:[]};
  if(sql.startsWith('SELECT')&&sql.includes('finance_operation_closures')){
   const row=rows.get(params[0]+params[1]);return {rows:row?[{...row,same_request:params.length===3&&JSON.stringify(row.request)===params[2]}]:[]};
  }
  if(sql.startsWith('INSERT INTO finance_operation_closures')){
   const row={actor_id:params[2],market_id:params[3],action:params[4],request:JSON.parse(params[5]),closed_at:'2026-12-04T00:00:00Z'};rows.set(params[0]+params[1],row);return {rows:[row]};
  }
  throw Error('unexpected '+sql);
 }};
 return {db,calls,fact:()=>{fact=true;}};
}
async function code(fn){try{await fn();return null;}catch(e){return e.code;}}
const cases=[
 ['declare','cash-deposit-create',null,{destination_id:other,declared_amount:15,declared_currency:'KMF'}],
 ['receipt','cash-custody-receipt','KDP-000001',{outcome:'received',received_amount:15}],
 ['control','cash-custody-receipt','KDP-000001',{controlled_kmf:15}],
 ['verify','cash-deposit-review','KDP-000001',{}],
 ['dispute','cash-deposit-review','KDP-000001',{reason:'écart'}],
 ['reversal','cash-custody-reversal','KDP-000001',{receipt_id:other,amount_kmf:'15.00',reason:'écart'}],
 ['loss','cash-custody-reversal',null,{holder_id:other,amount_kmf:'15.00',reason:'perte attestée'}],
 ['reverse_loss','cash-custody-reversal',other,{amount_kmf:'15.00',reason:'perte corrigée'}]
];
for(const [type,namespace,target,content] of cases)test(type+' : same lock, exact terminal, other actor unaffected',async()=>{
 const x=fixture(),args={type,key,actor,market,expectedActor:actor,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',target,content}};
 const p=await closure.close(x.db,args);
 expect(p.status).toBe('CLOSED_NOT_EXECUTED');expect(p.request).toEqual({type,target,content});
 expect(x.calls[0].params).toEqual([namespace+':'+key]);
 expect(await closure.close(x.db,args)).toEqual(p);
 expect(x.calls.filter(c=>c.sql.startsWith('INSERT')).length).toBe(1);
 expect(await code(()=>closure.assertOpen(x.db,namespace,key,actor,market))).toBe('cash_operation_closed');
 expect(await code(()=>closure.assertOpen(x.db,namespace,key,other,market))).toBe(null);
 expect(await code(()=>closure.close(x.db,{...args,expectedActor:other}))).toBe('cash_closure_scope_invalid');
 const y=fixture();y.fact();expect(await code(()=>closure.close(y.db,args))).toBe('cash_operation_has_fact');expect(y.calls.some(c=>c.sql.startsWith('INSERT'))).toBe(false);
});
