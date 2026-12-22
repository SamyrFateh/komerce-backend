/** @komerce-arch-lite
 * @role sourcing-qualified-continuity-write
 * @domain sourcing
 * @layer service
 * @owner backend-core
 * @purpose Configuration de la politique et approbation explicite liée à la preuve.
 * @db-read products, product_skus, suppliers, sourcing_observations, sourcing_captures, sourcing_resolution_bindings, supplier_offer_continuity_policies, supplier_offer_continuity_approvals
 * @db-write supplier_offer_continuity_policies, supplier_offer_continuity_approvals
 * @impact-areas sourcing, purchasing
 */
'use strict';
const {createHash}=require('node:crypto');
const db=require('../db');
const {resolveSupplierSource,SOURCE_STATUS}=require('./supplier-source-resolution');
const {resolveCanonicalUnitForProductSku}=require('./sourcing-canonical-unit-product-sku-resolution');
const {identitiesMatch}=require('./suppliers/supplier-order-identity');
const {evaluateOfferContinuity}=require('./sourcing-offer-continuity');
const {readQualifiedContinuity}=require('./sourcing-qualified-continuity-read');
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const human=p=>['local','whatsapp'].includes(p);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
function validatePolicy(body={}) {
 const {max_age_ms,renew_before_ms}=body;
 if(!Number.isSafeInteger(max_age_ms)||max_age_ms<=0||!Number.isSafeInteger(renew_before_ms)||renew_before_ms<0||renew_before_ms>=max_age_ms)throw fail('CONTINUITY_POLICY_INVALID',400);
 return {max_age_ms,renew_before_ms};
}
function actorId(actor){if(!uuid(actor?.id))throw fail('CONTINUITY_ACTOR_REQUIRED',403);return actor.id;}
function reviewToken(row,obs,policy){return createHash('sha256').update(JSON.stringify([row.id,row.supplier_id,obs.observation_id,policy?.max_age_ms??null,policy?.renew_before_ms??null])).digest('hex');}
async function loadScope(client,productRef,sku,{resolve=resolveSupplierSource,canonical=resolveCanonicalUnitForProductSku}={}){
 if(typeof productRef!=='string'||!productRef.trim()||typeof sku!=='string'||!sku.trim())throw fail('CONTINUITY_REFERENCE_REQUIRED',400);
 const {rows}=await client.query(`SELECT k.id,k.product_id,k.supplier_unit_ref,k.supplier_order_identity,k.sku,p.product_ref
 FROM product_skus k JOIN products p ON p.id=k.product_id
 WHERE p.product_ref=$1 AND k.sku=$2 AND k.is_active=TRUE`,[productRef,sku]);
 if(rows.length!==1)throw fail('CONTINUITY_SKU_NOT_UNIQUE',404);
 const row=rows[0],identity=row.supplier_order_identity,supplierId=identity?.payload?.supplier_id;
 if(!human(identity?.provider)||!uuid(supplierId)||!row.supplier_unit_ref)throw fail('CONTINUITY_MANUAL_IDENTITY_REQUIRED');
 const source=await resolve(client,{productId:row.product_id,provider:identity.provider,requiredSupplierId:supplierId});
 if(source.status!==SOURCE_STATUS.RESOLVED||source.mapping?.supplier_id!==supplierId||source.mapping?.system_key==='central_hub')throw fail('CONTINUITY_SUPPLIER_NOT_QUALIFIED');
 const unit=await canonical(row.id,client.query.bind(client));
 if(unit.status!=='RESOLVED'||unit.supplier_unit_ref!==row.supplier_unit_ref||!identitiesMatch(unit.supplier_order_identity,identity))throw fail('CONTINUITY_CANONICAL_UNIT_INVALID');
 return {...row,supplier_id:supplierId,canonical_unit_id:unit.canonical_unit_id};
}
async function loadObservation(client,row){
 const {rows:[obs]}=await client.query(`SELECT o.observation_id,o.normalized,o.observed_at,o.principal_ref,c.source_id,c.status AS capture_status
 FROM sourcing_resolution_bindings rb JOIN sourcing_observations o ON o.observation_id=rb.observation_id
 JOIN sourcing_captures c ON c.capture_id=o.capture_id
 WHERE rb.canonical_entity_id=$1 AND rb.ended_at IS NULL AND o.grain::text='unit'
 ORDER BY o.observed_at DESC,o.observation_id DESC LIMIT 1`,[row.canonical_unit_id]);
 if(!obs||!['complete','partial'].includes(obs.capture_status))throw fail('CONTINUITY_OBSERVATION_UNVERIFIED');
 const facts=obs.normalized||{};
 if(facts.supplier_unit_ref!==row.supplier_unit_ref||!identitiesMatch(facts.supplier_order_identity,row.supplier_order_identity)||facts.supplier_order_identity?.payload?.supplier_id!==row.supplier_id)throw fail('CONTINUITY_OBSERVATION_IDENTITY_INVALID');
 return obs;
}
async function policyFor(client,row){const {rows:[p]}=await client.query('SELECT max_age_ms,renew_before_ms FROM supplier_offer_continuity_policies WHERE supplier_id=$1',[row.supplier_id]);return p?{max_age_ms:Number(p.max_age_ms),renew_before_ms:Number(p.renew_before_ms)}:null;}
function candidateVerdict(obs,policy,now){return evaluateOfferContinuity({observation:obs,policy,approved:{...obs.normalized,source_id:obs.source_id,principal_ref:obs.principal_ref},now,quantity:1});}
async function review(client,row,now=new Date().toISOString()){
 const obs=await loadObservation(client,row),policy=await policyFor(client,row),f=obs.normalized;
 const verdict=candidateVerdict(obs,policy,now);
 const continuity=await readQualifiedContinuity({query:client.query.bind(client),group:{product_sku_id:row.id,supplier_unit_ref:row.supplier_unit_ref,identity:row.supplier_order_identity,quantity:1,supplier_unit_price:f.purchase_price,supplier_currency:f.currency},supplierId:row.supplier_id,canonicalUnitId:row.canonical_unit_id,now});
 const {rows:[latestApproval]}=await client.query('SELECT observation_id FROM supplier_offer_continuity_approvals WHERE product_sku_id=$1 AND supplier_id=$2 ORDER BY approved_at DESC,id DESC LIMIT 1',[row.id,row.supplier_id]);
 return {approved_current_observation:latestApproval?.observation_id===obs.observation_id,product_ref:row.product_ref,sku:row.sku,supplier_unit_ref:row.supplier_unit_ref,policy,observed_at:obs.observed_at,purchase_price:f.purchase_price,currency:f.currency,stock_available:f.stock_available,review_token:reviewToken(row,obs,policy),candidate_verdict:verdict,continuity};
}
async function lockSupplier(client,row){const {rows:[s]}=await client.query('SELECT id FROM suppliers WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND system_key IS DISTINCT FROM \'central_hub\' FOR UPDATE',[row.supplier_id]);if(!s)throw fail('CONTINUITY_SUPPLIER_INACTIVE');}
async function savePolicy(client,row,body,actor){const p=validatePolicy(body),id=actorId(actor);await lockSupplier(client,row);await client.query(`INSERT INTO supplier_offer_continuity_policies(supplier_id,max_age_ms,renew_before_ms,configured_by) VALUES($1,$2,$3,$4)
 ON CONFLICT(supplier_id) DO UPDATE SET max_age_ms=EXCLUDED.max_age_ms,renew_before_ms=EXCLUDED.renew_before_ms,configured_by=EXCLUDED.configured_by,configured_at=now()`,[row.supplier_id,p.max_age_ms,p.renew_before_ms,id]);return p;}
async function approve(client,row,body,actor,now=new Date().toISOString()){
 const id=actorId(actor);await lockSupplier(client,row);
 const obs=await loadObservation(client,row),policy=await policyFor(client,row);
 if(typeof body?.review_token!=='string'||body.review_token!==reviewToken(row,obs,policy))throw fail('CONTINUITY_REVIEW_CHANGED');
 const v=candidateVerdict(obs,policy,now);if(!v.sellable)throw fail(v.reason);
 // No prices or identities are accepted from the request; approval references immutable evidence.
 const {rows:[existing]}=await client.query('SELECT observation_id FROM supplier_offer_continuity_approvals WHERE product_sku_id=$1 AND supplier_id=$2 ORDER BY approved_at DESC,id DESC LIMIT 1',[row.id,row.supplier_id]);
 if(existing?.observation_id===obs.observation_id)return {approved:true,reused:true};
 await client.query('INSERT INTO supplier_offer_continuity_approvals(product_sku_id,supplier_id,canonical_unit_id,observation_id,approved_by) VALUES($1,$2,$3,$4,$5)',[row.id,row.supplier_id,row.canonical_unit_id,obs.observation_id,id]);
 return {approved:true,reused:false};
}
async function operate({productRef,sku,action,body,actor,taskLeaseToken}){
 actorId(actor);const client=await db.getClient();try{
 await client.query(action==='review'?'BEGIN ISOLATION LEVEL REPEATABLE READ':'BEGIN ISOLATION LEVEL READ COMMITTED');
 let row=await loadScope(client,productRef,sku);
 if(action==='policy'||action==='approve'){
   await lockSupplier(client,row);
   const fresh=await loadScope(client,productRef,sku);
   if(fresh.supplier_id!==row.supplier_id||fresh.canonical_unit_id!==row.canonical_unit_id||fresh.id!==row.id)throw fail('CONTINUITY_REVIEW_CHANGED');
   row=fresh;
   await require('./global-task-leases').guard(client,'sourcing_supplier',row.supplier_id,actor.id,taskLeaseToken);
 }
 const result=action==='review'?await review(client,row):action==='policy'?await savePolicy(client,row,body,actor):action==='approve'?await approve(client,row,body,actor):(()=>{throw fail('CONTINUITY_ACTION_INVALID',400);})();
 if(action==='policy'||action==='approve')await require('./global-task-leases').release(client,'sourcing_supplier',row.supplier_id,actor.id,taskLeaseToken);
 await client.query('COMMIT');return result;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
// Exclusive à la remise à zéro d'usine locale: les SKU vont être supprimés.
// Les observations canoniques et les politiques fournisseurs restent intactes.
async function purgeLocalFactoryApprovals(client,{mode,actor}={}) {
 const {env}=require('../middleware/require-non-production').resolveRuntimeEnvironment();
 if(mode!=='factory'||actor?.role!=='admin'||!['development','test'].includes(env)||
    process.env.RAILWAY_ENVIRONMENT_ID||process.env.RAILWAY_ENVIRONMENT_NAME)throw fail('LOCAL_FACTORY_RESET_REQUIRED',403);
 // PostgreSQL uuid accepts legacy IDs (including the seeded local administrator).
 // The authenticated maintenance actor need not have an RFC version/variant;
 // keep the stricter actorId guard on offer policy and approval writes.
 if(typeof actor.id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(actor.id)||actor.id==='00000000-0000-0000-0000-000000000000')throw fail('CONTINUITY_ACTOR_REQUIRED',403);
 const result=await client.query('DELETE FROM supplier_offer_continuity_approvals');
 return result.rowCount;
}
module.exports={operate,validatePolicy,reviewToken,candidateVerdict,loadScope,loadObservation,savePolicy,approve,review,purgeLocalFactoryApprovals};
