'use strict';

/** @test-kind unit @test-runner jest @test-requires none */
/**
 * Router routes/scans.js — façade mince.
 * HUB-002 : /api/scans/hub/receive et /api/scans/hub/reconcile délèguent à la boundary opérateur,
 * sans réinterpréter market/SOI côté route.
 */

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = req.user || { id: 'admin-1', role: 'admin' }; next(); },
  requireRole: (roles) => (req, res, next) => {
    if (!roles.includes(req.user?.role)) return res.status(403).json({ error: 'Accès refusé' });
    next();
  },
}));

jest.mock('../../middleware/validate', () => ({
  validate: () => (req, res, next) => next(),
}));
jest.mock('../../validators', () => ({
  scans: { create: {}, collect: {}, hubReceive: {}, verifyQr: {} },
}));

const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));

const mockRecordScan = jest.fn();
const mockCollectParcel = jest.fn();
const mockVerifyQr = jest.fn();
const mockTriggerScan3 = jest.fn();
jest.mock('../../services/scan-operations', () => ({
  recordScan: (...args) => mockRecordScan(...args),
  collectParcel: (...args) => mockCollectParcel(...args),
  verifyQr: (...args) => mockVerifyQr(...args),
  triggerScan3: (...args) => mockTriggerScan3(...args),
}));

const mockReceiveSupplierPackageCommand = jest.fn();
const mockReconcileSupplierPackageCommand = jest.fn();
jest.mock('../../services/hub-operations', () => ({
  receiveSupplierPackageCommand: (...args) => mockReceiveSupplierPackageCommand(...args),
  reconcileSupplierPackageCommand: (...args) => mockReconcileSupplierPackageCommand(...args),
}));

const express = require('express');
const request = require('supertest');
const VALID_ORDER_ID = '00000000-0000-0000-0000-000000000001';

let app;
let currentUser;

beforeEach(() => {
  jest.clearAllMocks();
  currentUser = { id: 'admin-1', role: 'admin' };

  app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = currentUser; next(); });

  jest.isolateModules(() => {
    const router = require('../../routes/scans');
    app.use('/api/scans', router);
  });
});

describe('scans — POST /', () => {
  it('délègue à recordScan avec le device-id header', async () => {
    mockRecordScan.mockResolvedValueOnce({ status: 200, body: { ok: true } });
    const res = await request(app)
      .post('/api/scans')
      .set('x-device-id', 'device-123')
      .send({ order_id: 'o1', step: 'sourcing' });

    expect(res.status).toBe(200);
    expect(mockRecordScan).toHaveBeenCalledWith(
      expect.objectContaining({ order_id: 'o1' }),
      currentUser,
      'device-123'
    );
  });
});

describe('scans — POST /collect', () => {
  it('refuse un rôle non autorisé', async () => {
    currentUser = { id: 'u1', role: 'client' };
    const res = await request(app).post('/api/scans/collect').send({});
    expect(res.status).toBe(403);
    expect(mockCollectParcel).not.toHaveBeenCalled();
  });

  it('délègue à collectParcel avec ip/user-agent', async () => {
    mockCollectParcel.mockResolvedValueOnce({ status: 200, body: { collected: true } });
    const res = await request(app)
      .post('/api/scans/collect')
      .set('User-Agent', 'TestAgent/1.0')
      .send({ order_id: 'o1' });

    expect(res.status).toBe(200);
    expect(mockCollectParcel).toHaveBeenCalledWith(
      expect.objectContaining({ order_id: 'o1' }),
      currentUser,
      expect.any(String),
      'TestAgent/1.0'
    );
  });
});

describe('scans — POST /hub/receive', () => {
  it('délègue le manifeste exact à HUB-002 sans résoudre market/SOI côté route', async () => {
    const payload = {
      reference: 'SUP-MIX-001',
      location_ref: 'HUB-DXB-A1',
      contents: [
        { purchase_order_id: '00000000-0000-0000-0000-000000000301', quantity: 1 },
        { purchase_order_id: '00000000-0000-0000-0000-000000000302', quantity: 2 },
      ],
    };
    mockReceiveSupplierPackageCommand.mockResolvedValueOnce({ status: 201, body: { quarantined: false, unit: { id: 'u1' } } });

    const res = await request(app).post('/api/scans/hub/receive').set('X-Hub-Task-Session','00000000-0000-4000-8000-000000000901').send(payload);

    expect(res.status).toBe(201);
    expect(mockReceiveSupplierPackageCommand).toHaveBeenCalledWith(payload, 'admin-1', {taskSession:'00000000-0000-4000-8000-000000000901'});
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('transmet tel quel le product_sku_id d\'une réception par ligne (PO regroupée)', async () => {
    const payload = {
      reference: 'SUP-GROUP-001',
      contents: [{
        purchase_order_id: '00000000-0000-0000-0000-000000000301',
        product_sku_id: '00000000-0000-0000-0000-000000000501',
        quantity: 3,
      }],
    };
    mockReceiveSupplierPackageCommand.mockResolvedValueOnce({ status: 201, body: { quarantined: false, unit: { id: 'u1' } } });

    const res = await request(app).post('/api/scans/hub/receive').send(payload);

    expect(res.status).toBe(201);
    expect(mockReceiveSupplierPackageCommand).toHaveBeenCalledWith(payload, 'admin-1', {taskSession:undefined});
  });

  it('propage une quarantaine gouvernée en 202 sans la transformer en succès nominal', async () => {
    mockReceiveSupplierPackageCommand.mockResolvedValueOnce({
      status: 202,
      body: { quarantined: true, incident: { id: 'inc1' } },
    });
    const res = await request(app).post('/api/scans/hub/receive').send({ reference: 'SUP-BAD', contents: [{}] });
    expect(res.status).toBe(202);
    expect(res.body.quarantined).toBe(true);
  });

  it('refuse un rôle non Hub avant toute exécution', async () => {
    currentUser = { id: 'u1', role: 'client' };
    const res = await request(app).post('/api/scans/hub/receive').send({ reference: 'SUP-1', contents: [] });
    expect(res.status).toBe(403);
    expect(mockReceiveSupplierPackageCommand).not.toHaveBeenCalled();
  });
});

describe('scans — POST /hub/reconcile', () => {
  it('délègue le contenu réellement constaté à la boundary Hub', async () => {
    const payload = {
      unit_id: '00000000-0000-0000-0000-000000000401',
      contents: [{ purchase_order_id: '00000000-0000-0000-0000-000000000301', quantity: 1 }],
    };
    mockReconcileSupplierPackageCommand.mockResolvedValueOnce({
      status: 200,
      body: { quarantined: false, unit: { id: payload.unit_id, state: 'IDENTIFIED' }, reconciliation_pending: false },
    });

    const res = await request(app).post('/api/scans/hub/reconcile').send(payload);

    expect(res.status).toBe(200);
    expect(mockReconcileSupplierPackageCommand).toHaveBeenCalledWith(payload, 'admin-1', {taskSession:undefined});
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('refuse un rôle non Hub avant toute réconciliation', async () => {
    currentUser = { id: 'u1', role: 'client' };
    const res = await request(app).post('/api/scans/hub/reconcile').send({ unit_id: VALID_ORDER_ID, contents: [] });
    expect(res.status).toBe(403);
    expect(mockReconcileSupplierPackageCommand).not.toHaveBeenCalled();
  });
});

describe('scans — GET /hub/pending', () => {
  it('reste accessible et ne tombe pas dans la route générique', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ order_id: 'o1', reference: 'CMD-1' }] });
    const res = await request(app).get('/api/scans/hub/pending');
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    // lecture par la vue de progression d'achat, jamais purchase_orders.qty / received_qty
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toContain('v_purchase_line_progress');
    expect(sql).toContain('NOT v.cancelled');
    expect(sql).not.toContain('po.received_qty');
  });
});

describe('scans — POST /verify-qr', () => {
  it('délègue à verifyQr', async () => {
    mockVerifyQr.mockResolvedValueOnce({ status: 200, body: { valid: true } });
    const res = await request(app).post('/api/scans/verify-qr').send({ qr: 'abc' });
    expect(res.status).toBe(200);
    expect(mockVerifyQr).toHaveBeenCalledWith(expect.objectContaining({ qr: 'abc' }), currentUser);
  });
});

describe('scans — GET /:order_id', () => {
  it('400 si order_id n\'est pas un UUID valide', async () => {
    const res = await request(app).get('/api/scans/not-a-uuid');
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('réservé admin', async () => {
    currentUser = { id: 'u1', role: 'agent_relais' };
    const res = await request(app).get(`/api/scans/${VALID_ORDER_ID}`);
    expect(res.status).toBe(403);
  });

  it('renvoie les scans pour un UUID valide', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 's1', step: 'sourcing' }] });
    const res = await request(app).get(`/api/scans/${VALID_ORDER_ID}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: 's1', step: 'sourcing' }]);
  });
});

describe('scans — exports', () => {
  it('ré-exporte triggerScan3 pour purchasing.js', async () => {
    let router;
    jest.isolateModules(() => { router = require('../../routes/scans'); });
    expect(typeof router.triggerScan3).toBe('function');
    await router.triggerScan3('order-1', 'user-1');
    expect(mockTriggerScan3).toHaveBeenCalledWith('order-1', 'user-1');
  });
});

describe('scans — GET /hub/receivable (permissions)', () => {
  it('admin et agent_hub : lecture autorisée, jamais mise en cache', async () => {
    for (const role of ['admin', 'agent_hub']) {
      currentUser = { id: 'u-' + role, role };
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await request(app).get('/api/scans/hub/receivable');
      expect(res.status).toBe(200);
      expect(res.body.purchase_orders).toEqual([]);
      expect(res.headers['cache-control']).toMatch(/no-store/);
    }
  });

  it('agent_relais, client et autres rôles : 403 sans requête base', async () => {
    for (const role of ['agent_relais', 'customer', 'market_operator']) {
      currentUser = { id: 'u-' + role, role };
      mockQuery.mockClear();
      const res = await request(app).get('/api/scans/hub/receivable');
      expect(res.status).toBe(403);
      expect(mockQuery).not.toHaveBeenCalled();
    }
  });
});
