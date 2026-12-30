/**
 * @komerce-arch
 * @role          versioned-asset-cache-headers
 * @domain        platform-ops
 * @layer         middleware
 * @criticality   medium
 * @inputs        req.query.v, req.path
 * @outputs       Cache-Control headers on express.static responses
 * @depends       none
 * @used-by       server.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      versioned_assets_cache_immutable, html_never_cached_long
 * @impact-areas  boutique, dashboard, performance
 * @version       2026-09
 *
 * GAP-F4 (docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md) — express.static
 * servait CSS/JS avec max-age=0 (défaut), donc revalidé à chaque visite,
 * alors que ces fichiers sont déjà versionnés par ?v=N (cache-buster,
 * public/boutique/.cache-buster-state.json) : un nouveau contenu change
 * TOUJOURS son ?v=, donc un ?v= donné peut être mis en cache indéfiniment
 * sans jamais servir de contenu périmé.
 *
 * express.static#setHeaders ne reçoit pas la requête (donc pas
 * req.query.v) — markVersionedRequest() la lit avant et la transmet par
 * res.locals ; buildStaticCacheHeaders() décide de l'en-tête à poser.
 *
 * Trouvé en vérifiant en conditions réelles : /boutique.html et toute
 * route SPA équivalente ne passent JAMAIS par express.static (aucun
 * fichier de ce nom n'existe sur disque — cf. bootstrap/html-routes.js,
 * catch-all app.get('*') qui sert boutique/index.html via sendHtml()).
 * Ce module ne couvre donc que les fichiers réellement servis par
 * express.static ; le catch-all a sa propre garantie no-cache via
 * sendHtml(), déjà correcte par défaut.
 */
'use strict';

const fs = require('fs');
const path = require('path');

// Back-office : la version est celle de la mise en ligne, jamais un numéro tenu à la main. Un numéro oublié laissait
// le navigateur mélanger l'ancien code et la nouvelle mise en forme pendant un an (constaté le 30/12/2026).
const BUILD_ID = String(process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_SHA || `local-${process.pid}-${Date.now()}`).slice(0, 24);
const DASHBOARD_ASSET = /((?:src|href)=["']\/dashboards\/[^"'?#]+\.(?:js|css))(?:\?v=[^"'#]*)?(?=["'])/g;
const versionDashboardAssets = (html, build = BUILD_ID) => html.replace(DASHBOARD_ASSET, `$1?v=${build}`);

/** Toute page HTML du back-office part versionnée : par une route (`/admin`, `res.sendFile`) comme par son adresse directe. */
function dashboardHtml(publicDir) {
  const root = path.join(publicDir, 'dashboards') + path.sep;
  const page = file => file.startsWith(root) && file.endsWith('.html');
  return (req, res, next) => {
    const sendFile = res.sendFile.bind(res);
    res.sendFile = (file, ...rest) => {
      const done = rest.find(arg => typeof arg === 'function');
      if (typeof file !== 'string' || !page(file)) return sendFile(file, ...rest);
      return fs.readFile(file, 'utf8', (error, html) => {
        if (error) return done ? done(error) : next(error);
        res.send(versionDashboardAssets(html));
        return done && done();
      });
    };
    if (!['GET', 'HEAD'].includes(req.method) || !/^\/dashboards\/[\w./-]+\.html$/.test(req.path)) return next();
    const file = path.join(publicDir, req.path);
    if (!page(file) || !fs.existsSync(file)) return next();
    // Une route dédiée (redirection, contrôle d'accès) garde la main : seul le dernier recours statique est remplacé.
    res.locals.dashboardPage = file;
    return next();
  };
}
/** Juste avant `express.static`. */
function serveDashboardHtml(req, res, next) {
  if (!res.locals.dashboardPage) return next();
  buildStaticCacheHeaders(res, res.locals.dashboardPage, false);
  return res.sendFile(res.locals.dashboardPage);
}

const BUILD_DIR = '/public/boutique/build/dist/';

function markVersionedRequest(req, res, next) {
  res.locals.hasVersionParam = typeof req.query.v !== 'undefined';
  next();
}

function buildStaticCacheHeaders(res, filePath, hasVersionParam) {
  if (filePath.endsWith('.html')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return;
  }
  // Fichiers de build de la boutique : l'empreinte du contenu est dans le nom.
  if (hasVersionParam || (filePath.replace(/\\/g, '/').includes(BUILD_DIR) && !filePath.endsWith('.json'))) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
}

function staticSetHeaders(res, filePath) {
  buildStaticCacheHeaders(res, filePath, Boolean(res.locals && res.locals.hasVersionParam));
}

module.exports = { markVersionedRequest, buildStaticCacheHeaders, staticSetHeaders, versionDashboardAssets, dashboardHtml, serveDashboardHtml, BUILD_ID };
