'use strict';

/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.mock('../../utils/logger', () => {
  const f = jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
  return { child: f, forModule: f, info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
});
jest.mock('../../services/market-delegation-team-service', () => ({ resolveAuthorization: jest.fn() }));
jest.mock('../../services/market-delegation-service', () => ({ audit: jest.fn() }));
jest.mock('../../services/local-stock-service', () => ({
  getLocalStock: jest.fn(), setLocalStock: jest.fn(), setLocalStockExposure: jest.fn(),
}));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = global.__user; next(); },
}));

const express = require('express');
const request = require('supertest');
const db = require('../../db');
const team = require('../../services/market-delegation-team-service');
const delegation = require('../../services/market-delegation-service');
const local = require('../../services/local-stock-service');
const router = require('../../routes/market-local-stock');

const MARKET = 'm-cm';
const authz = { market_id: MARKET, market_code: 'CM', assignment_id: 'a1', membership_id: 'ms1' };
let client; let auditRows;

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/markets', router);
  return a;
}
const body = (o = {}) => ({ product_id: 'p1', relais_id: 'r1', qty_received: 10, proof_ref: 'BL-42', note: 'x', ...o });
const post = (o, key = 'k1') => request(app()).post('/api/markets/CM/local-stock/receipts').set(key ? { 'Idempotency-Key': key } : {}).send(body(o));

beforeEach(() => {
  jest.resetAllMocks();
  global.__user = { id: 'u-lead', role: 'user' };
  auditRows = [];
  client = { release: jest.fn(), query: jest.fn(async (sql, p) => {
    if (/FROM relais WHERE id/.test(sql)) return { rows: p[0] === 'r1' ? [{ id: 'r1', market_id: MARKET }] : p[0] === 'r-other' ? [{ id: 'r-other', market_id: 'm-cg' }] : [] };
    if (/SELECT 1 FROM products p WHERE p.id/.test(sql)) { expect(p[1]).toBe(MARKET); return { rows: p[0] === 'p-foreign' ? [] : [{ '?column?': 1 }] }; }
    if (/FROM products WHERE id/.test(sql)) return { rows: p[0] === 'p-off' ? [{ id: 'p-off', is_active: false }] : [{ id: p[0], is_active: true }] };
    if (/FROM market_delegation_audit/.test(sql)) return { rows: auditRows.filter(r => r.key === p[1] && (p.length<3 || r.actor===p[2])).map(r => ({ actor_user_id:r.actor, payload_after: r.after })) };
    return { rows: [] };
  }) };
  db.getClient.mockResolvedValue(client);
  team.resolveAuthorization.mockResolvedValue(authz);
  local.getLocalStock.mockResolvedValue({ qty_physical: 5, commercial_exposure: 'DISABLED' });
  local.setLocalStock.mockImplementation(async ({ qtyPhysical }) => ({ qty_physical: qtyPhysical }));
  delegation.audit.mockImplementation(async (_c, a) => { auditRows.push({ key: a.correlationId, actor:a.actorUserId, after: a.after }); });
});

describe('POST receipts — droits', () => {
  it('Direction vérifiée en base : réception permise, tracée à son nom, sans membership', async () => {
    global.__user = { id: 'adm', role: 'admin' };
    const previous = client.query.getMockImplementation();
    client.query.mockImplementation(async (sql, p) => (/SELECT role FROM users/.test(sql) ? { rows: [{ role: 'admin' }] } : /FROM markets m LEFT JOIN/.test(sql) ? { rows: [{ market_id: MARKET, market_code: 'CM', assignment_id: null }] } : previous(sql, p)));
    expect((await post()).status).toBeLessThan(300);
    expect(team.resolveAuthorization).not.toHaveBeenCalled();
    expect(delegation.audit.mock.calls[0][1]).toMatchObject({ actorUserId: 'adm', membershipId: null });
  });
  it('se dire Direction sans l’être en base : 403 sans résolution ni écriture', async () => {
    global.__user = { id: 'adm', role: 'admin' };
    const res = await post();
    expect(res.status).toBe(403);
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
  it('autre rôle sans membership/capability : 403', async () => {
    global.__user = { id: 'u-x', role: 'relay_manager' };
    team.resolveAuthorization.mockRejectedValue(Object.assign(new Error('no'), { code: 'MARKET_MEMBERSHIP_REQUIRED', status: 403 }));
    expect((await post()).status).toBe(403);
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
  it('responsable d’un autre marché : 403', async () => {
    team.resolveAuthorization.mockRejectedValue(Object.assign(new Error('no'), { code: 'MARKET_MEMBERSHIP_REQUIRED', status: 403 }));
    const res = await post();
    expect(res.status).toBe(403);
    expect(team.resolveAuthorization).toHaveBeenCalledWith(client, expect.objectContaining({ marketCode: 'CM', requiredCapability: 'local_offer.manage' }));
  });
});

describe('POST receipts — effet', () => {
  it('ajoute au pool KM_MAIN, trace relais/justificatif/quantité dans l’audit', async () => {
    const res = await post();
    expect(res.status).toBe(201);
    expect(local.setLocalStock).toHaveBeenCalledWith(expect.objectContaining({ location: 'KM_MAIN', qtyPhysical: 15, marketId: MARKET }));
    expect(delegation.audit).toHaveBeenCalledWith(client, expect.objectContaining({
      action: 'LOCAL_STOCK_RECEIPT', correlationId: 'k1',
      after: expect.objectContaining({ relais_id: 'r1', proof_ref: 'BL-42', qty_received: 10 }),
    }));
  });
  it('rejeu avec la même Idempotency-Key : pas de second ajout', async () => {
    await post();
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body.replayed).toBe(true);
    expect(local.setLocalStock).toHaveBeenCalledTimes(1);
  });
  it('relais d’un autre marché ou inconnu : refus 422', async () => {
    expect((await post({ relais_id: 'r-other' })).status).toBe(422);
    expect((await post({ relais_id: 'nope' })).status).toBe(422);
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
  it.each([0, -3, 1.5, '5', null])('quantité invalide %p : 400', async (q) => {
    expect((await post({ qty_received: q })).status).toBe(400);
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
  it('proof_ref manquant, Idempotency-Key manquante, market_id client : 400', async () => {
    expect((await post({ proof_ref: ' ' })).status).toBe(400);
    expect((await post({}, null)).status).toBe(400);
    expect((await post({ market_id: 'm-cg' })).status).toBe(400);
  });
  it('produit inactif : refus 422', async () => {
    expect((await post({ product_id: 'p-off' })).status).toBe(422);
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
});

test('foreign catalogue product is rejected before stock mutation', async () => {
  expect((await post({ product_id: 'p-foreign' })).status).toBe(404);
  expect(local.setLocalStock).not.toHaveBeenCalled();
});

describe('PUT exposure', () => {
  const put = (b) => request(app()).put('/api/markets/CM/local-stock/p1/exposure').send(b);
  beforeEach(() => local.setLocalStockExposure.mockResolvedValue({ commercial_exposure: 'ENABLED' }));
  it('ENABLED/DISABLED via setLocalStockExposure, audité', async () => {
    const res = await put({ commercial_exposure: 'ENABLED' });
    expect(res.status).toBe(200);
    expect(local.setLocalStockExposure).toHaveBeenCalledWith('p1', MARKET, 'ENABLED', 'KM_MAIN');
    expect(delegation.audit).toHaveBeenCalledWith(client, expect.objectContaining({ action: 'LOCAL_STOCK_EXPOSED' }));
  });
  it('valeur invalide : 400 ; admin : 403 ; autre marché : 403', async () => {
    expect((await put({ commercial_exposure: 'HIDDEN' })).status).toBe(400);
    global.__user = { id: 'adm', role: 'admin' };
    expect((await put({ commercial_exposure: 'ENABLED' })).status).toBe(403);
    global.__user = { id: 'u-lead', role: 'user' };
    team.resolveAuthorization.mockRejectedValue(Object.assign(new Error('no'), { code: 'MARKET_MEMBERSHIP_REQUIRED', status: 403 }));
    expect((await put({ commercial_exposure: 'ENABLED' })).status).toBe(403);
    expect(local.setLocalStockExposure).not.toHaveBeenCalled();
  });
});


describe('CANON-MARKET — lecture centrale du stock, sans écriture W3', () => {
  it('admin sans grant catalogue : un seul marché actif, aucun writer', async () => {
    global.__user = { id: 'adm', role: 'admin' };
    client.query.mockImplementation(async (sql, p) => {
      if (/SELECT role FROM users/.test(sql)) return { rows: [] };
      if (/FROM markets WHERE code/.test(sql)) {
        expect(p).toEqual(['CM']); return { rows: [{ market_id: MARKET, market_code: 'CM' }] };
      }
      if (/FROM local_stock/.test(sql)) {
        expect(p).toEqual([MARKET]); return { rows: [{ product_id: 'p1', qty_physical: 5 }] };
      }
      if (/FROM relais WHERE market_id/.test(sql)) {
        expect(p).toEqual([MARKET]); return { rows: [{ id: 'r1' }] };
      }
      throw new Error('unexpected query ' + sql);
    });
    const res = await request(app()).get('/api/markets/CM/local-stock?market_id=foreign');
    expect(res.status).toBe(200);
    expect(res.body.stock).toEqual([{ product_id: 'p1', qty_physical: 5 }]);
    expect(team.resolveAuthorization).not.toHaveBeenCalled();
    expect(local.setLocalStock).not.toHaveBeenCalled();
    expect(local.setLocalStockExposure).not.toHaveBeenCalled();
    expect(delegation.audit).not.toHaveBeenCalled();
    expect((await post()).status).toBe(403);
  });
  it('admin avec marché inconnu/inactif : 404 sans lecture de stock', async () => {
    global.__user = { id: 'adm', role: 'admin' };
    client.query.mockResolvedValueOnce({ rows: [] });
    expect((await request(app()).get('/api/markets/CG/local-stock')).status).toBe(404);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls[0][0]).toContain('FROM markets WHERE code');
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
  it('lecture du responsable : garde local_offer.manage inchangé', async () => {
    const res = await request(app()).get('/api/markets/CM/local-stock');
    expect(res.status).toBe(200);
    expect(team.resolveAuthorization).toHaveBeenCalledWith(client, expect.objectContaining({
      marketCode: 'CM', requiredCapability: 'local_offer.manage',
    }));
    expect(local.setLocalStock).not.toHaveBeenCalled();
  });
});

test('preuve de réception exacte bornée à l’acteur, au marché et à la clé',async()=>{
 await post();
 const url='/api/markets/CM/local-stock/receipts/k1';
 const res=await request(app()).get(url);
 expect(res.status).toBe(200);
 expect(res.body).toMatchObject({market:{code:'CM'},idempotency_key:'k1',receipt:{product_id:'p1',qty_received:10,proof_ref:'BL-42'}});
 expect(local.setLocalStock).toHaveBeenCalledTimes(1);
 global.__user={id:'u-other',role:'user'};
 expect((await request(app()).get(url)).status).toBe(404);
 expect((await post()).status).toBe(409);
 global.__user={id:'adm',role:'admin'};
 expect((await request(app()).get(url)).status).toBe(403);
});
test('un rejeu avec le même acteur mais un contenu différent est refusé',async()=>{
 await post();
 expect((await post({qty_received:12})).status).toBe(409);
 expect(local.setLocalStock).toHaveBeenCalledTimes(1);
});

test('une précondition acteur périmée interdit écriture et preuve',async()=>{
 const res=await request(app()).post('/api/markets/CM/local-stock/receipts').set({'Idempotency-Key':'k1','X-Local-Stock-Actor':'other'}).send(body());
 expect(res.status).toBe(409);expect(local.setLocalStock).not.toHaveBeenCalled();
 expect((await request(app()).get('/api/markets/CM/local-stock/receipts/k1').set('X-Local-Stock-Actor','other')).status).toBe(409);
});

describe('recherche produit pour la réception', () => {
  const find = (search) => request(app()).get('/api/markets/CM/local-stock/products').query({ search });
  test('mêmes droits que la réception ; un terme trop court est refusé sans lecture produit', async () => {
    const reads = () => client.query.mock.calls.filter(([sql]) => /product_ref ILIKE/.test(sql));
    expect((await find('a')).body.code).toBe('LOCAL_STOCK_SEARCH_INVALID');
    global.__user = { id: 'adm', role: 'admin' };
    expect((await find('carnet')).status).toBe(403);
    expect(reads()).toHaveLength(0);
  });
  test('jokers neutralisés, marché renvoyé, 20 résultats au plus', async () => {
    const base = client.query.getMockImplementation();
    client.query.mockImplementation((sql, params) => (/product_ref ILIKE/.test(sql)
      ? Promise.resolve({ rows: Array.from({ length: 21 }, (_, i) => ({ id: `p${i}`, product_ref: `KPR-${i}`, name: 'X', skus: [] })) }) : base(sql, params)));
    const res = await find('50%_a');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ market: { code: 'CM' }, more: true });
    expect(res.body.products).toHaveLength(20);
    const [sql, params] = client.query.mock.calls.find(([q]) => /product_ref ILIKE/.test(q));
    expect(sql).toMatch(/p\.is_active/);
    expect(params).toEqual(['%50\\%\\_a%', '50%_a', MARKET]);
  });
});
