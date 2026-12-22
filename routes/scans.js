/**
 * @komerce-arch
 * @role          logistics-scans
 * @domain        logistics
 * @layer         route
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js, services/scan-operations.js, services/hub-operations.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       orders, product_suppliers, products, purchase_orders, scans, users
 * @db-write      none
 * @db-txn        service_owned
 * @doctrine      resolve_before_behavior_change, HUB-002 Operator Execution Cutover
 * @impact-areas  logistics
 * @version       2026-09
 */

/**
 * KOMERCE — Routes scan logistique (REFACTO-R3) — façade mince
 *
 * POST /api/scans             → scanOps.recordScan()
 * POST /api/scans/collect     → scanOps.collectParcel()
 * POST /api/scans/hub/receive   → arrivée physique fournisseur (avec ou sans réconciliation amont)
 * POST /api/scans/hub/reconcile → contenu constaté au déballage + réconciliation Purchase Order
 * GET  /api/scans/hub/pending → lecture seule legacy purchasing
 * POST /api/scans/verify-qr   → scanOps.verifyQr()
 * GET  /api/scans/:order_id   → lecture seule
 */

'use strict';

const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { scans } = require('../validators');
const scanOps = require('../services/scan-operations');
const hubOps = require('../services/hub-operations');
const hubReceivable = require('../services/hub-receivable');
const { parseInboundTag } = require('../services/hub-reference');
const { marketOperatorObjectScope, marketsOfPurchaseOrders } = require('../middleware/market-operator-object-scope');

// market_operator : uniquement avec execution.parcel.receive sur le(s) marché(s) de la/des PO visée(s).
// Une arrivée sans PO identifiable ne prouve aucun marché : refusée pour ce rôle.
const hubReceiveMarketOperatorScope = marketOperatorObjectScope('execution.parcel.receive', async (req) => {
  const body = req.body || {};
  const ids = [];
  const tag = body.komerce_inbound_tag ? parseInboundTag(String(body.komerce_inbound_tag).trim().toUpperCase()) : null;
  if (tag) ids.push(tag);
  for (const c of Array.isArray(body.contents) ? body.contents : []) ids.push(c && c.purchase_order_id);
  return { markets: await marketsOfPurchaseOrders(ids.filter(Boolean).length === ids.length ? ids : []) };
});

const requireAuth = authenticate;

router.post('/', authenticate, validate(scans.create), async (req, res, next) => {
  try {
    const deviceId = req.headers['x-device-id'] || null;
    const result   = await scanOps.recordScan(req.body, req.user, deviceId);
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

router.post('/collect', authenticate, requireRole(['admin', 'agent_relais']), validate(scans.collect), async (req, res, next) => {
  try {
    const result = await scanOps.collectParcel(
      req.body,
      req.user,
      req.ip,
      req.get('user-agent')
    );
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

/**
 * HUB-002 — arrivée terrain fournisseur.
 *
 * Le contenu détaillé est optionnel à l'arrivée : s'il manque, le colis reste
 * RECEIVED avec reconciliation_pending=true jusqu'au déballage.
 *
 * Body canonique :
 * {
 *   reference: "SUP-PKG-001",
 *   external_ref?: "carrier/barcode",
 *   location_ref?: "HUB-DXB-A1",
 *   contents: [{ purchase_order_id: UUID, product_sku_id?: UUID, quantity: 1 }, ...]
 *     (product_sku_id obligatoire pour une PO regroupée : la réception est répartie par ligne d'achat)
 * }
 *
 * Le client ne fournit jamais market_id, destination, SKU ou SOI : ces vérités
 * sont résolues côté serveur depuis la Purchase Order exacte par HUB-001.
 */
router.post('/hub/receive', requireAuth, hubReceiveMarketOperatorScope, requireRole(['admin', 'agent_hub', 'market_operator']), async (req, res, next) => {
  try {
    const result = await hubOps.receiveSupplierPackageCommand(req.body || {}, req.user.id, {taskSession:req.get('X-Hub-Task-Session')});
    return res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

router.post('/hub/reconcile', requireAuth, requireRole(['admin', 'agent_hub']), async (req, res, next) => {
  try {
    const result = await hubOps.reconcileSupplierPackageCommand(req.body || {}, req.user.id, {taskSession:req.get('X-Hub-Task-Session')});
    return res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

// IMPORTANT : doit rester AVANT /:order_id
router.get('/hub/pending', requireAuth, requireRole(['admin', 'agent_hub']), async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT
         o.id            AS order_id,
         o.reference,
         o.status,
         o.created_at,
         COUNT(v.purchase_order_id) AS total_pos,
         SUM(CASE WHEN v.received_quantity >= v.effective_quantity THEN 1 ELSE 0 END)  AS pos_recus,
         SUM(v.effective_quantity - v.received_quantity) FILTER (
           WHERE v.received_quantity < v.effective_quantity
         )               AS qty_manquante,
         ARRAY_AGG(
           p.name || ' (' || v.received_quantity || '/' || v.effective_quantity || ')'
           ORDER BY p.name
         )               AS articles
       FROM orders o
       JOIN v_purchase_line_progress v ON v.order_id = o.id AND v.purchase_order_id IS NOT NULL AND NOT v.cancelled
       JOIN product_suppliers ps ON ps.id = v.product_supplier_id
       JOIN products p ON p.id = ps.product_id
       WHERE o.status IN ('ordered', 'confirmed')
       GROUP BY o.id, o.reference, o.status, o.created_at
       ORDER BY o.created_at ASC`
    );
    res.json({ count: result.rows.length, orders: result.rows });
  } catch (err) { next(err); }
});

// Lecture minimale pour la réception physique Hub (admin + agent_hub uniquement ; aucun coût ni credential).
// IMPORTANT : doit rester AVANT /:order_id
router.get('/hub/receivable', requireAuth, requireRole(['admin', 'agent_hub']), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await hubReceivable.listReceivable());
  } catch (err) { next(err); }
});

router.post('/verify-qr', authenticate, requireRole(['admin', 'agent_relais']), validate(scans.verifyQr), async (req, res, next) => {
  try {
    const result = await scanOps.verifyQr(req.body, req.user);
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

// IMPORTANT : doit rester EN DERNIER (route générique)
router.get('/:order_id', authenticate, requireRole(['admin']), async (req, res, next) => {
  try {
    const orderId = String(req.params.order_id || '').trim().toLowerCase();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(orderId)) {
      return res.status(400).json({ error: 'order_id invalide — UUID attendu' });
    }
    const { rows } = await db.query(
      `SELECT s.*, u.full_name AS scanned_by_name
       FROM scans s
       LEFT JOIN users u ON u.id = s.scanned_by
       WHERE s.order_id = $1
       ORDER BY s.created_at ASC`,
      [orderId]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.triggerScan3 = scanOps.triggerScan3;
