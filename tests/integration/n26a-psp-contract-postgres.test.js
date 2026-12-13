'use strict';
/** @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * N26a: isolated synthetic provider evidence, real service/SQL/PDF contract.
 * No external PSP call, no staging activation, no live order or capture.
 */
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const TEST='N26a : remboursement partiel avant retrait et avoir PSP simulé';
jest.setTimeout(90000);
const {describeE2E}=require('../helpers/e2eDbKit');
describeE2E('N26a isolated contract',({db})=>{
 const schema='n26a_'+crypto.randomBytes(8).toString('hex'),uid=()=>crypto.randomUUID();
 const {reserveVerifiedShortage}=require('../../services/item-refund-reservation-service');
 const {claimRefundIntent}=require('../../services/refund-intent-ledger');
 const {reconcileRefundIntent}=require('../../services/refund-intent-reconciliation');
 const {finalizeVerifiedRefund,executeReservedItemRefund}=require('../../services/item-refund-psp-orchestrator');
 const receipt=require('../../services/documents/refund-receipt');
 let c,created=false;
 const q=(sql,args)=>c.query(sql,args);
 const connection=()=>({query:q,release(){}});
 const adapter={query:q,getClient:async()=>connection(),connect:async()=>connection()};
 const selectedMarket=process.env.KOMERCE_N26a_TEST_MARKET;
 const markets=selectedMarket?[selectedMarket]:['KM','CM','CG'];
 beforeAll(async()=>{
  if(markets.some(market=>!['KM','CM','CG'].includes(market)))throw Error('INVALID_TEST_MARKET');
  const url=new URL(process.env.DATABASE_URL);
  if(!['127.0.0.1','localhost','::1'].includes(url.hostname))throw Error('N26A_LOCAL_TEST_ONLY');
  if(process.env.KOMERCE_N26a_ISOLATED_TEST==='1'&&(url.hostname!=='127.0.0.1'||url.port!=='5433'||url.pathname!=='/komerce_n38_test'||process.env.NODE_ENV!=='test'||process.env.KOMERCE_ENV!=='test'||!['KM','CM','CG'].includes(selectedMarket)))throw Error('N26A_DEDICATED_TEST_TARGET_REQUIRED');
  c=await db.getClient();await q('CREATE SCHEMA '+schema);created=true;await q('SET search_path TO '+schema);
  for(const sql of [
   'CREATE TABLE users(id uuid PRIMARY KEY)',
   'CREATE TABLE markets(id uuid PRIMARY KEY,currency text)',
   'CREATE TABLE orders(id uuid PRIMARY KEY,reference text,user_id uuid,market_id uuid,payment_status text,payment_mode text,total_kmf numeric(14,2),total_eur numeric(12,2),stripe_payment_id text,paypal_capture_id text)',
   'CREATE TABLE order_items(id uuid PRIMARY KEY,order_id uuid,product_id uuid,sku_id uuid,variant_combo jsonb,quantity int,price_kmf numeric(12,2),qty_collected int DEFAULT 0,qty_refunded int DEFAULT 0)',
   'CREATE TABLE product_skus(id uuid PRIMARY KEY,sku text)',
   'CREATE TABLE incidents(id uuid PRIMARY KEY,order_id uuid,order_item_id uuid,incident_type text,details jsonb)',
   'CREATE TABLE international_shipment_relay_receipts(order_item_id uuid,incident_id uuid,expected_qty int,received_qty int)',
   'CREATE TABLE refund_execution_intents (LIKE public.refund_execution_intents INCLUDING ALL)',
   'CREATE TABLE refunds(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id uuid,amount_kmf numeric(14,2),amount_eur numeric(12,2),refund_type text,refund_method text,stripe_refund_id text,reason text,status text,completed_at timestamptz,UNIQUE(order_id,refund_type))',
   'CREATE TABLE invoices(id uuid PRIMARY KEY,order_id uuid,invoice_number text)',
   'CREATE SEQUENCE refund_receipt_seq',
   'CREATE TABLE transaction_documents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),document_type text,subject_type text,subject_id uuid,order_id uuid,refund_id uuid,reference text,issued_by uuid,owner_user_id uuid,metadata jsonb,status text,issued_at timestamptz,updated_at timestamptz,pdf_content bytea,pdf_sha256 text,pdf_filename text,pdf_generated_at timestamptz,template_version text,UNIQUE(document_type,subject_type,subject_id))'
  ])await q(sql);
  const migration=fs.readFileSync(path.join(__dirname,'../../migrations/365_item_refund_reservations.sql'),'utf8');
  await q(migration.replace(/public\./g,schema+'.'));
 });
 afterAll(async()=>{
  if(c){await c.query('RESET search_path').catch(()=>{});if(created)await c.query('DROP SCHEMA '+schema+' CASCADE');c.release();}
 });
 const qualifyMarket=async market=>{
  for(const provider of ['stripe','paypal']){
   const order=uid(),item=uid(),other=uid(),incident=uid(),marketId=uid(),owner=uid(),actor={id:uid(),role:'admin'},product=uid(),sku=uid(),invoice=uid();
   const capture='SYNTHETIC-N26A-'+uid(),providerRef='SYNTHETIC-REFUND-'+uid();
   await q('INSERT INTO users VALUES($1),($2)',[owner,actor.id]);
   await q('INSERT INTO markets VALUES($1,$2)',[marketId,market==='KM'?'KMF':'XAF']);
   await q("INSERT INTO orders VALUES($1,$2,$3,$4,'paid',$5,6000,12,$6,$7)",[order,'N26A-'+uid(),owner,marketId,provider+'_eur',provider==='stripe'?capture:null,provider==='paypal'?capture:null]);
   await q("INSERT INTO product_skus VALUES($1,'SYNTHETIC-SKU')",[sku]);
   await q("INSERT INTO order_items(id,order_id,product_id,sku_id,quantity,price_kmf) VALUES($1,$3,$4,$5,3,1000),($2,$3,$4,$5,3,1000)",[item,other,order,product,sku]);
   await q("INSERT INTO incidents VALUES($1,$2,$3,'reconciliation_error',$4)",[incident,order,item,JSON.stringify({type:'supplier_shortage',missing_quantity:1})]);
   await q('INSERT INTO invoices VALUES($1,$2,$3)',[invoice,order,'SYNTHETIC-INVOICE-'+uid()]);
   const input={orderId:order,orderItemId:item,incidentId:incident,operationKey:uid(),quantity:1,reason:'Manquant attesté — N26a',actor,db:adapter};
   const snapshot=async()=>({items:(await q('SELECT id,qty_collected,qty_refunded FROM order_items WHERE order_id=$1 ORDER BY id',[order])).rows,refunds:(await q('SELECT * FROM refunds WHERE order_id=$1',[order])).rows,docs:(await q('SELECT * FROM transaction_documents WHERE order_id=$1',[order])).rows,invoice:(await q('SELECT * FROM invoices WHERE id=$1',[invoice])).rows[0]});
   const before=await snapshot();
   expect(before.items.every(x=>x.qty_collected===0&&x.qty_refunded===0)).toBe(true);
   const reserved=await reserveVerifiedShortage(input);
   expect(reserved).toMatchObject({status:'reserved',paid:false,amountEur:'2.00',quantity:1});
   expect(await reserveVerifiedShortage(input)).toMatchObject({reservationId:reserved.reservationId,replayed:true});
   expect(await snapshot()).toEqual(before);
   const execute=jest.fn(),read=jest.fn();
   const stripe={refunds:{create:execute,retrieve:read}},paypal={refundCapture:execute,getRefund:read};
   // Production/staging executor must remain blocked in the local test.
   await expect(executeReservedItemRefund({reservationId:reserved.reservationId,orderId:order,orderItemId:item,actor,db:adapter,env:{KOMERCE_ENV:'test'},stripe,paypal})).rejects.toMatchObject({code:'E7_SANDBOX_PSP_DISABLED'});
   expect(execute).not.toHaveBeenCalled();expect(read).not.toHaveBeenCalled();
   await expect(finalizeVerifiedRefund({reservationId:reserved.reservationId,providerRef,db:adapter})).rejects.toMatchObject({code:'ITEM_REFUND_NOT_PROVIDER_VERIFIED'});
   expect(await snapshot()).toEqual(before);
   // Test the durable claim and provider GET verifier on this dedicated
   // synthetic schema. No provider creation call or live settlement.
   const claimed=await claimRefundIntent({intentId:reserved.intentId,db:adapter});
   expect(claimed.capture_ref).toBe(capture);
   const evidence=(ref,status)=>provider==='stripe'?{id:providerRef,payment_intent:ref,currency:'eur',amount:200,status}:{id:providerRef,supplementary_data:{related_ids:{capture_id:ref}},amount:{currency_code:'EUR',value:'2.00'},status};
   const reconcile=()=>reconcileRefundIntent({intentId:reserved.intentId,providerRefundId:providerRef,db:adapter,stripe,paypal});
   read.mockResolvedValueOnce(evidence('WRONG-SYNTHETIC-CAPTURE',provider==='stripe'?'succeeded':'COMPLETED'));
   await expect(reconcile()).rejects.toMatchObject({code:'REFUND_EVIDENCE_CAPTURE_MISMATCH'});expect(await snapshot()).toEqual(before);
   read.mockResolvedValueOnce(evidence(capture,'PENDING'));
   expect(await reconcile()).toMatchObject({status:'unknown',complete:false});expect(await snapshot()).toEqual(before);
   await expect(finalizeVerifiedRefund({reservationId:reserved.reservationId,providerRef,db:adapter})).rejects.toMatchObject({code:'ITEM_REFUND_NOT_PROVIDER_VERIFIED'});
   read.mockResolvedValueOnce(evidence(capture,provider==='stripe'?'succeeded':'COMPLETED'));
   expect(await reconcile()).toMatchObject({status:'confirmed',complete:true});expect(await snapshot()).toEqual(before);
   // Scope the actual post-commit receipt emitter to the isolated connection;
   // do not let its default pool address the public schema.
   const issue=receipt.issue;
   const spy=jest.spyOn(receipt,'issue').mockImplementation((id)=>issue(id,{dbClient:c}));
   try{
    const finish=()=>finalizeVerifiedRefund({reservationId:reserved.reservationId,providerRef,db:adapter});
    expect(await finish()).toMatchObject({status:'confirmed',paid:true,replayed:false});
    const after=await snapshot();expect(after.items.find(x=>x.id===item)).toMatchObject({qty_collected:0,qty_refunded:1});expect(after.items.find(x=>x.id===other)).toMatchObject({qty_collected:0,qty_refunded:0});
    expect(after.refunds).toHaveLength(1);expect(after.refunds[0]).toMatchObject({status:'completed',refund_method:provider,refund_type:'item:'+reserved.reservationId});
    expect(Number(after.refunds[0].amount_eur)).toBe(2);expect(Number(after.refunds[0].amount_kmf)).toBe(1000);
    expect(after.invoice).toEqual(before.invoice);
    expect(after.docs).toHaveLength(1);const doc=after.docs[0];
    expect(doc).toMatchObject({document_type:'refund_receipt',status:'available',owner_user_id:owner,metadata:{partial:true,invoice_id:invoice,refund_currency:'EUR',line:{order_item_id:item,quantity:1},payer:{user_id:owner,provider,capture_ref:capture,provider_ref:providerRef}}});
    expect(doc.pdf_content.subarray(0,4).toString()).toBe('%PDF');expect(doc.pdf_sha256).toBe(crypto.createHash('sha256').update(doc.pdf_content).digest('hex'));
    expect(await finish()).toMatchObject({replayed:true,paid:true});expect(await snapshot()).toEqual(after);
    expect(await reconcile()).toMatchObject({replayed:true,complete:true});
    expect(read).toHaveBeenCalledTimes(3);expect(execute).not.toHaveBeenCalled();
   }finally{spy.mockRestore();}
  }
 };
 if(selectedMarket)test(TEST,()=>qualifyMarket(selectedMarket));
 else test.each(markets)(`${TEST} [%s]`,qualifyMarket);
});
