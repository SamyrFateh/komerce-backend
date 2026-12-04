'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const express = require('express');
const request = require('supertest');

let mockUser = { id: 'admin-1', role: 'admin' };
let mockAllowGrant = true;

const mockClient = { query: jest.fn() };
const mockWithTransaction = jest.fn(work => work(mockClient));
jest.mock('../../db', () => ({
  query: jest.fn(),
  withTransaction: work => mockWithTransaction(work),
}));

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    if (!mockUser) return res.status(401).json({ error: 'unauthorized' });
    req.user = mockUser;
    next();
  },
  requireRole: roles => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' }),
}));

const mockHasGlobalAuthority = jest.fn(() => Promise.resolve(mockAllowGrant));
jest.mock('../../middleware/require-decision-signal-global-authority', () => ({
  hasDecisionSignalGlobalAuthority: (...args) => mockHasGlobalAuthority(...args),
  requireDecisionSignalGlobalAuthority: (req, res, next) => (mockAllowGrant || (req.method === 'GET' && req.user?.role === 'admin')) ? next() : res.status(403).json({ code: 'decision_signal_global_access_denied' }),
}));

const mockResolveAssignment = jest.fn();
const mockResolveAuthorization = jest.fn();
const mockAudit = jest.fn();
jest.mock('../../services/market-delegation-service', () => ({
  resolveActiveAssignmentByMarketCode: (...args) => mockResolveAssignment(...args),
  resolveAuthorization: (...args) => mockResolveAuthorization(...args),
  audit: (...args) => mockAudit(...args),
}));

const mockSignalAdmin = {
  acknowledgeByRef: jest.fn(),
  snoozeByRef: jest.fn(),
  resolveByRef: jest.fn(),
};
jest.mock('../../services/signal-admin-service', () => mockSignalAdmin);

const mockWorkspace = {
  buildWorkspace: jest.fn(),
  buildMarketWorkspace: jest.fn(),
  generateSignals: jest.fn(),
  acknowledge: jest.fn(),
  snooze: jest.fn(),
  resolve: jest.fn(),
  requireResolutionNote: jest.fn(note => { if (!note) throw Object.assign(new Error('note'), { status: 400, code: 'action_center_resolution_note_required' }); }),
  requireSignalRef: jest.fn(ref => {
    const normalized = String(ref || '').trim().toUpperCase();
    if (!/^KSG-\d{6,}$/.test(normalized)) {
      throw Object.assign(new Error('Référence signal invalide'), { status: 400, code: 'action_center_signal_ref_invalid' });
    }
    return normalized;
  }),
};
jest.mock('../../services/action-center-workspace', () => mockWorkspace);

const router = require('../../routes/admin-action-center');

const MARKET_AUTHZ = {
  market_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  market_code: 'CM',
  market_name: 'Cameroun',
  currency: 'XAF',
  assignment_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  membership_id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
};

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/admin/action-center', router);
  instance.use((err, req, res, next) => res.status(500).json({ error: err.message, code: err.code || null }));
  return instance;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 'admin-1', role: 'admin' };
  mockAllowGrant = true;
  mockWithTransaction.mockImplementation(work => work(mockClient));
  mockHasGlobalAuthority.mockImplementation(() => Promise.resolve(mockAllowGrant));
  mockResolveAssignment.mockResolvedValue({ ...MARKET_AUTHZ, membership_id: undefined });
  mockResolveAuthorization.mockResolvedValue(MARKET_AUTHZ);
  mockAudit.mockResolvedValue(undefined);
});

test('authenticated admin without explicit global grant reads global Action Center', async () => {
  mockAllowGrant = false;
  mockWorkspace.buildWorkspace.mockResolvedValue({ signals: [] });
  const res = await request(app()).get('/api/admin/action-center');
  expect(res.status).toBe(200);
  expect(mockWorkspace.buildWorkspace).toHaveBeenCalledWith({}, {canManage:false});
});

test('global GET returns only the global Canonical projection and disables caching', async () => {
  mockWorkspace.buildWorkspace.mockResolvedValue({ scope: { mode: 'global_decision_signals' }, signals: [] });
  const res = await request(app()).get('/api/admin/action-center?family=ops');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(mockWorkspace.buildWorkspace).toHaveBeenCalledWith(expect.objectContaining({ family: 'ops' }),{canManage:true});
});

test('browser cannot inject market or internal signal/entity authority', async () => {
  const res = await request(app())
    .post('/api/admin/action-center/generate')
    .send({ market_id: 'uuid-market', entity_id: 'uuid-entity' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('action_center_internal_authority_forbidden');
});

test('market_operator GET resolves market server-side through dashboard.market.read', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };
  mockWorkspace.buildMarketWorkspace.mockResolvedValue({
    scope: { mode: 'market_decision_signals', market: { code: 'CM', name: 'Cameroun' } }, signals: [],
  });

  const res = await request(app()).get('/api/admin/action-center/market/CM');

  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), {
    userId: 'operator-cm', marketCode: 'CM', requiredCapability: 'dashboard.market.read',
  });
  expect(mockWorkspace.buildMarketWorkspace).toHaveBeenCalledWith(
    { id: MARKET_AUTHZ.market_id, code: 'CM', name: 'Cameroun', currency: 'XAF' },
    expect.any(Object),
    { canManage: true }
  );
  expect(JSON.stringify(res.body)).not.toContain(MARKET_AUTHZ.market_id);
});

test('a read-only delegate gets the signals without any action offered (canManage=false)', async () => {
  mockUser = { id: 'viewer-cm', role: 'market_operator' };
  mockResolveAuthorization.mockImplementation(async (_db, { requiredCapability }) => {
    if (requiredCapability === 'decision_signal.manage') {
      throw Object.assign(new Error('Capability absente'), { status: 403, code: 'MARKET_CAPABILITY_NOT_GRANTED' });
    }
    return MARKET_AUTHZ;
  });
  mockWorkspace.buildMarketWorkspace.mockResolvedValue({ scope: { mode: 'market_decision_signals' }, signals: [] });

  const res = await request(app()).get('/api/admin/action-center/market/CM');

  expect(res.status).toBe(200);
  expect(mockWorkspace.buildMarketWorkspace).toHaveBeenLastCalledWith(expect.any(Object), expect.any(Object), { canManage: false });
});

test('a non-authorization failure while checking the manage right is not swallowed', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };
  mockResolveAuthorization.mockImplementation(async (_db, { requiredCapability }) => {
    if (requiredCapability === 'decision_signal.manage') throw new Error('db down');
    return MARKET_AUTHZ;
  });

  const res = await request(app()).get('/api/admin/action-center/market/CM');

  expect(res.status).toBe(500);
});

test('admin keeps manage rights on the market view without a delegation lookup', async () => {
  mockUser = { id: 'admin-1', role: 'admin' };
  mockWorkspace.buildMarketWorkspace.mockResolvedValue({ scope: { mode: 'market_decision_signals' }, signals: [] });
  mockResolveAssignment.mockResolvedValue(MARKET_AUTHZ);

  await request(app()).get('/api/admin/action-center/market/CM');

  expect(mockWorkspace.buildMarketWorkspace).toHaveBeenLastCalledWith(expect.any(Object), expect.any(Object), { canManage: true });
});

test('market lifecycle is atomic: signal mutation and delegation audit share the same transaction client', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };
  mockSignalAdmin.acknowledgeByRef.mockResolvedValue({ signal_ref: 'KSG-000010', status: 'acknowledged' });

  const res = await request(app())
    .post('/api/admin/action-center/market/CM/signals/KSG-000010/acknowledge')
    .send({});

  expect(res.status).toBe(200);
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), {
    userId: 'operator-cm', marketCode: 'CM', requiredCapability: 'decision_signal.manage',
  });
  expect(mockWithTransaction).toHaveBeenCalledTimes(1);
  expect(mockSignalAdmin.acknowledgeByRef).toHaveBeenCalledWith('KSG-000010', MARKET_AUTHZ.market_id, mockClient);
  expect(mockAudit).toHaveBeenCalledWith(mockClient, expect.objectContaining({
    actorUserId: 'operator-cm',
    assignmentId: MARKET_AUTHZ.assignment_id,
    membershipId: MARKET_AUTHZ.membership_id,
    capability: 'decision_signal.manage',
    action: 'DECISION_SIGNAL_ACKNOWLEDGED',
  }));
});

test('snooze and resolve market lifecycle also use exact market scope and same transaction client', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };
  mockSignalAdmin.snoozeByRef.mockResolvedValue({ signal_ref: 'KSG-000011', status: 'snoozed', snoozed_until: 'later' });
  mockSignalAdmin.resolveByRef.mockResolvedValue({ signal_ref: 'KSG-000012', status: 'resolved', resolved_at: 'now' });

  const snooze = await request(app()).post('/api/admin/action-center/market/CM/signals/KSG-000011/snooze').send({ hours: 24 });
  const resolve = await request(app()).post('/api/admin/action-center/market/CM/signals/KSG-000012/resolve').send({ note: 'Stock réceptionné' });

  expect(snooze.status).toBe(200);
  expect(resolve.status).toBe(200);
  expect(mockSignalAdmin.snoozeByRef).toHaveBeenCalledWith('KSG-000011', 24, MARKET_AUTHZ.market_id, mockClient);
  expect(mockSignalAdmin.resolveByRef).toHaveBeenCalledWith('KSG-000012', 'operator-cm', MARKET_AUTHZ.market_id, mockClient, 'Stock réceptionné');
  expect(mockAudit).toHaveBeenCalledTimes(2);
  expect(mockAudit.mock.calls.every(call => call[0] === mockClient)).toBe(true);
});

test('audit failure fails the whole market lifecycle transaction boundary', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };
  mockSignalAdmin.acknowledgeByRef.mockResolvedValue({ signal_ref: 'KSG-000010', status: 'acknowledged' });
  mockAudit.mockRejectedValue(new Error('audit unavailable'));

  const res = await request(app())
    .post('/api/admin/action-center/market/CM/signals/KSG-000010/acknowledge')
    .send({});

  expect(res.status).toBe(500);
  expect(res.body.error).toBe('audit unavailable');
  expect(mockWithTransaction).toHaveBeenCalledTimes(1);
});

test('admin market view is readable without explicit grant but offers no manage action', async () => {
  mockAllowGrant = false;
  mockResolveAssignment.mockResolvedValue(MARKET_AUTHZ);
  mockWorkspace.buildMarketWorkspace.mockResolvedValue({ signals: [] });
  const res = await request(app()).get('/api/admin/action-center/market/CM');
  expect(res.status).toBe(200);
  expect(mockWorkspace.buildMarketWorkspace).toHaveBeenCalledWith(expect.any(Object), expect.any(Object), { canManage: false });
  const write = await request(app()).post('/api/admin/action-center/market/CM/signals/KSG-000001/acknowledge').send({});
  expect(write.status).toBe(403);
  expect(write.body.code).toBe('decision_signal_global_access_denied');
});

test('market route accepts market code only as route locator, never body/query authority', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };
  const res = await request(app())
    .post('/api/admin/action-center/market/CM/signals/KSG-000010/snooze?market_id=evil')
    .send({ hours: 24 });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('action_center_internal_authority_forbidden');
  expect(mockResolveAuthorization).not.toHaveBeenCalled();
});

test('market_operator is denied on every global Action Center route — role scope, not just missing grant', async () => {
  mockUser = { id: 'operator-cm', role: 'market_operator' };

  const list = await request(app()).get('/api/admin/action-center');
  const generate = await request(app()).post('/api/admin/action-center/generate').send({ types: ['x'] });
  const acknowledge = await request(app()).post('/api/admin/action-center/signals/KSG-000001/acknowledge').send({});
  const snooze = await request(app()).post('/api/admin/action-center/signals/KSG-000001/snooze').send({ hours: 24 });
  const resolve = await request(app()).post('/api/admin/action-center/signals/KSG-000001/resolve').send({});

  for (const res of [list, generate, acknowledge, snooze, resolve]) {
    expect(res.status).toBe(403);
  }
  // Refusé par requireRole(['admin']) avant même le grant — aucun de ces
  // effets de bord globaux ne doit s'exécuter pour un market_operator.
  expect(mockWorkspace.buildWorkspace).not.toHaveBeenCalled();
  expect(mockWorkspace.generateSignals).not.toHaveBeenCalled();
  expect(mockWorkspace.acknowledge).not.toHaveBeenCalled();
  expect(mockWorkspace.snooze).not.toHaveBeenCalled();
  expect(mockWorkspace.resolve).not.toHaveBeenCalled();
});

test('global acknowledge uses URL signal_ref and NULL market scope by default', async () => {
  mockWorkspace.acknowledge.mockResolvedValue({ signal_ref: 'KSG-000001', status: 'acknowledged' });
  const res = await request(app()).post('/api/admin/action-center/signals/KSG-000001/acknowledge').send({});
  expect(res.status).toBe(200);
  expect(mockWorkspace.acknowledge).toHaveBeenCalledWith('KSG-000001');
  expect(res.body.action).toBe('acknowledge_signal');
});

test('global snooze and resolve delegate with authenticated actor but no browser UUID', async () => {
  mockWorkspace.snooze.mockResolvedValue({ signal_ref: 'KSG-000002', status: 'snoozed' });
  mockWorkspace.resolve.mockResolvedValue({ signal_ref: 'KSG-000002', status: 'resolved' });

  const snooze = await request(app()).post('/api/admin/action-center/signals/KSG-000002/snooze').send({ hours: 24 });
  const resolve = await request(app()).post('/api/admin/action-center/signals/KSG-000002/resolve').send({ note: 'Cas clos' });

  expect(snooze.status).toBe(200);
  expect(resolve.status).toBe(200);
  expect(mockWorkspace.snooze).toHaveBeenCalledWith('KSG-000002', 24);
  expect(mockWorkspace.resolve).toHaveBeenCalledWith('KSG-000002', mockUser, null, 'Cas clos');
});

test('domain errors preserve status and code', async () => {
  mockWorkspace.acknowledge.mockRejectedValue(Object.assign(new Error('Référence signal invalide'), { status: 400, code: 'action_center_signal_ref_invalid' }));
  const res = await request(app()).post('/api/admin/action-center/signals/BAD/acknowledge');
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('action_center_signal_ref_invalid');
});

test('un geste V43 préparé sous un autre acteur refuse avant le writer', async () => {
  const res = await request(app()).post('/api/admin/action-center/market/CM/signals/KSG-000001/acknowledge')
    .set('X-Action-Operation', '00000000-0000-4000-8000-000000000001')
    .set('X-Action-Actor', 'ancien-admin');
  expect(res.status).toBe(403);
  expect(mockSignalAdmin.acknowledgeByRef).not.toHaveBeenCalled();
});
