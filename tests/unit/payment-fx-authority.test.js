'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 *
 * Paiement & autorité FX : le montant EUR d'une commande vient du snapshot FX (autorité, pivot EUR),
 * jamais d'une lecture finance_config ni d'un repli.
 */
const fs = require('fs');
const path = require('path');

jest.mock('../../db', () => ({ query: jest.fn() }));

const read = (p) => fs.readFileSync(path.join(__dirname, '../../', p), 'utf8');

describe('Payment & FX Authority', () => {
  test('getAuthoritativeRates ne lit plus finance_config : il s\'appuie sur l\'autorité FX', () => {
    const src = read('utils/rates.js');
    expect(src).toContain("require('../services/fx-authority')");
    expect(src).not.toMatch(/FROM finance_config/);
  });

  test('le boundary checkout passe par le snapshot FX du service (cash KMF compris), sans garde locale', () => {
    const route = read('routes/orders/create.js');
    expect(route).not.toContain('EUR_PAYMENT_MODES');
    expect(route).not.toContain('getAuthoritativeRates');
    const svc = read('services/order-checkout-service.js');
    expect(svc).toContain('buildOrderFxSnapshot(');
    expect(svc).toContain('fx_rate_unavailable');
  });
});

describe('projection d’affichage en monnaie du marché', () => {
  const fx = require('../../services/fx-authority');
  const client = currency => ({ query: jest.fn(async sql => (/FROM markets/.test(sql) ? { rows: currency ? [{ currency }] : [] } : { rows: [] })) });
  test('Comores ou marché inconnu : réponse inchangée', async () => {
    const payload = { total_kmf: '750' };
    expect(await fx.withLocalAmounts(client('KMF'), 'KM', payload)).toBe(payload);
    expect(await fx.withLocalAmounts(client(null), 'ZZ', payload)).toBe(payload);
  });
});

describe('projection locale des montants KMF (marché CFA)', () => {
  const { localAmountProjection } = require('../../services/fx-authority');
  const client = { query: async (sql, params) => (/FROM markets/.test(sql) ? { rows: [{ currency: 'XAF' }] }
    : { rows: [{ rate: params[0] === 'XAF' ? '655.957' : '491.96775' }] }) };

  test('chaque montant *_kmf est projeté en XAF à la parité fixe', async () => {
    const projection = await localAmountProjection(client, 'CG', { invoice: { amount_kmf: '45000' }, lines: [{ total_kmf: 750 }] });
    expect(projection).toEqual({ currency: 'XAF', kmf_per_unit: 0.75, amounts: { 45000: '60000', 750: '1000' } });
  });
});
