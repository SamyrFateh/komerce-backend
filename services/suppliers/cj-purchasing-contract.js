/**
 * @komerce-arch
 * @role          cj-purchasing-contract
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        canonical supplier identity, destination, logistics, quantity
 * @outputs       validated CJ createOrderV2 payload + read-back contract
 * @depends       none
 * @used-by       services/suppliers/cj-billing-history-reconciliation.js, services/suppliers/cj-fulfillment-adapter.js, services/suppliers/cj-payment-recovery.js, services/suppliers/cj-supplier-payment-runtime.js
 * @used-by-note  future CJ fulfillment adapter / P1 proof
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_PURCHASING_PROVIDER_GOLDEN_E2E.md, docs/external-providers/suppliers/CJ_PURCHASING_CONTRACT.md
 * @impact-areas  purchasing, supplier-integration
 */
'use strict';

const provider = 'cj';

const ENDPOINTS = Object.freeze({
  create_order_v2: '/api2.0/v1/shopping/order/createOrderV2',
  get_order_detail: '/api2.0/v1/shopping/order/getOrderDetail',
  confirm_order: '/api2.0/v1/shopping/order/confirmOrder',
  pay_balance_v2: '/api2.0/v1/shopping/pay/payBalanceV2',
  billing_history: '/api2.0/v1/shopping/wallet/billingHistory',
  sandbox_simulate_pay: '/api2.0/v1/shopping/sandbox/simulatePay',
  freight_calculate: '/api2.0/v1/logistic/freightCalculate',
  add_cart: '/api2.0/v1/shopping/order/addCart',
  add_cart_confirm: '/api2.0/v1/shopping/order/addCartConfirm',
  save_generate_parent_order: '/api2.0/v1/shopping/order/saveGenerateParentOrder',
});

function assertString(value, code, max = 200) {
  const s = String(value || '').trim();
  if (!s || s.length > max) throw new Error(code);
  return s;
}

function assertCountry(value, code) {
  const s = String(value || '').trim().toUpperCase();
  if (!/^[A-Z]{2,3}$/.test(s)) throw new Error(code);
  return s;
}

function extractIdentity(identity) {
  if (identity?.provider !== provider || identity?.version !== 1) {
    throw new Error('CJ_IDENTITY_MISMATCH');
  }
  const payload = identity.payload || {};
  const pid = assertString(payload.pid, 'CJ_PID_REQUIRED', 128);
  const vid = assertString(payload.vid, 'CJ_VID_REQUIRED', 128);
  const variantSku = assertString(payload.variant_sku, 'CJ_VARIANT_SKU_REQUIRED', 128);
  return { pid, vid, variantSku };
}

function buildCreateOrderV2Payload({
  orderNumber,
  identity,
  quantity,
  destination,
  logisticName,
  fromCountryCode,
  platform = 'komerce',
  storeLineItemId = null,
  remark = null,
  sandbox = false,
} = {}) {
  const { vid } = extractIdentity(identity);
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('CJ_QUANTITY_INVALID');

  const d = destination || {};
  const payload = {
    orderNumber: assertString(orderNumber, 'CJ_ORDER_NUMBER_REQUIRED', 200),
    shippingZip: assertString(d.postal_code ?? d.zip ?? d.shippingZip, 'CJ_SHIPPING_ZIP_REQUIRED', 100),
    shippingCountryCode: assertCountry(d.country_code ?? d.countryCode, 'CJ_SHIPPING_COUNTRY_CODE_REQUIRED'),
    shippingCountry: assertString(d.country ?? d.shippingCountry, 'CJ_SHIPPING_COUNTRY_REQUIRED', 100),
    shippingProvince: assertString(d.province ?? d.state ?? d.shippingProvince, 'CJ_SHIPPING_PROVINCE_REQUIRED', 100),
    shippingCity: assertString(d.city ?? d.shippingCity, 'CJ_SHIPPING_CITY_REQUIRED', 100),
    shippingCustomerName: assertString(d.customer_name ?? d.name ?? d.shippingCustomerName, 'CJ_SHIPPING_NAME_REQUIRED', 200),
    shippingAddress: assertString(d.address1 ?? d.address ?? d.shippingAddress, 'CJ_SHIPPING_ADDRESS_REQUIRED', 300),
    shippingPhone: assertString(d.phone ?? d.shippingPhone, 'CJ_SHIPPING_PHONE_REQUIRED', 100),
    logisticName: assertString(logisticName, 'CJ_LOGISTIC_NAME_REQUIRED', 100),
    fromCountryCode: assertCountry(fromCountryCode, 'CJ_FROM_COUNTRY_CODE_REQUIRED'),
    platform: assertString(platform, 'CJ_PLATFORM_REQUIRED', 50),
    payType: 3,
    ...(sandbox ? { isSandbox: 1 } : {}),
    products: [{
      vid,
      quantity,
      ...(storeLineItemId ? { storeLineItemId: assertString(storeLineItemId, 'CJ_STORE_LINE_ITEM_ID_INVALID', 200) } : {}),
    }],
  };

  if (d.county ?? d.shippingCounty) payload.shippingCounty = String(d.county ?? d.shippingCounty).trim();
  if (d.address2 ?? d.shippingAddress2) payload.shippingAddress2 = String(d.address2 ?? d.shippingAddress2).trim();
  if (d.email) payload.email = String(d.email).trim();
  if (remark) payload.remark = String(remark).trim().slice(0, 500);

  return payload;
}

function parseCreateOrderResponse(body) {
  if (!body || body.result !== true || !body.data || typeof body.data !== 'object') {
    throw new Error('CJ_CREATE_ORDER_REJECTED');
  }
  const orderId = assertString(body.data.orderId, 'CJ_ORDER_ID_MISSING', 200);
  const orderNumber = assertString(body.data.orderNumber, 'CJ_ORDER_NUMBER_MISSING', 200);
  return {
    provider,
    external_ref: orderId,
    order_number: orderNumber,
    shipment_order_id: body.data.shipmentOrderId ? String(body.data.shipmentOrderId) : null,
    product_amount: body.data.productAmount ?? null,
    postage_amount: body.data.postageAmount ?? null,
    currency: 'USD',
    request_id: body.requestId ? String(body.requestId) : null,
    commitment_verdict: 'created_unpaid',
  };
}

function buildOrderDetailQuery(orderId) {
  return { orderId: assertString(orderId, 'CJ_ORDER_ID_REQUIRED', 200) };
}


function isDuplicateCreateError(error) {
  return Number(error?.payload?.code) === 1603003;
}

function readOrderDetailFacts(body) {
  const data = body?.data || {};
  const products = [
    ...(Array.isArray(data.productInfoList) ? data.productInfoList : []),
    ...(Array.isArray(data.productList) ? data.productList : []),
  ];
  return {
    order_id: data.orderId || data.cjOrderId || null,
    order_number: data.orderNumber || data.orderNum || data.platformOrderId || null,
    shipment_order_id: data.shipmentOrderId || data.shipmentOrderID || data.shipment_order_id || null,
    cj_order_code: data.cjOrderCode || data.cjOrderId || null,
    status: data.orderStatus || null,
    sub_status: data.subStatus || null,
    logistic_name: data.logisticName || data.logisticsName || null,
    tracking_number: data.trackNumber || data.trackingNumber || data.cjTrackingNumber || null,
    tracking_provider: data.trackingProvider || null,
    tracking_url: data.trackingUrl || null,
    is_sandbox: Number(data.isSandbox) === 1,
    variants: products.flatMap((item) => {
      const directVid = item.variantId ?? item.vid ?? null;
      const direct = directVid
        ? [{ vid: String(directVid), quantity: Number(item.quantity), store_line_item_id: item.storeLineItemId || null }]
        : [];
      const subs = Array.isArray(item.subOrderProducts)
        ? item.subOrderProducts.map((sub) => ({
            vid: String(sub.variantId ?? sub.vid ?? ''),
            quantity: Number(sub.quantity),
            store_line_item_id: sub.storeLineItemId || item.storeLineItemId || null,
          }))
        : [];
      return [...direct, ...subs].filter((row) => row.vid);
    }),
    response_product_shape: Array.isArray(data.productList)
      ? 'productList[].vid'
      : (Array.isArray(data.productInfoList) ? 'productInfoList[].variantId' : 'unknown'),
  };
}

function verifyOrderDetail({
  created,
  detail,
  expectedOrderNumber,
  expectedVid,
  expectedQuantity,
} = {}) {
  const facts = readOrderDetailFacts(detail);
  const sameOrder =
    facts.order_id === created?.external_ref
    || facts.order_number === expectedOrderNumber
    || created?.order_number === expectedOrderNumber;
  if (!sameOrder) throw new Error('CJ_READBACK_ORDER_MISMATCH');

  const variant = facts.variants.find((row) =>
    row.vid === String(expectedVid)
    && row.quantity === Number(expectedQuantity)
  );
  if (!variant) {
    const error = new Error('CJ_READBACK_VARIANT_MISMATCH');
    error.readback = facts;
    throw error;
  }

  if (!['CREATED', 'IN_CART', 'UNPAID'].includes(String(facts.status || '').toUpperCase())) {
    throw new Error(`CJ_UNEXPECTED_ORDER_STATUS:${facts.status || 'UNKNOWN'}`);
  }
  return facts;
}


function buildConfirmOrderPayload(orderId) {
  return { orderId: assertString(orderId, 'CJ_ORDER_ID_REQUIRED', 200) };
}

function parseConfirmOrderResponse(body, expectedOrderId) {
  if (!body || body.result !== true) throw new Error('CJ_CONFIRM_ORDER_REJECTED');
  const confirmed = assertString(body.data, 'CJ_CONFIRM_ORDER_ID_MISSING', 200);
  const expected = assertString(expectedOrderId, 'CJ_ORDER_ID_REQUIRED', 200);
  if (confirmed !== expected) throw new Error('CJ_CONFIRM_ORDER_ID_MISMATCH');
  return {
    provider,
    order_id: confirmed,
    request_id: body.requestId ? String(body.requestId) : null,
    confirmation_verdict: 'confirmed_unpaid',
  };
}

function buildPayBalanceV2Payload(shipmentOrderId, payId = null) {
  const payload = {
    shipmentOrderId: assertString(shipmentOrderId, 'CJ_SHIPMENT_ORDER_ID_REQUIRED', 200),
  };
  if (payId) payload.payId = assertString(payId, 'CJ_PAY_ID_INVALID', 200);
  return payload;
}

function parsePayBalanceV2Response(body) {
  if (!body || body.result !== true) throw new Error('CJ_PAY_BALANCE_REJECTED');
  return {
    provider,
    payment_result: body.data ?? null,
    request_id: body.requestId ? String(body.requestId) : null,
    payment_verdict: 'paid',
  };
}


function buildBillingHistoryQuery({
  orderId,
  startDay = null,
  endDay = null,
  pageNum = 1,
  pageSize = 20,
} = {}) {
  const payload = {
    pageNum: Number.isSafeInteger(pageNum) && pageNum > 0 ? pageNum : 1,
    pageSize: Number.isSafeInteger(pageSize) && pageSize > 0 && pageSize <= 100 ? pageSize : 20,
    orderId: assertString(orderId, 'CJ_BILLING_ORDER_ID_REQUIRED', 64),
    tradeTypeList: [1],
  };
  if (startDay) payload.startDay = assertString(startDay, 'CJ_BILLING_START_DAY_INVALID', 10);
  if (endDay) payload.endDay = assertString(endDay, 'CJ_BILLING_END_DAY_INVALID', 10);
  return payload;
}

function parseBillingHistoryDebitEvidence(body, {
  expectedOrderIds = [],
  expectedAmount,
} = {}) {
  if (!body || body.result !== true || !body.data || !Array.isArray(body.data.list)) {
    throw new Error('CJ_BILLING_HISTORY_REJECTED');
  }

  const acceptedIds = new Set(
    (Array.isArray(expectedOrderIds) ? expectedOrderIds : [expectedOrderIds])
      .map(v => String(v || '').trim())
      .filter(Boolean)
  );
  const amount = Number(expectedAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('CJ_BILLING_EXPECTED_AMOUNT_INVALID');
  }

  const candidates = body.data.list.filter(row => {
    const orderId = String(row?.cjOrderId || '').trim();
    const typeDesc = String(row?.typeDesc || '').trim();
    const paymentType = String(row?.paymentTypeDesc || '').trim();
    const status = String(row?.status || '').trim();
    const copeMoney = Number(row?.copeMoney);
    const displayAmount = String(row?.amount || '').trim();

    return acceptedIds.has(orderId)
      && typeDesc === 'Order Payment'
      && paymentType === 'Balance'
      && status === '1'
      && Number.isFinite(copeMoney)
      && copeMoney === amount
      && /^-\$/.test(displayAmount);
  });

  if (candidates.length === 0) {
    return {
      verified: false,
      reason: 'CJ_BILLING_DEBIT_NOT_FOUND',
      evidence: null,
    };
  }
  if (candidates.length > 1) {
    return {
      verified: false,
      reason: 'CJ_BILLING_DEBIT_AMBIGUOUS',
      evidence: null,
    };
  }

  const row = candidates[0];
  const proofRef = assertString(row.id, 'CJ_BILLING_RECORD_ID_MISSING', 64);

  return {
    verified: true,
    reason: null,
    evidence: {
      provider: 'cj',
      payment_ref: null,
      observed_amount: Number(row.copeMoney),
      currency: 'USD',
      proof_source: 'cj_wallet_billing_history',
      proof_ref: proofRef,
      debit_confirmed: true,
      sandbox: false,
      simulated: false,
      provider_order_id: String(row.cjOrderId),
      payment_type: 'Balance',
      status: 'Success',
      after_transaction_amount: row.afterTransactionMoney == null
        ? null
        : Number(row.afterTransactionMoney),
      occurred_at: row.createDate ? String(row.createDate) : null,
    },
  };
}


function buildSandboxSimulatePayPayload(orderId) {
  return { orderId: assertString(orderId, 'CJ_ORDER_ID_REQUIRED', 200) };
}

function buildCartPayload(cjOrderCodes) {
  if (!Array.isArray(cjOrderCodes) || cjOrderCodes.length < 1) {
    throw new Error('CJ_CART_ORDER_CODES_REQUIRED');
  }
  return {
    cjOrderIdList: cjOrderCodes.map(code =>
      assertString(code, 'CJ_CART_ORDER_CODE_INVALID', 200)
    ),
  };
}

function parseAddCartConfirmResponse(body) {
  if (!body || body.success !== true || !body.data) {
    const error = new Error('CJ_ADD_CART_CONFIRM_REJECTED');
    error.payload = body ?? null;
    throw error;
  }
  let shipmentOrderId;
  try {
    shipmentOrderId = assertString(
      body.data.shipmentsId,
      'CJ_SHIPMENT_ORDER_ID_MISSING',
      200
    );
  } catch (error) {
    error.payload = body;
    throw error;
  }
  return {
    shipment_order_id: shipmentOrderId,
    success_count: Number(body.data.successCount || 0),
    submit_success: body.data.submitSuccess === true,
    result: body.data.result ?? null,
    intercept_orders: Array.isArray(body.data.interceptOrders) ? body.data.interceptOrders : [],
    request_id: body.requestId ? String(body.requestId) : null,
  };
}

function parseSaveGenerateParentOrderResponse(body, expectedShipmentOrderId) {
  if (!body || body.success !== true || !body.data) {
    const error = new Error('CJ_SAVE_PARENT_ORDER_REJECTED');
    error.payload = body ?? null;
    throw error;
  }
  const payId = body.data.payId ? String(body.data.payId).trim() : '';
  const interceptOrders = Array.isArray(body.data.interceptOrders) ? body.data.interceptOrders : [];
  const unMatchOrderCodes = Array.isArray(body.data.unMatchOrderCodes) ? body.data.unMatchOrderCodes : [];
  const unMatchProductCodes = Array.isArray(body.data.unMatchProductCodes) ? body.data.unMatchProductCodes : [];
  if (!payId || interceptOrders.length || unMatchOrderCodes.length || unMatchProductCodes.length) {
    const error = new Error('CJ_SAVE_PARENT_ORDER_REJECTED');
    error.payload = body;
    throw error;
  }
  return {
    shipment_order_id: assertString(
      expectedShipmentOrderId,
      'CJ_SHIPMENT_ORDER_ID_REQUIRED',
      200
    ),
    pay_id: payId,
    order_money: body.data.orderMoney ?? null,
    submit_success: body.data.submitSuccess === true,
    result: body.data.result ?? null,
    payment_information: body.data.paymentInformation ?? null,
    request_id: body.requestId ? String(body.requestId) : null,
  };
}

function buildSandboxSimulatePayParentPayload(shipmentOrderId) {
  return {
    shipmentOrderId: assertString(
      shipmentOrderId,
      'CJ_SHIPMENT_ORDER_ID_REQUIRED',
      200
    ),
  };
}


function reconcileSandboxParentAmount(parent = {}) {
  const orderMoney = Number(parent.order_money);
  const info = parent.payment_information || {};
  const actualPayment = Number(info.actualPayment);
  const orderOriginalAmount = Number(info.orderOriginalAmount);

  if (![orderMoney, actualPayment, orderOriginalAmount].every(Number.isFinite)) {
    throw new Error('CJ_SANDBOX_PAYMENT_AMOUNT_FACTS_MISSING');
  }
  if (orderMoney <= 0 || actualPayment <= 0 || orderOriginalAmount <= 0) {
    throw new Error('CJ_SANDBOX_PAYMENT_AMOUNT_INVALID');
  }
  if (orderMoney !== actualPayment || orderMoney !== orderOriginalAmount) {
    const error = new Error('CJ_SANDBOX_PAYMENT_AMOUNT_MISMATCH');
    error.reconciliation = {
      order_money: orderMoney,
      actual_payment: actualPayment,
      order_original_amount: orderOriginalAmount,
    };
    throw error;
  }

  return {
    expected_amount: orderMoney,
    provider_actual_payment: actualPayment,
    provider_order_original_amount: orderOriginalAmount,
    currency: null,
    amount_verdict: 'provider_amounts_match',
    real_debit_verified: false,
  };
}

function parseSandboxSimulatePayResponse(body) {
  if (!body || body.result !== true || body.data !== true) {
    throw new Error('CJ_SANDBOX_SIMULATE_PAY_REJECTED');
  }
  return {
    provider,
    sandbox: true,
    payment_verdict: 'simulated_paid',
    request_id: body.requestId ? String(body.requestId) : null,
  };
}

function verifyPaidOrderDetail(body, expectedOrderId, expectedOrderNumber = null) {
  const facts = readOrderDetailFacts(body);
  const sameOrderId = facts.order_id && facts.order_id === String(expectedOrderId);
  const sameOrderNumber = expectedOrderNumber
    && facts.order_number
    && facts.order_number === String(expectedOrderNumber);
  if (!sameOrderId && !sameOrderNumber) {
    const error = new Error('CJ_PAID_READBACK_ORDER_MISMATCH');
    error.readback = facts;
    throw error;
  }
  const status = String(facts.status || '').toUpperCase();
  if (!['PENDING', 'PROCESSING', 'UNSHIPPED', 'SHIPPED', 'DELIVERED'].includes(status)) {
    throw new Error(`CJ_PAID_STATUS_UNEXPECTED:${facts.status || 'UNKNOWN'}`);
  }
  return facts;
}

module.exports = {
  provider,
  ENDPOINTS,
  extractIdentity,
  buildCreateOrderV2Payload,
  parseCreateOrderResponse,
  buildOrderDetailQuery,
  isDuplicateCreateError,
  readOrderDetailFacts,
  verifyOrderDetail,
  buildConfirmOrderPayload,
  parseConfirmOrderResponse,
  buildPayBalanceV2Payload,
  parsePayBalanceV2Response,
  buildBillingHistoryQuery,
  parseBillingHistoryDebitEvidence,
  buildSandboxSimulatePayPayload,
  buildCartPayload,
  parseAddCartConfirmResponse,
  parseSaveGenerateParentOrderResponse,
  buildSandboxSimulatePayParentPayload,
  reconcileSandboxParentAmount,
  parseSandboxSimulatePayResponse,
  verifyPaidOrderDetail,
};
