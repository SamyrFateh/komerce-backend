/**
 * @komerce-arch
 * @role          product-sheet-drafts-routes
 * @domain        catalog
 * @layer         route
 * @criticality   medium
 * @purpose       Fiches produit commencées, communes à tous les comptes habilités à créer ; sortie Hub ou marché choisie à la fin.
 * @inputs        session authentifiée, saisie incomplète, fichiers
 * @outputs       JSON privé, fichiers privés
 * @depends       services/product-sheet-draft-service.js, middleware/auth.js, middleware/upload.js, middleware/product-video-upload.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       none
 * @db-write      none
 * @db-write-via  services/product-sheet-draft-service.js
 * @db-txn        delegated
 * @doctrine      draft_is_not_a_product
 * @impact-areas  catalog, market-delegation
 * @version       2027-01
 */
'use strict';

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const upload = require('../middleware/upload');
const video = require('../middleware/product-video-upload');
const drafts = require('../services/product-sheet-draft-service');

const handle = work => async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); return res.json(await work(req)); } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
};
// Le droit est vérifié avant de recevoir le fichier.
const visible = async (req, res, next) => {
  try { await drafts.read(req.user, req.params.id); return next(); } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
};

router.use(authenticate);
router.get('/destinations', handle(req => drafts.destinations(req.user)));
router.get('/suppliers', handle(req => drafts.listSuppliers(req.user)));
router.post('/suppliers', handle(req => drafts.createSupplier(req.user, req.body)));
router.get('/', handle(req => drafts.list(req.user)));
router.get('/:id', handle(req => drafts.read(req.user, req.params.id)));
router.post('/:id', handle(req => drafts.save(req.user, req.params.id, req.body)));
router.delete('/:id', handle(req => drafts.remove(req.user, req.params.id)));
router.post('/:id/video', visible, video.accept, handle(req => drafts.putFile(req.user, req.params.id, 'video', req.file)));
router.post('/:id/files/:key', visible, upload.single('image'), upload.validateMagicBytes, handle(req => drafts.putFile(req.user, req.params.id, req.params.key === 'video' ? '' : req.params.key, req.file)));
router.delete('/:id/files/:key', handle(req => drafts.remove(req.user, req.params.id, req.params.key)));
router.get('/:id/files/:key', async (req, res, next) => {
  try {
    const file = await drafts.readFile(req.user, req.params.id, req.params.key);
    return res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment', 'Content-Type': file.mime_type }).send(file.content);
  } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
});

module.exports = router;
