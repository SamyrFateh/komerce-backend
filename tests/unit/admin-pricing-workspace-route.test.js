'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

let mockPricingAllowed = true;
const mockCalls = {
  buildWorkspace: jest.fn(), simulate: jest.fn(), flow: jest.fn(), applyPrice: jest.fn(),
  getStrategy: jest.fn(), applyStrategy: jest.fn(), addCompetitor: jest.fn(), deactivateCompetitor: jest.fn(),
  createCostComponent: jest.fn(), updateCostComponent: jest.fn(), toggleCostComponent: jest.fn(),
};

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = { id: 'admin-1', role: 'admin' }; next(); },
  requireRole: roles => (req, res, next) => roles.includes(req.user?.role) ? next() : res.status(403).json({ code: 'role_forbidden' }),
}));

jest.mock('../../middleware/require-pricing-global-authority', () => ({
  requirePricingGlobalAuthority: (req, res, next) => {
    if (!mockPricingAllowed && !(req.method === 'GET' && req.user?.role === 'admin')) return res.status(403).json({ code: 'pricing_global_access_denied' });
    req.pricingGlobalAuthority = true;
    next();
  },
}));

jest.mock('../../services/pricing-workspace', () => ({
  PricingWorkspaceError: class PricingWorkspaceError extends Error {},
  buildWorkspace: (...args) => mockCalls.buildWorkspace(...args),
  simulate: (...args) => mockCalls.simulate(...args),
  flow: (...args) => mockCalls.flow(...args),
  applyPrice: (...args) => mockCalls.applyPrice(...args),
  getStrategy: (...args) => mockCalls.getStrategy(...args),
  applyStrategy: (...args) => mockCalls.applyStrategy(...args),
  addCompetitor: (...args) => mockCalls.addCompetitor(...args),
  deactivateCompetitor: (...args) => mockCalls.deactivateCompetitor(...args),
  createCostComponent: (...args) => mockCalls.createCostComponent(...args),
  updateCostComponent: (...args) => mockCalls.updateCostComponent(...args),
  toggleCostComponent: (...args) => mockCalls.toggleCostComponent(...args),
}));

const mockRecordPeriodActual = jest.fn();
const mockReversePeriodActual = jest.fn();
const mockReviewPeriodExpenses = jest.fn();
const mockMoveCommitment = jest.fn();
jest.mock('../../services/economic-cost-post-actual-service', () => ({
  ...jest.requireActual('../../services/economic-cost-post-actual-service'),
  recordPeriodPostActual: (...args) => mockRecordPeriodActual(...args),
  reversePeriodPostActual: (...args) => mockReversePeriodActual(...args),
}));
jest.mock('../../services/economic-cost-center-read-model', () => ({
  ...jest.requireActual('../../services/economic-cost-center-read-model'),
  reviewPeriodExpenses: (...args) => mockReviewPeriodExpenses(...args),
}));
jest.mock('../../services/economic-cost-commitment-service', () => ({
  ...jest.requireActual('../../services/economic-cost-commitment-service'),
  moveCommitment: (...args) => mockMoveCommitment(...args),
}));

const express = require('express');
const request = require('supertest');
const router = require('../../routes/admin-pricing-workspace');

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/admin/workspaces/pricing', router);
  return instance;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPricingAllowed = true;
  mockCalls.buildWorkspace.mockResolvedValue({ scope: { mode: 'global_pricing' }, summary: {}, products: [], recommendations: [], cost_components: [] });
  mockCalls.simulate.mockResolvedValue({ recommended_price_kmf: 5000 });
  mockCalls.applyPrice.mockResolvedValue({ product_ref: 'KPR-000001', new_price_kmf: 5000 });
  mockCalls.getStrategy.mockResolvedValue({ strategy: {}, competitors: [] });
});

test('grant pricing ouvre projection globale sans marché', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(mockCalls.buildWorkspace).toHaveBeenCalledTimes(1);
});

test('C1 : product_ref de la requête est transmis au service pour garder le brouillon visible', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing?product_ref=KPR-DRAFT');
  expect(res.status).toBe(200);
  expect(mockCalls.buildWorkspace).toHaveBeenCalledWith({ focusProductRef: 'KPR-DRAFT' });
});

test('A1 : admin lit sans grant pricing, mais ne peut pas appliquer une stratégie', async () => {
  mockPricingAllowed = false;
  const res = await request(app()).get('/api/admin/workspaces/pricing');
  expect(res.status).toBe(200);
  expect(mockCalls.buildWorkspace).toHaveBeenCalled();
  const write = await request(app()).post('/api/admin/workspaces/pricing/strategy/apply').send({});
  expect(write.status).toBe(403);
  expect(write.body.code).toBe('pricing_global_access_denied');
  expect(mockCalls.applyStrategy).not.toHaveBeenCalled();
});

test.each([
  ['/api/admin/workspaces/pricing?market_id=cm', 'get', null],
  ['/api/admin/workspaces/pricing/simulate', 'post', { product_id: 'internal' }],
  ['/api/admin/workspaces/pricing/strategy/apply', 'post', { marketCode: 'CM', category: 'mode' }],
])('refuse UUID internes et dimensions marché du navigateur', async (url, method, body) => {
  const call = request(app())[method](url);
  const res = body ? await call.send(body) : await call;
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('pricing_internal_authority_forbidden');
});

test('simulation délègue product_ref et aucun UUID', async () => {
  const body = { product_ref: 'KPR-000001', channel: 'cash_relais' };
  const res = await request(app()).post('/api/admin/workspaces/pricing/simulate').send(body);
  expect(res.status).toBe(200);
  expect(mockCalls.simulate).toHaveBeenCalledWith(body);
});

test('application prix délègue product_ref et acteur authentifié', async () => {
  const res = await request(app())
    .post('/api/admin/workspaces/pricing/products/KPR-000001/apply-price')
    .send({ price_kmf: 5000, survival_price_kmf: 4000 });
  expect(res.status).toBe(200);
  expect(mockCalls.applyPrice).toHaveBeenCalledWith(
    'KPR-000001',
    { price_kmf: 5000, survival_price_kmf: 4000 },
    expect.objectContaining({ id: 'admin-1', role: 'admin' })
  );
});

test('strategy query ne reçoit que product_ref/category', async () => {
  const res = await request(app()).get('/api/admin/workspaces/pricing/strategy?product_ref=KPR-000001');
  expect(res.status).toBe(200);
  expect(mockCalls.getStrategy).toHaveBeenCalledWith({ product_ref: 'KPR-000001', category: undefined });
});

test('cost component utilise la clé métier', async () => {
  mockCalls.updateCostComponent.mockResolvedValue({ key: 'freight_air', default_value: 1200 });
  const res = await request(app())
    .post('/api/admin/workspaces/pricing/cost-components/freight_air/update')
    .send({ default_value: 1200 });
  expect(res.status).toBe(200);
  expect(mockCalls.updateCostComponent).toHaveBeenCalledWith('freight_air', { default_value: 1200 }, expect.objectContaining({ id: 'admin-1' }));
});

test('period expense dispatch preserves exact decimal strings and proof references', async () => {
  mockRecordPeriodActual.mockResolvedValue({outcome:'created'});
  const body={kind:'PERIOD_EXPENSE',periodStart:'2026-01-01',currency:'EUR',amountNative:'100.01',fixedNative:'40.01',variableNative:'60.00',evidenceRef:'invoice-1',splitEvidenceRef:'split-1',nonOverlapEvidenceRef:'residual-1'};
  const res=await request(app()).post('/api/admin/workspaces/pricing/cost-centers/posts/post-1/actuals').send(body);
  expect(res.status).toBe(201);
  expect(res.headers['cache-control']).toContain('no-store');
  const {kind,...fields}=body;
  expect(mockRecordPeriodActual).toHaveBeenCalledWith(expect.objectContaining({id:'admin-1'}),{...fields,marketCode:null,postId:'post-1'});
});

test('period reversal and reviewed period keep server-owned scope', async () => {
  mockReversePeriodActual.mockResolvedValue({outcome:'replayed'});
  mockReviewPeriodExpenses.mockResolvedValue({outcome:'created',periodStart:'2026-01-01'});
  const root='/api/admin/workspaces/pricing/cost-centers';
  expect((await request(app()).post(root+'/posts/post-1/actuals').send({kind:'PERIOD_REVERSAL',periodStart:'2026-01-01',adjustsId:'fact-1',evidenceRef:'credit-1'})).status).toBe(200);
  expect(mockReversePeriodActual).toHaveBeenCalledWith(expect.objectContaining({id:'admin-1'}),expect.objectContaining({marketCode:null,postId:'post-1',adjustsId:'fact-1'}));
  const body={periodStart:'2026-01-01',evidenceHash:'hash-1',evidenceRef:'review-1',attested:true};
  const response=await request(app()).post(root+'/period-expense-review').send(body);
  expect(response.status).toBe(201);
  expect(response.body).toEqual({outcome:'created',periodStart:body.periodStart});
  expect(mockReviewPeriodExpenses).toHaveBeenCalledWith(expect.objectContaining({id:'admin-1'}),{...body,marketCode:null});
});

test('mixed invoice commitment route transmits the whole expense identity', async () => {
  mockMoveCommitment.mockResolvedValue({outcome:'created'});
  const body={kind:'CONSUME_PERIOD_EXPENSE',periodStart:'2026-01-01',periodExpenseEventId:'expense-1',amountNative:'100.01',evidenceRef:'invoice-1',requestKey:'consume-1'};
  const res=await request(app()).post('/api/admin/workspaces/pricing/cost-centers/commitments/commitment-1/movements').send(body);
  expect(res.status).toBe(201);
  expect(mockMoveCommitment).toHaveBeenCalledWith(expect.objectContaining({id:'admin-1'}),{...body,marketCode:null,commitmentId:'commitment-1',structureEventId:undefined});
});

test('unknown actual kind and ungranted period review fail before dispatch', async () => {
  const root='/api/admin/workspaces/pricing/cost-centers';
  expect((await request(app()).post(root+'/posts/post-1/actuals').send({kind:'OTHER'})).status).toBe(400);
  expect(mockRecordPeriodActual).not.toHaveBeenCalled();
  mockPricingAllowed=false;
  expect((await request(app()).post(root+'/period-expense-review').send({})).status).toBe(403);
  expect(mockReviewPeriodExpenses).not.toHaveBeenCalled();
});
