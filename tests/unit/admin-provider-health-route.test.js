/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const express = require('express');
const request = require('supertest');

let mockUser = { role: 'admin' };
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { if (!mockUser) return res.status(401).json({ error: 'unauthorized' }); req.user = mockUser; next(); },
  requireRole: (roles) => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' })),
}));
jest.mock('../../services/provider-health-service', () => ({ listProviders: jest.fn(), getProviderDetail: jest.fn() }));

const health = require('../../services/provider-health-service');
const router = require('../../routes/admin-provider-health');

const app = express();
app.use('/api/admin/provider-health', router);
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));

beforeEach(() => { jest.clearAllMocks(); mockUser = { role: 'admin' }; });

test('liste reservee a l\'admin : 401 sans session, 403 autre role', async () => {
  mockUser = null;
  expect((await request(app).get('/api/admin/provider-health')).status).toBe(401);
  mockUser = { role: 'agent_hub' };
  expect((await request(app).get('/api/admin/provider-health')).status).toBe(403);
  expect(health.listProviders).not.toHaveBeenCalled();
});

test('liste : renvoie les prestataires', async () => {
  health.listProviders.mockResolvedValue([{ provider: 'cj', status: 'green' }]);
  const res = await request(app).get('/api/admin/provider-health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ providers: [{ provider: 'cj', status: 'green' }] });
});

test('detail : 200, 404 si inconnu, 500 propage l\'erreur', async () => {
  health.getProviderDetail.mockResolvedValueOnce({ provider: 'cj', operations: [] });
  expect((await request(app).get('/api/admin/provider-health/cj')).body.provider).toBe('cj');
  health.getProviderDetail.mockResolvedValueOnce(null);
  expect((await request(app).get('/api/admin/provider-health/nope')).status).toBe(404);
  health.getProviderDetail.mockRejectedValueOnce(new Error('db'));
  expect((await request(app).get('/api/admin/provider-health/cj')).status).toBe(500);
});
