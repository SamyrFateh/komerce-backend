/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db', () => ({ query: jest.fn(), withTransaction: jest.fn() }));
jest.mock('../../services/client-request-order-service', () => ({ accepted: jest.fn(), ready: jest.fn(), orderOf: jest.fn(), buildFiche: jest.fn(async () => ({ productId: 'prod1', sku: 'D-1-1' })) }));
jest.mock('../../services/catalog-private-product-service', () => ({ assignSupplier: jest.fn() }));
jest.mock('../../services/supplier-registry-service', () => ({ requireSupplier: jest.fn(), linkProduct: jest.fn() }));
jest.mock('../../services/sourcing-human-supplier-qualification', () => ({ validateInput: jest.fn(), validateProof: jest.fn(), qualifyHumanSupplierUnit: jest.fn() }));
jest.mock('../../services/sourcing-qualified-continuity-write', () => ({ operate: jest.fn() }));
const db = require('../../db');
const orders = require('../../services/client-request-order-service');
const registry = require('../../services/supplier-registry-service');
const qualification = require('../../services/sourcing-human-supplier-qualification');
const continuity = require('../../services/sourcing-qualified-continuity-write');
const service = require('../../services/client-request-supplier-service');

const later = new Date(Date.now() + 10 * 86400000);
const q = { query: jest.fn(async sql => {
  if (/FROM client_requests/.test(sql)) return { rows: [{ id: 'req1', reference: 'D-1', status: 'open' }] };
  if (/FROM client_request_consultations/.test(sql)) return { rows: [{ supplier_id: 's1', cost_amount: '65', cost_currency: 'EUR' }] };
  return { rows: [{ id: 's1', name: 'Garage' }] };
}) };
const input = { ref: 'D-1', supplierId: 's1', price: 42000, currency: 'XAF', proof: {}, actor: { id: 'a' } };

beforeEach(() => {
  jest.clearAllMocks();
  db.withTransaction.mockImplementation(work => work(q));
  orders.accepted.mockResolvedValue({ consultation_id: 'c1', valid_until: later });
  registry.requireSupplier.mockResolvedValue({ id: 's1', is_active: true, platform: 'whatsapp' });
  continuity.operate.mockResolvedValue({ policy: {}, review_token: 't' });
});

test('préremplit depuis la réponse du fournisseur', async () => {
  await expect(service.read('D-1', q)).resolves.toMatchObject({ validated: false, supplier_id: 's1', price: 65, currency: 'EUR' });
  orders.ready.mockResolvedValueOnce('prod1');
  await expect(service.read('D-1', q)).resolves.toEqual({ validated: true });
});
test('fiche, fournisseur, preuve puis approbation', async () => {
  continuity.operate.mockResolvedValueOnce({ policy: null });
  await expect(service.validate(input)).resolves.toEqual({ validated: true, sku: 'D-1-1' });
  expect(registry.linkProduct).toHaveBeenCalledWith(q, { supplierId: 's1', productId: 'prod1', supplierSku: 'D-1-1' });
  expect(qualification.qualifyHumanSupplierUnit).toHaveBeenCalled();
  expect(continuity.operate.mock.calls.map(c => c[0].action)).toEqual(['review', 'policy', 'review', 'approve']);
});
test.each([
  ['PROPOSAL_NOT_ACCEPTED', () => orders.accepted.mockResolvedValue(null)],
  ['PROPOSAL_SUPPLIER_EXPIRED', () => orders.accepted.mockResolvedValue({ valid_until: new Date(0) })],
  ['REQUEST_ALREADY_ORDERED', () => orders.orderOf.mockResolvedValueOnce('KM1')],
  ['SUPPLIER_NOT_MANUAL', () => registry.requireSupplier.mockResolvedValue({ is_active: true, platform: 'cj' })],
])('refuse %s sans rien qualifier', async (code, arrange) => {
  arrange();
  await expect(service.validate(input)).rejects.toMatchObject({ code });
  expect(qualification.qualifyHumanSupplierUnit).not.toHaveBeenCalled();
});
