/**
 * @komerce-arch
 * @role          hub-piece-custody
 * @domain        logistics
 * @layer         service
 * @owner         backend-core
 * @criticality   high
 * @purpose       Hub Scan First : annuler la réception d'une seule pièce, constater qu'une KOMBOX est pleine et la fermer, avec les primitives et la custody de HUB-001.
 * @inputs        transaction appelante, unité physique, allocation, acteur, motif
 * @outputs       placement fermé ou marque « pleine », événement de custody
 * @depends       services/hub-physical-identity.js, services/hub-combox-destination-guard.js
 * @used-by       services/hub-station-service.js, services/hub-dispatch-station.js, routes/admin-operations-workspace.js
 * @db-read       hub_physical_unit_placements, hub_physical_units, hub_box_effective_placements, hub_purchase_allocations, order_items
 * @db-write      hub_physical_units, hub_physical_unit_placements
 * @db-write-via:hub-physical-identity hub_custody_events
 * @db-txn        transaction de l'appelant
 * @doctrine      HUB-001 Physical Identity, Allocation & Custody ; aucune_suppression_d_historique
 * @impact-areas  hub
 * @version       2026-12
 */
'use strict';

const crypto = require('crypto');
const { HubPhysicalError, CONTENT_MUTABLE_STATES, lockUnits, insertCustodyEvent, transitionPhysicalUnit, recordBoxGrossWeight } = require('./hub-physical-identity');

function fail(code, message) { throw new HubPhysicalError(code, message); }
function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') fail('HUB_PHYSICAL_EXECUTOR_REQUIRED');
  return executor;
}

// Hub Scan First : annule la réception d'UNE pièce (dernier scan, ou réaffectation décidée par le responsable).
// Le placement est fermé, jamais effacé ; l'unité vidée est remplacée et la custody garde le motif.
async function voidPieceReceipt(executor, { unitId, allocationId, actorId = null, reason }) {
  const db = requireExecutor(executor);
  if (!String(reason || '').trim()) fail('HUB_PIECE_VOID_REASON_REQUIRED');
  const unit = (await lockUnits(db, [unitId])).get(String(unitId));
  if (unit.unit_type !== 'SUPPLIER_PACKAGE' || !CONTENT_MUTABLE_STATES.has(unit.state)) fail('HUB_PHYSICAL_UNIT_CONTENT_FROZEN');
  const { rows: [placement] } = await db.query(
    `UPDATE hub_physical_unit_placements SET removed_at = clock_timestamp()
      WHERE id = (SELECT id FROM hub_physical_unit_placements
                   WHERE physical_unit_id = $1 AND allocation_id = $2 AND removed_at IS NULL AND quantity = 1
                   ORDER BY placed_at DESC, id LIMIT 1 FOR UPDATE)
      RETURNING id`, [unitId, allocationId]);
  if (!placement) fail('HUB_PIECE_NOT_IN_UNIT', 'Pièce absente de cette unité');
  const operationId = crypto.randomUUID();
  await insertCustodyEvent(db, {
    physicalUnitId: unitId, eventType: 'PLACEMENT_OUT', allocationId, quantity: 1, operationId, actorId,
    details: { piece_receipt_voided: true, reason },
  });
  const { rows: [left] } = await db.query(
    'SELECT COUNT(*)::int AS n FROM hub_physical_unit_placements WHERE physical_unit_id = $1 AND removed_at IS NULL', [unitId]);
  if (left.n === 0) await transitionPhysicalUnit(db, { unitId, toState: 'SUPERSEDED', actorId, details: { piece_receipt_voided: true, reason } });
}

// PLEIN : fait constaté au scan. Une KOMBOX pleine reste ouverte pour l'atelier mais n'est plus proposée au tri.
async function setBoxFull(executor, { unitId, full, actorId = null }) {
  const db = requireExecutor(executor);
  const { rows: [box] } = await db.query(
    `UPDATE hub_physical_units SET full_at = CASE WHEN $2 THEN COALESCE(full_at, clock_timestamp()) END
      WHERE id = $1 AND unit_type = 'MARKET_PARCEL' RETURNING id, state, full_at`, [unitId, full === true]);
  if (!box) fail('HUB_PHYSICAL_UNIT_NOT_FOUND');
  await insertCustodyEvent(db, {
    physicalUnitId: box.id, eventType: 'STATE_TRANSITION', fromState: box.state, toState: box.state, actorId,
    details: { box_full: full === true },
  });
  return box;
}

// Fermeture d'une KOMBOX, commune au bureau V44 et au poste Fermeture. Poids obligatoire en aérien, facultatif en maritime (décision du 25/12/2026).
const CLOSE_SEQUENCE = ['RECEIVED', 'IDENTIFIED', 'QUALITY_CHECKED', 'LOCATED', 'ALLOCATED', 'PICKED', 'PACKED'];
async function closeBox(executor, { boxId, weightKg = null, actorId = null, details = {} }) {
  const db = requireExecutor(executor);
  const { rows: [box] } = await db.query(
    "SELECT id, reference, state FROM hub_physical_units WHERE id = $1 AND unit_type = 'MARKET_PARCEL' FOR UPDATE", [boxId]);
  if (!box) fail('HUB_PHYSICAL_UNIT_NOT_FOUND', 'KomBox introuvable');
  if (box.state === 'PACKED') return { id: box.id, state: box.state, already_closed: true };
  if (!CLOSE_SEQUENCE.includes(box.state)) fail('HUB_BOX_NOT_CLOSABLE', 'KomBox non fermable');
  const { rows: [content] } = await db.query(
    `SELECT COUNT(*)::int AS pieces, array_agg(DISTINCT oi.requested_transport_rail::text) AS rails
       FROM hub_box_effective_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id JOIN order_items oi ON oi.id = a.order_item_id
      WHERE p.box_unit_id = $1`, [box.id]);
  if (content.pieces < 1) fail('HUB_BOX_EMPTY', 'KomBox vide');
  const { effectiveRail } = require('./hub-combox-destination-guard');
  if (weightKg == null && !content.rails.every((rail) => effectiveRail(rail) === 'SEA_STANDARD')) fail('HUB_BOX_WEIGHT_REQUIRED', 'Poids obligatoire en aérien');
  for (const toState of CLOSE_SEQUENCE.slice(CLOSE_SEQUENCE.indexOf(box.state) + 1)) {
    await transitionPhysicalUnit(db, { unitId: box.id, toState, actorId, details: { operator_action: 'close_combox', ...details } });
  }
  if (weightKg != null) await recordBoxGrossWeight(db, { unitId: box.id, weightKg });
  return { id: box.id, state: 'PACKED', already_closed: false };
}

module.exports = { voidPieceReceipt, setBoxFull, closeBox };
