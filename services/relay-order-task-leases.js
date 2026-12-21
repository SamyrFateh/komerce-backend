/**
 * @komerce-arch
 * @role          relay-order-task-leases
 * @domain        logistics
 * @layer         service
 * @criticality   high
 * @purpose       Coordination cash/SAV limitée à la commande du relais affecté et au périmètre autorisé.
 * @inputs        executor, actor, order_reference, session_token
 * @outputs       relay_order_scope, lease_state
 * @depends       services/hub-task-leases.js, services/market-delegation-service.js, services/g6-local-recipe-scope-guard.js
 * @used-by       routes/relay-dashboard.js
 * @db-read       orders, users, relais, markets, hub_task_leases
 * @db-write      none
 * @db-txn        owns_transaction_for_change_otherwise_caller_transaction
 * @doctrine      coordination_only_no_business_authorization
 * @impact-areas  logistics, orders, relay, refunds
 * @version       2026-12
 */
'use strict';
// One order = one resource per workstation; no authority or business state is inferred from a lease.
const leases=require('./hub-task-leases');
const delegation=require('./market-delegation-service');
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail=(status,code,message)=>{throw Object.assign(new Error(message),{status,code});};
async function scope(q,{kind,reference,actor,token},lock=false){
  if(!['relay_cash','relay_sav'].includes(kind)||typeof reference!=='string'||!reference||reference.length>80||!UUID.test(token||''))fail(400,'HUB_TASK_INVALID','Tâche ou session invalide.');
  if(actor?.role!=='agent_relais'||!actor.id)fail(403,'HUB_TASK_RELAY_FORBIDDEN','Agent relais requis.');
  const {rows}=await q.query(`SELECT o.id,o.market_id,o.payment_mode,o.payment_status,o.simulation_scope,m.code FROM orders o JOIN users u ON u.relais_id=o.relais_id JOIN relais r ON r.id=o.relais_id AND r.market_id=o.market_id JOIN markets m ON m.id=o.market_id WHERE o.reference=$1 AND u.id=$2 AND u.role='agent_relais' AND r.is_active AND m.is_active AND m.lifecycle_status='ACTIVE'`+(lock?' FOR UPDATE OF o':''),[reference,actor.id]);
  if(rows.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier hors périmètre.');const o=rows[0];
  if(kind==='relay_cash')await delegation.resolveAuthorization(q,{userId:actor.id,marketCode:o.code,requiredCapability:'execution.cash.confirm'});
  // SAV de recette : meme perimetre unique que les services SAV (staging ; P16 atteste pour G6-LOCAL ; sinon reelles seules)
  if(kind==='relay_sav'&&o.simulation_scope!==null){const {rows:ok}=await q.query(`SELECT 1 FROM orders o WHERE o.id=$1 AND ${await require('./g6-local-recipe-scope-guard').returnScopeSql(q)}`,[o.id]);if(ok.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier hors périmètre.');}
  return {...o,kind,key:o.id,marketId:o.market_id,actorId:actor.id,token};
}
async function read(q,input){const s=await scope(q,input);const {rows:[row]}=await q.query(`SELECT l.expires_at,COALESCE(NULLIF(u.full_name,''),'Agent relais') AS owner,(l.actor_id=$4 AND l.session_token=$5::uuid) AS mine FROM hub_task_leases l JOIN users u ON u.id=l.actor_id WHERE l.market_id=$1 AND l.task_kind=$2 AND l.resource_key=$3 AND l.expires_at>clock_timestamp()`,[s.marketId,s.kind,s.key,s.actorId,s.token]);return {lease:row||null};}
async function change(db,input){if(!['claim','renew','release'].includes(input.operation))fail(400,'HUB_TASK_INVALID','Commande invalide.');return db.withTransaction(async q=>{const s=await scope(q,input,true);if(input.operation!=='release'&&s.kind==='relay_cash'&&(s.payment_mode!=='cash_relais'||s.payment_status!=='pending'))fail(409,'HUB_TASK_NOT_ELIGIBLE','Encaissement indisponible.');return leases.change(q,{...s,operation:input.operation});});}
async function guard(q,{kind,order,actor,token}){return leases.assertLease(q,{kind,marketId:order.market_id,key:order.id,actorId:actor.id,token});}
module.exports={read,change,guard};
