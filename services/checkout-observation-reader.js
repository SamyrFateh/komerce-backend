/**
 * @komerce-arch
 * @role          checkout-observation-reader
 * @domain        orders
 * @layer         service
 * @criticality   high
 * @inputs        authenticated order-read authority, market code, exact buyer and checkout key
 * @outputs       minimal correlated committed order or non-conclusive absence
 * @depends       services/order-checkout-idempotency.js
 * @used-by       routes/admin-order-360.js
 * @db-read       markets, order_checkout_idempotency, orders
 * @db-write      none
 * @db-txn        none
 * @doctrine      exact_committed_checkout_correlation, no_cross_market_disclosure, no_snapshot_or_secret_projection
 * @impact-areas  orders, checkout, admin-dashboard, authorization
 * @version       2026-12
 */
'use strict';
const {validKey}=require('./order-checkout-idempotency');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const fail=(code,message,status)=>{throw Object.assign(Error(message),{code,status});};
async function readCheckoutObservation(db,{marketCode,buyerId,key,central,authorizedMarkets}){
 if(typeof marketCode!=='string'||!/^[A-Z]{2}$/.test(marketCode)||!uuid(buyerId)||!validKey(key))
  fail('CHECKOUT_OBSERVATION_INPUT','Marché, identité acheteur et clé de checkout exacts requis.',400);
 if(central!==true&&!(authorizedMarkets instanceof Set))
  fail('CHECKOUT_OBSERVATION_DENIED','Lecture de commande non autorisée.',403);
 const {rows:[market]}=await db.query("SELECT id,code FROM markets WHERE code=$1 AND lifecycle_status IN ('ACTIVE','SUSPENDED')",[marketCode]);
 if(!market||(central!==true&&!authorizedMarkets.has(market.id)))
  fail('CHECKOUT_OBSERVATION_DENIED','Marché non autorisé.',403);
 const {rows}=await db.query(`SELECT o.reference,o.status::text AS status,o.payment_status::text AS payment_status,
       o.payment_mode::text AS payment_mode,o.created_at,o.simulation_scope
    FROM order_checkout_idempotency i JOIN orders o ON o.id=i.order_id AND o.user_id=i.user_id
    WHERE i.user_id=$1::uuid AND i.idempotency_key=$2 AND i.response_snapshot IS NOT NULL AND o.market_id=$3::uuid`,
    [buyerId,key,market.id]);
 if(rows.length>1)fail('CHECKOUT_OBSERVATION_DIVERGENT','Corrélation divergente.',409);
 const row=rows[0];
 return {market_code:market.code,buyer_id:buyerId,checkout_key:key,state:row?'COMMITTED':'NOT_OBSERVED',
   order:row?{reference:row.reference,status:row.status,payment_status:row.payment_status,payment_mode:row.payment_mode,
     created_at:row.created_at,simulation_scope:row.simulation_scope??null}:null,observed_at:new Date().toISOString()};
}
module.exports={readCheckoutObservation};
