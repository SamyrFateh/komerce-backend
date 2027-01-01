/**
 * @komerce-arch
 * @role          unsold
 * @domain        unsold-resolution
 * @layer         route
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, order_items, orders, products, unsold_items, users, v_unsold_pipeline
 * @db-write      unsold_items
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  unknown
 * @version       2026-06
 */


'use strict';
// routes/unsold.js — Komerce v8
// Gestion des invendus : listing, résolution, WhatsApp broadcast, revendeurs
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { authenticate, requireAdmin, requireRole } = require('../middleware/auth');
const { resolveReadScope } = require('../middleware/require-market-delegated-capability');

// Même autorité de lecture pour liste, statistiques et détail.
// Les writers et le message commercial conservent requireAdmin.
async function attachUnsoldReadScope(req,res,next) {
  try {
    req.unsoldMarketIds = await resolveReadScope(req, 'operations.read');
    return next();
  } catch(error) {
    if (error && error.code === 'MARKET_READ_CAPABILITY_REQUIRED') return res.status(403).json({
      code: error.code,
      error: 'Lecture des invendus non autorisée sur un marché actif.',
    });
    return next(error);
  }
}

// ── GET /api/unsold — liste des invendus disponibles ──────────────────────────
router.get('/', authenticate, requireRole(['admin', 'market_operator']), attachUnsoldReadScope, async (req, res, next) => {
  try {
    const scoped=Array.isArray(req.unsoldMarketIds);
    const sql=`SELECT v.*, m.code AS market_code FROM v_unsold_pipeline v
       JOIN unsold_items ui ON ui.id = v.id
       JOIN orders o ON o.id = ui.order_id
       LEFT JOIN markets m ON m.id = o.market_id
       WHERE o.payment_status IS DISTINCT FROM 'paid'`
       +(scoped?' AND o.market_id = ANY($1::uuid[])':'');
    const {rows}=scoped
      ? await db.query(sql,[req.unsoldMarketIds])
      : await db.query(sql);
    res.set('Cache-Control','private, no-store');
    res.json(rows);
  } catch(err) { next(err); }
});

// F3 #4107/#4115 : aucun délai ne transfère à Komerce la propriété d'un
// colis payé. auto_unsold() modifie aujourd'hui l'ordre entier et rend le
// même article vendable alors que son code client peut encore fonctionner.
// Avant doctrine de garde / clôture financière et circuit par colis : arrêt.
router.post('/scan', authenticate, requireAdmin, (_req, res) => res.status(409).json({
  code: 'UNSOLD_NO_SHOW_NOT_CERTIFIED',
  error: 'Pas de liquidation automatique de colis non retiré : intervention du marché requise.'
}));

// ── GET /api/unsold/stats — statistiques invendus ─────────────────────────────
router.get('/stats/summary', authenticate, requireRole(['admin','market_operator']), attachUnsoldReadScope, async (req, res, next) => {
  try {
    const scoped=Array.isArray(req.unsoldMarketIds);
    const sql=`
      SELECT
        COUNT(*)                                    AS total_actifs,
        SUM(v.unsold_price_kmf)                       AS valeur_liquidation_kmf,
        SUM(v.original_price_kmf)                     AS valeur_initiale_kmf,
        AVG(v.jours_en_stock)::NUMERIC(5,1)           AS jours_moy_en_stock,
        COUNT(*) FILTER (WHERE v.channel = 'whatsapp') AS canal_whatsapp,
        COUNT(*) FILTER (WHERE v.channel = 'reseller') AS canal_revendeur,
        COUNT(*) FILTER (WHERE v.channel = 'both')     AS canal_both
      FROM v_unsold_pipeline v
      JOIN unsold_items ui ON ui.id = v.id
      JOIN orders o ON o.id = ui.order_id
      WHERE o.payment_status IS DISTINCT FROM 'paid'
      ${scoped?'AND o.market_id = ANY($1::uuid[])':''}
    `;
    const {rows}=scoped
      ? await db.query(sql,[req.unsoldMarketIds])
      : await db.query(sql);
    res.set('Cache-Control','private, no-store');
    res.json(rows[0]);
  } catch(err) { next(err); }
});

// ── GET /api/unsold/:id — détail d'un invendu ─────────────────────────────────
router.get('/:id', authenticate, requireRole(['admin', 'market_operator']), attachUnsoldReadScope, async (req, res, next) => {
  try {
    const scoped = Array.isArray(req.unsoldMarketIds);
    // The active pipeline excludes resolved items. Detail must remain readable after
    // resolution, under the same payment and market guards.
    const sql = `SELECT ui.id, ui.product_name, ui.original_price_kmf, ui.unsold_price_kmf,
       ui.channel, ui.status, ui.unsold_at, ui.resolved_at, ui.resolved_price_kmf,
       ui.notes, ui.reseller_id, v.remise_pct, v.jours_en_stock,
       o.reference AS order_ref, o.payment_status, m.code AS market_code,
       u.full_name AS client_name, u.phone AS client_phone
       FROM unsold_items ui
       JOIN orders o ON o.id = ui.order_id
       JOIN users u ON u.id = o.user_id
       LEFT JOIN markets m ON m.id = o.market_id
       LEFT JOIN v_unsold_pipeline v ON v.id = ui.id
       WHERE ui.id = $1 AND o.payment_status IS DISTINCT FROM 'paid'`
       + (scoped ? ' AND o.market_id = ANY($2::uuid[])' : '');
    const params = scoped ? [req.params.id, req.unsoldMarketIds] : [req.params.id];
    const { rows } = await db.query(sql, params);
    res.set('Cache-Control', 'private, no-store');
    if (!rows.length) return res.status(404).json({ error: 'Invendu introuvable' });
    res.json(rows[0]);
  } catch(err) { next(err); }
});

// ── PATCH /api/unsold/:id — mettre à jour prix ou canal ───────────────────────
router.patch('/:id', authenticate, requireAdmin, async (req, res, next) => {
  const { unsold_price_kmf, channel, notes } = req.body;
  try {
    const { rows } = await db.query(
      `UPDATE unsold_items ui
       SET unsold_price_kmf = COALESCE($1, ui.unsold_price_kmf),
           channel          = COALESCE($2, ui.channel),
           notes            = COALESCE($3, ui.notes)
       WHERE ui.id = $4 AND ui.status = 'available'
         AND EXISTS (SELECT 1 FROM orders o WHERE o.id = ui.order_id
                       AND o.payment_status IS DISTINCT FROM 'paid')
       RETURNING ui.*`,
      [unsold_price_kmf, channel, notes, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invendu introuvable' });
    res.json(rows[0]);
  } catch(err) { next(err); }
});

// ── POST /api/unsold/:id/resolve — marquer comme vendu/donné/détruit ──────────
router.post('/:id/resolve', authenticate, requireAdmin, async (req, res, next) => {
  const { status, resolved_price_kmf, reseller_id, notes } = req.body;
  const VALID = ['sold_whatsapp', 'sold_reseller', 'donated', 'destroyed'];
  if (!VALID.includes(status)) return res.status(400).json({ error: 'Statut invalide' });

  try {
    const { rows } = await db.query(
      `UPDATE unsold_items ui
       SET status             = $1,
           resolved_at        = NOW(),
           resolved_price_kmf = $2,
           reseller_id        = $3,
           notes              = COALESCE($4, ui.notes)
       WHERE ui.id = $5 AND ui.status = 'available'
         AND EXISTS (SELECT 1 FROM orders o WHERE o.id = ui.order_id
                       AND o.payment_status IS DISTINCT FROM 'paid')
       RETURNING ui.*`,
      [status, resolved_price_kmf, reseller_id, notes, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invendu introuvable' });
    res.json(rows[0]);
  } catch(err) { next(err); }
});

// ── GET /api/unsold/:id/whatsapp — générer le message WA de liquidation ────────
router.get('/:id/whatsapp', authenticate, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT v.*, o.market_id AS message_market_id FROM v_unsold_pipeline v
       JOIN unsold_items ui ON ui.id = v.id
       JOIN orders o ON o.id = ui.order_id
       WHERE v.id = $1 AND o.payment_status IS DISTINCT FROM 'paid'`, [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invendu introuvable' });
    const item = rows[0];

    const money = await require('../services/fx-authority').marketMoney(db, { marketId: item.message_market_id },
      [item.original_price_kmf, item.unsold_price_kmf]);
    const remise = Math.round((1 - item.unsold_price_kmf / item.original_price_kmf) * 100);

    const message = [
      `🏷️ *PROMOTION KOMERCE — Stock limité*`,
      ``,
      `📦 *${item.product_name}*`,
      ``,
      `~~Prix normal : ${money(item.original_price_kmf)}~~`,
      `✅ *Prix soldé : ${money(item.unsold_price_kmf)}* (-${remise}%)`,
      ``,
      `Pour commander : répondez à ce message ou contactez-nous sur WhatsApp.`,
      ``,
      `_Komerce · depuis Dubaï_`,
    ].join('\n');

    res.json({ message, item });
  } catch(err) { next(err); }
});


module.exports = router;
