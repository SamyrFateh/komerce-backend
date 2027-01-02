'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const source = fs.readFileSync(path.join(ROOT, 'routes', 'admin-market-control-plane.js'), 'utf8');
const bootstrap = fs.readFileSync(path.join(ROOT, 'bootstrap', 'api-routes.js'), 'utf8');

describe('admin market control plane — lecture centrale + provisioning', () => {
  test('les deux routes exigent authenticate + rôle admin déclaré', () => {
    expect(source).toMatch(/const centralAdmin = \[authenticate, requireRole\(\['admin'\]\), checkManagementActor\]/);
    expect(source).toMatch(/router\.get\('\/', \.\.\.centralAdmin/);
    expect(source).toMatch(/router\.get\('\/:marketCode\/control-plane', \.\.\.centralAdmin/);
  });

  test('provisioning central et seule nouvelle écriture tarifaire PUT admin explicitement auditée', () => {
    expect(source).toMatch(/router\.post\('\/', \.\.\.centralAdmin/);
    expect(source).toMatch(/provisionMarket/);
    const nonPostMutations = source.match(/router\.(?:put|patch|delete)\('[^']+'/g) || [];
    expect(nonPostMutations).toEqual([
      "router.put('/:marketCode/storefront'",
      "router.put('/:marketCode/team-mode'",
      "router.put('/:marketCode/transport-sale-rates/:rateKey'"
    ]);
    expect(source).toMatch(/router\.put\('\/:marketCode\/transport-sale-rates\/:rateKey', \.\.\.centralAdmin/);
    expect(source).toContain('withTransaction(client => transportSale.setSaleRate(client, {');
    expect(source).toContain("router.put('/:marketCode/storefront', ...centralAdmin");
    expect(source).toContain('await delegation.audit(client, {');
    expect(source).toContain('await updateMarketStorefront(client, {');
  });

  test('la liste répond { markets } et la vue répond le résultat du service tel quel', () => {
    expect(source).toContain('res.json({ markets: await controlPlane.listMarkets(db) })');
    expect(source).toContain('res.json(await controlPlane.getControlPlane(db, req.params.marketCode))');
  });

  test('la vue d’autorité centrale est admin, en lecture seule, déclarée avant la route paramétrée', () => {
    expect(source).toMatch(/router\.get\('\/central-authority', \.\.\.centralAdmin/);
    expect(source).toContain('res.json({ ...(await centralAuthority.overview(db)), payment_options: paymentOptions(), currency_options: Object.entries(MINOR_UNITS)');
    expect(source).toContain("const { paymentOptions } = require('../services/market-payment-provider-config-service')");
    expect(source.indexOf("'/central-authority'")).toBeLessThan(source.indexOf("'/:marketCode/control-plane'"));
  });

  test('la route ne porte aucun SQL métier direct', () => {
    expect(source).not.toMatch(/db\.query/);
    expect(source).toMatch(/getClient/);
  });

  test('montée exactement une fois sur /api/admin/markets', () => {
    expect(bootstrap).toMatch(/const adminMarketControlPlaneRouter = require\('\.\.\/routes\/admin-market-control-plane'\)/);
    expect(bootstrap.match(/app\.use\('\/api\/admin\/markets', adminMarketControlPlaneRouter\)/g) || []).toHaveLength(1);
  });
});


describe('attestation centrale de livrabilité', () => {
  test('deux mutations admin déclarées, sans SQL direct dans la route, via le service propriétaire', () => {
    expect(source).toMatch(/router\.post\('\/:marketCode\/delivery-attestations', \.\.\.centralAdmin/);
    expect(source).toMatch(/router\.post\('\/:marketCode\/delivery-attestations\/:attestationId\/revoke', \.\.\.centralAdmin/);
    expect(source).toMatch(/deliveryProof\.attestDelivery/);
    expect(source).toMatch(/deliveryProof\.revokeDeliveryAttestation/);
    expect(source).not.toMatch(/db\.query/);
  });
});

describe('historical market reprovision route', () => {
  test('exposes one guarded central reprovision mutation', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'admin-market-control-plane.js'), 'utf8');
    expect(source).toMatch(/router\.post\('\/:marketCode\/reprovision'/);
    expect(source).toMatch(/\.\.\.centralAdmin/);
    expect(source).toMatch(/reprovisionMarket/);
  });
});

test('timezone completion is central, transactional and invokes the canonical writer orchestration',()=>{
  expect(source).toContain("router.post('/:marketCode/reprovision', ...centralAdmin");
  expect(source).not.toContain("router.post('/:marketCode/preparation/timezone'");
  expect(source).toContain("body.operation !== 'complete_timezone'");
  expect(source).toContain("Object.keys(body).some(key=>!['operation','business_timezone'].includes(key))");
  expect(source).toContain("withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'timezone',body.business_timezone),()=>completeMarketTimezone(client,");
});

test('remplacement explicite admin, distinct du cycle de vie du mandat',()=>{expect(source).toContain("router.post('/:marketCode/assignment/replace-lead', ...centralAdmin");expect(source).toContain('withTransaction(client=>replaceOperatingLead(client,');expect(source).toContain("expectedActor:req.get('X-Delegation-Actor')");});
