/**
 * @komerce-arch
 * @role          internal-static-path-guard
 * @domain        platform-ops
 * @layer         middleware
 * @criticality   high
 * @inputs        req.path
 * @outputs       next_or_404
 * @depends       none
 * @used-by       server.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      public_static_serves_app_assets_only
 * @impact-areas  security, boutique, dashboard
 * @version       2026-09
 *
 * GAP-F2 (docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md) — express.static
 * servait tout public/ sans exclusion : documentation interne (docs/),
 * suites de test (tests/), tooling de build (scripts/, governance/,
 * coverage/, test-results/), dotfiles (.cache-buster-state.json,
 * .stylelintrc.json…) et package.json/package-lock.json étaient
 * accessibles en production, sous public/boutique/, public/dashboards/
 * et à la racine de public/. Confirmé en production le 2026-09-23
 * (HTTP 200 sur plusieurs de ces chemins) avant correctif.
 *
 * manifest.json (PWA) reste explicitement servi malgré l'extension .json.
 */
'use strict';

const { v44Enabled } = require('../bootstrap/v44-front');

const INTERNAL_STATIC_EXTENSIONS = /\.(md|txt|exe|sh|py)$/i;
const INTERNAL_STATIC_DIR_SEGMENTS = new Set([
  'tests', 'docs', 'scripts', 'governance', 'coverage', 'test-results',
  'k6', 'harnais', 'playwright-report',
]);
const INTERNAL_STATIC_FILENAMES = new Set(['package.json', 'package-lock.json']);
// Deux assets applicatifs générés, et eux seuls, portent le nom docs.
// Le dossier de documentation interne et les manifestes de provenance restent fermés.
const V43_DOC_ASSETS = new Set([
  '/dashboards/v43/docs/index.html',
  '/dashboards/v43/docs/b5-reference.js',
]);

function isInternalStaticPath(reqPath) {
  const segments = String(reqPath || '').split('/').filter(Boolean);
  const filename = segments[segments.length - 1] || '';
  if (filename === 'manifest.json') return false;
  if (segments.length === 1 && filename === 'robots.txt') return false;
  if (segments.some(seg => seg.startsWith('.'))) return true;
  if (segments.some(seg => INTERNAL_STATIC_DIR_SEGMENTS.has(seg))) return true;
  if (INTERNAL_STATIC_FILENAMES.has(filename)) return true;
  // Outils de test : configuration et page d'essai, jamais des pages du site.
  if (/^(?:jest|playwright)\b.*\.config\.js$/i.test(filename) || /^test-.*\.html$/i.test(filename)) return true;
  if (INTERNAL_STATIC_EXTENSIONS.test(filename)) return true;
  if (/^audit-.*\.json$/i.test(filename)) return true;
  return false;
}

function isLegacyDashboardPath(reqPath) {
  let normalized = String(reqPath || '');
  try { normalized = decodeURIComponent(normalized); } catch { return false; }
  return /^\/dashboards\/admin-legacy(?:\/|$)/i.test(normalized);
}

function internalStaticGuard(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const raw = String(req.path || '');
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* Express traite l'URL invalide. */ }
  if (/^\/dashboards\/v44(?:\/|$)/i.test(decoded) &&
      (!v44Enabled() || !/^\/dashboards\/v44\/bridge\/gestes\/(?:[a-z-]+-\d\.webp|commande-complete\.mp4)$/.test(decoded) && !['/dashboards/v44/bridge/r0.js', '/dashboards/v44/bridge/hub.js',
        '/dashboards/v44/bridge/relay.js', '/dashboards/v44/bridge/transport.js',
        '/dashboards/v44/bridge/customs.js', '/dashboards/v44/bridge/shipment-steps.js', '/dashboards/v44/bridge/mobile.js',
        '/dashboards/v44/bridge/logistics-presentation.js',
        '/dashboards/v44/bridge/post-navigation.js', '/dashboards/v44/bridge/hub-desk.js', '/dashboards/v44/bridge/order-reports.js', '/dashboards/v44/bridge/commande-360.html', '/dashboards/v44/bridge/commande-360.js', '/dashboards/v44/bridge/guided-journey.js', '/dashboards/v44/bridge/hub-post.js',
        '/dashboards/v44/bridge/transaction-forms.css',
        '/dashboards/v44/bridge/offer-approval.js', '/dashboards/v44/bridge/offer-continuity.js',
        '/dashboards/v44/bridge/human-supplier-qualification.js', '/dashboards/v44/bridge/sourcing-sources.js', '/dashboards/v44/bridge/suppliers-cockpit.js', '/dashboards/v44/bridge/to-validate.js', '/dashboards/v44/bridge/kits.js', '/dashboards/v44/bridge/promo.js', '/dashboards/v44/bridge/sell-now.js',
        '/dashboards/v44/bridge/global-access-admin.js',
        '/dashboards/v44/bridge/manager-recipe.js'].includes(decoded))) {
    return res.status(404).end();
  }
  const v43 = /^\/dashboards\/v43(?:\/|$)/i.test(decoded);
  // Ce middleware précède express.static ; le garde de route HTML est trop tardif.
  if (v43 && process.env.V43_FRONT !== '1') return res.status(404).end();
  if (v43 && V43_DOC_ASSETS.has(raw)) return next();
  if (isInternalStaticPath(v43 ? decoded : raw) ||
      (isLegacyDashboardPath(raw) && process.env.ADMIN_LEGACY_ENABLED !== '1')) {
    return res.status(404).end();
  }
  next();
}

module.exports = { isInternalStaticPath, isLegacyDashboardPath, internalStaticGuard };
