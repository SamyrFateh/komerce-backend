'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
let mockRole = 'admin';
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: '33333333-3333-4333-8333-333333333333', role: mockRole }; next(); },
  requireRole: (roles) => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({ code: 'role_forbidden' })),
  invalidateUserCache: jest.fn(),
}));
const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...a) => mockQuery(...a), getClient: jest.fn(), pool: { end: jest.fn() } }));
const express = require('express');
const request = require('supertest');
const U = '11111111-1111-4111-8111-111111111111';
function app() { const a = express(); a.use(express.json()); a.use('/api/admin', require('../../routes/admin/users')); return a; }

beforeEach(() => { jest.clearAllMocks(); mockRole = 'admin'; });

test('non-admin : 403 sur lecture, accord et retrait, aucune requête', async () => {
  mockRole = 'sourcing';
  expect((await request(app()).get('/api/admin/users/sourcing-access')).status).toBe(403);
  expect((await request(app()).post(`/api/admin/users/${U}/sourcing-access`).send({ reason: 'motif valable' })).status).toBe(403);
  expect((await request(app()).delete(`/api/admin/users/${U}/sourcing-access`).send({ reason: 'motif valable' })).status).toBe(403);
  expect(mockQuery).not.toHaveBeenCalled();
});
test('admin : motif absent refusé 400 sans requête', async () => {
  const res = await request(app()).post(`/api/admin/users/${U}/sourcing-access`).send({});
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('SOURCING_ACCESS_REASON_REQUIRED');
  expect(mockQuery).not.toHaveBeenCalled();
});
test('admin : accorde puis retire avec relecture', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: U, role: 'sourcing' }] }).mockResolvedValueOnce({ rows: [{ granted_at: 't' }] });
  const g = await request(app()).post(`/api/admin/users/${U}/sourcing-access`).send({ reason: 'Poste sourcing' });
  expect(g.status).toBe(200);
  expect(g.body.result).toMatchObject({ status: 'GRANTED', active: true });
  mockQuery.mockResolvedValueOnce({ rows: [{ id: U, role: 'sourcing' }] }).mockResolvedValueOnce({ rows: [{ revoked_at: 't' }] });
  const r = await request(app()).delete(`/api/admin/users/${U}/sourcing-access`).send({ reason: 'Fin de mission' });
  expect(r.body.result).toMatchObject({ status: 'REVOKED', active: false });
});

test.each(['catalog', 'dashboard', 'decision-signal', 'pricing'])('domaine %s : routes admin seulement, accord et retrait', async (seg) => {
  mockRole = 'sourcing';
  expect((await request(app()).get(`/api/admin/users/${seg}-access`)).status).toBe(403);
  expect((await request(app()).post(`/api/admin/users/${U}/${seg}-access`).send({ reason: 'motif valable' })).status).toBe(403);
  expect(mockQuery).not.toHaveBeenCalled();
  mockRole = 'admin';
  expect((await request(app()).post(`/api/admin/users/${U}/${seg}-access`).send({})).status).toBe(400);
  mockQuery.mockResolvedValueOnce({ rows: [{ id: U, role: 'admin' }] }).mockResolvedValueOnce({ rows: [{ granted_at: 't' }] });
  expect((await request(app()).post(`/api/admin/users/${U}/${seg}-access`).send({ reason: 'Poste central' })).body.result).toMatchObject({ status: 'GRANTED' });
  mockQuery.mockResolvedValueOnce({ rows: [{ id: U, role: 'admin' }] }).mockResolvedValueOnce({ rows: [{ revoked_at: 't' }] });
  expect((await request(app()).delete(`/api/admin/users/${U}/${seg}-access`).send({ reason: 'Fin de mission' })).body.result).toMatchObject({ status: 'REVOKED' });
});
