/**
 * @komerce-arch
 * @role          order-reference-v2
 * @domain        orders
 * @layer         service
 * @criticality   critical
 * @inputs        caller_owned_checkout_or_receipt_transaction, verified_market_relay_wave, immutable_order_item, opaque_label
 * @outputs       unique_order_root, stable_unit_ordinals, contextual_short_reference
 * @depends       crypto
 * @used-by       services/order-delivery-wave-service.js, services/order-checkout-persistence.js, services/hub-opaque-labels.js, services/relay-shipment-receipt.js, services/local-relay-receipt-service.js, services/pickup-collection-recorder.js
 * @db-read       order_reference_v2_cursors, order_reference_units, order_reference_unit_labels, order_items, international_shipment_relay_receipts, hub_scan_label_box_scans, international_shipment_hub_units, pickup_client_sessions, pickup_client_session_items, hub_scan_labels
 * @db-write      order_reference_v2_cursors, order_reference_units, order_reference_unit_labels, order_reference_unit_receipts, pickup_client_session_items
 * @db-txn        participant, never owns transaction
 * @doctrine      docs/doctrine/DOCTRINE_HUB_PHYSICAL_IDENTITY.md
 * @impact-areas  orders, checkout, logistics, hub, relay
 * @version       2026-12-10
 */
'use strict';

const { randomInt } = require('crypto');

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CAPACITY_PER_LETTER = 32 ** 4;
const MIXED_CAPACITY_PER_LETTER = 6 * 24 ** 2 * 8 ** 2;
const MAX_UNITS = 99;
const FULL = /^([A-Z]{2})-([A-Z]{2}(?:0[1-9]|[1-9][0-9]))-([A-Z][A-HJ-NP-Z2-9]{4})([0-9]{2})$/;
const SHORT = /^[A-Z][A-HJ-NP-Z2-9]{4}[0-9]{2}$/;

function failure(code, status = 409) {
  return Object.assign(new Error(code), { code, status });
}

function requested(env = process.env) {
  return env.KOMERCE_ORDER_REFERENCE_V2_ENABLED === '1';
}

function parseReference(value) {
  const match = typeof value === 'string' && value.length === 15 && FULL.exec(value);
  if (!match) return null;
  const [, marketCode, relayCode, root, suffix] = match;
  const prefix = marketCode + '-' + relayCode + '-' + root;
  return { marketCode, relayCode, root, letter: root[0], ordinal: Number(suffix),
    reference: value, shortReference: root + suffix, orderReference: prefix + '00' };
}

function isShortReference(value) {
  return typeof value === 'string' && value.length === 7 && SHORT.test(value);
}

function orderProjection(value) {
  const ref = parseReference(value);
  return ref?.ordinal === 0 ? { short_reference: ref.shortReference, reference_version: 2 } : {};
}

// Internal UUID-based wave tokens are never exposed to an operator.
function waveDisplayCode(value) {
  if (typeof value !== 'string') return null;
  if (/^[A-Z]:[0-9a-f]{32}$/.test(value)) return value[0];
  return /^[A-Z][A-HJ-NP-Z2-9]{2}$/.test(value) ? value : null;
}

function isOrderReference(value) {
  const ref = parseReference(value);
  return Boolean(ref && ref.ordinal === 0);
}

function buildUnitReference(orderReference, ordinal) {
  const parent = parseReference(orderReference);
  if (!parent || parent.ordinal !== 0 ||
      !Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > MAX_UNITS) {
    throw failure('ORDER_REFERENCE_V2_UNIT_INVALID');
  }
  return orderReference.slice(0, -2) + String(ordinal).padStart(2, '0');
}

// A short code never establishes a scope or grants authority.
function expandShortReference(value, scope) {
  if (!isShortReference(value) ||
      !scope || typeof scope.marketCode !== 'string' || typeof scope.relayCode !== 'string' ||
      !/^[A-Z]{2}$/.test(scope.marketCode || '') ||
      !/^[A-Z]{2}(?:0[1-9]|[1-9][0-9])$/.test(scope.relayCode || '')) {
    throw failure('ORDER_REFERENCE_V2_SCOPE_REQUIRED');
  }
  return scope.marketCode + '-' + scope.relayCode + '-' + value;
}

function checkoutUnitCount(items) {
  if (!Array.isArray(items) || !items.length) throw failure('ORDER_REFERENCE_V2_UNITS_INVALID', 400);
  let count = 0;
  for (const item of items) {
    const n = Number(item?.quantity);
    if (!Number.isSafeInteger(n) || n < 1) throw failure('ORDER_REFERENCE_V2_UNITS_INVALID', 400);
    count += n;
    if (count > MAX_UNITS) throw failure('ORDER_REFERENCE_V2_MAX_99_UNITS');
  }
  return count;
}

// An odd multiplier is a bijection modulo 2^20. A persisted random offset
// avoids identical sequences between relay/letter scopes. This is not a
// cryptographic secret. Unlike random retries it cannot suffer collisions or
// report false exhaustion. Never reset/recycle the cursor.
function encodeSlot(slot, offset) {
  if (!Number.isSafeInteger(slot) || slot < 0 || slot >= CAPACITY_PER_LETTER ||
      !Number.isSafeInteger(offset) || offset < 0 || offset >= CAPACITY_PER_LETTER) {
    throw failure('ORDER_REFERENCE_V2_CURSOR_INVALID');
  }
  let n = (slot * 709607 + offset) % CAPACITY_PER_LETTER;
  let code = '';
  for (let i = 0; i < 4; i++) {
    code = SYMBOLS[n % 32] + code;
    n = Math.floor(n / 32);
  }
  return code;
}

// Keep the original cursor permutation forever. Filtering its unused suffix
// preserves historical allocations, including mixed roots already emitted.
function isMixedCode(code) {
  return typeof code === 'string' && /^[A-HJ-NP-Z2-9]{4}$/.test(code)
    && (code.match(/[2-9]/g) || []).length === 2;
}

function hasMixedSlot(nextIndex, offset) {
  for (let slot = nextIndex; slot < CAPACITY_PER_LETTER; slot++) {
    if (isMixedCode(encodeSlot(slot, offset))) return true;
  }
  return false;
}

async function saturatedLetters(client, { marketId, relaisId }) {
  const { rows } = await client.query(
    'SELECT letter, next_index, code_offset FROM order_reference_v2_cursors WHERE market_id=$1 AND relais_id=$2',
    [marketId, relaisId]);
  return new Set(rows.filter(row => !hasMixedSlot(Number(row.next_index), Number(row.code_offset)))
    .map(row => row.letter));
}

// Caller already owns the checkout transaction and the canonical relay lock.
async function reserveRoot(client, { marketId, relaisId, marketCode, relayCode, letter }) {
  if (!marketId || !relaisId || !/^[A-Z]$/.test(letter || '') ||
      !/^[A-Z]{2}$/.test(marketCode || '') ||
      !/^[A-Z]{2}(?:0[1-9]|[1-9][0-9])$/.test(relayCode || '')) {
    throw failure('ORDER_REFERENCE_V2_SCOPE_REQUIRED');
  }
  // A skipped slot is consumed using the same guarded single-step increment.
  // Never change the offset, modulus or historical read grammar.
  for (;;) {
    const { rows: [row] } = await client.query(
    `INSERT INTO order_reference_v2_cursors(market_id,relais_id,letter,next_index,code_offset)
     VALUES($1,$2,$3,1,$4)
     ON CONFLICT(market_id,relais_id,letter) DO UPDATE
       SET next_index=order_reference_v2_cursors.next_index+1
     WHERE order_reference_v2_cursors.next_index<$5
     RETURNING next_index-1 AS slot,code_offset`,
    [marketId, relaisId, letter, randomInt(CAPACITY_PER_LETTER), CAPACITY_PER_LETTER]);
    if (!row) throw failure('ORDER_REFERENCE_V2_LETTER_EXHAUSTED');
    const code = encodeSlot(Number(row.slot), Number(row.code_offset));
    if (!isMixedCode(code)) continue;
    const reference = marketCode + '-' + relayCode + '-' + letter + code + '00';
    return parseReference(reference);
  }
}

async function reserveOrderUnits(client, { orderId, orderItemId, firstOrdinal, quantity }) {
  if (!orderId || !orderItemId || !Number.isSafeInteger(firstOrdinal) || firstOrdinal < 1 ||
      !Number.isSafeInteger(quantity) || quantity < 1 || firstOrdinal + quantity - 1 > MAX_UNITS) {
    throw failure('ORDER_REFERENCE_V2_UNIT_INVALID');
  }
  const { rowCount } = await client.query(
    `INSERT INTO order_reference_units(order_id,order_item_id,ordinal,item_ordinal)
     SELECT $1,$2,$3::integer+n-1,n FROM generate_series(1,$4::integer) n`,
    [orderId, orderItemId, firstOrdinal, quantity]);
  if (rowCount !== quantity) throw failure('ORDER_REFERENCE_V2_UNIT_RESERVATION_INCOMPLETE');
}

function projectUnit(parentReference, ordinal) {
  const reference = buildUnitReference(parentReference, Number(ordinal));
  return { article_reference: reference, article_short_reference: parseReference(reference).shortReference };
}

// Bind an opaque label only after canonical physical receipt has issued it.
// Serialize receipts of the same sold line across POs/allocations, not the
// local allocation ordinal. Retry of the same label returns the same unit.
async function bindHubLabel(client, { orderId, orderItemId, labelId, parentReference }) {
  if (!isOrderReference(parentReference) || !orderId || !orderItemId || !labelId) {
    throw failure('ORDER_REFERENCE_V2_UNIT_BIND_INVALID');
  }
  const { rows: [item] } = await client.query(
    'SELECT id FROM order_items WHERE id=$1 AND order_id=$2 FOR UPDATE', [orderItemId, orderId]);
  if (!item) throw failure('ORDER_REFERENCE_V2_UNIT_BIND_INVALID');
  const { rows: [existing] } = await client.query(
    'SELECT order_id,order_item_id,ordinal FROM order_reference_unit_labels WHERE label_id=$1', [labelId]);
  if (existing) {
    if (String(existing.order_id)!==String(orderId) || String(existing.order_item_id)!==String(orderItemId)) {
      throw failure('ORDER_REFERENCE_V2_LABEL_SCOPE_MISMATCH');
    }
    return projectUnit(parentReference, existing.ordinal);
  }
  const { rows: [bound] } = await client.query(
    `INSERT INTO order_reference_unit_labels(order_id,order_item_id,ordinal,label_id)
     SELECT u.order_id,u.order_item_id,u.ordinal,$3
     FROM order_reference_units u
     LEFT JOIN order_reference_unit_labels l ON l.order_id=u.order_id AND l.ordinal=u.ordinal
     WHERE u.order_id=$1 AND u.order_item_id=$2 AND l.label_id IS NULL
     ORDER BY u.item_ordinal LIMIT 1 RETURNING ordinal`,
    [orderId, orderItemId, labelId]);
  if (bound) return projectUnit(parentReference, bound.ordinal);
  // Pièce non conforme retirée : son ordinal client passe à la pièce qui la remplace (l'étiquette retirée reste tracée).
  const { rows: [released] } = await client.query(
    `UPDATE order_reference_unit_labels SET label_id=$3
      WHERE order_id=$1 AND order_item_id=$2 AND ordinal=(
        SELECT b.ordinal FROM order_reference_unit_labels b JOIN hub_scan_labels l ON l.id=b.label_id
         WHERE b.order_id=$1 AND b.order_item_id=$2 AND l.retired_at IS NOT NULL ORDER BY b.ordinal LIMIT 1)
      RETURNING ordinal`, [orderId, orderItemId, labelId]);
  if (!released) throw failure('ORDER_REFERENCE_V2_NO_UNBOUND_UNIT');
  return projectUnit(parentReference, released.ordinal);
}

// This is an internal projection for a reader that has already authenticated
// the label and its market/relay scope. It must not be used to authorize it.
async function readHubLabelReference(client, { orderId, labelId, parentReference }) {
  if (!isOrderReference(parentReference)) return null;
  const { rows: [row] } = await client.query(
    'SELECT ordinal FROM order_reference_unit_labels WHERE order_id=$1 AND label_id=$2', [orderId, labelId]);
  if (!row) throw failure('ORDER_REFERENCE_V2_LABEL_BINDING_MISSING');
  return projectUnit(parentReference, row.ordinal);
}

// Caller owns the canonical relay receipt transaction. A null label set is
// permitted only for an explicitly attested complete line, never a partial line.
async function bindImportReceiptUnits(client, { orderId, orderItemId, parentReference, receiptId, quantity, labelIds }) {
  if (!isOrderReference(parentReference) || !receiptId || !Number.isSafeInteger(quantity) || quantity<0 ||
      (labelIds !== null && (!Array.isArray(labelIds) || new Set(labelIds).size!==quantity || labelIds.length!==quantity))) {
    throw failure('ORDER_REFERENCE_V2_RECEIPT_BIND_INVALID');
  }
  if (!quantity) return [];
  const {rows} = await client.query(
    `INSERT INTO order_reference_unit_receipts(order_id,order_item_id,ordinal,shipment_receipt_id)
     SELECT DISTINCT b.order_id,b.order_item_id,b.ordinal,r.id
       FROM order_reference_unit_labels b
       JOIN international_shipment_relay_receipts r ON r.id=$3 AND r.order_item_id=b.order_item_id
       JOIN hub_scan_label_box_scans bs ON bs.label_id=b.label_id AND bs.removed_at IS NULL
       JOIN international_shipment_hub_units h ON h.shipment_id=r.shipment_id AND h.physical_unit_id=bs.box_unit_id
      WHERE b.order_id=$1 AND b.order_item_id=$2
        AND (r.box_unit_id IS NULL OR r.box_unit_id=bs.box_unit_id)
        AND ($4::uuid[] IS NULL OR b.label_id=ANY($4::uuid[]))
        AND ($4::uuid[] IS NOT NULL OR r.received_qty=r.expected_qty)
     RETURNING ordinal`, [orderId,orderItemId,receiptId,labelIds]);
  if (rows.length!==quantity) throw failure('ORDER_REFERENCE_V2_RECEIPT_COVERAGE_INVALID');
  return rows.sort((a,b)=>a.ordinal-b.ordinal).map(row=>projectUnit(parentReference,row.ordinal));
}

async function bindLocalReceiptUnits(client, { orderId, orderItemId, parentReference, scanId, quantity }) {
  if (!isOrderReference(parentReference) || !scanId || !Number.isSafeInteger(quantity) || quantity<1) {
    throw failure('ORDER_REFERENCE_V2_RECEIPT_BIND_INVALID');
  }
  const {rows}=await client.query(
    `INSERT INTO order_reference_unit_receipts(order_id,order_item_id,ordinal,local_scan_id)
     SELECT order_id,order_item_id,ordinal,$3 FROM order_reference_units
      WHERE order_id=$1 AND order_item_id=$2 RETURNING ordinal`,[orderId,orderItemId,scanId]);
  if (rows.length!==quantity) throw failure('ORDER_REFERENCE_V2_RECEIPT_COVERAGE_INVALID');
  return rows.sort((a,b)=>a.ordinal-b.ordinal).map(row=>projectUnit(parentReference,row.ordinal));
}

async function bindPickupCollectionProof(client, { order, sessionId, scanId, units }) {
  if (!isOrderReference(order.reference) || !sessionId || !scanId || !Array.isArray(units) || !units.length) {
    throw failure('PICKUP_V2_EXACT_UNIT_REQUIRED');
  }
  const {rows}=await client.query(
    `UPDATE pickup_client_session_items i SET collection_scan_id=$3
      FROM pickup_client_sessions s
      WHERE i.session_id=$1 AND i.order_id=$2 AND i.session_id=s.id AND s.status='CONSUMED'
        AND s.user_id=$4 AND s.relais_id=$5 AND i.reference_ordinal IS NOT NULL AND i.collection_scan_id IS NULL
      RETURNING i.order_item_id,i.reference_ordinal`, [sessionId,order.id,scanId,order.user_id,order.relais_id]);
  const expected=new Map();
  for(const u of units) expected.set(String(u.order_item_id),(expected.get(String(u.order_item_id))||0)+u.quantity);
  const actual=new Map();
  for(const r of rows) actual.set(String(r.order_item_id),(actual.get(String(r.order_item_id))||0)+1);
  if(actual.size!==expected.size || [...expected].some(([id,qty])=>actual.get(id)!==qty) ||
    new Set(rows.map(r=>Number(r.reference_ordinal))).size!==rows.length) throw failure('PICKUP_V2_COLLECTION_PROOF_REQUIRED');
  return rows.sort((a,b)=>a.reference_ordinal-b.reference_ordinal).map(r=>projectUnit(order.reference,r.reference_ordinal));
}

module.exports = {
  LETTERS, SYMBOLS, CAPACITY_PER_LETTER, MIXED_CAPACITY_PER_LETTER, MAX_UNITS, requested, parseReference,
  isOrderReference, isShortReference, orderProjection, waveDisplayCode, projectUnit,
  buildUnitReference, expandShortReference, checkoutUnitCount,
  encodeSlot, isMixedCode, hasMixedSlot, saturatedLetters, reserveRoot, reserveOrderUnits, bindHubLabel,
  readHubLabelReference, bindImportReceiptUnits, bindLocalReceiptUnits, bindPickupCollectionProof,
};
