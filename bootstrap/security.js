/**
 * @komerce-arch
 * @role          bootstrap-security
 * @domain        infrastructure
 * @layer         bootstrap
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       none
 * @db-write      none
 * @db-read      none
 * @used-by       server.js
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  bootstrap
 * @version       2026-08
 */

'use strict';

const SUPPLIER_VIDEO_HOSTS = require('../config/supplier-video-hosts');
const cors = require('cors');
const helmet = require('helmet');
const { v44Enabled } = require('./v44-front');

// Filet de sécurité : domaine(s) de production toujours autorisés, même si
// FRONTEND_URL / ALLOWED_ORIGINS sont absents ou mal configurés au niveau
// de l'environnement de déploiement.
//
// BUGFIX 2026-07 : Safari/WebKit envoie l'en-tête Origin même pour des
// requêtes fetch same-origin dès lors que credentials:'include' est utilisé
// (cf. public/boutique/js/komerce-api.js → _doFetch). Chrome/Firefox
// n'envoient pas cet en-tête pour un GET same-origin classique, donc le
// bug restait invisible sur ces navigateurs. Si FRONTEND_URL n'était pas
// positionnée à https://komerce.co en production, isAllowedOrigin()
// refusait alors cette Origin légitime → la réponse cors() n'incluait pas
// Access-Control-Allow-Origin → Safari bloquait le fetch avec
// "... due to access control checks." (ex. sur GET /api/relais/public,
// provoquant une erreur console bloquante détectée par le test E27).
const DEFAULT_ALLOWED_ORIGINS = ['https://komerce.co', 'https://www.komerce.co'];

function isAllowedOrigin(origin, frontendUrl = process.env.FRONTEND_URL || '', allowedOrigins = process.env.ALLOWED_ORIGINS || '') {
  if (!origin) return true;
  if (process.env.NODE_ENV !== 'production' && /^https?:\/\/localhost(:\d+)?$/.test(origin)) return true;
  if (frontendUrl && origin === frontendUrl) return true;
  if (allowedOrigins) {
    const allowed = allowedOrigins.split(',').map(s => s.trim()).filter(Boolean);
    if (allowed.includes(origin)) return true;
  }
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return true;
  return false;
}

function buildCorsOptions() {
  return {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Not allowed by CORS: ${origin}`));
      }
    },
    methods:     ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  };
}

function buildHelmetOptions() {
  return {
    contentSecurityPolicy: {
      directives: {
        defaultSrc:  ["'self'"],
        // FRESH-030 / AUD-04: 'unsafe-inline' retiré — script QR externalisé dans public/js/qr-viewer.js.
        //   Si un nouveau script inline est nécessaire, utiliser un nonce CSP généré par le serveur.
        scriptSrc:   ["'self'", "https://cdnjs.cloudflare.com", "https://js.stripe.com", "https://www.paypal.com", "https://www.paypalobjects.com"],
        styleSrc:    ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc:     ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "data:"],
        imgSrc:      ["'self'", "data:", "https:"],
        connectSrc:  ["'self'", "https://fonts.googleapis.com", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "https://api.stripe.com", "https://www.paypal.com", "https://api.paypal.com", "https://api.sandbox.paypal.com"],
        // Checkout : la carte visible du point relais est un iframe Google Maps.
        // Autoriser uniquement l'hôte utilisé par l'URL d'embed, sans élargir
        // frame-src à un wildcard externe.
        frameSrc:    ["'self'", "https://js.stripe.com", "https://hooks.stripe.com", "https://www.paypal.com", "https://www.sandbox.paypal.com", "https://www.google.com"],
        // ik.imagekit.io : stockage Komerce, déjà admis pour les photos ; y vont aussi les vidéos déposées dans la fiche.
        mediaSrc:    ["'self'", 'https://ik.imagekit.io', ...SUPPLIER_VIDEO_HOSTS.map((host) => `https://${host}`)],
        objectSrc:   ["'none'"],
        frameAncestors: ["'none'"],
        baseUri:     ["'self'"],
        formAction:  ["'self'"],
        // FRESH-030: scriptSrcAttr — 'unsafe-inline' retiré; event handlers inline à externaliser
        scriptSrcAttr: ["'none'"],
      },
    },
  };
}

// V43 : le Hub (/dashboards/v43/hub/) est affiché dans un iframe same-origin par le shell V43 (/admin/v43).
// Pilote V42 (maquette = front) : la page /dashboards/v42/ est affichée dans un iframe
// same-origin par le shell canonique (/admin/hub-v42). Seul ce préfixe autorise
// frame-ancestors 'self' ; tout le reste garde frame-ancestors 'none'.
const SAME_ORIGIN_FRAMEABLE_PREFIXES = Object.freeze(['/dashboards/v42/', '/dashboards/v43/']);

function isSameOriginFrameable(path) {
  return typeof path === 'string' && SAME_ORIGIN_FRAMEABLE_PREFIXES.some(prefix => path.startsWith(prefix));
}

// The only additional frameable document is the explicit V44 Atelier reader.
// No API, canonical default page or production environment is made frameable.
function isV44PricingFrameable(req, env = process.env) {
  return v44Enabled(env) && ['GET', 'HEAD'].includes(req.method) &&
    req.path === '/admin/workspaces/pricing' && req.query?.v44_embed === '1';
}

function buildFrameableHelmetOptions() {
  const options = buildHelmetOptions();
  options.contentSecurityPolicy.directives.frameAncestors = ["'self'"];
  return options;
}

function applySecurity(app) {
  const strict = helmet(buildHelmetOptions());
  const frameable = helmet(buildFrameableHelmetOptions());
  app.use((req, res, next) => (isSameOriginFrameable(req.path) || isV44PricingFrameable(req) ? frameable : strict)(req, res, next));
  app.use(cors(buildCorsOptions()));
}

module.exports = {
  isAllowedOrigin,
  buildCorsOptions,
  buildHelmetOptions,
  buildFrameableHelmetOptions,
  isSameOriginFrameable,
  isV44PricingFrameable,
  applySecurity,
};
