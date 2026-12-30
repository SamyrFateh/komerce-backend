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
  let app, server;
  const settings = ['V44_FRONT', 'V43_FRONT', 'KOMERCE_ENV', 'RAILWAY_ENVIRONMENT_NAME', 'KOMERCE_LOCAL_V44', 'FRONTEND_URL', 'DATABASE_URL'];
  let previous;

  beforeEach(async () => {
    previous = Object.fromEntries(settings.map(key => [key, process.env[key]]));
    for (const key of settings) delete process.env[key];
    app = express();
    applySecurity(app);
    app.use(internalStaticGuard);
    app.use(express.static(join(root, 'public')));
    mountHtmlRoutes(app, root);
    server = require("node:http").createServer(app); await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,resolve);});
  });

  afterEach(async () => {
    if(server?.listening) await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
    for (const key of settings) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  test('serves the frozen bytes with only a curtain and a bridge under the staging flag', async () => {
    process.env.V44_FRONT = '1';
    process.env.KOMERCE_ENV = 'staging';
    process.env.RAILWAY_ENVIRONMENT_NAME = 'staging';
    const result = await request(server).get('/admin').expect(200).expect('X-Admin-Generation', 'v44-r0');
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
    await request(server).get('/dashboards/v44/bridge/r0.js').expect(200);
    await request(server).get('/dashboards/v44/bridge/hub.js').expect(200);
    await request(server).get('/dashboards/v44/bridge/mobile.js').expect(200);
    await request(server).get('/dashboards/v44/bridge/transaction-forms.css').expect(200).expect('Content-Type', /css/);
    await request(server).get('/dashboards/canonical/css/purchasing-workspace.css').expect(200);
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
    const result = await request(server).get(url).expect(302);
    expect(result.headers.location).toBe(target);
    await request(server).get('/admin').expect('X-Admin-Generation','v44-r0');
  });
  test('un atelier ouvert seul rejoint le menu commun ; le cadre et les liens de dossier gardent leur page', async () => {
    process.env.V44_FRONT='1';process.env.KOMERCE_ENV='staging';process.env.RAILWAY_ENVIRONMENT_NAME='staging';
    const open=url=>request(server).get(url).set('Sec-Fetch-Dest','document');
    for(const [url,page] of [['/admin/workspaces/pricing','eco'],['/admin/workspaces/catalog','catalog'],['/admin/workspaces/accounting','cash'],['/admin/finance','cash']])
      expect((await open(url).expect(302)).headers.location).toBe('/admin#page='+page);
    await request(server).get('/admin/workspaces/pricing').set('Sec-Fetch-Dest','iframe').expect('X-Admin-Generation','canonical');
    await open('/admin/workspaces/pricing?market=KM').expect('X-Admin-Generation','canonical');
  });
  test('explicit compatibility and deep contextual routes remain accessible', async () => {
    process.env.V44_FRONT='1';process.env.KOMERCE_ENV='staging';process.env.RAILWAY_ENVIRONMENT_NAME='staging';
    await request(server).get('/admin/commerce?canonical=1').expect('X-Admin-Generation','canonical');
    await request(server).get('/admin/orders/KABC123').expect('X-Admin-Generation','canonical');
    await request(server).get('/admin/pilotage?legacy=1').expect('X-Admin-Generation','legacy-1');
  });
  test.each([
    ['staging', 'staging', undefined],
    ['production', 'production', '1'],
    ['staging', 'production', '1'],
  ])('blocks V44 for application %s, deployment %s and flag %s', async (application, deployment, flag) => {
    if (flag) process.env.V44_FRONT = flag;
    process.env.KOMERCE_ENV = application;
    process.env.RAILWAY_ENVIRONMENT_NAME = deployment;
    const result = await request(server).get('/admin').expect(200);
    expect(result.headers['x-admin-generation']).toBe('canonical');
    await request(server).get('/dashboards/v44/bridge/r0.js').expect(404);
    await request(server).get('/dashboards/v44/bridge/hub.js').expect(404);
    await request(server).get('/dashboards/v44/bridge/mobile.js').expect(404);
    await request(server).get('/dashboards/v44/bridge/transaction-forms.css').expect(404);
  });
});

test("V44 local target isolation contract",()=>{const {v44Enabled}=require("../../bootstrap/v44-front");const base={V44_FRONT:"1",KOMERCE_ENV:"test",KOMERCE_LOCAL_V44:"1"};for(const [port,db] of [[3917,"komerce_m06_test"],[3918,"komerce_p16_test"]]){const e={...base,FRONTEND_URL:"http://127.0.0.1:"+port,DATABASE_URL:"postgresql://localhost@127.0.0.1:5433/"+db};expect(v44Enabled(e)).toBe(true);for(const patch of [{DATABASE_URL:e.DATABASE_URL.replace(db,db==="komerce_m06_test"?"komerce_p16_test":"komerce_m06_test")},{DATABASE_URL:e.DATABASE_URL.replace(":5433",":5432")},{DATABASE_URL:e.DATABASE_URL.replace("@127.0.0.1","@example.invalid")},{RAILWAY_ENVIRONMENT_NAME:"staging"},{KOMERCE_ENV:"production"},{KOMERCE_LOCAL_V44:"0"},{V44_FRONT:"0"},{DATABASE_URL:"invalid"},{FRONTEND_URL:"http://127.0.0.1:3919"}])expect(v44Enabled({...e,...patch})).toBe(false);}
});

test('la déconnexion ferme la session serveur avant de quitter le poste', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  const logout = source.slice(source.indexOf('function mountLogout'), source.indexOf('async function connectSession'));
  expect(logout).toMatch(/fetch\('\/api\/auth\/logout', \{ method: 'POST'/);
  expect(logout.indexOf('!response.ok')).toBeLessThan(logout.indexOf("location.replace('/login.html')"));
});
