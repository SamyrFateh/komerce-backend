/**
 * @komerce-arch
 * @role          hub-combox-destination-guard
 * @domain        logistics
 * @layer         service
 * @criticality   critical
 * @inputs        caller_locked_transaction_executor, target_unit_id, immutable_allocation
 * @outputs       destination_mismatch_or_null
 * @depends       services/transport-pricing.js
 * @used-by       services/hub-physical-identity.js
 * @db-read       hub_physical_unit_placements, hub_purchase_allocations, order_items
 * @db-write      none
 * @db-txn        caller_owned_transaction_required
 * @doctrine      HUB-001 mono-relais COMBOX, same-market destination isolation
 * @impact-areas  logistics, market
 * @version       2026-11
 */
'use strict';
const { resolveOrderItemTransportRail } = require('./transport-pricing');

// Caller holds the target unit lock: two concurrent moves cannot establish
// different destinations in an empty box. Read immutable allocation snapshots.
async function checkBoxDestination(db, toUnitId, allocation) {
  const { rows: targetDestinations } = await db.query(
    `SELECT DISTINCT a.market_id, a.destination_ref FROM hub_physical_unit_placements p
       JOIN hub_purchase_allocations a ON a.id=p.allocation_id
      WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL`, [toUnitId]
  );
  if (targetDestinations.some(row => String(row.market_id) !== String(allocation.market_id))) {
    return {code:'HUB_BOX_MARKET_MISMATCH'};
  }
  if (!allocation.destination_ref || targetDestinations.some(row =>
    !row.destination_ref || row.destination_ref !== allocation.destination_ref)) {
    return {code:'HUB_BOX_RELAY_MISMATCH', message:'Article destiné à un autre relais : choisissez une COMBOX de sa destination'};
  }
  return checkBoxRail(db, toUnitId, allocation);
}

// Rail effectif : résolu par la fonction canonique (NULL = rail par défaut du registre logistics).
// Si le défaut est ambigu (plusieurs rails exposés), NULL reste une classe à part.
function effectiveRail(raw) {
  try { return resolveOrderItemTransportRail(raw || null); } catch (_) { return raw || null; }
}

// V42 (C8) : une KOMBOX ouverte reçoit des articles de plusieurs PO, mais d'un seul rail de transport
// (rail effectif de la ligne client).
async function checkBoxRail(db, toUnitId, allocation) {
  if (!allocation || !allocation.order_item_id) return null;
  const { rows: [incoming] } = await db.query(
    'SELECT requested_transport_rail AS rail FROM order_items WHERE id=$1', [allocation.order_item_id]);
  const rail = effectiveRail(incoming ? incoming.rail : null);
  const { rows: present } = await db.query(
    `SELECT DISTINCT oi.requested_transport_rail AS rail FROM hub_physical_unit_placements p
       JOIN hub_purchase_allocations a ON a.id=p.allocation_id
       JOIN order_items oi ON oi.id=a.order_item_id
      WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL`, [toUnitId]);
  if (present.some(row => effectiveRail(row.rail) !== rail)) {
    return {code:'HUB_BOX_RAIL_MISMATCH', message:'Article d’un autre rail de transport : choisissez une COMBOX du même rail'};
  }
  return null;
}

module.exports = { checkBoxDestination, checkBoxRail, effectiveRail };
