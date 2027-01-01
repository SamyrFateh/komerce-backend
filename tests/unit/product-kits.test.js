/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Kits : droits, saisie refusée avec un message clair, lecture publique sans session ; totaux par pays dans l'Atelier.
 */
'use strict';

const express = require('express');
const request = require('supertest');

const mockDb = { query: jest.fn(), withTransaction: jest.fn(work => work(mockDb)) };
const mockRights = { own: [], session: true };
jest.mock('../../db', () => mockDb);
jest.mock('../../services/market-supplier-service', () => ({ authorize: async (_c, a) => { if (!mockRights.own.includes(a.marketCode)) throw Object.assign(new Error('non'), { status: 403 }); } }));
jest.mock('../../services/catalog-public-view', () => ({ publicCatalogVisibilitySql: () => 'TRUE', publicProductColumns: () => 'p.id' }));
jest.mock('../../services/market-local-price-resolution-service', () => ({ applyActiveMarketPricesToCatalogRows: async (_c, { products }) => products.map(p => ({ ...p, market_price_effective_amount: 1000, market_price_currency: 'XAF' })) }));
jest.mock('../../middleware/auth', () => ({ authenticate: (req, res, next) => { if (!mockRights.session) return res.status(401).end(); req.user = { id: 'u1', role: 'client' }; return next(); } }));

const { totals } = require('../../public/dashboards/v44/bridge/kits');
const uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`, ID = uuid(99);
const app = express().use(express.json()).use('/k', require('../../routes/product-kits')).use((e, _q, res, _n) => res.status(500).json({ error: e.message }));
const MARKETS = [{ id: 'm-cg', code: 'CG', name: 'Congo', currency: 'XAF' }, { id: 'm-km', code: 'KM', name: 'Comores', currency: 'KMF' }];
let state;
beforeEach(() => {
  Object.assign(mockRights, { own: ['CG'], session: true });
  state = { role: 'client', kit: null, live: [uuid(1), uuid(2)], kept: 2, rows: [], bought: [], together: [] };
  mockDb.query.mockImplementation(async (sql, params) => {
    if (/SELECT role FROM users/.test(sql)) return { rows: [{ role: state.role }] };
    if (/FROM markets WHERE is_active/.test(sql)) return { rows: MARKETS };
    if (/^SELECT p\.id FROM products/.test(sql)) return { rows: state.live.filter(id => !params[1] || params[1].includes(id)).map(id => ({ id, name: id })) };
    if (/^INSERT INTO product_kits/.test(sql)) return { rows: state.kit ? [] : [{ id: params[0], kit_ref: params[1], owner_market_id: params[2], revision: 1 }] };
    if (/^SELECT k\.\* FROM product_kits/.test(sql)) return { rows: state.kit ? [state.kit] : [] };
    if (/^INSERT INTO product_kit_items/.test(sql)) return { rows: [], rowCount: state.kept };
    if (/^UPDATE product_kits/.test(sql)) return { rows: [{ revision: state.kit.revision + 1 }] };
    if (/WHERE EXISTS \(SELECT 1 FROM product_kit_items own/.test(sql)) return { rows: state.rows };
    if (/mine\.product_id = \$2/.test(sql)) return { rows: state.bought };
    if (/mine\.product_id = ANY/.test(sql)) return { rows: state.together };
    return { rows: [], rowCount: 0 };
  });
});
const items = (...n) => n.map(x => ({ product_id: uuid(x), quantity: 1 }));
const save = body => request(app).post(`/k/${ID}`).send({ name: 'Mariage', items: items(1, 2), ...body });

test('sans marché où vendre : aucun accès à la composition', async () => {
  mockRights.own = [];
  for (const answer of [await request(app).get('/k'), await request(app).get(`/k/${ID}`), await save(), await request(app).delete(`/k/${ID}`), await request(app).get('/k/products?q=x'), await request(app).get(`/k/together?ids=${uuid(1)}`)])
    expect([answer.status, answer.body.code]).toEqual([403, 'kit_forbidden']);
});

test('une saisie refusée dit pourquoi', async () => {
  const said = async body => { const r = await save(body); return [r.status, r.body.code]; };
  expect(await said({ items: [{ product_id: uuid(1), quantity: 0 }] })).toEqual([422, 'kit_invalid']);
  expect(await said({ items: items(1, 1) })).toEqual([422, 'kit_duplicate_item']);
  expect(await said({ items: items(...Array.from({ length: 31 }, (_, n) => n + 1)) })).toEqual([422, 'kit_too_large']);
  expect(await said({ name: 'x'.repeat(121) })).toEqual([422, 'kit_invalid']);
  expect(await said({ published: ['KM'] })).toEqual([403, 'kit_market_forbidden']);
  expect(await said({ name: '', published: ['CG'] })).toEqual([422, 'kit_name_required']);
  state.kept = 1;
  expect(await said({})).toEqual([422, 'kit_item_missing']);
  expect((await request(app).post('/k/pas-un-id').send({})).body.code).toBe('kit_invalid');
  expect((await request(app).get('/k/pas-un-id')).status).toBe(404);
});

test('création, version suivante, conflit ; le kit de la Direction n’appartient à aucun marché', async () => {
  expect((await save({ published: ['CG'] })).body).toMatchObject({ id: ID, revision: 1, published: ['CG'], kit_ref: expect.stringMatching(/^KIT-[0-9A-F]{8}$/) });
  const owner = () => mockDb.query.mock.calls.filter(([sql]) => /^INSERT INTO product_kits/.test(sql)).at(-1)[1][2];
  expect(owner()).toBe('m-cg');
  state.role = 'admin'; await save(); expect(owner()).toBeNull();
  state.kit = { id: ID, kit_ref: 'KIT-1', revision: 3, name: '', description: '' };
  expect((await save({ revision: 3 })).body.revision).toBe(4);
  expect((await save({ revision: 2 })).status).toBe(409);
  expect((await request(app).get(`/k/${ID}`)).body).toMatchObject({ id: ID, items: [], markets: [{ code: 'CG', name: 'Congo', currency: 'XAF' }] });
  expect((await request(app).delete(`/k/${ID}`)).body).toEqual({ ok: true });
});

test('la boutique lit sans session ; un kit composé et une habitude d’achat ne se confondent pas', async () => {
  mockRights.session = false;
  const around = () => request(app).get(`/k/public?market=cg&product=${uuid(1)}`);
  expect((await request(app).get('/k/public?market=CG')).status).toBe(400);
  expect((await around()).body).toEqual({ kits: [] });
  state.bought = [{ id: uuid(2), orders: 4 }, { id: uuid(7), orders: 3 }];
  expect((await around()).body.kits[0]).toMatchObject({ source: 'ORDERS', name: '', items: [{ product: { id: uuid(1) } }, { product: { id: uuid(2) } }] });
  const row = (n, more) => ({ id: 'k', kit_ref: 'KIT-1', name: 'Mariage', description: '', product_id: uuid(n), quantity: 2, included: true, ...more });
  state.rows = [row(1, { included: false }), row(2), row(8)];
  expect((await around()).body.kits).toEqual([expect.objectContaining({ source: 'KIT', name: 'Mariage', items: [expect.objectContaining({ included: true }), expect.objectContaining({ quantity: 2 })] })]);
  expect((await request(app).get('/k')).status).toBe(401);
});

test('recherche et suggestions de l’Atelier', async () => {
  expect((await request(app).get('/k/products?q=robe')).body.products.map(p => p.prices.CG.amount)).toEqual([1000, 1000]);
  expect((await request(app).get('/k/together?ids=x')).body).toEqual({ products: [] });
  expect((await request(app).get(`/k/together?ids=${uuid(1)}`)).body).toEqual({ products: [] });
  state.together = [{ id: uuid(2), orders: 2 }, { id: uuid(9), orders: 2 }];
  expect((await request(app).get(`/k/together?ids=${uuid(1)}`)).body.products).toEqual([expect.objectContaining({ product_id: uuid(2), orders: 2 })]);
  mockDb.query.mockRejectedValueOnce(new Error('panne'));
  expect((await request(app).get('/k')).status).toBe(500);
});

test('total par pays : articles cochés et vendus là-bas seulement', () => {
  const p = amount => ({ amount, currency: 'XAF' });
  const list = [{ name: 'Robe', included: true, quantity: 1, prices: { CG: p(300), KM: p(200) } }, { name: 'Voile', included: true, quantity: 2, prices: { CG: p(50) } }, { name: 'Bijou', included: false, quantity: 9, prices: { CG: p(5) } }];
  expect(totals(list, MARKETS).map(m => [m.code, m.amount, m.ready, m.missing])).toEqual([['CG', 400, true, []], ['KM', 200, false, ['Voile']]]);
});
