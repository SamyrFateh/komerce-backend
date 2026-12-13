'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { applyHumanSupplierIdentityToSku } = require('../../services/catalog-promotion');

const S = '11111111-1111-4111-8111-111111111111';
const identity = { provider: 'local', version: 1, payload: { supplier_id: S, supplier_unit_ref: 'human-1' } };
const clientWith = (row) => ({ query: jest.fn(async (sql) => (sql.includes('SELECT id') ? { rows: row ? [row] : [] } : { rows: [] })) });
const args = { productId: 'p', skuId: 's', supplierSku: 'SKU', supplierUnitRef: 'human-1', identity };

test('pose identité + ref sur un SKU actif sans identité', async () => {
  const c = clientWith({ id: 's', supplier_sku: null, supplier_unit_ref: null, supplier_order_identity: null });
  await expect(applyHumanSupplierIdentityToSku(c, args)).resolves.toMatchObject({ supplier_unit_ref: 'human-1' });
  expect(c.query.mock.calls.at(-1)[0]).toMatch(/UPDATE product_skus/);
});
test('idempotent sur la même identité', async () => {
  const c = clientWith({ id: 's', supplier_sku: 'SKU', supplier_unit_ref: 'human-1', supplier_order_identity: identity });
  await expect(applyHumanSupplierIdentityToSku(c, args)).resolves.toBeTruthy();
});
test.each([
  [{ id: 's', supplier_sku: null, supplier_unit_ref: null, supplier_order_identity: { ...identity, payload: { ...identity.payload, supplier_id: 'other' } } }, 'SKU_IDENTITY_CONFLICT'],
  [{ id: 's', supplier_sku: 'AUTRE', supplier_unit_ref: null, supplier_order_identity: null }, 'SKU_IDENTITY_CONFLICT'],
  [null, 'SKU_NOT_FOUND'],
])('refus %j', async (row, code) => {
  await expect(applyHumanSupplierIdentityToSku(clientWith(row), args)).rejects.toMatchObject({ code });
});
test('refuse un provider non humain', async () => {
  await expect(applyHumanSupplierIdentityToSku(clientWith(null), { ...args, identity: { ...identity, provider: 'cj' } })).rejects.toMatchObject({ code: 'HUMAN_IDENTITY_PROVIDER_INVALID' });
});
