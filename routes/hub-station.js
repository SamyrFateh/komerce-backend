/**
 * @komerce-arch
 * @role          hub-station-routes
 * @domain        logistics
 * @layer         route
 * @owner         backend-core
 * @criticality   high
 * @purpose       API des trois surfaces Hub Scan First : poste agent, Kanban géant, supervision du responsable Hub.
 * @inputs        session authentifiée, code scanné, décisions motivées
 * @outputs       JSON privé, planches HTML imprimables
 * @depends       services/hub-dispatch-station.js, services/hub-operations.js, services/hub-opaque-labels.js, services/hub-station-service.js, services/hub-station-supervision.js, services/purchasing-completion-service.js, middleware/auth.js, middleware/upload-hub.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, relais, hub_scan_stations, hub_piece_results
 * @db-write      none
 * @db-txn        une transaction par geste
 * @doctrine      server_derived_market_scope ; kanban_projection_only
 * @impact-areas  hub, dashboard
 * @version       2026-12
 */
'use strict';

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const uploadHub = require('../middleware/upload-hub');
const { listAuthorizedMarketsForCapability } = require('../services/market-delegation-service');
const { hasGrant } = require('../services/hub-authorization-service');
const { completeOrdersForPhysicalUnit } = require('../services/purchasing-completion-service');
const station = require('../services/hub-station-service');
const supervision = require('../services/hub-station-supervision');
const dispatch = require('../services/hub-dispatch-station');
const hubLabels = require('../services/hub-opaque-labels');
const hubOps = require('../services/hub-operations');

const { LabelError } = hubLabels;
const { HubPhysicalError } = require('../services/hub-physical-identity');
const QRCode = require('qrcode');

const router = express.Router();
router.use(authenticate, requireRole(['admin', 'agent_hub']));

// Le périmètre de marchés est dérivé du serveur : sans délégation nominative, l'agent Hub couvre tous les marchés actifs.
router.use(async (req, res, next) => {
  try {
    const grants = req.user.role === 'admin' ? [] : await listAuthorizedMarketsForCapability(db, { userId: req.user.id, requiredCapability: 'operations.read' });
    const { rows } = await db.query('SELECT id FROM markets WHERE is_active = TRUE AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[]))', [grants.length ? grants.map((g) => g.market_id) : null]);
    req.hubMarketIds = rows.map((r) => r.id);
    res.set('Cache-Control', 'private, no-store');
    next();
  } catch (err) { next(err); }
});

// Responsable Hub : administrateur, ou agent Hub à qui la Direction a confié une autorisation nominative.
async function isResponsible(user) {
  if (user.role === 'admin') return true;
  return await hasGrant(db, user.id, 'purchase_commitment') || hasGrant(db, user.id, 'supplier_payment');
}
const responsible = async (req, res, next) => {
  try {
    if (await isResponsible(req.user)) return next();
    return res.status(403).json({ code: 'HUB_RESPONSIBLE_REQUIRED', error: 'Réservé au responsable Hub' });
  } catch (err) { return next(err); }
};
const handle = (work) => async (req, res, next) => {
  try { await work(req, res); } catch (err) {
    if (err instanceof station.StationError || err instanceof LabelError) return res.status(err.status).json({ code: err.code, error: err.message });
    if (err instanceof station.ScanRefused || err instanceof HubPhysicalError) return res.status(409).json({ code: err.code || 'HUB_STATION_REFUSED', error: err.message });
    return next(err);
  }
};
const sheetService = require('../services/product-sheet-service');
const sheetUpload = require('../middleware/product-sheet-upload');
const sheetHandler = fn => async (req, res, next) => {
  try { res.json(await fn(req)); } catch (e) { if (e.status) return res.status(e.status).json({error:e.message,code:e.code}); next(e); }
};
const sheetActor = req => ({actorUserId:req.user.id, actorRole:req.user.role});
router.get('/product-sheet/form', responsible, sheetHandler(req => sheetService.readForm(sheetActor(req))));
router.get('/product-sheet/suggest', responsible, sheetHandler(req => sheetService.suggest(req.query.name)));
router.get('/product-sheet/purchases', responsible, sheetHandler(req=>sheetService.listHubDraftPurchases(sheetActor(req))));
router.get('/product-sheet/:productRef/purchase', responsible, sheetHandler(req=>sheetService.readHubDraftPurchase(sheetActor(req),req.params.productRef)));
router.post('/product-sheet/:productRef/purchase', responsible, sheetHandler(req=>sheetService.completeHubDraftPurchase(sheetActor(req),req.params.productRef,req.body||{})));
router.post('/product-sheet', responsible, ...sheetUpload.accept, sheetHandler(async req => ({
  result: await sheetUpload.withStoredFiles(req, req.user.id, files => sheetService.create(sheetActor(req),req.body,files))
})));
const scope = (req) => ({ marketIds: req.hubMarketIds, actorId: req.user.id });
const dropFile = (req) => { if (req.file?.path) try { fs.unlinkSync(req.file.path); } catch (_) { /* déjà supprimé */ } };

// Après commit : complétude des commandes servies par les pièces de ce colis (même service que la réception existante).
async function completeParcel(parcelId, actorId) {
  const { rows } = await db.query("SELECT physical_unit_id FROM hub_piece_results WHERE parcel_unit_id = $1 AND kind = 'CONFORMING' AND voided_at IS NULL", [parcelId]);
  for (const row of rows) await completeOrdersForPhysicalUnit(row.physical_unit_id, { actor: { id: actorId } });
}

// ── Poste agent ─────────────────────────────────────────────────────────────────────────────────────────────
router.get('/stations', handle(async (req, res) => {
  const { rows } = await db.query('SELECT id, code, activity FROM hub_scan_stations ORDER BY code');
  res.json({ stations: rows, responsible: await isResponsible(req.user), agent: req.user.full_name || req.user.name || req.user.email || null });
}));
router.post('/stations', handle(async (req, res) => {
  res.status(201).json(await db.withTransaction((q) => supervision.createStation(q, req.body?.activity || 'SORT')));
}));
router.get('/stations/:id', handle(async (req, res) => res.json(await station.stationView(db, req.params.id))));
router.post('/stations/:id/scan', handle(async (req, res) => {
  const outcome = await station.scan({ stationId: req.params.id, code: req.body?.code, requestKey: req.get('Idempotency-Key'), role: req.user.role, ...scope(req) }, { transaction: db.withTransaction });
  if (outcome.completed) await completeParcel(outcome.completed, req.user.id);
  res.json({ signal: outcome.signal, message: outcome.message, replayed: Boolean(outcome.replayed), capture: Boolean(outcome.capture), view: await station.stationView(db, req.params.id) });
}));
router.post('/stations/:id/photo', uploadHub.single('photo'), uploadHub.validateMagicBytes, handle(async (req, res) => {
  if (!req.file) throw new station.StationError(400, 'HUB_STATION_PHOTO_REQUIRED', 'Photo manquante');
  try {
    const outcome = await db.withTransaction((q) => station.attachPhoto(q, { stationId: req.params.id, photoUrl: uploadHub.PUBLIC_PREFIX + req.file.filename, actorId: req.user.id }));
    res.status(201).json({ ...outcome, view: await station.stationView(db, req.params.id) });
  } catch (err) { dropFile(req); throw err; }
}));
// Étiquette à imprimer : identité opaque, marché et relais. Lecture seule, une réimpression ne change rien.
router.get('/labels/:id', handle(async (req, res) => {
  const label = await station.labelById(db, req.params.id);
  if (!label || !req.hubMarketIds.includes(label.market_id)) throw new station.StationError(404, 'HUB_LABEL_NOT_FOUND', 'Étiquette introuvable');
  res.json({ alias: label.short_alias, market: label.market_code, relay: label.relay_code, qr: await QRCode.toDataURL(label.qr_value, { errorCorrectionLevel: 'M', margin: 2, width: 270 }) });
}));

// ── Kanban géant : lecture seule ────────────────────────────────────────────────────────────────────────────
router.get('/wall', handle(async (req, res) => res.json(await supervision.wall(db, scope(req)))));

// ── Entrepôt : de la réception au départ, tout agent Hub (décision propriétaire du 30/12). Les réglages restent au responsable. ─────────────────────────────────────────────────────────────────────────────────────────
router.get('/supervision', handle(async (req, res) => res.json({ ...await supervision.supervision(db, scope(req)), responsible: await isResponsible(req.user) })));
// Un geste = une transaction. Chaque décision garde son motif et son auteur.
const gesture = (work, after) => handle(async (req, res) => {
  const result = await db.withTransaction((q) => work(q, { ...scope(req), ...req.params }, req.body || {}));
  if (after) await after(result, req);
  res.json({ ok: true, ...(result && typeof result === 'object' ? result : {}) });
});
// Ticket d'une KomBox en fermeture : destination lisible et QR déjà attribué.
router.get('/boxes/:id/label', handle(async (req, res) => {
  const box = /^[0-9a-f-]{36}$/i.test(req.params.id) ? await dispatch.boxById(db, req.params.id) : null;
  if (!box || !req.hubMarketIds.includes(box.market_id)) throw new station.StationError(404, 'HUB_BOX_NOT_FOUND', 'KomBox introuvable');
  res.json({ alias: box.short_alias, market: box.market_code, relay: box.relay_code, rail: dispatch.RAIL[box.rail] || '', pieces: box.pieces, qr: await QRCode.toDataURL(box.qr_value, { errorCorrectionLevel: 'M', margin: 2, width: 270 }) });
}));
// Même écrivain et même clé d'idempotence que l'atelier V44 ; l'identité QR naît avec la KomBox.
router.post('/boxes', handle(async (req, res) => {
  const { rows: [relay] } = await db.query('SELECT id, short_code, market_id FROM relais WHERE id::text = $1 AND is_active AND short_code IS NOT NULL AND market_id = ANY($2::uuid[])', [String(req.body?.relais_id || ''), req.hubMarketIds]);
  if (!relay || !['AIR_EXPRESS', 'SEA_STANDARD'].includes(req.body?.rail)) throw new station.StationError(400, 'HUB_BOX_DESTINATION_INVALID', 'Choisir un relais et un transport');
  const out = await hubOps.createOperatorUnitCommand({ unit_type: 'MARKET_PARCEL' }, req.user.id, {
    idempotencyKey: req.get('Idempotency-Key') || crypto.randomUUID(), idempotencyScope: relay.market_id, marketId: relay.market_id, workshop: { market_id: relay.market_id, relay: relay.short_code, rail: req.body.rail } });
  if (out.status >= 300) return res.status(out.status).json(out.body);
  const label = await db.withTransaction((q) => hubLabels.issueBoxLabel(q, { boxId: out.body.physical_unit.id, marketId: relay.market_id, actorId: req.user.id }));
  return res.status(201).json({ id: out.body.physical_unit.id, code: `KOMBOX ${label.short_alias}` });
}));
router.get('/boxes/blank-sheet', handle(async (_req, res) => { res.type('html').send(await supervision.blankBoxSheet()); }));
router.get('/boxes/sheet', handle(async (req, res) => { res.type('html').send(await supervision.boxSheet(db, scope(req))); }));
router.patch('/stations/:id', gesture((q, ctx, body) => supervision.setActivity(q, { stationId: ctx.id, activity: body.activity })));
router.post('/boxes/:id/approve-close', gesture((q, ctx, body) => supervision.approveClose(q, { ...ctx, boxId: ctx.id, reason: body.reason })));
router.post('/shipments', handle(async (req, res) => {
  res.status(201).json(await db.withTransaction((q) => supervision.createShipment(q, { ...scope(req), marketId: req.body?.market, actor: { id: req.user.id, role: req.user.role } })));
}));
router.get('/shipments/sheet', handle(async (req, res) => { res.type('html').send(await supervision.shipmentSheet(db, scope(req))); }));
router.get('/forwarders/sheet', handle(async (_req, res) => { res.type('html').send(await supervision.badgeSheet(db)); }));
router.put('/settings', responsible, gesture((q, ctx, body) => supervision.updateSettings(q, { ...ctx, patch: body })));
router.post('/lanes', gesture((q, ctx, body) => supervision.createLane(q, { ...ctx, relaisId: body.relais_id, rail: body.rail })));
router.patch('/containers/:kind/:id', gesture(async (q, ctx, body) => { await supervision.updateContainer(q, { ...ctx, kind: ctx.kind === 'box' ? 'BOX' : 'LANE', full: body.full, active: body.active }); }));
router.post('/stations/:id/release', gesture((q, ctx, body) => supervision.releaseStation(q, { ...ctx, stationId: ctx.id, reason: body.reason }),
  async (result, req) => { if (result.completed) await completeParcel(result.completed, req.user.id); }));
router.post('/parcels/:id/reopen', gesture((q, ctx, body) => supervision.reopenParcel(q, { ...ctx, unitId: ctx.id, stationId: body.station_id, reason: body.reason })));
router.post('/pieces/:id/resolve', gesture((q, ctx, body) => supervision.resolvePiece(q, { ...ctx, resultId: ctx.id, resolution: body.resolution, reason: body.reason })));
router.post('/pieces/:id/reassign', gesture((q, ctx, body) => supervision.reassign(q, { ...ctx, defectId: ctx.id, resultId: body.result_id, reason: body.reason }),
  async (result, req) => completeOrdersForPhysicalUnit(result.unit_id, { actor: { id: req.user.id } })));
router.post('/purchase-orders/:id/unit-aliases', gesture((q, ctx, body) => supervision.linkSupplierAlias(q, { ...ctx, poId: ctx.id, supplierCode: body.supplier_code, labelCode: body.label_code })));
router.post('/pieces/:id/photo', uploadHub.single('photo'), uploadHub.validateMagicBytes, handle(async (req, res) => {
  if (!req.file) throw new station.StationError(400, 'HUB_STATION_PHOTO_REQUIRED', 'Photo manquante');
  try {
    await db.withTransaction((q) => supervision.completePhoto(q, { ...scope(req), resultId: req.params.id, photoUrl: uploadHub.PUBLIC_PREFIX + req.file.filename, reason: req.body?.reason }));
    res.status(201).json({ ok: true });
  } catch (err) { dropFile(req); throw err; }
}));
router.get('/purchase-orders/:id/sheet', handle(async (req, res) => {
  res.type('html').send(await db.withTransaction((q) => supervision.purchaseOrderSheet(q, { ...scope(req), poId: req.params.id })));
}));
router.get('/commands/sheet', handle(async (req, res) => { res.type('html').send(await supervision.commandSheet(db, scope(req))); }));

module.exports = router;
