/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

/**
 * KOMERCE — Tests Unitaires : bootstrap/html-routes.js (Lot 0)
 *
 * `bootstrap/html-routes.js` était absent de `collectCoverageFrom` (angle
 * mort structurel, Lot 0). Manifeste de routage des pages HTML (boutique,
 * dashboards admin, relais, hub, redirections panier partagé/événement).
 *
 * Stratégie : `app` est un faux objet capturant chaque `app.get(path, handler)`
 * sans monter un vrai serveur Express ni toucher au système de fichiers
 * (`res.sendFile` est mocké — on vérifie l'appel, pas la lecture disque
 * réelle). On teste le câblage des routes ET la logique pure (safeToken,
 * construction des URLs de redirection, gestion ENOENT).
 *
 * Run : npx jest tests/unit/bootstrap-html-routes.test.js
 */

'use strict';

const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('../../utils/logger', () => ({ child: () => mockLog }));

const { mountHtmlRoutes } = require('../../bootstrap/html-routes');

const ROOT_DIR = '/fake/root';
const PUBLIC_DIR = require('path').join(ROOT_DIR, 'public');

function fakeApp() {
  const routes = {}; // path -> handler (dernier enregistré, comme Express le ferait au dispatch)
  const allRegistrations = [];
  return {
    get: jest.fn((routePath, handler) => {
      routes[routePath] = handler;
      allRegistrations.push(routePath);
    }),
    _routes: routes,
    _allRegistrations: allRegistrations,
  };
}

function fakeRes() {
  const res = {
    headersSent: false,
    _headers: {},
    setHeader: jest.fn((k, v) => { res._headers[k] = v; }),
    sendFile: jest.fn(),
    redirect: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
    json: jest.fn(),
  };
  return res;
}

describe('bootstrap/html-routes', () => {
  let app;

  beforeEach(() => {
    jest.clearAllMocks();
    app = fakeApp();
    mountHtmlRoutes(app, ROOT_DIR, { query: jest.fn().mockResolvedValue({ rows: [{
      code:'KM',name:'Comores',currency:'KMF',minor_unit:0,
      is_active:true,lifecycle_status:'ACTIVE',storefront_texts:{}
    }] }) });
  });

  // ── sendHtml (via une route simple) ─────────────────────────────────────
  describe('/s/:token — page de suivi', () => {
    test('sert suivi.html', () => {
      const res = fakeRes();
      app._routes['/s/:token']({ params: { token: 'abc' } }, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'suivi.html'),
        expect.any(Function)
      );
    });
  });

  describe('sendHtml — comportement générique (via /mon-compte)', () => {
    test('fixe Content-Type et Cache-Control, appelle res.sendFile avec le bon chemin', () => {
      const res = fakeRes();
      app._routes['/mon-compte']({}, res);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/html; charset=utf-8');
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'mon-compte.html'),
        expect.any(Function)
      );
    });

    test('ENOENT → log.error et 404 si les headers ne sont pas encore envoyés', () => {
      const res = fakeRes();
      app._routes['/mon-compte']({}, res);
      const sendFileCallback = res.sendFile.mock.calls[0][1];
      sendFileCallback({ code: 'ENOENT' });
      expect(mockLog.error).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'ENOENT' }),
        expect.stringMatching(/introuvable/)
      );
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.send).toHaveBeenCalledWith('Page introuvable');
    });

    test('ENOENT mais headers déjà envoyés → pas de double réponse', () => {
      const res = fakeRes();
      res.headersSent = true;
      app._routes['/mon-compte']({}, res);
      const sendFileCallback = res.sendFile.mock.calls[0][1];
      sendFileCallback({ code: 'ENOENT' });
      expect(res.status).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });

    test('erreur non-ENOENT → pas de 404, pas de crash', () => {
      const res = fakeRes();
      app._routes['/mon-compte']({}, res);
      const sendFileCallback = res.sendFile.mock.calls[0][1];
      expect(() => sendFileCallback({ code: 'EACCES' })).not.toThrow();
      expect(res.status).not.toHaveBeenCalled();
    });

    test('pas d’erreur (callback(undefined)) → aucune action supplémentaire', () => {
      const res = fakeRes();
      app._routes['/mon-compte']({}, res);
      const sendFileCallback = res.sendFile.mock.calls[0][1];
      expect(() => sendFileCallback(undefined)).not.toThrow();
      expect(res.status).not.toHaveBeenCalled();
      expect(mockLog.error).not.toHaveBeenCalled();
    });
  });

  describe('/admin/golden-e2e — cockpit de recette humaine', () => {
    test('sert le cockpit dédié sans passer par une surface métier', () => {
      const res = fakeRes();
      app._routes['/admin/golden-e2e']({}, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'golden-e2e-cockpit.html'),
        expect.any(Function)
      );
      expect(res._headers['X-Admin-Generation']).toBeUndefined();
    });
  });

  // ── safeToken / redirectToGroup (via les routes qui les exercent) ───────
  describe('/c/:token — safeToken + redirection groupe', () => {
    test('token valide (alphanum + tirets) → redirige vers /boutique/?p=...&tab=group', () => {
      const res = fakeRes();
      app._routes['/c/:token']({ params: { token: 'abc-123_XYZ' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?p=abc-123_XYZ&tab=group');
    });

    test('token invalide (caractères interdits) → fallback /Komerce_Boutique.html', () => {
      const res = fakeRes();
      app._routes['/c/:token']({ params: { token: 'abc/../etc' } }, res);
      expect(res.redirect).toHaveBeenCalledWith('/Komerce_Boutique.html');
    });

    test('token trop long (>80 caractères) → fallback', () => {
      const res = fakeRes();
      const longToken = 'a'.repeat(81);
      app._routes['/c/:token']({ params: { token: longToken } }, res);
      expect(res.redirect).toHaveBeenCalledWith('/Komerce_Boutique.html');
    });

    test('token de 80 caractères exactement → accepté (limite inclusive)', () => {
      const res = fakeRes();
      const token80 = 'a'.repeat(80);
      app._routes['/c/:token']({ params: { token: token80 } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, `/boutique/?p=${token80}&tab=group`);
    });

    test('token vide/absent → fallback', () => {
      const res = fakeRes();
      app._routes['/c/:token']({ params: {} }, res);
      expect(res.redirect).toHaveBeenCalledWith('/Komerce_Boutique.html');
    });
  });

  describe('/cart/shared/success et /cancel — extra param shared_payment', () => {
    test('success : query.p prioritaire, extra=success', () => {
      const res = fakeRes();
      app._routes['/cart/shared/success']({ query: { p: 'tok1', token: 'tok2' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(
        302, '/boutique/?p=tok1&shared_payment=success&tab=group'
      );
    });

    test('success : fallback sur query.token si query.p absent', () => {
      const res = fakeRes();
      app._routes['/cart/shared/success']({ query: { token: 'tok2' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(
        302, '/boutique/?p=tok2&shared_payment=success&tab=group'
      );
    });

    test('cancel : extra=cancel', () => {
      const res = fakeRes();
      app._routes['/cart/shared/cancel']({ query: { p: 'tok1' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(
        302, '/boutique/?p=tok1&shared_payment=cancel&tab=group'
      );
    });

    test('cancel : fallback sur query.token si query.p absent', () => {
      const res = fakeRes();
      app._routes['/cart/shared/cancel']({ query: { token: 'tok2' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(
        302, '/boutique/?p=tok2&shared_payment=cancel&tab=group'
      );
    });
  });

  describe('/cart/shared/:token — sans extra param', () => {
    test('redirige sans shared_payment', () => {
      const res = fakeRes();
      app._routes['/cart/shared/:token']({ params: { token: 'tok3' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?p=tok3&tab=group');
    });
  });

  describe('/cart/shared et /account/shared-carts — ordre de priorité p > token > share', () => {
    test('/cart/shared : utilise query.share en dernier recours', () => {
      const res = fakeRes();
      app._routes['/cart/shared']({ query: { share: 'tok4' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?p=tok4&tab=group');
    });

    test('/account/shared-carts : même logique de priorité', () => {
      const res = fakeRes();
      app._routes['/account/shared-carts']({ query: { p: 'tokA', token: 'tokB', share: 'tokC' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?p=tokA&tab=group');
    });

    test('/account/shared-carts : fallback sur query.token si query.p absent', () => {
      const res = fakeRes();
      app._routes['/account/shared-carts']({ query: { token: 'tokB' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?p=tokB&tab=group');
    });

    test('/account/shared-carts : fallback sur query.share en dernier recours', () => {
      const res = fakeRes();
      app._routes['/account/shared-carts']({ query: { share: 'tokC' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?p=tokC&tab=group');
    });

    test('aucun paramètre → redirection sans p (token vide)', () => {
      const res = fakeRes();
      app._routes['/cart/shared']({ query: {} }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique/?tab=group');
    });
  });

  // ── Dashboards admin ──────────────────────────────────────────────────
  describe('routes dashboard admin', () => {
    const EXPECTED_ADMIN_PATHS = [
      '/admin/pilotage', '/admin/control-tower', '/admin/costing',
      '/admin/orders-logistics', '/admin/sourcing',
      '/admin/sourcing-scanner', '/admin/pricing', '/admin/pricing-workshop',
      '/admin/pricing-strategy', '/admin/customs', '/admin/suppliers',
      '/admin/alerts', '/admin/categories', '/admin/products', '/admin/sales',
      '/admin/clients', '/admin/problems', '/admin/hub-relais',
      '/admin/transitaire', '/admin/inventory', '/admin/economic',
      '/admin/pilotage-fin', '/admin/invoices', '/admin/sante',
      '/admin/shared-carts', '/admin/economic-flow', '/admin/accounting',
      '/admin/settings', '/admin/simulator',
    ];

    test('les 30 chemins admin sont bien enregistrés', () => {
      EXPECTED_ADMIN_PATHS.forEach(p => {
        expect(app._allRegistrations).toContain(p);
      });
      expect(EXPECTED_ADMIN_PATHS).toHaveLength(29);
    });

    test('/admin/hub-v42 et /dashboards/v42 : 404 par défaut, shell canonique seulement avec HUB_V42_FRONT=1', () => {
      const prev = process.env.HUB_V42_FRONT;
      const staticKey = [...app._allRegistrations].find(k => String(k).includes('dashboards'));
      try {
        delete process.env.HUB_V42_FRONT;
        const off = { status: jest.fn().mockReturnThis(), end: jest.fn(), sendFile: jest.fn(), setHeader: jest.fn() }, next = jest.fn();
        app._routes['/admin/hub-v42']({}, off); app._routes[staticKey]({}, off, next);
        expect(off.status).toHaveBeenCalledWith(404); expect(off.sendFile).not.toHaveBeenCalled(); expect(next).not.toHaveBeenCalled();
        process.env.HUB_V42_FRONT = '1';
        const on = fakeRes(), next2 = jest.fn();
        app._routes['/admin/hub-v42']({}, on); app._routes[staticKey]({}, on, next2);
        expect(on.sendFile).toHaveBeenCalledWith(require('path').join(PUBLIC_DIR, 'dashboards', 'canonical', 'index.html'), expect.any(Function));
        expect(next2).toHaveBeenCalled();
      } finally { if (prev === undefined) delete process.env.HUB_V42_FRONT; else process.env.HUB_V42_FRONT = prev; }
    });

    test('/admin/v43 (+ sous-routes) et /dashboards/v43 : 404 par défaut, page V43 seulement avec V43_FRONT=1, routes V42 inchangées', () => {
      const prev = process.env.V43_FRONT;
      const keyOf = frag => [...app._allRegistrations].find(k => String(k).includes(frag));
      const staticKey = keyOf('dashboards\\/v43'), pageKey = keyOf('admin\\/v43');
      expect(staticKey).toBeDefined(); expect(pageKey).toBeDefined();
      expect(pageKey.test('/admin/v43')).toBe(true); expect(pageKey.test('/admin/v43/hub/PO-1')).toBe(true);
      expect(pageKey.test('/admin/v430')).toBe(false); expect(pageKey.test('/admin/hub-v42')).toBe(false); expect(staticKey.test('/dashboards/v43x/a')).toBe(false);
      try {
        delete process.env.V43_FRONT;
        const off = { status: jest.fn().mockReturnThis(), end: jest.fn(), sendFile: jest.fn(), setHeader: jest.fn() }, next = jest.fn();
        app._routes[String(pageKey)]({}, off); app._routes[String(staticKey)]({}, off, next);
        expect(off.status).toHaveBeenCalledTimes(2); expect(off.status).toHaveBeenCalledWith(404); expect(off.sendFile).not.toHaveBeenCalled(); expect(next).not.toHaveBeenCalled();
        process.env.V43_FRONT = '1';
        const on = fakeRes(), next2 = jest.fn();
        app._routes[String(pageKey)]({}, on); app._routes[String(staticKey)]({}, on, next2);
        expect(on.sendFile).toHaveBeenCalledWith(require('path').join(PUBLIC_DIR, 'dashboards', 'v43', 'index.html'), expect.any(Function));
        expect(next2).toHaveBeenCalled();
      } finally { if (prev === undefined) delete process.env.V43_FRONT; else process.env.V43_FRONT = prev; }
    });

    test('/admin : porte V43 seulement avec le flag, liens historiques et rollback inchangés', () => {
      const previous = process.env.V43_FRONT;
      try {
        delete process.env.V43_FRONT;
        const off = fakeRes();
        app._routes['/admin']({ query: {} }, off);
        expect(off._headers['X-Admin-Generation']).toBe('canonical');
        process.env.V43_FRONT = '1';
        const on = fakeRes();
        app._routes['/admin']({ query: {} }, on);
        expect(on._headers['X-Admin-Generation']).toBe('v43-r1');
        expect(on.sendFile).toHaveBeenCalledWith(require('path').join(PUBLIC_DIR, 'dashboards', 'v43', 'index.html'), expect.any(Function));
        for (const p of ['/admin/pilotage', '/admin/workspaces/accounting', '/admin/import-runtime', '/admin/workspaces/operations', '/admin/workspaces/shipping-customs']) {
          const deep = fakeRes();
          app._routes[p]({ query: { market: 'KM' } }, deep);
          expect(deep._headers['X-Admin-Generation']).toBe('canonical');
        }
        const contextual = fakeRes();
        app._routes['/admin']({ query: { market: 'KM' } }, contextual);
        expect(contextual._headers['X-Admin-Generation']).toBe('canonical');
      } finally { if (previous === undefined) delete process.env.V43_FRONT; else process.env.V43_FRONT = previous; }
    });

    test('/admin/relais-live et /admin/hub-live (cockpits Live) servent le runtime Canonical', () => {
      expect(app._allRegistrations).toContain('/admin/relais-live');
      app._routes['/admin/relais-live']({}, fakeRes());
      expect(app._allRegistrations).toContain('/admin/hub-live');
      const res = fakeRes();
      app._routes['/admin/hub-live']({}, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'canonical');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'canonical', 'index.html'),
        expect.any(Function)
      );
    });

    test('/admin/pilotage sert désormais le runtime Canonical stable', () => {
      const res = fakeRes();
      app._routes['/admin/pilotage']({}, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'canonical');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'canonical', 'index.html'),
        expect.any(Function)
      );
    });

    test.each([
      '/admin/pricing',
      '/admin/pricing-workshop',
      '/admin/pricing-strategy',
      '/admin/economic-flow',
    ])('%s converge vers le Pricing Workspace Canonical', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: {} }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/pricing');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/pricing',
      '/admin/pricing-workshop',
      '/admin/pricing-strategy',
      '/admin/economic-flow',
    ])('%s?legacy=1 conserve le rollback Legacy 1', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: { legacy: '1' } }, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'legacy-1');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'admin', 'index.html'),
        expect.any(Function)
      );
      expect(res.redirect).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/products',
      '/admin/categories',
      '/admin/catalog-approval',
    ])('%s converge vers le Catalog Workspace Canonical', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: {} }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/catalog');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/products',
      '/admin/categories',
      '/admin/catalog-approval',
    ])('%s?legacy=1 ne ressuscite plus une surface Catalogue absorbée', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: { legacy: '1' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/catalog');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/sourcing',
      '/admin/sourcing-scanner',
    ])('%s converge vers le Sourcing Workspace Canonical', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: {} }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/sourcing');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/sourcing',
      '/admin/sourcing-scanner',
    ])('%s?legacy=1 ne ressuscite plus une surface Sourcing absorbée', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: { legacy: '1' } }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/sourcing');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test('/admin/suppliers reste Legacy 1 : la vue couvre des partenaires hors sourcing', () => {
      const res = fakeRes();
      app._routes['/admin/suppliers']({ query: {} }, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'legacy-1');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'admin', 'index.html'),
        expect.any(Function)
      );
      expect(res.redirect).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/customs',
      '/admin/suppliers',
      '/admin/sales',
      '/admin/transitaire',
      '/admin/sante',
      '/admin/shared-carts',
      '/admin/simulator',
    ])('%s est explicitement LEGACY_REQUIRED, sans faux redirect Canonical', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: {} }, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'legacy-1');
      expect(res.redirect).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/alerts',
      '/admin/problems',
    ])('%s converge vers l’Action Center Canonical', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: {} }, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/action-center');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test.each([
      '/admin/alerts',
      '/admin/problems',
    ])('%s?legacy=1 conserve le rollback Legacy 1', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({ query: { legacy: '1' } }, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'legacy-1');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'admin', 'index.html'),
        expect.any(Function)
      );
      expect(res.redirect).not.toHaveBeenCalled();
    });

    test('un second chemin admin au hasard sert bien le même index.html (pas de copier-coller cassé)', () => {
      const res = fakeRes();
      app._routes['/admin/simulator']({}, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'admin', 'index.html'),
        expect.any(Function)
      );
    });

    test('/admin/settings sert désormais le shell Canonical (plus Legacy)', () => {
      const res = fakeRes();
      app._routes['/admin/settings']({ query: {} }, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'canonical');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'canonical', 'index.html'),
        expect.any(Function)
      );
    });

    test('/admin/settings?legacy=1 ne propose plus de rollback Legacy (L9)', () => {
      const res = fakeRes();
      app._routes['/admin/settings']({ query: { legacy: '1' } }, res);
      expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'canonical');
      expect(res.setHeader).not.toHaveBeenCalledWith('X-Admin-Generation', 'legacy-1');
    });
  });

  describe('/portail et /pilotage — portail de pilotage', () => {
    test.each(['/portail', '/pilotage'])('%s sert portal-pilotage.html', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({}, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'admin', 'portal-pilotage.html'),
        expect.any(Function)
      );
    });
  });

  describe('/control-tower.html — legacy conditionné par ADMIN_LEGACY_ENABLED', () => {
    const ORIGINAL_ENV = process.env;
    afterEach(() => { process.env = ORIGINAL_ENV; });

    test("ADMIN_LEGACY_ENABLED='1' → sert la page legacy avec header X-Deprecated", () => {
      process.env = { ...ORIGINAL_ENV, ADMIN_LEGACY_ENABLED: '1' };
      const res = fakeRes();
      app._routes['/control-tower.html']({}, res);
      expect(res.setHeader).toHaveBeenCalledWith(
        'X-Deprecated', expect.stringMatching(/control-tower\.html/)
      );
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'dashboards', 'admin-legacy', 'control-tower.html'),
        expect.any(Function)
      );
      expect(res.redirect).not.toHaveBeenCalled();
    });

    test('sans la variable → redirection 301 vers /admin/pilotage', () => {
      process.env = { ...ORIGINAL_ENV };
      delete process.env.ADMIN_LEGACY_ENABLED;
      const res = fakeRes();
      app._routes['/control-tower.html']({}, res);
      expect(res.redirect).toHaveBeenCalledWith(301, '/admin/pilotage');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test("ADMIN_LEGACY_ENABLED='0' (autre valeur) → redirection aussi (comparaison stricte à '1')", () => {
      process.env = { ...ORIGINAL_ENV, ADMIN_LEGACY_ENABLED: '0' };
      const res = fakeRes();
      app._routes['/control-tower.html']({}, res);
      expect(res.redirect).toHaveBeenCalledWith(301, '/admin/pilotage');
    });
  });

  describe('relais / hub', () => {
    test.each(['/Komerce_Relais.html', '/relais'])('%s sert relais/index.html', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({}, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'relais', 'index.html'),
        expect.any(Function)
      );
    });

    test('/hub redirige vers le cockpit canonique sans servir l’ancien écran', () => {
      const res = fakeRes();
      app._routes['/hub']({}, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/admin/hub');
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test('l’accès direct /hub/index.html redirige sans charger l’ancien JavaScript', () => {
      const source = require('fs').readFileSync(require('path').resolve(__dirname, '../../public/hub/index.html'), 'utf8');
      // La CSP bloque tout script inline : la redirection repose sur le meta refresh.
      expect(source).toContain('http-equiv="refresh" content="0; url=/admin/hub"');
      expect(source).not.toMatch(/<script(?![^>]*\bsrc=)/);
      expect(source).not.toContain('/hub/js/hub.js');
    });
  });

  describe('routes /event/* et /workspace/:publicToken — redirection boutique', () => {
    test.each([
      '/event/create',
      '/event/manage/:creatorToken',
      '/event/w/:publicToken',
      '/event/pay/:paymentToken',
      '/event/:creatorToken/manage',
      '/workspace/:publicToken',
    ])('%s redirige (302) vers /boutique', (routePath) => {
      const res = fakeRes();
      app._routes[routePath]({}, res);
      expect(res.redirect).toHaveBeenCalledWith(302, '/boutique');
    });
  });

  describe('boutique / login', () => {
    test.each(['/Komerce_Boutique.html', '/boutique'])('%s sert boutique/index.html', async (routePath) => {
      const res = fakeRes();
      await app._routes[routePath]({query:{}}, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'boutique', 'index.html'),
        expect.any(Function)
      );
    });

    test('/login.html sert login.html', () => {
      const res = fakeRes();
      app._routes['/login.html']({}, res);
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'login.html'),
        expect.any(Function)
      );
    });
  });

  describe('catch-all *', () => {
    test('requête /api/* inconnue → 404 JSON, pas de sendFile', () => {
      const res = fakeRes();
      app._routes['*']({ path: '/api/does-not-exist' }, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Endpoint introuvable' });
      expect(res.sendFile).not.toHaveBeenCalled();
    });

    test('requête non-API inconnue → sert boutique/index.html (fallback SPA) via sendHtml(), no-cache', () => {
      const res = fakeRes();
      app._routes['*']({ path: '/une-route-inconnue' }, res);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/html; charset=utf-8');
      // GAP-F4 (docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md) — le catch-all
      // utilise désormais sendHtml() comme toutes les autres routes HTML de ce
      // fichier, au lieu d'un res.sendFile() brut sans Cache-Control explicite
      // (qui retombait sur le défaut d'Express, public/max-age=0 — trouvé en
      // vérifiant /boutique.html en conditions réelles).
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache');
      expect(res.sendFile).toHaveBeenCalledWith(
        require('path').join(PUBLIC_DIR, 'boutique', 'index.html'),
        expect.any(Function)
      );
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  // ── Câblage global ────────────────────────────────────────────────────
  test('mountHtmlRoutes enregistre bien toutes les routes attendues (pas de doublon accidentel sur *)', () => {
    const wildcardRegistrations = app._allRegistrations.filter(p => p === '*');
    expect(wildcardRegistrations).toHaveLength(1);
    expect(app._allRegistrations[app._allRegistrations.length - 1]).toBe('*'); // catch-all monté en dernier
  });

  describe('/admin/orders — vue Commandes distincte', () => {
    test('sert le shell canonique (plus de redirection vers Opérations)', () => {
      const res = fakeRes();
      app._routes['/admin/orders']({ query: {} }, res);
      expect(res.redirect).not.toHaveBeenCalled();
      expect(res.sendFile).toHaveBeenCalled();
    });

    test('la fiche /admin/orders/:orderReference reste servie par le shell canonique', () => {
      const res = fakeRes();
      app._routes['/admin/orders/:orderReference']({ params: { orderReference: 'CMD-1' }, query: {} }, res);
      expect(res.redirect).not.toHaveBeenCalled();
      expect(res.sendFile).toHaveBeenCalled();
    });
  });
});

test('CANON-MARKET : ancienne URL catalogue redirigée vers le workspace commun, sans repli global', () => {
  const {mountCanonicalMarketCompatibilityRoutes}=require('../../bootstrap/html-routes');
  const app=fakeApp();
  mountCanonicalMarketCompatibilityRoutes(app);
  const route=app._routes['/dashboards/canonical/market-catalog.html'];
  for (const [query, expected] of [['','lens=market'],['?market=CG&price_search=abc','market=CG&price_search=abc&lens=market'],['?market=ZZ&lens=global','market=ZZ&lens=market']]) {
    const res=fakeRes();
    route({originalUrl:'/dashboards/canonical/market-catalog.html'+query},res);
    expect(res.redirect).toHaveBeenCalledWith(302,'/admin/workspaces/catalog?'+expected);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control','private, no-store');
  }
});

test('ancienne autonomie : redirection sans perte du code marché vers le résolveur canonique',()=>{
  const {mountCanonicalMarketCompatibilityRoutes}=require('../../bootstrap/html-routes');
  const app=fakeApp();mountCanonicalMarketCompatibilityRoutes(app);
  const res=fakeRes();app._routes['/dashboards/canonical/market-autonomy.html']({originalUrl:'/dashboards/canonical/market-autonomy.html?market=ZZ'},res);
  expect(res.redirect).toHaveBeenCalledWith(302,'/admin/workspaces/pricing?market=ZZ&legacy_market_autonomy=1');
  expect(res.setHeader).toHaveBeenCalledWith('Cache-Control','private, no-store');
});
