'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

let mockAllowedMarkets = new Set(['market-cm-id']);
let mockGlobalAllowed = false;
let mockRole = 'admin';

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = { id: 'user-1', role: mockRole }; next(); },
  requireRole: roles => (req, res, next) => roles.includes(req.user.role)
    ? next()
    : res.status(403).json({ code: 'role_forbidden' }),
}));

jest.mock('../../middleware/require-market-delegated-role', () => ({
  attachMarketDelegatedRoleFor: () => (req, res, next) => next(),
}));

jest.mock('../../middleware/require-market-delegated-capability', () => ({
  attachAuthorizedMarketsForCapability: capability => (req, res, next) => {
    if (!mockAllowedMarkets.size) {
      return res.status(403).json({ code: 'MARKET_CAPABILITY_REQUIRED', error: `${capability} required` });
    }
    req.authorizedMarkets = new Set(mockAllowedMarkets);
    return next();
  },
}));

jest.mock('../../middleware/require-dashboard-global-authority', () => ({
  hasDashboardGlobalAuthority: jest.fn(async () => mockGlobalAllowed),
}));

const mockListCostMarkets = jest.fn();
jest.mock('../../services/market-delegation-service', () => ({
  listAuthorizedMarketsForCapability: (...args) => mockListCostMarkets(...args),
}));

const mockUnitQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockUnitQuery(...args) }));

const mockResolveOrder = jest.fn();
const mockLoadOrder360 = jest.fn();
jest.mock('../../services/order-360', () => ({
  resolveOrder: (...args) => mockResolveOrder(...args),
  loadOrder360: (...args) => mockLoadOrder360(...args),
}));

const mockProjectUpstream = jest.fn();
jest.mock('../../services/golden-upstream-evidence', () => ({
  projectUpstreamEvidence: (...args) => mockProjectUpstream(...args),
}));

jest.mock('../../utils/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() };
  return {
    child: () => logger,
    forModule: () => logger,
  };
});

const express = require('express');
const request = require('supertest');
const router = require('../../routes/admin-order-360');

function app() {
  const instance = express();
  instance.use('/api/admin/entities', router);
  return instance;
}

function resolvedOrder(marketId = 'market-cm-id', code = 'CM') {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    reference: 'CMD-CM-001',
    market_id: marketId,
    market_code: code,
    status: 'confirmed',
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAllowedMarkets = new Set(['market-cm-id']);
  mockGlobalAllowed = false;
  mockRole = 'admin';
  mockListCostMarkets.mockResolvedValue([]);
  mockUnitQuery.mockResolvedValue({ rows: [] });
  mockResolveOrder.mockResolvedValue({ invalid: false, order: resolvedOrder() });
  mockLoadOrder360.mockResolvedValue({
    order: { reference: 'CMD-CM-001', market: { code: 'CM' } },
    summary: { parcels: 1 },
  });
});

test('A1 : admin sans grant lit tous les achats et coûts', async () => {
  const res = await request(app()).get('/api/admin/entities/orders/CMD-CM-001');

  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(mockResolveOrder).toHaveBeenCalledWith('CMD-CM-001');
  expect(mockLoadOrder360).toHaveBeenCalledWith(expect.objectContaining({ market_id: 'market-cm-id' }), { includePurchasing: true, includeCosts: true });
  expect(JSON.stringify(res.body)).not.toContain('market-cm-id');
});

test('market_operator garde Order 360 avec un suivi Achats limité et en lecture seule', async () => {
  mockRole = 'market_operator';

  const res = await request(app()).get('/api/admin/entities/orders/CMD-CM-001');

  expect(res.status).toBe(200);
  expect(mockLoadOrder360).toHaveBeenCalledWith(
    expect.objectContaining({ market_id: 'market-cm-id' }),
    { includePurchasing: 'market', includeCosts: false }
  );
});

describe('section Coûts & écarts : finance.read exigé (fail-closed)', () => {
  const costsFlag = () => mockLoadOrder360.mock.calls[0][1].includeCosts;

  test('autorité globale : section incluse sans interroger les délégations', async () => {
    mockGlobalAllowed = true;
    const res = await request(app()).get('/api/admin/entities/orders/CMD-CM-001');
    expect(res.status).toBe(200);
    expect(costsFlag()).toBe(true);
    expect(mockListCostMarkets).not.toHaveBeenCalled();
  });

  test('market_operator avec finance.read sur le marché de la commande : section incluse', async () => {
    mockRole = 'market_operator';
    mockListCostMarkets.mockResolvedValue([{ market_id: 'market-cm-id' }]);
    await request(app()).get('/api/admin/entities/orders/CMD-CM-001');
    expect(mockListCostMarkets).toHaveBeenCalledWith(expect.anything(), { userId: 'user-1', requiredCapability: 'finance.read' });
    expect(costsFlag()).toBe(true);
  });

  test('market_operator sans finance.read, ou finance.read sur un autre marché : section absente', async () => {
    mockRole = 'market_operator';
    mockListCostMarkets.mockResolvedValue([]);
    await request(app()).get('/api/admin/entities/orders/CMD-CM-001');
    expect(costsFlag()).toBe(false);
    jest.clearAllMocks();
    mockResolveOrder.mockResolvedValue({ invalid: false, order: resolvedOrder() });
    mockLoadOrder360.mockResolvedValue({ order: {}, summary: {} });
    mockListCostMarkets.mockResolvedValue([{ market_id: 'market-cg-id' }]);
    await request(app()).get('/api/admin/entities/orders/CMD-CM-001');
    expect(costsFlag()).toBe(false);
  });

  test('erreur de résolution des délégations : section retirée, lecture de la commande conservée', async () => {
    mockRole = 'market_operator';
    mockListCostMarkets.mockRejectedValue(new Error('db down'));
    const res = await request(app()).get('/api/admin/entities/orders/CMD-CM-001');
    expect(res.status).toBe(200);
    expect(costsFlag()).toBe(false);
  });
});

test('operations.read CM ne permet pas de lire une commande CG', async () => {
  mockRole = 'market_operator';
  mockResolveOrder.mockResolvedValue({ invalid: false, order: resolvedOrder('market-cg-id', 'CG') });

  const res = await request(app()).get('/api/admin/entities/orders/CMD-CG-001');

  expect(res.status).toBe(403);
  expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
  expect(mockLoadOrder360).not.toHaveBeenCalled();
});

test('autorité globale explicite peut investiguer un autre marché', async () => {
  mockResolveOrder.mockResolvedValue({ invalid: false, order: resolvedOrder('market-cg-id', 'CG') });
  mockGlobalAllowed = true;

  const res = await request(app()).get('/api/admin/entities/orders/CMD-CG-001');

  expect(res.status).toBe(200);
  expect(mockLoadOrder360).toHaveBeenCalled();
});

test('référence invalide et commande absente sont arrêtées avant les facettes', async () => {
  mockResolveOrder.mockResolvedValueOnce({ invalid: true, order: null });
  let res = await request(app()).get('/api/admin/entities/orders/%24%24bad');
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('invalid_order_reference');

  mockResolveOrder.mockResolvedValueOnce({ invalid: false, order: null });
  res = await request(app()).get('/api/admin/entities/orders/CMD-404');
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('order_not_found');
  expect(mockLoadOrder360).not.toHaveBeenCalled();
});

test('commande sans marché est fail-closed pour un opérateur pays', async () => {
  mockRole = 'market_operator';
  mockResolveOrder.mockResolvedValue({ invalid: false, order: resolvedOrder(null, null) });

  const res = await request(app()).get('/api/admin/entities/orders/CMD-OLD-001');

  expect(res.status).toBe(403);
  expect(res.body.code).toBe('order_market_unresolved');
  expect(mockLoadOrder360).not.toHaveBeenCalled();
});


describe('Golden evidence route contract', () => {
  test('route source keeps Golden evidence behind admin auth and Golden reference guard', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '../../routes/admin-order-360.js'), 'utf8');
    expect(source).toContain("'/orders/:orderReference/golden-evidence'");
    expect(source).toContain("attachMarketDelegatedRoleFor(['admin'])");
    expect(source).toContain("requireRole(['admin'])");
    expect(source).toContain("/^K-GOLDEN-/i");
    expect(source).toContain('projectGoldenEvidence(db, req.order360Order)');
  });
});


describe('Golden mutation routes retired', () => {
  test('synthetic creation and advance are not registered in application routes', async () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '../../routes/admin-order-360.js'), 'utf8');
    expect(source).not.toContain("'/orders/:orderReference/golden-advance'");
    expect(source).not.toContain("'/golden-create'");
    expect(source).not.toContain('advanceGoldenJourney(');
    expect(source).not.toContain('createGoldenJourney(');
    expect(source).not.toContain("require('../tests/helpers/goldenJourney')");
    expect(source).not.toContain("require('../tests/helpers/goldenJourneySetup')");

    const advanced = await request(app()).post('/api/admin/entities/orders/K-GOLDEN-1/golden-advance');
    const created = await request(app()).post('/api/admin/entities/golden-create');
    expect(advanced.status).toBe(404);
    expect(created.status).toBe(404);
  });
});

describe('Golden upstream route', () => {
  const PID = '11111111-1111-4111-8111-111111111111';

  test('sans autorité dashboard globale → 403 fail-closed, aucune lecture', async () => {
    mockGlobalAllowed = false;
    const res = await request(app()).get(`/api/admin/entities/golden-upstream?product_id=${PID}&market=KM`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('golden_upstream_global_authority_required');
    expect(mockProjectUpstream).not.toHaveBeenCalled();
  });

  test('autorité globale → projection read-only, no-store, paramètres transmis tels quels', async () => {
    mockGlobalAllowed = true;
    mockProjectUpstream.mockResolvedValue({ stage: 'NON DÉMARRÉ', gates: [], certification: 'NON CERTIFIÉE' });
    const res = await request(app()).get(`/api/admin/entities/golden-upstream?product_id=${PID}&market=KM&order_reference=K-GOLDEN-1`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.certification).toBe('NON CERTIFIÉE');
    expect(mockProjectUpstream).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ productId: PID, marketCode: 'KM', orderReference: 'K-GOLDEN-1' }));
  });

  test('export du dossier (?download=1) : pièce jointe nommée par l’empreinte, même projection', async () => {
    mockGlobalAllowed = true;
    mockProjectUpstream.mockResolvedValue({ stage: 'PREUVE MANQUANTE', gates: [], certification: 'NON CERTIFIÉE', dossier: { sha256: 'a'.repeat(64), complete: false } });
    const attached = await request(app()).get(`/api/admin/entities/golden-upstream?product_id=${PID}&market=KM&download=1`);
    expect(attached.status).toBe(200);
    expect(attached.headers['content-disposition']).toBe(`attachment; filename="golden-dossier-${'a'.repeat(12)}.json"`);
    expect(attached.body.dossier.complete).toBe(false);
    const inline = await request(app()).get(`/api/admin/entities/golden-upstream?product_id=${PID}&market=KM`);
    expect(inline.headers['content-disposition']).toBeUndefined();
  });
});

test('la corrélation checkout refuse un marché ou des en-têtes invalides sans servir un dossier', async()=>{
 const response=await require('supertest')(app()).get('/api/admin/entities/checkout-observation/ALL');
 expect([400,401,403]).toContain(response.status);
 expect(response.body.order).toBeUndefined();
});

describe('V2 Order 360 reference resolution', () => {
  const parent = 'KM-MO01-B7Q4X00';
  beforeEach(() => {
    mockResolveOrder.mockResolvedValue({invalid:false,order:{...resolvedOrder(),reference:parent}});
    mockUnitQuery.mockResolvedValue({rows:[{ordinal:2}]});
  });
  test('full unit reference resolves to the parent after verifying the ordinal', async () => {
    const res = await request(app()).get('/api/admin/entities/orders/KM-MO01-B7Q4X02');
    expect(res.status).toBe(200);
    expect(mockResolveOrder).toHaveBeenCalledWith(parent);
    expect(mockUnitQuery.mock.calls[0][1]).toEqual([resolvedOrder().id,2]);
    expect(res.body.matched_article).toEqual({article_reference:'KM-MO01-B7Q4X02',article_short_reference:'B7Q4X02'});
  });
  test('short reference requires both explicit context dimensions before expansion', async () => {
    let res = await request(app()).get('/api/admin/entities/orders/B7Q4X02?market_code=KM');
    expect(res.status).toBe(400);
    expect(mockResolveOrder).not.toHaveBeenCalled();
    res = await request(app()).get('/api/admin/entities/orders/B7Q4X02?market_code=KM&relay_code=MO01');
    expect(res.status).toBe(200);
    expect(mockResolveOrder).toHaveBeenCalledWith(parent);
  });
  test('unscoped short string retains historical exact lookup', async () => {
    await request(app()).get('/api/admin/entities/orders/B7Q4X02');
    expect(mockResolveOrder).toHaveBeenCalledWith('B7Q4X02');
    expect(mockUnitQuery).not.toHaveBeenCalled();
  });
  test('unauthorized market never queries unit membership', async () => {
    mockRole = 'market_operator';
    mockAllowedMarkets = new Set(['other-market']);
    const res = await request(app()).get('/api/admin/entities/orders/KM-MO01-B7Q4X02');
    expect(res.status).toBe(403);
    expect(mockUnitQuery).not.toHaveBeenCalled();
    expect(mockLoadOrder360).not.toHaveBeenCalled();
  });
  test('unissued ordinal never resolves an article from its syntax alone', async () => {
    mockUnitQuery.mockResolvedValue({rows:[]});
    const res = await request(app()).get('/api/admin/entities/orders/KM-MO01-B7Q4X99');
    expect(res.status).toBe(404);
    expect(mockLoadOrder360).not.toHaveBeenCalled();
  });
});
