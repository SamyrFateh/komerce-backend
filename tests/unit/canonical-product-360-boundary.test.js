'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const fs = require('fs');
const path = require('path');

jest.mock('../../utils/logger', () => ({
  child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }),
}));

const { mountHtmlRoutes } = require('../../bootstrap/html-routes');
const product360Contract = require('../../public/dashboards/canonical/js/product-360.js');

const ROOT = path.join(__dirname, '..', '..');
const CANONICAL = path.join(ROOT, 'public', 'dashboards', 'canonical');

function fakeApp() {
  const routes = {};
  return {
    get: jest.fn((routePath, handler) => { routes[routePath] = handler; }),
    _routes: routes,
  };
}

function fakeRes() {
  return {
    headersSent: false,
    setHeader: jest.fn(),
    sendFile: jest.fn(),
    redirect: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
    json: jest.fn(),
  };
}

test('Product 360 et l’index produits convergent définitivement vers Canonical', () => {
  const app = fakeApp();
  mountHtmlRoutes(app, ROOT);
  const detailRes = fakeRes();
  const listRes = fakeRes();

  expect(app._routes['/admin/products/:productRef']).toBeDefined();
  app._routes['/admin/products/:productRef']({ params: { productRef: 'KPR-000123' } }, detailRes);
  expect(detailRes.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'canonical');
  expect(detailRes.sendFile).toHaveBeenCalledWith(path.join(CANONICAL, 'index.html'), expect.any(Function));

  expect(app._routes['/admin/products']).toBeDefined();
  app._routes['/admin/products']({ query: {} }, listRes);
  expect(listRes.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/catalog');

  const legacyRes = fakeRes();
  app._routes['/admin/products']({ query: { legacy: '1' } }, legacyRes);
  expect(legacyRes.redirect).toHaveBeenCalledWith(302, '/admin/workspaces/catalog');
  expect(legacyRes.sendFile).not.toHaveBeenCalled();
});

test('le runtime charge Product 360 sans dépendance ProductsView ni endpoint CRUD legacy', () => {
  const index = fs.readFileSync(path.join(CANONICAL, 'index.html'), 'utf8');
  const product360 = fs.readFileSync(path.join(CANONICAL, 'js', 'product-360.js'), 'utf8');

  expect(index).toContain('/dashboards/canonical/js/product-360.js');
  expect(product360).not.toMatch(/\/dashboards\/admin(?:-legacy)?\//);
  expect(product360).not.toMatch(/\b(?:ProductsView|SourcingView|PricingView)\b/);
  expect(product360).not.toMatch(/\/api\/products\/[^'"`]*\{?/);
  expect(product360).toContain('/api/admin/entities/products/');
});

test('Product 360 navigue par product_ref et jamais par UUID technique', () => {
  const source = fs.readFileSync(path.join(CANONICAL, 'js', 'product-360.js'), 'utf8');

  expect(product360Contract.productRefFromPath('/admin/products/KPR-000123')).toBe('KPR-000123');
  expect(product360Contract.productRefFromPath('/admin/products/11111111-1111-4111-8111-111111111111'))
    .toBe('11111111-1111-4111-8111-111111111111');
  // Le parser ne décide pas de la validité métier : l'API refuse l'UUID via
  // normalizeProductRef. Le navigateur, lui, ne construit jamais de product_id.
  expect(source).toContain('product_ref');
  expect(source).not.toContain('product_id=');
  expect(source).not.toContain('/admin/products/${product.id}');
  expect(product360Contract.ENDPOINT_PREFIX).toBe('/api/admin/entities/products/');
});

test('Livraison France : la décision se prend sur la fiche produit, pour le central seulement', () => {
  const page = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/js/product-360.js'), 'utf8');
  const index = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/index.html'), 'utf8');
  expect(page).toContain("central.visibility === 'global' && globalThis.KomerceCatalogFrance");
  expect(index.indexOf('catalog-france.js')).toBeLessThan(index.indexOf('product-360.js'));
});
