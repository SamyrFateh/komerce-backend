#!/usr/bin/env node
'use strict';
/**
 * Independent physical reproduction after whole-repo risk inspection.
 * Real distribute → sync → cancel → sync, disposable PostgreSQL 16 only.
 */
const http=require('node:http'),https=require('node:https');
const url=new URL(process.env.DATABASE_URL||'');
if(!['localhost','127.0.0.1','::1'].includes(url.hostname)||
 !/^\/kba_[0-9a-f]{18}$/.test(url.pathname)||
 process.env.NODE_ENV!=='test'||process.env.KOMERCE_DISABLE_CRONS!=='true')
 throw Error('WHOLE_REPO_PARCEL_TOOL_ERROR: disposable local DB only');
for(const m of [http,https]){
 m.request=()=>{throw Error('NO_NETWORK')};
 m.get=()=>{throw Error('NO_NETWORK')};
}
global.fetch=()=>{throw Error('NO_NETWORK')};
const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2,connectionTimeoutMillis:5000});
const appdb=require('../../db');
const {distributeOrder}=require('../../services/auto-parcel');
const {transitionParcelStatus}=require('../../services/parcel-operations');
const {syncOrderFromParcels}=require('../../services/scan-engine');
async function snapshot(c,ids){
 const sql=[
  'SELECT oi.id::text AS item_id, oi.order_id::text AS order_id,',
  'COALESCE(oi.qty_allocated,0)::int AS qty_allocated,',
  'COALESCE(oi.qty_packed,0)::int AS qty_packed,',
  'COALESCE(oi.qty_shipped,0)::int AS qty_shipped,',
  'COALESCE(oi.qty_received,0)::int AS qty_received,',
  'COALESCE(oi.qty_collected,0)::int AS qty_collected,',
  '(SELECT COALESCE(SUM(pi.qty_allocated),0)::int',
  'FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id',
  "WHERE pi.order_item_id=oi.id AND p.status<>'cancelled') AS actual_allocated_active,",
  '(SELECT COUNT(*)::int FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id',
  "WHERE pi.order_item_id=oi.id AND p.status<>'cancelled') AS membership_count_active",
  'FROM order_items oi WHERE oi.id=$1'
 ].join(' ');
 const {rows:[row]}=await c.query(sql,[ids.items.A]);
 if(!row||row.order_id!==ids.A||row.item_id!==ids.items.A)
  throw Error('CANONICAL_ROW_IDENTITY_MISSING');
 return row;
}
async function main(){
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL statement_timeout='15000ms'");
  const {rows:[m]}=await c.query("SELECT id FROM markets WHERE code='KM'");
  if(!m)throw Error('KM_MARKET_MISSING');
  const uuid=require('node:crypto').randomUUID;
  const x={order:uuid(),item:uuid(),product:uuid(),relay:uuid(),sku:uuid(),supplier:uuid(),po:uuid(),line:uuid(),alloc:uuid(),unit:uuid()};
  const ids={A:x.order,items:{A:x.item}};
 await c.query("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,'KBA V27 relay','R&D','+269000','LOCAL',$2)",[x.relay,m.id]);
 await c.query("INSERT INTO products(id,name,price_kmf,stock) VALUES($1,'KBA V27 product',5000,10)",[x.product]);
 await c.query("INSERT INTO orders(id,reference,relais_id,market_id,total_kmf,payment_mode,status,payment_status) VALUES($1,$2,$3,$4,5000,'stripe_eur','ordered','paid')",
  [x.order,'KBA27-'+x.order.slice(0,12),x.relay,m.id]);
 await c.query("INSERT INTO product_skus(id,product_id,sku,stock) VALUES($1,$2,'KBA27-SKU',10)",[x.sku,x.product]);
 await c.query("INSERT INTO order_items(id,order_id,product_id,sku_id,quantity,price_kmf,fulfillment_source) VALUES($1,$2,$3,$4,1,5000,'IMPORT')",
  [x.item,x.order,x.product,x.sku]);
 // An IMPORT membership is only eligible after real Hub reception. Seed its
 // exact purchase line and physical proof with FK/trigger enforcement enabled.
 await c.query("INSERT INTO suppliers(id,name,platform) VALUES($1,'KBA V27 supplier','noon')",[x.supplier]);
 await c.query("INSERT INTO purchase_orders(id,order_id,order_item_id,supplier_id,market_id,qty,supplier_sku,received_qty) VALUES($1,$2,$3,$4,$5,1,'KBA27-SKU',1)",
  [x.po,x.order,x.item,x.supplier,m.id]);
 await c.query("INSERT INTO purchase_lines(id,order_item_id,supplier_id,product_sku_id,supplier_sku,quantity,procurement_hub_ref,purchase_order_id) VALUES($1,$2,$3,$4,'KBA27-SKU',1,'DXB',$5)",
  [x.line,x.item,x.supplier,x.sku,x.po]);
 const identity=JSON.stringify({provider:'noon',version:1,payload:{orderId:x.po}});
 await c.query("INSERT INTO hub_purchase_allocations(id,purchase_order_id,purchase_line_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref) VALUES($1,$2,$3,$4,$5,$6,$7,'KBA27-SKU',$8::jsonb,1,$9,'KM')",
  [x.alloc,x.po,x.line,x.order,x.item,x.sku,x.supplier,identity,m.id]);
 await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state) VALUES($1,$2,'HANDLING_UNIT','RECEIVED')",[x.unit,'KBA27-'+x.unit]);
 await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,1,'RECEIVE')",[x.unit,x.alloc]);
 const {rows:[proof]}=await c.query("SELECT (SELECT COALESCE(SUM(received_quantity),0)::int FROM v_purchase_line_progress WHERE order_item_id=$1 AND NOT cancelled) AS received, (SELECT received FROM hub_item_physical_proof($1)) AS physical",[x.item]);
 if(proof.received!==1||proof.physical!==1)throw Error('V27_TOOL_ERROR: IMPORT reception not independently proven');
  const allocation=await distributeOrder(ids.A,c);
  const {rows:[p]}=await c.query([
   'SELECT p.id,p.status, COUNT(pi.id)::int AS item_count',
   'FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id',
   "WHERE pi.order_item_id=$1 AND p.status<>'cancelled'",
   'GROUP BY p.id,p.status ORDER BY p.id LIMIT 1'
  ].join(' '),[ids.items.A]);
  if(!p||p.item_count<1||!allocation)
   throw Error('REAL_ALLOCATION_NOT_CREATED');
  // The actual receipt establishes the physical proof. Read back the full
  // allocated line after the canonical writer; do not manufacture quantities.
  // Receipt preparation is SQL fixture setup, not an HTTP packing claim.
  const qtySet=await c.query(
   'SELECT qty_allocated FROM parcel_items WHERE parcel_id=$1 AND order_item_id=$2',
   [p.id,ids.items.A]);
  if(qtySet.rowCount!==1||Number(qtySet.rows[0].qty_allocated)<1)
   throw Error('PHYSICAL_ALLOCATED_QUANTITY_FIXTURE_NOT_VALID');
  await syncOrderFromParcels(c,ids.A);
  const before=await snapshot(c,ids);
  const cancelled=await transitionParcelStatus(c,p.id,'cancelled');
  if(cancelled?.ok!==true)throw Error('REAL_CANCEL_NOT_ACCEPTED '+JSON.stringify(cancelled));
  const intermediate=await snapshot(c,ids);
  await syncOrderFromParcels(c,ids.A);
  const after=await snapshot(c,ids);
  if(before.qty_allocated<1||before.actual_allocated_active<1||
     after.membership_count_active!==0||after.actual_allocated_active!==0)
   throw Error('INDEPENDENT_REPRODUCTION_PRECONDITIONS_FAILED '+JSON.stringify({before,intermediate,after,allocation}));
  console.log('WHOLE_REPO_PARCEL_PHYSICAL '+JSON.stringify({
   contract:'komerce-real-parcel-resync-observation/v1',
   scenario:'ASSIGN_SYNC_CANCEL_LAST_ACTIVE_PARCEL_RESYNC',
   ownerServices:['services/auto-parcel.js','services/parcel-operations.js',
    'services/scan-engine.js'],
   realOwnersExecuted:true,canonicalPg:true,networkBlocked:true,
   containsNoProductionData:true,before,intermediate,after,
   allocatedParcelFixturePreparedBySQL:true,
   parcelAllocationHttpPathExecuted:false,
   allReadsFromPostgres:true,realCancellationAccepted:true
  }));
 }finally{
  await c.query('ROLLBACK').catch(()=>{});
  c.release();
  await Promise.allSettled([pool.end(),appdb.pool.end()]);
 }
}
main().catch(e=>{console.error('WHOLE_REPO_PARCEL_CHILD_TOOL_ERROR '+(e.stack||e.message));process.exitCode=2});
