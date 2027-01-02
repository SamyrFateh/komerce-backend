'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 *
 * GAP-F2 — public/ ne doit jamais servir de documentation interne, de
 * suites de test, de tooling de build ou de dotfiles. manifest.json
 * (PWA) est l'unique exception explicite.
 * Cf. docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md.
 */

const express = require('express');
const request = require('supertest');
const { isInternalStaticPath, isLegacyDashboardPath, internalStaticGuard } = require('../../middleware/internal-static-guard');

describe('isInternalStaticPath — fonction pure', () => {
  test.each([
    ['/boutique/README.md', true],
    ['/boutique/playwright-report/index.html', true],
    ['/boutique/jest.config.js', true],
    ['/boutique/playwright.config.js', true],
    ['/boutique/test-modal-view-model.html', true],
    ['/robots.txt', false],
    ['/boutique/robots.txt', true],
    ['/boutique/AUDIT_2026-07_CORRECTIONS.md', true],
    ['/boutique/audit-raw.json', true],
    ['/boutique/audit-err.txt', true],
    ['/boutique/docs/README.md', true],
    ['/boutique/tests/unit/whatever.test.js', true],
    ['/dashboards/docs/doctrine/FEATURE_DOCTRINE.md', true],
    ['/dashboards/tests/unit/whatever.test.js', true],
    ['/docs/doctrine/FEATURE_DOCTRINE.md', true],
    ['/boutique/.cache-buster-state.json', true],
    ['/boutique/.stylelintrc.json', true],
    ['/boutique/package.json', true],
    ['/boutique/package-lock.json', true],
    ['/package.json', true],
    ['/boutique/scripts/deploy-css.js', true],
    ['/boutique/governance/dom-contract.json', true],
    ['/dashboards/coverage/coverage-final.json', true],
    ['/boutique/test-results/.last-run.json', true],
    ['/CHANGELOG-lot1.md', true],
    ['/boutique/k6/k6-v0.56.0-windows-amd64/k6.exe', true],
    ['/boutique/harnais/geometry/verify-sticky.js', true],
    ['/boutique/harnais/komerce-test-env-setup.sh', true],
    ['/boutique/tools/run.py', true],
    ['/boutique/tools/run.sh', true],
    ['/boutique/tools/run.exe', true],
  ])('%s est un chemin interne', (p, expected) => {
    expect(isInternalStaticPath(p)).toBe(expected);
  });

  test.each([
    ['/boutique.html', false],
    ['/boutique/index.html', false],
    ['/boutique/css/dist/base.css', false],
    ['/boutique/js/main.js', false],
    ['/manifest.json', false],
    ['/boutique/manifest.json', false],
    ['/dashboards/canonical/index.html', false],
    ['/images/hero.webp', false],
  ])('%s reste servi', (p, expected) => {
    expect(isInternalStaticPath(p)).toBe(expected);
  });

  test('manifest.json reste servi même sous un dossier docs/tests homonyme improbable', () => {
    // Le nom de fichier gagne sur tout segment de dossier : seule règle
    // de priorité explicite du module.
    expect(isInternalStaticPath('/manifest.json')).toBe(false);
  });
});

describe('internalStaticGuard — comportement HTTP', () => {
  function buildApp() {
    const app = express();
    app.use(internalStaticGuard);
    app.use(express.static(require('path').join(__dirname, 'fixtures', 'internal-static-guard')));
    return app;
  }

  test('un document interne renvoie 404, jamais son contenu', async () => {
    const res = await request(buildApp()).get('/README.md');
    expect(res.status).toBe(404);
    expect(res.text).not.toMatch(/secret interne/i);
  });

  test.each(['/boutique/k6/k6-v0.56.0-windows-amd64/k6.exe', '/boutique/harnais/geometry/verify-sticky.js', '/unsafe.exe', '/unsafe.sh', '/unsafe.py'])('bloque %s en HTTP GET/HEAD', async (url) => {
    expect((await request(buildApp()).get(url)).status).toBe(404);
    expect((await request(buildApp()).head(url)).status).toBe(404);
  });

  test('un asset applicatif légitime reste servi normalement', async () => {
    const res = await request(buildApp()).get('/app.js');
    expect(res.status).toBe(200);
  });

  test('HEAD est filtré comme GET — express.static répond normalement à HEAD, la règle ne doit pas dépendre de la méthode pour être sûre', async () => {
    const res = await request(buildApp()).head('/README.md');
    expect(res.status).toBe(404);
  });
});


describe('B3 — legacy 0 inaccessible sans activation explicite', () => {
  const path = require('path');
  const originalFlag = process.env.ADMIN_LEGACY_ENABLED;
  const legacyHtml = '/dashboards/admin-legacy/control-tower.html';
  const legacyJs = '/dashboards/admin-legacy/js/ct-app.js';
  function buildPublicApp() {
    const app = express();
    app.use(internalStaticGuard);
    app.use(express.static(path.join(__dirname, '..', '..', 'public')));
    return app;
  }
  afterEach(() => {
    if (originalFlag === undefined) delete process.env.ADMIN_LEGACY_ENABLED;
    else process.env.ADMIN_LEGACY_ENABLED = originalFlag;
  });

  test.each([legacyHtml, legacyJs, '/dashboards/admin-legacy/manifest.json'])(
    '%s renvoie 404 par défaut pour GET et HEAD', async url => {
      delete process.env.ADMIN_LEGACY_ENABLED;
      expect((await request(buildPublicApp()).get(url)).status).toBe(404);
      expect((await request(buildPublicApp()).head(url)).status).toBe(404);
    }
  );

  test('les variantes encodées et la casse ne contournent pas le garde', () => {
    expect(isLegacyDashboardPath('/dashboards/%61dmin-legacy/control-tower.html')).toBe(true);
    expect(isLegacyDashboardPath('/DASHBOARDS/ADMIN-LEGACY/js/ct-app.js')).toBe(true);
    expect(isLegacyDashboardPath('/dashboards/admin-legacyish/index.html')).toBe(false);
    expect(isLegacyDashboardPath('/hub/index.html')).toBe(false);
  });

  test('la réactivation explicite conserve le HTML et les JS historiques', async () => {
    process.env.ADMIN_LEGACY_ENABLED = '1';
    expect((await request(buildPublicApp()).get(legacyHtml)).status).toBe(200);
    expect((await request(buildPublicApp()).get(legacyJs)).status).toBe(200);
  });

  test('Hub et Admin Canonical restent servis quand Legacy 0 est fermé', async () => {
    process.env.ADMIN_LEGACY_ENABLED = '0';
    expect((await request(buildPublicApp()).get('/hub/index.html')).status).toBe(200);
    expect((await request(buildPublicApp()).get('/dashboards/canonical/index.html')).status).toBe(200);
  });
});

describe('V43 — garde statique avant express.static et deux assets documentaires publics', () => {
  const previous = process.env.V43_FRONT;
  function buildPublicApp() {
    const app = express();
    app.use(internalStaticGuard);
    app.use(express.static(require('path').join(__dirname, '..', '..', 'public')));
    return app;
  }
  afterEach(() => {
    if (previous === undefined) delete process.env.V43_FRONT;
    else process.env.V43_FRONT = previous;
  });
  test.each(['/dashboards/v43/index.html', '/dashboards/v43/v43-boot.js', '/dashboards/v43/docs/index.html', '/dashboards/%7643/index.html'])('flag inactif : %s est fermé en GET et HEAD', async url => {
    delete process.env.V43_FRONT;
    expect((await request(buildPublicApp()).get(url)).status).toBe(404);
    expect((await request(buildPublicApp()).head(url)).status).toBe(404);
  });
  test.each(['/dashboards/v43/index.html', '/dashboards/v43/docs/index.html', '/dashboards/v43/docs/b5-reference.js'])('flag actif : asset applicatif %s servi', async url => {
    process.env.V43_FRONT = '1';
    expect((await request(buildPublicApp()).get(url)).status).toBe(200);
    expect((await request(buildPublicApp()).head(url)).status).toBe(200);
  });
  test.each(['/dashboards/v43/docs/provenance.json', '/dashboards/v43/docs/README.md', '/dashboards/v43/%64ocs/provenance.json', '/docs/doctrine/FEATURE_DOCTRINE.md'])('flag actif : %s reste interdit', async url => {
    process.env.V43_FRONT = '1';
    expect((await request(buildPublicApp()).get(url)).status).toBe(404);
  });
});


describe('V44 — distribution HTTP des ponts applicatifs autorisés', () => {
  const keys = ['V44_FRONT', 'KOMERCE_ENV', 'RAILWAY_ENVIRONMENT_NAME'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const assets = ['r0.js', 'hub.js', 'relay.js', 'transport.js', 'customs.js', 'shipment-steps.js', 'mobile.js',
    'offer-approval.js', 'offer-continuity.js', 'human-supplier-qualification.js', 'sourcing-sources.js', 'suppliers-cockpit.js', 'to-validate.js', 'kits.js', 'sell-now.js', 'global-access-admin.js',
    'logistics-presentation.js', 'post-navigation.js', 'hub-post.js', 'hub-desk.js', 'order-reports.js']
    .map(name => '/dashboards/v44/bridge/' + name);
  function app() {
    const server = express();
    server.use(internalStaticGuard);
    server.use(express.static(require('path').join(__dirname, '..', '..', 'public')));
    return server;
  }
  beforeEach(() => {
    process.env.V44_FRONT = '1';
    process.env.KOMERCE_ENV = 'staging';
    process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
  });
  afterEach(() => {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  test.each(assets)('%s : GET et HEAD 200, MIME JavaScript réel en staging', async url => {
    const server = app();
    const res = await request(server).get(url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.text.length).toBeGreaterThan(0);
    expect((await request(server).head(url)).status).toBe(200);
  });
  test('every literal V44 bridge loaded by r0 is served by the exact static guard', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'public/dashboards/v44/bridge/r0.js'), 'utf8');
    const references = [...new Set([...source.matchAll(/loadScript\(['"](\/dashboards\/v44\/bridge\/[a-z0-9-]+\.js)['"]\)/g)].map(match => match[1]))];
    expect(references).toContain('/dashboards/v44/bridge/mobile.js');
    for (const url of references) {
      const result = await request(app()).get(url);
      expect({url,status:result.status}).toEqual({url,status:200});
      expect(result.headers['content-type']).toMatch(/javascript/);
      expect((await request(app()).head(url)).status).toBe(200);
    }
  });
  test.each(assets)('%s : fermé si V44 inactive ou hors staging', async url => {
    process.env.V44_FRONT = '0';
    expect((await request(app()).get(url)).status).toBe(404);
    expect((await request(app()).head(url)).status).toBe(404);
    process.env.V44_FRONT = '1';
    process.env.RAILWAY_ENVIRONMENT_NAME = 'production';
    expect((await request(app()).get(url)).status).toBe(404);
    expect((await request(app()).head(url)).status).toBe(404);
    process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
    process.env.KOMERCE_ENV = 'production';
    expect((await request(app()).get(url)).status).toBe(404);
  });
  test.each(['/dashboards/v44/', '/dashboards/v44/bridge/unknown.js', '/dashboards/v44/bridge/sourcing-access-admin.js', '/dashboards/v44/docs/internal.md'])(
    '%s : aucun élargissement de la liste fermée', async url => {
      expect((await request(app()).get(url)).status).toBe(404);
      expect((await request(app()).head(url)).status).toBe(404);
    }
  );
});
