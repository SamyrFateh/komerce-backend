/** @komerce-arch-lite
 * @role g6-local-c04-fixture-admission
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Read-only proof of the exact synthetic three-seller C04 fixture before a dedicated local runtime admission.
 * @impact-areas recette, sourcing, purchasing, safety
 */
'use strict';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PREFIX='E2E-M06-C04-';
const FIXTURE='M06-C04-LOCAL';
const check=(v,code)=>{if(!v)throw Error(code)};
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
async function inspect({db,req,env,identity}){
 const ids=configuredSkuIds(env);
 const [target]= (await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro")).rows;
 check(target?.name==='komerce_m06_test'&&target.host==='127.0.0.1'&&Number(target.port)===5433&&target.ro==='on','LOCAL_C04_READ_ONLY_LOCAL_REQUIRED');
 const f=await req('./services/target-identity').computeDbFingerprint(db);
 check(f.database===target.name&&f.fingerprint===identity.db_fingerprint,'LOCAL_C04_DB_FINGERPRINT_DRIFT');
 const {rows}=await db.query(`SELECT k.id sku_id,k.sku,k.source,k.is_active sku_active,k.stock,k.supplier_sku,k.supplier_unit_ref,k.supplier_order_identity identity,
 p.id product_id,p.product_ref,p.lifecycle_status,p.is_active product_active,p.is_available product_available,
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
 const {checkQualifiedCheckout}=req('./services/checkout-qualified-supplier-guard');
 const {evaluateCanonicalProcurementReadiness}=req('./services/suppliers/canonical-unit-purchasing-gate');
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
  units.push({product_id:r.product_id,sku_id:r.sku_id,supplier_id:r.supplier_id,canonical_unit_id:ready.canonical_unit_id,supplier_unit_ref:r.supplier_unit_ref,quantity:1,unit_price:ready.money.unit_price,currency:ready.money.currency});
 }
 const end=await req('./services/target-identity').computeDbFingerprint(db);
 check(end.database===target.name&&end.fingerprint===identity.db_fingerprint,'LOCAL_C04_DB_FINGERPRINT_DRIFT');
 return {status:'SYNTHETIC_TRIPLET_QUALIFIED_READ_ONLY',market:'KM',units,expected_purchase_orders:3,scope:'FIXTURE_ADMISSION_ONLY',runtime_admitted:false,execution_authorized:false,external_effects:false};
}
module.exports={configuredSkuIds,assertTriplet,assertEvidence,inspect};
