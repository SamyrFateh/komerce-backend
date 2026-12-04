'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const service=require('../../services/supplier-payment-settlement-service');
const actor='22222222-2222-4222-8222-222222222222',payment='11111111-1111-4111-8111-111111111111',id='33333333-3333-4333-8333-333333333333';
const payload={kind:'payment',currency:'USD',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2.00',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1',idempotency_key:'finance-ui:BANK-1'};
const row={id,supplier_execution_payment_id:payment,recorded_by:actor,kind:'payment',currency:'USD',amount_currency:'12.0000',debit_currency:'AED',debit_amount:'45.0000',fee_currency:'EUR',fee_amount:'2.0000',debit_at:'2026-11-27T10:00:00.000Z',proof_ref:'BANK-1',idempotency_key:'finance-ui:BANK-1',notes:null,amount_kmf:'6000.00',fees_kmf:'1000.00'};
const grant={authorized:true,same_actor:false,reconciliation_status:'matched'};
test('preuve native exacte lue seulement pour acteur B4, paiement et identifiant',async()=>{
 const calls=[];const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('purchase_order_authorizations')?[grant]:[row]};}};
 const result=await service.readFinanceSettlement(db,payment,id,actor);
 expect(result.settlement.id).toBe(id);expect(result.settlement.recorded_by).toBe(actor);expect(result.settlement.debit_amount).toBe('45.0000');
 expect(calls[1].params).toEqual([payment,id,actor]);expect(calls[1].sql).toContain('recorded_by=$3 AND debit_currency IS NOT NULL');
});
test('refus preuve absente et séparation B4',async()=>{
 let error;const calls=[];const db={query:async(sql)=>{calls.push(sql);return {rows:sql.includes('purchase_order_authorizations')?[grant]:[]};}};
 try{await service.readFinanceSettlement(db,payment,id,actor);}catch(e){error=e;}expect(error.code).toBe('FINANCE_SETTLEMENT_PROOF_NOT_FOUND');
 let count=0;try{await service.readFinanceSettlement({query:async()=>{count++;return {rows:[{...grant,same_actor:true}]};}},payment,id,actor);}catch(e){error=e;}
 expect(error.code).toBe('FINANCE_B4_SEPARATION_REQUIRED');expect(count).toBe(1);
});
test('acteur changé avant écriture ; rejeu par acteur original exclusivement',async()=>{
 let error;let count=0;try{await service.recordSettlement({query:async()=>{count++;}},payment,payload,actor,{requireB4:true,expectedActor:'other'});}catch(e){error=e;}
 expect(error.code).toBe('FINANCE_SETTLEMENT_ACTOR_CHANGED');expect(count).toBe(0);
 let recordedBy=actor;const calls=[];const db={query:async(sql)=>{calls.push(sql);return {rows:sql.includes('FOR UPDATE')?[{id:payment}]:sql.includes('purchase_order_authorizations')?[grant]:[{...row,recorded_by:recordedBy}]};}};
 const out=await service.recordSettlement(db,payment,payload,actor,{requireB4:true,expectedActor:actor});
 expect(out.idempotent_replay).toBe(true);expect(out.settlement.id).toBe(id);expect(calls.length).toBe(3);
 recordedBy='other';try{await service.recordSettlement(db,payment,payload,actor,{requireB4:true,expectedActor:actor});}catch(e){error=e;}
 expect(error.code).toBe('FINANCE_SETTLEMENT_ACTOR_CHANGED');expect(calls.length).toBe(6);
});
