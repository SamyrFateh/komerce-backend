/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Visa Créateur : branchement sur la création et l'approbation natives, sans jamais les faire échouer.
 */
'use strict';
const express = require('express');
const request = require('supertest');
const mockQ = { checkDraft: jest.fn(), request: jest.fn(), activate: jest.fn(), resume: jest.fn(), revoke: jest.fn() };
const mockProducts = { readForm: jest.fn(), create: jest.fn() };
const mockReview = { validateProduct: jest.fn() };
jest.mock('../../db', () => ({}));
jest.mock('../../middleware/auth', () => ({ authenticate: (req, _res, next) => { req.user = { id: 'lead', role: 'agent' }; next(); } }));
jest.mock('../../services/creator-qualification-service', () => mockQ);
jest.mock('../../services/product-sheet-service', () => mockProducts);
jest.mock('../../services/catalog-to-validate', () => mockReview);
jest.mock('../../middleware/product-sheet-upload', () => ({ accept: [], withStoredFiles: (_req, _id, work) => work({}) }));

const app = express().use(express.json()).use(require('../../routes/market-delegation-supplier'));
const BASE = '/markets/KM';
const create = body => request(app).post(`${BASE}/local-products`).send(body);

beforeEach(() => {
  jest.clearAllMocks();
  mockProducts.create.mockResolvedValue({ product_ref: 'P1' });
  mockReview.validateProduct.mockResolvedValue({ approved: true });
});

test('sans draft_id, la création reste inchangée', async () => {
  expect((await create({ name: 'a' })).status).toBe(201);
  expect(mockQ.checkDraft).not.toHaveBeenCalled();
});

test('depuis une fiche de créateur : vérifiée avant, demandée après ; un refus ne crée rien', async () => {
  mockQ.checkDraft.mockResolvedValue({ supplierId: 's' });
  mockQ.request.mockResolvedValue({ status: 'PENDING' });
  expect((await create({ draft_id: 'd', supplier_id: 's' })).body.result.creator_qualification).toEqual({ status: 'PENDING' });
  mockQ.request.mockRejectedValue(new Error('panne'));
  expect((await create({ draft_id: 'd' })).body.result).toMatchObject({ product_ref: 'P1', creator_qualification: null });
  mockProducts.create.mockClear();
  mockQ.checkDraft.mockRejectedValue(Object.assign(new Error('non'), { status: 409, code: 'creator_draft_mismatch' }));
  expect((await create({ draft_id: 'd' })).status).toBe(409);
  expect(mockProducts.create).not.toHaveBeenCalled();
});

test('approbation, reprise et retrait', async () => {
  mockQ.activate.mockRejectedValue(new Error('panne'));
  expect((await request(app).post(`${BASE}/local-products/review/P1/validate`).send({})).body).toMatchObject({ approved: true, creator_qualification: null });
  mockQ.activate.mockResolvedValue({ status: 'ACTIVE' });
  expect((await request(app).post(`${BASE}/creator-qualifications/activate`).send({ product_ref: 'P1' })).body.creator_qualification).toEqual({ status: 'ACTIVE' });
  mockQ.resume.mockResolvedValue({ status: 'PENDING' });
  expect((await request(app).post(`${BASE}/creator-qualifications`).send({ draft_id: 'd', supplier_id: 's', product_ref: 'P1' })).body.creator_qualification).toEqual({ status: 'PENDING' });
  mockQ.revoke.mockResolvedValue({ status: 'REVOKED' });
  expect((await request(app).post(`${BASE}/creator-qualifications/q1/revoke`).send({ reason: 'x' })).body).toEqual({ status: 'REVOKED' });
  expect(mockQ.revoke.mock.calls[0].slice(1)).toEqual(['q1', 'x']);
});
