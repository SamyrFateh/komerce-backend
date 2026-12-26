'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/orders-cancel-route.test.js
 *
 * Tests du router routes/orders/cancel.js (POST /:id/cancel).
 *
 * Couverture :
 *   ✓ 404 si commande introuvable
 *   ✓ 403 si client tente d'annuler la commande d'un autre utilisateur
 *     (admin a accès à toutes les commandes)
 *   ✓ 422 si déjà cancelled/refunded, ou si collected
 *   ✓ 422 si statut au-delà du cutoff (CANCEL_CUTOFF_STATUS)
 *   ✓ Calcul du remboursement : F1 intégral ; F2 hors plancher sans mutation,
 *     uniquement si payment_status === 'paid'
 *   ✓ processRefund : appelé si isPaid && refundAmountKmf > 0,
 *     erreur → rollback + next(err)
 *   ✓ transitionOrderStatus : échec → rollback 422 ;
 *     succès → commit
 *   ✓ Reçu remboursement (post-commit, non bloquant)
 *   ✓ notifyCancellation appelé
 *   ✓ Message de réponse selon les cas (rien prélevé / wallet / stripe / cash)
 *   ✓ Erreur DB générique → rollback + next(err)
 */

const { makeClient, expectTransactionRolledBack, expectTransactionCommitted } = require('../integration/test-harness/mock-db');

jest.mock('../../db', () => ({ getClient: jest.fn(), query: jest.fn() }));

const mockState = { user: { id: 'user-1', role: 'client' } };
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = mockState.user; next(); },
  requireRole: roles => (req,res,next)=> roles.includes(req.user?.role)?next():res.status(403).json({error:'role_forbidden'}),
}));

jest.mock('../../middleware/validate', () => ({
  validate: () => (req, _res, next) => next(),
}));

jest.mock('../../utils/rules', () => ({
  getRule: jest.fn(),
}));

jest.mock('../../services/order-fx-snapshot', () => ({
  computeClosingRefund: jest.fn(async (_c, order, pct) => {
    const kmf = Math.round(Number(order.total_kmf) * pct / 100);
    return { kmf, eur: jest.requireActual('../../services/order-fx-snapshot').refundEurForKmf({ order, refundKmf: kmf }), type: pct >= 100 ? 'full' : 'partial' };
  }),
}));
jest.mock('../../services/refund-service', () => ({
  processRefund: jest.fn(),
}));
jest.mock('../../services/stripe-refund-authority', () => ({
  reserveStripeBusinessRefund: jest.fn(),
  executeReservedStripeRefund: jest.fn(),
}));
jest.mock('../../utils/alerts', () => ({ createAlert: jest.fn().mockResolvedValue({id:'alert-1'}) }));


jest.mock('../../services/notification-service', () => ({
  notifyCancellation: jest.fn(),
}));

jest.mock('../../services/order-status-machine', () => ({
  transitionOrderStatus: jest.fn(),
}));
jest.mock('../../services/g6-hub-recipe-closure',()=>({closeG6HubOrder:jest.fn()}));

jest.mock('../../services/documents/refund-receipt', () => ({
  issue: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../utils/logger', () => ({
  child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

const db = require('../../db');
const { getRule } = require('../../utils/rules');
const { processRefund } = require('../../services/refund-service');
const { reserveStripeBusinessRefund, executeReservedStripeRefund } = require('../../services/stripe-refund-authority');
const { createAlert } = require('../../utils/alerts');
const { computeClosingRefund } = require('../../services/order-fx-snapshot');
const { notifyCancellation } = require('../../services/notification-service');
const { transitionOrderStatus } = require('../../services/order-status-machine');
const refundReceiptService = require('../../services/documents/refund-receipt');

const express = require('express');
const request = require('supertest');

let app;

function orderRow(overrides = {}) {
  return {
    id: 'order-1', reference: 'CMD-001', user_id: 'user-1', status: 'pending',
    payment_status: 'unpaid', total_kmf: 10000, total_eur: 20.33,
    created_at: new Date().toISOString(), ordered_at: null,
    ...overrides,
  };
}

function defaultMocks() {
  getRule.mockImplementation((key, fallback) => Promise.resolve(fallback));
  transitionOrderStatus.mockResolvedValue({ success: true, cancelEffects: {} });
  db.query.mockResolvedValue({ rows: [] });
  reserveStripeBusinessRefund.mockResolvedValue({
    intentId: '11111111-2222-4333-8444-555555555555', status: 'reserved',
  });
  executeReservedStripeRefund.mockResolvedValue({
    status: 202, body: { refund_status: 'reserved', requires_reconciliation: true },
  });
  createAlert.mockResolvedValue({ id: 'alert-1' });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.user = { id: 'user-1', role: 'client' };
  defaultMocks();

  app = express();
  app.use(express.json());
  jest.isolateModules(() => {
    const router = require('../../routes/orders/cancel');
    app.use('/api/orders', router);
  });
  app.use((err, req, res, _next) => {
    res.status(500).json({ error: err.message });
  });
});

describe('orders/cancel — accès', () => {
  it('404 si commande introuvable', async () => {
    const client = makeClient([{ rows: [] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(404);
    expectTransactionRolledBack(client);
  });

  it('403 si client tente d\'annuler la commande d\'un autre', async () => {
    mockState.user = { id: 'someone-else', role: 'client' };
    const client = makeClient([{ rows: [orderRow({ user_id: 'owner-1' })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(403);
    expectTransactionRolledBack(client);
  });

  it('admin peut annuler la commande d\'un autre utilisateur', async () => {
    mockState.user = { id: 'admin-1', role: 'admin' };
    const client = makeClient([{ rows: [orderRow({ user_id: 'owner-1' })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
  });
});

describe('orders/cancel — statuts bloquants', () => {
  it.each(['cancelled', 'refunded'])('422 si déjà %s', async (status) => {
    const client = makeClient([{ rows: [orderRow({ status })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(422);
    expect(res.body.current_status).toBe(status);
    expectTransactionRolledBack(client);
  });

  it('422 si déjà collected', async () => {
    const client = makeClient([{ rows: [orderRow({ status: 'collected' })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/déjà collectée/);
    expectTransactionRolledBack(client);
  });

  it('422 si statut au-delà du cutoff', async () => {
    getRule.mockImplementation((key, fallback) => Promise.resolve(key === 'CANCEL_CUTOFF_STATUS' ? 'shipped' : fallback));
    const client = makeClient([{ rows: [orderRow({ status: 'shipped' })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(422);
    expect(res.body.cutoff_status).toBe('shipped');
    expectTransactionRolledBack(client);
  });

  it('autorise l\'annulation juste avant le cutoff dans le plancher garanti', async () => {
    getRule.mockImplementation((key, fallback) => Promise.resolve(key === 'CANCEL_CUTOFF_STATUS' ? 'shipped' : fallback));
    const client = makeClient([{ rows: [orderRow({ status: 'preparation' })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
  });
});

describe('orders/cancel — calcul remboursement', () => {
  it('pas de remboursement si commande non payée', async () => {
    const client = makeClient([{ rows: [orderRow({ payment_status: 'unpaid' })] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
    expect(processRefund).not.toHaveBeenCalled();
    expect(res.body.message).toMatch(/aucun prélèvement/);
  });

  it('FA-02 : wallet partiel remboursé séparément du net capturé, sans doubler la valeur', async () => {
    const mixed = orderRow({
      payment_status: 'paid', total_kmf: 6000, total_eur: 12.20,
      wallet_applied_kmf: 4000,
    });
    const client = makeClient([{ rows: [mixed] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'stripe', amountEur: 12.20, amountKmf: 6000 });
    transitionOrderStatus.mockResolvedValue({
      success: true,
      cancelEffects: { walletReversalAmount: 4000, walletReversalTxId: 'reverse-mixed-1' },
    });

    const res = await request(app).post('/api/orders/o1/cancel').send({});
    expect(res.status).toBe(200);
    expect(processRefund).toHaveBeenCalledWith(
      client, mixed, 6000, 12.20, 'full', 'Annulation client', 'user-1'
    );
    expect(res.body.refund.wallet_reversal.amount_kmf).toBe(4000);
    expectTransactionCommitted(client);
  });

  it('FA-14 : refuse le raccourci wallet-only si une capture EUR existe', async () => {
    const incoherent = orderRow({
      payment_status: 'paid', total_kmf: 0, total_eur: 5, wallet_applied_kmf: 10000,
    });
    const client = makeClient([{ rows: [incoherent] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(409);
    expect(processRefund).not.toHaveBeenCalled();
    expect(transitionOrderStatus).not.toHaveBeenCalled();
    expectTransactionRolledBack(client);
  });

  it('FA-14 : annule une commande 100% wallet sans faux remboursement PSP', async () => {
    const paidWithWallet = orderRow({
      payment_status: 'paid', total_kmf: 0, total_eur: 0, wallet_applied_kmf: 10000,
    });
    const client = makeClient([{ rows: [paidWithWallet] }]);
    db.getClient.mockResolvedValue(client);
    transitionOrderStatus.mockResolvedValue({
      success: true,
      cancelEffects: { walletReversalAmount: 10000, walletReversalTxId: 'reversal-1' },
    });

    const res = await request(app).post('/api/orders/o1/cancel').send({ reason: 'Annulation test' });

    expect(res.status).toBe(200);
    expect(computeClosingRefund).not.toHaveBeenCalled();
    expect(processRefund).not.toHaveBeenCalled();
    expect(transitionOrderStatus).toHaveBeenCalledWith(expect.objectContaining({
      orderId: 'o1', newStatus: 'cancelled', dbClient: client,
    }));
    expect(res.body.refund.wallet_reversal).toEqual({
      amount_kmf: 10000, wallet_tx_id: 'reversal-1',
    });
    expectTransactionCommitted(client);
  });

  it('remboursement 100% dans la fenêtre gratuite', async () => {
    getRule.mockImplementation((key, fallback) => {
      if (key === 'CANCEL_FREE_WINDOW_HOURS') return Promise.resolve(24);
      if (key === 'CANCEL_PARTIAL_REFUND_PCT') return Promise.resolve(80);
      return Promise.resolve(fallback);
    });
    const recentOrder = orderRow({
      payment_status: 'paid', total_kmf: 10000, total_eur: 20.33,
      created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    });
    const client = makeClient([{ rows: [recentOrder] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'stripe', amountEur: 20.33, amountKmf: 10000, stripeRefundId: 'rf_1' });

    const res = await request(app).post('/api/orders/o1/cancel').send({ reason: 'changement avis' });

    expect(res.status).toBe(200);
    expect(processRefund).toHaveBeenCalledWith(
      client, recentOrder, 10000, 20.33, 'full', 'changement avis', 'user-1'
    );
    expect(res.body.refund.cash_refund.in_free_window).toBe(true);
    expect(res.body.refund.cash_refund.type).toBe('full');
  });

  it('remboursement intégral hors plancher tant que le produit n’est pas acheté', async () => {
    getRule.mockImplementation((key, fallback) => {
      if (key === 'CANCEL_FREE_WINDOW_HOURS') return Promise.resolve(24);
      if (key === 'CANCEL_PARTIAL_REFUND_PCT') return Promise.resolve(80);
      return Promise.resolve(fallback);
    });
    const oldOrder = orderRow({
      payment_status: 'paid', total_kmf: 10000, total_eur: 20.33,
      created_at: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
    });
    const client = makeClient([{ rows: [oldOrder] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'stripe', amountEur: 20.33, amountKmf: 10000, stripeRefundId: 'rf_2' });

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
    expect(processRefund).toHaveBeenCalledWith(
      client, oldOrder, 10000, expect.any(Number), 'full', 'Annulation client', 'user-1'
    );
    expect(res.body.refund.cash_refund.in_free_window).toBe(false);
    expect(res.body.refund.cash_refund.type).toBe('full');
  });

  it.each([
    ['ordered', false, 'client'],
    ['preparation', false, 'client'],
    ['confirmed', true, 'client'],
    ['ordered', false, 'admin'],
  ])('F2 %s (PO=%s, rôle=%s) ne peut ni annuler ni rembourser hors plancher', async (status, has_committed_purchase, role) => {
    mockState.user = { id: 'user-1', role };
    const client = makeClient([{ rows: [orderRow({
      status, has_committed_purchase, payment_status: 'paid',
      created_at: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
      ordered_at: new Date().toISOString(),
    })] }]);
    db.getClient.mockResolvedValue(client);
    const res = await request(app).post('/api/orders/o1/cancel').send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CANCEL_REQUEST_REQUIRED');
    expect(computeClosingRefund).not.toHaveBeenCalled();
    expect(processRefund).not.toHaveBeenCalled();
    expect(reserveStripeBusinessRefund).not.toHaveBeenCalled();
    expect(transitionOrderStatus).not.toHaveBeenCalled();
    expect(refundReceiptService.issue).not.toHaveBeenCalled();
    expect(notifyCancellation).not.toHaveBeenCalled();
    expectTransactionRolledBack(client);
  });

  const bought = (extra = {}) => orderRow({ status: 'ordered', payment_status: 'paid', has_committed_purchase: true,
    created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(), ...extra });

  it('achat engagé depuis moins de 24 h : le client ne peut plus annuler', async () => {
    const client = makeClient([{ rows: [bought()] }]); db.getClient.mockResolvedValue(client);
    const res = await request(app).post('/api/orders/o1/cancel').send({ reason: 'je change d’avis' });
    expect(res.status).toBe(409); expect(res.body.code).toBe('CANCEL_REQUEST_REQUIRED');
    expect(res.body.error).toMatch(/déjà acheté.*service client/);
    expect(processRefund).not.toHaveBeenCalled(); expectTransactionRolledBack(client);
  });

  it('payée mais pas encore achetée, moins de 24 h : annulation libre malgré le statut ordered', async () => {
    const client = makeClient([{ rows: [bought({ has_committed_purchase: false })] }]); db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'wallet_credit', amountEur: 20.33, amountKmf: 10000 });
    expect((await request(app).post('/api/orders/o1/cancel').send({})).status).toBe(200); expectTransactionCommitted(client);
  });

  it('direction : exception motivée avant emballage, refusée sans motif ou une fois emballée', async () => {
    mockState.user = { id: 'admin-1', role: 'admin' };
    const go = async (row, reason) => { const client = makeClient([{ rows: [row] }]); db.getClient.mockResolvedValue(client); return request(app).post('/api/orders/o1/cancel').send({ reason }); };
    processRefund.mockResolvedValue({ method: 'wallet_credit', amountEur: 20.33, amountKmf: 10000 });
    expect((await go(bought(), 'court')).body.code).toBe('CANCEL_REQUEST_REQUIRED');
    expect((await go(bought({ has_packed_item: true }), 'retour fournisseur gratuit')).body.code).toBe('CANCEL_ALREADY_PACKED');
    expect(processRefund).not.toHaveBeenCalled();
    expect((await go(bought({ has_packed_item: false }), 'retour fournisseur gratuit')).status).toBe(200);
    expect(processRefund).toHaveBeenCalledTimes(1);
  });

  it('F3 : configuration permissive ne rouvre jamais une commande expédiée', async () => {
    getRule.mockImplementation((key, fallback) => Promise.resolve(key === 'CANCEL_CUTOFF_STATUS' ? 'collected' : fallback));
    const client = makeClient([{ rows: [orderRow({ status: 'shipped', payment_status: 'paid' })] }]);
    db.getClient.mockResolvedValue(client);
    const res = await request(app).post('/api/orders/o1/cancel').send({});
    expect(res.status).toBe(422);
    expect(processRefund).not.toHaveBeenCalled();
    expect(transitionOrderStatus).not.toHaveBeenCalled();
    expectTransactionRolledBack(client);
  });

  it('erreur pendant processRefund → rollback + next(err)', async () => {
    const order = orderRow({ payment_status: 'paid', total_kmf: 10000, total_eur: 20.33 });
    const client = makeClient([{ rows: [order] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockRejectedValue(new Error('stripe indisponible'));

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(500);
    expectTransactionRolledBack(client);
  });
});

describe('orders/cancel — machine de statut', () => {
  it('422 si la transition échoue', async () => {
    const client = makeClient([{ rows: [orderRow()] }]);
    db.getClient.mockResolvedValue(client);
    transitionOrderStatus.mockResolvedValue({ success: false, error: 'transition invalide' });

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('transition invalide');
    expectTransactionRolledBack(client);
  });

  it('succès → commit, status cancelled', async () => {
    const client = makeClient([{ rows: [orderRow()] }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expectTransactionCommitted(client);
  });
});

describe('orders/cancel — effets post-commit', () => {
  it('émet le reçu de remboursement si refundResult présent', async () => {
    const order = orderRow({ payment_status: 'paid', total_kmf: 10000, total_eur: 20.33 });
    const client = makeClient([{ rows: [order] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'stripe', amountEur: 20.33, amountKmf: 10000 });
    db.query.mockResolvedValue({ rows: [{ id: 'refund-row-1' }] });

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
    await new Promise(process.nextTick);
    await new Promise(process.nextTick);
    expect(refundReceiptService.issue).toHaveBeenCalledWith('refund-row-1', { issuedBy: 'user-1' });
  });

  it('notifyCancellation appelé avec les infos de remboursement', async () => {
    const order = orderRow({ payment_status: 'paid', total_kmf: 10000, total_eur: 20.33 });
    const client = makeClient([{ rows: [order] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'stripe', amountEur: 20.33, amountKmf: 10000 });

    await request(app).post('/api/orders/o1/cancel').send({});

    expect(notifyCancellation).toHaveBeenCalledWith(order, {
      method: 'stripe', amountEur: 20.33, amountKmf: 10000,
    });
  });

  it('notifyCancellation appelé avec null si pas de remboursement cash', async () => {
    const order = orderRow({ payment_status: 'unpaid' });
    const client = makeClient([{ rows: [order] }]);
    db.getClient.mockResolvedValue(client);

    await request(app).post('/api/orders/o1/cancel').send({});

    expect(notifyCancellation).toHaveBeenCalledWith(order, null);
  });
});

describe('orders/cancel — message de réponse', () => {
  it('inclut le reversal wallet dans le message', async () => {
    const client = makeClient([{ rows: [orderRow({ payment_status: 'unpaid' })] }]);
    db.getClient.mockResolvedValue(client);
    transitionOrderStatus.mockResolvedValue({
      success: true,
      cancelEffects: { walletReversalAmount: 3000, walletReversalTxId: 'tx-1' },
    });

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/3.000 KMF reversés sur votre wallet/);
    expect(res.body.refund.wallet_reversal).toEqual({ amount_kmf: 3000, wallet_tx_id: 'tx-1' });
  });

  it('message cash (non-stripe) avec montant KMF', async () => {
    const order = orderRow({ payment_status: 'paid', total_kmf: 10000, total_eur: 20.33 });
    const client = makeClient([{ rows: [order] }]);
    db.getClient.mockResolvedValue(client);
    processRefund.mockResolvedValue({ method: 'cash', amountEur: 20.33, amountKmf: 10000 });

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/crédités en avoir/);
  });
});

describe('orders/cancel — erreur générique', () => {
  it('erreur DB inattendue → rollback + next(err) → 500', async () => {
    const client = makeClient([{ error: new Error('connexion perdue') }]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders/o1/cancel').send({});

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'connexion perdue' });
    expectTransactionRolledBack(client);
  });
});


describe('FA-08 — annulation Stripe par intention durable', () => {
  const stripeOrder = (overrides={})=>orderRow({
    payment_status: 'paid', payment_mode: 'stripe_eur', stripe_payment_id: 'pi_test_original',
    total_kmf: 10000, total_eur: '20.33', market_id: 'market-1',
    ...overrides,
  });
  it('reserve DANS transaction, COMMIT avant tout post-commit, 202 tant que PSP non verifie', async () => {
    const order = stripeOrder();
    const client = makeClient([{ rows: [order] }]);
    db.getClient.mockResolvedValue(client);
    executeReservedStripeRefund.mockImplementationOnce(async() => {
      const calls=client.calls.map(x=>x.sql);
      expect(calls).toContain('COMMIT');
      return {status:202,body:{refund_status:'reserved',requires_reconciliation:true}};
    });
    const result=await request(app).post('/api/orders/o1/cancel').send({});
    expect(result.status).toBe(202);
    expect(reserveStripeBusinessRefund).toHaveBeenCalledWith(client,expect.objectContaining({
      order, operationKey:'cancel:order:o1',amountEur:20.33,
    }));
    expect(executeReservedStripeRefund).toHaveBeenCalledWith(expect.objectContaining({
      orderId:'o1',intentId:'11111111-2222-4333-8444-555555555555',
    }));
    expect(processRefund).not.toHaveBeenCalled();
    expect(result.body.refund.psp_pending.refund_status).toBe('reserved');
    expect(result.body.message).not.toMatch(/€ remboursés via Stripe/);
    expectTransactionCommitted(client);
  });
  it('transition de commande refusee => aucune sortie PSP et rollback de la reservation',async()=>{
    const client=makeClient([{rows:[stripeOrder()]}]);db.getClient.mockResolvedValue(client);
    transitionOrderStatus.mockResolvedValueOnce({success:false,error:'too late'});
    const res=await request(app).post('/api/orders/o1/cancel').send({});
    expect(res.status).toBe(422);
    expect(reserveStripeBusinessRefund).toHaveBeenCalledTimes(1);
    expect(executeReservedStripeRefund).not.toHaveBeenCalled();
    expectTransactionRolledBack(client);
  });
  it('commit annulation puis timeout executor => 202 et alerte hors transaction',async()=>{
    const client=makeClient([{rows:[stripeOrder()]}]);db.getClient.mockResolvedValue(client);
    executeReservedStripeRefund.mockRejectedValueOnce(new Error('PSP unavailable after commit'));
    const res=await request(app).post('/api/orders/o1/cancel').send({});
    expect(res.status).toBe(202);
    expectTransactionCommitted(client);
    expect(createAlert).toHaveBeenCalledWith(db,expect.objectContaining({
      entityType:'order',type:'refund_provider_reconciliation_required',severity:'high',
    }));
    expect(processRefund).not.toHaveBeenCalled();
  });
  it('rejeu de commande annulee lit intention et ne reenvoie pas Stripe',async()=>{
    const client=makeClient([
      {rows:[stripeOrder({status:'cancelled'})]},
      {rows:[{id:'intent-old',status:'unknown'}]},
    ]);
    db.getClient.mockResolvedValue(client);
    const res=await request(app).post('/api/orders/o1/cancel').send({});
    expect(res.status).toBe(202);
    expect(res.body.refund.intent_id).toBe('intent-old');
    expect(executeReservedStripeRefund).not.toHaveBeenCalled();
    expectTransactionRolledBack(client);
  });
});

describe('G6-CLEANUP D : route dédiée sans PSP',()=>{
  const {closeG6HubOrder}=require('../../services/g6-hub-recipe-closure');
  test('admin peut clôturer une recette uniquement via le service protégé',async()=>{
    mockState.user={id:'admin',role:'admin'};
    closeG6HubOrder.mockResolvedValueOnce({status:'cancelled',external_calls:0});
    const res=await request(app).post('/api/orders/o1/close-g6-hub-recipe').send({reason:'Fin de campagne'});
    expect(res.status).toBe(200);
    expect(closeG6HubOrder).toHaveBeenCalledWith('o1',{actor:mockState.user,reason:'Fin de campagne'});
    expect(processRefund).not.toHaveBeenCalled();
    expect(executeReservedStripeRefund).not.toHaveBeenCalled();
  });
  test('le refus métier est explicite et aucun PSP n est appelé',async()=>{
    mockState.user={id:'admin',role:'admin'};
    closeG6HubOrder.mockRejectedValueOnce(Object.assign(new Error('non G6'),{status:403,code:'G6_HUB_NOT_RECIPE'}));
    const res=await request(app).post('/api/orders/o1/close-g6-hub-recipe').send({reason:'Fin de campagne'});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('G6_HUB_NOT_RECIPE');
    expect(processRefund).not.toHaveBeenCalled();
  });
});
