'use strict';

/** @test-kind unit @test-runner jest @test-requires none */
let mockRole = 'market_operator';
let mockAuthorized = new Set(['market-cm']);
let mockCentralPricing = false;
let mockScopeRole = 'manager';

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = { id: 'partner-1', role: mockRole }; next(); },
  requireRole: roles => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ code: 'role_forbidden' }),
}));

jest.mock('../../middleware/require-pricing-global-authority', () => ({
  hasPricingGlobalAuthority: jest.fn(async () => mockCentralPricing),
  requirePricingGlobalAuthority: (req, res, next) => mockCentralPricing ? next() : res.status(403).json({ code: 'pricing_global_access_denied' }),
}));

// Les 10 endpoints d'écriture de l'atelier prix sont désormais gardés par
// requireMarketDelegatedCapability (MARKET-DELEGATION-P0B, Gap 1) au lieu du
// rôle projeté market_operator + requireMarketScopeRole('manager'). On simule
// donc directement resolveAuthorization/audit du service de délégation plutôt
// que de continuer à piloter l'autorisation via mockScopeRole côté scope —
// c'est exactement le point du fix : la capability est la seule autorité.
// mockGrantedCapabilities permet de prouver que c'est la capability, et non
// le rôle, qui décide (cas ajout/retrait sans changement de rôle) : par
// défaut un manager a tout, un viewer n'a rien, mais un test peut retirer une
// capability précise à un manager sans toucher mockScopeRole.
let mockGrantedCapabilities = null; // null = déduit de mockScopeRole (comportement par défaut)
const mockAllPricingCapabilities = new Set([
  'pricing.decide', 'pricing.activate', 'catalog.expose', 'pricing.policy.set',
  'pricing.cost_component.update', 'pricing.cost_component.reset',
  'market.observation.record', 'structure.event.record',
]);

// LOT B (audit pricing.read/pricing.simulate) : fait produit réel — la
// lecture du workspace et la simulation sont ouvertes à TOUT membre du
// marché (viewer comme manager), contrairement aux mutations qui restent
// manager-only. mockPricingReadGranted permet un test négatif de révocation
// indépendant de mockScopeRole (retrait de la capability sans changement de
// rôle), preuve que c'est bien la capability qui fait autorité.
let mockPricingReadGranted = true;
const mockReadCapabilities = new Set(['pricing.read', 'pricing.simulate']);

jest.mock('../../services/market-delegation-service', () => ({
  resolveAuthorization: jest.fn(async (_executor, { marketCode, requiredCapability }) => {
    const marketId = marketCode === 'CM' ? 'market-cm' : 'market-cg';
    if (!mockAuthorized.has(marketId)) {
      const error = new Error('Aucune membership active sur ce Market ID.');
      error.code = 'MARKET_MEMBERSHIP_REQUIRED';
      error.status = 403;
      throw error;
    }

    const granted = new Set();
    if (mockPricingReadGranted) {
      for (const capability of mockReadCapabilities) granted.add(capability);
    }
    const management = mockGrantedCapabilities
      || (mockScopeRole === 'manager' ? mockAllPricingCapabilities : new Set());
    for (const capability of management) granted.add(capability);

    if (!granted.has(requiredCapability)) {
      const error = new Error(`Capability ${requiredCapability} requise.`);
      error.code = 'MARKET_CAPABILITY_REQUIRED';
      error.status = 403;
      throw error;
    }
    return {
      market_id: marketId,
      market_code: marketCode,
      assignment_id: 'assignment-1',
      membership_id: 'membership-1',
      capabilities: [...granted],
    };
  }),
  audit: jest.fn(async () => {}),
}));

jest.mock('../../db', () => ({ query: jest.fn() }));
const db = require('../../db');

const marketProjection = {
  scope: { mode: 'market_pricing', market_code: 'CM' },
  summary: {},
  cost_components: [],
  capabilities: {
    cost_overrides: true,
    reset_to_global: true,
    create_components: false,
    product_price_mutation: false,
    strategy_mutation: false,
  },
};
const mockWorkspace = {
  PricingWorkspaceError: class PricingWorkspaceError extends Error {},
  buildMarketWorkspace: jest.fn(async () => marketProjection),
  updateMarketCostComponent: jest.fn(async () => ({ key: 'freight', default_value: 1250 })),
  toggleMarketCostComponent: jest.fn(async () => ({ key: 'freight', is_active: false })),
  resetMarketCostComponent: jest.fn(async () => ({ key: 'freight', inherited: true })),
  buildWorkspace: jest.fn(), simulate: jest.fn(), simulateImpact: jest.fn(), flow: jest.fn(), applyPrice: jest.fn(), getStrategy: jest.fn(),
  applyStrategy: jest.fn(), addCompetitor: jest.fn(), deactivateCompetitor: jest.fn(), createCostComponent: jest.fn(),
  updateCostComponent: jest.fn(), toggleCostComponent: jest.fn(),
};
jest.mock('../../services/pricing-workspace', () => mockWorkspace);

const mockDecisionPolicy = {
  evaluateMarketDecision: jest.fn(async () => ({
    market_id: 'market-cm',
    decision_status: 'NOT_DECISIONAL',
    authorization: 'DENY_NEW_UNDER_CDR_POSITION',
    reason: 'MARKET_DECISION_POLICY_REQUIRED',
  })),
  isValidCalendarMonth: jest.fn((value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || '').trim())),
  listMarketDecisionPolicyHistory: jest.fn(async () => []),
  previewMarketDecisionPolicy: jest.fn(async () => ({ read_only: true, persisted: false })),
  recordMarketDecisionPolicy: jest.fn(async () => ({
    version: 'CM-V1', window_days: 30, maturity_threshold: 0.9, coverage_threshold: 1, max_disposition_ratio: 0.05,
  })),
};
jest.mock('../../services/pricing-market-decision-policy', () => mockDecisionPolicy);

const mockCorridor = {
  buildMarketCorridor: jest.fn(async ({ market, productRef }) => ({ market: { code: market.code }, product: { product_ref: productRef }, corridor: { local: { sample_count: 0 } } })),
  recordMarketObservation: jest.fn(async ({ productRef }) => ({ observation_ref: 'KMO-1', product_ref: productRef })),
  deactivateMarketObservation: jest.fn(async ({ observationRef }) => ({ observation_ref: observationRef, is_active: false })),
};
jest.mock('../../services/pricing-market-corridor', () => mockCorridor);

const mockCommercialPrice = {
  listMarketPriceDrafts: jest.fn(async () => ({ products: [] })),
  setMarketPriceDraft: jest.fn(async ({ productRef, amount }) => ({ product_ref: productRef, local_price: amount })),
  resetMarketPriceDraft: jest.fn(async ({ productRef }) => ({ product_ref: productRef, decision_status: 'RESET_TO_GLOBAL_BASE' })),
};
jest.mock('../../services/market-commercial-price-service', () => mockCommercialPrice);

const mockActivation = {
  previewLocalPriceActivation: jest.fn(async () => ({ activation: { allowed: true } })),
  activateLocalPrice: jest.fn(async ({ productRef }) => ({ decision: { product_ref: productRef, buyer_effective: true } })),
};
jest.mock('../../services/market-local-price-activation-service', () => mockActivation);

const mockMarketCatalog = {
  setExposure: jest.fn(async (_executor, { productId, marketCode }) => ({
    product_id: productId,
    market_code: marketCode,
    commercial_exposure: 'ENABLED',
  })),
};
jest.mock('../../services/market-delegation-catalog-service', () => mockMarketCatalog);

const express = require('express');
const request = require('supertest');
const router = require('../../routes/admin-pricing-workspace');
function app() { const a = express(); a.use(express.json()); a.use('/api/admin/workspaces/pricing', router); return a; }

beforeEach(() => {
  jest.clearAllMocks();
  mockRole = 'market_operator';
  mockAuthorized = new Set(['market-cm']);
  mockCentralPricing = false;
  mockScopeRole = 'manager';
  mockGrantedCapabilities = null;
  mockPricingReadGranted = true;
  db.query.mockImplementation(async (sql, params) => {
    if (String(sql).includes('SELECT role FROM users')) return { rows: [{ role: mockRole }] };
    if (String(sql).includes('FROM products p')) {
      return { rows: [{ id: 'product-1', commercial_exposure: 'DISABLED' }] };
    }
    return { rows: [{ id: params[0] === 'CM' ? 'market-cm' : 'market-cg', code: params[0], name: params[0], currency: 'XAF', lifecycle_status: 'ACTIVE' }] };
  });
});

test('manager CM lit et modifie uniquement le modèle CM', async () => {
  let res = await request(app()).get('/api/admin/workspaces/pricing/market/CM');
  expect(res.status).toBe(200);
  expect(res.body.access).toEqual({
    role: 'manager',
    read_only: false,
    can_manage_costs: true,
    can_manage_structure_events: true,
    can_manage_decision_policy: true,
    can_draft_local_prices: true,
    can_activate_local_prices: true,
    can_manage_market_observations: true,
    local_strategy_owner: true,
  });
  expect(res.body.capabilities).toEqual(expect.objectContaining({
    cost_overrides: true,
    reset_to_global: true,
    market_decision: true,
    market_corridor: true,
    manage_market_price_observations: true,
    manage_decision_policy: true,
    local_strategy_owner: true,
  }));
  expect(mockWorkspace.buildMarketWorkspace).toHaveBeenCalledWith({ market: expect.objectContaining({ id: 'market-cm', code: 'CM' }) });

  res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/cost-components/freight/update').send({ default_value: 1250 });
  expect(res.status).toBe(200);
  expect(mockWorkspace.updateMarketCostComponent).toHaveBeenCalledWith(expect.objectContaining({ id: 'market-cm' }), 'freight', { default_value: 1250 }, expect.objectContaining({ id: 'partner-1' }));
});

test('manager lit la décision canonique sans pouvoir choisir la fenêtre', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/decision');
  expect(res.status).toBe(200);
  expect(mockDecisionPolicy.evaluateMarketDecision).toHaveBeenCalledWith('market-cm');
  expect(res.body.reason).toBe('MARKET_DECISION_POLICY_REQUIRED');
});

test('manager peut demander un mois calendaire explicite via ?period=', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/decision?period=2025-04');
  expect(res.status).toBe(200);
  expect(mockDecisionPolicy.evaluateMarketDecision).toHaveBeenCalledWith('market-cm', { period: '2025-04' });
});

test('un ?period= malformé est rejeté avant tout appel au moteur', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/decision?period=2025-4');
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('pricing_market_decision_period_invalid');
  expect(mockDecisionPolicy.evaluateMarketDecision).not.toHaveBeenCalled();
});

test('manager peut enregistrer une nouvelle politique append-only sur son marché', async () => {
  const body = {
    version: 'CM-V1', window_days: 30, maturity_threshold: 0.9, coverage_threshold: 1, max_disposition_ratio: 0.05,
    source: 'pricing-governance', evidence_ref: 'decision://pricing/CM-V1', rationale: 'Politique initiale du marché Cameroun.',
  };
  const res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/decision-policy').send(body);
  expect(res.status).toBe(201);
  expect(mockDecisionPolicy.recordMarketDecisionPolicy).toHaveBeenCalledWith('market-cm', body, 'partner-1');
});

test('l’aperçu d’impact de politique est en lecture seule et ne persiste rien', async () => {
  const body = { version: 'CM-V2', window_days: 30 };
  const res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/decision-policy/preview').send(body);
  expect(res.status).toBe(200);
  expect(res.body.persisted).toBe(false);
  expect(mockDecisionPolicy.previewMarketDecisionPolicy).toHaveBeenCalledWith('market-cm', body, 'partner-1');
  expect(mockDecisionPolicy.recordMarketDecisionPolicy).not.toHaveBeenCalled();
});

test('historique de politique est lisible par les rôles autorisés du marché', async () => {
  mockDecisionPolicy.listMarketDecisionPolicyHistory.mockResolvedValueOnce([{ version: 'CM-V1' }]);
  const res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/decision-policy/history');
  expect(res.status).toBe(200);
  expect(res.body.market_code).toBe('CM');
  expect(res.body.policies).toEqual([{ version: 'CM-V1' }]);
});

test('corridor pays est lisible par le scope et les preuves locales appartiennent au manager pays', async () => {
  let res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/corridor?product_ref=KPR-1');
  expect(res.status).toBe(200);
  expect(mockCorridor.buildMarketCorridor).toHaveBeenCalledWith({
    market: expect.objectContaining({ id: 'market-cm', code: 'CM' }),
    productRef: 'KPR-1',
  });

  res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/price-observations').send({
    product_ref: 'KPR-1', competitor_name: 'Boutique locale', amount: 15000, notes: 'Terrain',
  });
  expect(res.status).toBe(201);
  expect(mockCorridor.recordMarketObservation).toHaveBeenCalledWith(expect.objectContaining({
    market: expect.objectContaining({ id: 'market-cm' }), productRef: 'KPR-1', actorId: 'partner-1',
  }));

  res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/price-observations/KMO-1/deactivate').send({ reason: 'Observation obsolète' });
  expect(res.status).toBe(200);
  expect(mockCorridor.deactivateMarketObservation).toHaveBeenCalledWith(expect.objectContaining({ observationRef: 'KMO-1', actorId: 'partner-1' }));
});

test('le navigateur ne peut pas injecter market_id dans le corridor ou ses preuves', async () => {
  const res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/price-observations').send({
    product_ref: 'KPR-1', competitor_name: 'X', amount: 15000, market_id: 'market-cg',
  });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('pricing_internal_authority_forbidden');
  expect(mockCorridor.recordMarketObservation).not.toHaveBeenCalled();
});

test('viewer CM consulte Atelier, décision et corridor mais toutes les mutations restent refusées', async () => {
  mockScopeRole = 'viewer';

  const read = await request(app()).get('/api/admin/workspaces/pricing/market/CM');
  expect(read.status).toBe(200);
  expect(read.body.access).toEqual({
    role: 'viewer',
    read_only: true,
    can_manage_costs: false,
    can_manage_structure_events: false,
    can_manage_decision_policy: false,
    can_draft_local_prices: false,
    can_activate_local_prices: false,
    can_manage_market_observations: false,
    local_strategy_owner: false,
  });
  expect(read.body.capabilities).toEqual(expect.objectContaining({
    cost_overrides: false,
    reset_to_global: false,
    market_decision: true,
    market_corridor: true,
    manage_market_price_observations: false,
    manage_decision_policy: false,
    local_strategy_owner: false,
  }));

  expect((await request(app()).get('/api/admin/workspaces/pricing/market/CM/decision')).status).toBe(200);
  expect((await request(app()).get('/api/admin/workspaces/pricing/market/CM/corridor?product_ref=KPR-1')).status).toBe(200);

  for (const suffix of ['update', 'toggle', 'reset']) {
    const res = await request(app()).post(`/api/admin/workspaces/pricing/market/CM/cost-components/freight/${suffix}`).send(suffix === 'update' ? { default_value: 1250 } : {});
    expect(res.status).toBe(403);
  }

  expect((await request(app()).post('/api/admin/workspaces/pricing/market/CM/decision-policy').send({ version: 'CM-V2' })).status).toBe(403);
  expect((await request(app()).post('/api/admin/workspaces/pricing/market/CM/price-observations').send({ product_ref: 'KPR-1', competitor_name: 'X', amount: 10 })).status).toBe(403);
  expect((await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price').send({ amount: 10, reason: 'test' })).status).toBe(403);

  expect(mockWorkspace.updateMarketCostComponent).not.toHaveBeenCalled();
  expect(mockDecisionPolicy.recordMarketDecisionPolicy).not.toHaveBeenCalled();
  expect(mockCorridor.recordMarketObservation).not.toHaveBeenCalled();
  expect(mockCommercialPrice.setMarketPriceDraft).not.toHaveBeenCalled();
});

test('Admin central conserve les droits globaux et accède aux prix du seul Catalogue pays', async () => {
  mockRole = 'admin';
  mockAuthorized = new Set();
  mockCentralPricing = true;
  mockScopeRole = 'viewer';

  const read = await request(app()).get('/api/admin/workspaces/pricing/market/CM');
  expect(read.status).toBe(200);
  expect(read.body.access).toEqual({
    role: 'global_admin',
    read_only: false,
    can_manage_costs: true,
    can_manage_structure_events: true,
    can_manage_decision_policy: true,
    can_draft_local_prices: false,
    can_activate_local_prices: false,
    can_manage_market_observations: false,
    local_strategy_owner: false,
  });

  expect((await request(app()).post('/api/admin/workspaces/pricing/market/CM/cost-components/freight/update').send({ default_value: 1400 })).status).toBe(200);
  expect((await request(app()).post('/api/admin/workspaces/pricing/market/CM/decision-policy').send({
    version: 'CM-V1', window_days: 30, maturity_threshold: 0.9, coverage_threshold: 1,
    max_disposition_ratio: 0.05, source: 'pricing-governance', evidence_ref: 'decision://pricing/CM-V1', rationale: 'Initiale',
  })).status).toBe(201);

  const localPrice = await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price').send({ amount: 1000, reason: 'central' });
  expect(localPrice.status).toBe(200);
  expect(mockCommercialPrice.setMarketPriceDraft).toHaveBeenCalledWith(expect.objectContaining({productRef:'KPR-1',amount:1000,actorId:'partner-1'}));
  // Le bypass Admin est uniquement sur les prix du Catalogue pays : les
  // observations commerciales restent gouvernées par les capabilities locales.
  expect((await request(app()).post('/api/admin/workspaces/pricing/market/CM/price-observations').send({ product_ref:'KPR-1', amount:1000 })).status).toBe(403);
});

test('opérateur CM reçoit 403 sur modèle, décision et corridor CG', async () => {
  expect((await request(app()).get('/api/admin/workspaces/pricing/market/CG')).status).toBe(403);
  expect((await request(app()).get('/api/admin/workspaces/pricing/market/CG/decision')).status).toBe(403);
  expect((await request(app()).get('/api/admin/workspaces/pricing/market/CG/corridor?product_ref=KPR-1')).status).toBe(403);
  expect(mockWorkspace.buildMarketWorkspace).not.toHaveBeenCalled();
  expect(mockDecisionPolicy.evaluateMarketDecision).not.toHaveBeenCalled();
  expect(mockCorridor.buildMarketCorridor).not.toHaveBeenCalled();
});

test('Atelier V44 : admin central lit les centres de couts, profil sans droit refuse (403), base inchangee', async () => {
  mockRole = 'admin'; mockAuthorized = new Set(); mockCentralPricing = true;
  expect((await request(app()).get('/api/admin/workspaces/pricing/market/CM/cost-centers')).status).not.toBe(403);
  jest.clearAllMocks();
  mockRole = 'client'; mockAuthorized = new Set(); mockCentralPricing = false;
  const read = await request(app()).get('/api/admin/workspaces/pricing/market/CM/cost-centers');
  const write = await request(app()).post('/api/admin/workspaces/pricing/market/CM/cost-centers/references').send({ kind: 'CENTER', code: 'X', label: 'X', reason: 'refus attendu' });
  expect([read.status, write.status]).toEqual([403, 403]);
  expect((await request(app()).get('/api/admin/workspaces/pricing/cost-centers')).status).toBe(403);
  expect(db.query.mock.calls.some(([sql]) => /\b(?:UPDATE|INSERT|DELETE)\b/i.test(String(sql)))).toBe(false);
});

test('market_operator ne peut jamais atteindre le pricing global', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing');
  expect(res.status).toBe(403);
  expect(mockWorkspace.buildWorkspace).not.toHaveBeenCalled();
});

// Preuve directe du fix MARKET-DELEGATION-P0B (Gap 1) : c'est la capability,
// jamais le rôle, qui ouvre ou ferme l'action — cas 8 (retrait) et 9 (ajout)
// du mandat, sur pricing.decide (décision locale) et pricing.activate.
// Preuve directe du fix MARKET-DELEGATION LOT B : pricing.read et
// pricing.simulate n'avaient encore aucun consommateur réel avant ce lot —
// révoquer la capability seule (sans toucher au rôle scope) doit fermer la
// lecture et la simulation, et un manager ne bypass jamais ce guard.
describe('pricing.read / pricing.simulate priment sur toute compatibilité de rôle (LOT B)', () => {
  test('révocation de pricing.read ferme la lecture du workspace même pour un manager', async () => {
    mockPricingReadGranted = false;
    const res = await request(app()).get('/api/admin/workspaces/pricing/market/CM');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(mockWorkspace.buildMarketWorkspace).not.toHaveBeenCalled();
  });

  test('révocation de pricing.read ferme aussi decision, decision-policy/history, commercial-prices, corridor et charges', async () => {
    mockPricingReadGranted = false;
    const endpoints = [
      '/api/admin/workspaces/pricing/market/CM/decision',
      '/api/admin/workspaces/pricing/market/CM/decision-policy/history',
      '/api/admin/workspaces/pricing/market/CM/commercial-prices',
      '/api/admin/workspaces/pricing/market/CM/corridor?product_ref=KPR-1',
      '/api/admin/workspaces/pricing/market/CM/charges',
      '/api/admin/workspaces/pricing/market/CM/structure-events',
    ];
    for (const endpoint of endpoints) {
      const res = await request(app()).get(endpoint);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    }
  });

  test('viewer avec pricing.read (défaut) simule un impact sans mutation', async () => {
    mockScopeRole = 'viewer';
    const res = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/simulate-impact')
      .send({ product_ref: 'KPR-1', proposed_price: 12000 });
    expect(res.status).toBe(200);
    expect(mockWorkspace.simulateImpact).toHaveBeenCalledWith(
      expect.objectContaining({ product_ref: 'KPR-1' }),
      expect.objectContaining({ id: 'market-cm', code: 'CM' })
    );
  });

  test('révocation de pricing.simulate ferme la simulation même pour un manager', async () => {
    mockPricingReadGranted = false;
    const res = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/simulate-impact')
      .send({ product_ref: 'KPR-1', proposed_price: 12000 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(mockWorkspace.simulateImpact).not.toHaveBeenCalled();
  });

  // Suite de l'audit manager-capabilities : cette route n'avait aucun guard
  // de capability avant ce lot (protégée seulement par le router.use en
  // amont), donc tout viewer y accédait sans que pricing.read soit vérifiée.
  test('viewer avec pricing.read (défaut) consulte l’activation-preview', async () => {
    mockScopeRole = 'viewer';
    const res = await request(app())
      .get('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price/activation-preview');
    expect(res.status).toBe(200);
    expect(mockActivation.previewLocalPriceActivation).toHaveBeenCalledWith(
      expect.objectContaining({ market: expect.objectContaining({ id: 'market-cm', code: 'CM' }), productRef: 'KPR-1' })
    );
  });

  test('révocation de pricing.read ferme aussi l’activation-preview', async () => {
    mockPricingReadGranted = false;
    const res = await request(app())
      .get('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price/activation-preview');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(mockActivation.previewLocalPriceActivation).not.toHaveBeenCalled();
  });
});

describe('pricing.decide / pricing.activate priment sur le rôle market_operator (retrait/ajout)', () => {
  test('retrait de pricing.decide : le rôle market_operator seul ne suffit plus à décider un prix local', async () => {
    mockGrantedCapabilities = new Set(); // rôle market_operator conservé, mais aucune capability
    const res = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price')
      .send({ amount: 1000, reason: 'sans capability' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(mockCommercialPrice.setMarketPriceDraft).not.toHaveBeenCalled();
  });

  test('ajout de pricing.decide seule (sans pricing.activate) : décide mais ne peut pas activer', async () => {
    mockGrantedCapabilities = new Set(['pricing.decide']);
    const decide = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price')
      .send({ amount: 1000, reason: 'capability précise' });
    expect(decide.status).toBe(200);
    expect(mockCommercialPrice.setMarketPriceDraft).toHaveBeenCalled();

    const activate = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price/activate')
      .send({});
    expect(activate.status).toBe(403);
    expect(activate.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(mockActivation.activateLocalPrice).not.toHaveBeenCalled();
  });

  test('pricing.activate sans catalog.expose ne peut pas publier le produit sur le marché', async () => {
    mockGrantedCapabilities = new Set(['pricing.decide', 'pricing.activate']);
    const activate = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price/activate')
      .send({});
    expect(activate.status).toBe(403);
    expect(activate.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(mockActivation.activateLocalPrice).not.toHaveBeenCalled();
    expect(mockMarketCatalog.setExposure).not.toHaveBeenCalled();
  });

  test('pricing.activate + catalog.expose : le prix actif fait entrer le produit au catalogue marché', async () => {
    mockGrantedCapabilities = new Set(['pricing.decide', 'pricing.activate', 'catalog.expose']);
    const activate = await request(app())
      .post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price/activate')
      .send({});
    expect(activate.status).toBe(200);
    expect(mockActivation.activateLocalPrice).toHaveBeenCalled();
    expect(mockMarketCatalog.setExposure).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        marketCode: 'CM',
        actorUserId: 'partner-1',
        productId: 'product-1',
        exposure: 'ENABLED',
      })
    );
    expect(activate.body.result.catalog_entry.commercial_exposure).toBe('ENABLED');
  });
});


test('Admin sans autorité pricing globale peut prévisualiser un prix Catalogue pays', async () => {
  mockRole = 'admin';
  mockAuthorized = new Set();
  mockCentralPricing = false;
  const preview = await request(app()).get('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price/activation-preview');
  expect(preview.status).toBe(200);
  expect(mockActivation.previewLocalPriceActivation).toHaveBeenCalled();
  // A1: lecture globale, sans élargir les actions économiques.
  const read = await request(app()).get('/api/admin/workspaces/pricing/market/CM');
  expect(read.status).toBe(200);
  expect(read.body.access).toEqual(expect.objectContaining({ read_only: true, can_manage_costs: false }));
});

test('Un rôle non-Admin ne bénéficie jamais des droits du Catalogue pays sans membership', async () => {
  mockRole = 'client';
  mockAuthorized = new Set();
  const response = await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/local-price').send({amount:20000});
  expect(response.status).toBe(403);
  expect(response.body.code).toBe('MARKET_MEMBERSHIP_REQUIRED');
  expect(mockCommercialPrice.setMarketPriceDraft).not.toHaveBeenCalled();
});


test('preview plancher marché : lecture seule, achat et scope résolus côté serveur, droits contrôlés', async () => {
  db.query.mockImplementation(async (sql, params) => {
    if (String(sql).includes('FROM markets')) return { rows: [
      { id: 'market-cm', code: 'CM', name: 'Cameroun', currency: 'XAF', is_active: true },
    ] };
    if (String(sql).includes('FROM products WHERE product_ref')) return { rows: [
      { product_ref: 'KPR-1', cost_kmf: 3936, weight_kg: .15, volume_m3: .0008, is_active: true },
    ] };
    if (String(sql).includes('FROM currency_parities')) {
      return { rows: [{ rate: params[0] === 'XAF' ? '655.957' : '491.96775' }] };
    }
    return { rows: [] };
  });
  const values = {
    supplier_delivery: 738, bank_pct: 1.5, hub_packaging: 56, freight: 88552.8,
    lot_volume_m3: 3, minimum_billable_m3: 1, lot_fee: 110000,
    insurance_pct: .5, customs_duties: 20, last_mile: 500,
    relay_commission: 600, payment: 200, payment_pct: 0,
    risk_damage_pct: 1, risk_pickup_pct: 5,
  };
  const body = {
    circuit: 'import', commission_basis: 'fixed_unit',
    scenarios: { favorable: { ...values, customs_duties: 0 },
      central: values, defavorable: { ...values, customs_duties: 42 } },
    candidate_prices_local: [9000],
  };
  let res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/forecast-preview').send(body);
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(res.body.simulation_only).toBe(true);
  expect(res.body.forecast.market_code).toBe('CM');
  expect(res.body.market_currency).toBe('XAF');
  expect(res.body.internal_currency).toBe('KMF');
  expect(res.body.local_display.prices[0].price).toBeCloseTo(9000, 1);
  expect(res.body.forecast.prices[0].price_kmf).not.toBe(9000);
  expect(res.body.forecast.status).toBe('PROVISOIRE');
  expect(res.body.forecast.cases.central.lines.every(l => l.evidence === 'ASSUMED')).toBe(true);
  expect(db.query.mock.calls.filter(([sql]) => /FROM products WHERE product_ref/.test(sql))).toHaveLength(1);
  expect(db.query.mock.calls.every(([sql]) => /^\s*SELECT\b/i.test(sql))).toBe(true);

  res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/forecast-preview')
    .send({ ...body, candidate_prices_kmf: [9000] });
  expect(res.status).toBe(422);
  expect(res.body.code).toBe('pricing_forecast_preview_invalid');

  res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/forecast-preview')
    .send({ ...body, scenarios: { ...body.scenarios, central: { ...values, market_code: 'KM' } } });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('pricing_internal_authority_forbidden');

  mockPricingReadGranted = false;
  res = await request(app()).post('/api/admin/workspaces/pricing/market/CM/products/KPR-1/forecast-preview').send(body);
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
});


describe('#3994 ME-04/ME-13 — audit économique marché authentifié, lecture seule', () => {
  test('viewer CM obtient les composants et alertes CM via market_id serveur seulement', async () => {
    mockScopeRole = 'viewer';
    db.query.mockImplementation(async (sql, params) => {
      if (String(sql).includes('FROM markets')) {
        return { rows: [{ id: 'market-cm', code: 'CM', currency: 'XAF' }] };
      }
      if (String(sql).includes('FROM cost_components cc')) {
        return { rows: [
          { id: 'cc-freight', key: 'fret_global', category: 'freight',
            family: 'landed_relay', unit: 'eur', allocation_method: 'by_volume',
            base_default_value: '250', base_is_active: true, is_exceptional: false,
            source: 'default', confidence: 'low', override_id: null },
          { id: 'cc-relay', key: 'commission_relais_kmf', category: 'relay',
            family: 'landed_relay', unit: 'kmf_per_order', allocation_method: 'per_order',
            base_default_value: '500', base_is_active: true, is_exceptional: false,
            source: 'default', confidence: 'medium', override_id: null },
        ] };
      }
      return { rows: [{ role: mockRole }] };
    });

    const res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/economic-p0-audit');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({
      read_only: true, no_price_activation: true, certified: false,
      status: 'NON_DECISIONNEL', market_code: 'CM', market_currency: 'XAF',
      summary: { active_components: 2, unresolved_issues: 1 },
    });
    expect(res.body.issues.map(i => i.code)).toEqual(['INHERITED_CORRIDOR_UNVERIFIED']);
    expect(res.body.components.find(c => c.key === 'commission_relais_kmf'))
      .toMatchObject({ relay_forecast_unit: 'per_order', relay_real_current_unit: 'per_order', relay_unit_consistent: true });
    const query = db.query.mock.calls.find(([sql]) => String(sql).includes('FROM cost_components cc'));
    expect(query[1]).toEqual(['market-cm']);
    expect(query[0]).toContain('cc.provenance AS base_provenance');
    expect(db.query.mock.calls.some(([sql]) => /\b(?:UPDATE|INSERT|DELETE)\b/i.test(sql))).toBe(false);
  });

  test('revocation pricing.read et isolation CG refusent avant toute lecture de composants', async () => {
    mockPricingReadGranted = false;
    let res = await request(app()).get('/api/admin/workspaces/pricing/market/CM/economic-p0-audit');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('FROM cost_components cc'))).toBe(false);
    mockPricingReadGranted = true;
    jest.clearAllMocks();
    res = await request(app()).get('/api/admin/workspaces/pricing/market/CG/economic-p0-audit');
    expect(res.status).toBe(403);
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes('FROM cost_components cc'))).toBe(false);
  });

  test('market_id imposé via query ne remplace jamais le marché autorisé', async () => {
    const res = await request(app())
      .get('/api/admin/workspaces/pricing/market/CM/economic-p0-audit?market_id=market-cg');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('pricing_internal_authority_forbidden');
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('market preparation draft editor #4370',()=>{
  beforeEach(()=>{
    db.query.mockImplementation(async (sql,params)=>{
      if(String(sql).includes('SELECT role FROM users'))return {rows:[{role:mockRole}]};
      return {rows:[{id:params[0]==='CM'?'market-cm':'market-cg',code:params[0],name:params[0],currency:'XAF',lifecycle_status:'PROVISIONING'}]};
    });
  });
  const base='/api/admin/workspaces/pricing/market/CM';
  test('existing editor loads a restricted preparation projection and saves a draft',async()=>{
    const read=await request(app()).get(base);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({preparation_only:true,capabilities:{local_price_drafts:true,local_price_activation:false,local_price_buyer_activation:false}});
    expect(mockWorkspace.buildMarketWorkspace).not.toHaveBeenCalled();
    const res=await request(app()).post(base+'/products/KPR-1/local-price').send({amount:1000,reason:'Prix initial'});
    expect(res.status).toBe(200);
    expect(mockCommercialPrice.setMarketPriceDraft).toHaveBeenCalledTimes(1);
    expect(mockActivation.activateLocalPrice).not.toHaveBeenCalled();
    expect(require('../../services/market-delegation-service').resolveAuthorization).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({requiredCapability:'pricing.decide',allowPreparationPricing:true}));
  });
  test.each(['/products/KPR-1/local-price/activate','/cost-components/freight/update','/structure-events','/cost-centers/posts/p/commitments'])('commercial or operational write remains blocked: %s',async suffix=>{
    const res=await request(app()).post(base+suffix).send({});
    expect(res.status).toBe(409);
    expect(mockActivation.activateLocalPrice).not.toHaveBeenCalled();
    expect(mockWorkspace.updateMarketCostComponent).not.toHaveBeenCalled();
  });
  test('other market denied despite preparation mode',async()=>{
    const res=await request(app()).get('/api/admin/workspaces/pricing/market/CG/commercial-prices');
    expect(res.status).toBe(403);
  });
});

test('preparation economic planning writes never unlock actuals or commitments',async()=>{
  db.query.mockImplementation(async (sql,params)=>({rows:[{id:'market-cm',code:params[0],name:'CM',currency:'XAF',lifecycle_status:'PROVISIONING'}]}));
  for(const path of ['/posts/p/actuals','/posts/p/commitments','/commitments/c/movements']){
    const res=await request(app()).post('/api/admin/workspaces/pricing/market/CM/cost-centers'+path).send({});
    expect(res.status).toBe(409);
  }
  expect(require('../../services/market-delegation-service').resolveAuthorization).not.toHaveBeenCalled();
});
