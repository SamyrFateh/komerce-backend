/**
 * @komerce-arch
 * @role          decision-signal-admin-service
 * @domain        decision-signals
 * @layer         service
 * @criticality   high
 * @inputs        signal_filters, signal_internal_id_or_ref, authenticated_actor, server_resolved_market_id, optional_transaction_executor
 * @outputs       signal_projection_rows, lifecycle_transition_results
 * @depends       db.js, services/signal-simulation-scope.js
 * @used-by       routes/signals.js, services/action-center-workspace.js, services/signal-service.js
 * @db-read       signals
 * @db-write      signals
 * @db-txn        caller_owned_for_market_lifecycle
 * @doctrine      signal_is_derived_fact, active_signal_states_are_open_acknowledged_snoozed, browser_uses_signal_ref_only, exact_market_scope_or_global_null
 * @impact-areas  decision-signals, admin-dashboard, market-authorization
 * @version       2026-09
 */

'use strict';

const db = require('../db');
const { EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL } = require('./signal-simulation-scope');

const FAMILY_TYPES = Object.freeze({
  ops: Object.freeze(['parcel_blocked', 'cash_expiring', 'ordered_without_purchase_order', 'purchase_order_overreceived', 'purchase_order_receipt_stuck', 'pickup_overdue', 'preparation_stuck', 'sla_breach', 'hub_tension', 'relay_tension', 'loyalty_pending']),
  eco: Object.freeze(['margin_drift', 'pricing_outlier', 'category_drift', 'recon_anomaly', 'sku_non_viable', 'sku_viable_under_conditions', 'market_evidence_insufficient', 'negative_margin', 'costing_incomplete', 'supplier_payment_review', 'financial_journal_gap', 'financial_close_economic_facts_pending']),
  sourcing: Object.freeze(['sourcing_arbitrage', 'product_dead', 'product_star', 'stock_rupture', 'best_seller_local_unavailable']),
  disputes: Object.freeze(['dispute_sensitive', 'client_dispute_open']),
});

const TYPE_FAMILY = Object.freeze(Object.entries(FAMILY_TYPES).reduce((map, [family, types]) => {
  types.forEach(type => { map[type] = family; });
  return map;
}, {}));

// D3 — types fermés par leur générateur (autoResolveSignals) : aucune
// résolution manuelle, le signal se ferme quand la cause disparaît.
const AUTO_RESOLVED_TYPES = Object.freeze([
  'supplier_payment_review', 'financial_journal_gap', 'customer_payment_attention', 'customs_declaration_pending',
  'supplier_order_ambiguous', 'parcel_blocked', 'cash_expiring', 'ordered_without_purchase_order',
  'purchase_order_overreceived', 'purchase_order_receipt_stuck', 'pickup_overdue', 'preparation_stuck', 'client_dispute_open',
]);

function isAutoResolved(signalType) {
  return AUTO_RESOLVED_TYPES.includes(signalType);
}

const RESOLUTION_NOTE_MIN = 3;
const RESOLUTION_NOTE_MAX = 500;

function normalizeResolutionNote(note) {
  const value = typeof note === 'string' ? note.trim() : '';
  if (value.length < RESOLUTION_NOTE_MIN || value.length > RESOLUTION_NOTE_MAX) return null;
  return value;
}

function familyForType(signalType) {
  return TYPE_FAMILY[signalType] || 'other';
}

function normalizeLimit(raw, fallback = 50, max = 200) {
  const value = parseInt(raw, 10);
  return Math.min(Number.isFinite(value) && value > 0 ? value : fallback, max);
}

function normalizeOffset(raw) {
  const value = parseInt(raw, 10);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function exactMarketId(value) {
  return value || null;
}

function executorOrDefault(executor) {
  return executor && typeof executor.query === 'function' ? executor : db;
}

// A snooze that has reached its deadline is logically open. Reads never
// persist that transition; a subsequent lifecycle writer can do so atomically.
const ELAPSED_SNOOZE_SQL = "(s.status = 'snoozed' AND s.snoozed_until IS NOT NULL AND s.snoozed_until <= NOW())";
const ACTIVE_SIGNAL_SQL = "(s.status IN ('open','acknowledged') OR " + ELAPSED_SNOOZE_SQL + ")";
const EFFECTIVE_STATUS_SQL = "(CASE WHEN " + ELAPSED_SNOOZE_SQL + " THEN 'open' ELSE s.status END)";
const ELAPSED_WRITER_SQL = "(status = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= NOW())";

async function listSignals(filters = {}) {
  const status = filters.status ? String(filters.status) : null;
  // Accepte une valeur unique ('critical') ou une liste séparée par virgules
  // ('critical,urgent') — même patron ANY($n::text[]) déjà utilisé pour
  // familyTypes/signal_type ci-dessous. Permet une correspondance exacte
  // avec des KPI qui agrègent plusieurs sévérités (ex. alertes_critiques
  // = critical + urgent, cf. services/dashboard-metrics/control-tower.js).
  const severityList = filters.severity
    ? String(filters.severity).split(',').map(s => s.trim()).filter(Boolean)
    : null;
  const signalType = filters.signal_type ? String(filters.signal_type) : null;
  const ownerRole = filters.owner_role ? String(filters.owner_role) : null;
  const otherFamily = filters.family === 'other';
  const familyTypes = otherFamily ? Object.keys(TYPE_FAMILY) : (Object.prototype.hasOwnProperty.call(FAMILY_TYPES, filters.family) ? FAMILY_TYPES[filters.family] : null);
  const familyPredicate = otherFamily ? 's.signal_type <> ALL($5::text[])' : 's.signal_type = ANY($5::text[])';
  const marketId = exactMarketId(filters.market_id);
  const limit = normalizeLimit(filters.limit);
  const offset = normalizeOffset(filters.offset);
  const filterParams = [status, severityList, signalType, ownerRole, familyTypes, marketId];

  const { rows } = await db.query(
    `SELECT s.*, ${ELAPSED_SNOOZE_SQL} AS snooze_elapsed
       FROM signals s
      WHERE
        (($1::text IS NULL AND ${ACTIVE_SIGNAL_SQL}) OR ${EFFECTIVE_STATUS_SQL} = $1)
        AND ($2::text[] IS NULL OR s.severity = ANY($2::text[]))
        AND ($3::text IS NULL OR s.signal_type = $3)
        AND ($4::text IS NULL OR s.owner_role = $4)
        AND ($5::text[] IS NULL OR ${familyPredicate})
        AND s.market_id IS NOT DISTINCT FROM $6::uuid
        AND ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL}
      ORDER BY
        CASE s.severity
          WHEN 'urgent' THEN 1
          WHEN 'critical' THEN 2
          WHEN 'warning' THEN 3
          ELSE 4
        END,
        s.created_at DESC, s.signal_ref ASC
      LIMIT $7 OFFSET $8`,
    [...filterParams, limit, offset]
  );

  const countResult = await db.query(
    `SELECT COUNT(*)
       FROM signals s
      WHERE
        (($1::text IS NULL AND ${ACTIVE_SIGNAL_SQL}) OR ${EFFECTIVE_STATUS_SQL} = $1)
        AND ($2::text[] IS NULL OR s.severity = ANY($2::text[]))
        AND ($3::text IS NULL OR s.signal_type = $3)
        AND ($4::text IS NULL OR s.owner_role = $4)
        AND ($5::text[] IS NULL OR ${familyPredicate})
        AND s.market_id IS NOT DISTINCT FROM $6::uuid
        AND ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL}`,
    filterParams
  );

  return {
    signals: rows.map(({ snooze_elapsed, ...signal }) => snooze_elapsed
      ? { ...signal, status: 'open', snoozed_until: null }
      : signal),
    total: parseInt(countResult.rows[0]?.count || '0', 10),
    limit,
    offset,
  };
}

async function getStats(options = {}) {
  const marketId = exactMarketId(options.market_id);
  const [severityResult, typeResult, familyResult] = await Promise.all([
    db.query(`
      SELECT severity, COUNT(*) AS count
        FROM signals s
       WHERE ${ACTIVE_SIGNAL_SQL}
         AND market_id IS NOT DISTINCT FROM $1::uuid
         AND ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL}
       GROUP BY severity`, [marketId]),
    db.query(`
      SELECT signal_type, COUNT(*) AS count
        FROM signals s
       WHERE ${ACTIVE_SIGNAL_SQL}
         AND market_id IS NOT DISTINCT FROM $1::uuid
         AND ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL}
       GROUP BY signal_type
       ORDER BY count DESC`, [marketId]),
    db.query(`
      SELECT
        CASE
          WHEN signal_type = ANY($1) THEN 'ops'
          WHEN signal_type = ANY($2) THEN 'eco'
          WHEN signal_type = ANY($3) THEN 'sourcing'
          WHEN signal_type = ANY($4) THEN 'disputes'
          ELSE 'other'
        END AS family,
        COUNT(*) AS count
        FROM signals s
       WHERE ${ACTIVE_SIGNAL_SQL}
         AND market_id IS NOT DISTINCT FROM $5::uuid
         AND ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL}
       GROUP BY family
       ORDER BY count DESC`, [FAMILY_TYPES.ops, FAMILY_TYPES.eco, FAMILY_TYPES.sourcing, FAMILY_TYPES.disputes, marketId]),
  ]);

  const bySeverity = severityResult.rows;
  return {
    total: bySeverity.reduce((sum, row) => sum + parseInt(row.count || '0', 10), 0),
    bySeverity,
    byType: typeResult.rows,
    byFamily: familyResult.rows,
  };
}

async function acknowledgeById(id, marketId = null, executor = db) {
  const q = executorOrDefault(executor);
  const result = await q.query(
    `UPDATE signals
        SET status = 'acknowledged', snoozed_until = NULL, updated_at = NOW()
      WHERE id = $1
        AND market_id IS NOT DISTINCT FROM $2::uuid
        AND (status = 'open' OR ${ELAPSED_WRITER_SQL})
      RETURNING id, signal_ref, status`,
    [id, exactMarketId(marketId)]
  );
  return result.rows[0] || null;
}

async function acknowledgeByRef(signalRef, marketId = null, executor = db) {
  const q = executorOrDefault(executor);
  const result = await q.query(
    `UPDATE signals
        SET status = 'acknowledged', snoozed_until = NULL, updated_at = NOW()
      WHERE signal_ref = $1
        AND market_id IS NOT DISTINCT FROM $2::uuid
        AND (status = 'open' OR ${ELAPSED_WRITER_SQL})
      RETURNING id, signal_ref, status, updated_at`,
    [signalRef, exactMarketId(marketId)]
  );
  return result.rows[0] || null;
}

function normalizeSnoozeHours(rawHours) {
  const parsed = parseInt(rawHours, 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 24 * 30) : 24;
}

async function snoozeById(id, rawHours, marketId = null, executor = db) {
  const q = executorOrDefault(executor);
  const hours = normalizeSnoozeHours(rawHours);
  const result = await q.query(
    `UPDATE signals
        SET status = 'snoozed',
            snoozed_until = NOW() + ($2 || ' hours')::interval,
            updated_at = NOW()
      WHERE id = $1
        AND market_id IS NOT DISTINCT FROM $3::uuid
        AND (status IN ('open','acknowledged') OR ${ELAPSED_WRITER_SQL})
      RETURNING id, signal_ref, status, snoozed_until`,
    [id, hours.toString(), exactMarketId(marketId)]
  );
  return result.rows[0] || null;
}

async function snoozeByRef(signalRef, rawHours, marketId = null, executor = db) {
  const q = executorOrDefault(executor);
  const hours = normalizeSnoozeHours(rawHours);
  const result = await q.query(
    `UPDATE signals
        SET status = 'snoozed',
            snoozed_until = NOW() + ($2 || ' hours')::interval,
            updated_at = NOW()
      WHERE signal_ref = $1
        AND market_id IS NOT DISTINCT FROM $3::uuid
        AND (status IN ('open','acknowledged') OR ${ELAPSED_WRITER_SQL})
      RETURNING id, signal_ref, status, snoozed_until, updated_at`,
    [signalRef, hours.toString(), exactMarketId(marketId)]
  );
  return result.rows[0] || null;
}

async function resolveById(id, userId, marketId = null, executor = db, note = null) {
  const q = executorOrDefault(executor);
  const result = await q.query(
    `UPDATE signals
        SET status = 'resolved',
            resolved_at = NOW(),
            resolved_by = $2,
            snoozed_until = NULL,
            meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('resolution_note', $4::text),
            updated_at = NOW()
      WHERE id = $1
        AND market_id IS NOT DISTINCT FROM $3::uuid
        AND status IN ('open','acknowledged','snoozed')
        AND signal_type <> ALL($5::text[])
      RETURNING id, signal_ref, status, resolved_at`,
    [id, userId, exactMarketId(marketId), normalizeResolutionNote(note), AUTO_RESOLVED_TYPES]
  );
  return result.rows[0] || null;
}

async function resolveByRef(signalRef, userId, marketId = null, executor = db, note = null) {
  const q = executorOrDefault(executor);
  const result = await q.query(
    `UPDATE signals
        SET status = 'resolved',
            resolved_at = NOW(),
            resolved_by = $2,
            snoozed_until = NULL,
            meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object('resolution_note', $4::text),
            updated_at = NOW()
      WHERE signal_ref = $1
        AND market_id IS NOT DISTINCT FROM $3::uuid
        AND status IN ('open','acknowledged','snoozed')
        AND signal_type <> ALL($5::text[])
      RETURNING id, signal_ref, status, resolved_at, updated_at, meta->>'resolution_note' AS resolution_note`,
    [signalRef, userId, exactMarketId(marketId), normalizeResolutionNote(note), AUTO_RESOLVED_TYPES]
  );
  return result.rows[0] || null;
}

async function hardDeleteById(id, marketId = null, executor = db) {
  const q = executorOrDefault(executor);
  const result = await q.query(
    'DELETE FROM signals WHERE id = $1 AND market_id IS NOT DISTINCT FROM $2::uuid RETURNING id',
    [id, exactMarketId(marketId)]
  );
  return result.rows[0] || null;
}

async function reactivateExpiredSnoozes(marketId = null) {
  const result = await db.query(`
    UPDATE signals
       SET status = 'open', snoozed_until = NULL, updated_at = NOW()
     WHERE status = 'snoozed'
       AND snoozed_until IS NOT NULL
       AND snoozed_until <= NOW()
       AND market_id IS NOT DISTINCT FROM $1::uuid
  `, [exactMarketId(marketId)]);
  return result.rowCount || 0;
}

async function findActiveByEntity(signalType, entityType, entityId, marketId = null) {
  if (!signalType) return null;
  const { rows } = await db.query(
    `SELECT id, signal_ref, status, snoozed_until
       FROM signals
      WHERE signal_type = $1
        AND market_id IS NOT DISTINCT FROM $4::uuid
        AND entity_type IS NOT DISTINCT FROM $2
        AND entity_id IS NOT DISTINCT FROM $3
        AND status IN ('open','acknowledged','snoozed')
      ORDER BY
        CASE status WHEN 'snoozed' THEN 1 WHEN 'acknowledged' THEN 2 ELSE 3 END,
        created_at DESC
      LIMIT 1`,
    [signalType, entityType || null, entityId || null, exactMarketId(marketId)]
  );
  return rows[0] || null;
}

module.exports = {
  FAMILY_TYPES,
  familyForType,
  listSignals,
  getStats,
  acknowledgeById,
  acknowledgeByRef,
  snoozeById,
  snoozeByRef,
  resolveById,
  AUTO_RESOLVED_TYPES,
  isAutoResolved,
  normalizeResolutionNote,
  resolveByRef,
  hardDeleteById,
  reactivateExpiredSnoozes,
  findActiveByEntity,
};
