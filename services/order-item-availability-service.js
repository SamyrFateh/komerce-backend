/**
 * @komerce-arch
 * @role          orders-order-item-availability
 * @domain        orders
 * @layer         service
 * @criticality   high
 * @inputs        transaction_client, order_item_availability_payload
 * @outputs       updated_order_item_or_void
 * @depends       none
 * @used-by       services/parcel-operations.js, services/scan-engine.js
 * @db-read       order_items, parcel_items, parcels
 * @db-write      order_items
 * @db-txn        caller_owned
 * @doctrine      lifecycle_owner_boundary
 * @impact-areas  orders, logistics
 * @version       2026-08
 */

'use strict';

/**
 * Owner boundary for availability mutations on orders.order_items.
 *
 * The caller owns the transaction and passes its pg client. This keeps parcel
 * and order-item availability mutations atomic while orders remains the sole
 * SQL lifecycle owner of order_items.
 */

function assertClient(client) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('order-item-availability-service requires a transaction client');
  }
}

async function updateOrderItemAvailabilityDetails(client, {
  orderItemId,
  status,
  estimatedAvailableAt = null,
  backorderReason = null,
}) {
  assertClient(client);

  const { rows: [updated] } = await client.query(
    `UPDATE order_items
     SET availability_status = $1,
         estimated_available_at = $2,
         backorder_reason = $3
     WHERE id = $4
     RETURNING id, product_id, quantity, availability_status, estimated_available_at, backorder_reason`,
    [status, estimatedAvailableAt, backorderReason, orderItemId]
  );

  return updated;
}

async function setOrderItemAvailabilityStatus(client, orderItemId, status) {
  assertClient(client);

  await client.query(
    `UPDATE order_items SET availability_status = $1
     WHERE id = $2`,
    [status, orderItemId]
  );
}

/**
 * Projette sur les lignes d'UNE commande les quantités physiques portées par ses colis actifs.
 * Logistics observe les colis ; orders garde seul l'écriture d'order_items. La couverture complète
 * avant clôture reste vérifiée par l'appelant (scan-engine, RC-2) : cette projection ne clôt rien.
 */
async function projectPhysicalQuantitiesFromParcels(client, orderId) {
  assertClient(client);

  await client.query(`
    UPDATE order_items oi SET
      qty_allocated = COALESCE(agg.total_allocated, 0),
      qty_packed    = COALESCE(agg.total_packed, 0),
      qty_shipped   = COALESCE(agg.total_shipped, 0),
      qty_received  = COALESCE(agg.total_received, 0),
      qty_collected = COALESCE(agg.total_collected, 0)
    FROM (
      SELECT
        pi.order_item_id,
        SUM(pi.qty_allocated) AS total_allocated,
        SUM(pi.qty_packed) AS total_packed,
        SUM(pi.qty_shipped) AS total_shipped,
        SUM(pi.qty_received) AS total_received,
        SUM(pi.qty_collected) AS total_collected
      FROM parcel_items pi
      JOIN parcels p ON p.id = pi.parcel_id AND p.status != 'cancelled'
      JOIN order_items own ON own.id = pi.order_item_id AND own.order_id = $1
      WHERE pi.order_item_id IS NOT NULL
      GROUP BY pi.order_item_id
    ) agg
    WHERE oi.id = agg.order_item_id
  `, [orderId]);
}

/** Projette la seule quantité remise au client, sommée sur tous les colis actifs de chaque ligne. */
async function projectCollectedQuantities(client, orderItemIds) {
  assertClient(client);
  await client.query(
    `UPDATE order_items oi
        SET qty_collected = agg.collected
       FROM (
         SELECT pi.order_item_id,
                COALESCE(SUM(pi.qty_collected), 0)::integer AS collected
           FROM parcel_items pi
           JOIN parcels p ON p.id = pi.parcel_id
          WHERE pi.order_item_id = ANY($1::uuid[])
            AND p.status <> 'cancelled'
          GROUP BY pi.order_item_id
       ) agg
      WHERE oi.id = agg.order_item_id`,
    [orderItemIds]
  );
}

module.exports = {
  projectCollectedQuantities,
  projectPhysicalQuantitiesFromParcels,
  updateOrderItemAvailabilityDetails,
  setOrderItemAvailabilityStatus,
};
