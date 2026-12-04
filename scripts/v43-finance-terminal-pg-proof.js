'use strict';
/** Finance V43: actual terminal-key concurrency on an empty, dedicated local PostgreSQL 16 database. Not a complete application-schema certification. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const url=process.env.FINANCE_PROOF_DATABASE_URL;
if (!url || new URL(url).pathname!=='/v43_finance_proof' || !['localhost','127.0.0.1'].includes(new URL(url).hostname)) throw Error('Dedicated local v43_finance_proof database required');
const cash=require('../services/cash-operation-closure');
const deposits=require('../services/cash-deposit-service');
const settlements=require('../services/market-settlement-service');
const supplier=require('../services/supplier-payment-settlement-service');
const hub=require('../services/hub-internal-invoice-service');
const actor=randomUUID(),other=randomUUID(),market=randomUUID(),assignment=randomUUID(),po=randomUUID(),paymentId=randomUUID(),invoiceId=randomUUID(),invoice2=randomUUID();
const clients=[0,1,2].map(()=>new Client({connectionString:url}));
const [a,b,observer]=clients;
const rowCount=async(table)=>Number((await observer.query('SELECT count(*) FROM '+table)).rows[0].count);
const rejectCode=async(p,code)=>assert.equal(await p.then(()=>null,e=>e.code),code);
async function tx(client,work,isolation='READ COMMITTED'){
 await client.query('BEGIN ISOLATION LEVEL '+isolation);
 try{const x=await work(client);await client.query('COMMIT');return x;}catch(e){await client.query('ROLLBACK');throw e;}
}
async function waitForLock(client){
 for(let i=0;i<180;i++){
  const {rows:[row]}=await observer.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[client.processID]);
  if(row?.wait_event_type==='Lock')return;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 throw Error('Contender did not reach a real PostgreSQL lock');
}
async function race(first,second,code){
 await a.query('BEGIN');
 const result=await first(a);
 const checked=rejectCode(tx(b,second),code);
 checked.catch(()=>{});
 try{await waitForLock(b);await a.query('COMMIT');await checked;return result;}
 catch(e){await a.query('ROLLBACK');await checked.catch(()=>{});throw e;}
}
async function main(){
 await Promise.all(clients.map(c=>c.connect()));
 const {rows:[db]}=await observer.query("SELECT current_database() AS name, current_setting('server_version_num')::int AS version, (SELECT count(*) FROM pg_tables WHERE schemaname='public')::int AS tables");
 assert.equal(db.name,'v43_finance_proof');assert.ok(db.version>=160000&&db.version<170000);assert.equal(db.tables,0);
 await observer.query(`CREATE TABLE public.users(id uuid PRIMARY KEY);
 CREATE TABLE public.markets(id uuid PRIMARY KEY, code text UNIQUE, currency text, is_active boolean, lifecycle_status text);
 CREATE TABLE public.market_operating_assignments(id uuid PRIMARY KEY, market_id uuid REFERENCES markets, status text);
 CREATE TABLE public.market_delegation_audit(actor_user_id uuid,market_id uuid,action text,payload_after jsonb);
 CREATE TABLE public.cash_deposits(id uuid PRIMARY KEY,agent_id uuid,market_id uuid,deposit_ref text,movement_kind text,amount_kmf numeric,status text,declared_amount numeric,declared_currency text,fx_rate_to_kmf numeric,recipient_user_id uuid,destination_id uuid,regularizes_deposit_id uuid);
 CREATE TABLE public.market_settlements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),market_id uuid,assignment_id uuid,amount numeric,currency text,source text,source_reference text,period_start date,period_end date,attestation_note text,status text,attested_by uuid);
 CREATE TABLE public.market_settlement_events(settlement_id uuid,actor_user_id uuid,event_type text,payload jsonb,correlation_id text);
 CREATE TABLE public.supplier_execution_payments(id uuid PRIMARY KEY,purchase_order_id uuid,currency text,status text,real_debit_verified boolean,expected_amount numeric,observed_amount numeric,reconciliation_status text);
 CREATE TABLE public.purchase_order_authorizations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),purchase_order_id uuid,authorization_type text,decided_at timestamptz,decided_by uuid,currency text,amount numeric);
 CREATE TABLE public.supplier_payment_settlements(id uuid PRIMARY KEY,supplier_execution_payment_id uuid,idempotency_key text);
 CREATE TABLE public.hub_internal_invoices(id uuid PRIMARY KEY,market_id uuid,period_from date,period_to date,amount_kmf numeric,paid_at timestamptz,paid_by uuid,payment_reference text);`);
 await observer.query(fs.readFileSync(path.join(__dirname,'../migrations/466_finance_operation_closures.sql'),'utf8'));
 await observer.query('INSERT INTO users VALUES($1),($2)',[actor,other]);
 await observer.query("INSERT INTO markets VALUES($1,'KM','KMF',true,'ACTIVE')",[market]);
 await observer.query("INSERT INTO market_operating_assignments VALUES($1,$2,'ACTIVE')",[assignment,market]);
 await observer.query("INSERT INTO supplier_execution_payments VALUES($1,$2,'USD','succeeded',true,12,12,'matched')",[paymentId,po]);
 await observer.query("INSERT INTO purchase_order_authorizations(purchase_order_id,authorization_type,decided_at,decided_by,currency,amount) VALUES($1,'purchase_commitment','2026-11-25',$2,'USD',12),($1,'supplier_payment','2026-11-26',$2,'USD',12)",[po,other]);
 await observer.query("INSERT INTO hub_internal_invoices(id,market_id,period_from,period_to,amount_kmf) VALUES($1,$3,'2026-09-01','2026-10-01',125),($2,$3,'2026-10-01','2026-11-01',125)",[invoiceId,invoice2,market]);
 const cashKey=randomUUID(),cashBody={declared_amount:15,declared_currency:'KMF',destination_id:other};
 const cashArgs={type:'declare',key:cashKey,actor,market,expectedActor:actor,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',target:null,content:cashBody}};
 const cashProof=await race(c=>cash.close(c,cashArgs),c=>deposits.createDeposit({agentId:actor,marketId:market,payload:cashBody,dbClient:c,operationKey:cashKey,expectedActor:actor}),'cash_operation_closed');
 assert.equal(cashProof.status,'CLOSED_NOT_EXECUTED');assert.deepEqual(await tx(a,c=>cash.close(c,cashArgs)),cashProof);assert.equal(await rowCount('cash_deposits'),0);
 await tx(a,c=>cash.assertOpen(c,'cash-deposit-create',cashKey,other,market));
 console.log('F3 cash declaration: real lock contention, terminal replay, actor scope, no deposit');
 const readyKey=randomUUID(),expectedContext=actor+':'+assignment;
 const readyArgs={marketId:market,assignmentId:assignment,actorUserId:actor,amount:'125',expectedContext,idempotencyKey:readyKey};
 const closeReady={marketId:market,assignmentId:assignment,actorUserId:actor,action:'READY',operationKey:readyKey,expectedContext,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',currency:'KMF',settlement_id:null,content:{amount:'125',source_reference:null,period_start:null,period_end:null,attestation_note:null}}};
 await race(c=>settlements.closeOperation(c,closeReady),c=>settlements.createReadySettlement(c,readyArgs),'SETTLEMENT_OPERATION_CLOSED');
 assert.equal(await rowCount('market_settlements'),0);
 const winningKey=randomUUID();
 const ready=await race(c=>settlements.createReadySettlement(c,{...readyArgs,idempotencyKey:winningKey}),c=>settlements.closeOperation(c,{...closeReady,operationKey:winningKey}),'SETTLEMENT_OPERATION_HAS_FACT');
 assert.equal(ready.status,'READY');assert.equal(await rowCount('market_settlements'),1);assert.equal(await rowCount('market_settlement_events'),1);
 console.log('F4 market READY: closure wins and writer wins, one actual settlement/event');
 const supplierKey='finance-ui:op:'+randomUUID();
 const content={kind:'payment',currency:'USD',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2.00',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1',idempotency_key:supplierKey};
 const closeSupplier=c=>supplier.closeFinanceOperation(c,paymentId,{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content},actor,actor);
 await race(closeSupplier,c=>supplier.recordSettlement(c,paymentId,content,actor,{requireB4:true,expectedActor:actor}),'FINANCE_SETTLEMENT_OPERATION_CLOSED');
 assert.equal(await rowCount('supplier_payment_settlements'),0);assert.equal((await tx(a,closeSupplier)).terminal.status,'CLOSED_NOT_EXECUTED');
 console.log('F1 supplier: real payment row lock and B4 authorization, late writer refused');
 const payKey=randomUUID(),payArgs={marketCode:'KM',invoiceId,amountKmf:'125.00',reference:'BANK-1',actorId:actor,expectedActor:actor,operationKey:payKey};
 const closeHub=(c,args=payArgs)=>hub.closeOperation(c,{...args,kind:'payment',body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content:{invoice_id:args.invoiceId,amount_kmf:args.amountKmf,reference:args.reference}}});
 await race(c=>closeHub(c),c=>hub.recordPayment(c,payArgs),'HUB_INVOICE_OPERATION_CLOSED');
 assert.equal((await observer.query('SELECT paid_at FROM hub_internal_invoices WHERE id=$1',[invoiceId])).rows[0].paid_at,null);
 const winningPay={...payArgs,invoiceId:invoice2,operationKey:randomUUID()};
 const paid=await race(c=>hub.recordPayment(c,winningPay),c=>closeHub(c,winningPay),'HUB_INVOICE_OPERATION_HAS_FACT');
 assert.equal(paid.status,'PAID');
 const issueKey=randomUUID(),issueArgs={marketCode:'KM',from:'2026-12-01',to:'2027-01-01',evidenceHash:'a'.repeat(64),actorId:actor,expectedActor:actor,operationKey:issueKey};
 const closeIssue=(c,args=issueArgs)=>hub.closeOperation(c,{...args,kind:'issue',body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content:{from:args.from,to:args.to,evidence_hash:args.evidenceHash}}});
 await tx(a,c=>closeIssue(c));
 await rejectCode(tx(b,c=>hub.issue(c,issueArgs),'SERIALIZABLE'),'HUB_INVOICE_OPERATION_CLOSED');
 assert.equal(await rowCount('hub_internal_invoices'),2);
 const staleKey=randomUUID(),staleArgs={...issueArgs,operationKey:staleKey};
 await b.query('BEGIN ISOLATION LEVEL SERIALIZABLE');await b.query('SELECT count(*) FROM finance_operation_closures');
 await tx(a,c=>closeIssue(c,staleArgs));
 const conflict=await b.query("INSERT INTO finance_operation_closures(namespace,operation_key,actor_id,market_id,action,request,outcome) VALUES('hub-invoice-issue',$1,$2,$3,'HUB_INVOICE_ISSUE',$4,'RECORDED')",[actor+':'+market+':'+staleKey,actor,market,JSON.stringify({from:staleArgs.from,to:staleArgs.to,evidence_hash:staleArgs.evidenceHash})]).then(()=>null,e=>e.code);
 await b.query('ROLLBACK');assert.ok(['23505','40001'].includes(conflict),'real unique/serialization fence');
 console.log('F4 Hub: actual payment writer/closure race, late issue refused, real stale-snapshot uniqueness fence');
 const rollbackKey=randomUUID();
 await a.query('BEGIN');await cash.close(a,{...cashArgs,key:rollbackKey});await a.query('ROLLBACK');
 await tx(a,c=>cash.assertOpen(c,'cash-deposit-create',rollbackKey,actor,market));
 await rejectCode(observer.query('UPDATE finance_operation_closures SET request=request'),'P0001');
 await rejectCode(observer.query('DELETE FROM finance_operation_closures'),'P0001');
 console.log('Migration 466: actual PostgreSQL rollback and append-only UPDATE/DELETE refusals');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await Promise.allSettled(clients.map(c=>c.end()));});
