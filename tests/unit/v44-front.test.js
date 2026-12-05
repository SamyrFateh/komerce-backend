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
const { internalStaticGuard } = require('../../middleware/internal-static-guard');

const root = join(__dirname, '../..');
const frozen = readFileSync(join(root, 'docs/recette/v44/Komerce_V44_maquette.html'));
const bridge = '<script src="/dashboards/v44/bridge/r0.js"></script>';

describe('V44 staging entry', () => {
  let app;
  const settings = ['V44_FRONT', 'V43_FRONT', 'KOMERCE_ENV', 'RAILWAY_ENVIRONMENT_NAME'];
  let previous;

  beforeEach(() => {
    previous = Object.fromEntries(settings.map(key => [key, process.env[key]]));
    for (const key of settings) delete process.env[key];
    app = express();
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

  test('serves exactly the frozen bytes plus one bridge tag under the staging flag', async () => {
    process.env.V44_FRONT = '1';
    process.env.KOMERCE_ENV = 'staging';
    process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
    const result = await request(app).get('/admin').expect(200).expect('X-Admin-Generation', 'v44-r0');
    expect(result.headers['content-security-policy']).toContain("script-src 'self'; script-src-attr 'none'; frame-src 'none'");
    expect(result.headers['cache-control']).toBe('private, no-store');
    const bytes = Buffer.from(result.text);
    const tag = Buffer.from(bridge);
    const index = bytes.indexOf(tag);
    expect(index).toBeGreaterThan(0);
    expect(bytes.indexOf(tag, index + tag.length)).toBe(-1);
    const recovered = Buffer.concat([bytes.subarray(0, index), bytes.subarray(index + tag.length)]);
    expect(recovered.equals(frozen)).toBe(true);
    expect(createHash('sha256').update(recovered).digest('hex')).toBe('ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc');
    await request(app).get('/dashboards/v44/bridge/r0.js').expect(200);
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
  });
});
