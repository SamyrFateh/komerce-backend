/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { checkQualifiedPayment } = require('../../services/payment-qualified-supplier-guard');
describe('qualification paiement — garde réelle', () => {
  test('refuse une commande sans article sans appeler le checkout', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const check = jest.fn();
    expect(await checkQualifiedPayment({ client, orderId: 'o1', check })).toMatchObject({ ok: false, status: 409, body: { reason: 'ORDER_ITEMS_REQUIRED' } });
    expect(check).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('FROM order_items WHERE order_id=$1'), ['o1']);
  });
  test('transmet les quantités et sources persistées et propage exactement un refus', async () => {
    const items = [{ product_id: 'p1', _resolved_sku_id: 'sku1', quantity: 3, _fulfillment_source: 'IMPORT' }];
    const client = { query: jest.fn().mockResolvedValue({ rows: items }) };
    const refused = { ok: false, status: 409, body: { reason: 'OBSERVATION_EXPIRED' } };
    const check = jest.fn().mockResolvedValue(refused);
    expect(await checkQualifiedPayment({ client, orderId: 'o1', check })).toEqual(refused);
    expect(check).toHaveBeenCalledWith({ client, items });
  });
  test('stock déjà acquis : aucune requête de qualification fournisseur', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ product_id: 'p1', quantity: 2, _fulfillment_source: 'LOCAL_STOCK' }] }) };
    expect(await checkQualifiedPayment({ client, orderId: 'o1' })).toEqual({ ok: true });
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});
