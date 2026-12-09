/** @komerce-arch-lite
 * @role payment-qualified-supplier-guard
 * @domain payments
 * @layer service
 * @owner backend-core
 * @purpose Revalidation de la qualification avant paiement.
 * @db-read order_items
 * @db-write none
 * @impact-areas payments, checkout
 */
'use strict';
const {checkQualifiedCheckout}=require('./checkout-qualified-supplier-guard');
async function checkQualifiedPayment({client,orderId,check=checkQualifiedCheckout}){
 const {rows}=await client.query(`SELECT product_id,sku_id AS _resolved_sku_id,quantity,fulfillment_source AS _fulfillment_source
   FROM order_items WHERE order_id=$1 ORDER BY id`,[orderId]);
 if(!rows.length)return {ok:false,status:409,body:{code:'qualified_supplier_offer_unavailable',error:'Commande sans article à revalider.',reason:'ORDER_ITEMS_REQUIRED'}};
 return check({client,items:rows});
}
module.exports={checkQualifiedPayment};
