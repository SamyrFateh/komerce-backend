/** @komerce-arch-lite
 * @role central-hub-on-order-eligibility
 * @domain catalog
 * @layer service
 * @owner backend-core
 * @purpose Fail-closed source for a manual Hub SKU sold for later physical procurement, never local stock.
 * @db-read products, product_skus, suppliers, sourcing_candidates
 * @db-write none
 * @impact-areas catalog, checkout, payments, returns, purchasing
 */
'use strict';

function alias(value){
 if(typeof value!=='string'||!/^[a-z][a-z0-9_]*$/i.test(value))
  throw Error('CENTRAL_HUB_SQL_ALIAS_INVALID');
 return value;
}

/** A qualified stock-zero unit is a procurement promise, not a stock reservation. */
function centralHubOnOrderSql(productAlias='p',skuAlias='k'){
 const p=alias(productAlias),k=alias(skuAlias);
 // The old stock-zero, unidentified seller exception is retired.
 // Standard supplier SKU availability applies even when purchase execution is manual.
 // Preserve the shared SQL call sites until their replacement; no legacy promise.
 return '(FALSE)';
}

async function isCentralHubOnOrderSku(dbClient,productId,skuId){
 if(!productId||!skuId)return false;
 const {rows:[row]}=await dbClient.query(
  `SELECT ${centralHubOnOrderSql('p','k')} AS eligible
    FROM products p JOIN product_skus k ON k.product_id=p.id
   WHERE p.id=$1 AND k.id=$2`,[productId,skuId]);
 return row?.eligible===true;
}

module.exports={centralHubOnOrderSql,isCentralHubOnOrderSku};
