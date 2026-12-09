'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

jest.mock('../../services/suppliers/connectors/cj-connector', () => ({
  BASE_URL: 'https://developers.cjdropshipping.com/api2.0/v1',
  fetchProducts: jest.fn(),
  getAccessToken: jest.fn(),
}));

const connector = require('../../services/suppliers/connectors/cj-connector');
const adapter = require('../../services/suppliers/cj-fulfillment-adapter');

const identity = {
  provider: 'cj',
  version: 1,
  payload: { pid: 'PID-1', vid: 'VID-1', variant_sku: 'SKU-1' },
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('evaluate prouve l unité CJ exacte avec stock et prix live', async () => {
  connector.fetchProducts.mockResolvedValue({
    products: [{
      sellable_units: [{
        supplier_unit_ref: 'VID-1',
        supplier_sku: 'SKU-1',
        stock_available: 7,
        purchase_price: 12.5,
        currency: 'USD',
        is_active: true,
      }],
    }],
    invalid: [],
  });

  const verdict = await adapter.evaluate({
    row: { supplier_unit_ref: 'VID-1' },
    identity,
    quantity: 2,
    context: {},
  });

  expect(verdict).toMatchObject({
    ready: true,
    status: 'FULFILLMENT_READY',
    evidence: {
      provider: 'cj',
      exact_unit_resolved: true,
      live_stock_checked: true,
      live_price_checked: true,
      auto_order_ready: true,
      stock_available: 7,
      unit_price: 12.5,
      currency: 'USD',
    },
  });
});

test.each([
  '[CJdropshipping] détail produit PID-1 échoué (200): Your API access has been disabled.',
  '[CJdropshipping] détail produit PID-1 échoué (429): Too many requests',
  '[CJdropshipping] stock produit PID-1 échoué (503): Service unavailable',
])('evaluate classe une erreur CJ ciblée remontée dans invalid comme indisponibilité (%s)', async (error) => {
  connector.fetchProducts.mockResolvedValueOnce({
    products: [],
    invalid: [{ supplier_product_id: 'PID-1', error }],
  });
  const verdict = await adapter.evaluate({ row: { supplier_unit_ref: 'VID-1' }, identity, quantity: 1 });
  expect(verdict).toMatchObject({
    ready: false, status: 'SUPPLIER_UNAVAILABLE', reason: 'CJ_LIVE_READ_FAILED',
    evidence: { auto_order_ready: false, place_order_invoked: false, payment_invoked: false, confirmation_invoked: false },
  });
  expect(JSON.stringify(verdict)).not.toContain(error);
  expect(connector.fetchProducts).toHaveBeenCalledTimes(1);
});

test.each([
  { products: [], invalid: [] },
  { products: [], invalid: [{ supplier_product_id: 'OTHER-PID', error: 'unrelated error' }] },
  { products: [], invalid: [{ product: { supplier_product_id: 'PID-1' }, errors: ['schema error'] }] },
  { products: [{ sellable_units: [{ supplier_unit_ref: 'VID-1', supplier_sku: 'CHANGED-SKU', is_active: true }] }], invalid: [] },
])('evaluate conserve la garde de variante exacte hors erreur API ciblée (%j)', async (response) => {
  connector.fetchProducts.mockResolvedValueOnce(response);
  const verdict = await adapter.evaluate({ row: { supplier_unit_ref: 'VID-1' }, identity, quantity: 1 });
  expect(verdict).toMatchObject({
    ready: false, status: 'PREFLIGHT_FAILED', reason: 'CJ_EXACT_UNIT_NOT_FOUND',
    evidence: { auto_order_ready: false, place_order_invoked: false },
  });
});

test('buildOrderPayload garde la SOI opaque et exige destination/logistique explicites', async () => {
  const payload = await adapter.buildOrderPayload({
    items: [{ identity, supplier_unit_ref: 'VID-1', quantity: 1 }],
    preflights: [{ ready: true, evidence: { auto_order_ready: true } }],
    context: {
      order_number: 'KOM-PO-1',
      procurement_destination: {
        postal_code: '10001',
        country_code: 'US',
        country: 'United States',
        province: 'New York',
        city: 'New York',
        customer_name: 'Komerce Hub',
        address1: '350 5th Ave',
        phone: '2127363100',
      },
      logistic_name: 'CJPacket',
      from_country_code: 'CN',
      store_line_item_id: 'LINE-1',
      sandbox: true,
    },
  });

  expect(payload).toMatchObject({
    provider: 'cj',
    sandbox: true,
    expected: { order_number: 'KOM-PO-1', vid: 'VID-1', quantity: 1 },
    native: {
      orderNumber: 'KOM-PO-1',
      payType: 3,
      isSandbox: 1,
      products: [{ vid: 'VID-1', quantity: 1, storeLineItemId: 'LINE-1' }],
    },
  });
});

test('placeOrder récupère un duplicate sans seconde création et vérifie le read-back exact', async () => {
  connector.getAccessToken.mockResolvedValue('token');
  const invoke = jest.fn()
    .mockRejectedValueOnce(Object.assign(new Error('duplicate'), {
      payload: { code: 1603003, result: false, message: 'Order exist, please do not duplicate create' },
    }))
    .mockResolvedValueOnce({
      result: true,
      data: {
        orderId: 'CJ-1',
        orderNum: 'KOM-PO-1',
        orderStatus: 'CREATED',
        cjOrderCode: 'SD-1',
        productList: [{ vid: 'VID-1', quantity: 1 }],
      },
    });

  const out = await adapter.placeOrder({
    provider: 'cj',
    native: { orderNumber: 'KOM-PO-1', payType: 3, products: [{ vid: 'VID-1', quantity: 1 }] },
    expected: { order_number: 'KOM-PO-1', vid: 'VID-1', quantity: 1 },
    sandbox: true,
  }, {
    cj_execution_authorized: true,
    invoke,
  });

  expect(out).toMatchObject({
    supplier_order_id: 'CJ-1',
    supplier_order_code: 'SD-1',
    execution_recovery: 'RECOVERED_AFTER_DUPLICATE',
    exact_vid_verified: true,
    exact_quantity_verified: true,
    payment_invoked: false,
    confirmation_invoked: false,
  });
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[1][1].query).toEqual({ orderId: 'KOM-PO-1' });
});

test('placeOrder refuse toute exécution sans autorisation explicite', async () => {
  await expect(adapter.placeOrder({
    provider: 'cj',
    native: {},
    expected: {},
  }, {})).rejects.toThrow('CJ_EXECUTION_NOT_AUTHORIZED');
  expect(connector.getAccessToken).not.toHaveBeenCalled();
});


test('buildOrderPayload dérive orderNumber et logistique depuis le contexte runtime canonique', async () => {
  const payload = await adapter.buildOrderPayload({
    items: [{ identity, supplier_unit_ref: 'VID-1', quantity: 1 }],
    preflights: [{ ready: true, evidence: { auto_order_ready: true } }],
    context: {
      execution_key: '00000000-0000-0000-0000-000000000201',
      procurement_destination: {
        postal_code: '00000',
        country_code: 'AE',
        country: 'United Arab Emirates',
        province: 'Dubai',
        city: 'Dubai',
        customer_name: 'Komerce Hub',
        address1: 'Hub address',
        phone: '+971000000000',
      },
      store_line_item_id: 'line-1',
      env: {
        KOMERCE_CJ_LOGISTIC_NAME: 'CJPacket',
        KOMERCE_CJ_FROM_COUNTRY_CODE: 'CN',
      },
    },
  });

  expect(payload.native).toMatchObject({
    orderNumber: 'KOM-PO-00000000-0000-0000-0000-000000000201',
    logisticName: 'CJPacket',
    fromCountryCode: 'CN',
    payType: 3,
    products: [{ vid: 'VID-1', quantity: 1, storeLineItemId: 'line-1' }],
  });
});

test('placeOrder autorisation runtime reste derrière le flag explicite CJ', async () => {
  connector.getAccessToken.mockResolvedValue('token');
  const invoke = jest.fn()
    .mockResolvedValueOnce({
      result: true,
      data: { orderId: 'CJ-2', orderNumber: 'KOM-PO-2' },
    })
    .mockResolvedValueOnce({
      result: true,
      data: {
        orderId: 'CJ-2',
        orderNum: 'KOM-PO-2',
        orderStatus: 'CREATED',
        productList: [{ vid: 'VID-1', quantity: 1 }],
      },
    });

  const out = await adapter.placeOrder({
    provider: 'cj',
    native: { orderNumber: 'KOM-PO-2', payType: 3, products: [{ vid: 'VID-1', quantity: 1 }] },
    expected: { order_number: 'KOM-PO-2', vid: 'VID-1', quantity: 1 },
  }, {
    env: { KOMERCE_CJ_AUTO_ORDER_ENABLED: '1' },
    invoke,
  });

  expect(out.supplier_order_id).toBe('CJ-2');
  expect(out.payment_invoked).toBe(false);
  expect(out.confirmation_invoked).toBe(false);
});


test('buildOrderPayload peut activer le sandbox CJ uniquement par flag runtime explicite', async () => {
  const payload = await adapter.buildOrderPayload({
    items: [{ identity, supplier_unit_ref: 'VID-1', quantity: 1 }],
    preflights: [{ ready: true, evidence: { auto_order_ready: true } }],
    context: {
      execution_key: 'po-sandbox-1',
      procurement_destination: {
        postal_code: '10001',
        country_code: 'US',
        country: 'United States',
        province: 'New York',
        city: 'New York',
        customer_name: 'Komerce Sandbox',
        address1: '350 5th Ave',
        phone: '2127363100',
      },
      env: {
        KOMERCE_CJ_LOGISTIC_NAME: 'CJPacket',
        KOMERCE_CJ_FROM_COUNTRY_CODE: 'CN',
        KOMERCE_CJ_SANDBOX: '1',
      },
    },
  });

  expect(payload.sandbox).toBe(true);
  expect(payload.native.isSandbox).toBe(1);
  expect(payload.native.payType).toBe(3);
});

test('buildOrderPayload ne suppose jamais sandbox sans flag explicite', async () => {
  const payload = await adapter.buildOrderPayload({
    items: [{ identity, supplier_unit_ref: 'VID-1', quantity: 1 }],
    preflights: [{ ready: true, evidence: { auto_order_ready: true } }],
    context: {
      execution_key: 'po-prod-shaped-1',
      procurement_destination: {
        postal_code: '10001',
        country_code: 'US',
        country: 'United States',
        province: 'New York',
        city: 'New York',
        customer_name: 'Komerce Hub',
        address1: '350 5th Ave',
        phone: '2127363100',
      },
      env: {
        KOMERCE_CJ_LOGISTIC_NAME: 'CJPacket',
        KOMERCE_CJ_FROM_COUNTRY_CODE: 'CN',
      },
    },
  });

  expect(payload.sandbox).toBe(false);
  expect(payload.native.isSandbox).toBeUndefined();
});


test('buildOrderPayload utilise platform Api par défaut comme le P1 prouvé', async () => {
  const payload = await adapter.buildOrderPayload({
    items: [{ identity, supplier_unit_ref: 'VID-1', quantity: 1 }],
    preflights: [{ ready: true, evidence: { auto_order_ready: true } }],
    context: {
      execution_key: 'po-1',
      procurement_destination: {
        postal_code: '10001',
        country_code: 'US',
        country: 'United States',
        province: 'New York',
        city: 'New York',
        customer_name: 'Komerce Sandbox',
        address1: '350 5th Ave',
        phone: '2127363100',
      },
      env: {
        KOMERCE_CJ_LOGISTIC_NAME: 'CJPacket',
        KOMERCE_CJ_FROM_COUNTRY_CODE: 'CN',
        KOMERCE_CJ_SANDBOX: '1',
      },
    },
  });

  expect(payload.native.platform).toBe('Api');
});

test('buildOrderPayload accepte un override platform explicite sans branche provider dans le core', async () => {
  const payload = await adapter.buildOrderPayload({
    items: [{ identity, supplier_unit_ref: 'VID-1', quantity: 1 }],
    preflights: [{ ready: true, evidence: { auto_order_ready: true } }],
    context: {
      execution_key: 'po-2',
      platform: 'Custom',
      procurement_destination: {
        postal_code: '10001',
        country_code: 'US',
        country: 'United States',
        province: 'New York',
        city: 'New York',
        customer_name: 'Komerce Sandbox',
        address1: '350 5th Ave',
        phone: '2127363100',
      },
      env: {
        KOMERCE_CJ_LOGISTIC_NAME: 'CJPacket',
        KOMERCE_CJ_FROM_COUNTRY_CODE: 'CN',
      },
    },
  });

  expect(payload.native.platform).toBe('Custom');
});


test('readOrderDetail expose les faits fulfillment natifs sans mutation provider', async () => {
  const invoke = jest.fn().mockResolvedValue({
    result: true,
    requestId: 'REQ-FUL-1',
    data: {
      orderId: 'CJ-FUL-1',
      orderNum: 'KOM-1',
      cjOrderCode: 'SD-FUL-1',
      shipmentOrderId: 'SHIP-FUL-1',
      orderStatus: 'SHIPPED',
      subStatus: null,
      logisticName: 'CJPacket',
      trackNumber: 'TRACK-FUL-1',
      trackingProvider: 'Carrier CJ',
      trackingUrl: 'https://tracking.example/TRACK-FUL-1',
      isSandbox: 0,
      productInfoList: [{ variantId: 'VID-FUL-1', quantity: 2 }],
    },
  });

  const out = await adapter.readOrderDetail('CJ-FUL-1', {
    invoke,
    env: { CJ_ACCESS_TOKEN: 'token' },
  });

  expect(invoke).toHaveBeenCalledWith(
    expect.stringContaining('/shopping/order/getOrderDetail'),
    expect.objectContaining({
      method: 'GET',
      query: { orderId: 'CJ-FUL-1' },
    })
  );
  expect(out).toMatchObject({
    request_id: 'REQ-FUL-1',
    facts: {
      order_id: 'CJ-FUL-1',
      cj_order_code: 'SD-FUL-1',
      shipment_order_id: 'SHIP-FUL-1',
      status: 'SHIPPED',
      logistic_name: 'CJPacket',
      tracking_number: 'TRACK-FUL-1',
      tracking_provider: 'Carrier CJ',
      tracking_url: 'https://tracking.example/TRACK-FUL-1',
      is_sandbox: false,
      variants: [{ vid: 'VID-FUL-1', quantity: 2 }],
    },
  });
});

const orderPayload = {
  provider: 'cj',
  native: { orderNumber: 'KOM-PO-9', payType: 3, products: [{ vid: 'VID-9', quantity: 1 }] },
  expected: { order_number: 'KOM-PO-9', vid: 'VID-9', quantity: 1 },
  sandbox: true,
};

test('placeOrder : création incertaine (silence) relue par numéro de commande, jamais recréée', async () => {
  connector.getAccessToken.mockResolvedValue('token');
  const invoke = jest.fn()
    .mockRejectedValueOnce(Object.assign(new Error('SUPPLIER_TIMEOUT:15000ms'), { code: 'SUPPLIER_TIMEOUT' }))
    .mockResolvedValueOnce({ result: true, data: { orderId: 'CJ-9', orderNum: 'KOM-PO-9', orderStatus: 'CREATED', cjOrderCode: 'SD-9', productList: [{ vid: 'VID-9', quantity: 1 }] } });
  const out = await adapter.placeOrder(orderPayload, { cj_execution_authorized: true, invoke });
  expect(out).toMatchObject({ supplier_order_id: 'CJ-9', execution_recovery: 'RECOVERED_AFTER_UNCERTAIN_CREATE' });
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[1][1]).toMatchObject({ method: 'GET', query: { orderId: 'KOM-PO-9' } });
});

test('placeOrder : création incertaine absente chez CJ ou relecture impossible → erreur d’origine rendue, aucune seconde création', async () => {
  connector.getAccessToken.mockResolvedValue('token');
  const timeout = Object.assign(new Error('SUPPLIER_TIMEOUT:15000ms'), { code: 'SUPPLIER_TIMEOUT' });
  const invoke = jest.fn().mockRejectedValueOnce(timeout).mockRejectedValueOnce(Object.assign(new Error('CJ_HTTP_ERROR:200:not found'), { status: 200 }));
  await expect(adapter.placeOrder(orderPayload, { cj_execution_authorized: true, invoke })).rejects.toBe(timeout);
  expect(invoke.mock.calls.filter(c => c[1].method === 'POST')).toHaveLength(1);

  const invoke2 = jest.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce({ result: true, data: {} });
  await expect(adapter.placeOrder(orderPayload, { cj_execution_authorized: true, invoke: invoke2 })).rejects.toBe(timeout);
  expect(invoke2.mock.calls.filter(c => c[1].method === 'POST')).toHaveLength(1);
});

test('placeOrder : refus métier définitif (4xx) rendu tel quel, sans relecture', async () => {
  connector.getAccessToken.mockResolvedValue('token');
  const refused = Object.assign(new Error('CJ_HTTP_ERROR:400:bad vid'), { status: 400, payload: { result: false } });
  const invoke = jest.fn().mockRejectedValueOnce(refused);
  await expect(adapter.placeOrder(orderPayload, { cj_execution_authorized: true, invoke })).rejects.toBe(refused);
  expect(invoke).toHaveBeenCalledTimes(1);
});

test('les appels CJ declarent provider et operation (mesure passive), sans URL ni jeton', async () => {
  const record = jest.fn();
  jest.resetModules();
  jest.doMock('../../services/provider-health-service', () => ({ recordCall: record }));
  const { withTimeout } = require('../../services/suppliers/http-timeout');
  await withTimeout(async () => ({ status: 200 }), undefined, { provider: 'cj', operation: 'fulfillment_read' })('https://developers.cjdropshipping.com/x?token=SECRET');
  jest.dontMock('../../services/provider-health-service');
  expect(record.mock.calls[0][0]).toMatchObject({ provider: 'cj', operation: 'fulfillment_read', outcome: 'success' });
  expect(JSON.stringify(record.mock.calls)).not.toMatch(/SECRET|developers/);
  const src = require('node:fs').readFileSync(require.resolve('../../services/suppliers/cj-fulfillment-adapter'), 'utf8');
  expect(src).toMatch(/provider: 'cj', operation: method === 'GET' \? 'fulfillment_read' : 'fulfillment_write'/);
});
