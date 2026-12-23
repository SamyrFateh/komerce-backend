/**
 * @komerce-arch
 * @role          auth-auth
 * @domain        auth
 * @layer         middleware
 * @criticality   high
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db, utils/logger.js, utils/user-cache.js, utils/auth-token-policy.js
 * @db-write      none
 * @db-read       revoked_tokens, users
 * @used-by       routes/admin-boutique-categories.js, routes/admin-cost-components.js, routes/admin-costing.js, routes/admin-customs-categories.js, routes/admin-customs-shipments.js, routes/admin-dashboard.js, routes/admin-finance-config.js, routes/admin-loyalty.js, routes/admin-pricing-components.js, routes/admin-pricing-matrices.js, routes/admin-radar.js, routes/admin-risk-provisions.js, routes/admin-rules.js, routes/admin/catalog-approval.js, routes/admin/customs.js, routes/admin/dashboard.js, routes/admin/documents.js, routes/admin/orders.js, routes/admin/partners.js, routes/admin/system.js, routes/admin/users.js, routes/alerts.js, routes/auth.js, routes/auto-distribute-api.js, routes/carriers.js, routes/cash.js, routes/client-auth.js, routes/client-tracking.js, routes/config.js, routes/dashboard.js, routes/economic.js, routes/finance.js, routes/health.js, routes/hub-dashboard.js, routes/hub.js, routes/inventory-api.js, routes/invoices.js, routes/logistics.js, routes/loyalty.js, routes/modules.js, routes/notification-api.js, routes/ops-api.js, routes/order-api-v2.js, routes/orders/cancel.js, routes/orders/create.js, routes/orders/detail.js, routes/orders/list.js, routes/orders/parcels.js, routes/orders/qr.js, routes/orders/status.js, routes/parcel-api-v2/index.js, routes/parcel-label.js, routes/parcels.js, routes/payments-paypal.js, routes/payments.js, routes/pickup-pay-cash.js, routes/pickup-secret.js, routes/pricing-strategy.js, routes/pricing.js, routes/products.js, routes/purchasing.js, routes/relay-dashboard.js, routes/scans.js, routes/shared-cart.js, routes/signals.js, routes/simulator.js, routes/sourcing-scanner.js, routes/sourcing.js, routes/transit-dashboard.js, routes/transitaire-api.js, routes/unsold.js, routes/wallet.js, server.js, bootstrap/html-routes.js, routes/admin-action-center.js, routes/admin-catalog-workspace.js, routes/admin-client-360.js, routes/admin-client-index.js, routes/admin-dashboard-events.js, routes/admin-dashboard-market.js, routes/admin-finance-accounting-workspace.js, routes/admin-market-control-plane.js, routes/admin-market-payment-accounts.js, routes/admin-market-settlement.js, routes/admin-operations-workspace.js, routes/admin-order-360.js, routes/admin-pricing-workspace.js, routes/admin-product-360.js, routes/admin-provider-health.js, routes/admin-providers-capabilities.js, routes/admin-shipping-customs-workspace.js, routes/admin-sourcing-workspace.js, routes/admin-supplier-360.js, routes/admin/demo-order-flow.js, routes/agent-action-center.js, routes/auth-passkey.js, routes/auth-step-up-otp.js, routes/client-notifications.js, routes/client-requests.js, routes/documents.js, routes/integrations-aliexpress.js, routes/market-delegation-cash-control.js, routes/market-delegation-catalog.js, routes/market-delegation-client-case.js, routes/market-delegation-client.js, routes/market-delegation-cost-statement.js, routes/market-delegation-customs.js, routes/market-delegation-local-offer.js, routes/market-delegation-management-recovery.js, routes/market-delegation-market-config.js, routes/market-delegation-network.js, routes/market-delegation-payment-accounts.js, routes/market-delegation-performance.js, routes/market-delegation-provider.js, routes/market-delegation-session.js, routes/market-delegation-settlement.js, routes/market-delegation-structure-event.js, routes/market-delegation-team.js, routes/market-local-stock.js, routes/scan-terminal.js, routes/shared-cart-saved.js
 * @doctrine      canonical_session_claims_only, scoped_tokens_never_upgrade
 * @impact-areas  auth
 * @version       2026-08
 */

'use strict';
/**
 * KOMERCE — Middleware d'authentification JWT.
 *
 * La source peut être le cookie httpOnly ou Bearer pour les clients API
 * explicites, mais la signature seule ne suffit jamais : le JWT doit porter
 * les claims d'une SESSION canonique AUTH-7/8. Un token scoped/API ne peut pas
 * être transformé en session en passant ici.
 */

const jwt = require('jsonwebtoken');
const db  = require('../db');
const log = require('../utils/logger').child({ module: 'auth' });
const userCache = require('../utils/user-cache');
const { sessionPredatesCredentials } = require('../utils/credential-session-guard');
const { sessionClaimsVerdict } = require('../utils/auth-token-policy');

const _JWT_SECRET = process.env.JWT_SECRET;

function getCachedUser(userId) { return userCache.get(userId); }
function setCachedUser(userId, user) { userCache.set(userId, user); }

const { readAuthToken } = require('../utils/auth-cookie');
function extractToken(req) { return readAuthToken(req); }

async function authenticate(req, res, next) {
  try {
    const token = extractToken(req);

    if (!token) {
      return res.status(401).json({ error: 'Token manquant — connectez-vous' });
    }

    const decoded = jwt.verify(token, _JWT_SECRET, {
      algorithms: ['HS256'],
    });

    const sessionVerdict = sessionClaimsVerdict(decoded);
    if (!sessionVerdict.ok) {
      log.warn({ reason: sessionVerdict.reason }, '[authenticate] JWT signé refusé : pas une session canonique');
      return res.status(401).json({ error: 'Jeton non autorisé pour une session' });
    }

    if (decoded.jti) {
      const { rows: revoked } = await db.query(
        'SELECT 1 FROM revoked_tokens WHERE jti = $1 LIMIT 1',
        [decoded.jti]
      );
      if (revoked.length) {
        return res.status(401).json({ error: 'Session expirée — reconnectez-vous' });
      }
    }

    // V1 security: force a fresh DB identity on every request. A 5-minute
    // process-local cache cannot safely revoke staff roles or JWTs across workers.
    let user = null;

    if (!user) {
      const { rows } = await db.query(
        `SELECT id, full_name, email, phone, role, currency_pref, relais_id, account_activation_required, credentials_changed_at
         FROM users WHERE id = $1`,
        [decoded.id]
      );

      if (!rows.length) {
        return res.status(401).json({ error: 'Utilisateur introuvable ou compte supprimé' });
      }

      user = rows[0];
      setCachedUser(decoded.id, user);
    }

    if (user.email === 'deleted_'+user.id+'@komerce.deleted') {
      return res.status(401).json({ error: 'Compte supprimé' });
    }
    if (sessionPredatesCredentials(decoded.auth_time, user.credentials_changed_at)) {
      return res.status(401).json({ error: 'Session révoquée — reconnectez-vous', code: 'credentials_changed' });
    }
    if (user.account_activation_required === true) {
      return res.status(401).json({ error: 'Compte non activé', code: 'account_activation_required' });
    }

    req.user = user;
    req.auth = {
      authTime: Number(decoded.auth_time),
      amr: decoded.amr.map(String),
      jti: decoded.jti,
      exp: decoded.exp,
      tokenUse: decoded.token_use || 'session-legacy-auth7',
      scoped: false,
      verifiedOtpPhone: decoded.amr.includes('otp') && typeof decoded.phone === 'string' ? decoded.phone : null,
    };

    next();

  } catch (err) {
    if (err.name !== 'JsonWebTokenError' && err.name !== 'TokenExpiredError') {
      log.error('[authenticate] erreur inattendue:', err.name, err.message);
    }
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expiré — veuillez vous reconnecter' });
    }
    return res.status(401).json({ error: 'Token invalide' });
  }
}

function requireRole(roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Accès refusé — rôle requis : ${roles.join(' ou ')}`,
        your_role: req.user.role,
      });
    }
    next();
  };
}

const requireAdmin = requireRole(['admin']);

function invalidateUserCache(userId) {
  userCache.invalidate(userId);
}

module.exports = { authenticate, requireRole, requireAdmin, invalidateUserCache };
