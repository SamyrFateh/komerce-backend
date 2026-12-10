/**
 * @komerce-arch
 * @role          orders-dispute-mutation-boundary
 * @domain        orders
 * @layer         service
 * @criticality   critical
 * @inputs        db_or_transaction_executor, dispute workflow payload
 * @outputs       dispute read model, mutated dispute row
 * @depends       services/order-reference-v2.js, services/signal-service.js (executor fourni par l'appelant)
 * @used-by       services/market-delegation-client-case-service.js, services/relay-return-request-service.js
 * @db-read       disputes, orders, order_reference_units
 * @db-write      disputes
 * @db-write-via:signal-service signals
 * @db-txn        caller_transaction_preserved
 * @doctrine      lifecycle_owner_persistence_boundary, refund_authority_never_delegated
 * @impact-areas  orders, market-delegation
 * @version       2026-09
 */
'use strict';

const referenceV2 = require('./order-reference-v2');

function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') {
    throw new TypeError('dispute-mutation-service: executor.query requis');
  }
  return executor;
}

class DisputeValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

// open -> processing -> resolved|closed. Pas de saut, pas de retour arrière
// silencieux — un litige rouvert redevient explicitement 'processing'.
const STATUS = Object.freeze({ OPEN: 'open', PROCESSING: 'processing', RESOLVED: 'resolved', CLOSED: 'closed' });
const ALLOWED_TRANSITIONS = Object.freeze({
  open: ['processing'],
  processing: ['resolved', 'closed', 'open'],
  resolved: ['closed', 'processing'],
  closed: ['processing'],
});

const DISPUTE_COLUMNS = `id, order_id, type, level, status, description, photo_urls, resolution,
            refund_kmf, refund_eur, created_by, resolved_by, resolved_at, created_at, updated_at`;

/**
 * Owner write boundary for a product-return REQUEST. No receipt, credit or
 * resale is inferred from this write. Called inside the relay transaction.
 */
async function createProductReturnRequest(executor, {
  orderId, orderItemId, quantity, reason, description, actorId,
}) {
  const db = requireExecutor(executor);
  const { rows: [request] } = await db.query(
    `INSERT INTO disputes
      (order_id, type, status, description, return_order_item_id,
       return_quantity, return_reason, created_by)
     VALUES ($1, 'product_return', 'open', $2, $3, $4, $5, $6)
     RETURNING id, order_id, type, status, description,
               return_order_item_id, return_quantity, return_reason, created_at`,
    [orderId, description || null, orderItemId, quantity, reason, actorId]
  );
  await require('./signal-service').syncDisputeSignal(request.id, db);
  return request;
}

async function listDisputesForMarket(marketId, executor) {
  const db = requireExecutor(executor);
  const { rows } = await db.query(
    `SELECT d.id, d.order_id, o.reference AS order_reference, d.type, d.level, d.status, d.description, d.resolution,
            d.created_at, d.updated_at, d.resolved_at
       FROM disputes d
       JOIN orders o ON o.id = d.order_id
      WHERE o.market_id = $1
      ORDER BY (d.status = 'open') DESC, (d.status = 'processing') DESC, d.created_at DESC`,
    [marketId]
  );
  // The return request identifies a sold line and a quantity, not which
  // individual physical units were returned. Expose only line membership.
  const v2Returns = rows.filter(row => row.type === 'product_return' && referenceV2.isOrderReference(row.order_reference));
  const byDispute = new Map();
  if (v2Returns.length) {
    const { rows: units } = await db.query(`SELECT d.id AS dispute_id, u.ordinal
      FROM disputes d JOIN orders o ON o.id=d.order_id
      JOIN order_reference_units u ON u.order_id=o.id AND u.order_item_id=d.return_order_item_id
      WHERE o.market_id=$1 AND d.id=ANY($2::uuid[]) ORDER BY d.id,u.ordinal`,
      [marketId, v2Returns.map(row => row.id)]);
    for (const unit of units) {
      const key = String(unit.dispute_id);
      if (!byDispute.has(key)) byDispute.set(key, []);
      byDispute.get(key).push(unit.ordinal);
    }
  }
  return rows.map(row => {
    const projection = referenceV2.orderProjection(row.order_reference);
    if (projection.reference_version !== 2) return row;
    return { ...row, order_short_reference: projection.short_reference, order_reference_version: 2,
      ...(row.type === 'product_return' ? { return_line_article_references: (byDispute.get(String(row.id)) || []).map(ordinal => referenceV2.projectUnit(row.order_reference, ordinal)) } : {}) };
  });
}

/**
 * Récupère un litige en garantissant qu'il appartient (via order_id) au
 * marché indiqué. null (jamais une erreur) si le litige existe sur un autre
 * marché — pour ne jamais confirmer l'existence d'une ressource hors
 * périmètre.
 */
async function getOwnedDispute(disputeId, marketId, executor) {
  const db = requireExecutor(executor);
  const { rows } = await db.query(
    `SELECT d.id, d.order_id, d.type, d.level, d.status, d.description, d.photo_urls, d.resolution,
            d.refund_kmf, d.refund_eur, d.created_by, d.resolved_by, d.resolved_at, d.created_at, d.updated_at,
            o.market_id
       FROM disputes d
       JOIN orders o ON o.id = d.order_id
      WHERE d.id = $1
      FOR UPDATE OF d`,
    [disputeId]
  );
  const dispute = rows[0];
  if (!dispute || String(dispute.market_id) !== String(marketId)) return null;
  return dispute;
}

/**
 * Fait avancer le statut d'un litige et/ou sa note de résolution.
 * N'écrit JAMAIS refund_kmf ni refund_eur — ces colonnes restent
 * exclusivement sous autorité centrale, quel que soit le statut atteint.
 * Une transition hors ALLOWED_TRANSITIONS est refusée explicitement (pas de
 * saut open -> resolved).
 *
 * @param {string} disputeId
 * @param {string} marketId
 * @param {object} patch
 * @param {string} [patch.status]
 * @param {string} [patch.resolution]
 * @param {string} actorUserId
 * @param {object} executor
 * @returns {Promise<{before: object, after: object}|null>} null si hors marché
 */
async function updateDisputeWorkflow(disputeId, marketId, patch, actorUserId, executor) {
  const db = requireExecutor(executor);
  const before = await getOwnedDispute(disputeId, marketId, db);
  if (!before) return null;

  const nextStatus = patch.status !== undefined ? String(patch.status) : before.status;
  if (patch.status !== undefined) {
    if (!Object.values(STATUS).includes(nextStatus)) {
      throw new DisputeValidationError('DISPUTE_STATUS_INVALID', `Statut invalide (${nextStatus}).`, 400);
    }
    const allowed = ALLOWED_TRANSITIONS[before.status] || [];
    if (nextStatus !== before.status && !allowed.includes(nextStatus)) {
      throw new DisputeValidationError(
        'DISPUTE_TRANSITION_INVALID',
        `Transition ${before.status} -> ${nextStatus} non autorisée.`,
        409
      );
    }
  }

  if (patch.resolution !== undefined && patch.resolution !== null && (typeof patch.resolution !== 'string' || patch.resolution.length > 2000)) {
    throw new DisputeValidationError('DISPUTE_RESOLUTION_INVALID','Note de résolution invalide (2000 caractères maximum).',400);
  }
  const nextResolution = patch.resolution !== undefined ? (String(patch.resolution || '').trim() || null) : before.resolution;
  const closesNow = ['resolved', 'closed'].includes(nextStatus) && !['resolved', 'closed'].includes(before.status);
  if (closesNow && (typeof nextResolution !== 'string' || nextResolution.trim().length < 3)) {
    throw new DisputeValidationError('DISPUTE_RESOLUTION_REQUIRED','Une note factuelle est requise pour le contrôle du litige.',400);
  }
  if(nextStatus===before.status && (nextResolution??null)===(before.resolution??null)) return {before,after:before,changed:false};

  const { rows } = await db.query(
    `UPDATE disputes
        SET status = $2,
            resolution = $3,
            resolved_by = CASE WHEN $4 THEN $5::uuid ELSE resolved_by END,
            resolved_at = CASE WHEN $4 THEN now() ELSE resolved_at END,
            updated_at = now()
      WHERE id = $1
      RETURNING ${DISPUTE_COLUMNS}`,
    [disputeId, nextStatus, nextResolution, closesNow, actorUserId]
  );
  await require('./signal-service').syncDisputeSignal(disputeId, db);
  return { before, after: rows[0], changed:true };
}

module.exports = {
  STATUS,
  ALLOWED_TRANSITIONS,
  DisputeValidationError,
  listDisputesForMarket,
  createProductReturnRequest,
  getOwnedDispute,
  updateDisputeWorkflow,
};
