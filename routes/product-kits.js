/**
 * @komerce-arch
 * @role          product-kits-routes
 * @domain        catalog
 * @layer         route
 * @criticality   medium
 * @purpose       Kits : composition privée dans l'Atelier, lecture publique autour d'un article pour la boutique.
 * @inputs        session authentifiée, kit complet ; marché et article pour la lecture publique
 * @outputs       JSON
 * @depends       services/product-kit-service.js, middleware/auth.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       none
 * @db-write      none
 * @db-write-via  services/product-kit-service.js
 * @db-txn        delegated
 * @doctrine      kit_is_a_list_not_a_stock_product
 * @impact-areas  catalog, boutique
 * @version       2027-01
 */
'use strict';

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const kits = require('../services/product-kit-service');

const handle = (work, cache = 'private, no-store') => async (req, res, next) => {
  try { const out = await work(req); res.set('Cache-Control', cache); return res.json(out); } catch (error) {
    if (error?.status && error?.code) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
};
router.get('/public', handle(req => kits.aroundProduct(req.query.market, req.query.product), 'no-cache'));
router.use(authenticate);
router.get('/', handle(req => kits.list(req.user)));
router.get('/products', handle(req => kits.search(req.user, req.query.q)));
router.get('/together', handle(req => kits.together(req.user, req.query.ids)));
router.get('/:id', handle(req => kits.read(req.user, req.params.id)));
router.post('/:id', handle(req => kits.save(req.user, req.params.id, req.body)));
router.delete('/:id', handle(req => kits.remove(req.user, req.params.id)));

module.exports = router;
