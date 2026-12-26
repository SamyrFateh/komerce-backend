'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Route de validation d'une vidéo fournisseur : rôle, autorisation Catalogue, décision confirmée.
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

const url = '/api/admin/catalog/approval-queue/00000000-0000-4000-8000-000000000001/media/00000000-0000-4000-8000-000000000002/video-review';
let user; let granted;
const app = express();
app.use(express.json());
app.use((req, res, next) => { req.user = user; next(); });
app.use('/api/admin', require('../../routes/admin/catalog-approval'));

beforeEach(() => {
  user = { id: 'admin-1', role: 'admin' }; granted = true; mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql) => (/catalog_global_access_grants/.test(sql)
    ? { rows: granted ? [{}] : [] } : { rows: [{ media_id: 'm', state: 'APPROVED' }] }));
});
const writes = () => mockQuery.mock.calls.filter(([sql]) => /UPDATE catalog_media/.test(sql));

test('décision confirmée : enregistrée au nom de la personne, sur la vidéo regardée', async () => {
  const res = await request(app).post(url).send({ decision: 'APPROVED', confirmed: true, video_url: 'https://v.test/a.mp4' });
  expect(res.status).toBe(200); expect(res.body).toMatchObject({ code: 'VIDEO_REVIEW_RECORDED', state: 'APPROVED' });
  expect(writes()[0][1].slice(2)).toEqual(['APPROVED', 'admin-1', 'https://v.test/a.mp4']);
});
test('décision inconnue ou non confirmée : refusée sans écriture', async () => {
  expect((await request(app).post(url).send({ decision: 'OUI' })).body.code).toBe('VIDEO_DECISION_INVALID');
  expect((await request(app).post(url).send({ decision: 'APPROVED' })).body.code).toBe('VIDEO_CHECK_NOT_CONFIRMED');
  expect(writes()).toHaveLength(0);
});
test('sans rôle ou sans autorisation Catalogue : refusé', async () => {
  granted = false; expect((await request(app).post(url).send({ decision: 'REJECTED' })).body.code).toBe('catalog_global_access_denied');
  user = { id: 'x', role: 'client' }; expect((await request(app).post(url).send({ decision: 'REJECTED' })).status).toBe(403);
  expect(writes()).toHaveLength(0);
});
