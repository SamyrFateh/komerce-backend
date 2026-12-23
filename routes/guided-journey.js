/**
 * @komerce-arch
 * @role          guided-journey-route
 * @domain        orders
 * @layer         route
 * @criticality   medium
 * @inputs        authenticated staff member, order reference
 * @outputs       minimal journey facts of one readable order
 * @depends       middleware/auth.js, services/guided-journey-facts-service.js
 * @used-by       bootstrap/api-routes.js, public/dashboards/v44/bridge/guided-journey.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      read_only_projection, no_disclosure_on_refusal
 * @impact-areas  orders, recette
 * @version       2026-12
 */
'use strict';

const express = require('express');
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { readGuidedJourney } = require('../services/guided-journey-facts-service');

const router = express.Router();

router.get('/orders/:reference', authenticate, requireRole(['admin', 'market_operator', 'agent_hub', 'agent_relais', 'agent_transitaire']), async (req, res, next) => {
  try {
    const journey = await readGuidedJourney(db, { actor: req.user, reference: req.params.reference });
    res.set('Cache-Control', 'private, no-store');
    res.json(journey);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: error.message, code: error.code });
    next(error);
  }
});

module.exports = router;
