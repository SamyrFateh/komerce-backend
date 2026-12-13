/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
/**
 * Ouverture filtrée au market_operator : réception Hub au scan, code physique, session de retrait relais.
 * Capability exacte + marché de l'objet visé ; rôles natifs inchangés ; code de retrait toujours exigé.
 */
const MK_A = '11111111-1111-4111-8111-111111111111';
const MK_B = '22222222-2222-4222-8222-222222222222';
const PO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RELAIS_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const RELAIS_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SESSION_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SESSION_B = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

let mockGrants; // capability -> marchés autorisés pour l'utilisateur courant
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = global.__user; next(); },
  requireAdmin: (req, res, next) => next(),
  requireRole: (roles) => (req, res, next) => (roles.includes(req.user && req.user.role) ? next() : res.status(403).json({ error: 'Accès refusé' })),
}));
jest.mock('../../middleware/validate', () => ({ validate: () => (req, res, next) => next() }));
jest.mock('../../middleware/upload-hub', () => ({ single: () => (req, res, next) => next(), array: () => (req, res, next) => next(), validateMagicBytes: (req, res, next) => next() }));
jest.mock('../../middleware/rate-limit', () => ({ pickupSessionOpenLimiter: (req, res, next) => next() }));
jest.mock('../../services/market-delegation-service', () => ({
  listAuthorizedMarketsForCapability: jest.fn(async (_db, { requiredCapability }) =>
    (mockGrants[requiredCapability] || []).map(id => ({ market_id: id, market_code: id.slice(0, 2), assignment_id: 'as', membership_id: 'me' }))),
  audit: jest.fn(async () => {}),
  resolveAuthorization: jest.fn(), resolveSingleMarketAuthorization: jest.fn(),
}));
jest.mock('../../db', () => ({
  connect: jest.fn(async () => ({ query: jest.fn(async () => ({ rows: [] })), release: jest.fn() })),
  query: jest.fn(async (sql, params) => {
    if (/FROM purchase_orders/.test(sql)) {
      const map = { [PO_A]: MK_A, [PO_B]: MK_B };
      return { rows: params[0].filter(id => map[id]).map(id => ({ id, market_id: map[id] })) };
    }
    if (/FROM relais/.test(sql)) return { rows: params[0] === RELAIS_A ? [{ market_id: MK_A }] : params[0] === RELAIS_B ? [{ market_id: MK_B }] : [] };
    if (/FROM pickup_client_sessions/.test(sql)) return { rows: params[0] === SESSION_A ? [{ relais_id: RELAIS_A }] : params[0] === SESSION_B ? [{ relais_id: RELAIS_B }] : [] };
    return { rows: [] };
  }),
}));
const mockReceive = jest.fn(async () => ({ status: 201, body: { ok: true } }));
jest.mock('../../services/hub-operations', () => ({
  receiveSupplierPackageCommand: (...a) => mockReceive(...a), reconcileSupplierPackageCommand: jest.fn(),
}));
const mockConfirm = jest.fn(async () => ({ confirmed: true }));
jest.mock('../../services/hub-physical-codes', () => ({
  PhysicalCodeError: class extends Error {}, confirmPhysicalCode: (...a) => mockConfirm(...a), resolvePhysicalCode: jest.fn(),
}));
const mockOpen = jest.fn(async () => ({ status: 200, body: { sessionId: SESSION_A } }));
const mockScan = jest.fn(async () => ({ status: 200, body: {} }));
const mockConfirmSession = jest.fn(async () => ({ status: 200, body: {} }));
jest.mock('../../services/verify-qr-collection', () => ({
  openClientSession: (...a) => mockOpen(...a), scanClientSessionItem: (...a) => mockScan(...a),
  confirmClientSession: (...a) => mockConfirmSession(...a), readClientSession: jest.fn(async () => ({ status: 200, body: {} })),
  cancelClientSession: jest.fn(async () => ({ status: 200, body: {} })),
  listClientWithdrawalRelays: jest.fn(), issueClientSessionCredential: jest.fn(),
}));

const express = require('express');
const request = require('supertest');

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/scans', require('../../routes/scans'));
  a.use('/api/hub', require('../../routes/hub'));
  a.use('/api/pickup', require('../../routes/pickup-secret'));
  a.use((err, req, res, _next) => res.status(500).json({ error: err.message }));
  return a;
}
const as = (role) => { global.__user = { id: 'u1', role, relais_id: role === 'agent_relais' ? RELAIS_A : null }; };
const receiveBody = (po) => ({ contents: [{ purchase_order_id: po, quantity: 1 }] });
const confirmBody = (po) => ({ purchase_order_id: po, product_sku_id: 's', code: 'X', code_type: 'EAN', proof_ref: 'p' });

let server;
beforeAll(() => { server = app(); });
beforeEach(() => { jest.clearAllMocks(); mockGrants = {}; });

describe('POST /api/scans/hub/receive', () => {
  test.each(['admin', 'agent_hub'])('%s inchangé', async (role) => {
    as(role);
    expect((await request(server).post('/api/scans/hub/receive').send(receiveBody(PO_A))).status).toBe(201);
  });
  test('market_operator avec execution.parcel.receive sur le bon marché : accepté', async () => {
    as('market_operator'); mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post('/api/scans/hub/receive').send(receiveBody(PO_A))).status).toBe(201);
    expect(mockReceive).toHaveBeenCalledTimes(1);
  });
  test('market_operator, PO d’un AUTRE marché : refusé', async () => {
    as('market_operator'); mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post('/api/scans/hub/receive').send(receiveBody(PO_B))).status).toBe(403);
    expect((await request(server).post('/api/scans/hub/receive').send({ contents: [{ purchase_order_id: PO_A }, { purchase_order_id: PO_B }] })).status).toBe(403);
    expect(mockReceive).not.toHaveBeenCalled();
  });
  test('market_operator sans capability (ou avec une autre) : refusé', async () => {
    as('market_operator');
    expect((await request(server).post('/api/scans/hub/receive').send(receiveBody(PO_A))).status).toBe(403);
    mockGrants['execution.parcel.collect'] = [MK_A];
    expect((await request(server).post('/api/scans/hub/receive').send(receiveBody(PO_A))).status).toBe(403);
  });
  test('market_operator, arrivée sans PO identifiable : refusé', async () => {
    as('market_operator'); mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post('/api/scans/hub/receive').send({})).status).toBe(403);
  });
  test.each(['client', 'agent_transitaire', 'agent_relais'])('%s : refusé', async (role) => {
    as(role); mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post('/api/scans/hub/receive').send(receiveBody(PO_A))).status).toBe(403);
  });
});

describe('POST /api/hub/physical-codes/confirm', () => {
  test.each(['admin', 'agent_hub'])('%s inchangé', async (role) => {
    as(role);
    expect((await request(server).post('/api/hub/physical-codes/confirm').send(confirmBody(PO_A))).status).toBe(201);
  });
  test('market_operator bon marché : accepté ; autre marché : refusé ; sans capability : refusé', async () => {
    as('market_operator');
    expect((await request(server).post('/api/hub/physical-codes/confirm').send(confirmBody(PO_A))).status).toBe(403);
    mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post('/api/hub/physical-codes/confirm').send(confirmBody(PO_A))).status).toBe(201);
    expect((await request(server).post('/api/hub/physical-codes/confirm').send(confirmBody(PO_B))).status).toBe(403);
    expect(mockConfirm).toHaveBeenCalledTimes(1);
  });
  test.each(['client', 'agent_transitaire', 'agent_relais'])('%s : refusé', async (role) => {
    as(role); mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post('/api/hub/physical-codes/confirm').send(confirmBody(PO_A))).status).toBe(403);
  });
});

describe('/api/pickup/client-session/*', () => {
  test.each(['admin', 'agent_relais'])('%s inchangé (open + scan)', async (role) => {
    as(role);
    expect((await request(server).post('/api/pickup/client-session/open').send({ credential: 'C' })).status).toBe(200);
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_A}/scan`).send({ code: 'K' })).status).toBe(200);
  });
  test('market_operator avec execution.parcel.collect sur le marché du relais : accepté, agent = relais du marché', async () => {
    as('market_operator'); mockGrants['execution.parcel.collect'] = [MK_A];
    expect((await request(server).post('/api/pickup/client-session/open').send({ credential: 'C', relais_id: RELAIS_A })).status).toBe(200);
    expect(mockOpen.mock.calls[0][0].agent).toMatchObject({ role: 'agent_relais', relais_id: RELAIS_A, persisted_role: 'market_operator' });
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_A}/scan`).send({ code: 'K' })).status).toBe(200);
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_A}/confirm`).send({})).status).toBe(200);
  });
  test('market_operator, relais ou session d’un AUTRE marché : refusé', async () => {
    as('market_operator'); mockGrants['execution.parcel.collect'] = [MK_A];
    expect((await request(server).post('/api/pickup/client-session/open').send({ credential: 'C', relais_id: RELAIS_B })).status).toBe(403);
    expect((await request(server).post('/api/pickup/client-session/open').send({ credential: 'C' })).status).toBe(403);
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_B}/scan`).send({ code: 'K' })).status).toBe(403);
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_B}/confirm`).send({})).status).toBe(403);
    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockScan).not.toHaveBeenCalled();
  });
  test('market_operator sans capability (ou avec receive seulement) : refusé', async () => {
    as('market_operator');
    expect((await request(server).post('/api/pickup/client-session/open').send({ credential: 'C', relais_id: RELAIS_A })).status).toBe(403);
    mockGrants['execution.parcel.receive'] = [MK_A];
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_A}/scan`).send({ code: 'K' })).status).toBe(403);
  });
  test.each(['client', 'agent_transitaire', 'agent_hub'])('%s : refusé', async (role) => {
    as(role); mockGrants['execution.parcel.collect'] = [MK_A];
    expect((await request(server).post('/api/pickup/client-session/open').send({ credential: 'C', relais_id: RELAIS_A })).status).toBe(403);
  });
  test('remise sans code : jamais acceptée côté route, le cœur reçoit l’absence de code intacte', async () => {
    as('market_operator'); mockGrants['execution.parcel.collect'] = [MK_A];
    mockOpen.mockResolvedValueOnce({ status: 400, body: { code: 'PICKUP_SESSION_CREDENTIAL_INVALID' } });
    const r = await request(server).post('/api/pickup/client-session/open').send({ relais_id: RELAIS_A });
    expect(r.status).toBe(400);
    expect(mockOpen.mock.calls[0][0].credential).toBeUndefined();
    mockScan.mockResolvedValueOnce({ status: 422, body: { code: 'PICKUP_SESSION_SCAN_REQUIRED' } });
    expect((await request(server).post(`/api/pickup/client-session/${SESSION_A}/scan`).send({})).status).toBe(422);
    expect(mockScan.mock.calls[0][0].code).toBeUndefined();
  });
});
