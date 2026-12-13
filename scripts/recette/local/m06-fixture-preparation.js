/** @komerce-arch-lite
 * @role g6-local-m06-fixture-preparation
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Prepare only the existing synthetic M06 fixture; preserve immutable supplier evidence and never mutate orders.
 * @impact-areas recette, sourcing
 */
'use strict';
const REF='E2E-M06-DUO1-LOCAL',SKU='E2E-M06-DUO1-SKU';
const SELLER='E2E-M06-DUO1-SUPPLIER (fixture locale)',SOURCE='manual:local:E2E-M06-DUO1';
const UNIT='E2E-M06-DUO1-REF-U',SUPPLIER_SKU='E2E-M06-DUO1-REF',PRODUCT='E2E-M06-DUO1-SP';
const check=(condition,code)=>{if(!condition)throw Error(code)};
const queryRows=async(db,sql,args=[]) => (await db.query(sql,args)).rows;
const qualifiedReason=r=>r?.ok===true?'PASS':String(r?.body?.reason||r?.body?.code||'REFUSED');
function assertSyntheticHistory({history,scope,old,identity,stock,imports,identitiesMatch}){
 check(history.length===3&&history.every(h=>h.source_id===SOURCE&&h.status==='complete'&&
 h.principal_ref===scope.supplier_id&&h.raw_fragment?.fixture==='M06-LOCAL'&&h.raw_fragment?.simulated===true&&
 h.stats?.fixture==='M06-LOCAL'&&h.stats?.import_id),'LOCAL_FIXTURE_PROVENANCE_INVALID');
 const po=history.find(h=>h.grain==='product'),oo=history.find(h=>h.grain==='offer'),uo=history.find(h=>h.grain==='unit');
 check(po&&oo&&uo&&po.source_ref===PRODUCT&&oo.source_ref===PRODUCT+'-offer'&&uo.source_ref===UNIT&&
 po.parent_observation_id===null&&oo.parent_observation_id===po.observation_id&&uo.parent_observation_id===oo.observation_id&&
 uo.observation_id===old.observation_id&&uo.canonical_entity_id===scope.canonical_unit_id,'LOCAL_FIXTURE_ANCESTRY_INVALID');
 const facts=uo.normalized;
 check(facts.supplier_unit_ref===UNIT&&facts.supplier_sku===SUPPLIER_SKU&&facts.purchase_price===25&&facts.currency==='AED'&&
 facts.availability==='available'&&facts.is_active===true&&identitiesMatch(facts.supplier_order_identity,identity)&&
 Number.isSafeInteger(stock)&&stock>=3&&stock<=50,'LOCAL_FIXTURE_FACTS_INVALID');
 check(imports.length===1&&imports[0].product_id===scope.product_id&&imports[0].supplier_product_id===PRODUCT&&imports[0].supplier_name===SELLER&&
 imports[0].source_type==='manual'&&imports[0].notes==='M06 fixture locale simulee','LOCAL_FIXTURE_IMPORT_INVALID');
 return [po,oo,uo];
}
async function loadScope(db,services,historical){
 const rows=await queryRows(db,`SELECT p.id AS product_id,p.product_ref,p.lifecycle_status,p.is_active,p.is_available,p.inventory_model,
 k.id AS sku_id,k.sku,k.stock,k.is_active AS sku_active,k.supplier_order_identity,
 s.id AS supplier_id,s.name AS supplier_name,s.platform,s.is_active AS supplier_active,s.deleted_at,
 ps.supplier_price_aed,d.amount,d.currency,e.commercial_exposure
 FROM products p JOIN product_skus k ON k.product_id=p.id AND k.sku=$2
 JOIN suppliers s ON s.id=p.procurement_supplier_id
 JOIN product_suppliers ps ON ps.product_id=p.id AND ps.supplier_id=s.id AND ps.is_active AND ps.deleted_at IS NULL
 JOIN markets m ON m.code='KM' AND m.is_active
 JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE'
 JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id
 WHERE p.product_ref=$1 FOR UPDATE OF p,k,s`,[REF,SKU]);
 check(rows.length===1,'LOCAL_FIXTURE_SCOPE_NOT_UNIQUE');const c=rows[0];
 check(c.product_ref===REF&&c.sku===SKU&&c.inventory_model==='SKU'&&c.is_active===true&&c.is_available===true&&
 ['candidate','active'].includes(c.lifecycle_status)&&c.sku_active===true&&Number.isSafeInteger(Number(c.stock))&&Number(c.stock)>=3&&Number(c.stock)<=50&&
 c.supplier_name===SELLER&&c.platform==='local'&&c.supplier_active===true&&!c.deleted_at&&Number(c.supplier_price_aed)===25&&
 c.supplier_order_identity?.provider==='local'&&c.supplier_order_identity?.payload?.supplier_id===c.supplier_id&&
 Number(c.amount)===10000&&c.currency==='KMF'&&c.commercial_exposure==='ENABLED','LOCAL_FIXTURE_SCOPE_INVALID');
 const scope=await services.continuity.loadScope(db,REF,SKU);
 check(scope.id===c.sku_id&&scope.product_id===c.product_id&&scope.supplier_id===c.supplier_id&&scope.supplier_unit_ref===UNIT&&
 services.identitiesMatch(scope.supplier_order_identity,c.supplier_order_identity),'LOCAL_FIXTURE_CANONICAL_SCOPE_DRIFT');
 // The standard preparation remains forbidden after any V2 order. The dedicated
 // historical retest admits only a completely reconciled archive and an empty new journal.
 if(historical){
  check(c.lifecycle_status==='active','LOCAL_RETEST_FIXTURE_NOT_ACTIVE');
  const {cache,identity}=historical,{retestHistory,assertRetestOrders}=require('./m06-stage-checkpoint');
  const fs=require('node:fs'),path=require('node:path'),journal=require('./recipe-journal');
  const dir=path.join(cache,'m06-permanent-'+identity.db_fingerprint);
  const initial=JSON.parse(fs.readFileSync(path.join(dir,'000000.json'),'utf8')).event.context;
  check(initial.sha===identity.sha&&initial.db_fingerprint===identity.db_fingerprint&&initial.scenario_id==='M06'&&initial.market==='KM','LOCAL_RETEST_NEW_JOURNAL_DRIFT');
  const state=journal.inspect(dir,initial);
  check(state.completed.length===0&&!state.pending&&!state.order&&state.next_stage==='BUYER','LOCAL_RETEST_NEW_JOURNAL_NOT_EMPTY');
  const campaigns=retestHistory(cache,identity);
  check(campaigns.length>0,'LOCAL_RETEST_HISTORY_REQUIRED');
  const rows=await queryRows(db,"SELECT DISTINCT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.reference_v2_unit_count,(SELECT COALESCE(sum(oi.qty_collected),0)::int FROM order_items oi WHERE oi.order_id=o.id) AS collected_units,(SELECT count(*)::int FROM pickup_client_session_items p WHERE p.order_id=o.id AND p.collection_scan_id IS NOT NULL) AS collection_proofs FROM orders o JOIN order_items i ON i.order_id=o.id WHERE i.product_id=$1 AND o.reference_v2_unit_count IS NOT NULL",[c.product_id]);
  const account=await queryRows(db,"SELECT o.user_id,o.relais_id FROM orders o JOIN users u ON u.id=o.user_id AND u.email='g6-e2e-60bc319d@komerce.test' WHERE o.id=$1",[campaigns[0].state.order.order_id]);
  check(account.length===1,'LOCAL_RETEST_CLIENT_SCOPE_DRIFT');
  assertRetestOrders(rows,campaigns,c,account[0]);
  check((await queryRows(db,"SELECT 1 FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[account[0].user_id,account[0].relais_id])).length===0,'LOCAL_RETEST_ACTIVE_PICKUP_SESSION');
 }else{
  check((await queryRows(db,'SELECT 1 FROM orders o JOIN order_items i ON i.order_id=o.id WHERE i.product_id=$1 AND o.reference_v2_unit_count IS NOT NULL LIMIT 1',[c.product_id])).length===0,'LOCAL_EXISTING_V2_ORDER_RECONCILE_FIRST');
 }
 check((await queryRows(db,"SELECT 1 FROM local_stock ls JOIN markets m ON m.id=ls.market_id WHERE ls.product_id=$1 AND m.code='KM' AND ls.commercial_exposure='ENABLED' LIMIT 1",[c.product_id])).length===0,'LOCAL_FIXTURE_LOCAL_STOCK_UNEXPECTED');
 const old=await services.continuity.loadObservation(db,scope);
 check(old.source_id===SOURCE&&old.principal_ref===c.supplier_id&&old.capture_status==='complete','LOCAL_FIXTURE_SOURCE_SCOPE');
 const policies=await queryRows(db,'SELECT max_age_ms,renew_before_ms FROM supplier_offer_continuity_policies WHERE supplier_id=$1',[c.supplier_id]);
 check(policies.length===1&&Number(policies[0].max_age_ms)===86400000&&Number(policies[0].renew_before_ms)===21600000,'LOCAL_FIXTURE_POLICY_DRIFT');
 const history=await queryRows(db,`SELECT o.observation_id,o.grain::text AS grain,o.source_ref,o.principal_ref,o.parent_observation_id,
 o.normalized,o.raw_fragment,o.capture_id,rb.canonical_entity_id,cap.source_id,cap.status,cap.stats
 FROM sourcing_observations o JOIN sourcing_resolution_bindings rb ON rb.observation_id=o.observation_id AND rb.ended_at IS NULL
 JOIN sourcing_captures cap ON cap.capture_id=o.capture_id
 WHERE o.capture_id=(SELECT capture_id FROM sourcing_observations WHERE observation_id=$1) ORDER BY o.grain`,[old.observation_id]);
 const importId=history.find(h=>h.grain==='unit')?.stats?.import_id;
 const imports=await queryRows(db,"SELECT i.id,i.supplier_name,i.source_type,i.notes,sc.product_id,sc.supplier_product_id FROM supplier_catalog_imports i JOIN sourcing_candidates sc ON sc.import_id=i.id AND sc.product_id=$2 AND sc.supplier_product_id=$3 AND sc.state='imported_to_catalog' WHERE i.id::text=$1",[String(importId||''),c.product_id,PRODUCT]);
 const lineage=assertSyntheticHistory({history,scope,old,identity:c.supplier_order_identity,stock:Number(c.stock),imports,identitiesMatch:services.identitiesMatch});
 return {c,scope,old,lineage};
}
async function renew(db,{c,scope,old,lineage},continuity){
 const [po,oo,uo]=lineage;
 const [cap]=await queryRows(db,"INSERT INTO sourcing_captures(source_id,status,completed_at,stats) VALUES($1,'complete',NOW(),$2::jsonb) RETURNING capture_id",
 [SOURCE,JSON.stringify({...uo.stats,fixture:'M06-LOCAL',simulated:true,renewal_of:uo.capture_id})]);
 const created=[];
 for(const [prev,parent] of [[po,null],[oo,'product'],[uo,'offer']]){
  const norm=prev.grain==='unit'?{...prev.normalized,stock_available:Number(c.stock)}:prev.normalized;
  const parentId=parent?created.find(z=>z.grain===parent)?.observation_id:null;
  check(!parent||parentId,'LOCAL_FIXTURE_RENEWAL_PARENT_MISSING');
  const [obs]=await queryRows(db,`INSERT INTO sourcing_observations(capture_id,grain,source_ref,principal_ref,parent_observation_id,observed_at,normalized,raw_fragment)
   VALUES($1,$2,$3,$4,$5,NOW(),$6::jsonb,$7::jsonb) RETURNING observation_id,observed_at`,
   [cap.capture_id,prev.grain,prev.source_ref,c.supplier_id,parentId,JSON.stringify(norm),JSON.stringify({fixture:'M06-LOCAL',simulated:true,renewal_of:prev.observation_id,source:'LOCAL_SYNTHETIC_STOCK'})]);
  const [decision]=await queryRows(db,`INSERT INTO sourcing_resolution_decisions(decision_type,grain,observation_id,canonical_entity_id,actor_type,actor_ref,rationale,evidence_snapshot)
   VALUES('LINK',$1,$2,$3,'system','M06-LOCAL','Renouvellement fixture synthetique locale, aucune observation externe',$4::jsonb) RETURNING decision_id`,
   [prev.grain,obs.observation_id,prev.canonical_entity_id,JSON.stringify({fixture:'M06-LOCAL',simulated:true,prior_observation:prev.observation_id})]);
  await db.query('INSERT INTO sourcing_resolution_bindings(observation_id,grain,canonical_entity_id,asserted_by_decision_id) VALUES($1,$2,$3,$4)',
   [obs.observation_id,prev.grain,prev.canonical_entity_id,decision.decision_id]);
  created.push({grain:prev.grain,observation_id:obs.observation_id,canonical_entity_id:prev.canonical_entity_id});
 }
 const latest=await continuity.loadObservation(db,scope);
 check(latest.observation_id===created.find(z=>z.grain==='unit').observation_id&&latest.source_id===SOURCE&&
 Number(latest.normalized.stock_available)===Number(c.stock),'LOCAL_FIXTURE_RENEWAL_READBACK_FAILED');
 return {old_observation_id:old.observation_id,new_capture_id:cap.capture_id,observations:created,simulated:true};
}
async function prepareSynthetic({db,services,assertRuntime,historical=null}){
 // Caller is responsible for a pinned, separately attested writable local connection and exclusive host lock.
 // Re-attest before taking locks and immediately before commit.
 await assertRuntime();
 await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 try{
  await db.query("SELECT pg_advisory_xact_lock(hashtext('komerce:local:m06:fixture'))");
  const bound=await loadScope(db,services,historical);
  const c=bound.c;
  const items=[{product_id:c.product_id,_resolved_sku_id:c.sku_id,quantity:3,_fulfillment_source:'IMPORT'}];
  let result=await services.checkQualifiedCheckout({client:db,items});
  const before=qualifiedReason(result);
  let renewal=null;
  if(before==='OBSERVATION_EXPIRED'){
   renewal=await renew(db,bound,services.continuity);
   result=await services.checkQualifiedCheckout({client:db,items});
  }
  check(result?.ok===true,'LOCAL_FIXTURE_QUALIFICATION_REFUSED_'+qualifiedReason(result));
  // Lifecycle normalization is restricted to this already-active, synthetic seed. Never approve a real product.
  let normalized=false;
  if(c.lifecycle_status==='candidate'){
   const changed=await queryRows(db,"UPDATE products SET lifecycle_status='active' WHERE id=$1 AND product_ref=$2 AND lifecycle_status='candidate' AND is_active=TRUE AND is_available=TRUE AND procurement_supplier_id=$3 RETURNING id",[c.product_id,REF,c.supplier_id]);
   check(changed.length===1,'LOCAL_FIXTURE_LIFECYCLE_UPDATE_FAILED');normalized=true;
  }
  check((await services.checkQualifiedCheckout({client:db,items}))?.ok===true,'LOCAL_FIXTURE_POSTCHECK_REFUSED');
  await assertRuntime();
  await db.query('COMMIT');
  return {mode:'LOCAL_SYNTHETIC_FIXTURE_ONLY',product_id:c.product_id,sku_id:c.sku_id,qualification_before:before,qualification_after:'PASS',renewal,lifecycle_normalized:normalized,
   policy_unchanged:true,approval_unchanged:true,orders_mutated:false,media_mutated:false,execution_authorized:false,verdict:'NOT_PROVEN'};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
}
module.exports={assertSyntheticHistory,prepareSynthetic};
