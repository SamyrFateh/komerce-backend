/**
 * @komerce-arch
 * @role          market-delegation-session-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated user
 * @outputs       session capability projection (role, markets, relay assignment, destinations)
 * @depends       middleware/auth.js, services/session-capabilities-service.js
 * @used-by       bootstrap/api-routes.js, back-office V43 shell
 * @db-read       users
 * @db-write      none
 * @db-txn        none
 * @doctrine      capability_is_the_authority_not_role, read_only_projection, front_shows_only_what_server_allows
 * @impact-areas  authorization, back-office-shell
 * @version       2026-12
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const { getSessionCapabilities } = require('../services/session-capabilities-service');

// Lecture seule : la session ne reçoit que ses propres destinations, marchés et capacités. Aucun identifiant client n'est accepté.
router.get('/session/capabilities', authenticate, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const projection = await getSessionCapabilities(db, { userId: req.user.id });
    if (!projection) return res.status(401).json({ error: 'Session inconnue', code: 'AUTH_REQUIRED' });
    if (!projection.destinations.length) return res.status(403).json({ error: 'Aucune destination du back-office pour ce profil.', code: 'NO_BACK_OFFICE_ACCESS' });
    return res.json({ role: projection.role, central: projection.central, relay: projection.relay, markets: projection.markets, destinations: projection.destinations, contextual: projection.contextual, sourcingWrite: projection.sourcingWrite, financePosting: projection.financePosting, financeMarkets: projection.financeMarkets });
  } catch (err) {
    next(err);
  }
});

router.use('/recette', require('./e2e-recette'));

module.exports = router;
