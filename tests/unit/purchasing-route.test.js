'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/purchasing-route.test.js
 *
 * Tests dédiés du ROUTER routes/purchasing.js (Lot C, AUDIT_TEST_COVERAGE_GLOBAL_2026-07-03.md).
 *
 * Contexte : routes/purchasing.js était à 0 % — aucun test dédié.
 * tests/unit/purchasing.test.js existant ne couvre que les SERVICES
 * (purchasing-trigger-service), jamais la
 * couche HTTP du router. Ce fichier ferme ce trou : guards auth/rôle,
 * parsing query/body, construction SQL conditionnelle (WHERE dynamique),
 * délégation aux services admin (delete/confirm/cancel), et relais
 * status/body incluant les erreurs avec `err.status`.
 *
 * db.query est mocké directement (pas de DB réelle) ; les services
 * purchasing-admin-service / purchasing-trigger-service
 * sont mockés — leur logique métier est déjà testée ailleurs.
 */

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    next();
  },
  requireRole: (roles) => (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Accès refusé — rôle requis : ${roles.join(' ou ')}` });
    }
    next();
  },
}));

jest.mock('../../db', () => ({
  query: jest.fn(),
}));

jest.mock('../../services/purchasing-trigger-service', () => ({
  triggerPurchasing: jest.fn(),
}));


jest.mock('../../services/purchasing-admin-service', () => ({
  deleteSupplier: jest.fn(),
  confirmPurchaseOrder: jest.fn(),
  cancelPurchaseOrder: jest.fn(),
}));

jest.mock('../../services/purchasing-grouped-service', () => ({
  shared: jest.requireActual('../../services/purchasing-grouped-service').shared,
  listOpenLines: jest.fn(),
  getGroupedPurchaseOrder: jest.fn(),
  preparePurchaseOrder: jest.fn(),
  detachLines: jest.fn(),
  discardPurchaseOrder: jest.fn(),
  cancelLine: jest.fn(),
}));

jest.mock('../../services/purchasing-order-detail', () => ({ getPurchaseOrderDetail: jest.fn() }));
jest.mock('../../services/g6-recipe-po-cancel-service',()=>({cancelRecipePo:jest.fn(),readEligibility:jest.fn()}));
jest.mock('../../services/purchasing-canonical-money', () => ({ resolveCanonicalMappingMoney: jest.fn() }));

jest.mock('../../services/purchasing-engagement-service', () => ({
  submitPurchaseOrder: jest.fn(),
  confirmGroupedPurchaseOrder: jest.fn(),
  settleLine: jest.fn(),
  createManualLine: jest.fn(),
}));

const db = require('../../db');
const grouped = require('../../services/purchasing-grouped-service');
const { getPurchaseOrderDetail } = require('../../services/purchasing-order-detail');
const { resolveCanonicalMappingMoney } = require('../../services/purchasing-canonical-money');
const engagement = require('../../services/purchasing-engagement-service');
const {
  deleteSupplier,
  confirmPurchaseOrder,
  cancelPurchaseOrder,
} = require('../../services/purchasing-admin-service');

const express = require('express');
const request = require('supertest');

let app;
let currentUser;

beforeEach(() => {
  jest.clearAllMocks();
  currentUser = { id: 'admin-1', role: 'admin' };

  app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = currentUser; next(); });

  jest.isolateModules(() => {
    const router = require('../../routes/purchasing');
    app.use('/api/purchasing', router);
  });
});

describe('purchasing route — accès', () => {
  it('401 si pas authentifié', async () => {
    currentUser = undefined;
    const res = await request(app).get('/api/purchasing');
    expect(res.status).toBe(401);
  });

  it('403 si rôle non-admin', async () => {
    currentUser = { id: 'u1', role: 'client' };
    const res = await request(app).get('/api/purchasing');
    expect(res.status).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('GET /api/purchasing — pipeline sourcing', () => {
  it('sans filtre status : WHERE 1=1, params vides', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/api/purchasing');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ purchase_orders: [], total: 0 });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).not.toMatch(/po\.status = \$/);
    expect(sql).toContain('LEFT JOIN orders o'); // les PO regroupées (sans order_id) restent listées
    expect(params).toEqual([]);
  });

  it('avec filtre status : condition + param ajoutés', async () => {
    const rows = [{ id: 'po1', status: 'pending' }];
    db.query.mockResolvedValueOnce({ rows });
    const res = await request(app).get('/api/purchasing?status=pending');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ purchase_orders: rows, total: 1 });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/po\.status = \$1/);
    expect(params).toEqual(['pending']);
  });

  it('erreur DB → next(err) → 500', async () => {
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/api/purchasing');
    expect(res.status).toBe(500);
  });
});

describe('GET /api/purchasing/suppliers', () => {
  it('sans filtre : masque api_key_enc/api_secret_enc, ajoute has_api_key', async () => {
    db.query.mockResolvedValueOnce({
      rows: [
        { id: 's1', name: 'Fournisseur A', api_key_enc: 'secret-key', api_secret_enc: 'secret-val' },
        { id: 's2', name: 'Fournisseur B', api_key_enc: null, api_secret_enc: null },
      ],
    });
    const res = await request(app).get('/api/purchasing/suppliers');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { id: 's1', name: 'Fournisseur A', recipe: false, has_api_key: true },
      { id: 's2', name: 'Fournisseur B', recipe: false, has_api_key: false },
    ]);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).not.toMatch(/platform = \$/);
    expect(sql).not.toMatch(/is_active = \$/);
    expect(sql).toMatch(/deleted_at IS NULL/);
    expect(params).toEqual([]);
  });

  it('filtre platform : condition + param ajoutés', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/api/purchasing/suppliers?platform=alibaba');
    expect(res.status).toBe(200);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/platform = \$1/);
    expect(params).toEqual(['alibaba']);
  });

  it('filtre active=true : converti en booléen', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await request(app).get('/api/purchasing/suppliers?active=true');
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/is_active = \$1/);
    expect(params).toEqual([true]);
  });

  it('filtre active=false : converti en booléen', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await request(app).get('/api/purchasing/suppliers?active=false');
    const [, params] = db.query.mock.calls[0];
    expect(params).toEqual([false]);
  });

  it('platform + active combinés : deux conditions, deux params dans l\'ordre', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await request(app).get('/api/purchasing/suppliers?platform=alibaba&active=true');
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/platform = \$1/);
    expect(sql).toMatch(/is_active = \$2/);
    expect(params).toEqual(['alibaba', true]);
  });

  it('filtre produit : retourne la correspondance sans modifier les paramètres existants', async () => {
    const productId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const mappingId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    db.query.mockResolvedValueOnce({ rows: [{ id: 's1', matching_product_supplier_id: mappingId, matching_price_aed: null }] });
    const res = await request(app).get('/api/purchasing/suppliers?active=true&product_id=' + productId);
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({matching_product_supplier_id:mappingId,matching_price_aed:null});
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('ps.product_id = $2::uuid');
    expect(params).toEqual([true, productId]);
  });

  it('filtre produit invalide : 400 sans requête en base', async () => {
    const res = await request(app).get('/api/purchasing/suppliers?product_id=invalid');
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('erreur DB → next(err) → 500', async () => {
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/api/purchasing/suppliers');
    expect(res.status).toBe(500);
  });
});

describe('POST /api/purchasing/suppliers — créer un fournisseur', () => {
  it('400 si name manquant', async () => {
    const res = await request(app).post('/api/purchasing/suppliers').send({ platform: 'alibaba' });
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('400 si platform manquant', async () => {
    const res = await request(app).post('/api/purchasing/suppliers').send({ name: 'Fournisseur A' });
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('201 + valeurs par défaut (auto_order=false, lead_time_days=2) si non fournies', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 's1', name: 'Fournisseur A', platform: 'alibaba' }] });
    const res = await request(app)
      .post('/api/purchasing/suppliers')
      .send({ name: 'Fournisseur A', platform: 'alibaba' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: 's1', name: 'Fournisseur A', platform: 'alibaba' });
    const [, params] = db.query.mock.calls[0];
    // name, platform, contact_name, contact_phone, contact_email, api_key_enc, api_secret_enc, account_id, auto_order, lead_time_days, notes
    expect(params[8]).toBe(false);
    expect(params[9]).toBe(2);
  });

  it('respecte auto_order/lead_time_days fournis explicitement', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 's1' }] });
    await request(app)
      .post('/api/purchasing/suppliers')
      .send({ name: 'A', platform: 'x', auto_order: true, lead_time_days: 5 });
    const [, params] = db.query.mock.calls[0];
    expect(params[8]).toBe(true);
    expect(params[9]).toBe(5);
  });

  it('erreur DB → next(err) → 500', async () => {
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).post('/api/purchasing/suppliers').send({ name: 'A', platform: 'x' });
    expect(res.status).toBe(500);
  });
});

describe('POST /api/purchasing/suppliers/:id/map — mapper produit → fournisseur', () => {
  it.each([0, -1, 'invalid'])('refuse un prix fournisseur invalide (%s)', async (supplier_price_aed) => {
    const res = await request(app).post('/api/purchasing/suppliers/s1/map').send({ product_id: 'p1', supplier_sku: 'SKU1', supplier_price_aed });
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('accepte la monnaie canonique sans inventer de prix AED', async () => {
    resolveCanonicalMappingMoney.mockResolvedValueOnce({ unit_price: 12, currency: 'PLN' });
    db.query.mockResolvedValueOnce({ rows: [{ next_priority: 1 }] }).mockResolvedValueOnce({ rows: [{ id: 'map-canonical', supplier_price_aed: null }] });
    const res = await request(app).post('/api/purchasing/suppliers/s1/map').send({ product_id: 'p1', supplier_sku: 'SKU1' });
    expect(res.status).toBe(201);
    expect(db.query.mock.calls[1][1][4]).toBeNull();
  });
  it('400 si product_id manquant', async () => {
    const res = await request(app)
      .post('/api/purchasing/suppliers/s1/map')
      .send({ supplier_sku: 'SKU1', supplier_price_aed: 10 });
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('400 si supplier_sku manquant', async () => {
    const res = await request(app)
      .post('/api/purchasing/suppliers/s1/map')
      .send({ product_id: 'p1', supplier_price_aed: 10 });
    expect(res.status).toBe(400);
  });

  it('400 si supplier_price_aed manquant', async () => {
    const res = await request(app)
      .post('/api/purchasing/suppliers/s1/map')
      .send({ product_id: 'p1', supplier_sku: 'SKU1' });
    expect(res.status).toBe(400);
  });

  it('201 + valeurs par défaut (min_order_qty=1, priorité automatique = première libre) si non fournies', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ next_priority: 1 }] }).mockResolvedValueOnce({ rows: [{ id: 'map1' }] });
    const res = await request(app)
      .post('/api/purchasing/suppliers/s1/map')
      .send({ product_id: 'p1', supplier_sku: 'SKU1', supplier_price_aed: 10 });
    expect(res.status).toBe(201);
    const [, params] = db.query.mock.calls[1];
    // product_id, supplier.id(params), supplier_sku, supplier_url, supplier_price_aed, min_order_qty, priority explicite (null = auto), notes, première priorité libre
    expect(params[0]).toBe('p1');
    expect(params[1]).toBe('s1');
    expect(params[5]).toBe(1); // min_order_qty
    expect(params[6]).toBeNull(); // priorité explicite absente
    expect(params[8]).toBe(1); // première priorité libre
  });

  it('erreur DB → next(err) → 500', async () => {
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app)
      .post('/api/purchasing/suppliers/s1/map')
      .send({ product_id: 'p1', supplier_sku: 'SKU1', supplier_price_aed: 10 });
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/purchasing/suppliers/:id', () => {
  it('délègue à deleteSupplier(id, forceDelete=false) par défaut', async () => {
    deleteSupplier.mockResolvedValueOnce({ deleted: true, id: 's1' });
    const res = await request(app).delete('/api/purchasing/suppliers/s1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true, id: 's1' });
    expect(deleteSupplier).toHaveBeenCalledWith('s1', false);
  });

  it('x-force-delete: true → forceDelete=true', async () => {
    deleteSupplier.mockResolvedValueOnce({ deleted: true, id: 's1', forced: true });
    await request(app).delete('/api/purchasing/suppliers/s1').set('x-force-delete', 'true');
    expect(deleteSupplier).toHaveBeenCalledWith('s1', true);
  });

  it('erreur avec err.status → relayée telle quelle', async () => {
    const err = new Error('Fournisseur encore référencé');
    err.status = 409;
    deleteSupplier.mockRejectedValueOnce(err);
    const res = await request(app).delete('/api/purchasing/suppliers/s1');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Fournisseur encore référencé' });
  });

  it('erreur sans err.status → next(err) → 500', async () => {
    deleteSupplier.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).delete('/api/purchasing/suppliers/s1');
    expect(res.status).toBe(500);
  });
});

describe('GET /api/purchasing/order/:order_id/completeness', () => {
  it('404 si aucune PO pour la commande', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/api/purchasing/order/o1/completeness');
    expect(res.status).toBe(404);
  });

  it('complete=true si toutes les PO sont hub_received ou cancelled', async () => {
    db.query.mockResolvedValueOnce({
      rows: [
        { id: 'po1', status: 'hub_received', ordered: 10, received: 10 },
        { id: 'po2', status: 'cancelled', ordered: 5, received: 0 },
      ],
    });
    const res = await request(app).get('/api/purchasing/order/o1/completeness');
    expect(res.status).toBe(200);
    expect(res.body.complete).toBe(true);
    expect(res.body.any_pending).toBe(false);
    expect(res.body.total_ordered).toBe(15);
    expect(res.body.total_received).toBe(10);
    expect(res.body.total_remaining).toBe(5);
    // lecture par la vue de progression ; la quantité commandée brute reste celle de la PO annulée
    const sql = db.query.mock.calls[0][0];
    expect(sql).toContain('v_purchase_line_progress');
    expect(sql).toContain('SUM(v.quantity)');
    expect(sql).not.toMatch(/FROM purchase_orders po\s+JOIN suppliers/);
  });

  it('any_pending=true si au moins une PO en pending/notified/confirmed/shipped', async () => {
    db.query.mockResolvedValueOnce({
      rows: [
        { id: 'po1', status: 'shipped', ordered: 10, received: 0 },
      ],
    });
    const res = await request(app).get('/api/purchasing/order/o1/completeness');
    expect(res.body.complete).toBe(false);
    expect(res.body.any_pending).toBe(true);
  });

  it('ordered/received manquants → traités comme 0 (COALESCE)', async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'po1', status: 'hub_received', ordered: undefined, received: undefined }],
    });
    const res = await request(app).get('/api/purchasing/order/o1/completeness');
    expect(res.body.total_ordered).toBe(0);
    expect(res.body.total_received).toBe(0);
  });

  it('erreur DB → next(err) → 500', async () => {
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/api/purchasing/order/o1/completeness');
    expect(res.status).toBe(500);
  });
});

describe('GET /api/purchasing/:order_id', () => {
  it('retourne les achats liés à la commande', async () => {
    const rows = [{ id: 'po1', supplier_name: 'Fournisseur A' }];
    db.query.mockResolvedValueOnce({ rows });
    const res = await request(app).get('/api/purchasing/o1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows);
    expect(db.query.mock.calls[0][1]).toEqual(['o1']);
    // les PO d'une commande sont retrouvées par ses lignes (une PO regroupée n'a pas d'order_id)
    expect(db.query.mock.calls[0][0]).toContain('v_purchase_line_progress');
  });

  it('erreur DB → next(err) → 500', async () => {
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/api/purchasing/o1');
    expect(res.status).toBe(500);
  });
});

describe('POST /api/purchasing/:order_id/confirm', () => {
  it('400 si purchase_order_id manquant', async () => {
    const res = await request(app).post('/api/purchasing/o1/confirm').send({});
    expect(res.status).toBe(400);
    expect(confirmPurchaseOrder).not.toHaveBeenCalled();
  });

  it('délègue à confirmPurchaseOrder avec les bons arguments', async () => {
    confirmPurchaseOrder.mockResolvedValueOnce({ confirmed: true, po_id: 'po1' });
    const res = await request(app)
      .post('/api/purchasing/o1/confirm')
      .send({ purchase_order_id: 'po1', tracking_number: 'TRK1' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ confirmed: true, po_id: 'po1' });
    expect(confirmPurchaseOrder).toHaveBeenCalledWith('po1', 'o1', { purchase_order_id: 'po1', tracking_number: 'TRK1' });
  });

  it('erreur avec err.status → relayée avec current_status', async () => {
    const err = new Error('PO déjà confirmée');
    err.status = 409;
    err.current_status = 'confirmed';
    confirmPurchaseOrder.mockRejectedValueOnce(err);
    const res = await request(app)
      .post('/api/purchasing/o1/confirm')
      .send({ purchase_order_id: 'po1' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'PO déjà confirmée', current_status: 'confirmed' });
  });

  it('erreur sans err.status → next(err) → 500', async () => {
    confirmPurchaseOrder.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app)
      .post('/api/purchasing/o1/confirm')
      .send({ purchase_order_id: 'po1' });
    expect(res.status).toBe(500);
  });
});

describe('POST /api/purchasing/:id/receive — fermée (C2)', () => {
  it.each([
    [{}], [{ qty_recue: '7' }], [{ qty_recue: 'abc' }], [{ qty_recue: -1 }],
  ])('toute forme de PO / payload %j → 410 DECLARATIVE_RECEIVE_CLOSED, aucune écriture', async (body) => {
    const res = await request(app).post('/api/purchasing/po1/receive').send(body);
    expect(res.status).toBe(410);
    expect(res.body).toMatchObject({ code: 'DECLARATIVE_RECEIVE_CLOSED', canonical: 'POST /api/scans/hub/receive' });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/purchasing/po/:po_id', () => {
  it('délègue à cancelPurchaseOrder(po_id, forceDelete=false) par défaut', async () => {
    cancelPurchaseOrder.mockResolvedValueOnce({ cancelled: true, po_id: 'po1' });
    const res = await request(app).delete('/api/purchasing/po/po1');
    expect(res.status).toBe(200);
    expect(cancelPurchaseOrder).toHaveBeenCalledWith('po1', false);
  });

  it('x-force-delete: true → forceDelete=true', async () => {
    cancelPurchaseOrder.mockResolvedValueOnce({ cancelled: true, po_id: 'po1' });
    await request(app).delete('/api/purchasing/po/po1').set('x-force-delete', 'true');
    expect(cancelPurchaseOrder).toHaveBeenCalledWith('po1', true);
  });

  it('erreur avec err.status → relayée avec current_status', async () => {
    const err = new Error('PO déjà reçue, annulation impossible');
    err.status = 409;
    err.current_status = 'hub_received';
    cancelPurchaseOrder.mockRejectedValueOnce(err);
    const res = await request(app).delete('/api/purchasing/po/po1');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'PO déjà reçue, annulation impossible', current_status: 'hub_received' });
  });

  it('erreur sans err.status → next(err) → 500', async () => {
    cancelPurchaseOrder.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).delete('/api/purchasing/po/po1');
    expect(res.status).toBe(500);
  });
});

describe('forme regroupée — routes (PR 4)', () => {
  const PO = '00000000-0000-0000-0000-0000000000a1';

  it.each(['/po/prepare', '/po/:po_id/detach', '/lines/:id/cancel', '/po/:po_id/confirm', '/lines', '/lines/:id/settle'])('la frontière %s accepte un body absent et laisse le service le valider', async (routePath) => {
    const router = require('../../routes/purchasing');
    const route = router.stack.find(layer => layer.route && layer.route.path === routePath && layer.route.methods.post).route;
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    await route.stack[route.stack.length - 1].handle({ params: { po_id: PO, id: 'L1' }, user: currentUser, get: jest.fn().mockReturnValue(undefined) }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalled();
  });

  it('la préparation relaie le refus métier sans produire une PO réussie', async () => {
    grouped.preparePurchaseOrder.mockRejectedValueOnce(Object.assign(new Error('invalid lines'), { status: 400, code: 'INVALID_INPUT' }));
    const res = await request(app).post('/api/purchasing/po/prepare').send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_INPUT');
  });

  it.each([
    ['/po/00000000-0000-0000-0000-0000000000a1/detach', 'detachLines'],
    ['/lines/L1/cancel', 'cancelLine'],
    ['/lines', 'createManualLine'],
  ])('relaie le refus métier de %s', async (routePath, operation) => {
    const service = operation === 'createManualLine' ? engagement : grouped;
    service[operation].mockRejectedValueOnce(Object.assign(new Error('refused'), { status: 409, code: 'REFUSED' }));
    const res = await request(app).post(`/api/purchasing${routePath}`).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REFUSED');
  });

  it('GET /open-lines est servi avant /:order_id', async () => {
    grouped.listOpenLines.mockResolvedValueOnce({ groups: [], total_lines: 0 });
    const res = await request(app).get('/api/purchasing/open-lines');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ groups: [], total_lines: 0 });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('GET /open-lines transmet le filtre opérateur market_id (jamais une clé de regroupement)', async () => {
    grouped.listOpenLines.mockResolvedValue({ groups: [], total_lines: 0 });
    await request(app).get('/api/purchasing/open-lines?market_id=11111111-1111-1111-1111-111111111111');
    expect(grouped.listOpenLines).toHaveBeenLastCalledWith({ market_id: '11111111-1111-1111-1111-111111111111' });
    await request(app).get('/api/purchasing/open-lines');
    expect(grouped.listOpenLines).toHaveBeenLastCalledWith({ market_id: undefined });
  });

  it('GET /po/:po_id lit une PO regroupée (lignes + marchés) ; erreur relayée', async () => {
    const detail = { purchase_order: { id: PO }, lines: [], markets: [], multi_market: false, supplier_execution: { orders: [], payments: [], proofs: [] } };
    getPurchaseOrderDetail.mockResolvedValueOnce(detail);
    const ok = await request(app).get(`/api/purchasing/po/${PO}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(detail);
    expect(getPurchaseOrderDetail).toHaveBeenCalledWith(PO);
    getPurchaseOrderDetail.mockRejectedValueOnce(Object.assign(new Error('introuvable'), { status: 404, code: 'PURCHASE_ORDER_NOT_FOUND' }));
    expect((await request(app).get(`/api/purchasing/po/${PO}`)).status).toBe(404);
  });

  it.each([undefined, { role: 'market_operator' }, { role: 'finance' }])('GET détail ne lit rien sans autorité admin (%j)', async (user) => {
    currentUser = user;
    const res = await request(app).get(`/api/purchasing/po/${PO}?market_id=KM`);
    expect(res.status).toBe(user ? 403 : 401);
    expect(getPurchaseOrderDetail).not.toHaveBeenCalled();
  });

  it('GET détail conserve le rejet des PO historiques et ne masque pas une panne SQL', async () => {
    getPurchaseOrderDetail.mockRejectedValueOnce(Object.assign(new Error('historique'), { status: 409, code: 'PURCHASE_ORDER_NOT_GROUPED' }));
    expect((await request(app).get(`/api/purchasing/po/${PO}`)).body.code).toBe('PURCHASE_ORDER_NOT_GROUPED');
    getPurchaseOrderDetail.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).get(`/api/purchasing/po/${PO}`)).status).toBe(500);
  });

  it('POST /po/prepare → 201, corps et acteur transmis', async () => {
    grouped.preparePurchaseOrder.mockResolvedValueOnce({ purchase_order: { id: PO }, line_ids: ['l1'] });
    const res = await request(app).post('/api/purchasing/po/prepare').send({ supplier_id: 's', procurement_hub_ref: 'DXB', line_ids: ['l1'] });
    expect(res.status).toBe(201);
    expect(grouped.preparePurchaseOrder).toHaveBeenCalledWith(
      { supplier_id: 's', procurement_hub_ref: 'DXB', line_ids: ['l1'] }, { actor: { id: 'admin-1', role: 'admin' } });
  });

  it('POST /po/:po_id/detach et /discard et /lines/:id/cancel délèguent', async () => {
    grouped.detachLines.mockResolvedValueOnce({ detached: ['l1'] });
    grouped.discardPurchaseOrder.mockResolvedValueOnce({ status: 'cancelled' });
    grouped.cancelLine.mockResolvedValueOnce({ cancelled: true });
    expect((await request(app).post(`/api/purchasing/po/${PO}/detach`).send({ line_ids: ['l1'] })).status).toBe(200);
    expect(grouped.detachLines).toHaveBeenCalledWith(PO, ['l1']);
    expect((await request(app).post(`/api/purchasing/po/${PO}/discard`)).status).toBe(200);
    expect(grouped.discardPurchaseOrder).toHaveBeenCalledWith(PO);
    expect((await request(app).post('/api/purchasing/lines/L1/cancel').send({ reason: 'doublon' })).status).toBe(200);
    expect(grouped.cancelLine).toHaveBeenCalledWith('L1', 'doublon');
  });

  it('corps absent : les services reçoivent undefined et décident (400 côté service)', async () => {
    grouped.detachLines.mockResolvedValueOnce({});
    grouped.cancelLine.mockResolvedValueOnce({});
    await request(app).post(`/api/purchasing/po/${PO}/detach`);
    await request(app).post('/api/purchasing/lines/L1/cancel');
    expect(grouped.detachLines).toHaveBeenCalledWith(PO, undefined);
    expect(grouped.cancelLine).toHaveBeenCalledWith('L1', undefined);
  });

  it('erreur métier relayée avec son code ; erreur inattendue → 500', async () => {
    const err = Object.assign(new Error('drapeau éteint'), { status: 409, code: 'GROUPED_PURCHASING_DISABLED' });
    grouped.listOpenLines.mockRejectedValueOnce(err);
    const res = await request(app).get('/api/purchasing/open-lines');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'drapeau éteint', code: 'GROUPED_PURCHASING_DISABLED' });

    grouped.discardPurchaseOrder.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).post(`/api/purchasing/po/${PO}/discard`)).status).toBe(500);
  });

  it('PR 5 — submit / confirm / settle / POST /lines délèguent à l\'engagement avec l\'acteur', async () => {
    const actor = { id: 'admin-1', role: 'admin' };
    engagement.submitPurchaseOrder.mockResolvedValueOnce({ purchase_order: { id: PO } });
    engagement.confirmGroupedPurchaseOrder.mockResolvedValueOnce({ remnants: [] });
    engagement.settleLine.mockResolvedValueOnce({ remnant: null });
    engagement.createManualLine.mockResolvedValueOnce({ line: { line_id: 'L9' } });

    expect((await request(app).post(`/api/purchasing/po/${PO}/submit`)).status).toBe(200);
    expect(engagement.submitPurchaseOrder).toHaveBeenCalledWith(PO, { actor });

    const body = { supplier_order_id: 'S1', lines: [{ purchase_line_id: 'L1', confirmed_quantity: 2 }] };
    expect((await request(app).post(`/api/purchasing/po/${PO}/confirm`).send(body)).status).toBe(200);
    expect(engagement.confirmGroupedPurchaseOrder).toHaveBeenCalledWith(PO, body, { actor });

    expect((await request(app).post('/api/purchasing/lines/L1/settle').send({ settled_quantity: 1, reason: 'x' })).status).toBe(200);
    expect(engagement.settleLine).toHaveBeenCalledWith('L1', { settled_quantity: 1, reason: 'x' }, { actor });

    const created = await request(app).post('/api/purchasing/lines').send({ order_item_id: 'i', product_supplier_id: 'p', quantity: 1 });
    expect(created.status).toBe(201);
    expect(engagement.createManualLine).toHaveBeenCalledWith({ order_item_id: 'i', product_supplier_id: 'p', quantity: 1 }, { actor });
  });

  it('submit forwards an explicit simulation declaration without changing the historical bodyless contract', async () => {
    const actor = { id: 'admin-1', role: 'admin' };
    engagement.submitPurchaseOrder.mockResolvedValueOnce({ purchase_order: { id: PO } });
    expect((await request(app).post(`/api/purchasing/po/${PO}/submit`).send({simulated:true})).status).toBe(200);
    expect(engagement.submitPurchaseOrder).toHaveBeenLastCalledWith(PO, { actor, body: { simulated:true } });
  });

  it('PR 5 — corps absent → {} ; les diagnostics (verdicts, missing/extra) sont relayés ; erreur inattendue → 500', async () => {
    engagement.confirmGroupedPurchaseOrder.mockResolvedValueOnce({});
    engagement.settleLine.mockResolvedValueOnce({});
    engagement.createManualLine.mockResolvedValueOnce({});
    await request(app).post(`/api/purchasing/po/${PO}/confirm`);
    await request(app).post('/api/purchasing/lines/L1/settle');
    await request(app).post('/api/purchasing/lines');
    expect(engagement.confirmGroupedPurchaseOrder).toHaveBeenLastCalledWith(PO, {}, expect.anything());
    expect(engagement.settleLine).toHaveBeenLastCalledWith('L1', {}, expect.anything());
    expect(engagement.createManualLine).toHaveBeenLastCalledWith({}, expect.anything());

    engagement.submitPurchaseOrder.mockRejectedValueOnce(Object.assign(new Error('refusée'), {
      status: 409, code: 'PURCHASE_ORDER_SUBMIT_REFUSED', verdicts: [{ supplier_unit_ref: 'U1', ready: false }],
    }));
    const refused = await request(app).post(`/api/purchasing/po/${PO}/submit`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'PURCHASE_ORDER_SUBMIT_REFUSED', verdicts: [{ supplier_unit_ref: 'U1', ready: false }] });

    engagement.confirmGroupedPurchaseOrder.mockRejectedValueOnce(Object.assign(new Error('écart'), {
      status: 409, code: 'PURCHASE_LINES_MISMATCH', missing: ['a'], extra: ['b'],
    }));
    const mismatch = await request(app).post(`/api/purchasing/po/${PO}/confirm`).send({ lines: [] });
    expect(mismatch.body).toMatchObject({ missing: ['a'], extra: ['b'] });

    engagement.settleLine.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).post('/api/purchasing/lines/L1/settle').send({})).status).toBe(500);
  });

  it('routes historiques : le code PURCHASE_ORDER_GROUPED_USE_PO_ROUTES est relayé (confirm, delete)', async () => {
    const err = Object.assign(new Error('regroupée'), { status: 409, code: 'PURCHASE_ORDER_GROUPED_USE_PO_ROUTES' });
    confirmPurchaseOrder.mockRejectedValueOnce(err);
    cancelPurchaseOrder.mockRejectedValueOnce(err);

    const confirm = await request(app).post('/api/purchasing/o1/confirm').send({ purchase_order_id: PO });
    const del = await request(app).delete(`/api/purchasing/po/${PO}`);
    for (const res of [confirm, del]) {
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PURCHASE_ORDER_GROUPED_USE_PO_ROUTES');
    }
  });
});

describe('G6-CLEANUP : annulation PO réservée à admin',()=>{
  const service=require('../../services/g6-recipe-po-cancel-service');
  const po='00000000-0000-4000-8000-000000000011';
  it('refuse un agent Hub et ne contacte pas le service',async()=>{
    currentUser={id:'agent',role:'agent_hub'};
    const response=await request(app).post('/api/purchasing/po/'+po+'/cancel-g6-recipe').send({reason:'Nettoyage G6'});
    expect(response.status).toBe(403);
    expect(service.cancelRecipePo).not.toHaveBeenCalled();
  });
  it('transmet le motif et l acteur admin',async()=>{
    service.cancelRecipePo.mockResolvedValueOnce({purchase_order_id:po,status:'cancelled',external_calls:0});
    const response=await request(app).post('/api/purchasing/po/'+po+'/cancel-g6-recipe').send({reason:'Nettoyage recette autorisé'});
    expect(response.status).toBe(200);
    expect(service.cancelRecipePo).toHaveBeenCalledWith(po,{actor:currentUser,reason:'Nettoyage recette autorisé'});
  });
});

test('la transition d’une anomalie exige la délégation Responsable Hub', async () => {
  db.query.mockResolvedValueOnce({ rows: [] });
  const result = await request(app)
    .post('/api/purchasing/po/11111111-1111-1111-1111-111111111111/anomalies/22222222-2222-2222-2222-222222222222/resolve')
    .send({ reference: 'REG-42', action: 'confirm_replacement' });
  expect(result.status).toBe(403);
  expect(result.body.code).toBe('ANOMALY_RESOLUTION_FORBIDDEN');
  expect(db.query).toHaveBeenCalledTimes(1);
});
