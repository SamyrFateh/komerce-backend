/**
 * @komerce-arch
 * @role          market-delegation-session-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated user
 * @outputs       session capability projection (role, markets, relay assignment, destinations)
 * @depends       middleware/auth.js, services/session-capabilities-service.js, services/simulation-visibility.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  back-office V43 shell
 * @db-read       users, e2e_test_accounts
 * @db-write      none
 * @db-txn        none
 * @doctrine      capability_is_the_authority_not_role, read_only_projection, front_shows_only_what_server_allows
 * @impact-areas  authorization, back-office-shell
 * @version       2026-12
 */
'use strict';

const express = require('express');
const { adminHoldsEveryPost } = require('../middleware/require-market-execution-capability');
const router = express.Router();
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const { getSessionCapabilities } = require('../services/session-capabilities-service');
const { isE2eTestAccount } = require('../services/simulation-visibility');

// Lecture seule : la session ne reçoit que ses propres destinations, marchés et capacités. Aucun identifiant client n'est accepté.
router.get('/session/capabilities', authenticate, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const projection = await getSessionCapabilities(db, { userId: req.user.id });
    if (!projection) return res.status(401).json({ error: 'Session inconnue', code: 'AUTH_REQUIRED' });
    if (!projection.destinations.length) return res.status(403).json({ error: 'Aucune destination du back-office pour ce profil.', code: 'NO_BACK_OFFICE_ACCESS' });
    // Recette guidée : direction et comptes de recette seulement (décision propriétaire du 26/12/2026).
    const guidedRecipe = projection.role === 'admin' || await isE2eTestAccount(req.user.id, db);
    // « Ma recette » : ouverte à tout responsable de marché (décision propriétaire du 30/12/2026). Elle ne montre aucune commande simulée.
    const managerRecipe = guidedRecipe || projection.role === 'market_operator';
    return res.json({ guidedRecipe, managerRecipe, ...(projection.role === 'admin' && adminHoldsEveryPost() ? { every_post: true } : {}), role: projection.role, central: projection.central, relay: projection.relay, markets: projection.markets, destinations: projection.destinations, contextual: projection.contextual, sourcingWrite: projection.sourcingWrite, financePosting: projection.financePosting, financeMarkets: projection.financeMarkets });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
