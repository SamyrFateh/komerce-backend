/**
 * @komerce-arch
 * @role          market-delegation-supplier-routes
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated market operator, market code, supplier and local offer facts
 * @outputs       market supplier read models and audited mutations
 * @depends       db.js, middleware/auth.js, services/market-supplier-service.js, services/product-sheet-service.js, middleware/product-sheet-upload.js
 * @used-by       bootstrap/api-routes.js, public/dashboards/v44/bridge/suppliers-cockpit.js
 * @db-read       none
 * @db-write      none
 * @db-txn        route-owned-atomic
 * @doctrine      client_market_id_never_authority, single_supplier_registry
 * @impact-areas  market-delegation, sourcing
 * @version       2026-12
 */
'use strict';

const express = require('express');
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const service = require('../services/market-supplier-service');

const router = express.Router();

const handle = (work, status = 200) => async (req, res, next) => {
  try {
    const actor = { actorUserId: req.user.id, actorRole: req.user.role, marketCode: req.params.marketCode,
      correlationId: req.get('x-correlation-id') ? String(req.get('x-correlation-id')).slice(0, 200) : null };
    const body = req.body || {};
    if (body.market_id != null || body.marketId != null) return res.status(400).json({ error: 'market_id client interdit', code: 'MARKET_ID_FORBIDDEN' });
    const out = await db.withTransaction(client => work(client, actor, req, body));
    res.set('Cache-Control', 'private, no-store');
    return res.status(status).json(out);
  } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code, ...(error.details ? { details: error.details } : {}) });
    return next(error);
  }
};
const done = result => ({ ok: true, result });

router.get('/markets/:marketCode/suppliers', authenticate, handle(async (c, a) => ({ scope: 'supplier_registry', suppliers: await service.list(c, a) })));
router.get('/markets/:marketCode/supplier-products', authenticate, handle(async (c, a, req) => ({ scope: 'supplier_registry', products: await service.searchProducts(c, a, req.query.search) })));
router.get('/markets/:marketCode/suppliers/:supplierId', authenticate, handle(async (c, a, req) => ({ scope: 'supplier_registry', ...await service.read(c, a, req.params.supplierId) })));
router.post('/markets/:marketCode/suppliers', authenticate, handle(async (c, a, req, body) => done(await service.create(c, a, body)), 201));
router.post('/markets/:marketCode/suppliers/:supplierId/update', authenticate, handle(async (c, a, req, body) => done(await service.change(c, a, req.params.supplierId, 'update', body))));
router.post('/markets/:marketCode/suppliers/:supplierId/activate', authenticate, handle(async (c, a, req) => done(await service.change(c, a, req.params.supplierId, 'activate', {}))));
router.post('/markets/:marketCode/suppliers/:supplierId/deactivate', authenticate, handle(async (c, a, req) => done(await service.change(c, a, req.params.supplierId, 'deactivate', {}))));
router.post('/markets/:marketCode/suppliers/:supplierId/products', authenticate, handle(async (c, a, req, body) => done(await service.attach(c, a, req.params.supplierId, body)), 201));
// Le responsable propose : les lignes partent en Raffinerie, la Direction approuve la fiche commune à tous les pays.
router.post('/markets/:marketCode/suppliers/:supplierId/imports', authenticate, async (req, res, next) => {
  try {
    const actor = { actorUserId: req.user.id, actorRole: req.user.role, marketCode: req.params.marketCode };
    const marketId = await db.withTransaction(client => service.requireProposer(client, actor, req.params.supplierId));
    return res.status(201).json(done(await require('../services/sourcing-workspace').importSupplierProducts(req.params.supplierId, req.body, req.user, { marketId })));
  } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
});
router.post('/markets/:marketCode/supplier-offers/:offerId/confirm', authenticate, handle(async (c, a, req, body) => done(await service.confirm(c, a, req.params.offerId, body))));
router.post('/markets/:marketCode/supplier-offers/:offerId/approve', authenticate, handle(async (c, a, req) => done(await service.approve(c, a, req.params.offerId))));

// Fiche simple d'un produit local : cinq informations humaines, le reste est prérempli par le serveur.
const localProducts = require('../services/product-sheet-service');
const sheetUpload = require('../middleware/product-sheet-upload');
const direct = (work, status = 200) => async (req, res, next) => {
  try {
    const actor = { actorUserId: req.user.id, actorRole: req.user.role, marketCode: req.params.marketCode };
    res.set('Cache-Control', 'private, no-store');
    return res.status(status).json(await work(actor, req));
  } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
};
router.get('/markets/:marketCode/local-products/form', authenticate, direct(actor => localProducts.readForm(actor)));
router.get('/markets/:marketCode/local-products/suggest', authenticate, direct(async (actor, req) => { await localProducts.readForm(actor); return localProducts.suggest(req.query.name); }));
router.get('/markets/:marketCode/local-products/:productId', authenticate, direct((actor, req) => localProducts.read(actor, req.params.productId)));
router.post('/markets/:marketCode/local-products', authenticate, ...sheetUpload.accept, direct(async (actor, req) => {
  // Le droit est vérifié avant tout envoi de fichier ; une création refusée n'en laisse aucun.
  await localProducts.readForm(actor);
  return sheetUpload.withStoredFiles(req, req.user.id, async files => done(await localProducts.create(actor, req.body, files)));
}, 201));
router.post('/markets/:marketCode/local-products/:productId/receive', authenticate, direct(async (actor, req) => done(
  await localProducts.receive(actor, req.params.productId, req.body, req.get('Idempotency-Key')))));

module.exports = router;
