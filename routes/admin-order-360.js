/**
 * @komerce-arch
 * @role          canonical-order-360-route
 * @domain        admin-dashboard
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_admin, order_reference
 * @outputs       authorized_order_360_projection, purchasing_projection_only_when_admin_guard_matches
 * @depends       middleware/auth, middleware/require-market-delegated-role, middleware/require-market-delegated-capability, middleware/require-dashboard-global-authority, services/order-360, services/checkout-observation-reader, services/golden-upstream-evidence, services/order-reference-v2.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       orders, order_reference_units, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, dashboard_global_access_grants
 * @db-write      none
 * @db-txn        none
 * @doctrine      entity_360_reunites_without_recomputing, capability_is_the_authority_not_role, fail_closed_unresolved_market
 * @impact-areas  admin-dashboard, orders, purchasing, market-authorization
 * @version       2026-10-d6
 */

'use strict';

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { attachMarketDelegatedRoleFor } = require('../middleware/require-market-delegated-role');
const { attachAuthorizedMarketsForCapability } = require('../middleware/require-market-delegated-capability');
const { hasDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');
const order360 = require('../services/order-360');
const referenceV2 = require('../services/order-reference-v2');
const {readCheckoutObservation}=require('../services/checkout-observation-reader');
const { listAuthorizedMarketsForCapability } = require('../services/market-delegation-service');
const { projectGoldenEvidence } = require('../services/golden-e2e-cockpit');
const { projectUpstreamEvidence } = require('../services/golden-upstream-evidence');
const db = require('../db');
const log = require('../utils/logger').child({ module: 'admin-order-360' });

const router = express.Router();
const attachOperationsReadMarkets = attachAuthorizedMarketsForCapability('operations.read', { audit: false });

async function attachOrder360Authority(req, res, next) {
  try {
    const globalAllowed = req.user?.role === 'admin';
    if (globalAllowed) {
      req.dashboardGlobalAuthority = true;
      return next();
    }
    return attachOperationsReadMarkets(req, res, next);
  } catch (err) {
    return next(err);
  }
}


async function resolveOrderReference(req, res, next) {
  try {
    let lookup = req.params.orderReference;
    // A contextual short reference is explicit; without context, preserve
    // historical exact lookup (K+6 can overlap the short V2 alphabet).
    const scoped = req.query?.market_code !== undefined || req.query?.relay_code !== undefined;
    if (scoped && referenceV2.isShortReference(lookup)) {
      try {
        lookup = referenceV2.expandShortReference(lookup, {
          marketCode: req.query.market_code, relayCode: req.query.relay_code,
        });
      } catch {
        return res.status(400).json({ code: 'ORDER_REFERENCE_V2_SCOPE_REQUIRED', error: 'Marché et relais requis pour le numéro court.' });
      }
    }
    const requested = referenceV2.parseReference(lookup);
    if (requested?.ordinal > 0) {
      req.requestedArticleV2 = requested;
      lookup = requested.orderReference;
    }
    const resolved = await order360.resolveOrder(lookup);
    if (resolved.invalid) {
      return res.status(400).json({ error: 'Référence commande invalide', code: 'invalid_order_reference' });
    }
    if (!resolved.order) {
      return res.status(404).json({ error: 'Commande introuvable', code: 'order_not_found' });
    }
    req.order360Order = resolved.order;
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireOrderMarketRead(req, res, next) {
  const targetMarketId = req.order360Order && req.order360Order.market_id;
  if (req.dashboardGlobalAuthority === true) return next();
  if (!targetMarketId) {
    return res.status(403).json({
      error: 'Accès refusé — marché de la commande non résolu',
      code: 'order_market_unresolved',
    });
  }
  if (!req.authorizedMarkets || !req.authorizedMarkets.has(targetMarketId)) {
    return res.status(403).json({
      error: 'Accès refusé — capability operations.read requise sur le marché de la commande',
      code: 'MARKET_CAPABILITY_REQUIRED',
    });
  }
  return next();
}

// Section Coûts & écarts : finance.read exigé (autorité globale, ou capability déléguée sur le marché de la commande).
// Fail-closed : toute erreur de résolution retire la section au lieu d'élargir l'accès.
async function canReadOrderCosts(req) {
  if (req.dashboardGlobalAuthority === true) return true;
  try {
    const rows = await listAuthorizedMarketsForCapability(db, {
      userId: req.user && req.user.id,
      requiredCapability: 'finance.read',
    });
    const marketId = req.order360Order && req.order360Order.market_id;
    return Boolean(marketId) && rows.some(row => row.market_id === marketId);
  } catch (_) {
    return false;
  }
}

router.get(
  '/orders/:orderReference',
  authenticate,
  attachMarketDelegatedRoleFor(['admin', 'market_operator']),
  requireRole(['admin', 'market_operator']),
  resolveOrderReference,
  attachOrder360Authority,
  requireOrderMarketRead,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      // Only after the existing market authorization can a persisted unit
      // prove article membership. Never infer existence from its suffix.
      let matchedArticle;
      if (req.requestedArticleV2) {
        const { ordinal, orderReference } = req.requestedArticleV2;
        const { rows: [unit] } = await db.query(
          'SELECT ordinal FROM order_reference_units WHERE order_id=$1 AND ordinal=$2',
          [req.order360Order.id, ordinal]);
        if (!unit || req.order360Order.reference !== orderReference) {
          return res.status(404).json({ code: 'article_not_found', error: 'Article introuvable' });
        }
        matchedArticle = referenceV2.projectUnit(orderReference, unit.ordinal);
      }
      // Deux projections: détails Achats pour Admin uniquement ; statut fournisseur
      // expurgé et non navigable pour le responsable du marché déjà autorisé.
      const payload = await order360.loadOrder360(req.order360Order, {
        includePurchasing: req.user.role === 'admin' ? true : 'market',
        includeCosts: await canReadOrderCosts(req),
      });
      return res.json(matchedArticle ? { ...payload, matched_article: matchedArticle } : payload);
    } catch (err) {
      log.error({ err, orderReference: req.params.orderReference }, '[admin-order-360] read failed');
      return next(err);
    }
  }
);

// Exact G01 correlation, same read authority as Commande 360. Input keys
// travel in headers, never in the browser address or the order payload.
router.get('/checkout-observation/:marketCode',authenticate,
  attachMarketDelegatedRoleFor(['admin','market_operator']),requireRole(['admin','market_operator']),attachOrder360Authority,
  async(req,res,next)=>{
    try{
      const data=await readCheckoutObservation(db,{marketCode:req.params.marketCode,buyerId:req.get('X-Checkout-Observation-Buyer'),
        key:req.get('X-Checkout-Observation-Key'),central:req.dashboardGlobalAuthority===true,authorizedMarkets:req.authorizedMarkets});
      res.set('Cache-Control','private, no-store');res.json(data);
    }catch(e){if(e?.code?.startsWith('CHECKOUT_OBSERVATION_')&&e.status)return res.status(e.status).json({code:e.code,error:e.message});next(e);}
  });

router.get(
  '/golden-upstream',
  authenticate,
  attachMarketDelegatedRoleFor(['admin']),
  requireRole(['admin']),
  async (req, res, next) => {
    try {
      // Les portes amont lisent Sourcing, Catalogue et la boutique : autorité centrale explicite, fail-closed.
      if (!(await hasDashboardGlobalAuthority(req.user && req.user.id))) {
        return res.status(403).json({
          error: 'Accès refusé — autorité dashboard globale requise pour les preuves amont',
          code: 'golden_upstream_global_authority_required',
        });
      }
      res.set('Cache-Control', 'private, no-store');
      const projection = await projectUpstreamEvidence(db, {
        productId: req.query.product_id ? String(req.query.product_id) : null,
        marketCode: req.query.market ? String(req.query.market) : null,
        orderReference: req.query.order_reference ? String(req.query.order_reference) : null,
        storefrontBaseUrl: process.env.STOREFRONT_BASE_URL || process.env.PUBLIC_BASE_URL || null,
      });
      if (req.query.download === '1') {
        // Dossier exportable : même projection, empreinte incluse, jamais de verdict humain côté serveur.
        res.set('Content-Disposition', `attachment; filename="golden-dossier-${projection.dossier.sha256.slice(0, 12)}.json"`);
      }
      return res.json(projection);
    } catch (err) { return next(err); }
  }
);

router.get(
  '/orders/:orderReference/golden-evidence',
  authenticate,
  attachMarketDelegatedRoleFor(['admin']),
  requireRole(['admin']),
  resolveOrderReference,
  attachOrder360Authority,
  requireOrderMarketRead,
  async (req, res, next) => {
    try {
      if (!/^K-GOLDEN-/i.test(req.order360Order.reference || '')) {
        return res.status(400).json({ error:'Commande non Golden', code:'not_golden_order' });
      }
      res.set('Cache-Control', 'private, no-store');
      return res.json(await projectGoldenEvidence(db, req.order360Order));
    } catch (err) { return next(err); }
  }
);


// Synthetic Golden mutations belong exclusively in isolated test runners.
// Application routes expose only canonical read-only evidence.

module.exports = router;
module.exports._test = {
  resolveOrderReference,
  attachOrder360Authority,
  requireOrderMarketRead,
  canReadOrderCosts,
};
