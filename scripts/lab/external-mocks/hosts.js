/**
 * @komerce-arch
 * @role          lab-external-mocks-hosts
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        env d'URL prestataires (hôtes seulement)
 * @outputs       table hôte -> prestataire simulé
 * @depends       none
 * @used-by       scripts/lab/external-mocks/index.js, tests/unit/lab-external-mocks.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_real_external_traffic_in_lab, default_deny
 * @impact-areas  developer-workflow, testing
 * @version       2026-12-v1
 */
'use strict';

const STATIC_HOSTS = {
  'developers.cjdropshipping.com': 'cj',
  'api.stripe.com': 'stripe',
  'api-m.paypal.com': 'paypal',
  'api-m.sandbox.paypal.com': 'paypal',
  'api.kartapay.me': 'kartapay',
  'api-staging.kartapay.me': 'kartapay',
  'auth.kartapay.me': 'kartapay',
  'api.orange.com': 'orange-money',
  'authkey.io': 'notifications',
  'graph.facebook.com': 'notifications',
  'api.brevo.com': 'notifications',
  'upload.imagekit.io': 'imagekit',
  'api.imagekit.io': 'imagekit',
};

// Hôtes dont l'URL est configurée par variable : seul l'hôte est lu, jamais la valeur entière.
const ENV_URLS = {
  'orange-money': ['ORANGE_MONEY_CM_TOKEN_URL', 'ORANGE_MONEY_CM_PAYMENT_URL', 'ORANGE_MONEY_CM_STATUS_URL'],
  'mtn-momo': ['MTN_MOMO_CG_BASE_URL', 'MTN_MOMO_CG_TOKEN_URL', 'MTN_MOMO_CG_REQUEST_TO_PAY_URL'],
  kartapay: ['KARTAPAY_API_BASE_URL', 'KARTAPAY_TOKEN_URL'],
};

function providerForHost(host, env = process.env) {
  const h = String(host || '').toLowerCase();
  if (STATIC_HOSTS[h]) return STATIC_HOSTS[h];
  for (const [provider, keys] of Object.entries(ENV_URLS)) {
    for (const key of keys) {
      try { if (env[key] && new URL(env[key]).hostname.toLowerCase() === h) return provider; } catch (_) { /* ignore */ }
    }
  }
  return null;
}

module.exports = { providerForHost, STATIC_HOSTS };
