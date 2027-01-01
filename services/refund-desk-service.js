/**
 * @komerce-arch
 * @role          refund-desk-orchestrator
 * @domain        refunds
 * @layer         service
 * @criticality   high
 * @inputs        order reference, verified missing line, admin or cash holder session
 * @outputs       readable refund context, one list, guided settlement through the existing refund writers
 * @depends       db.js, services/item-refund-reservation-service.js, services/item-refund-psp-orchestrator.js, services/local-item-refund-reservation.js, services/n27-remnant-cancellation-service.js, services/local-cash-refund-handoff.js, services/local-mobile-refund-handoff.js, services/market-team-mode-service.js
 * @used-by       routes/refund-desk.js
 * @db-read       orders, users, relais, markets, products, order_items, local_item_refund_reservations, local_cash_refund_authorizations, local_mobile_refund_handoffs, order_item_refund_reservations, refund_execution_intents, mobile_money_transactions, cash_collections, cash_custody_movements
 * @db-write      none
 * @db-write-via:local-item-refund-reservation local_item_refund_reservations
 * @db-write-via:item-refund-reservation-service order_item_refund_reservations, refund_execution_intents
 * @db-write-via:local-cash-refund-handoff local_cash_refund_authorizations, local_cash_refund_payouts
 * @db-write-via:local-mobile-refund-handoff local_mobile_refund_handoffs
 * @doctrine      no_parallel_money_writer, refund_to_original_payer, proof_of_shortage_required, operator_never_types_an_identifier
 * @impact-areas  refunds, cash, payments
 * @version       2027-01
 */
'use strict';
const crypto = require('node:crypto');
const dbDefault = require('../db');
const psp = require('./item-refund-reservation-service');
const pspRun = require('./item-refund-psp-orchestrator');
const local = require('./local-item-refund-reservation');
const remnant = require('./n27-remnant-cancellation-service');
const cash = require('./local-cash-refund-handoff');
const mobile = require('./local-mobile-refund-handoff');
const { isSolo } = require('./market-team-mode-service');

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LOCAL = ['cash_relais', 'mobile_money'], CARD = ['stripe_eur', 'paypal_eur'];
const PIECES = Object.freeze({ id_card: 'CARTE D IDENTITE', passport: 'PASSEPORT', other: 'AUTRE PIECE' });
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const major = (minor, unit) => Number(minor) / 10 ** Number(unit || 0);
const clean = (value, min, text, code = 'REFUND_FIELD_REQUIRED') => { const v = typeof value === 'string' ? value.trim() : ''; if (v.length < min || v.length > 120 || /[\x00-\x1f]/.test(v)) fail(400, code, text); return v; };

/** Les mêmes interrupteurs que les écritures existantes : cet écran n'ouvre rien de plus. */
function rails(env = process.env) {
  const on = name => env[name] === '1', recipe = ['staging', 'test'].includes(env.KOMERCE_ENV), debts = recipe && on('FABLE_LOCAL_REFUND_RESERVATIONS_ENABLED');
  return { cash_relais: debts && on('FABLE_LOCAL_CASH_REFUND_HANDOFF_ENABLED'), mobile_money: debts && on('FABLE_LOCAL_MOBILE_REFUND_HANDOFF_ENABLED'),
    card: env.KOMERCE_ENV === 'staging' && on('E7_ITEM_RESERVATIONS_ENABLED') && on('E7_SANDBOX_REFUND_EXECUTION_ENABLED') };
}
const open = (mode, env) => CARD.includes(mode) ? rails(env).card : rails(env)[mode] === true;
const CLOSED = { cash_relais: 'Le remboursement en espèces n’est pas encore activé.', mobile_money: 'Le remboursement Mobile Money n’est pas encore activé.', card: 'Le remboursement partiel sur carte n’est pas encore activé.' };
const mustBeOpen = (mode, env) => { if (!open(mode, env)) fail(409, 'REFUND_RAIL_CLOSED', CLOSED[CARD.includes(mode) ? 'card' : mode] || 'Ce moyen de paiement ne se rembourse pas ici.'); };
const admin = actor => { if (!actor?.id || actor.role !== 'admin') fail(403, 'REFUND_ADMIN_REQUIRED', 'Décision réservée à la direction.'); };

/** Une référence suffit : qui a payé, comment, et ce qui peut être remboursé article par article. */
async function lookup({ reference, actor, db = dbDefault, env = process.env }) {
  admin(actor);
  const ref = String(reference || '').trim();
  const { rows: [o] } = await db.query(
    `SELECT o.id, o.reference, o.status::text AS status, o.payment_mode::text AS payment_mode, o.payment_status::text AS payment_status, o.market_id, o.relais_id,
            o.total_kmf, o.total_eur, o.fx_snapshot, COALESCE(o.confirmed_at, o.created_at) AS paid_at, u.full_name AS client_name, rel.name AS relay_name, m.code AS market_code
       FROM orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN relais rel ON rel.id = o.relais_id LEFT JOIN markets m ON m.id = o.market_id
      WHERE UPPER(o.reference) = UPPER($1)`, [ref]);
  if (!o) fail(404, 'REFUND_ORDER_NOT_FOUND', 'Aucune commande ne porte cette référence.');
  const isLocal = LOCAL.includes(o.payment_mode), card = CARD.includes(o.payment_mode), paid = o.payment_status === 'paid';
  const view = { order: { id: o.id, reference: o.reference, status: o.status, paid, payment_mode: o.payment_mode, paid_at: o.paid_at, client_name: o.client_name, relay_name: o.relay_name, market_code: o.market_code, total: null }, items: [], message: null,
    can_cancel_order: !['cancelled', 'refunded', 'collected', 'shipped', 'in_transit', 'available'].includes(o.status) };
  if (!paid || !(isLocal || card)) { view.message = !paid ? 'Cette commande n’est pas payée : il n’y a rien à rembourser.' : 'Ce moyen de paiement ne se rembourse pas article par article.'; return view; }
  // La preuve est le constat du relais ou la clôture du fournisseur ; la phase n'explique que les articles sans constat.
  const [context, phases] = await Promise.all([psp.readVerifiedShortageCandidates({ orderReference: o.reference, actor, db, allowLocal: isLocal }), isLocal ? remnant.readN27RemnantContext({ orderReference: o.reference, actor, db }) : { items: [] }]);
  const phase = new Map(phases.items.map(item => [String(item.id), item.blocked_reason]));
  const source = isLocal ? await local.sourceForPaidLocalOrder(db, o).catch(error => { view.message = error.message; return null; }) : null;
  const { rows: prices } = await db.query('SELECT id, price_kmf FROM order_items WHERE order_id = $1', [o.id]);
  const price = new Map(prices.map(row => [String(row.id), row.price_kmf]));
  const due = (id, quantity) => {
    if (isLocal) { if (!source) return null; const share = local.localShare({ unitKmf: price.get(String(id)), quantity, totalKmf: o.total_kmf, capturedMinor: source.paidMinor }); return { amount: major(share.amountMinor, source.minorUnit), currency: source.currency }; }
    return { amount: Number(psp.calculateRefundShare({ quantity, priceKmf: price.get(String(id)), totalKmf: o.total_kmf, totalEur: o.total_eur }).amountEur), currency: 'EUR' };
  };
  const safeDue = (id, quantity) => { try { return due(id, quantity); } catch { return null; } };
  view.order.total = isLocal ? source && { amount: major(source.paidMinor, source.minorUnit), currency: source.currency } : { amount: Number(o.total_eur), currency: 'EUR' };
  const proof = new Map(context.candidates.map(c => [String(c.order_item_id), c]));
  view.items = context.items.map(item => {
    const c = proof.get(String(item.id)), remaining = item.quantity - item.qty_collected - item.qty_refunded, max = c ? Number(c.available_quantity) : 0;
    const why = c ? (item.quantity > 1 ? max + ' sur ' + item.quantity + ' · ' : '') + (/relay/.test(c.proof) ? 'déclaré manquant par le relais' : 'le fournisseur ne peut pas le livrer').replace(/^./, x => item.quantity > 1 ? x : x.toUpperCase())
      : item.qty_refunded >= item.quantity ? 'Déjà remboursé' : remaining <= 0 ? 'Remis au client' : phase.get(String(item.id)) === 'transport_pending' ? 'Encore en route' : phase.get(String(item.id)) === 'supplier_commitment_pending' ? 'Attendu du fournisseur'
        : context.blocked ? 'Un remboursement est déjà en cours sur cette commande' : 'Personne ne l’a déclaré manquant';
    return { id: item.id, name: item.product_name || 'Article', quantity: item.quantity, why, max, incident_id: c?.incident_id || null, amounts: Array.from({ length: max }, (_, i) => safeDue(item.id, i + 1)), price: safeDue(item.id, item.quantity) };
  });
  if (!open(o.payment_mode, env)) { view.message = CLOSED[card ? 'card' : o.payment_mode]; for (const item of view.items) item.max = 0; }
  return view;
}

/** Décision : la dette est inscrite. Sur carte, l'argent repart aussitôt ; sinon il reste à rendre. */
async function start({ orderId, orderItemId, incidentId, quantity, operationKey, actor, db = dbDefault, env = process.env }) {
  admin(actor);
  if (![orderId, orderItemId, incidentId, operationKey].every(x => UUID.test(String(x || '')))) fail(400, 'REFUND_REQUEST_INVALID', 'Recherchez la commande, puis choisissez un article.');
  const { rows: [o] } = await db.query('SELECT payment_mode::text AS payment_mode FROM orders WHERE id = $1', [orderId]);
  if (!o) fail(404, 'REFUND_ORDER_NOT_FOUND', 'Commande introuvable.');
  mustBeOpen(o.payment_mode, env);
  const args = { orderId, orderItemId, incidentId, operationKey, quantity: Number(quantity), reason: 'Article manquant déclaré, remboursé au client', actor, db };
  if (LOCAL.includes(o.payment_mode)) { const r = await local.reserveLocalShortage(args); return { id: r.reservationId, state: 'due' }; }
  const r = await psp.reserveVerifiedShortage(args);
  if (r.status === 'confirmed') return { id: r.reservationId, state: 'done' };
  const out = await pspRun.executeReservedItemRefund({ reservationId: r.reservationId, orderId, orderItemId, actor, db, env });
  return { id: r.reservationId, state: out.paid === true ? 'done' : out.status === 'failed' ? 'failed' : 'checking' };
}

const DEBTS = `SELECT r.id, r.order_id, r.order_item_id, r.market_id, r.payment_mode, r.currency, r.minor_unit, r.amount_minor::text AS amount_minor, r.amount_kmf, r.quantity, r.capture_ref, r.created_at,
       o.reference, o.relais_id, m.code AS market_code, rel.name AS relay_name, u.full_name AS client_name, p.name AS product_name,
       ca.id AS authorization_id, ca.status AS cash_status, ca.holder_id, ca.approved_by AS cash_approver, hu.full_name AS holder_name,
       mh.status AS mobile_status, mh.provider, mh.operator_id, mh.approved_by AS mobile_approver, mh.confirmed_by, COALESCE(ca.settled_at, mh.confirmed_at) AS done_at
  FROM local_item_refund_reservations r
  JOIN orders o ON o.id = r.order_id JOIN markets m ON m.id = r.market_id
  LEFT JOIN relais rel ON rel.id = o.relais_id LEFT JOIN users u ON u.id = o.user_id
  LEFT JOIN order_items oi ON oi.id = r.order_item_id LEFT JOIN products p ON p.id = oi.product_id
  LEFT JOIN local_cash_refund_authorizations ca ON ca.reservation_id = r.id LEFT JOIN users hu ON hu.id = ca.holder_id
  LEFT JOIN local_mobile_refund_handoffs mh ON mh.reservation_id = r.id`;
const balance = async (db, userId, marketId) => Number((await db.query('SELECT COALESCE(SUM(delta_kmf),0)::float AS kmf FROM cash_custody_movements WHERE holder_id = $1::uuid AND market_id = $2::uuid', [userId, marketId])).rows[0].kmf);

/** Ce que la personne connectée peut faire maintenant, en un mot. */
function stateOf(row, actor, solo) {
  const mine = id => String(id || '') === String(actor.id), chief = actor.role === 'admin';
  if (row.payment_mode === 'cash_relais') {
    if (row.cash_status === 'settled') return { state: 'done', alone: String(row.cash_approver) === String(row.holder_id) };
    if (!row.cash_status) return { state: chief ? 'cash_choose' : 'wait', who: 'la direction' };
    return mine(row.holder_id) ? { state: 'cash_give' } : { state: 'wait', who: row.holder_name || 'le relais' };
  }
  if (row.mobile_status === 'settled') return { state: 'done', alone: [row.mobile_approver, row.operator_id].map(String).includes(String(row.confirmed_by)) };
  if (!row.mobile_status) return { state: chief ? 'mobile_send' : 'wait', who: 'la direction' };
  const sender = mine(row.operator_id), touched = sender || mine(row.mobile_approver);
  if (row.mobile_status === 'approved') return sender ? { state: 'mobile_start' } : { state: 'wait', who: 'la personne désignée pour l’envoi' };
  return chief && (solo || !touched) ? { state: 'mobile_confirm' } : { state: 'wait', who: 'une deuxième personne de la direction' };
}
const shape = (row, actor, solo) => ({ id: row.id, reference: row.reference, market_code: row.market_code, relay_name: row.relay_name, client_name: actor.role === 'admin' ? row.client_name : null, product_name: row.product_name || 'Article', quantity: row.quantity,
  amount: major(row.amount_minor, row.minor_unit), currency: row.currency, payment_mode: row.payment_mode, created_at: row.created_at, done_at: row.done_at, ...stateOf(row, actor, solo) });

async function list({ actor, db = dbDefault, env = process.env }) {
  const chief = actor?.role === 'admin'; if (!chief && actor?.role !== 'agent_relais') fail(403, 'REFUND_FORBIDDEN', 'Remboursements réservés à la direction et au relais.');
  const { rows } = await db.query(`${DEBTS} ${chief ? '' : 'WHERE ca.holder_id = $1::uuid'} ORDER BY r.created_at DESC LIMIT 100`, chief ? [] : [actor.id]);
  const solo = new Map(); for (const id of new Set(rows.map(r => r.market_id))) solo.set(id, await isSolo(db, id));
  const refunds = rows.map(row => shape(row, actor, solo.get(row.market_id)));
  if (chief) {
    const { rows: cards } = await db.query(
      `SELECT r.id, o.reference, m.code AS market_code, rel.name AS relay_name, u.full_name AS client_name, p.name AS product_name, r.quantity, r.amount_eur::float AS amount, 'EUR' AS currency, o.payment_mode::text AS payment_mode, r.created_at, r.resolved_at AS done_at, r.status
         FROM order_item_refund_reservations r JOIN orders o ON o.id = r.order_id LEFT JOIN markets m ON m.id = o.market_id LEFT JOIN relais rel ON rel.id = o.relais_id LEFT JOIN users u ON u.id = o.user_id
         LEFT JOIN order_items oi ON oi.id = r.order_item_id LEFT JOIN products p ON p.id = oi.product_id ORDER BY r.created_at DESC LIMIT 100`);
    for (const { status, ...row } of cards) refunds.push({ ...row, product_name: row.product_name || 'Article', state: status === 'confirmed' ? 'done' : status === 'failed' ? 'failed' : status === 'reserved' ? 'card_reserved' : 'checking' });
  }
  refunds.sort((a, b) => (a.state === 'done') - (b.state === 'done') || new Date(b.created_at) - new Date(a.created_at));
  return { refunds, rails: rails(env), role: actor.role };
}

async function one({ id, actor, db = dbDefault }) {
  if (!UUID.test(String(id || ''))) fail(404, 'REFUND_NOT_FOUND', 'Remboursement introuvable.');
  const { rows: [row] } = await db.query(`${DEBTS} WHERE r.id = $1`, [id]);
  if (!row || actor?.role !== 'admin' && String(row.holder_id || '') !== String(actor?.id)) fail(404, 'REFUND_NOT_FOUND', 'Remboursement introuvable.');
  return { row, solo: await isSolo(db, row.market_id) };
}

/** Le détail utile au geste : ce qu'il y a en caisse et qui peut rendre l'argent. */
async function detail({ id, actor, db = dbDefault }) {
  const { row, solo } = await one({ id, actor, db }), view = shape(row, actor, solo), rate = Number(row.amount_minor) / Number(row.amount_kmf);
  const native = kmf => Math.max(0, major(Math.floor(kmf * rate), row.minor_unit));
  if (view.state === 'cash_give') view.cash_in_hand = native(await balance(db, actor.id, row.market_id));
  if (view.state === 'cash_choose') {
    const { rows: agents } = await db.query(
      `SELECT u.id, u.full_name AS name, rel.name AS relay_name, COALESCE(SUM(v.delta_kmf),0)::float AS kmf, (u.relais_id = $2) AS near FROM users u JOIN relais rel ON rel.id = u.relais_id AND rel.market_id = $1
         LEFT JOIN cash_custody_movements v ON v.holder_id = u.id AND v.market_id = $1 WHERE u.role = 'agent_relais' GROUP BY u.id, u.full_name, rel.name, u.relais_id`, [row.market_id, row.relais_id]);
    const need = Number(row.amount_kmf), mine = solo ? await balance(db, actor.id, row.market_id) : 0;
    const others = agents.map(a => ({ id: a.id, name: a.name, relay_name: a.relay_name, cash: native(a.kmf), enough: a.kmf >= need, near: a.near === true })).sort((a, b) => b.enough - a.enough || b.near - a.near || b.cash - a.cash).slice(0, 12);
    const me = solo ? [{ id: actor.id, name: 'Moi', me: true, cash: native(mine), enough: mine >= need }] : [];
    view.holders = mine >= need ? [...me, ...others] : [...others, ...me];
  }
  // « En équipe » : la direction désigne qui enverra l'argent, jamais un compte pris au hasard.
  if (view.state === 'mobile_send' && !solo) view.senders = (await db.query("SELECT id, full_name AS name FROM users WHERE role = 'admin' AND id <> $1 ORDER BY full_name LIMIT 200", [actor.id])).rows;
  return view;
}

const base = (row, actor, db) => ({ orderId: row.order_id, orderItemId: row.order_item_id, reservationId: row.id, actor, db });
/** La direction désigne qui rend l'argent : elle-même si elle est seule, sinon un agent qui a la somme. */
async function assign({ id, holderId, actor, db = dbDefault, env = process.env }) {
  admin(actor); const { row } = await one({ id, actor, db }); mustBeOpen('cash_relais', env);
  if (row.payment_mode !== 'cash_relais') fail(409, 'REFUND_STEP_INVALID', 'Ce remboursement ne se fait pas en espèces.');
  if (!UUID.test(String(holderId || ''))) fail(400, 'REFUND_HOLDER_REQUIRED', 'Choisissez qui rend l’argent.');
  if (await balance(db, holderId, row.market_id) < Number(row.amount_kmf)) fail(409, 'REFUND_CASH_SHORT', 'Cette personne n’a pas assez d’espèces en caisse.');
  await cash.authorizeCashRefund({ ...base(row, actor, db), holderId, originalPayerProofRef: 'ENCAISSEMENT ' + row.capture_ref, identityCheckProofRef: 'PIECE A CONTROLER A LA REMISE ' + row.reference });
  return detail({ id, actor, db });
}
/** Remise réelle au client. Réserver la caisse puis confirmer : si le second geste échoue, on reprend ici sans rendre deux fois. */
async function give({ id, piece, receipt, actor, db = dbDefault, env = process.env }) {
  const { row } = await one({ id, actor, db }); mustBeOpen('cash_relais', env);
  if (row.cash_status === 'settled') return { id, state: 'done' };
  if (!row.authorization_id || String(row.holder_id) !== String(actor.id)) fail(403, 'REFUND_NOT_HOLDER', 'Seule la personne désignée rend cet argent.');
  if (!PIECES[piece]) fail(400, 'REFUND_PIECE_REQUIRED', 'Choisissez la pièce d’identité vérifiée.');
  const paper = clean(receipt, 2, 'Indiquez le numéro du reçu signé par le client.'), alone = String(row.cash_approver) === String(actor.id);
  const args = { orderId: row.order_id, orderItemId: row.order_item_id, authorizationId: row.authorization_id, actor, db };
  if (row.cash_status === 'approved') {
    if (await balance(db, actor.id, row.market_id) < Number(row.amount_kmf)) fail(409, 'REFUND_CASH_SHORT', 'Votre caisse n’a pas assez d’espèces pour ce remboursement.');
    await cash.beginCashHandoff(args);
  }
  const out = await cash.confirmCashHandoff({ ...args, signedReceiptRef: 'RECU ' + row.reference + ' ' + paper, payerSignatureProofRef: PIECES[piece] + ' VUE, SIGNATURE SUR RECU ' + paper,
    witnessProofRef: alone ? 'SANS TEMOIN, FAIT PAR UNE SEULE PERSONNE' : 'AUTORISE PAR UNE AUTRE PERSONNE ' + row.cash_approver });
  return { id, state: 'done', receipt_issued: out.documentStatus === 'issued' };
}

const print = number => { const digits = String(number || '').replace(/\D/g, '').replace(/^00/, ''); if (digits.length < 8 || digits.length > 15) fail(400, 'REFUND_NUMBER_REQUIRED', 'Indiquez le numéro Mobile Money, avec l’indicatif du pays.'); return crypto.createHash('sha256').update('msisdn:' + digits).digest('hex'); };
/** Avant d'envoyer : le numéro qui a payé est relevé chez l'opérateur, et l'envoi est réservé pour ne jamais partir deux fois. */
async function prepareSend({ id, number, senderId, actor, db = dbDefault, env = process.env }) {
  admin(actor); const { row } = await one({ id, actor, db }); mustBeOpen('mobile_money', env);
  if (row.payment_mode !== 'mobile_money') fail(409, 'REFUND_STEP_INVALID', 'Ce remboursement ne se fait pas en Mobile Money.');
  const act = (action, body, who = actor) => mobile.recordManualMobileRefund({ ...base(row, who, db), action, body });
  if (!row.mobile_status) {
    const solo = await isSolo(db, row.market_id); if (!solo && !UUID.test(String(senderId || ''))) fail(400, 'REFUND_SENDER_REQUIRED', 'Ce marché est « En équipe » : choisissez qui enverra l’argent.');
    await act('approve', { operator_id: solo ? actor.id : senderId, payer_fingerprint: print(number), original_payer_proof_ref: 'RELEVE OPERATEUR ' + row.capture_ref });
    if (!solo) return detail({ id, actor, db });
  }
  await act('start', {});
  return detail({ id, actor, db });
}
async function confirmSend({ id, number, transfer, actor, db = dbDefault, env = process.env }) {
  admin(actor); const { row } = await one({ id, actor, db }); mustBeOpen('mobile_money', env);
  const ref = clean(transfer, 8, 'Indiquez le numéro de transaction donné par l’opérateur (8 caractères au moins).');
  const { rows: [t] } = await db.query('SELECT external_transaction_id FROM mobile_money_transactions WHERE id::text = $1', [row.capture_ref]);
  const out = await mobile.recordManualMobileRefund({ ...base(row, actor, db), action: 'confirm', body: { capture_external_transaction_id: t?.external_transaction_id, operator_verification_ref: 'HISTORIQUE OPERATEUR ' + ref, transfer_ref: ref, transfer_proof_ref: 'ENVOI ' + ref,
    amount_minor: row.amount_minor, currency: row.currency, payee_fingerprint: print(number) } });
  return { id, state: 'done', receipt_issued: out.documentStatus !== 'pending' };
}

module.exports = { rails, lookup, start, list, detail, assign, give, prepareSend, confirmSend };
