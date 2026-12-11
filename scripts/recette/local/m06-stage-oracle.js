/** @komerce-arch-lite
 * @role g6-local-m06-independent-stage-oracle
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Independent process read-only PG validation of the bound M06 order and V2 lineage.
 * @impact-areas recette, orders, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const {graphFor}=require('../canonical/stage-registry');
const ids=graphFor('M06').order;
const check=(v,code)=>{if(!v)throw Error(code)};
async function verify(x){
 const index=ids.indexOf(x.stage);check(index>0&&path.isAbsolute(x.root)&&path.basename(x.root)==='komerce-runtime-main-'+x.sha.slice(0,9),'LOCAL_ORACLE_TARGET_INVALID');
 const req=createRequire(path.join(x.root,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:x.pg,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 const q=async(s,p=[])=>(await db.query(s,p)).rows;
 const one=async(s,p,code)=>{const a=await q(s,p);check(a.length===1,code);return a[0];};
 const since=s=>index>=ids.indexOf(s);
 const at=s=>x.stage===s;
 const exact=(a,k)=>a.length===3&&a.every((r,i)=>Number(r[k])===i+1);
 async function runtime(){
  const [h,v,fp,socket]=await Promise.all([fetch('http://127.0.0.1:3917/health',{redirect:'error'}).then(r=>r.json()),fetch('http://127.0.0.1:3917/health/version',{redirect:'error'}).then(r=>r.json()),req('./services/target-identity').computeDbFingerprint(db),q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro")]);
  check(h.target?.db_fingerprint===x.fp&&h.target.identity?.komerce_env==='test'&&!h.target.identity.railway_environment&&v.commit===x.sha&&v.flags?.stripe_mode==='test'&&fp.fingerprint===x.fp&&socket[0].name==='komerce_m06_test'&&socket[0].host==='127.0.0.1'&&Number(socket[0].port)===5433&&socket[0].ro==='on','LOCAL_ORACLE_TARGET_DRIFT');
 }
 try{
  await db.connect();await runtime();
  const id=x.order.id,ref=x.order.reference;
  const o=await one(`SELECT o.id,o.reference,o.reference_v2_unit_count,o.status::text,o.payment_status::text,o.payment_mode::text,o.total_kmf,o.relais_id,o.simulation_scope,m.code AS market
   FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1`,[id],'LOCAL_ORACLE_ORDER_MISSING');
  check(o.reference===ref&&req('./services/order-reference-v2').parseReference(ref)?.ordinal===0&&Number(o.reference_v2_unit_count)===3&&o.market==='KM'&&o.relais_id===x.fixture.relay_id&&o.simulation_scope===null&&o.payment_mode==='cash_relais'&&o.payment_status==='paid'&&Number(o.total_kmf)===Number(x.order.total_kmf),'LOCAL_ORACLE_ORDER_DRIFT');
  const units=await q('SELECT u.ordinal,u.item_ordinal,i.product_id,i.sku_id,i.quantity,i.fulfillment_source::text FROM order_reference_units u JOIN order_items i ON i.id=u.order_item_id AND i.order_id=u.order_id WHERE u.order_id=$1 ORDER BY u.ordinal',[id]);
  check(exact(units,'ordinal')&&units.every((u,i)=>Number(u.item_ordinal)===i+1&&u.product_id===x.fixture.product_id&&u.sku_id===x.fixture.sku_id&&Number(u.quantity)===3&&u.fulfillment_source==='IMPORT'),'LOCAL_ORACLE_V2_UNIT_DRIFT');
  const cash=await one("SELECT (SELECT count(*)::int FROM cash_collections WHERE order_id=$1) AS n,(SELECT count(*)::int FROM cash_confirmation_controls WHERE order_id=$1 AND state='CONFIRMED') AS c,(SELECT count(*)::int FROM local_stock_allocations WHERE order_id=$1) AS local_count",[id],'LOCAL_ORACLE_CASH_QUERY');
  check(cash.n===1&&cash.c===1&&cash.local_count===0,'LOCAL_ORACLE_CASH_DRIFT');
  let po=null,shipment=null;
  if(since('HUB_PO')){
   po=await one(`SELECT po.id,po.status::text,po.trigger_mode,po.supplier_id,pl.id AS line_id,pl.product_sku_id,pl.quantity,pl.confirmed_quantity,pl.supplier_unit_price,pl.supplier_currency,
    (SELECT count(*)::int FROM supplier_execution_payments e WHERE e.purchase_order_id=po.id) external_payments,
    (SELECT coalesce(sum(v.received_quantity),0)::int FROM v_purchase_line_progress v WHERE v.line_id=pl.id) received
    FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1`,[id],'LOCAL_ORACLE_PO_NOT_UNIQUE');
   check(po.id===x.po_id&&po.trigger_mode==='manual'&&po.supplier_id===x.fixture.supplier_id&&po.product_sku_id===x.fixture.sku_id&&Number(po.quantity)===3&&Number(po.supplier_unit_price)===25&&po.supplier_currency==='AED'&&po.external_payments===0,'LOCAL_ORACLE_PO_DRIFT');
   check(po.status===(since('M06_RECEIVING')?'hub_received':since('M06_MANUAL_PURCHASE')?'confirmed':'draft'),'LOCAL_ORACLE_PO_STATUS_DRIFT');
   const auth=await q("SELECT a.authorization_type,a.amount,a.currency,u.email FROM purchase_order_authorizations a JOIN users u ON u.id=a.decided_by WHERE a.purchase_order_id=$1",[po.id]);
   for(const [type,needed] of [['purchase_commitment',since('HUB_COMMITMENT')],['supplier_payment',since('M06_PAYMENT_AUTHORIZATION')]]){
    const records=auth.filter(a=>a.authorization_type===type);check(records.length===(needed?1:0)&&(!needed||Number(records[0].amount)===75&&records[0].currency==='AED'&&records[0].email===x.director_email),'LOCAL_ORACLE_AUTHORIZATION_DRIFT');
   }
   const executions=await q('SELECT seller_supplier_id,quantity,amount,currency,proof_ref FROM manual_purchase_executions WHERE purchase_order_id=$1',[po.id]);
   check(executions.length===(since('M06_MANUAL_PURCHASE')?1:0),'LOCAL_ORACLE_EXECUTION_COUNT_DRIFT');
   if(executions.length){const e=executions[0];check(e.seller_supplier_id===x.fixture.supplier_id&&Number(e.quantity)===3&&Number(e.amount)===75&&e.currency==='AED'&&e.proof_ref==='SIMULATED-LOCAL-M06-PURCHASE-'+ref&&Number(po.confirmed_quantity)===3,'LOCAL_ORACLE_MANUAL_EXECUTION_DRIFT');}
   check(Number(po.received)===(since('M06_RECEIVING')?3:0),'LOCAL_ORACLE_HUB_RECEIPT_DRIFT');
  }
  const labels=await q('SELECT ordinal,label_id FROM order_reference_unit_labels WHERE order_id=$1 ORDER BY ordinal',[id]);
  const receipts=await q('SELECT ordinal,shipment_receipt_id,local_scan_id FROM order_reference_unit_receipts WHERE order_id=$1 ORDER BY ordinal',[id]);
  const pickups=await q('SELECT reference_ordinal,collection_scan_id FROM pickup_client_session_items WHERE order_id=$1 ORDER BY reference_ordinal',[id]);
  if(since('M06_DIRECT_COMBOX'))check(exact(labels,'ordinal')&&new Set(labels.map(z=>z.label_id)).size===3,'LOCAL_ORACLE_LABEL_DRIFT');
  if(at('M06_DIRECT_COMBOX'))check(x.report?.after?.state==='PACKED'&&x.report.after.quantity===3&&x.report.after.label_scan_count===3,'LOCAL_ORACLE_KOMBOX_REPORT_DRIFT');
  const stageMap={M06_SHIPMENT_HANDOVER:'handed_over',M06_FORWARDER:'arrived',M06_CUSTOMS:'local_delivery',M06_RELAY_RECEIPT:'relay_received'};
  if(stageMap[x.stage]){
   const c=x.report?.checkpoint;
   check(c?.order_id===id&&c.order_reference===ref&&c.po_id===po.id&&c.quantity===3&&c.stage===stageMap[x.stage]&&c.shipment_ref==='G6-M06-EXP-'+ref,'LOCAL_ORACLE_SHIPMENT_CHECKPOINT_DRIFT');
   shipment=await one('SELECT id,stage,transport_mode FROM international_shipments WHERE id=$1',[c.shipment_id],'LOCAL_ORACLE_SHIPMENT_NOT_FOUND');
   check(shipment.stage===stageMap[x.stage]&&shipment.transport_mode==='sea','LOCAL_ORACLE_SHIPMENT_STAGE_DRIFT');
  }
  if(since('M06_RELAY_RECEIPT'))check(exact(receipts,'ordinal')&&receipts.every(r=>r.shipment_receipt_id&&!r.local_scan_id),'LOCAL_ORACLE_RELAY_RECEIPT_DRIFT');
  if(at('M06_RELAY_RECEIPT'))check(o.status==='available','LOCAL_ORACLE_AVAILABLE_DRIFT');
  if(since('M06_CLIENT_PICKUP'))check(o.status==='collected'&&exact(pickups,'reference_ordinal')&&pickups.every(r=>r.collection_scan_id),'LOCAL_ORACLE_PICKUP_DRIFT');
  if(at('M06_SAV_ORACLE'))check(x.report?.screen?.remaining_returnable===3&&x.report.screen.sav_create_post_count===0&&x.report.screen.dossier_opened===false,'LOCAL_ORACLE_SAV_REPORT_DRIFT');
  await runtime();
  return {stage_id:x.stage,order_id:id,order_reference:ref,independent_pg_readback:true,order_status:o.status,paid:true,po_id:po?.id||null,po_status:po?.status||null,shipment_stage:shipment?.stage||null,ordinals:[1,2,3],label_ordinals:labels.map(v=>Number(v.ordinal)),receipt_ordinals:receipts.map(v=>Number(v.ordinal)),pickup_ordinals:pickups.map(v=>Number(v.reference_ordinal)),external_supplier_payment_rows:po?.external_payments||0,certified:false};
 }finally{await db.end().catch(()=>{});}
}
if(require.main===module)verify(JSON.parse(fs.readFileSync(0,'utf8'))).then(r=>console.log(JSON.stringify(r))).catch(e=>{const m=String(e.message||'');console.error(/^[A-Z0-9_]+$/.test(m)?m:'LOCAL_STAGE_ORACLE_QUERY_FAILED');process.exitCode=1;});
module.exports={verify};
