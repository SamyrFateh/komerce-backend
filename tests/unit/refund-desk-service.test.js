'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Poste de remboursement : décisions du guide (carte, espèces, Mobile Money), refus et reprise. Les écritures réelles sont prouvées sur PostgreSQL dans refund-desk-postgres.test.js.
 */
jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../services/item-refund-reservation-service', () => ({ readVerifiedShortageCandidates: jest.fn(), calculateRefundShare: jest.fn(() => ({ amountEur: '4.50' })), reserveVerifiedShortage: jest.fn() }));
jest.mock('../../services/item-refund-psp-orchestrator', () => ({ executeReservedItemRefund: jest.fn() }));
jest.mock('../../services/local-item-refund-reservation', () => ({ sourceForPaidLocalOrder: jest.fn(), localShare: jest.fn(({ quantity }) => ({ amountMinor: 5000 * quantity })), reserveLocalShortage: jest.fn() }));
jest.mock('../../services/n27-remnant-cancellation-service', () => ({ readN27RemnantContext: jest.fn(async () => ({ items: [] })) }));
jest.mock('../../services/local-cash-refund-handoff', () => ({ authorizeCashRefund: jest.fn(), beginCashHandoff: jest.fn(), confirmCashHandoff: jest.fn(async () => ({ documentStatus: 'issued' })) }));
jest.mock('../../services/local-mobile-refund-handoff', () => ({ recordManualMobileRefund: jest.fn(async () => ({ documentStatus: 'pending' })) }));
jest.mock('../../services/market-team-mode-service', () => ({ isSolo: jest.fn(async () => false) }));
const desk = require('../../services/refund-desk-service');
const psp = require('../../services/item-refund-reservation-service');
const pspRun = require('../../services/item-refund-psp-orchestrator');
const local = require('../../services/local-item-refund-reservation');
const remnant = require('../../services/n27-remnant-cancellation-service');
const cash = require('../../services/local-cash-refund-handoff');
const mobile = require('../../services/local-mobile-refund-handoff');
const { isSolo } = require('../../services/market-team-mode-service');

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const boss = { id: id(1), role: 'admin' }, agent = { id: id(2), role: 'agent_relais' }, other = { id: id(3), role: 'admin' };
const env = { KOMERCE_ENV: 'staging', FABLE_LOCAL_REFUND_RESERVATIONS_ENABLED: '1', FABLE_LOCAL_CASH_REFUND_HANDOFF_ENABLED: '1', FABLE_LOCAL_MOBILE_REFUND_HANDOFF_ENABLED: '1', E7_ITEM_RESERVATIONS_ENABLED: '1', E7_SANDBOX_REFUND_EXECUTION_ENABLED: '1' };
/** Base fictive : chaque lecture reconnue par un mot de sa requête. */
const base = answers => ({ query: jest.fn(async sql => ({ rows: (Object.entries(answers).find(([word]) => sql.includes(word)) || [, []])[1] })) });
const ORDER = 'FROM orders o LEFT JOIN users', PRICES = 'SELECT id, price_kmf', MODE = 'SELECT payment_mode::text', DEBT = 'FROM local_item_refund_reservations r', HOLD = 'AS kmf FROM cash_custody_movements', AGENTS = "u.role = 'agent_relais'", ADMINS = "role = 'admin'", CARDS = 'FROM order_item_refund_reservations r', CAPTURE = 'external_transaction_id FROM';
const order = (more = {}) => ({ id: id(10), reference: 'CM-1', status: 'available', payment_mode: 'stripe_eur', payment_status: 'paid', total_kmf: '7500', total_eur: '15', ...more });
const debt = (more = {}) => ({ id: id(20), order_id: id(10), order_item_id: id(11), market_id: id(30), payment_mode: 'cash_relais', currency: 'XAF', minor_unit: 0, amount_minor: '5000', amount_kmf: '3750', quantity: 1, capture_ref: 'CAP', reference: 'CM-1', created_at: '2027-01-01', ...more });
const code = work => work.then(() => 'accepté', error => error.code);
beforeEach(() => { jest.clearAllMocks(); isSolo.mockResolvedValue(false); });

describe('recherche d’une commande', () => {
  const item = (n, more = {}) => ({ id: id(n), product_name: 'Article ' + n, quantity: 1, qty_collected: 0, qty_refunded: 0, ...more });
  test('chaque article dit pourquoi il peut, ou ne peut pas, être remboursé', async () => {
    psp.readVerifiedShortageCandidates.mockResolvedValue({ candidates: [{ order_item_id: id(11), available_quantity: 1, proof: 'relay_receipt', incident_id: id(40) }, { order_item_id: id(12), available_quantity: 2, proof: 'supplier', incident_id: id(41) }],
      items: [item(11), item(12, { quantity: 3 }), item(13, { qty_refunded: 1 }), item(14, { qty_collected: 1 }), item(15), item(16), item(17)] });
    remnant.readN27RemnantContext.mockResolvedValue({ items: [{ id: id(15), blocked_reason: 'transport_pending' }, { id: id(16), blocked_reason: 'supplier_commitment_pending' }] });
    local.sourceForPaidLocalOrder.mockResolvedValue({ paidMinor: 10000, minorUnit: 0, currency: 'XAF' });
    const view = await desk.lookup({ reference: 'cm-1', actor: boss, env, db: base({ [ORDER]: [order({ payment_mode: 'cash_relais' })] }) });
    expect(view.order.total).toEqual({ amount: 10000, currency: 'XAF' });
    expect(view.items.map(x => x.why)).toEqual(['Déclaré manquant par le relais', '2 sur 3 · le fournisseur ne peut pas le livrer', 'Déjà remboursé', 'Remis au client', 'Encore en route', 'Attendu du fournisseur', 'Personne ne l’a déclaré manquant']);
    expect(view.items[1].amounts).toEqual([{ amount: 5000, currency: 'XAF' }, { amount: 10000, currency: 'XAF' }]);
    expect(view.items.slice(2).every(x => x.max === 0 && !x.incident_id)).toBe(true);
  });
  test('carte : part en euros ; rail fermé : rien n’est proposé et l’écran le dit', async () => {
    psp.readVerifiedShortageCandidates.mockResolvedValue({ blocked: true, candidates: [{ order_item_id: id(11), available_quantity: 1, proof: 'relay' }], items: [item(11), item(12)] });
    const db = base({ [ORDER]: [order()] }), view = await desk.lookup({ reference: 'CM-1', actor: boss, env, db });
    expect(view.items[0]).toMatchObject({ max: 1, amounts: [{ amount: 4.5, currency: 'EUR' }] }); expect(view.items[1].why).toBe('Un remboursement est déjà en cours sur cette commande');
    const closed = await desk.lookup({ reference: 'CM-1', actor: boss, env: {}, db }); expect(closed.message).toMatch(/pas encore activé/); expect(closed.items[0].max).toBe(0);
  });
  test('commande impayée, autre moyen de paiement, encaissement non vérifié, montant incalculable, inconnue, non autorisé', async () => {
    const look = (o, actor = boss) => desk.lookup({ reference: 'CM-1', actor, env, db: base({ [ORDER]: o ? [o] : [] }) });
    expect((await look(order({ payment_status: 'pending' }))).message).toMatch(/pas payée/); expect((await look(order({ payment_mode: 'autre' }))).message).toMatch(/article par article/);
    psp.readVerifiedShortageCandidates.mockResolvedValue({ candidates: [{ order_item_id: id(11), available_quantity: 1, proof: 'relay' }], items: [item(11, { product_name: null })] });
    local.sourceForPaidLocalOrder.mockRejectedValueOnce(new Error('Encaissement introuvable'));
    expect(await look(order({ payment_mode: 'mobile_money' }))).toMatchObject({ message: 'Encaissement introuvable', order: { total: null }, items: [{ name: 'Article', amounts: [null] }] });
    psp.calculateRefundShare.mockImplementationOnce(() => { throw Error('prix absent'); }); expect((await look(order())).items[0].amounts).toEqual([null]);
    expect(await code(look(null))).toBe('REFUND_ORDER_NOT_FOUND'); expect(await code(look(order(), agent))).toBe('REFUND_ADMIN_REQUIRED');
  });
});

describe('décider', () => {
  const ask = (mode, more = {}) => desk.start({ orderId: id(10), orderItemId: id(11), incidentId: id(40), operationKey: id(50), quantity: 1, actor: boss, env, db: base({ [MODE]: mode ? [{ payment_mode: mode }] : [] }), ...more });
  test('espèces et Mobile Money : dette à rendre ; carte : l’argent repart aussitôt ou l’état réel est dit', async () => {
    local.reserveLocalShortage.mockResolvedValue({ reservationId: id(20) }); expect(await ask('mobile_money')).toEqual({ id: id(20), state: 'due' });
    psp.reserveVerifiedShortage.mockResolvedValue({ reservationId: id(21), status: 'reserved' });
    for (const [answer, state] of [[{ paid: true }, 'done'], [{ status: 'failed' }, 'failed'], [{ status: 'pending' }, 'checking']]) { pspRun.executeReservedItemRefund.mockResolvedValueOnce(answer); expect((await ask('paypal_eur')).state).toBe(state); }
    psp.reserveVerifiedShortage.mockResolvedValueOnce({ reservationId: id(21), status: 'confirmed' }); expect((await ask('stripe_eur')).state).toBe('done'); expect(pspRun.executeReservedItemRefund).toHaveBeenCalledTimes(3);
  });
  test('refus sans écriture', async () => {
    expect(await code(ask('stripe_eur', { incidentId: 'x' }))).toBe('REFUND_REQUEST_INVALID'); expect(await code(ask(null))).toBe('REFUND_ORDER_NOT_FOUND');
    expect(await code(ask('stripe_eur', { env: { ...env, KOMERCE_ENV: 'production' } }))).toBe('REFUND_RAIL_CLOSED'); expect(await code(ask('autre'))).toBe('REFUND_RAIL_CLOSED'); expect(await code(ask('stripe_eur', { actor: agent }))).toBe('REFUND_ADMIN_REQUIRED');
    expect(psp.reserveVerifiedShortage).not.toHaveBeenCalled(); expect(local.reserveLocalShortage).not.toHaveBeenCalled();
  });
});

test('liste : chacun lit son geste ; l’agent ne voit ni les cartes ni le nom du client', async () => {
  const rows = [debt(), debt({ id: id(21), cash_status: 'approved', holder_id: agent.id, holder_name: 'Awa', client_name: 'Client' }), debt({ id: id(22), cash_status: 'settled', cash_approver: boss.id, holder_id: boss.id }), debt({ id: id(23), payment_mode: 'mobile_money' }),
    debt({ id: id(24), payment_mode: 'mobile_money', mobile_status: 'approved', operator_id: boss.id, mobile_approver: other.id }), debt({ id: id(25), payment_mode: 'mobile_money', mobile_status: 'started', operator_id: boss.id, mobile_approver: other.id }), debt({ id: id(26), payment_mode: 'mobile_money', mobile_status: 'settled', operator_id: boss.id, mobile_approver: other.id, confirmed_by: id(9) })];
  const cards = ['confirmed', 'failed', 'reserved', 'processing'].map((status, n) => ({ id: id(60 + n), status, created_at: '2026-12-0' + (n + 1) })), db = base({ [DEBT]: rows, [CARDS]: cards });
  const { refunds } = await desk.list({ actor: boss, db, env }), state = Object.fromEntries(refunds.map(r => [Number(r.id.slice(-4)), r.state]));
  expect(state).toEqual({ 20: 'cash_choose', 21: 'wait', 22: 'done', 23: 'mobile_send', 24: 'mobile_start', 25: 'wait', 26: 'done', 60: 'done', 61: 'failed', 62: 'card_reserved', 63: 'checking' });
  expect(refunds.at(-1).state).toBe('done'); expect(refunds.find(r => r.id === id(22)).alone).toBe(true); expect(refunds.find(r => r.id === id(26)).alone).toBe(false);
  isSolo.mockResolvedValue(true); expect((await desk.list({ actor: boss, db, env })).refunds.find(r => r.id === id(25)).state).toBe('mobile_confirm');
  const mine = (await desk.list({ actor: agent, db: base({ [DEBT]: [rows[1]] }), env })).refunds; expect(mine).toMatchObject([{ state: 'cash_give', client_name: null }]);
  expect(await code(desk.list({ actor: { id: id(8), role: 'client' }, db, env }))).toBe('REFUND_FORBIDDEN');
});

describe('espèces', () => {
  const agents = [{ id: id(4), name: 'Loin', kmf: 9000, near: false }, { id: agent.id, name: 'Près', kmf: 4000, near: true }, { id: id(5), name: 'Vide', kmf: 0, near: true }];
  test('qui rend l’argent : celui qui a la somme d’abord ; « Seul », la direction aussi', async () => {
    const db = base({ [DEBT]: [debt()], [AGENTS]: agents, [HOLD]: [{ kmf: 3750 }] });
    expect((await desk.detail({ id: id(20), actor: boss, db })).holders.map(h => [h.name, h.enough])).toEqual([['Près', true], ['Loin', true], ['Vide', false]]);
    isSolo.mockResolvedValue(true); expect((await desk.detail({ id: id(20), actor: boss, db })).holders[0]).toMatchObject({ me: true, cash: 5000, enough: true });
  });
  test('désigner exige la somme en caisse ; rendre réserve puis confirme, et une reprise ne réserve pas deux fois', async () => {
    const db = base({ [DEBT]: [debt()], [AGENTS]: agents, [HOLD]: [{ kmf: 3750 }] }), assign = more => desk.assign({ id: id(20), holderId: agent.id, actor: boss, db, env, ...more });
    await assign(); expect(cash.authorizeCashRefund).toHaveBeenCalledWith(expect.objectContaining({ holderId: agent.id, reservationId: id(20) }));
    expect(await code(assign({ holderId: '' }))).toBe('REFUND_HOLDER_REQUIRED'); expect(await code(assign({ db: base({ [DEBT]: [debt()], [HOLD]: [{ kmf: 10 }] }) }))).toBe('REFUND_CASH_SHORT'); expect(await code(assign({ db: base({ [DEBT]: [debt({ payment_mode: 'mobile_money' })] }) }))).toBe('REFUND_STEP_INVALID');
    const ready = more => debt({ authorization_id: id(70), cash_status: 'approved', holder_id: agent.id, cash_approver: boss.id, ...more }), give = (row, more) => desk.give({ id: id(20), piece: 'id_card', receipt: '118', actor: agent, env, db: base({ [DEBT]: [row], [HOLD]: [{ kmf: 3750 }] }), ...more });
    expect(await give(ready())).toMatchObject({ state: 'done', receipt_issued: true }); expect(cash.beginCashHandoff).toHaveBeenCalledTimes(1); await give(ready({ cash_status: 'handoff_pending' })); expect(cash.beginCashHandoff).toHaveBeenCalledTimes(1);
    expect(cash.confirmCashHandoff.mock.calls[0][0].witnessProofRef).toMatch(/AUTRE PERSONNE/); await give(ready({ cash_approver: agent.id })); expect(cash.confirmCashHandoff.mock.calls[2][0].witnessProofRef).toMatch(/SEULE PERSONNE/);
    expect(await give(ready({ cash_status: 'settled' }))).toEqual({ id: id(20), state: 'done' }); expect(cash.confirmCashHandoff).toHaveBeenCalledTimes(3);
    expect(await code(give(ready(), { piece: 'x' }))).toBe('REFUND_PIECE_REQUIRED'); expect(await code(give(ready(), { receipt: ' ' }))).toBe('REFUND_FIELD_REQUIRED'); expect(await code(give(ready(), { actor: boss }))).toBe('REFUND_NOT_HOLDER'); expect(await code(give(ready(), { db: base({ [DEBT]: [ready()], [HOLD]: [{ kmf: 1 }] }) }))).toBe('REFUND_CASH_SHORT');
    expect((await desk.detail({ id: id(20), actor: agent, db: base({ [DEBT]: [ready()], [HOLD]: [{ kmf: 7500 }] }) })).cash_in_hand).toBe(10000);
    expect(await code(desk.detail({ id: id(20), actor: { id: id(7), role: 'agent_relais' }, db }))).toBe('REFUND_NOT_FOUND'); expect(await code(desk.detail({ id: 'x', actor: boss, db }))).toBe('REFUND_NOT_FOUND');
  });
});

test('Mobile Money : approuver, réserver l’envoi, confirmer ; « En équipe » une autre personne envoie', async () => {
  const number = '+237 699 00 11 22', db = more => base({ [DEBT]: [debt({ payment_mode: 'mobile_money', ...more })], [ADMINS]: [{ id: other.id, name: 'Autre' }], [CAPTURE]: [{ external_transaction_id: 'OM-IN' }] }), act = () => mobile.recordManualMobileRefund.mock.calls.map(([x]) => x.action);
  const send = (row, more) => desk.prepareSend({ id: id(20), number, actor: boss, db: db(row), env, ...more });
  expect((await desk.detail({ id: id(20), actor: boss, db: db() })).senders).toEqual([{ id: other.id, name: 'Autre' }]);
  expect(await code(send())).toBe('REFUND_SENDER_REQUIRED'); await send({}, { senderId: other.id }); expect(act()).toEqual(['approve']); expect(mobile.recordManualMobileRefund.mock.calls[0][0].body.operator_id).toBe(other.id);
  isSolo.mockResolvedValue(true); await send(); await send({ mobile_status: 'approved' }); expect(act()).toEqual(['approve', 'approve', 'start', 'start']);
  expect(await code(send({}, { number: '12' }))).toBe('REFUND_NUMBER_REQUIRED'); expect(await code(send({ payment_mode: 'cash_relais' }))).toBe('REFUND_STEP_INVALID');
  const confirm = more => desk.confirmSend({ id: id(20), number, transfer: 'OM-123456', actor: boss, db: db({ mobile_status: 'started' }), env, ...more });
  expect(await confirm()).toEqual({ id: id(20), state: 'done', receipt_issued: false }); const last = mobile.recordManualMobileRefund.mock.calls.at(-1)[0]; expect(last).toMatchObject({ action: 'confirm', body: { capture_external_transaction_id: 'OM-IN', amount_minor: '5000', currency: 'XAF' } });
  // Le numéro n'est jamais transmis en clair, et sa mise en forme ne change pas l'empreinte.
  expect(JSON.stringify(last)).not.toContain('699'); await confirm({ number: '00237699001122' }); expect(mobile.recordManualMobileRefund.mock.calls.at(-1)[0].body.payee_fingerprint).toBe(last.body.payee_fingerprint);
  expect(await code(confirm({ transfer: 'X' }))).toBe('REFUND_FIELD_REQUIRED');
});
