'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 *
 * GAP-F4 — un fichier versionné (?v=N) peut être mis en cache
 * indéfiniment, un contenu périmé ne peut jamais être servi puisqu'un
 * nouveau contenu change toujours son ?v=. Le HTML doit rester toujours
 * revalidé. Trouvé en vérifiant en conditions réelles : /boutique.html
 * (et toute route SPA équivalente) ne passe jamais par express.static
 * — aucun fichier de ce nom n'existe sur disque, c'est le catch-all
 * SPA (bootstrap/html-routes.js) qui répond, via sendHtml() qui a déjà
 * son propre no-cache par défaut.
 * Cf. docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md.
 */

const express = require('express');
const request = require('supertest');
const {
  markVersionedRequest,
  buildStaticCacheHeaders,
  staticSetHeaders,
} = require('../../middleware/versioned-asset-cache');

describe('buildStaticCacheHeaders — fonction pure', () => {
  function fakeRes() {
    const headers = {};
    return { headers, setHeader: (k, v) => { headers[k] = v; } };
  }

  test('un .html reste toujours no-cache, même avec ?v= présent', () => {
    const res = fakeRes();
    buildStaticCacheHeaders(res, '/app/public/boutique/index.html', true);
    expect(res.headers['Cache-Control']).toBe('no-cache, no-store, must-revalidate');
    expect(res.headers['Pragma']).toBe('no-cache');
    expect(res.headers['Expires']).toBe('0');
    expect(res.headers['Content-Type']).toBe('text/html; charset=utf-8');
  });

  test('un fichier versionné (?v= présent) reçoit un cache long et immuable', () => {
    const res = fakeRes();
    buildStaticCacheHeaders(res, '/app/public/boutique/css/dist/base.css', true);
    expect(res.headers['Cache-Control']).toBe('public, max-age=31536000, immutable');
  });

  test('le même fichier SANS ?v= ne reçoit aucun cache long — jamais de contenu périmé', () => {
    const res = fakeRes();
    buildStaticCacheHeaders(res, '/app/public/boutique/css/dist/base.css', false);
    expect(res.headers['Cache-Control']).toBeUndefined();
  });

  test('fichier de build : cache long, son nom porte l’empreinte ; le manifeste, lui, se revalide', () => {
    const built = fakeRes();
    buildStaticCacheHeaders(built, '/app/public/boutique/build/dist/main-0a1b.js', false);
    expect(built.headers['Cache-Control']).toBe('public, max-age=31536000, immutable');
    const manifest = fakeRes();
    buildStaticCacheHeaders(manifest, '/app/public/boutique/build/dist/manifest.json', false);
    expect(manifest.headers['Cache-Control']).toBeUndefined();
  });

  test('une image versionnée reçoit aussi le cache long (pas seulement CSS/JS)', () => {
    const res = fakeRes();
    buildStaticCacheHeaders(res, '/app/public/images/hero.webp', true);
    expect(res.headers['Cache-Control']).toBe('public, max-age=31536000, immutable');
  });
});

describe('markVersionedRequest — lit req.query.v, jamais son contenu', () => {
  test('présence de ?v= (même vide) → hasVersionParam=true', () => {
    const res = { locals: {} };
    markVersionedRequest({ query: { v: '233' } }, res, () => {});
    expect(res.locals.hasVersionParam).toBe(true);
    markVersionedRequest({ query: { v: '' } }, res, () => {});
    expect(res.locals.hasVersionParam).toBe(true);
  });

  test('absence de ?v= → hasVersionParam=false', () => {
    const res = { locals: {} };
    let calledNext = false;
    markVersionedRequest({ query: {} }, res, () => { calledNext = true; });
    expect(res.locals.hasVersionParam).toBe(false);
    expect(calledNext).toBe(true);
  });
});

describe('Comportement HTTP réel (supertest, fichiers réels sur disque)', () => {
  function buildApp() {
    const app = express();
    app.use(markVersionedRequest);
    app.use(express.static(require('path').join(__dirname, 'fixtures', 'versioned-asset-cache'), {
      setHeaders: staticSetHeaders,
    }));
    return app;
  }

  test('CSS demandé avec ?v= : cache long immuable, contenu correct', async () => {
    const res = await request(buildApp()).get('/style.css?v=42');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  test('même CSS SANS ?v= : pas de cache long', async () => {
    const res = await request(buildApp()).get('/style.css');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).not.toMatch(/immutable/);
  });

  test('HTML avec ?v= reste quand même no-cache — jamais mis en cache long', async () => {
    const res = await request(buildApp()).get('/page.html?v=42');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache, no-store, must-revalidate');
  });
});

describe('back-office : une mise en ligne change toujours la version', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { versionDashboardAssets, dashboardHtml, serveDashboardHtml, BUILD_ID } = require('../../middleware/versioned-asset-cache');

  test('le numéro écrit à la main est remplacé ; la boutique et les liens extérieurs ne bougent pas', () => {
    const html = '<script src="/dashboards/v43/b5-boot.js?v=vieux"></script><link href="/dashboards/canonical/css/tokens.css" rel="stylesheet"><script src="/boutique/js/main.js?v=365"></script><script src="https://js.stripe.com/v3/"></script>';
    expect(versionDashboardAssets(html, 'abc')).toBe('<script src="/dashboards/v43/b5-boot.js?v=abc"></script><link href="/dashboards/canonical/css/tokens.css?v=abc" rel="stylesheet"><script src="/boutique/js/main.js?v=365"></script><script src="https://js.stripe.com/v3/"></script>');
  });
  test('une page demandée directement est versionnée et jamais gardée ; hors du dossier, rien', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'km-')); fs.mkdirSync(path.join(dir, 'dashboards', 'v43'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'dashboards', 'v43', 'x.html'), '<script src="/dashboards/v43/a.js?v=1"></script>'); fs.writeFileSync(path.join(dir, 'secret.html'), 'secret');
    const app = express().use(dashboardHtml(dir)).get('/admin', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dir, 'dashboards', 'v43', 'x.html')); }).use(serveDashboardHtml).use((_req, res) => res.status(404).end());
    const page = await request(app).get('/dashboards/v43/x.html');
    expect(page.text).toBe(`<script src="/dashboards/v43/a.js?v=${BUILD_ID}"></script>`); expect(page.headers['cache-control']).toBe('no-cache, no-store, must-revalidate');
    const route = await request(app).get('/admin'); expect(route.text).toBe(page.text); expect(route.headers['cache-control']).toBe('no-cache'); expect(route.headers['content-type']).toMatch(/text\/html/);
    for (const url of ['/dashboards/v43/absent.html', '/dashboards/..%2fsecret.html', '/secret.html']) expect((await request(app).get(url)).status).toBe(404);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  test('aucun numéro de version tenu à la main dans les chargements du back-office V44', () => {
    const dir = path.join(__dirname, '../../public/dashboards/v44/bridge');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) expect([file, /\.(?:js|css)\?v=/.test(fs.readFileSync(path.join(dir, file), 'utf8'))]).toEqual([file, false]);
  });
});
