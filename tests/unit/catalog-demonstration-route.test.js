'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Lien de démonstration : posé à la main après confirmation, adresse https, retrait, droits.
 */
const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => next(),
  requireRole: (roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : res.status(403).json({})),
}));
jest.mock('../../services/catalog-approval', () => ({}));

const express = require('express');
const request = require('supertest');

const url = '/api/admin/catalog/approval-queue/00000000-0000-4000-8000-000000000001/demonstration';
let user; let granted;
const app = express();
app.use(express.json());
app.use((req, res, next) => { req.user = user; next(); });
app.use('/api/admin', require('../../routes/admin/catalog-approval'));

beforeEach(() => {
  user = { id: 'admin-1', role: 'admin' }; granted = true; mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql, params) => (/catalog_global_access_grants/.test(sql)
    ? { rows: granted ? [{}] : [] } : { rows: [{ demonstration_url: params?.[1] }] }));
});
const writes = () => mockQuery.mock.calls.filter(([sql]) => /product_content_profile/.test(sql));
const post = (body) => request(app).post(url).send(body);

test('lien confirmé : enregistré au nom de la personne ; vide : retiré', async () => {
  const res = await post({ url: ' https://www.youtube.com/watch?v=abc ', confirmed: true });
  expect(res.body).toMatchObject({ code: 'DEMONSTRATION_RECORDED', demonstration_url: 'https://www.youtube.com/watch?v=abc' });
  expect(writes()[0][1].slice(1)).toEqual(['https://www.youtube.com/watch?v=abc', 'admin-1']);
  expect((await post({ url: null })).body.code).toBe('DEMONSTRATION_REMOVED');
});
test.each(['http://x.test/a', 'javascript:alert(1)', 'https://a:b@x.test/', 'https://localhost/', 'pas une adresse', 42, undefined])('adresse refusée sans écriture : %s', async (bad) => {
  expect((await post({ url: bad, confirmed: true })).body.code).toBe('DEMONSTRATION_URL_INVALID');
  expect(writes()).toHaveLength(0);
});
test('sans confirmation, sans autorisation ou sans rôle : refusé', async () => {
  expect((await post({ url: 'https://x.test/a' })).body.code).toBe('DEMONSTRATION_CHECK_NOT_CONFIRMED');
  granted = false; expect((await post({ url: null })).body.code).toBe('catalog_global_access_denied');
  user = { id: 'x', role: 'client' }; expect((await post({ url: null })).status).toBe(403);
  expect(writes()).toHaveLength(0);
});
