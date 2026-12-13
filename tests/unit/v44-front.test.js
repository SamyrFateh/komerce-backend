/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Staging gate and byte-exact delivery for the frozen V44 mockup.
 */
'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const express = require('express');
const request = require('supertest');
const { mountHtmlRoutes } = require('../../bootstrap/html-routes');
const { applySecurity } = require('../../bootstrap/security');
const { internalStaticGuard } = require('../../middleware/internal-static-guard');

const root = join(__dirname, '../..');
const frozen = readFileSync(join(root, 'docs/recette/v44/Komerce_V44_maquette.html'));
const injections = [
  '<style id="v44-r0-curtain">body{visibility:hidden!important}</style>',
  '<script src="/dashboards/v44/bridge/r0.js"></script>',
];

describe('V44 staging entry', () => {
  let app;
  const settings = ['V44_FRONT', 'V43_FRONT', 'KOMERCE_ENV', 'RAILWAY_ENVIRONMENT_NAME'];
  let previous;

  beforeEach(() => {
    previous = Object.fromEntries(settings.map(key => [key, process.env[key]]));
    for (const key of settings) delete process.env[key];
    app = express();
    applySecurity(app);
    app.use(internalStaticGuard);
    app.use(express.static(join(root, 'public')));
    mountHtmlRoutes(app, root);
  });

  afterEach(() => {
    for (const key of settings) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  test('serves the frozen bytes with only a curtain and a bridge under the staging flag', async () => {
    process.env.V44_FRONT = '1';
    process.env.KOMERCE_ENV = 'staging';
    process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
    const result = await request(app).get('/admin').expect(200).expect('X-Admin-Generation', 'v44-r0');
    const policy = result.headers['content-security-policy'];
    expect(policy).toContain("script-src 'self' 'sha256-");
    expect(policy).toContain("script-src-attr 'unsafe-hashes' 'sha256-");
    expect(policy).toContain("frame-src 'self'");
    expect(policy).toMatch(/style-src[^;]*https:\/\/fonts\.googleapis\.com/);
    expect(policy).toMatch(/font-src[^;]*https:\/\/fonts\.gstatic\.com/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    const scriptHash = value => 'sha256-' + createHash('sha256').update(value).digest('base64');
    const html = frozen.toString('utf8');
    const sources = [html, ...[...html.matchAll(/const integrated(?:Hub|Eco)Html="([^"]+)"/g)]
      .map(match => Buffer.from(match[1], 'base64').toString('utf8'))];
    expect(sources).toHaveLength(3);
    for (const source of sources) {
      const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
      expect(policy).toContain(scriptHash(script));
    }
    expect(policy).toContain(scriptHash("kmOpenDomain('operations')"));
    expect(policy).toContain(scriptHash("changePage('hub')"));
    expect(policy).toContain(scriptHash("slTab('sources')"));
    expect(result.headers['cache-control']).toBe('private, no-store');
    let recovered = Buffer.from(result.text);
    for (const insertion of injections) {
      const tag = Buffer.from(insertion);
      const index = recovered.indexOf(tag);
      expect(index).toBeGreaterThan(0);
      expect(recovered.indexOf(tag, index + tag.length)).toBe(-1);
      recovered = Buffer.concat([recovered.subarray(0, index), recovered.subarray(index + tag.length)]);
    }
    expect(recovered.equals(frozen)).toBe(true);
    expect(createHash('sha256').update(recovered).digest('hex')).toBe('ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc');
    await request(app).get('/dashboards/v44/bridge/r0.js').expect(200);
    await request(app).get('/dashboards/v44/bridge/hub.js').expect(200);
    await request(app).get('/dashboards/v44/bridge/mobile.js').expect(200);
    await request(app).get('/dashboards/v44/bridge/transaction-forms.css').expect(200).expect('Content-Type', /css/);
    await request(app).get('/dashboards/canonical/css/purchasing-workspace.css').expect(200);
  });

  test.each([
    ['/admin/pilotage?period=30', '/admin#page=pilot&period=30'],
    ['/admin/commerce?period=30&market=CM', '/admin#page=commerce&market=CM&period=30'],
    ['/admin/commerce?period=7&market=CG', '/admin#page=commerce&market=CG&period=7'],
    ['/admin/orders?market=KM', '/admin#page=orders&market=KM'],
    ['/admin/operations', '/admin#page=ops'],
    ['/admin/clients', '/admin#page=clients'],
    ['/admin/action-center', '/admin#page=action'],
  ])('converges %s to the V44 shell without losing allowed entry context', async (url, target) => {
    process.env.V44_FRONT = '1';
    process.env.KOMERCE_ENV = 'staging';
    process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
    const result = await request(app).get(url).expect(302);
    expect(result.headers.location).toBe(target);
    await request(app).get('/admin').expect('X-Admin-Generation','v44-r0');
  });
  test('explicit compatibility and deep contextual routes remain accessible', async () => {
    process.env.V44_FRONT='1';process.env.KOMERCE_ENV='staging';process.env.RAILWAY_ENVIRONMENT_NAME='staging';
    await request(app).get('/admin/commerce?canonical=1').expect('X-Admin-Generation','canonical');
    await request(app).get('/admin/orders/KABC123').expect('X-Admin-Generation','canonical');
    await request(app).get('/admin/pilotage?legacy=1').expect('X-Admin-Generation','legacy-1');
  });
  test.each([
    ['staging', 'staging', undefined],
    ['production', 'production', '1'],
    ['staging', 'production', '1'],
  ])('blocks V44 for application %s, deployment %s and flag %s', async (application, deployment, flag) => {
    if (flag) process.env.V44_FRONT = flag;
    process.env.KOMERCE_ENV = application;
    process.env.RAILWAY_ENVIRONMENT_NAME = deployment;
    const result = await request(app).get('/admin').expect(200);
    expect(result.headers['x-admin-generation']).toBe('canonical');
    await request(app).get('/dashboards/v44/bridge/r0.js').expect(404);
    await request(app).get('/dashboards/v44/bridge/hub.js').expect(404);
    await request(app).get('/dashboards/v44/bridge/mobile.js').expect(404);
    await request(app).get('/dashboards/v44/bridge/transaction-forms.css').expect(404);
  });
});
