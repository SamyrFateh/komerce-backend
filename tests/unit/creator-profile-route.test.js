/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Profil Créateur : routes réservées à la Direction.
 */
'use strict';
const express = require('express');
const request = require('supertest');
const mockDb = { query: jest.fn() };
let mockAllowed = true;
jest.mock('../../db', () => mockDb);
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: 'admin-1', role: 'admin' }; next(); },
  requireRole: () => (_req, _res, next) => next(), invalidateUserCache: () => {},
}));
jest.mock('../../middleware/require-dashboard-global-authority', () => ({
  requireDashboardGlobalAuthority: (_req, res, next) => (mockAllowed ? next() : res.status(403).json({})),
}));
const app = express().use(express.json()).use(require('../../routes/admin/users'));
const URL = '/users/u1/creator-profile';

beforeEach(() => { mockAllowed = true; mockDb.query.mockReset(); });

test('attribuer et retirer exigent l’autorité de Direction', async () => {
  mockAllowed = false;
  expect((await request(app).put(URL).send({ market_code: 'KM' })).status).toBe(403);
  expect((await request(app).delete(URL)).status).toBe(403);
  expect(mockDb.query).not.toHaveBeenCalled();
});

test('attribuer puis retirer ; cible absente 404 ; panne 500', async () => {
  mockDb.query.mockResolvedValueOnce({ rows: [{ user_id: 'u1' }] });
  expect((await request(app).put(URL).send({ market_code: 'KM' })).body.profile).toEqual({ user_id: 'u1' });
  mockDb.query.mockResolvedValueOnce({ rows: [] });
  expect((await request(app).put(URL)).status).toBe(404);
  mockDb.query.mockResolvedValueOnce({ rowCount: 1 });
  expect((await request(app).delete(URL)).body).toEqual({ success: true });
  mockDb.query.mockResolvedValueOnce({ rowCount: 0 });
  expect((await request(app).delete(URL)).status).toBe(404);
  mockDb.query.mockRejectedValue(new Error('base coupée'));
  expect((await request(app).put(URL)).status).toBe(500);
  expect((await request(app).delete(URL)).status).toBe(500);
});
