/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
/** Réception du stock local par le responsable : capability exacte, marché de la commande, relais de la commande. */
jest.mock('../../db', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: 'u1', role: mockRole }; next(); },
  requireRole: roles => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ code: 'ROLE' }),
}));
const mockMarkets = jest.fn(), mockReceipt = jest.fn();
let mockRole = 'market_operator';
jest.mock('../../middleware/require-market-delegated-capability', () => ({
  attachAuthorizedMarketsForCapability: capability => (req, res, next) => {
    const ids = mockMarkets(capability);
    if (!ids.length) return res.status(403).json({ code: 'MARKET_CAPABILITY_REQUIRED' });
    req.authorizedMarkets = new Set(ids); return next();
  },
}));
jest.mock('../../services/local-relay-receipt-service', () => ({ recordLocalRelayReceipt: (...a) => mockReceipt(...a) }));
const express = require('express'), request = require('supertest'), db = require('../../db');
const ID = '11111111-1111-4111-8111-111111111111';
const app = express().use(express.json()).use('/api/orders', require('../../routes/orders/status'));
const send = () => request(app).post('/api/orders/' + ID + '/local-relay-receipt').send({ physical_received: true, note: 'BON-1' });

beforeEach(() => {
  jest.clearAllMocks(); mockRole = 'market_operator'; mockMarkets.mockReturnValue(['cg']);
  mockReceipt.mockResolvedValue({ status: 200, body: { ok: true } });
  db.query.mockResolvedValue({ rows: [{ market_id: 'cg', relais_id: 'relais-1' }] });
});
test('sur son marché : agit pour le relais de la commande', async () => {
  expect((await send()).status).toBe(200);
  expect(mockMarkets).toHaveBeenCalledWith('execution.parcel.receive');
  expect(mockReceipt.mock.calls[0][0]).toMatchObject({ orderId: ID, actor: { id: 'u1', role: 'agent_relais', relais_id: 'relais-1' } });
});
test('autre marché, droit absent, commande inconnue ou sans relais : refus sans écriture', async () => {
  db.query.mockResolvedValue({ rows: [{ market_id: 'cm', relais_id: 'relais-9' }] }); expect((await send()).status).toBe(403);
  db.query.mockResolvedValue({ rows: [{ market_id: 'cg', relais_id: null }] }); expect((await send()).status).toBe(403);
  db.query.mockResolvedValue({ rows: [] }); expect((await send()).status).toBe(403);
  mockMarkets.mockReturnValue([]); expect((await send()).status).toBe(403);
  mockRole = 'agent_hub'; expect((await send()).status).toBe(403);
  expect(mockReceipt).not.toHaveBeenCalled();
});
