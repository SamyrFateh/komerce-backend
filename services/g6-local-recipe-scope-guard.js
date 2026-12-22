/** @komerce-arch-lite
 * @role g6-local-recipe-scope-guard
 * @domain recette
 * @layer service
 * @owner backend-core
 * @purpose Explicit test-only admission of local checkout and manual fixed-quote supplier simulation.
 * @db-read orders, order_items, purchase_lines, purchase_orders, suppliers, users, e2e_test_accounts, order_cost_entry_events, supplier_execution_orders, supplier_execution_payments
 * @db-write none
 * @impact-areas recette, checkout, purchasing, safety
 */
'use strict';
const {computeDbFingerprint}=require('./target-identity');
const SCOPE='G6-LOCAL',TAG='[SIMULATED / LOCAL ONLY]';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const reject=code=>Object.assign(new Error(code),{code,status:403});
function requireFact(v,code){if(!v)throw reject(code);}
function enabled(env=process.env){return env.KOMERCE_LOCAL_RECIPE_ENABLED==='1';}
function ids(raw){const xs=String(raw||'').split(',').map(x=>x.trim().toLowerCase());requireFact(xs.length>0&&xs.every(x=>UUID.test(x))&&new Set(xs).size===xs.length,'LOCAL_RECIPE_ACTOR_ALLOWLIST_INVALID');return new Set(xs);}
function config(env=process.env){
 requireFact(enabled(env)&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='test'&&!Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&env[k]),'LOCAL_RECIPE_ENV_FORBIDDEN');
 requireFact(/^[a-f0-9]{24}$/.test(env.KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT||''),'LOCAL_RECIPE_FINGERPRINT_REQUIRED');
 const buyers=ids(env.KOMERCE_LOCAL_RECIPE_BUYER_IDS),hub=ids(env.KOMERCE_LOCAL_RECIPE_HUB_IDS);
 requireFact([...buyers].every(id=>!hub.has(id)),'LOCAL_RECIPE_ACTOR_ROLE_OVERLAP');
 return {fingerprint:env.KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT,buyers,hub};
}
async function attest(executor,env=process.env){
 const c=config(env);
 const {rows:[t]}=await executor.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port");
 // P16 is a separately isolated local instance. Never infer admission merely
 // from a *_test database name or from a client-supplied field.
 const p16=String(env.PORT)==='3918'||t?.name==='komerce_p16_test';
 let p16Config=false;
 if(p16){
  try{
   const url=new URL(env.DATABASE_URL);
   p16Config=String(env.PORT)==='3918'&&/^http:\/\/127\.0\.0\.1:3918\/?$/.test(env.FRONTEND_URL||'')&&
     ['postgres:','postgresql:'].includes(url.protocol)&&url.hostname==='127.0.0.1'&&url.port==='5433'&&url.pathname==='/komerce_p16_test'&&!url.search&&!url.hash;
  }catch{/* Fail closed. */}
 }
 requireFact(t?.name===(p16?'komerce_p16_test':'komerce_m06_test')&&t.host==='127.0.0.1'&&Number(t.port)===5433&&(!p16||p16Config),'LOCAL_RECIPE_DB_FORBIDDEN');
 const f=await computeDbFingerprint(executor);
 requireFact(f.database===t.name&&f.fingerprint===c.fingerprint,'LOCAL_RECIPE_DB_FINGERPRINT_DRIFT');
 return c;
}
async function marked(executor,id,role,allowed){
 requireFact(UUID.test(String(id||''))&&allowed.has(String(id).toLowerCase()),'LOCAL_RECIPE_ACTOR_NOT_ALLOWED');
 const {rows}=await executor.query("SELECT u.id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.id=$1 AND u.role=$2 AND lower(u.email) LIKE '%@komerce.test'",[id,role]);
 requireFact(rows.length===1&&String(rows[0].id)===String(id),'LOCAL_RECIPE_ACTOR_NOT_MARKED');
}
async function checkout(executor,user,body,env=process.env){
 if(!enabled(env))return false;
 const c=await attest(executor,env);
 requireFact(user?.role==='client','LOCAL_RECIPE_CLIENT_REQUIRED');
 await marked(executor,user.id,'client',c.buyers);
 requireFact(body?.payment_mode==='cash_relais'&&!body.use_wallet&&!body.stripe_payment_intent&&!body.share_token&&
   (body.pickup_code_recipient===undefined||body.pickup_code_recipient==='buyer')&&
   (!body.tracking_phone||body.tracking_phone===user.phone)&&
   Array.isArray(body.items)&&body.items.length>0&&body.items.every(i=>Number.isSafeInteger(Number(i?.quantity))&&Number(i.quantity)>0),'LOCAL_RECIPE_CHECKOUT_CASH_ONLY');
 return true;
}
async function assertPaidOrder(executor,orderId,env=process.env){
 const c=await attest(executor,env);
 requireFact(UUID.test(String(orderId||'')),'LOCAL_RECIPE_ORDER_ID_REQUIRED');
 const {rows}=await executor.query(`SELECT o.id,o.user_id,o.simulation_scope,o.payment_mode,o.payment_status::text,
    COALESCE(o.wallet_applied_kmf,0) wallet_applied_kmf,
    EXISTS(SELECT 1 FROM order_cost_entry_events e WHERE e.order_id=o.id AND e.event_type='simulation_scope_assigned' AND e.new_value->>'simulation_scope'=$2 AND e.actor_id=o.user_id) scope_event
    FROM orders o WHERE o.id=$1`,[orderId,SCOPE]);
 const o=rows[0];
 requireFact(rows.length===1&&o.simulation_scope===SCOPE&&o.payment_mode==='cash_relais'&&o.payment_status==='paid'&&Number(o.wallet_applied_kmf)===0&&o.scope_event===true,'LOCAL_RECIPE_PAID_ORDER_SCOPE');
 await marked(executor,o.user_id,'client',c.buyers);
 return true;
}
async function assertNoExternalSupplierPayment(executor,poId){
 // A persisted local marker remains prohibited even if the feature flag or
 // runtime is later switched off. Inspect all lines, including cancelled ones.
 const {rows}=await executor.query(`SELECT 1 FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id WHERE pl.purchase_order_id=$1 AND o.simulation_scope=$2 LIMIT 1`,[poId,SCOPE]);
 requireFact(rows.length===0,'LOCAL_RECIPE_EXTERNAL_PAYMENT_FORBIDDEN');
}
function assertPoRows(rows,po,c,{allowQualifiedHuman=false}={}){
 requireFact(po?.trigger_mode==='manual'&&Array.isArray(rows)&&rows.length>0,'LOCAL_RECIPE_PO_MANUAL_REQUIRED');
 requireFact(new Set(rows.map(r=>r.order_id)).size===1&&new Set(rows.map(r=>r.line_id)).size===rows.length,'LOCAL_RECIPE_PO_ORDER_SCOPE');
 requireFact(rows.every(r=>r.simulation_scope===SCOPE&&r.payment_mode==='cash_relais'&&r.payment_status==='paid'&&Number(r.wallet_applied_kmf)===0&&
   c.buyers.has(String(r.user_id).toLowerCase())&&r.buyer_marked===true&&r.scope_event===true),'LOCAL_RECIPE_PO_BUYER_SCOPE');
 requireFact(rows.every(r=>r.supplier_id===po.supplier_id&&r.supplier_active===true&&r.supplier_deleted===false&&
   r.supplier_system_key!=='central_hub'&&typeof r.provider==='string'&&r.provider===r.supplier_platform&&r.provider!=='ebay'&&(allowQualifiedHuman||!['local','whatsapp'].includes(r.provider))&&
   r.supplier_unit_ref&&r.product_sku_id&&Number.isSafeInteger(Number(r.quantity))&&Number(r.quantity)>0&&Number(r.supplier_unit_price)>0&&/^[A-Z]{3}$/.test(r.supplier_currency||'')),'LOCAL_RECIPE_FIXED_QUOTE_REQUIRED');
 requireFact(new Set(rows.map(r=>r.supplier_currency)).size===1,'LOCAL_RECIPE_PO_CURRENCY_MIXED');
 requireFact(rows.every(r=>r.external_execution===false),'LOCAL_RECIPE_EXTERNAL_EXECUTION_EXISTS');
 return true;
}
async function assertPo(executor,po,{actor=null,readOnly=false,env=process.env}={}){
 const c=await attest(executor,env);
 if(!readOnly){requireFact(actor?.role==='agent_hub','LOCAL_RECIPE_HUB_ACTOR_REQUIRED');await marked(executor,actor.id,'agent_hub',c.hub);}
 const {rows}=await executor.query(`SELECT pl.id line_id,o.id order_id,o.user_id,o.simulation_scope,o.payment_mode,o.payment_status::text,
    COALESCE(o.wallet_applied_kmf,0) wallet_applied_kmf,pl.supplier_id,pl.product_sku_id,pl.quantity,pl.supplier_unit_ref,pl.supplier_unit_price,pl.supplier_currency,pl.supplier_sku,pl.supplier_order_identity,
    pl.supplier_order_identity->>'provider' provider,s.platform supplier_platform,s.system_key supplier_system_key,s.is_active supplier_active,(s.deleted_at IS NOT NULL) supplier_deleted,
    EXISTS(SELECT 1 FROM e2e_test_accounts e JOIN users u ON u.id=e.user_id WHERE e.user_id=o.user_id AND u.role='client' AND lower(u.email) LIKE '%@komerce.test') buyer_marked,
    EXISTS(SELECT 1 FROM order_cost_entry_events e WHERE e.order_id=o.id AND e.event_type='simulation_scope_assigned' AND e.new_value->>'simulation_scope'=$2 AND e.actor_id=o.user_id) scope_event,
    (EXISTS(SELECT 1 FROM supplier_execution_orders e WHERE e.purchase_order_id=$1) OR EXISTS(SELECT 1 FROM supplier_execution_payments e WHERE e.purchase_order_id=$1)) external_execution
    FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id
    LEFT JOIN suppliers s ON s.id=pl.supplier_id WHERE pl.purchase_order_id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.id`,[po.id,SCOPE]);
 // Preserve every local isolation guard. A human vendor is admitted
 // only on the ordinary exact-unit readiness and continuity authorities,
 // not on synthetic provenance, fixture IDs or an extra environment flag.
 const human=rows.length>0&&rows.every(r=>['local','whatsapp'].includes(r.provider));
 assertPoRows(rows,po,c,{allowQualifiedHuman:human});
 if(human){
  requireFact(rows.length===1&&rows[0].supplier_system_key===null,'LOCAL_RECIPE_HUMAN_SINGLE_LINE_REQUIRED');
  const r=rows[0],group={product_sku_id:r.product_sku_id,supplier_sku:r.supplier_sku,
    supplier_unit_ref:r.supplier_unit_ref,identity:r.supplier_order_identity,quantity:Number(r.quantity),
    supplier_unit_price:r.supplier_unit_price,supplier_currency:r.supplier_currency};
  const {checkQualifiedManualGroups}=require('./purchasing-qualified-manual-preflight');
  const {evaluateCanonicalProcurementReadiness}=require('./suppliers/canonical-unit-purchasing-gate');
  const {readQualifiedContinuity}=require('./sourcing-qualified-continuity-read');
  const query=executor.query.bind(executor);
  const verdicts=await checkQualifiedManualGroups({groups:[group],supplierId:po.supplier_id,evaluate:async g=>{
    const ready=await evaluateCanonicalProcurementReadiness({productSkuId:g.product_sku_id,quantity:g.quantity,soldIdentity:g.identity,query,adapters:{}});
    if(!ready?.ready||ready.preflight!==null||ready.place_order_invoked!==false)return {ready:false,reason:'LOCAL_RECIPE_HUMAN_READINESS_REFUSED'};
    const continuity=await readQualifiedContinuity({query,group:g,supplierId:po.supplier_id,canonicalUnitId:ready.canonical_unit_id});
    return continuity?.sellable?ready:{ready:false,reason:continuity?.reason||'CONTINUITY_UNAVAILABLE'};
  }});
  requireFact(verdicts.length===1&&verdicts[0].ready===true,'LOCAL_RECIPE_HUMAN_QUALIFICATION_REQUIRED');
 }
 return {scope:SCOPE,reference:po.id,tag:TAG,supplierOrderRef:'SIM-LOCAL-'+po.id,purchaseProof:'SIM-LOCAL-ACHAT-'+po.id,sellerLabel:'SIMULATED-LOCAL-FOURNISSEUR-'+po.id,...(human?{qualified_human:true,supplier_id:po.supplier_id,unit_price:Number(rows[0].supplier_unit_price),currency:rows[0].supplier_currency,quantity:Number(rows[0].quantity)}:{})};
}
async function readEligibility(executor,po,env=process.env){
 try{const proof=await assertPo(executor,po,{readOnly:true,env});return {eligible:true,scope:SCOPE,...(proof.qualified_human?{qualified_human:true}:{})};}
 catch(e){return {eligible:false,scope:SCOPE,reason:/^LOCAL_(?:RECIPE|C04)_[A-Z0-9_]+$/.test(e?.code||'')?e.code:'LOCAL_RECIPE_READ_FAILED'};}
}
// SAV des commandes de recette (decision proprietaire 17/11 etendue le 21/12 a P16 atteste) :
// staging -> toutes ; P16 atteste (activation + base/port/empreinte) -> reelles + G6-LOCAL des acheteurs marques ; sinon reelles seules (fail-closed).
async function returnScopeSql(executor,env=process.env){
 if(String(env.KOMERCE_ENV||'').toLowerCase()==='staging')return '(o.simulation_scope IS NULL OR o.simulation_scope IS NOT NULL)';
 if(!enabled(env)||String(env.NODE_ENV||'').toLowerCase()==='production')return 'o.simulation_scope IS NULL';
 let c;try{c=await attest(executor,env);}catch{return 'o.simulation_scope IS NULL';}
 const buyers=[...c.buyers].filter(x=>UUID.test(x));if(!buyers.length)return 'o.simulation_scope IS NULL';
 return "(o.simulation_scope IS NULL OR (o.simulation_scope='"+SCOPE+"' AND o.user_id IN ("+buyers.map(x=>"'"+x+"'::uuid").join(',')+")))";
}
module.exports={SCOPE,TAG,enabled,config,attest,returnScopeSql,checkout,assertPaidOrder,assertNoExternalSupplierPayment,assertPoRows,assertPo,readEligibility};
