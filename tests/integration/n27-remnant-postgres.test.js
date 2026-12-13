'use strict';
/** @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * N27 isolated service contract: canonical physical writer, read projection,
 * reservation transaction, migration 416. Distinct synthetic branch fixtures.
 */
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
jest.setTimeout(90000);
const TEST='N27 : retrait partiel F1 F2 F3 et réservation sans décaissement';
const enabled=!!process.env.DATABASE_URL;
(enabled?describe:describe.skip)('N27 real PostgreSQL service contract',()=>{
 const db=require('../../db');
 const {collectPickupUnits}=require('../../services/scan-engine');
 const {readN27RemnantContext,reserveN27Remnant}=require('../../services/n27-remnant-cancellation-service');
 const schema='n27_'+crypto.randomBytes(8).toString('hex'),uid=()=>crypto.randomUUID();
 let conn,created=false;
 const q=(sql,args)=>conn.query(sql,args);
 const adapter={query:q,getClient:async()=>({query:q,release(){}})};
 const selectedMarket=process.env.KOMERCE_N27_TEST_MARKET;
 const markets=selectedMarket?[selectedMarket]:['KM','CM','CG'];
 beforeAll(async()=>{
  if(markets.some(market=>!['KM','CM','CG'].includes(market)))throw Error('INVALID_TEST_MARKET');
  const url=new URL(process.env.DATABASE_URL);
  if(!['127.0.0.1','localhost','::1'].includes(url.hostname))throw Error('N27_LOCAL_TEST_ONLY');
  require('../helpers/e2eDbKit').assertTestDatabase(process.env.DATABASE_URL);
  if(process.env.KOMERCE_N27_ISOLATED_TEST==='1'&&(url.hostname!=='127.0.0.1'||url.port!=='5433'||url.pathname!=='/komerce_n38_test'||process.env.NODE_ENV!=='test'||process.env.KOMERCE_ENV!=='test'||!['KM','CM','CG'].includes(selectedMarket)))throw Error('N27_DEDICATED_TEST_TARGET_REQUIRED');
  conn=await db.getClient();await q('CREATE SCHEMA '+schema);created=true;await q('SET search_path TO '+schema);
  for(const sql of [
   'CREATE TABLE users(id uuid PRIMARY KEY)',
   'CREATE TABLE markets(id uuid PRIMARY KEY,currency text)',
   'CREATE TABLE orders(id uuid PRIMARY KEY,reference text,user_id uuid,market_id uuid,relais_id uuid,status text,payment_mode text,payment_status text,total_kmf numeric(14,2),fx_snapshot jsonb,stripe_payment_id text,paypal_capture_id text)',
   'CREATE TABLE products(id uuid PRIMARY KEY,name text)',
   'CREATE TABLE order_items(id uuid PRIMARY KEY,order_id uuid,product_id uuid,quantity int,qty_collected int DEFAULT 0,qty_refunded int DEFAULT 0,price_kmf numeric(14,2),created_at timestamptz DEFAULT now())',
   'CREATE TABLE parcels(id uuid PRIMARY KEY,status text,cancelled_at timestamptz,created_at timestamptz DEFAULT now())',
   'CREATE TABLE parcel_items(id uuid PRIMARY KEY,parcel_id uuid,order_item_id uuid,quantity int,qty_received int,qty_collected int DEFAULT 0,created_at timestamptz DEFAULT now())',
   'CREATE TABLE purchase_orders(id uuid PRIMARY KEY,order_item_id uuid,status text)',
   'CREATE TABLE purchase_lines(id uuid PRIMARY KEY,purchase_order_id uuid,order_item_id uuid,cancelled_at timestamptz)',
   'CREATE TABLE v_purchase_line_progress(order_item_id uuid,cancelled boolean,received_quantity int,effective_quantity int,po_status text)',
   'CREATE TABLE incidents(id uuid PRIMARY KEY,order_id uuid,order_item_id uuid,incident_type text,details jsonb)',
   'CREATE TABLE international_shipment_relay_receipts(order_item_id uuid,incident_id uuid,expected_qty int,received_qty int)',
   'CREATE TABLE cash_collections(id uuid PRIMARY KEY,order_id uuid,relais_id uuid,amount_kmf numeric(14,2))',
   'CREATE TABLE mobile_money_transactions(id uuid PRIMARY KEY,order_id uuid,market_id uuid,provider text,currency text,minor_unit int,amount_minor bigint,external_transaction_id text,status text)',
   'CREATE TABLE refund_execution_intents(id uuid PRIMARY KEY,order_id uuid,status text)',
   'CREATE TABLE order_item_refund_reservations(id uuid PRIMARY KEY,order_id uuid,order_item_id uuid,quantity int,status text)',
   'CREATE TABLE refunds(id uuid PRIMARY KEY,order_id uuid,refund_type text)'
  ])await q(sql);
  const migration=fs.readFileSync(path.join(__dirname,'../../migrations/416_fable_local_item_refund_reservations.sql'),'utf8');
  await q(migration.replace(/public\./g,schema+'.'));
 });
 afterAll(async()=>{
  if(conn){await conn.query('RESET search_path').catch(()=>{});if(created)await conn.query('DROP SCHEMA '+schema+' CASCADE');conn.release();}
  await db.pool.end().catch(()=>{});
 });
 async function fixture(phase,market){
  const order=uid(),item=uid(),handed=uid(),product=uid(),marketId=uid(),relay=uid(),admin={id:uid(),role:'admin'},incident=uid(),capture=uid(),parcel=uid(),po=uid(),line=uid(),ref='N27-'+uid();
  const local=market==='KM',currency=local?'KMF':'XAF',rail=local?'cash_relais':'mobile_money';
  await q('INSERT INTO users VALUES($1)',[admin.id]);await q('INSERT INTO markets VALUES($1,$2)',[marketId,currency]);
  await q("INSERT INTO orders(id,reference,user_id,market_id,relais_id,status,payment_mode,payment_status,total_kmf,fx_snapshot) VALUES($1,$2,$3,$4,$5,'available',$6,'paid',10000,$7)",[order,ref,admin.id,marketId,relay,rail,JSON.stringify({market:{market_id:marketId,currency,minor_unit:0,amount_text:local?'10000':'250000'}})]);
  await q("INSERT INTO products VALUES($1,'Fixture N27')",[product]);
  await q('INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf) VALUES($1,$2,$3,2,1000),($4,$2,$3,1,1000)',[item,order,product,handed]);
  await q("INSERT INTO parcels(id,status) VALUES($1,'available')",[parcel]);
  await q('INSERT INTO parcel_items(id,parcel_id,order_item_id,quantity,qty_received) VALUES($1,$2,$3,1,1)',[uid(),parcel,handed]);
  await q('BEGIN');try{await collectPickupUnits(conn,[{order_item_id:handed,quantity:1}]);await q('COMMIT');}catch(e){await q('ROLLBACK');throw e;}
  // Distinct line never handed over; supplier shortage evidence is synthetic
  // test data only. F3/F2 are separately seeded, never cleared by the runner.
  await q("INSERT INTO incidents VALUES($1,$2,$3,'reconciliation_error',$4)",[incident,order,item,JSON.stringify({type:'supplier_shortage',missing_quantity:2})]);
  if(phase==='F2'){
   await q("INSERT INTO purchase_orders VALUES($1,$2,'notified')",[po,item]);await q('INSERT INTO purchase_lines VALUES($1,$2,$3,NULL)',[line,po,item]);
   await q("INSERT INTO v_purchase_line_progress VALUES($1,false,0,2,'notified')",[item]);
  }
  if(phase==='F3'){
   const transit=uid();await q("INSERT INTO parcels(id,status) VALUES($1,'in_transit')",[transit]);
   await q('INSERT INTO parcel_items(id,parcel_id,order_item_id,quantity,qty_received) VALUES($1,$2,$3,2,0)',[uid(),transit,item]);
  }
  if(local)await q('INSERT INTO cash_collections VALUES($1,$2,$3,10000)',[capture,order,relay]);
  else await q("INSERT INTO mobile_money_transactions VALUES($1,$2,$3,$4,'XAF',0,250000,$5,'succeeded')",[capture,order,marketId,market==='CM'?'orange_money':'mtn_momo','SYNTHETIC-N27-'+capture]);
  const read=()=>readN27RemnantContext({orderReference:ref,actor:admin,db:adapter});
  const input={orderId:order,orderItemId:item,incidentId:incident,operationKey:uid(),quantity:2,reason:'Reliquat fournisseur attesté dans la fixture',actor:admin,db:adapter};
  const reserve=(more={})=>reserveN27Remnant({...input,...more});
  const facts=async()=>({items:(await q('SELECT id,qty_collected,qty_refunded FROM order_items WHERE order_id=$1 ORDER BY id',[order])).rows,reservations:(await q('SELECT count(*)::int n FROM local_item_refund_reservations WHERE order_id=$1',[order])).rows[0].n,refunds:(await q('SELECT count(*)::int n FROM refunds WHERE order_id=$1',[order])).rows[0].n});
  return {order,item,handed,incident,currency,local,read,reserve,facts};
 }
 const qualifyMarket=async market=>{
  for(const phase of ['F3','F2','F1']){
   const f=await fixture(phase,market),before=await f.facts();
   expect(before.items.find(x=>x.id===f.handed).qty_collected).toBe(1);
   const context=await f.read();expect(context.items.find(x=>x.id===f.item).phase).toBe(phase);
   expect(context.candidates.map(x=>x.order_item_id)).not.toContain(f.handed);
   if(phase!=='F1'){
    expect(context.candidates).toEqual([]);
    await expect(f.reserve()).rejects.toMatchObject({code:phase==='F3'?'N27_TRANSPORT_PENDING':'N27_SUPPLIER_COMMITMENT_PENDING'});
    expect(await f.facts()).toEqual(before);continue;
   }
   expect(context.candidates).toEqual([expect.objectContaining({order_item_id:f.item,incident_id:f.incident,available_quantity:2})]);
   await expect(f.reserve({quantity:3})).rejects.toMatchObject({code:'LOCAL_REFUND_SHORTAGE_EXCEEDED'});
   await expect(f.reserve({orderItemId:f.handed,quantity:1})).rejects.toMatchObject({code:'LOCAL_REFUND_LINE_NOT_ELIGIBLE'});
   expect(await f.facts()).toEqual(before);
   const result=await f.reserve();expect(result).toMatchObject({status:'reserved',paid:false,amountMinor:f.local?'2000':'50000',currency:f.currency});
   expect(await f.reserve()).toMatchObject({reservationId:result.reservationId,replayed:true,paid:false});
   expect(await f.facts()).toEqual({...before,reservations:1});
   await expect(q('UPDATE order_items SET qty_collected=1 WHERE id=$1',[f.item])).rejects.toThrow(/LOCAL_ITEM_REFUND_QTY_RESERVED_NOT_COLLECTABLE/);
   expect(await f.facts()).toEqual({...before,reservations:1});
  }
 };
 if(selectedMarket)test(TEST,()=>qualifyMarket(selectedMarket));
 else test.each(markets)(`${TEST} [%s]`,qualifyMarket);
});
