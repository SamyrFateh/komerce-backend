/**
 * @komerce-test
 * @feature       logistics
 * @domain        security
 * @role          Un agent relais ne lit ni la vue centrale de tous les pays, ni la facture d'un autre relais.
 * @test-requires none
 */
'use strict';
const express = require('express');
const request = require('supertest');
const mockUser = { id: 'agent-1', role: 'agent_relais' };
const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...a) => mockQuery(...a) }));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = mockUser; next(); },
  requireRole: roles => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'role' })),
}));
const mockIssue = jest.fn();
jest.mock('../../services/invoice-service', () => ({ issueInvoice: (...a) => mockIssue(...a), getOrCreateInvoice: jest.fn(), listInvoices: jest.fn(), generateHTML: jest.fn() }));
jest.mock('../../services/parcel-auto-create-service', () => ({ confirmCashAndCreateParcel: jest.fn(), createParcelManually: jest.fn() }));
const app = express();
app.use('/orders', require('../../routes/order-api-v2'));
app.use('/ops', require('../../routes/ops-api'));
app.use('/invoices', require('../../routes/invoices'));
const ID = '11111111-1111-4111-8111-111111111111';
beforeEach(() => { mockQuery.mockReset(); mockIssue.mockReset(); mockUser.role = 'agent_relais'; });

test.each(['/orders', '/orders/pending-cash', '/orders/ready-for-parcel', '/orders/KM-1', '/ops/global', '/ops/invoices', '/ops/reconciliation', '/ops/alerts'])(
  'lecture centrale refusée à l’agent relais : %s', async path => {
    expect((await request(app).get(path)).status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });
test('création manuelle de colis refusée à l’agent relais', async () => {
  expect((await request(app).post('/orders/KM-1/create-parcel')).status).toBe(403);
});
test('facture : celle de son relais s’ouvre, celle d’un autre relais est introuvable', async () => {
  mockIssue.mockResolvedValue({ pdf_filename: 'f.pdf', pdf_content: Buffer.from('x') });
  mockQuery.mockResolvedValueOnce({ rows: [] });
  expect((await request(app).get(`/invoices/${ID}/download`)).status).toBe(404);
  expect(mockIssue).not.toHaveBeenCalled();
  mockQuery.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
  expect((await request(app).get(`/invoices/${ID}/download`)).status).toBe(200);
  expect(mockQuery.mock.calls[1][1]).toEqual([ID, 'agent-1']);
});
test('facture d’une commande inconnue : 404, commande non payée : 400', async () => {
  mockUser.role = 'admin';
  mockIssue.mockRejectedValueOnce(new Error('Commande x introuvable'));
  expect((await request(app).get(`/invoices/${ID}/download`)).status).toBe(404);
  mockIssue.mockRejectedValueOnce(new Error('Commande x non payée (status: pending)'));
  expect((await request(app).get(`/invoices/${ID}/download`)).status).toBe(400);
});
