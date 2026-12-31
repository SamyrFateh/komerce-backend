'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

jest.mock('../../services/order-status-machine', () => ({ appendOrderHistoryNote: jest.fn() }));
jest.mock('../../services/pickup-secret-service', () => ({ ensureSecretGenerated: jest.fn() }));
jest.mock('../../services/wallet-service', () => ({ debit: jest.fn() }));
jest.mock('../../services/local-stock-service', () => ({
  FULFILLMENT_SOURCE: { LOCAL_STOCK: 'LOCAL_STOCK', IMPORT: 'IMPORT' },
  allocateForOrderItem: jest.fn(),
}));
jest.mock('../../utils/logger', () => ({ child: () => ({ error: jest.fn() }) }));

const walletService = require('../../services/wallet-service');
const {
  applyWalletDebit,
  insertOrderItemsWithStock,
  insertOrderRow,
} = require('../../services/order-checkout-persistence');

beforeEach(() => jest.clearAllMocks());

describe('order-checkout-persistence', () => {
  test('applyWalletDebit marché XAF : débit dans la devise du wallet, équivalent KMF sur la commande', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    walletService.debit.mockResolvedValue({ transaction_id: 'wtx2' });

    await applyWalletDebit(client, {
      userId: 'u1', amountKmf: 750, walletDebit: 1000, walletCurrency: 'XAF', orderId: 'o2', orderReference: 'ORD-2',
    });

    expect(walletService.debit).toHaveBeenCalledWith(client, expect.objectContaining({ amountKmf: 1000, currency: 'XAF' }));
    expect(client.query).toHaveBeenCalledWith('UPDATE orders SET wallet_applied_kmf = $1 WHERE id = $2', [750, 'o2']);
  });

  test('refuse une ligne sans fulfillment_source canonique avant toute écriture', async () => {
    const client = { query: jest.fn() };

    await expect(insertOrderItemsWithStock(client, {
      items: [{ product_id: 'p1', quantity: 1, _effective_unit_price_kmf: 1000 }],
      productMap: { p1: { id: 'p1', category: 'beauty' } },
      order: { id: 'o1' },
      relais: { id: 'r1', market_id: 'm1' },
    })).rejects.toMatchObject({ code: 'fulfillment_source_invalid' });

    expect(client.query).not.toHaveBeenCalled();
  });

  test('applyWalletDebit délègue au wallet puis persiste seulement le montant appliqué sur orders', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    walletService.debit.mockResolvedValue({ transaction_id: 'wtx1' });

    await applyWalletDebit(client, {
      userId: 'u1', amountKmf: 2500, orderId: 'o1', orderReference: 'ORD-1',
    });

    expect(walletService.debit).toHaveBeenCalledWith(client, {
      userId: 'u1',
      amountKmf: 2500,
      reason: 'checkout',
      referenceId: 'o1',
      idempotencyKey: 'checkout_o1',
      note: 'Wallet appliqué à commande ORD-1',
    });
    expect(client.query).toHaveBeenCalledWith(
      'UPDATE orders SET wallet_applied_kmf = $1 WHERE id = $2',
      [2500, 'o1']
    );
  });
});

function params(extra = {}) {
  return {
    reference: 'KOM-1', userId: 'u', recipientId: 'r', relaisId: 'rel', trackingPhone: '+269',
    totalKmf: 1000, totalEur: 2.03, paymentMode: 'stripe_eur', stripePaymentIntent: null, cashRefCode: null,
    confectionType: null, confectionDelayDays: 0, moduleRetouche: false,
    costEstimatedKmf: 500, marginEstimatedPct: 10, discountPct: 0, discountKmf: 0, loyaltyLabel: null,
    destinationIsland: 'GC', routingMode: 'direct', transitHub: null, transportPriceKmf: 90,
    pickupCodeRecipient: null, pickupCodeRecipientUserId: null,
    displayAmount: null, displayCurrency: null, displayMeta: null, marketId: 'm1',
    ...extra,
  };
}

describe('insertOrderRow — snapshot de tarif transport', () => {
  test('persiste le snapshot en JSON dans la colonne dédiée (index 39 sur 42 paramètres)', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'o1' }] }) };
    const snap = { version: 1, pivot_currency: 'EUR', tariff_lines: [{ rate_id: 'x' }] };
    await insertOrderRow(client, params({ transportPricingSnapshot: snap }));
    const [sql, values] = client.query.mock.calls[0];
    expect(sql).toMatch(/transport_pricing_snapshot/);
    expect(values).toHaveLength(42);
    expect(JSON.parse(values[39])).toEqual(snap);
    expect(values[38]).toBe('m1');
    expect(values[41]).toBeNull(); // aucun groupe lorsque les vagues sont désactivées
  });

  test('rattache la vague au même INSERT transactionnel sans changer les anciens paramètres', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'o1' }] }) };
    await insertOrderRow(client, params({ deliveryWaveId: 'wave-uuid' }));
    const [sql, values] = client.query.mock.calls[0];
    expect(sql).toMatch(/delivery_wave_id/);
    expect(sql).toMatch(/\$42/);
    expect(values).toHaveLength(42);
    expect(values[41]).toBe('wave-uuid');
  });

  test('sans snapshot (pas de ligne import) : NULL, jamais un objet vide inventé', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'o1' }] }) };
    await insertOrderRow(client, params());
    expect(client.query.mock.calls[0][1][39]).toBeNull();
  });
});

describe('insertOrderRow — estimation de coût inconnue', () => {
  test('coût et marge estimés NULL (taux AED non approuvé) : persistés NULL, pas 0', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'o1' }] }) };
    await insertOrderRow(client, params({ costEstimatedKmf: null, marginEstimatedPct: null, discountPct: 7, discountKmf: 70 }));
    const values = client.query.mock.calls[0][1];
    const i = values.indexOf(7);
    expect(values.slice(i - 2, i)).toEqual([null, null]); // coût et marge estimés
    expect(values[i + 1]).toBe(70);
  });
});

test('la ligne garde le prix accepté dans la monnaie du marché, NULL sans prix local', async () => {
  jest.doMock('../../services/customs-classification', () => ({ resolveFrozenClassification: jest.fn().mockResolvedValue({}) }));
  const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'oi' }] }) };
  const item = { product_id: 'p', quantity: 1, _fulfillment_source: 'IMPORT', _effective_unit_price_kmf: 14990 };
  await insertOrderItemsWithStock(client, { productMap: { p: {} }, order: { id: 'o', reference: 'K7A78R6' }, relais: {},
    items: [{ ...item, _market_price_snapshot: { local_effective_amount: 19987, local_currency: 'XAF' } }, item] });
  const inserts = client.query.mock.calls.filter(([sql]) => /INSERT INTO order_items/.test(sql)).map(([, values]) => values.slice(-2));
  expect(inserts).toEqual([[19987, 'XAF'], [null, null]]);
});

test('expose la garde commune d’allocation locale pour les commandes de remplacement', () => {
  expect(require('../../services/order-checkout-persistence').requireOrderLocalStockAllocation).toEqual(expect.any(Function));
});

test('V2 freezes the reserved quantity in the INSERT and refuses mismatched totals before SQL',async()=>{
  const client={query:jest.fn().mockResolvedValue({rows:[{id:'o1'}]})};
  const reference='KM-MO01-B7Q4X00';
  await expect(insertOrderRow(client,params({reference,referenceV2UnitCount:100}))).rejects.toThrow('ORDER_REFERENCE_V2_PERSISTENCE_CONTRACT_MISMATCH');
  expect(client.query).not.toHaveBeenCalled();
  await insertOrderRow(client,params({reference,referenceV2UnitCount:2}));
  expect(client.query.mock.calls[0][0]).toContain('reference_v2_unit_count');
  expect(client.query.mock.calls[0][1].at(-1)).toBe(2);
  client.query.mockClear();
  await expect(insertOrderItemsWithStock(client,{items:[{quantity:1}],order:{reference,reference_v2_unit_count:2},referenceV2Enabled:true})).rejects.toThrow('ORDER_REFERENCE_V2_UNIT_RESERVATION_INCOMPLETE');
  expect(client.query).not.toHaveBeenCalled();
});
