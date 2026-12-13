/** @komerce-arch-lite
 * @role g6-local-m06-simulation-contract
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Bind historical M06 to the persisted local scope without changing the order.
 * @impact-areas recette, safety
 */
'use strict';
const LOCAL='G6-LOCAL';
const check=(ok,code)=>{if(!ok)throw Error(code);};
function assertScope(scope){
 check(scope===null||scope===LOCAL,'LOCAL_M06_SIMULATION_SCOPE_INVALID');
 return scope;
}
function scopeSql(scope){
 return assertScope(scope)===null?'o.simulation_scope IS NULL':"o.simulation_scope = 'G6-LOCAL'";
}
function purchaseProof(scope,po,reference){
 return assertScope(scope)===null?'SIMULATED-LOCAL-M06-PURCHASE-'+reference:'SIM-LOCAL-ACHAT-'+po;
}
async function readScope(db,order){
 const {rows}=await db.query(`SELECT o.simulation_scope,COALESCE(o.wallet_applied_kmf,0) AS wallet,
 EXISTS(SELECT 1 FROM e2e_test_accounts e JOIN users u ON u.id=e.user_id WHERE e.user_id=o.user_id AND u.role='client' AND u.email='g6-e2e-60bc319d@komerce.test') AS marked,
 EXISTS(SELECT 1 FROM order_cost_entry_events e WHERE e.order_id=o.id AND e.event_type='simulation_scope_assigned' AND e.new_value->>'simulation_scope'='G6-LOCAL' AND e.actor_id=o.user_id) AS scope_event
 FROM orders o WHERE o.id=$1 AND o.reference=$2 AND o.payment_mode='cash_relais'`,[order.id,order.reference]);
 check(rows.length===1&&rows[0].marked===true&&Number(rows[0].wallet)===0,'LOCAL_M06_SIMULATION_ORDER_SCOPE_DRIFT');
 const scope=assertScope(rows[0].simulation_scope);
 check(rows[0].scope_event===(scope===LOCAL),'LOCAL_M06_SIMULATION_EVENT_DRIFT');
 return scope;
}
module.exports={LOCAL,assertScope,scopeSql,purchaseProof,readScope};
