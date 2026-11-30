/**
 * @komerce-arch
 * @role          hub-box-article-removal
 * @domain        logistics
 * @purpose       V42 (C9) : retrait d'un article d'une KOMBOX ouverte par le moteur de placement canonique (REPACK inverse) ; la preuve de placement est marquée retirée, jamais supprimée.
 * @inputs        box_unit_id, allocation_id, evidence (SCAN|MANUAL)
 * @outputs       placement_result_with_destination_unit
 * @depends       services/hub-physical-identity.js, services/hub-physical-proof.js, services/hub-opaque-labels.js
 * @used-by       services/hub-operations.js
 * @db-read       hub_physical_units, hub_purchase_allocations, hub_scan_label_box_scans, hub_custody_events
 * @db-write      hub_scan_label_box_scans
 * @db-txn        caller_owned_transaction_required
 */
'use strict';

const crypto = require('crypto');
const identity = require('./hub-physical-identity');
const { isManualProof, verifyScannedPhysicalCode } = require('./hub-physical-proof');

const { lockUnits, createPhysicalUnit, moveAllocationQuantity, CONTENT_MUTABLE_STATES, HubPhysicalError } = identity;

function fail(code, message) { throw new HubPhysicalError(code, message); }
function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') throw new TypeError('hub-box-article-removal: caller-owned executor.query requis');
  return executor;
}

const BOX_ARTICLE_CODE = /^(KQ1_[A-F0-9]{32}|[A-HJ-NP-Z2-9]{8})$/;

// V42 (C9) : retirer un article d'une KOMBOX OUVERTE. Même moteur de placement (REPACK en sens inverse, moveAllocationQuantity),
// aucune écriture parallèle : la preuve de placement est marquée retirée (migration 463), jamais supprimée.
// Retour : unité de réception d'origine si elle est encore ouverte, sinon unité d'attente du type existant SUPPLIER_PACKAGE.
async function removeAllocationFromBox(executor, {
  boxUnitId, allocationId, quantity = 1, evidenceMethod, evidenceCode = null, evidenceRef = null, actorId = null, locationRef = null,
}) {
  const db = requireExecutor(executor);
  const method = String(evidenceMethod || '').trim().toUpperCase();
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty <= 0) fail('HUB_PHYSICAL_MOVE_QUANTITY_INVALID');
  const box = (await lockUnits(db, [boxUnitId])).get(String(boxUnitId));
  if (box.unit_type !== 'MARKET_PARCEL') fail('HUB_BOX_REMOVE_NOT_A_BOX', 'Seule une KOMBOX peut recevoir un retrait');
  if (!CONTENT_MUTABLE_STATES.has(box.state)) fail('HUB_PHYSICAL_UNIT_CONTENT_FROZEN', 'KOMBOX fermée ou expédiée : retrait refusé');
  const { rows: [allocation] } = await db.query('SELECT * FROM hub_purchase_allocations WHERE id = $1 FOR UPDATE', [allocationId]);
  if (!allocation) fail('HUB_PURCHASE_ALLOCATION_NOT_FOUND');
  if (method !== 'SCAN' && !isManualProof(method, evidenceRef)) {
    fail('HUB_BOX_ITEM_EVIDENCE_REQUIRED', 'Scan de l’article ou preuve manuelle (6 caractères minimum) obligatoire pour retirer');
  }

  const { rows: activeScans } = await db.query(
    `SELECT id, label_id, from_unit_id FROM hub_scan_label_box_scans
      WHERE box_unit_id = $1 AND allocation_id = $2 AND removed_at IS NULL ORDER BY scanned_at, id FOR UPDATE`,
    [boxUnitId, allocationId]);
  let scanRow = null;
  let originUnitId = null;
  let verifiedCode = null;
  if (activeScans.length) {
    if (qty !== 1) fail('HUB_BOX_SCAN_ONE_ITEM_PER_OPERATION');
    const code = String(evidenceCode || '').trim().toUpperCase();
    if (!BOX_ARTICLE_CODE.test(code)) fail('HUB_BOX_ARTICLE_QR_REQUIRED', 'QR ARTICLE ou alias de secours de l’article à retirer');
    let resolved;
    try {
      resolved = await require('./hub-opaque-labels').resolveLabel(db, { code, marketId: allocation.market_id });
    } catch (error) {
      fail('HUB_BOX_ITEM_SCAN_INVALID', error.code || 'QR inconnu');
    }
    if (resolved.target_type !== 'ARTICLE' || String(resolved.allocation_id) !== String(allocationId)) fail('HUB_BOX_ITEM_SCAN_SKU_MISMATCH');
    scanRow = activeScans.find((row) => String(row.label_id) === String(resolved.label_id));
    if (!scanRow) fail('HUB_BOX_ITEM_NOT_IN_BOX', 'Cet article n’est pas dans cette KOMBOX');
    originUnitId = scanRow.from_unit_id;
    verifiedCode = code;
  } else {
    // Allocation historique sans étiquette placée : preuve manuelle (ou scan de code vérifié), sans code libre.
    if (method === 'SCAN') {
      verifiedCode = await verifyScannedPhysicalCode(db, {
        allocation, code: evidenceCode, fail, invalidCode: 'HUB_BOX_ITEM_SCAN_INVALID', mismatchCode: 'HUB_BOX_ITEM_SCAN_SKU_MISMATCH',
      });
    } else if (evidenceCode) fail('HUB_BOX_ITEM_MANUAL_CODE_FORBIDDEN');
    const { rows: [lastIn] } = await db.query(
      `SELECT details->>'source_unit_id' AS source_unit_id FROM hub_custody_events
        WHERE physical_unit_id = $1 AND allocation_id = $2 AND event_type = 'PLACEMENT_IN' ORDER BY created_at DESC, id DESC LIMIT 1`,
      [boxUnitId, allocationId]);
    originUnitId = lastIn ? lastIn.source_unit_id : null;
  }

  let destinationId = null;
  let destinationCreated = false;
  if (originUnitId) {
    const { rows: [origin] } = await db.query('SELECT id, state, unit_type FROM hub_physical_units WHERE id = $1 FOR UPDATE', [originUnitId]);
    if (origin && origin.unit_type !== 'MARKET_PARCEL' && CONTENT_MUTABLE_STATES.has(origin.state)) destinationId = origin.id;
  }
  if (!destinationId) {
    const externalRef = `return-from-box:${boxUnitId}`;
    const { rows: [waiting] } = await db.query(
      `SELECT id FROM hub_physical_units WHERE external_ref = $1 AND unit_type = 'SUPPLIER_PACKAGE'
          AND state = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [externalRef, [...CONTENT_MUTABLE_STATES]]);
    if (waiting) destinationId = waiting.id;
    else {
      const unit = await createPhysicalUnit(db, {
        reference: `RETOUR-${box.reference}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        unitType: 'SUPPLIER_PACKAGE', externalRef, actorId, locationRef,
        details: { return_from_box_unit_id: boxUnitId, waiting_unit: true },
      });
      destinationId = unit.id;
      destinationCreated = true;
    }
  }

  const moved = await moveAllocationQuantity(db, {
    fromUnitId: boxUnitId, toUnitId: destinationId, allocationId, quantity: qty, operationType: 'REPACK',
    actorId, locationRef, keepSourceOpen: true,
    custodyDetails: {
      box_removal: true, evidence_method: method, label_id: scanRow ? scanRow.label_id : null,
      evidence_ref: method === 'MANUAL' ? String(evidenceRef).trim() : null, evidence_code: verifiedCode,
    },
  });
  if (scanRow) {
    await db.query('UPDATE hub_scan_label_box_scans SET removed_at = clock_timestamp(), removed_by = $2 WHERE id = $1', [scanRow.id, actorId]);
  }
  return { ...moved, box_unit_id: boxUnitId, destination_unit_id: destinationId, destination_created: destinationCreated, label_id: scanRow ? scanRow.label_id : null };
}

module.exports = { removeAllocationFromBox };
