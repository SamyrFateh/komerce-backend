/**
 * @komerce-arch
 * @role          admin-provider-health-route
 * @domain        purchasing
 * @layer         route
 * @criticality   low
 * @inputs        admin_request
 * @outputs       provider_health_list, provider_health_detail
 * @depends       middleware/auth.js, services/provider-health-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      read_only_admin, no_pii_no_body
 * @impact-areas  purchasing
 */
'use strict';

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const health = require('../services/provider-health-service');

const router = express.Router();
const guard = [authenticate, requireRole(['admin'])];

// GET /api/admin/provider-health : un objet par prestataire (etat, depuis quand, aujourd'hui, 7 jours)
router.get('/', ...guard, async (req, res, next) => {
  try { res.json({ providers: await health.listProviders() }); } catch (err) { next(err); }
});

// GET /api/admin/provider-health/:provider : detail par operation
router.get('/:provider', ...guard, async (req, res, next) => {
  try {
    const detail = await health.getProviderDetail(req.params.provider);
    if (!detail) return res.status(404).json({ error: 'PROVIDER_NOT_FOUND' });
    res.json(detail);
  } catch (err) { next(err); }
});

module.exports = router;
