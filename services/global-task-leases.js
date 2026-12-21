/**
 * @komerce-arch
 * @role          global-task-leases
 * @domain        logistics
 * @layer         service
 * @criticality   high
 * @purpose       Périmètre global Finance/Sourcing et réservation du dossier par acteur habilité.
 * @inputs        executor, actor, resource_identity, session_token
 * @outputs       global_scope, lease_state
 * @depends       services/hub-task-leases.js, middleware/require-sourcing-global-authority.js, services/supplier-payment-settlement-service.js, services/sourcing-qualified-continuity-write.js
 * @used-by       services/supplier-payment-settlement-service.js, services/sourcing-qualified-continuity-write.js
 * @db-read       dashboard_global_access_grants, users, supplier_execution_payments, suppliers, hub_task_leases
 * @db-write      none
 * @db-txn        owns_transaction_for_change_otherwise_caller_transaction
 * @doctrine      coordination_only_no_business_authorization
 * @impact-areas  finance, sourcing, logistics
 * @version       2026-12
 */
'use strict';
// Global business resources use NULL market scope in the existing lease engine.
const leases=require('./hub-task-leases');
const {hasSourcingGlobalAuthority}=require('../middleware/require-sourcing-global-authority');
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code});};
async function financeScope(q,input,lock=false){
 const {actor,paymentId,token}=input;
 if(!UUID.test(paymentId||'')||!UUID.test(token||''))fail(400,'HUB_TASK_INVALID','Dossier ou session invalide.');
 if(actor?.role!=='finance'||!(await q.query("SELECT 1 FROM dashboard_global_access_grants g JOIN users u ON u.id=g.user_id WHERE g.user_id=$1 AND g.revoked_at IS NULL AND u.role='finance'",[actor.id])).rows.length)fail(403,'FINANCE_CENTRAL_AUTHORITY_REQUIRED','Autorité Finance centrale requise.');
 const {rows:[pay]}=await q.query('SELECT id,status,real_debit_verified FROM supplier_execution_payments WHERE id=$1'+(lock?' FOR UPDATE':''),[paymentId]);
 if(!pay)fail(404,'HUB_TASK_NOT_FOUND','Paiement introuvable.');
 await require('./supplier-payment-settlement-service')._internals.assertB4Posting(q,pay.id,actor.id);
 if(input.operation&&input.operation!=='release'&&(pay.status!=='succeeded'||pay.real_debit_verified!==true))fail(409,'HUB_TASK_NOT_ELIGIBLE','Débit non vérifié.');
 return {marketId:null,kind:'finance_payment',key:pay.id,actorId:actor.id,token};
}
async function offerScope(q,input,lock=false){
 const {actor,productRef,sku,token}=input;
 if(!UUID.test(token||''))fail(400,'HUB_TASK_INVALID','Session invalide.');
 if(!['admin','sourcing'].includes(actor?.role)||!await hasSourcingGlobalAuthority(actor.id,q))fail(403,'sourcing_global_access_denied','Autorité Sourcing globale requise.');
 const row=await require('./sourcing-qualified-continuity-write').loadScope(q,productRef,sku);
 // Policy is supplier-wide, not SKU-wide. One key covers policy and offer approval.
 if(lock){const {rows}=await q.query('SELECT id FROM suppliers WHERE id=$1 AND is_active AND deleted_at IS NULL FOR UPDATE',[row.supplier_id]);if(rows.length!==1)fail(409,'HUB_TASK_NOT_ELIGIBLE','Fournisseur indisponible.');}
 return {marketId:null,kind:'sourcing_supplier',key:row.supplier_id,actorId:actor.id,token};
}
async function read(q,scope,input){const s=await scope(q,input);const {rows:[row]}=await q.query(`SELECT l.expires_at,COALESCE(NULLIF(u.full_name,''),'Agent') AS owner,(l.actor_id=$3 AND l.session_token=$4::uuid) AS mine FROM hub_task_leases l JOIN users u ON u.id=l.actor_id WHERE l.market_id IS NULL AND l.task_kind=$1 AND l.resource_key=$2 AND l.expires_at>clock_timestamp()`,[s.kind,s.key,s.actorId,s.token]);return {lease:row||null};}
async function change(db,scope,input){if(!['claim','renew','release'].includes(input.operation))fail(400,'HUB_TASK_INVALID','Commande invalide.');return db.withTransaction(async q=>leases.change(q,{...await scope(q,input,true),operation:input.operation}));}
async function guard(q,kind,key,actorId,token){return leases.assertLease(q,{marketId:null,kind,key,actorId,token});}
async function release(q,kind,key,actorId,token){if(token)await leases.change(q,{marketId:null,kind,key,actorId,token,operation:'release'});}
module.exports={financeScope,offerScope,read,change,guard,release};
