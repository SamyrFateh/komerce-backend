/**
 * @komerce-arch
 * @role          logger
 * @domain        infrastructure
 * @layer         util
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       none
 * @db-write      none
 * @db-read      none
 * @used-by       bootstrap/crons.js, bootstrap/env.js, bootstrap/html-routes.js, bootstrap/server-lifecycle.js, bootstrap/startup-migrations.js, middleware/auth-guest.js, middleware/auth.js, middleware/error-handler.js, middleware/rate-limit.js, middleware/require-verified-identity.js, middleware/soft-auth.js, middleware/verify-authkey-webhook.js, routes/admin-costing.js, routes/admin-dashboard.js, routes/admin-finance-config.js, routes/admin-loyalty.js, routes/admin-pricing-matrices.js, routes/admin/customs.js, routes/admin/dashboard.js, routes/admin/orders.js, routes/admin/partners.js, routes/admin/system.js, routes/admin/users.js, routes/auth.js, routes/auto-distribute-api.js, routes/baskets.js, routes/cash.js, routes/client-auth.js, routes/client-tracking.js, routes/config.js, routes/dashboard-clients.js, routes/dashboard-hub.js, routes/dashboard-ops.js, routes/economic.js, routes/hub-dashboard.js, routes/invoices.js, routes/logistics.js, routes/loyalty.js, routes/meta-whatsapp.js, routes/ops-api.js, routes/order-api-v2.js, routes/orders/cancel.js, routes/orders/create.js, routes/orders/qr.js, routes/orders/status.js, routes/otp.js, routes/parcel-api-v2/helpers.js, routes/parcel-api-v2/scans.js, routes/parcel-label.js, routes/parcels.js, routes/payments-paypal.js, routes/payments.js, routes/pickup-secret.js, routes/products.js, routes/purchasing.js, routes/relay-dashboard.js, routes/shared-cart.js, routes/shares.js, routes/signals.js, routes/tracking.js, routes/transit-dashboard.js, routes/transitaire-api.js, routes/wallet.js, server.js, services/admin-order-refund.js, services/apply-pricing-updates.js, services/authkey-client.js, services/auto-parcel.js, services/cancel-order-purchase-orders.js, services/cash-operations.js, services/cash-reminder-service.js, services/catalog-approval.js, services/catalog-enrichment.js, services/confirm-pickup-cash-payment.js, services/dashboard-clients-queries.js, services/dashboard-ops-queries.js, services/documents/customs-invoice.js, services/documents/document-service.js, services/documents/pickup-proof.js, services/documents/refund-receipt.js, services/documents/wallet-receipt.js, services/economic-engine-queries.js, services/finance-metrics/annulations.js, services/finance-metrics/finance-summary.js, services/finance-metrics/payments.js, services/finance-metrics/sales-analysis.js, services/hub-dashboard-queries.js, services/loyalty-service.js, services/monitoring.js, services/notifications/internals.js, services/order-cost-snapshot.js, services/order-payment-confirmation.js, services/order-status-machine.js, services/parcel-auto-create-service.js, services/parcel-operations.js, services/parcel-security.js, services/payment-cash-confirm.js, services/payment-paypal-events.js, services/payment-paypal.js, services/payment-stripe.js, services/paypal-client.js, services/pickup-secret-service.js, services/pricing-dashboard.js, services/pricing-recommend.js, services/product-admin-service.js, services/product-price-audit.js, services/product-publication-guard.js, services/purchasing-admin-service.js, services/purchasing-trigger-service.js, services/reconciliation-service.js, services/refund-service.js, services/relay-dashboard-queries.js, services/routing.js, services/scan-engine.js, services/scan-operations.js, services/shared-cart-lifecycle.js, services/signal-service.js, services/simulator/engine.js, services/simulator/state-advancer.js, services/sourcing-analysis.js, services/verify-qr-collection.js, services/wallet-service.js, utils/categories-cache.js, utils/eco-bridge.js, utils/email.js, utils/orderParcelLinkRules.js, utils/parcelSync.js, utils/parcels.js, utils/pricing-cache.js, utils/rates.js, utils/rules.js, db.js, routes/admin-catalog-workspace.js, routes/admin-client-360.js, routes/admin-client-index.js, routes/admin-dashboard-market.js, routes/admin-finance-accounting-workspace.js, routes/admin-operations-workspace.js, routes/admin-order-360.js, routes/admin-product-360.js, routes/admin-shipping-customs-workspace.js, routes/admin-supplier-360.js, routes/auth-passkey.js, routes/auth-step-up-otp.js, routes/market-delegation-client.js, routes/market-delegation-market-config.js, routes/payments-mobile-money.js, services/cart-share-service.js, services/cost-allocation/canonical-margin-writer.js, services/dashboard-invalidation-bus.js, services/dashboard-pilotage-market.js, services/documents/document-reconciliation.js, services/economic-price-audit-service.js, services/fx-observation-service.js, services/invoice-service.js, services/item-refund-psp-orchestrator.js, services/local-relay-receipt-service.js, services/mobile-money-reconciliation.js, services/mobile-money/kartapay-km.js, services/mobile-money/mtn-momo-cg.js, services/mobile-money/orange-money-cm.js, services/notifications/order.js, services/operations-workspace.js, services/order-checkout-persistence.js, services/order-checkout-service.js, services/order-display-snapshot.js, services/order-financial-closure-signal.js, services/order-post-commit-hooks.js, services/payment-mobile-money.js, services/paypal-refund-authority.js, services/pickup-authorization-service.js, services/pickup-collection-service.js, services/pickup-exceptional-collection-service.js, services/pickup-secret-access-service.js, services/pickup-secret-customer-rotation-service.js, services/pickup-secret-issuer.js, services/provider-health-service.js, services/purchasing-cancel-service.js, services/purchasing-completion-service.js, services/purchasing-engagement-service.js, services/purchasing-grouped-service.js, services/purchasing-retry-service.js, services/qr-collection-core.js, services/relay-shipment-receipt.js, services/stripe-refund-authority.js, services/webauthn-service.js
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  unknown
 * @version       2026-06
 */

/**
 * KOMERCE — Structured Logger (Pino with console fallback)
 *
 * Uses Pino for structured JSON logging when available.
 * Falls back gracefully to console if pino is not installed.
 *
 * Usage:
 *   const log = require('../utils/logger');
 *   log.info({ orderId, userId }, 'Order created');
 *   log.warn({ phone }, 'SMS skipped');
 *   log.error({ err, orderId }, 'Payment failed');
 *
 * Child loggers for modules:
 *   const log = require('../utils/logger').forModule('sms');
 *   // Backward compatible:
 *   const log = require('../utils/logger').child({ module: 'sms' });
 */

'use strict';

const isTest = process.env.NODE_ENV === 'test';
const isDev = process.env.NODE_ENV !== 'production';

// ─── Masquage PII partiel ─────────────────────────────────────────────────────
// Masquage partiel (pas [REDACTED] total) pour conserver la corrélation ops.
// Ex : "+2690612345"  → "+269•••45"
//      "sam@gmail.com" → "s***@gmail.com"

const PII_PHONE_FIELDS = new Set(['phone', 'mobile', 'whatsapp_phone', 'tracking_phone']);
const PII_EMAIL_FIELDS = new Set(['email', 'user_email', 'contact_email']);

function maskPhone(v) {
  if (typeof v !== 'string' || v.length < 4) return '•••';
  return v.slice(0, 4) + '•••' + v.slice(-2);
}

function maskEmail(v) {
  if (typeof v !== 'string') return '•••';
  const at = v.indexOf('@');
  if (at < 1) return '•••';
  return v[0] + '***' + v.slice(at);
}

/**
 * Applique le masquage PII sur un objet de log (profondeur 1 + champs imbriqués).
 * Ne mute pas l'objet original.
 */
function maskPiiFields(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  let masked = null; // lazy copy — on n'alloue que si nécessaire

  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (PII_PHONE_FIELDS.has(key) && typeof val === 'string') {
      if (!masked) masked = Object.assign({}, obj);
      masked[key] = maskPhone(val);
    } else if (PII_EMAIL_FIELDS.has(key) && typeof val === 'string') {
      if (!masked) masked = Object.assign({}, obj);
      masked[key] = maskEmail(val);
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      const sub = maskPiiFields(val);
      if (sub !== val) {
        if (!masked) masked = Object.assign({}, obj);
        masked[key] = sub;
      }
    }
  }
  return masked || obj;
}
// ─────────────────────────────────────────────────────────────────────────────

let logger;

function createPinoLogger(pino, destination) {
  let transport;
  if (isDev && !isTest && !destination) {
    try {
      transport = {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss',
          ignore: 'pid,hostname,service,env',
          singleLine: false,
        },
      };
    } catch (_) {
      transport = undefined;
    }
  }

  const options = {
    level: process.env.LOG_LEVEL || (isDev ? 'debug' : 'info'),
    base: {
      service: 'komerce-backend',
      env: process.env.NODE_ENV || 'development',
    },
    transport,
    formatters: {
      log: (obj) => maskPiiFields(obj),
    },
    serializers: {
      err: pino.stdSerializers.err,
      req: (req) => ({
        method: req.method,
        url: req.url,
        id: req.id,
        ip: req.ip,
      }),
      res: (res) => ({
        statusCode: res.statusCode,
      }),
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'password',
        'token',
        'secret',
        'creditCard',
        '*.password',
        '*.token',
        '*.secret',
        '*.creditCard',
        // Identifiants fournisseurs (coffre) : jamais en clair dans un log, quelle que soit la forme.
        'api_key', 'apiKey', 'client_secret', 'clientSecret', 'access_token', 'accessToken',
        'refresh_token', 'refreshToken', 'credentials',
        '*.api_key', '*.apiKey', '*.client_secret', '*.clientSecret', '*.access_token', '*.accessToken',
        '*.refresh_token', '*.refreshToken', '*.credentials',
        'req.body.credentials', 'req.body.credentials.*',
      ],
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return destination ? pino(options, destination) : pino(options);
}

try {
  const pino = require('pino');
  logger = createPinoLogger(pino);

  // Test seam: lets logger tests observe Pino output without monkey-patching
  // process.stdout/fs.write, which breaks when Jest workers run in parallel.
  Object.defineProperty(logger, 'createForTest', {
    value: (destination) => decorateLogger(createPinoLogger(pino, destination)),
    enumerable: false,
  });

} catch (_) {
  console.warn('⚠️  pino not installed — using console fallback. Run: npm install pino pino-pretty');

  const noop = () => {};

  function makeConsoleLogger(context = {}) {
    const prefix = context.module ? `[${context.module}]` : '[komerce]';

    return {
      trace: noop,
      debug: (...args) => isDev && console.debug(prefix, ...args),
      info:  (...args) => console.log(prefix, ...args),
      warn:  (...args) => console.warn(prefix, ...args),
      error: (...args) => console.error(prefix, ...args),
      fatal: (...args) => console.error('💀', prefix, ...args),
      child: (childCtx) => makeConsoleLogger({ ...context, ...childCtx }),
      level: isDev ? 'debug' : 'info',
    };
  }

  logger = makeConsoleLogger();
}

function decorateLogger(instance) {
  instance.forModule = (module, extra = {}) => instance.child({ module, ...extra });
  instance.httpLogger = (req, res, next) => {
    const start = Date.now();
    const child = instance.forModule('http', {
      request_id: req.id || req.headers['x-request-id'],
    });

    res.on('finish', () => {
      const duration = Date.now() - start;
      const level = res.statusCode >= 500 ? 'error'
                 : res.statusCode >= 400 ? 'warn'
                 : 'info';

      child[level](
        {
          method: req.method,
          url: req.originalUrl,
          status: res.statusCode,
          duration_ms: duration,
          ip: req.ip,
          user_id: req.user?.id || null,
        },
        `${req.method} ${req.originalUrl} → ${res.statusCode} (${duration}ms)`
      );
    });

    next();
  };
  return instance;
}

logger = decorateLogger(logger);

module.exports = logger;