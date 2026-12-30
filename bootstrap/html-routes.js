/**
 * @komerce-arch
 * @role          bootstrap-html-routes
 * @domain        infrastructure
 * @layer         bootstrap
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result
 * @depends       utils/logger.js, services/public-market-storefront.js, middleware/auth.js
 * @db-write      none
 * @db-read      none
 * @db-read-via:public-market-storefront markets
 * @used-by       server.js
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  bootstrap
 * @version       2026-09
 */

'use strict';

const path = require('path');
const { marketUnavailable, storefrontDown } = require('./storefront-pages');
const { v44Enabled, sendV44Admin } = require('./v44-front');
const log  = require('../utils/logger').child({ module: 'html-routes' });
// Ne pas charger auth/db pendant l'enregistrement des routes HTML publiques :
// plusieurs consommateurs de ce bootstrap n'utilisent jamais la documentation.
// Authentification et rôles restent obligatoires à CHAQUE requête documentaire.
const DOCUMENTATION_ROLES = Object.freeze([
  'admin', 'market_operator', 'finance', 'sourcing',
  'agent_hub', 'agent_relais', 'agent_transitaire', 'support',
]);
function documentationAuthenticate(req, res, next) {
  return require('../middleware/auth').authenticate(req, res, next);
}
function documentationRequireRole(req, res, next) {
  return require('../middleware/auth').requireRole(DOCUMENTATION_ROLES)(req, res, next);
}

const { sendStorefront } = require('./storefront-bundle');

function sendHtml(res, filePath, cache = 'no-cache') {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.sendFile(filePath, (err) => {
    if (err && err.code === 'ENOENT') {
      log.error({ filePath, code: err.code }, 'Fichier HTML introuvable');
      if (!res.headersSent) res.status(404).send('Page introuvable');
    }
  });
}

function redirectToBoutique(res) {
  res.redirect(302, '/boutique');
}

function safeToken(raw) {
  const token = String(raw || '').trim();
  return token && token.length <= 80 && /^[\w-]+$/.test(token) ? token : '';
}

function redirectToGroup(res, token, extra = '') {
  const cleanToken = safeToken(token);
  const params = new URLSearchParams();
  if (cleanToken) params.set('p', cleanToken);
  if (extra) params.set('shared_payment', extra);
  params.set('tab', 'group');
  res.redirect(302, '/boutique/?' + params.toString());
}

function mountHtmlRoutes(app, rootDir, marketExecutor) {
  const publicDir = path.join(rootDir, 'public');
  const { listPublicMarkets } = require('../services/public-market-storefront');

  async function serveAuthorizedStorefront(req, res, rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return marketUnavailable(res);
    try {
      const activeMarkets = await listPublicMarkets(marketExecutor);
      if (!activeMarkets.some(m => m.code === code)) return marketUnavailable(res);
    } catch (error) {
      log.error({ code, err: error.message }, 'Lecture des marchés actifs impossible');
      return storefrontDown(res);
    }
    await sendStorefront(res, path.join(publicDir, 'boutique'));
  }


  app.get('/s/:token', (req, res) => {
    sendHtml(res, path.join(publicDir, 'suivi.html'));
  });

  app.get('/c/:token', (req, res) => {
    const token = req.params.token;
    if (!safeToken(token)) return res.redirect('/Komerce_Boutique.html');
    redirectToGroup(res, token);
  });

  app.get('/mon-compte', (req, res) => {
    sendHtml(res, path.join(publicDir, 'mon-compte.html'));
  });

  app.get('/cart/shared/success', (req, res) => {
    redirectToGroup(res, req.query.p || req.query.token, 'success');
  });
  app.get('/cart/shared/cancel', (req, res) => {
    redirectToGroup(res, req.query.p || req.query.token, 'cancel');
  });
  app.get('/cart/shared/:token', (req, res) => {
    redirectToGroup(res, req.params.token);
  });
  app.get('/cart/shared', (req, res) => {
    redirectToGroup(res, req.query.p || req.query.token || req.query.share);
  });
  app.get('/account/shared-carts', (req, res) => {
    redirectToGroup(res, req.query.p || req.query.token || req.query.share);
  });

  // ── Admin Canonical — LOT 2-CUTOVER ────────────────────────────────────
  // Les quatre dashboards prouvés prennent leurs URLs stables. Les anciennes
  // capacités qui n'ont pas encore d'équivalent Canonical restent servies par
  // Legacy 1 : le cutover est additif, jamais destructif.
  const canonicalAdminPath = path.join(publicDir, 'dashboards', 'canonical', 'index.html');
  const legacyAdminPath = path.join(publicDir, 'dashboards', 'admin', 'index.html');

  function sendCanonicalAdmin(res) {
    res.setHeader('X-Admin-Generation', 'canonical');
    sendHtml(res, canonicalAdminPath);
  }

  function sendLegacyAdmin(res) {
    res.setHeader('X-Admin-Generation', 'legacy-1');
    sendHtml(res, legacyAdminPath);
  }


  // V44 staging: normal dashboard entrypoints converge on the same frozen shell.
  // Explicit compatibility witness remains available; contextual dossier routes
  // are not swallowed by a catch-all. Only validated navigation parameters move.
  const v44DashboardEntries = Object.freeze({
    '/admin/pilotage': 'pilot', '/admin/commerce': 'commerce',
    '/admin/operations': 'ops', '/admin/orders': 'orders', '/admin/clients': 'clients',
    '/admin/action-center': 'action',
  });
  // Ateliers lus dans un cadre du back-office : ouverts seuls dans un onglet, ils montraient l'ancien menu latéral.
  // Seule l'adresse nue ouverte par une personne converge ; le cadre, les lectures et les liens de dossier gardent leur page.
  const v44WorkspaceEntries = Object.freeze({
    '/admin/finance': 'cash', '/admin/workspaces/accounting': 'cash', '/admin/workspaces/pricing': 'eco',
    '/admin/workspaces/catalog': 'catalog', '/admin/documentation': 'docs',
  });
  for (const [routePath, destination] of Object.entries({ ...v44DashboardEntries, ...v44WorkspaceEntries })) {
    app.get(routePath, (req, res, next) => {
      if (!v44Enabled() || req.query.legacy === '1' || req.query.canonical === '1') return next();
      if (Object.hasOwn(v44WorkspaceEntries, routePath) && (req.get('Sec-Fetch-Dest') !== 'document' || Object.keys(req.query).length)) return next();
      // Unsupported contextual query fields stay on the original explicit route.
      if (Object.keys(req.query).some(key => !['market','period'].includes(key))) return next();
      const entry = new URLSearchParams({ page: destination });
      if (typeof req.query.market === 'string' && /^(ALL|[A-Z]{2})$/.test(req.query.market)) entry.set('market', req.query.market);
      if (['7','30','90'].includes(req.query.period)) entry.set('period', req.query.period);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.redirect(302, '/admin#' + entry.toString());
    });
  }

  // Pilotage est la seule URL stable qui entrait déjà en collision avec
  // Legacy 1. `?legacy=1` fournit donc un rollback immédiat sans modifier le
  // pathname vu par le routeur SPA historique.
  app.get('/admin/pilotage', (req, res) => {
    if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
    sendCanonicalAdmin(res);
  });

  // Guide produit documentaire : même authentification que les API staff,
  // aucune API métier / aucun droit supplémentaire accordé par le document.
  app.get('/admin/documentation', documentationAuthenticate, documentationRequireRole, (_req, res) => {
    res.setHeader('X-Admin-Generation', 'canonical');
    sendHtml(res, path.join(publicDir, 'dashboards', 'canonical', 'documentation.html'));
  });

  // Golden E2E cockpit — guide de recette humaine, lecture/navigation uniquement.
  // Il ne porte aucune autorité métier et ne modifie aucun état applicatif.
  app.get('/admin/golden-e2e', (_req, res) => {
    sendHtml(res, path.join(publicDir, 'golden-e2e-cockpit.html'));
  });

  // Pilote « maquette = front » : route et fichiers statiques derrière un interrupteur, désactivé par défaut (404).
  // Aucune autorité ici : la session et les droits restent ceux des API Hub existantes.
  const hubV42Enabled = () => process.env.HUB_V42_FRONT === '1';
  app.get(/^\/dashboards\/v42(\/|$)/, (_req, res, next) => (hubV42Enabled() ? next() : res.status(404).end()));
  app.get('/admin/hub-v42', (_req, res) => (hubV42Enabled() ? sendCanonicalAdmin(res) : res.status(404).end()));

  // Candidat V43 R1 (back-office = maquette) : même mécanisme, désactivé par défaut (404). Page autonome (shell horizontal unique) ;
  // aucune autorité ici, la session et les droits restent ceux des API existantes. Les routes opérationnelles ne sont pas touchées.
  const v43Enabled = () => process.env.V43_FRONT === '1';
  app.get(/^\/dashboards\/v43(\/|$)/, (_req, res, next) => (v43Enabled() ? next() : res.status(404).end()));
  function sendV43Admin(res) {
    res.setHeader('X-Admin-Generation', 'v43-r1');
    sendHtml(res, path.join(publicDir, 'dashboards', 'v43', 'index.html'));
  }
  app.get(/^\/admin\/v43(\/.*)?$/, (_req, res) => (v43Enabled() ? sendV43Admin(res) : res.status(404).end()));

  // Porte d'entrée commune après login. Les liens métier historiques explicites
  // (y compris les requêtes contextuelles) restent inchangés durant D0.
  app.get('/admin', (req, res, next) => {
    if (v44Enabled() && Object.keys(req.query || {}).length === 0) return sendV44Admin(rootDir, res, next);
    if (v43Enabled() && Object.keys(req.query || {}).length === 0) return sendV43Admin(res);
    return sendCanonicalAdmin(res);
  });

  [
    '/admin/commerce',
    '/admin/orders',
    '/admin/operations',
    '/admin/finance',
    '/admin/workspaces/operations',
    '/admin/workspaces/shipping-customs',
    '/admin/workspaces/catalog',
    '/admin/workspaces/accounting',
    '/admin/workspaces/sourcing',
    '/admin/workspaces/purchasing',
    '/admin/workspaces/pricing',
    '/admin/action-center',
    '/admin/demo',
    '/admin/import-runtime',
    '/admin/hub-live',
    '/admin/hub',
    '/admin/relais-live',
  ].forEach(routePath => {
    app.get(routePath, (req, res) => {
      sendCanonicalAdmin(res);
    });
  });

  // LOT 3A — première Entity 360 Canonical. La référence reste lisible dans
  // l'URL ; l'autorité de marché est vérifiée exclusivement côté API.
  app.get('/admin/orders/:orderReference', (req, res) => {
    sendCanonicalAdmin(res);
  });

  // LOT 4I — Client Index Canonical : recherche/navigation légère vers Client 360.
  // Legacy 1 reste disponible par query explicite pour rollback immédiat.
  app.get('/admin/clients', (req, res) => {
    if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
    sendCanonicalAdmin(res);
  });

  // LOT 3B — Client 360 Canonical détaillé.
  app.get('/admin/clients/:clientPhone', (req, res) => {
    sendCanonicalAdmin(res);
  });

  // LOT 3C — Product 360 Canonical. product_ref est l'identité métier stable ;
  // LOT 4K fait converger l'index `/admin/products` vers le Catalog Workspace.
  app.get('/admin/products/:productRef', (req, res) => {
    sendCanonicalAdmin(res);
  });

  // Supplier 360 Canonical est une fiche read-only ; la liste /admin/suppliers
  // reste Legacy tant que sa parité d'administration n'est pas prouvée.
  app.get('/admin/suppliers/:supplierId', (req, res) => {
    sendCanonicalAdmin(res);
  });

  // Les URLs de construction restent des aliases temporaires mais ne créent
  // plus une seconde URL produit : elles ramènent systématiquement vers le
  // pathname stable correspondant.
  const CANONICAL_BUILD_ALIASES = Object.freeze({
    '/admin-next': '/admin/pilotage',
    '/admin-next/commerce': '/admin/commerce',
    '/admin-next/orders': '/admin/orders',
    '/admin-next/operations': '/admin/operations',
    '/admin-next/finance': '/admin/finance',
    '/admin-next/workspaces/operations': '/admin/workspaces/operations',
    '/admin-next/workspaces/shipping-customs': '/admin/workspaces/shipping-customs',
    '/admin-next/workspaces/catalog': '/admin/workspaces/catalog',
    '/admin-next/workspaces/accounting': '/admin/workspaces/accounting',
    '/admin-next/workspaces/sourcing': '/admin/workspaces/sourcing',
    '/admin-next/workspaces/pricing': '/admin/workspaces/pricing',
    '/admin-next/action-center': '/admin/action-center',
    '/admin-next/clients': '/admin/clients',
    '/admin-next/demo': '/admin/demo',
    '/admin/pilotage-v2': '/admin/pilotage',
  });

  Object.entries(CANONICAL_BUILD_ALIASES).forEach(([routePath, stablePath]) => {
    app.get(routePath, (req, res) => {
      res.redirect(302, stablePath);
    });
  });

  // LOT 4J — les besoins de PricingView, PricingWorkshopView,
  // PricingStrategyView et EconomicFlowView sont prouvés absorbés par le seul
  // Pricing Workspace Canonical. Les anciens pathnames deviennent donc des
  // points d'entrée de compatibilité ; ?legacy=1 conserve le témoin Legacy 1.
  const PRICING_CANONICAL_ENTRYPOINTS = Object.freeze([
    '/admin/pricing',
    '/admin/pricing-workshop',
    '/admin/pricing-strategy',
    '/admin/economic-flow',
  ]);

  PRICING_CANONICAL_ENTRYPOINTS.forEach(routePath => {
    app.get(routePath, (req, res) => {
      if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
      res.redirect(302, '/admin/workspaces/pricing');
    });
  });

  // LOT 4K — anciennes entrées Catalogue définitivement absorbées.
  // Ces aliases convergent sans rollback vers le Workspace Canonical.
  const CATALOG_CANONICAL_ENTRYPOINTS = Object.freeze([
    '/admin/products',
    '/admin/categories',
    '/admin/catalog-approval',
  ]);

  CATALOG_CANONICAL_ENTRYPOINTS.forEach(routePath => {
    app.get(routePath, (_req, res) => {
      res.redirect(302, '/admin/workspaces/catalog');
    });
  });

  // LOT 4L — anciennes entrées Sourcing définitivement absorbées.
  // SuppliersView reste Legacy car il administre aussi des familles hors sourcing.
  const SOURCING_CANONICAL_ENTRYPOINTS = Object.freeze([
    '/admin/sourcing',
    '/admin/sourcing-scanner',
  ]);

  SOURCING_CANONICAL_ENTRYPOINTS.forEach(routePath => {
    app.get(routePath, (_req, res) => {
      res.redirect(302, '/admin/workspaces/sourcing');
    });
  });

  // LOT 4N — AlertsView est remplacée par l'Action Center 4G et la
  // vérité utile de ProblemsView a été auditée/absorbée par 4H. Aucun moteur
  // Problems parallèle n'est recréé ; ?legacy=1 garde les témoins historiques.
  const ACTION_CENTER_CANONICAL_ENTRYPOINTS = Object.freeze([
    '/admin/alerts',
    '/admin/problems',
  ]);

  ACTION_CENTER_CANONICAL_ENTRYPOINTS.forEach(routePath => {
    app.get(routePath, (req, res) => {
      if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
      res.redirect(302, '/admin/action-center');
    });
  });

  // LOT 4O — convergence du pilotage opérationnel. OrdersLogisticsView est
  // absorbée par le Dashboard Opérations ; HubRelaisView et InventoryView
  // convergent vers le Workspace mono-marché 4A. Le bouton global proposeAll
  // n'est pas porté : Canonical conserve uniquement les affectations déjà
  // bornées par le marché serveur. ?legacy=1 garde le rollback explicite.
  const OPERATIONS_CANONICAL_ENTRYPOINTS = Object.freeze({
    '/admin/orders-logistics': '/admin/operations',
    '/admin/hub-relais': '/admin/workspaces/operations',
    '/admin/inventory': '/admin/workspaces/operations',
  });

  Object.entries(OPERATIONS_CANONICAL_ENTRYPOINTS).forEach(([routePath, stablePath]) => {
    app.get(routePath, (req, res) => {
      if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
      res.redirect(302, stablePath);
    });
  });

  // LOT 4P — AccountingView et InvoicesView sont absorbées par le couple
  // Dashboard Finance / Workspace Comptabilité. Les entrées d'action et de
  // documents convergent vers le Workspace ; ?legacy=1 garde le rollback.
  const FINANCE_CANONICAL_ENTRYPOINTS = Object.freeze([
    '/admin/accounting',
    '/admin/invoices',
  ]);

  FINANCE_CANONICAL_ENTRYPOINTS.forEach(routePath => {
    app.get(routePath, (req, res) => {
      if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
      res.redirect(302, '/admin/workspaces/accounting');
    });
  });

  // LOT 4Q / 4S / 4T — anciennes vues de lecture dont les besoins sont maintenant
  // absorbés par les dashboards/workspaces Canonical. Le pathname normal converge ;
  // ?legacy=1 conserve le témoin historique pendant la fenêtre de rollback.
  const LEGACY_CANONICAL_REDIRECTS = Object.freeze({
    '/admin/control-tower': '/admin/pilotage',
    '/admin/costing': '/admin/finance',
    '/admin/economic': '/admin/workspaces/pricing',
    '/admin/pilotage-fin': '/admin/finance',
  });

  // Les chemins déjà absorbés sont des entrées Canonical avec rollback
  // explicite uniquement. Ils ne doivent plus être confondus avec une
  // dépendance fonctionnelle Legacy.
  Object.entries(LEGACY_CANONICAL_REDIRECTS).forEach(([routePath, stablePath]) => {
    app.get(routePath, (req, res) => {
      if (req.query && req.query.legacy === '1') return sendLegacyAdmin(res);
      res.redirect(302, stablePath);
    });
  });

  // D6 — seules ces capacités restent réellement dépendantes de Legacy 1.
  // Cette liste est volontairement explicite : toute suppression exige une
  // preuve de couverture Canonical, pas seulement l'existence d'un redirect.
  const LEGACY_REQUIRED_ADMIN_PATHS = Object.freeze([
    '/admin/customs',
    '/admin/suppliers',
    '/admin/sales',
    '/admin/transitaire',
    '/admin/sante',
    '/admin/shared-carts',
    '/admin/simulator',
  ]);

  LEGACY_REQUIRED_ADMIN_PATHS.forEach(routePath => {
    app.get(routePath, (_req, res) => {
      sendLegacyAdmin(res);
    });
  });

  // Paramètres : natif Canonical (settings-workspace.js). Le rollback
  // ?legacy=1 et SettingsView Legacy sont retirés (L9).
  // Providers & certifications (Administration) — lecture seule.
  // MarketsView.js is still hosted by Legacy 1; never serve the boutique here.
  app.get('/admin/markets', (_req, res) => sendLegacyAdmin(res));

  app.get('/admin/providers', (req, res) => {
    sendCanonicalAdmin(res);
  });

  // Utilisateurs (Administration) — lecture seule ; mutations hors périmètre.
  app.get('/admin/users', (req, res) => {
    sendCanonicalAdmin(res);
  });

  app.get('/admin/settings', (req, res) => {
    sendCanonicalAdmin(res);
  });

  ['/portail', '/pilotage'].forEach(routePath => {
    app.get(routePath, (req, res) => {
      sendHtml(res, path.join(publicDir, 'dashboards', 'admin', 'portal-pilotage.html'));
    });
  });

  app.get('/control-tower.html', (req, res) => {
    if (process.env.ADMIN_LEGACY_ENABLED === '1') {
      res.setHeader('X-Deprecated', 'control-tower.html — migrer vers /admin/pilotage');
      return sendHtml(res, path.join(publicDir, 'dashboards', 'admin-legacy', 'control-tower.html'));
    }
    res.redirect(301, '/admin/pilotage');
  });

  app.get('/Komerce_Relais.html', (req, res) => {
    sendHtml(res, path.join(publicDir, 'relais', 'index.html'));
  });
  app.get('/relais', (req, res) => {
    sendHtml(res, path.join(publicDir, 'relais', 'index.html'));
  });
  // L'ancien écran n'est plus une autorité d'écriture. La page statique /hub/
  // renvoie aussi vers le cockpit canonique quand express.static répond avant.
  app.get('/hub', (_req, res) => res.redirect(302, '/admin/hub'));
  // Hub Scan First (maquette V6) : trois écrans séparés, une seule page. L'autorité reste celle de /api/hub-station.
  app.get('/admin/hub-responsable', (_req, res) => res.redirect(302, '/admin/hub-entrepot'));
  ['/admin/hub-poste', '/admin/hub-mural', '/admin/hub-entrepot'].forEach((routePath) => {
    app.get(routePath, (_req, res) => sendHtml(res, path.join(publicDir, 'hub', 'scan-first', 'index.html')));
  });

  app.get('/event/create', (req, res) => redirectToBoutique(res));
  app.get('/event/manage/:creatorToken', (req, res) => redirectToBoutique(res));
  app.get('/event/w/:publicToken', (req, res) => redirectToBoutique(res));
  app.get('/event/pay/:paymentToken', (req, res) => redirectToBoutique(res));
  app.get('/event/:creatorToken/manage', (req, res) => redirectToBoutique(res));
  app.get('/workspace/:publicToken', (req, res) => redirectToBoutique(res));

  function requestedMarket(req) {
    return req.query && req.query.market != null
      ? String(req.query.market).trim().toUpperCase() : 'KM';
  }
  // The public page is readable only when its market is actually ACTIVE.
  app.get('/', (req, res) => serveAuthorizedStorefront(req, res, requestedMarket(req)));
  app.get('/Komerce_Boutique.html', (req, res) => serveAuthorizedStorefront(req, res, requestedMarket(req)));
  app.get('/boutique', (req, res) => serveAuthorizedStorefront(req, res, requestedMarket(req)));

  // A two-letter country path is never a generic SPA fallback.
  app.get(/^\/([A-Za-z]{2})\/?$/, async (req, res) => {
    const code = req.params[0].toUpperCase();
    const canonicalPath = '/' + code;
    if (req.path !== canonicalPath) {
      try {
        const active = await listPublicMarkets(marketExecutor);
        if (!active.some(m => m.code === code)) return marketUnavailable(res);
      } catch (error) {
        return storefrontDown(res);
      }
      const queryAt = req.originalUrl.indexOf('?');
      const query = queryAt < 0 ? '' : req.originalUrl.slice(queryAt);
      return res.redirect(301, canonicalPath + query);
    }
    return serveAuthorizedStorefront(req, res, code);
  });
  app.get('/login.html', (req, res) => {
    sendHtml(res, path.join(publicDir, 'login.html'));
  });

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'Endpoint introuvable' });
    }
    // Un fichier absent (photo, plan du site…) n'est jamais remplacé par la
    // boutique : la page reçue avec un statut 200 masquait l'erreur.
    if (/\.(?!html$)[a-z0-9]{2,5}$/i.test(req.path)) {
      return res.status(404).type('text/plain').send('Fichier introuvable');
    }
    // Une adresse inconnue le dit : l'accueil servi avec un statut 200 trompait le client et les moteurs.
    res.status(404).set('Cache-Control', 'no-store');
    return res.sendFile(path.join(publicDir, 'introuvable.html'));
  });
}

// Mounted before express.static: the old catalogue entry is only a locator.
// All data and permissions are resolved by the canonical workspace and its APIs.
function mountCanonicalMarketCompatibilityRoutes(app) {
  // Anciennes pages ouvertes seules : l'écran du back-office les remplace, dans le menu commun.
  for (const [page, key] of [['unsold', 'stock'], ['documentation', 'docs'], ['market-catalog', 'catalog']]) {
    app.get(`/dashboards/canonical/${page}.html`, (req, res, next) => {
      if (!v44Enabled() || req.get('Sec-Fetch-Dest') !== 'document' || Object.keys(req.query).length) return next();
      res.setHeader('Cache-Control', 'private, no-store');
      return res.redirect(302, '/admin#page=' + key);
    });
  }
  app.get('/dashboards/canonical/market-autonomy.html', (req,res) => {
    const raw=String(req.originalUrl||'');
    const at=raw.indexOf('?');
    const params=new URLSearchParams(at<0?'':raw.slice(at+1));
    params.set('legacy_market_autonomy','1');
    res.setHeader('Cache-Control','private, no-store');
    return res.redirect(302,'/admin/workspaces/pricing?'+params.toString());
  });
  app.get('/dashboards/canonical/market-catalog.html', (req, res) => {
    const raw = String(req.originalUrl || '');
    const at = raw.indexOf('?');
    const params = new URLSearchParams(at < 0 ? '' : raw.slice(at + 1));
    params.set('lens', 'market');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.redirect(302, '/admin/workspaces/catalog?' + params.toString());
  });
}

module.exports = { mountHtmlRoutes, mountCanonicalMarketCompatibilityRoutes };
