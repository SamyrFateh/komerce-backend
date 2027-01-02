/**
 * @komerce-arch
 * @role          catalog-private-product-service
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        caller transaction, accepted proposal
 * @outputs       product reserved to one client request, exposed in its market
 * @depends       none
 * @used-by       services/client-request-order-service.js
 * @db-read       products, product_skus
 * @db-write      products, product_market_exposure, product_skus
 * @db-txn        caller-owned
 * @doctrine      reserved_to_requester, never_listed
 * @impact-areas  catalog, market-delegation, checkout
 * @version       2027-01
 */
'use strict';

/** Crée ou remet à jour la fiche d'une demande ; `reserved_request_id` la sort de toute la boutique. */
async function upsert(q, { requestId, ref, name, priceKmf, costKmf, weightKg, marketId, actorId }) {
  const { rows: [existing] } = await q.query('SELECT id FROM products WHERE reserved_request_id=$1', [requestId]);
  let productId = existing?.id;
  if (productId) {
    await q.query('UPDATE products SET name=$2, price_kmf=$3, cost_kmf=$4, weight_kg=$5, stock=1, inventory_model=\'SKU\', is_active=TRUE, is_available=TRUE WHERE id=$1',
      [productId, name, priceKmf, costKmf, weightKg]);
  } else {
    const { rows: [created] } = await q.query(
      `INSERT INTO products(product_ref,name,price_kmf,cost_kmf,weight_kg,stock,inventory_model,reserved_request_id)
       VALUES($1,$2,$3,$4,$5,1,'SKU',$6) RETURNING id`,
      [ref, name, priceKmf, costKmf, weightKg, requestId]);
    productId = created.id;
  }
  await q.query(
    `INSERT INTO product_market_exposure(product_id,market_id,commercial_exposure,decided_by,decided_at,updated_at)
     VALUES($1,$2,'ENABLED',$3,now(),now()) ON CONFLICT (product_id,market_id) DO UPDATE SET commercial_exposure='ENABLED', updated_at=now()`,
    [productId, marketId, actorId]);
  // Un article à la demande : une seule unité, sans variante. C'est elle qui porte l'identité fournisseur.
  const sku = `${ref}-1`;
  await q.query(
    `INSERT INTO product_skus(product_id,sku,stock,source) SELECT $1,$2,1,'SUPPLIER'
      WHERE NOT EXISTS (SELECT 1 FROM product_skus WHERE product_id=$1 AND sku=$2)`, [productId, sku]);
  return { productId, sku };
}

/** Le fournisseur retenu devient celui de la fiche, comme pour tout produit. */
async function assignSupplier(q, { productId, supplierId }) {
  await q.query('UPDATE products SET procurement_supplier_id=$2 WHERE id=$1', [productId, supplierId]);
}

module.exports = { upsert, assignSupplier };
