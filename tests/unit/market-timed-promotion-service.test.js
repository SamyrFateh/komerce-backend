/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.mock('../../services/market-commercial-price-service', () => ({ getMarketPriceDecision: jest.fn(), MarketCommercialPriceError: class extends Error {}, PRICE_STATUSES: { ACTIVE: 'LOCAL_ACTIVE' } }));
jest.mock('../../services/market-local-price-resolution-service', () => ({ assertProductPriceShapeCompatible: jest.fn(), projectLocalToKmf: jest.fn(async v => v) }));
jest.mock('../../services/market-feature-switch-service', () => ({ isEnabled: jest.fn() }));
jest.mock('../../services/pricing-cdr', () => ({ loadGlobalConfig: jest.fn(async () => ({})) }));
jest.mock('../../services/pricing-engine', () => ({ recommend: jest.fn() }));
const db = require('../../db');
const prices = require('../../services/market-commercial-price-service');
const switches = require('../../services/market-feature-switch-service');
const engine = require('../../services/pricing-engine');
const service = require('../../services/market-timed-promotion-service');

const market = { id: 'm1', code: 'RT' };
const actor = { id: 'u1', role: 'admin' };
const tomorrow = new Date(Date.now() + 86400000).toISOString();
const args = over => ({ market, productRef: 'P-1', actor, amount: '900', ends_at: tomorrow, ...over });
let planned = [];
const client = { query: jest.fn(async sql => ({ rows: /SELECT 1 FROM market_timed_promotions/.test(sql) ? planned : [] })), release: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks(); planned = [];
  db.getClient.mockResolvedValue(client);
  db.query.mockImplementation(async sql => ({ rows: /minor_unit/.test(sql) ? [{ minor_unit: 0 }] : [] }));
  prices.getMarketPriceDecision.mockResolvedValue({ product: { id: 'p1' }, decision: { decision_status: 'LOCAL_ACTIVE', local_price: 1000, currency: 'XAF' } });
  switches.isEnabled.mockResolvedValue(true);
  engine.recommend.mockResolvedValue({ variable_cost_complete_kmf: 500, minimum_safe_price_kmf: 800 });
});

test('une promo valable est enregistrée sous verrou', async () => {
  await expect(service.plan(args())).resolves.toMatchObject({ enabled: true, current_price: 1000, promotion: null });
  expect(client.query.mock.calls.map(c => c[0]).join(' ')).toMatch(/pg_advisory_xact_lock[\s\S]*INSERT INTO market_timed_promotions[\s\S]*COMMIT/);
});

test('refus : éteinte, pas en vente, pas plus basse, dates, perte, marge basse, coût inconnu', async () => {
  switches.isEnabled.mockResolvedValueOnce(false);
  await expect(service.plan(args())).rejects.toMatchObject({ code: 'PROMO_DISABLED' });
  await expect(service.plan(args({ amount: 'x' }))).rejects.toMatchObject({ code: 'PROMO_AMOUNT_INVALID' });
  await expect(service.plan(args({ amount: 1000 }))).rejects.toMatchObject({ code: 'PROMO_NOT_LOWER' });
  await expect(service.plan(args({ ends_at: '2000-01-01' }))).rejects.toMatchObject({ code: 'PROMO_WINDOW_INVALID' });
  await expect(service.plan(args({ amount: 400 }))).rejects.toMatchObject({ code: 'PROMO_BELOW_COST' });
  await expect(service.plan(args({ amount: 700 }))).rejects.toMatchObject({ code: 'PROMO_RISK_ACK_REQUIRED' });
  await expect(service.plan(args({ amount: 700, acknowledged_risk: true }))).resolves.toBeDefined();
  engine.recommend.mockResolvedValueOnce({});
  await expect(service.plan(args())).rejects.toMatchObject({ code: 'PROMO_ECONOMICS_UNAVAILABLE' });
  prices.getMarketPriceDecision.mockResolvedValueOnce({ product: { id: 'p1' }, decision: { decision_status: 'DRAFT', local_price: 1000, currency: 'XAF' } });
  await expect(service.plan(args())).rejects.toMatchObject({ code: 'PROMO_NOT_ON_SALE' });
  planned = [{}];
  await expect(service.plan(args())).rejects.toMatchObject({ code: 'PROMO_ALREADY_PLANNED' });
  expect(client.query).toHaveBeenCalledWith('ROLLBACK');
});

test('arrêt : la promo en cours est annulée ; sans promo, refus', async () => {
  await expect(service.cancel(args())).rejects.toMatchObject({ code: 'PROMO_NOT_FOUND' });
  db.query.mockImplementation(async sql => ({ rows: /SELECT id, amount/.test(sql)
    ? [{ id: 'x', amount: '900', currency: 'XAF', starts_at: new Date(0), ends_at: tomorrow }] : [] }));
  await expect(service.read(args())).resolves.toMatchObject({ promotion: { amount: 900, state: 'running' } });
  await service.cancel(args());
  expect(db.query.mock.calls.some(c => /SET cancelled_by/.test(c[0]))).toBe(true);
  await expect(service.plan(args())).rejects.toMatchObject({ code: 'PROMO_ALREADY_PLANNED' });
});
