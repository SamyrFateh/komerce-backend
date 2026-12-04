'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-delegation-cost-statement-service',()=>({
 statementPeriod:(from,to)=>({fromIso:from,toIso:to}),projectHubInvoiceBalance:()=>({})
}));
const {issue,recordPayment}=require('../../services/hub-internal-invoice-service');
const actor='22222222-2222-4222-8222-222222222222',id='11111111-1111-4111-8111-111111111111',hash='a'.repeat(64);
const dates={marketCode:'KM',from:'2026-12-01',to:'2027-01-01',evidenceHash:hash,actorId:actor,expectedActor:actor};
const market={id:'market',code:'KM',lifecycle_status:'ACTIVE'};
const invoice={id,amount_kmf:'40000.00',evidence_hash:hash,issued_by:actor};
const input={marketCode:'KM',invoiceId:id,amountKmf:'40000.00',reference:'BANK-1',actorId:actor,expectedActor:actor};
function fixture(...rows){const calls=[];return {calls,query:async(sql,params)=>{calls.push({sql,params});return {rows:rows.shift()||[]};}};}
test('précondition acteur avant requête pour les deux gestes',async()=>{
 for(const [fn,args] of [[issue,dates],[recordPayment,input]]){
  const db=fixture();let error;try{await fn(db,{...args,expectedActor:'other'});}catch(e){error=e;}
  expect(error.code).toBe('HUB_INVOICE_ACTOR_CHANGED');expect(db.calls.length).toBe(0);
 }
});
test('émission identique par acteur original sans INSERT, autre acteur refusé',async()=>{
 let db=fixture([market],[invoice],[invoice]);expect((await issue(db,dates)).id).toBe(id);expect(db.calls.length).toBe(3);
 const other={...invoice,issued_by:'other'};db=fixture([market],[other],[other]);let error;try{await issue(db,dates);}catch(e){error=e;}
 expect(error.code).toBe('HUB_INVOICE_ACTOR_CHANGED');expect(db.calls.length).toBe(3);
});
test('paiement exact par acteur original sans UPDATE, autre acteur refusé',async()=>{
 const paid={...invoice,paid_at:'2026-12-03T10:00:00Z',paid_by:actor,payment_reference:'BANK-1'};
 let db=fixture([market],[paid]);expect((await recordPayment(db,input)).status).toBe('PAID');expect(db.calls.length).toBe(2);
 db=fixture([market],[{...paid,paid_by:'other'}]);let error;try{await recordPayment(db,input);}catch(e){error=e;}
 expect(error.code).toBe('HUB_INVOICE_ACTOR_CHANGED');expect(db.calls.length).toBe(2);
});
