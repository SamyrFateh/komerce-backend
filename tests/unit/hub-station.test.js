/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief API du poste Hub : gestes d’entrepôt ouverts aux agents, réglages au responsable, périmètre de marchés dérivé du serveur, clé de scan transmise.
 */
'use strict';
const express = require('express');
const request = require('supertest');

let role; let grant; let delegated;
jest.mock('../../db', () => ({ query: jest.fn(), withTransaction: jest.fn((work) => work({ query: jest.fn() })) }));
jest.mock('../../middleware/auth', () => ({ authenticate: (req, _res, next) => { req.user = { id: 'u1', role: mockRole() }; next(); }, requireRole: (roles) => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({})) }));
jest.mock('../../middleware/upload-hub', () => ({ single: () => (_q, _s, n) => n(), validateMagicBytes: (_q, _s, n) => n(), PUBLIC_PREFIX: '/u/' }));
jest.mock('../../services/market-delegation-service', () => ({ listAuthorizedMarketsForCapability: jest.fn(async () => mockDelegated()) }));
jest.mock('../../services/hub-authorization-service', () => ({ hasGrant: jest.fn(async () => mockGrant()) }));
jest.mock('../../services/purchasing-completion-service', () => ({ completeOrdersForPhysicalUnit: jest.fn() }));
jest.mock('../../services/hub-station-supervision', () => ({ supervision: jest.fn(async () => ({ ok: 1 })), wall: jest.fn(async () => ({})), updateSettings: jest.fn(async () => ({})), createStation: jest.fn(async () => ({ code: 'POSTE 01' })), createLane: jest.fn(async () => ({})) }));
jest.mock('../../services/hub-station-service', () => ({ scan: jest.fn(async () => ({ signal: 'good', message: 'ok' })), stationView: jest.fn(async () => ({})), StationError: class extends Error {}, ScanRefused: class extends Error {} }));
const mockRole = () => role; const mockGrant = () => grant; const mockDelegated = () => delegated;

const db = require('../../db');
const station = require('../../services/hub-station-service');
const app = express().use(express.json()).use('/hub', require('../../routes/hub-station'));

beforeEach(() => { role = 'agent_hub'; grant = false; delegated = []; db.query.mockResolvedValue({ rows: [{ id: 'm1' }] }); station.scan.mockClear(); });

test('de la réception au départ, tout agent Hub agit ; les réglages restent au responsable', async () => {
  const supervision = await request(app).get('/hub/supervision');
  expect(supervision.status).toBe(200); expect(supervision.body.responsible).toBe(false);
  expect((await request(app).post('/hub/stations').send({})).status).toBe(201);
  expect((await request(app).put('/hub/settings').send({})).status).toBe(403);
  // L'achat reste au responsable : une fiche produit n'est pas un geste d'entrepôt.
  expect((await request(app).get('/hub/product-sheet/form')).status).toBe(403);
  grant = true; expect((await request(app).put('/hub/settings').send({})).status).toBe(200);
  expect((await request(app).get('/hub/supervision')).body.responsible).toBe(true);
  grant = false; role = 'admin'; expect((await request(app).put('/hub/settings').send({})).status).toBe(200);
});
test('un relais n’accède ni au poste ni au mural', async () => { role = 'agent_relais'; expect((await request(app).get('/hub/wall')).status).toBe(403); expect((await request(app).get('/hub/stations')).status).toBe(403); });
test('le scan transmet la clé de requête et le périmètre calculé par le serveur, jamais celui du navigateur', async () => {
  delegated = [{ market_id: 'm1' }];
  await request(app).post('/hub/stations/s1/scan').set('Idempotency-Key', 'k1').send({ code: 'TERMINE', marketIds: ['autre'] }).expect(200);
  expect(station.scan.mock.calls[0][0]).toMatchObject({ stationId: 's1', code: 'TERMINE', requestKey: 'k1', actorId: 'u1', marketIds: ['m1'] });
});
