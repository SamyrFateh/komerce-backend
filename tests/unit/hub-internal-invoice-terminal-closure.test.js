'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-delegation-cost-statement-service',()=>({statementPeriod:(from,to)=>({fromIso:from,toIso:to}),projectHubInvoiceBalance:()=>({}),readHubStatement:async()=>({total_kmf:'40000.00',truncated:false,coverage:{status:'NO_CROSS_PERIOD_ATTRIBUTIONS'},informational_totals:{status:'AVAILABLE'}})}));
const svc=require('../../services/hub-internal-invoice-service');
const actor='22222222-2222-4222-8222-222222222222',market='33333333-3333-4333-8333-333333333333',key='44444444-4444-4444-8444-444444444444',id='11111111-1111-4111-8111-111111111111',hash='a'.repeat(64);
const common={marketCode:'KM',actorId:actor,expectedActor:actor,operationKey:key};
const issue={...common,from:'2026-12-01',to:'2027-01-01',evidenceHash:hash};
const payment={...common,invoiceId:id,amountKmf:'40000.00',reference:'BANK-1'};
const invoice={id,amount_kmf:'40000.00',evidence_hash:hash,issued_by:actor};
function fixture(kind){
 let terminal=null,fact=kind==='payment'?invoice:null;const calls=[];
 const db={query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('FROM markets'))return {rows:[{id:market,code:'KM',lifecycle_status:'ACTIVE'}]};
  if(sql.startsWith('SELECT')&&sql.includes('finance_operation_closures'))return {rows:terminal?[{...terminal,same_request:JSON.stringify(terminal.request)===params[2]}]:[]};
  if(sql.startsWith('INSERT INTO finance_operation_closures')){if(terminal)throw Object.assign(Error('unique'),{code:'23505'});terminal={actor_id:params[2],market_id:params[3],request:JSON.parse(params[5]),outcome:params[6],closed_at:'2026-12-04T00:00:00Z'};return {rows:[terminal]};}
  if(sql.includes('FROM hub_internal_invoices'))return {rows:fact?[fact]:[]};
  if(sql.startsWith('UPDATE hub_internal_invoices')){fact={...fact,paid_at:'2026-12-04T00:00:00Z',paid_by:actor,payment_reference:'BANK-1'};return {rows:[fact]};}
  throw Error('unexpected '+sql);
 }};
 return {db,calls,setFact:v=>{fact=v;}};
}
async function code(fn){try{await fn();return null;}catch(e){return e.code;}}
for(const kind of ['issue','payment'])test(kind+' : same row lock, terminal retry and late writer refused',async()=>{
 const x=fixture(kind),content=kind==='issue'?{from:issue.from,to:issue.to,evidence_hash:hash}:{invoice_id:id,amount_kmf:'40000.00',reference:'BANK-1'};
 const args={...common,kind,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content}};
 const t=await svc.closeOperation(x.db,args);
 expect(t.status).toBe('CLOSED_NOT_EXECUTED');expect(t.request).toEqual(content);expect(await svc.closeOperation(x.db,args)).toEqual(t);
 expect(x.calls.some(c=>c.sql.includes('FOR UPDATE'))).toBe(true);
 expect(await code(()=>kind==='issue'?svc.issue(x.db,issue):svc.recordPayment(x.db,payment))).toBe('HUB_INVOICE_OPERATION_CLOSED');
 expect(x.calls.filter(c=>c.sql.startsWith('INSERT INTO finance_operation_closures')).length).toBe(1);
 expect(x.calls.some(c=>/^(INSERT INTO hub_internal_invoices|UPDATE hub_internal_invoices)/.test(c.sql))).toBe(false);
});
test('existing payment recorded wins; no closure after a fact',async()=>{
 const x=fixture('payment'),p=await svc.recordPayment(x.db,payment);
 expect(p.status).toBe('PAID');expect(x.calls.find(c=>c.sql.startsWith('INSERT INTO finance_operation_closures')).params[6]).toBe('RECORDED');
 expect(await code(()=>svc.closeOperation(x.db,{...common,kind:'payment',body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content:{invoice_id:id,amount_kmf:'40000.00',reference:'BANK-1'}}}))).toBe('HUB_INVOICE_OPERATION_HAS_FACT');
 expect(x.calls.filter(c=>c.sql.startsWith('UPDATE hub_internal_invoices')).length).toBe(1);
 expect((await svc.recordPayment(x.db,payment)).status).toBe('PAID');expect(x.calls.filter(c=>c.sql.startsWith('UPDATE hub_internal_invoices')).length).toBe(1);
});

test('issue : unique fence precedes the business INSERT, stale snapshot conflict does not issue',async()=>{
 const statement={total_kmf:'40000.00',truncated:false,coverage:{status:'NO_CROSS_PERIOD_ATTRIBUTIONS'},informational_totals:{status:'AVAILABLE'}};
 const evidenceHash=require('node:crypto').createHash('sha256').update(JSON.stringify(statement)).digest('hex');
 for(const conflict of [false,true]){
  const calls=[];let fact=null,terminal=null;
  const db={query:async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('FROM markets'))return {rows:[{id:market,code:'KM',lifecycle_status:'ACTIVE'}]};
    if(sql.startsWith('SELECT')&&sql.includes('finance_operation_closures'))return {rows:terminal?[{...terminal,same_request:true}]:[]};
    if(sql.includes('FROM hub_internal_invoices'))return {rows:fact?[fact]:[]};
    if(sql.startsWith('INSERT INTO finance_operation_closures')){
      if(conflict)throw Object.assign(Error('concurrent terminal key'),{code:'23505'});
      terminal={outcome:params[6],actor_id:actor,market_id:market};return {rows:[terminal]};
    }
    if(sql.startsWith('INSERT INTO hub_internal_invoices')){fact={...invoice,evidence_hash:evidenceHash};return {rows:[fact]};}
    throw Error('unexpected '+sql);
  }};
  if(conflict){
    expect(await code(()=>svc.issue(db,{...issue,evidenceHash}))).toBe('23505');
    expect(calls.some(c=>c.sql.startsWith('INSERT INTO hub_internal_invoices'))).toBe(false);
  }else{
    expect((await svc.issue(db,{...issue,evidenceHash})).id).toBe(id);
    expect((await svc.issue(db,{...issue,evidenceHash})).id).toBe(id);
    expect(calls.filter(c=>c.sql.startsWith('INSERT INTO hub_internal_invoices')).length).toBe(1);
    expect(calls.findIndex(c=>c.sql.startsWith('INSERT INTO finance_operation_closures'))<calls.findIndex(c=>c.sql.startsWith('INSERT INTO hub_internal_invoices'))).toBe(true);
  }
 }
});
