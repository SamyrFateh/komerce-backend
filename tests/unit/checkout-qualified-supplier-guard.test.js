/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { checkQualifiedCheckout } = require('../../services/checkout-qualified-supplier-guard');
const { SOURCE_STATUS } = require('../../services/supplier-source-resolution');

const supplierId = '91e387a9-8488-4ed0-92c7-274fd24bc82b';
const identity = { provider: 'local', version: 1, payload: { supplier_id: supplierId, supplier_sku: 'SKU-1' } };
const item = { product_id: 'p1', _resolved_sku_id: 'sku1', _fulfillment_source: 'IMPORT', quantity: 2 };
function context(overrides = {}) {
  return {
    client: { query: jest.fn().mockResolvedValue({ rows: [{ product_id: 'p1', sku_id: 'sku1', assigned_platform: 'local', supplier_sku: 'SKU-1', supplier_unit_ref: 'U1', supplier_order_identity: identity, ...overrides }] }) },
    resolve: jest.fn().mockResolvedValue({ status: SOURCE_STATUS.RESOLVED, mapping: { supplier_id: supplierId } }),
    evaluate: jest.fn().mockResolvedValue({ ready: true, supplier_unit_ref: 'U1', identity, money: { unit_price: 10, currency: 'EUR' }, canonical_unit_id: 'unit1' }),
    readContinuity: jest.fn().mockResolvedValue({ sellable: true }),
  };
}
describe('qualification checkout — garde réelle', () => {
  test('stock acquis : aucune lecture fournisseur', async () => {
    const ctx = context();
    expect(await checkQualifiedCheckout({ ...ctx, items: [{ ...item, _fulfillment_source: 'LOCAL_STOCK' }] })).toEqual({ ok: true });
    expect(ctx.client.query).not.toHaveBeenCalled();
  });
  test('importe API selon le parcours existant', async () => {
    const ctx = context({ assigned_platform: 'cj', supplier_order_identity: { provider: 'cj' } });
    expect(await checkQualifiedCheckout({ ...ctx, items: [item] })).toEqual({ ok: true });
    expect(ctx.readContinuity).not.toHaveBeenCalled();
  });
  test('agrège les quantités d’une même unité et vérifie continuité et prix', async () => {
    const ctx = context();
    expect(await checkQualifiedCheckout({ ...ctx, items: [item, { ...item, quantity: 3 }] })).toEqual({ ok: true });
    expect(ctx.evaluate).toHaveBeenCalledWith(expect.objectContaining({ quantity: 5, soldIdentity: identity }));
    expect(ctx.readContinuity).toHaveBeenCalledWith(expect.objectContaining({ supplierId, canonicalUnitId: 'unit1', group: expect.objectContaining({ quantity: 5, supplier_unit_price: 10, supplier_currency: 'EUR' }) }));
  });
  test('refuse l’identité manuelle absente', async () => {
    const ctx = context({ supplier_order_identity: null });
    expect(await checkQualifiedCheckout({ ...ctx, items: [item] })).toMatchObject({ ok: false, status: 409, body: { reason: 'MANUAL_SUPPLIER_IDENTITY_REQUIRED' } });
    expect(ctx.resolve).not.toHaveBeenCalled();
  });
  test('refuse le Hub comme vendeur', async () => {
    const ctx = context();
    ctx.resolve.mockResolvedValue({ status: SOURCE_STATUS.RESOLVED, mapping: { supplier_id: supplierId, system_key: 'central_hub' } });
    expect(await checkQualifiedCheckout({ ...ctx, items: [item] })).toMatchObject({ ok: false, status: 409, body: { reason: 'MANUAL_SUPPLIER_MAPPING_REQUIRED' } });
    expect(ctx.evaluate).not.toHaveBeenCalled();
  });
  test('refuse une continuité expirée', async () => {
    const ctx = context();
    ctx.readContinuity.mockResolvedValue({ sellable: false, reason: 'OBSERVATION_EXPIRED' });
    expect(await checkQualifiedCheckout({ ...ctx, items: [item] })).toMatchObject({ ok: false, status: 409, body: { reason: 'OBSERVATION_EXPIRED' } });
  });
  test('refuse une identité changée avant continuité', async () => {
    const ctx = context();
    ctx.evaluate.mockResolvedValue({ ready: true, supplier_unit_ref: 'U2', identity });
    expect(await checkQualifiedCheckout({ ...ctx, items: [item] })).toMatchObject({ ok: false, status: 409, body: { reason: 'MANUAL_UNIT_IDENTITY_CHANGED' } });
    expect(ctx.readContinuity).not.toHaveBeenCalled();
  });
});

describe('pas de vente importée sans vrai fournisseur (#5427)', () => {
  const { checkQualifiedCheckout } = require('../../services/checkout-qualified-supplier-guard');
  const item = { product_id: 'p1', quantity: 1, _fulfillment_source: 'IMPORT' };
  const run = (resolved, offer = false, line = item) => checkQualifiedCheckout({
    client: { query: jest.fn(async sql => ({ rows: /supplier_local_offers/.test(sql) ? (offer ? [{}] : []) : [{ product_id: 'p1', procurement_supplier_id: null }] })) },
    items: [line], resolve: async () => resolved,
  });
  const ok = { status: 'RESOLVED', mapping: { supplier_id: 's1' } };
  test('source réelle acceptée', async () => expect((await run(ok)).ok).toBe(true));
  test.each([
    { status: 'UNRESOLVED', mapping: null },
    { status: 'AMBIGUOUS', mapping: null },
    { status: 'RESOLVED', mapping: { supplier_id: 'hub', system_key: 'central_hub' } },
  ])('refus %o', async resolved => expect((await run(resolved)).body.reason).toBe('SUPPLIER_SOURCE_REQUIRED'));
  test('offre locale approuvée conservée', async () => expect((await run({ status: 'UNRESOLVED' }, true)).ok).toBe(true));
  test('stock local sans fournisseur conservé', async () => expect((await run({ status: 'UNRESOLVED' }, false, { ...item, _fulfillment_source: 'LOCAL_STOCK' })).ok).toBe(true));
});
