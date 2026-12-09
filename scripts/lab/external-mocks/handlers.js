/**
 * @komerce-arch
 * @role          lab-external-mocks-handlers
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        requête simulée (méthode, chemin, corps JSON ou formulaire)
 * @outputs       réponses à état (commandes CJ, intentions Stripe, paiements KartaPay) en mémoire du processus
 * @depends       none
 * @used-by       scripts/lab/external-mocks/index.js, tests/unit/lab-external-mocks.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_real_external_traffic_in_lab, default_deny
 * @impact-areas  developer-workflow, testing
 * @version       2026-12-v1
 */
'use strict';

const memo = { cjOrders: new Map(), intents: new Map(), kartapay: new Map() };
let counter = 0;
const next = () => ++counter;
const cjEnvelope = (data) => ({ code: 200, result: true, message: 'Success', data, requestId: `lab-cj-${next()}` });

const HANDLERS = {
  // CJ : création idempotente par orderNumber (doublon => code 1603003, relu ensuite par getOrderDetail).
  'cj.createOrder': (ctx) => {
    const body = ctx.json || {};
    const orderNumber = String(body.orderNumber || '');
    if (!orderNumber) return { status: 400, body: { code: 1600001, result: false, message: 'orderNumber required', requestId: `lab-cj-${next()}` } };
    if (memo.cjOrders.has(orderNumber)) {
      return { status: 200, body: { code: 1603003, result: false, message: 'Order exist, please do not duplicate create', requestId: `lab-cj-${next()}` } };
    }
    const n = next();
    const line = (body.products || [])[0] || {};
    memo.cjOrders.set(orderNumber, {
      orderId: `LAB-CJ-ORDER-${n}`, orderNumber, shipmentOrderId: `LAB-CJ-SHIP-${n}`,
      vid: String(line.vid || ''), quantity: Number(line.quantity) || 1,
    });
    const o = memo.cjOrders.get(orderNumber);
    return { status: 200, body: cjEnvelope({ orderId: o.orderId, orderNumber, shipmentOrderId: o.shipmentOrderId, productAmount: 10.5, postageAmount: 2 }) };
  },
  'cj.getOrderDetail': (ctx) => {
    const key = ctx.query.orderId;
    const o = memo.cjOrders.get(key) || [...memo.cjOrders.values()].find((x) => x.orderId === key);
    if (!o) return { status: 404, body: { code: 404, result: false, message: 'Order not found', requestId: `lab-cj-${next()}` } };
    return {
      status: 200,
      body: cjEnvelope({
        orderId: o.orderId, orderNumber: o.orderNumber, shipmentOrderId: o.shipmentOrderId, cjOrderCode: `LAB-CJ-CODE-${o.orderId}`,
        orderStatus: 'CREATED', isSandbox: 0, productList: [{ vid: o.vid, quantity: o.quantity }],
      }),
    };
  },
  // Stripe : l'intention est relue telle que créée (le produit vérifie montant, devise, métadonnées).
  'stripe.createIntent': (ctx) => {
    const f = ctx.form;
    const id = `pi_lab_${next()}`;
    const metadata = {};
    for (const [k, v] of Object.entries(f)) { const m = k.match(/^metadata\[(.+)\]$/); if (m) metadata[m[1]] = v; }
    const intent = {
      id, object: 'payment_intent', amount: Number(f.amount), currency: f.currency, status: 'requires_payment_method',
      client_secret: `${id}_secret_lab`, metadata, description: f.description || null, livemode: false,
    };
    memo.intents.set(id, intent);
    return { status: 200, body: intent };
  },
  'stripe.getIntent': (ctx) => {
    const intent = memo.intents.get(ctx.segments[2]);
    if (!intent) return { status: 404, body: { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such payment_intent' } } };
    return { status: 200, body: intent };
  },
  'kartapay.createPayment': (ctx) => {
    const id = `lab-kp-${next()}`;
    const total = (ctx.json && ctx.json.purchase && ctx.json.purchase.total) || {};
    const payment = {
      id, status: 'PENDING', clientId: (ctx.json && ctx.json.clientId) || null, purchase: { total },
      billing: { submitUrl: `https://pay.lab.invalid/${id}` },
    };
    memo.kartapay.set(id, payment);
    return { status: 200, body: { data: payment } };
  },
  'kartapay.getPayment': (ctx) => {
    const p = memo.kartapay.get(ctx.segments[2]);
    if (!p) return { status: 404, body: { message: 'payment not found' } };
    return { status: 200, body: { data: { ...p, status: 'COMPLETED', captured: true } } };
  },
  'kartapay.getPaymentDeclined': (ctx) => {
    const p = memo.kartapay.get(ctx.segments[2]);
    if (!p) return { status: 404, body: { message: 'payment not found' } };
    return { status: 200, body: { data: { ...p, status: 'DECLINED' } } };
  },
};

function run(name, ctx) {
  if (!HANDLERS[name]) throw new Error(`LAB_HANDLER_UNKNOWN:${name}`);
  return HANDLERS[name](ctx);
}

function reset() { memo.cjOrders.clear(); memo.intents.clear(); memo.kartapay.clear(); }

module.exports = { run, reset };
