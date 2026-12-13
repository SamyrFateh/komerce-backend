'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const mockDb = {
  query: jest.fn(),
  getClient: jest.fn(),
};
const mockAdapter = {
  name: 'orange_money',
  marketCode: 'CM',
  label: 'Orange Money',
  requiresMsisdn: false,
  isConfigured: jest.fn(() => true),
  publicConfig: jest.fn(() => ({
    provider: 'orange_money', label: 'Orange Money', market_code: 'CM',
    requires_msisdn: false, configured: true, flow: 'redirect',
  })),
  initiate: jest.fn(),
  getStatus: jest.fn(),
};

jest.mock('../../db', () => mockDb);
jest.mock('../../utils/logger', () => ({
  child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('../../utils/currency', () => ({
  projectAmount: jest.fn(),
  roundToMinorUnit: jest.fn((n) => Math.round(n)),
}));
jest.mock('../../services/mobile-money/registry', () => ({
  getAdapter: jest.fn(() => mockAdapter),
}));
jest.mock('../../services/order-payment-confirmation', () => ({ confirmPaymentCycle: jest.fn() }));
jest.mock('../../services/order-mutation-service', () => ({ appendOrderNote: jest.fn() }));
jest.mock('../../utils/alerts', () => ({ createAlert: jest.fn() }));
jest.mock('../../services/pickup-secret-service', () => ({
  generateAndStoreSecret: jest.fn(),
  cacheCodeForReveal: jest.fn(() => Promise.resolve()),
}));

const currency = require('../../utils/currency');
const mobileMoney = require('../../services/payment-mobile-money');

function q(rows) { return Promise.resolve({ rows }); }

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.query.mockReset();
  mockDb.getClient.mockReset();
  mockAdapter.getStatus.mockReset();
  mockAdapter.initiate.mockReset();
  mockAdapter.isConfigured.mockReturnValue(true);
  process.env.PUBLIC_BASE_URL = 'https://staging.komerce.test';
});

describe('Mobile Money amount contract', () => {
  test('rejette montant provider différent du snapshot figé', () => {
    const tx = { amount_minor: 13280, minor_unit: 0, currency: 'XAF' };
    expect(mobileMoney.providerContractMatches(tx, { amount: 13280, currency: 'XAF' })).toEqual({ ok: true });
    expect(mobileMoney.providerContractMatches(tx, { amount: 13281, currency: 'XAF' })).toEqual({ ok: false, reason: 'amount_mismatch' });
    expect(mobileMoney.providerContractMatches(tx, { amount: 13280, currency: 'EUR' })).toEqual({ ok: false, reason: 'currency_mismatch' });
  });

  test.each([
    [{ currency: 'XAF' }, 'amount_missing'],
    [{ amount: 13280 }, 'currency_missing'],
  ])('refuse un succès sans preuve complète du prestataire', (proof, reason) => {
    const tx = { amount_minor: 13280, minor_unit: 0, currency: 'XAF' };
    expect(mobileMoney.providerContractMatches(tx, { status: 'succeeded', ...proof }))
      .toEqual({ ok: false, reason });
  });

  test('le contrat MTN sandbox exige une preuve au départ et au retour', () => {
    const tx = {
      provider: 'mtn_momo', amount_minor: 13280, minor_unit: 0, currency: 'XAF',
      provider_payload: { provider: { sandbox_transport: true } },
    };
    const proof = { status: 'succeeded', safePayload: { sandbox_transport: true } };
    expect(mobileMoney.providerContractMatches(tx, proof)).toEqual({ ok: true });
    expect(mobileMoney.providerContractMatches({ ...tx, provider_payload: {} }, proof))
      .toEqual({ ok: false, reason: 'amount_missing' });
  });

  test('absence montant/devise dans un status provider ne fabrique pas de mismatch', () => {
    const tx = { amount_minor: 13280, minor_unit: 0, currency: 'XAF' };
    expect(mobileMoney.providerContractMatches(tx, {})).toEqual({ ok: true });
  });
});

describe('getAvailability', () => {
  test('provider DB + adapter runtime configuré = disponible', async () => {
    mockDb.query.mockResolvedValueOnce({ rows: [{
      market_id: 'market-cm', market_code: 'CM', market_name: 'Cameroun',
      market_currency: 'XAF', minor_unit: 0,
      provider: 'orange_money', payment_currency: 'XAF', priority: 10,
    }] });

    await expect(mobileMoney.getAvailability('cm')).resolves.toEqual({
      market_code: 'CM', currency: 'XAF', available: true, reason: null,
      provider: 'orange_money', label: 'Orange Money',
      requires_msisdn: false, flow: 'redirect',
    });
  });

  test('a provider from another market is never advertised even in the same currency',async()=>{
    mockDb.query.mockResolvedValueOnce({rows:[{market_code:'CG',market_currency:'XAF',provider:'orange_money',payment_currency:'XAF'}]});
    await expect(mobileMoney.getAvailability('CG')).resolves.toMatchObject({available:false,reason:'provider_market_mismatch'});
    expect(mockDb.query.mock.calls[0][0]).toContain("m.lifecycle_status = 'ACTIVE'");
  });

  test('provider activé en DB mais secrets absents = fail-closed', async () => {
    mockAdapter.isConfigured.mockReturnValue(false);
    mockDb.query.mockResolvedValueOnce({ rows: [{
      market_id: 'market-cm', market_code: 'CM', market_name: 'Cameroun',
      market_currency: 'XAF', minor_unit: 0,
      provider: 'orange_money', payment_currency: 'XAF', priority: 10,
    }] });

    const result = await mobileMoney.getAvailability('CM');
    expect(result.available).toBe(false);
    expect(result.reason).toBe('provider_not_configured');
  });
});

describe('initiateMobileMoney', () => {
  const order = {
    id: 'order-1', reference: 'K-CM-001', user_id: 'user-1',
    payment_mode: 'mobile_money', payment_status: 'pending',
    total_kmf: 10000, market_id: 'market-cm', relais_id: 'relay-cm',
    fx_snapshot: { market: { currency: 'XAF', amount: 13334.1, amount_text: '13334.1', minor_unit: 0 } },
    market_code: 'CM', market_currency: 'XAF', market_minor_unit: 0,
  };

  test('a cross-market provider cannot initiate a payment',async()=>{
    mockDb.query.mockImplementationOnce(()=>q([{...order,market_code:'CG',market_id:'market-cg'}]))
      .mockImplementationOnce(()=>q([{provider:'orange_money',currency:'XAF',market_code:'CG',market_currency:'XAF',minor_unit:0}]));
    await expect(mobileMoney.initiateMobileMoney({orderReference:order.reference})).rejects.toMatchObject({code:'mobile_money_provider_market_mismatch',statusCode:409});
    expect(mockAdapter.initiate).not.toHaveBeenCalled();
    expect(mockDb.query).toHaveBeenCalledTimes(2);
  });

  test('projette côté serveur puis fige le montant avant appel provider', async () => {
    mockAdapter.initiate.mockResolvedValueOnce({
      externalTransactionId: 'PAY-1', status: 'pending', providerStatus: 'PENDING',
      safePayload: {}, clientAction: { type: 'redirect', url: 'https://orange.test/pay/PAY-1' },
    });

    mockDb.query
      .mockImplementationOnce(() => q([order])) // load order
      .mockImplementationOnce(() => q([{ // provider market
        provider: 'orange_money', currency: 'XAF', priority: 10,
        market_code: 'CM', market_currency: 'XAF', minor_unit: 0,
      }]))
      .mockImplementationOnce(() => q([])) // no active attempt
      .mockImplementationOnce(() => q([{ // INSERT transaction
        id: '11111111-1111-4111-8111-111111111111', order_id: 'order-1', market_id: 'market-cm',
        provider: 'orange_money', msisdn: null, currency: 'XAF', minor_unit: 0,
        amount_minor: 13334, status: 'initiated', provider_payload: {},
      }]))
      .mockImplementationOnce(() => q([{ // UPDATE provider result
        id: '11111111-1111-4111-8111-111111111111', order_id: 'order-1', market_id: 'market-cm',
        provider: 'orange_money', currency: 'XAF', minor_unit: 0, amount_minor: 13334,
        external_transaction_id: 'PAY-1', status: 'pending', provider_status: 'PENDING',
        provider_payload: { client_action: { type: 'redirect', url: 'https://orange.test/pay/PAY-1' } },
      }]));

    const result = await mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' });

    expect(currency.projectAmount).not.toHaveBeenCalled(); // montant figé à la commande, jamais reconverti
    expect(mockAdapter.initiate).toHaveBeenCalledWith(expect.objectContaining({
      orderReference: 'K-CM-001',
      amount: 13334,
      currency: 'XAF',
      idempotencyRef: '11111111-1111-4111-8111-111111111111', // clé déterministe = id de tentative
    }));
    expect(result.transaction.amount).toBe(13334);
    expect(result.transaction.currency).toBe('XAF');
    expect(result.transaction.client_action.type).toBe('redirect');
  });

  test('replay réseau réutilise la tentative active et ne rappelle pas le provider', async () => {
    mockDb.query
      .mockImplementationOnce(() => q([order]))
      .mockImplementationOnce(() => q([{
        provider: 'orange_money', currency: 'XAF', priority: 10,
        market_code: 'CM', market_currency: 'XAF', minor_unit: 0,
      }]))
      .mockImplementationOnce(() => q([{
        id: '22222222-2222-4222-8222-222222222222', order_id: 'order-1',
        provider: 'orange_money', currency: 'XAF', minor_unit: 0, amount_minor: 13334,
        status: 'pending', provider_status: 'PENDING', order_reference: 'K-CM-001',
        provider_payload: { client_action: { type: 'redirect', url: 'https://orange.test/pay/existing' } },
      }]));

    const result = await mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' });
    expect(result.reused).toBe(true);
    expect(result.transaction.id).toBe('22222222-2222-4222-8222-222222222222');
    expect(mockAdapter.initiate).not.toHaveBeenCalled();
    expect(currency.projectAmount).not.toHaveBeenCalled();
  });
});

describe('initiation sans réponse : état uncertain', () => {
  const order = {
    id: 'order-1', reference: 'K-CM-001', user_id: 'user-1',
    payment_mode: 'mobile_money', payment_status: 'pending',
    total_kmf: 10000, market_id: 'market-cm', relais_id: 'relay-cm',
    fx_snapshot: { market: { currency: 'XAF', amount: 13334, amount_text: '13334', minor_unit: 0 } },
    market_code: 'CM', market_currency: 'XAF', market_minor_unit: 0,
  };
  const providerRow = { provider: 'orange_money', currency: 'XAF', priority: 10, market_code: 'CM', market_currency: 'XAF', minor_unit: 0 };
  const alerts = () => require('../../utils/alerts').createAlert;

  function arrange(initiateError) {
    mockAdapter.initiate.mockReset();
    mockAdapter.initiate.mockRejectedValueOnce(initiateError);
    alerts().mockReset();
    alerts().mockResolvedValue(undefined);
    mockDb.query.mockReset();
    mockDb.query
      .mockImplementationOnce(() => q([order]))
      .mockImplementationOnce(() => q([providerRow]))
      .mockImplementationOnce(() => q([])) // aucune tentative active
      .mockImplementationOnce(() => q([{ id: '44444444-4444-4444-8444-444444444444', order_id: 'order-1', provider: 'orange_money', status: 'initiated' }]))
      .mockImplementation(() => q([]));
  }
  const updates = () => mockDb.query.mock.calls.filter(([sql]) => String(sql).includes('UPDATE mobile_money_transactions'));

  test('timeout : uncertain + alerte, jamais failed, un seul appel provider', async () => {
    arrange(Object.assign(new Error('SUPPLIER_TIMEOUT:15000ms'), { code: 'SUPPLIER_TIMEOUT' }));
    await expect(mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' })).rejects.toMatchObject({ code: 'mobile_money_initiation_uncertain' });
    expect(updates()).toHaveLength(1);
    expect(updates()[0][0]).toContain("'uncertain'");
    expect(updates()[0][0]).not.toContain("'failed'");
    expect(alerts()).toHaveBeenCalledWith(mockDb, expect.objectContaining({ type: 'mobile_money_initiation_uncertain' }));
    expect(mockAdapter.initiate).toHaveBeenCalledTimes(1);
  });

  test('5xx (httpStatus KartaPay/Orange) : uncertain', async () => {
    arrange(Object.assign(new Error('HTTP 503'), { code: 'orange_money_http_error', httpStatus: 503 }));
    await expect(mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' })).rejects.toMatchObject({ code: 'mobile_money_initiation_uncertain' });
    expect(updates()[0][0]).toContain("'uncertain'");
  });

  test('échec en phase auth (avant création) : failed, jamais uncertain', async () => {
    arrange(Object.assign(new Error('SUPPLIER_TIMEOUT:15000ms'), { code: 'SUPPLIER_TIMEOUT', phase: 'auth' }));
    await expect(mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' })).rejects.toMatchObject({ code: 'SUPPLIER_TIMEOUT' });
    expect(updates()[0][0]).toContain("'failed'");
    expect(alerts()).not.toHaveBeenCalled();
  });

  test('429 : failed, pas d alerte d incertitude', async () => {
    arrange(Object.assign(new Error('HTTP 429'), { code: 'orange_money_http_error', httpStatus: 429 }));
    await expect(mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' })).rejects.toMatchObject({ code: 'orange_money_http_error' });
    expect(updates()[0][0]).toContain("'failed'");
    expect(alerts()).not.toHaveBeenCalled();
  });

  test('4xx : failed', async () => {
    arrange(Object.assign(new Error('HTTP 400'), { code: 'orange_money_http_error', httpStatus: 400 }));
    await expect(mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' })).rejects.toMatchObject({ code: 'orange_money_http_error' });
    expect(updates()[0][0]).toContain("'failed'");
  });

  test('nouvelle tentative refusée tant qu une tentative est uncertain', async () => {
    mockAdapter.initiate.mockReset();
    mockDb.query.mockReset();
    mockDb.query
      .mockImplementationOnce(() => q([order]))
      .mockImplementationOnce(() => q([providerRow]))
      .mockImplementationOnce(() => q([{ id: 'tx-u', status: 'uncertain' }]));
    await expect(mobileMoney.initiateMobileMoney({ orderReference: 'K-CM-001' })).rejects.toMatchObject({ code: 'mobile_money_attempt_uncertain', statusCode: 409 });
    expect(mockAdapter.initiate).not.toHaveBeenCalled();
  });

  test('callback : un provider confirmant le succès finalise une transaction uncertain', async () => {
    const tx = { id: '55555555-5555-4555-8555-555555555555', order_id: 'order-1', market_id: 'market-cm', provider: 'orange_money', currency: 'XAF', minor_unit: 0, amount_minor: 13334, external_transaction_id: 'PAY-U', status: 'uncertain', order_reference: 'K-CM-001', payment_status: 'pending', provider_payload: {} };
    mockDb.query.mockReset();
    mockDb.query.mockImplementationOnce(() => q([tx])).mockImplementation(() => q([{ ...tx, status: 'succeeded' }]));
    mockAdapter.getStatus.mockReset();
    mockAdapter.getStatus.mockResolvedValueOnce({ status: 'succeeded', providerStatus: 'SUCCESSFUL', amount: 13334, currency: 'XAF', safePayload: {} });
    const client = { query: jest.fn(), release: jest.fn() };
    mockDb.getClient.mockResolvedValueOnce(client);
    client.query
      .mockImplementationOnce(() => q([]))
      .mockImplementationOnce(() => q([tx]))
      .mockImplementationOnce(() => q([]))
      .mockImplementationOnce(() => q([]));
    require('../../services/order-payment-confirmation').confirmPaymentCycle.mockResolvedValueOnce({ success: false, error: 'stop' });
    await expect(mobileMoney.reconcileMobileMoneyTransaction(tx.id)).rejects.toMatchObject({ code: 'mobile_money_cycle_rejected' });
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("SET status='succeeded'"))).toBe(true);
  });

  test('adoptExternalIdForUncertain ne touche que les tentatives uncertain sans id externe', async () => {
    mockDb.query.mockReset();
    mockDb.query.mockImplementationOnce(() => q([]));
    await mobileMoney.adoptExternalIdForUncertain('tx-1', 'kp-1');
    expect(String(mockDb.query.mock.calls[0][0])).toContain("external_transaction_id IS NULL AND status = 'uncertain'");
    expect(mockDb.query.mock.calls[0][1]).toEqual(['tx-1', 'kp-1']);
  });

  test('callback : échec provider fait passer uncertain à failed ; sans id externe, reste uncertain', async () => {
    const tx = { id: '66666666-6666-4666-8666-666666666666', order_id: 'order-1', market_id: 'market-cm', provider: 'orange_money', currency: 'XAF', minor_unit: 0, amount_minor: 13334, external_transaction_id: 'PAY-F', status: 'uncertain', order_reference: 'K-CM-001', provider_payload: {} };
    mockDb.query.mockReset();
    mockDb.query.mockImplementationOnce(() => q([tx])).mockImplementationOnce(() => q([{ ...tx, status: 'failed' }]));
    mockAdapter.getStatus.mockReset();
    mockAdapter.getStatus.mockResolvedValueOnce({ status: 'failed', providerStatus: 'FAILED', amount: 13334, currency: 'XAF', safePayload: {} });
    const r = await mobileMoney.reconcileMobileMoneyTransaction(tx.id);
    expect(r.transaction.status).toBe('failed');

    mockDb.query.mockReset();
    mockDb.query.mockImplementationOnce(() => q([{ ...tx, external_transaction_id: null }]));
    mockAdapter.getStatus.mockClear();
    const r2 = await mobileMoney.reconcileMobileMoneyTransaction(tx.id);
    expect(r2.transaction.status).toBe('uncertain');
    expect(mockAdapter.getStatus).not.toHaveBeenCalled();
  });
});

describe('S5 Mobile Money ordering and replay', () => {
  const terminalTx = {
    id: '33333333-3333-4333-8333-333333333333', order_id: 'order-1', market_id: 'market-cm',
    provider: 'orange_money', currency: 'XAF', minor_unit: 0, amount_minor: 13334,
    external_transaction_id: 'PAY-LATE', status: 'failed', provider_status: 'FAILED',
    order_reference: 'K-CM-001', payment_status: 'pending', provider_payload: {},
  };

  test('late provider success after local failed observation is reconciled, not ignored', async () => {
    mockDb.query
      .mockImplementationOnce(() => q([terminalTx]))
      .mockImplementationOnce(() => q([{ ...terminalTx, status: 'succeeded', provider_status: 'SUCCESSFUL' }]));
    mockAdapter.getStatus.mockResolvedValueOnce({ status: 'succeeded', providerStatus: 'SUCCESSFUL', amount: 13334, currency: 'XAF', safePayload: {} });
    const client = { query: jest.fn(), release: jest.fn() };
    mockDb.getClient.mockResolvedValueOnce(client);
    client.query
      .mockImplementationOnce(() => q([])) // BEGIN
      .mockImplementationOnce(() => q([{ ...terminalTx, status: 'failed' }])) // lock
      .mockImplementationOnce(() => q([])) // mark succeeded
      .mockImplementationOnce(() => q([])) // ROLLBACK after mocked cycle rejection below
    require('../../services/order-payment-confirmation').confirmPaymentCycle.mockResolvedValueOnce({ success: false, error: 'stop after proving finalizer reached' });
    require('../../utils/alerts').createAlert.mockResolvedValueOnce(undefined);
    await expect(mobileMoney.reconcileMobileMoneyTransaction(terminalTx.id)).rejects.toMatchObject({ code: 'mobile_money_cycle_rejected' });
    expect(mockAdapter.getStatus).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("SET status='succeeded'"))).toBe(true);
  });

  test('concurrent replay that finds payment already finalized does not rerun payment cycle', async () => {
    mockDb.query
      .mockImplementationOnce(() => q([{ ...terminalTx, status: 'pending' }]))
      .mockImplementationOnce(() => q([{ ...terminalTx, status: 'succeeded', payment_status: 'paid' }]));
    mockAdapter.getStatus.mockResolvedValueOnce({ status: 'succeeded', providerStatus: 'SUCCESSFUL', amount: 13334, currency: 'XAF', safePayload: {} });
    const client = { query: jest.fn(), release: jest.fn() };
    mockDb.getClient.mockResolvedValueOnce(client);
    client.query
      .mockImplementationOnce(() => q([]))
      .mockImplementationOnce(() => q([{ ...terminalTx, status: 'succeeded', payment_status: 'paid' }]))
      .mockImplementationOnce(() => q([]));

    const result = await mobileMoney.reconcileMobileMoneyTransaction(terminalTx.id);
    expect(result.reconciled).toBe(true);
    expect(require('../../services/order-payment-confirmation').confirmPaymentCycle).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  test('une nouvelle capture sur une commande déjà payée déclenche une alerte dans la transaction', async () => {
    const tx = { ...terminalTx, status: 'pending', payment_status: 'paid' };
    mockDb.query.mockImplementationOnce(() => q([tx]))
      .mockImplementationOnce(() => q([{ ...tx, status: 'succeeded' }]));
    mockAdapter.getStatus.mockResolvedValueOnce({ status: 'succeeded', amount: 13334, currency: 'XAF' });
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
    client.query.mockImplementationOnce(() => q([])).mockImplementationOnce(() => q([tx]));
    mockDb.getClient.mockResolvedValueOnce(client);

    await mobileMoney.reconcileMobileMoneyTransaction(tx.id);

    expect(require('../../utils/alerts').createAlert).toHaveBeenCalledWith(client, expect.objectContaining({
      type: 'mobile_money_capture_reconciliation_required',
      entityId: tx.order_id,
    }));
    expect(require('../../services/order-payment-confirmation').confirmPaymentCycle).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('already succeeded transaction is idempotent and does not call provider again', async () => {
    mockDb.query.mockImplementationOnce(() => q([{ ...terminalTx, status: 'succeeded', payment_status: 'paid' }]));
    const result = await mobileMoney.reconcileMobileMoneyTransaction(terminalTx.id);
    expect(result.reconciled).toBe(false);
    expect(result.transaction.status).toBe('succeeded');
    expect(mockAdapter.getStatus).not.toHaveBeenCalled();
  });
});
