/** @komerce-arch-lite
 * @role g6-local-c04-qualified-fixtures
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Exact qualified synthetic C04 fixture and order verification; no database writes or provider calls.
 * @db-read orders, order_items, markets, product_skus, products, suppliers, product_market_price_drafts, product_market_exposure, local_stock, supplier_offer_continuity_approvals, sourcing_observations, sourcing_captures, sourcing_resolution_bindings, purchase_lines
 * @db-write none
 * @impact-areas recette, sourcing, purchasing, safety
 */
'use strict';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PREFIX='E2E-M06-C04-';
const FIXTURE='M06-C04-LOCAL';
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code,status:403})};
const manual=p=>['local','whatsapp'].includes(p);
const prefix=v=>typeof v==='string'&&v.startsWith(PREFIX)&&v.length>PREFIX.length;
function configuredSkuIds(env){
 const ids=String(env.KOMERCE_LOCAL_C04_SKU_IDS||'').split(',').map(x=>x.trim().toLowerCase());
 check(ids.length===3&&ids.every(x=>UUID.test(x))&&new Set(ids).size===3,'LOCAL_C04_EXACT_THREE_FIXTURE_SKUS_REQUIRED');
 return ids.sort();
}
function assertTriplet(rows,ids){
 check(Array.isArray(rows)&&rows.length===3&&ids.length===3,'LOCAL_C04_FIXTURE_COUNT');
 check(JSON.stringify(rows.map(r=>r.sku_id).sort())===JSON.stringify([...ids].sort()),'LOCAL_C04_FIXTURE_ID_DRIFT');
 for(const field of ['product_id','supplier_id','product_ref','sku_id','supplier_unit_ref'])
  check(new Set(rows.map(r=>r[field])).size===3,'LOCAL_C04_FIXTURE_DISTINCT_'+field.toUpperCase());
 for(const r of rows){
  check(UUID.test(r.product_id)&&UUID.test(r.supplier_id)&&prefix(r.product_ref)&&prefix(r.sku)&&prefix(r.supplier_name)&&prefix(r.supplier_unit_ref)&&prefix(r.supplier_sku),'LOCAL_C04_SYNTHETIC_IDENTITY_REQUIRED');
  check(r.platform===r.identity?.provider&&manual(r.platform)&&r.identity.payload?.supplier_id===r.supplier_id&&r.system_key===null&&r.supplier_active===true&&r.supplier_deleted_at===null,'LOCAL_C04_SUPPLIER_SCOPE');
  check(r.source==='SUPPLIER'&&r.sku_active===true&&r.product_active===true&&r.product_available===true&&r.lifecycle_status==='active'&&r.commercial_exposure==='ENABLED'&&r.local_stock_exposed===false&&Number.isSafeInteger(Number(r.stock))&&Number(r.stock)>=1&&Number(r.market_price)>0&&r.market_currency==='KMF','LOCAL_C04_SELLABLE_FIXTURE_REQUIRED');
 }
 return true;
}
function assertEvidence(r,e){
 check(e?.approval_bound===true&&e?.latest_bound===true&&e.approval_grain==='unit'&&e.latest_grain==='unit','LOCAL_C04_EVIDENCE_BINDING_REQUIRED');
 for(const k of ['approved','latest']){
  const x=e[k];
  check(x&&x.source_id==='manual:'+r.platform+':'+r.supplier_unit_ref&&x.principal_ref===r.supplier_id&&x.status==='complete'&&x.stats?.fixture===FIXTURE&&x.stats?.simulated===true&&x.raw_fragment?.fixture===FIXTURE&&x.raw_fragment?.simulated===true,'LOCAL_C04_SYNTHETIC_PROVENANCE_REQUIRED');
 }
 return true;
}
function enabled(env=process.env){return env.KOMERCE_LOCAL_C04_ENABLED==='1';}
function fixtureSetHash(env=process.env){return require('node:crypto').createHash('sha256').update(configuredSkuIds(env).join(',')).digest('hex');}
async function readTriplet(db,env=process.env){
 const ids=configuredSkuIds(env);
 const {rows}=await db.query(`SELECT k.id sku_id,k.sku,k.source,k.is_active sku_active,k.stock,k.supplier_sku,k.supplier_unit_ref,k.supplier_order_identity identity,
 p.id product_id,p.product_ref,p.name product_name,p.lifecycle_status,p.is_active product_active,p.is_available product_available,k.variant_combo,
 s.id supplier_id,s.name supplier_name,s.platform,s.system_key,s.is_active supplier_active,s.deleted_at supplier_deleted_at,
 d.amount market_price,d.currency market_currency,e.commercial_exposure,
 EXISTS(SELECT 1 FROM local_stock ls WHERE ls.product_id=p.id AND ls.market_id=m.id AND ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED') local_stock_exposed
 FROM product_skus k JOIN products p ON p.id=k.product_id
 JOIN suppliers s ON s.id::text=k.supplier_order_identity->'payload'->>'supplier_id'
 JOIN markets m ON m.code='KM' AND m.is_active
 JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE'
 JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id
 WHERE k.id=ANY($1::uuid[]) ORDER BY k.id`,[ids]);
 assertTriplet(rows,ids);
 const {checkQualifiedCheckout}=require('../../../services/checkout-qualified-supplier-guard');
 const {evaluateCanonicalProcurementReadiness}=require('../../../services/suppliers/canonical-unit-purchasing-gate');
 const units=[];
 for(const r of rows){
  const qualified=await checkQualifiedCheckout({client:db,items:[{product_id:r.product_id,_resolved_sku_id:r.sku_id,quantity:1,_fulfillment_source:'IMPORT'}]});
  check(qualified?.ok===true,'LOCAL_C04_CANONICAL_CHECKOUT_REFUSED');
  const ready=await evaluateCanonicalProcurementReadiness({productSkuId:r.sku_id,quantity:1,soldIdentity:r.identity,query:db.query.bind(db),adapters:{}});
  check(ready?.ready===true&&ready.provider===r.platform&&ready.supplier_unit_ref===r.supplier_unit_ref&&ready.place_order_invoked===false&&ready.preflight===null&&Number(ready.money?.unit_price)>0&&['AED','EUR','USD','KMF','PLN'].includes(ready.money?.currency),'LOCAL_C04_CANONICAL_READINESS_REFUSED');
  const {rows:ev}=await db.query(`SELECT
    ao.grain::text approval_grain,lo.grain::text latest_grain,
    EXISTS(SELECT 1 FROM sourcing_resolution_bindings b WHERE b.observation_id=ao.observation_id AND b.canonical_entity_id=a.canonical_unit_id AND b.ended_at IS NULL) approval_bound,
    EXISTS(SELECT 1 FROM sourcing_resolution_bindings b WHERE b.observation_id=lo.observation_id AND b.canonical_entity_id=a.canonical_unit_id AND b.ended_at IS NULL) latest_bound,
    jsonb_build_object('source_id',ac.source_id,'principal_ref',ao.principal_ref,'status',ac.status,'stats',ac.stats,'raw_fragment',ao.raw_fragment) approved,
    jsonb_build_object('source_id',lc.source_id,'principal_ref',lo.principal_ref,'status',lc.status,'stats',lc.stats,'raw_fragment',lo.raw_fragment) latest
    FROM supplier_offer_continuity_approvals a JOIN sourcing_observations ao ON ao.observation_id=a.observation_id
    JOIN sourcing_captures ac ON ac.capture_id=ao.capture_id
    JOIN LATERAL (SELECT o.* FROM sourcing_resolution_bindings rb JOIN sourcing_observations o ON o.observation_id=rb.observation_id
      WHERE rb.canonical_entity_id=a.canonical_unit_id AND rb.ended_at IS NULL AND o.grain::text='unit'
      ORDER BY o.observed_at DESC,o.observation_id DESC LIMIT 1) lo ON TRUE
    JOIN sourcing_captures lc ON lc.capture_id=lo.capture_id
    WHERE a.product_sku_id=$1 AND a.supplier_id=$2 AND a.canonical_unit_id=$3 ORDER BY a.approved_at DESC,a.id DESC LIMIT 1`,[r.sku_id,r.supplier_id,ready.canonical_unit_id]);
  check(ev.length===1,'LOCAL_C04_SYNTHETIC_EVIDENCE_MISSING');assertEvidence(r,ev[0]);
  units.push({product_id:r.product_id,product_ref:r.product_ref,name:r.product_name,sku_id:r.sku_id,variant_combo:r.variant_combo||{},supplier_id:r.supplier_id,supplier_name:r.supplier_name,supplier_platform:r.platform,canonical_unit_id:ready.canonical_unit_id,canonical_unit:ready.canonical_unit,supplier_unit_ref:r.supplier_unit_ref,identity:ready.identity,quantity:1,market_price:Number(r.market_price),unit_price:ready.money.unit_price,currency:ready.money.currency});
 }
 return units;
}
function assertOrderRows(rows,units,orderId){
 check(Array.isArray(rows)&&rows.length===3&&units.length===3&&new Set(rows.map(r=>r.id)).size===3&&new Set(rows.map(r=>r.sku_id)).size===3,'LOCAL_C04_EXACT_ORDER_TRIPLET_REQUIRED');
 check(rows.every(r=>r.order_id===orderId&&r.market==='KM'&&r.simulation_scope==='G6-LOCAL'&&r.fulfillment_source==='IMPORT'&&Number(r.quantity)===1&&units.some(u=>u.sku_id===r.sku_id&&u.product_id===r.product_id)),'LOCAL_C04_ORDER_LINE_SCOPE');
 return true;
}
async function assertOrder(db,orderId,env=process.env){
 check(enabled(env),'LOCAL_C04_RUNTIME_DISABLED');
 // Reuse the existing local environment, DB fingerprint, marked buyer,
 // immutable scope event and paid-cash/no-wallet guard. No alternate scope.
 await require('../../../services/g6-local-recipe-scope-guard').assertPaidOrder(db,orderId,env);
 const units=await readTriplet(db,env);
 const {rows}=await db.query(`SELECT i.id,i.order_id,i.product_id,i.sku_id,i.quantity,i.fulfillment_source,
   o.simulation_scope,m.code market FROM order_items i JOIN orders o ON o.id=i.order_id
   JOIN markets m ON m.id=o.market_id WHERE o.id=$1 ORDER BY i.id`,[orderId]);
 assertOrderRows(rows,units,orderId);
 return {units,rows};
}
function assertPoFacts(rows,po,c,order,allLines){
 check(po?.trigger_mode==='manual'&&Array.isArray(rows)&&rows.length===1&&allLines.length===1,'LOCAL_C04_SINGLE_SELLER_PO_REQUIRED');
 const r=rows[0],line=allLines[0],u=order.units.find(x=>x.sku_id===r.product_sku_id);
 check(u&&line.id===r.line_id&&line.cancelled_at===null&&line.order_item_id===order.rows.find(i=>i.sku_id===u.sku_id)?.id,'LOCAL_C04_PO_LINE_SCOPE');
 check(r.simulation_scope==='G6-LOCAL'&&r.payment_mode==='cash_relais'&&r.payment_status==='paid'&&Number(r.wallet_applied_kmf)===0&&c.buyers.has(String(r.user_id).toLowerCase())&&r.buyer_marked===true&&r.scope_event===true,'LOCAL_C04_PO_BUYER_SCOPE');
 check(r.supplier_id===po.supplier_id&&u.supplier_id===po.supplier_id&&r.supplier_active===true&&r.supplier_deleted===false&&r.supplier_system_key===null&&manual(r.provider)&&r.provider===r.supplier_platform&&r.provider===u.supplier_platform&&r.supplier_unit_ref===u.supplier_unit_ref&&Number(r.quantity)===1&&Number(r.supplier_unit_price)===u.unit_price&&r.supplier_currency===u.currency&&r.external_execution===false,'LOCAL_C04_PO_QUOTE_OR_SUPPLIER_DRIFT');
 check(require('../../../services/suppliers/supplier-order-identity').identitiesMatch(line.supplier_order_identity,u.identity),'LOCAL_C04_PO_IDENTITY_DRIFT');
 return u;
}
async function assertPo(db,po,rows,c,env=process.env){
 check(rows.length===1,'LOCAL_C04_SINGLE_SELLER_PO_REQUIRED');
 const order=await assertOrder(db,rows[0].order_id,env);
 const {rows:allLines}=await db.query('SELECT id,order_item_id,cancelled_at,supplier_order_identity FROM purchase_lines WHERE purchase_order_id=$1 ORDER BY id',[po.id]);
 return assertPoFacts(rows,po,c,order,allLines);
}
async function snapshot(db,orderId,exactSku,quantity,env=process.env){
 const order=await assertOrder(db,orderId,env),u=order.units.find(x=>x.sku_id===exactSku.id);
 check(u&&Number(quantity)===1&&u.supplier_unit_ref===exactSku.supplier_unit_ref&&require('../../../services/suppliers/supplier-order-identity').identitiesMatch(u.identity,exactSku.supplier_order_identity),'LOCAL_C04_SNAPSHOT_IDENTITY_DRIFT');
 return {unit_price:u.unit_price,currency:u.currency,canonical_unit_id:u.canonical_unit_id,canonical_unit:u.canonical_unit,supplier_unit_ref:u.supplier_unit_ref,supplier_order_identity:u.identity,preflight:null,provenance:'QUALIFIED_SYNTHETIC_C04_LOCAL',live_preflight_performed:false};
}
function assertConfirmation(simulation,body,confirmations){
 check(simulation?.qualified_c04===true&&body?.simulated===true&&body.seller_supplier_id===simulation.supplier_id&&body.channel==='in_person'&&body.executions==null&&body.variance_reason==null&&Array.isArray(body.lines)&&body.lines.length===1&&confirmations.length===1&&confirmations[0].confirmedQuantity===1&&confirmations[0].price===simulation.unit_price&&confirmations[0].currency===simulation.currency,'LOCAL_C04_CONFIRMATION_EXACT_QUOTE_REQUIRED');
 return true;
}
module.exports={enabled,fixtureSetHash,configuredSkuIds,assertTriplet,assertEvidence,readTriplet,assertOrderRows,assertOrder,assertPoFacts,assertPo,snapshot,assertConfirmation};
