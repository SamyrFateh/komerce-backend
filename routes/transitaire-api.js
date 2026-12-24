/**
 * @komerce-arch
 * @role          logistics-transitaire-api
 * @domain        logistics
 * @layer         route
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js, middleware/require-market-delegated-capability.js, services/notification-service.js, services/order-status-machine.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       orders, parcel_items, parcels, relais, scan_events, users, markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling
 * @db-write      parcels, scan_events
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change, transitaire_one_market, capability_is_the_authority_not_role
 * @impact-areas  logistics
 * @version       2026-06
 */


'use strict';
/**
 * TRANSITAIRE API — Transit agent endpoints
 * Mounted at /api/transitaire
 *
 * Simplified: direct SQL + state machine (no scan-engine dependency)
 */

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { requireSingleMarketDelegatedCapability } = require('../middleware/require-market-delegated-capability');
const { transitionOrderStatus } = require('../services/order-status-machine');
const { syncScanToParcels } = require('../utils/parcelSync');
const log = require('../utils/logger').child({ module: 'transitaire-api' });

const guard = [authenticate, requireRole(['admin', 'agent_hub', 'agent_transitaire'])];

function requireTransitaireCapability(capability, options = {}) {
  const delegated = requireSingleMarketDelegatedCapability(capability, options);
  return (req, res, next) => {
    if (!req.user || req.user.role !== 'agent_transitaire') return next();
    return delegated(req, res, next);
  };
}

function delegatedMarketId(req) {
  return req.user && req.user.role === 'agent_transitaire'
    ? req.marketDelegatedCapability && req.marketDelegatedCapability.market_id
    : null;
}

// ── GET /parcels — List parcels ready for transit (shipped) ──
router.get('/parcels', ...guard, requireTransitaireCapability('logistics.read', { audit: false }), async (req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT p.id, p.reference, p.status, p.weight_kg,
             p.created_at, p.shipped_at, p.relais_id,
             o.reference AS order_ref, o.destination_island,
             u.full_name AS customer_name,
             r.name AS relais_name
      FROM parcels p
      LEFT JOIN orders o ON o.id = p.order_id
      LEFT JOIN users u ON u.id = o.user_id
      LEFT JOIN relais r ON r.id = COALESCE(p.relais_id, o.relais_id)
      WHERE p.status = 'shipped'
        ${delegatedMarketId(req) ? 'AND o.market_id = $1::uuid' : ''}
      ORDER BY p.shipped_at ASC
    `, delegatedMarketId(req) ? [delegatedMarketId(req)] : []);

    // Count items per parcel
    for (const p of rows) {
      const { rows: [cnt] } = await db.query(
        `SELECT COUNT(*)::int AS nb FROM parcel_items WHERE parcel_id = $1`, [p.id]
      );
      p.nb_items = cnt.nb;
    }

    res.json({ parcels: rows, count: rows.length });
  } catch (err) { next(err); }
});

// ── POST /ship — Confirm transit (shipped → in_transit) ──
router.post('/ship', ...guard, requireTransitaireCapability('execution.transit.confirm'), async (req, res, next) => {
  try {
    const { parcel_id, notes } = req.body;
    if (!parcel_id) return res.status(400).json({ error: 'parcel_id requis' });

    // 1. Load parcel
    const { rows: [parcel] } = await db.query(
      `SELECT p.*, o.id AS order_id, o.market_id FROM parcels p LEFT JOIN orders o ON o.id = p.order_id WHERE p.id = $1`,
      [parcel_id]
    );
    if (!parcel) return res.status(404).json({ error: 'Colis introuvable' });
    if (delegatedMarketId(req) && String(parcel.market_id || '') !== String(delegatedMarketId(req))) {
      return res.status(404).json({ error: 'Colis introuvable' });
    }
    if (parcel.status !== 'shipped') {
      return res.status(400).json({ error: `Colis en statut "${parcel.status}" — doit être "shipped" pour confirmer le transit` });
    }

    // [P1-2] Cohérence transactionnelle parcel + order.
    // Avant : UPDATE parcel direct puis try/catch order (non-bloquant) → divergence possible
    //         (parcel en in_transit avec order encore shipped si state machine order refuse)
    // Après : transaction atomique. Si l'order ne peut pas transiter, le parcel reste shipped.
    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      // 2. Transition order via state machine EN PREMIER (source of truth)
      //    Si elle refuse, on rollback et on n'a rien touché.
      if (parcel.order_id) {
        const orderResult = await transitionOrderStatus({
          orderId: parcel.order_id,
          newStatus: 'in_transit',
          actor: { id: req.user.id, role: req.user.role },
          source: 'transitaire_ship',
          note: notes || 'Transit confirmé par transitaire',
          dbClient: client,
        });

        if (!orderResult.success && !orderResult.noop) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: `Transition order refusée : ${orderResult.error}`,
            current_status: orderResult.previousStatus,
          });
        }
      }

      // 3. Transition parcel shipped → in_transit via parcelSync
      //    (alimente parcels.status + parcel_events + recompute order dans la transaction)
      //    La transition order (étape 2) a déjà été faite ci-dessus — parcelSync
      //    la retentera en no-op (idempotent par design).
      await syncScanToParcels({
        order_id:   parcel.order_id,
        step:       'in_transit',
        scan_id:    null,
        scanned_by: req.user.id,
        notes:      notes || 'Transit confirmé par transitaire',
      }, client);

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // 5. WhatsApp notification (après COMMIT, fire-and-forget)
    try {
      const { notifyParcelScan } = require('../services/notification-service');
      notifyParcelScan(parcel_id, parcel.reference, 'in_transit')
        .catch(err => log.warn({ err }, '[TRANSITAIRE] Notification error:'));
    } catch (e) { /* notification service not available */ }

    res.json({
      success: true,
      parcel: { ...parcel, status: 'in_transit' },
      message: `Colis ${parcel.reference} en transit ✈️`,
    });
  } catch (err) { next(err); }
});

// ── GET /stats — Transitaire KPIs ──
router.get('/stats', ...guard, requireTransitaireCapability('logistics.read', { audit: false }), async (req, res, next) => {
  try {
    const marketId = delegatedMarketId(req);
    const marketClause = marketId
      ? 'AND EXISTS (SELECT 1 FROM orders o WHERE o.id = p.order_id AND o.market_id = $1::uuid)'
      : '';
    const params = marketId ? [marketId] : [];
    const { rows: [stats] } = await db.query(`
      SELECT
        (SELECT COUNT(*)::int FROM parcels p WHERE p.status = 'shipped' ${marketClause}) AS ready_to_ship,
        (SELECT COUNT(*)::int FROM parcels p WHERE p.status = 'in_transit' ${marketClause}) AS in_transit,
        (SELECT COUNT(*)::int FROM parcels p WHERE p.status IN ('shipped', 'in_transit') ${marketClause}) AS total_active,
        (SELECT COALESCE(SUM(p.weight_kg), 0)::numeric(10,2) FROM parcels p WHERE p.status = 'shipped' ${marketClause}) AS total_weight_shipped,
        (SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (NOW() - p.shipped_at)) / 3600), 0)::numeric(10,1)
         FROM parcels p WHERE p.status = 'shipped' AND p.shipped_at IS NOT NULL ${marketClause}) AS avg_wait_hours,
        (SELECT COUNT(*)::int FROM parcels p
         WHERE p.status = 'shipped' AND p.shipped_at IS NOT NULL
           AND p.shipped_at < NOW() - INTERVAL '48 hours' ${marketClause}) AS overdue_shipments
    `, params);

    res.json(stats);
  } catch (err) { next(err); }
});

// ── GET /history — Recent transit events ──
router.get('/history', ...guard, requireTransitaireCapability('logistics.read', { audit: false }), async (req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT se.id, se.event_type, se.created_at, se.actor_name, se.notes,
             p.reference AS parcel_ref
      FROM scan_events se
      JOIN parcels p ON p.id = se.parcel_id
      LEFT JOIN orders o ON o.id = p.order_id
      WHERE se.event_type = 'transit_confirmed' AND se.status = 'applied'
        ${delegatedMarketId(req) ? 'AND o.market_id = $1::uuid' : ''}
      ORDER BY se.created_at DESC
      LIMIT 50
    `, delegatedMarketId(req) ? [delegatedMarketId(req)] : []);

    res.json({ events: rows });
  } catch (err) { next(err); }
});

module.exports = router;
