/**
 * @komerce-arch
 * @role          cash-native-amounts
 * @domain        payment
 * @layer         service
 * @criticality   critical
 * @inputs        market_id, market_currency, holder_id, period
 * @outputs       montants de garde en devise du marché, lus sur les faits (commande, remise, réception)
 * @depends       services/fx-authority.js
 * @used-by       services/finance-accounting-workspace.js, services/cash-deposit-service.js
 * @db-read       cash_custody_movements, cash_collections, orders, cash_deposits, cash_custody_receipts, local_cash_refund_payouts, local_item_refund_reservations, relais
 * @db-write      none
 * @db-txn        none
 * @doctrine      native_fact_before_projection, single_conversion_authority, fail_closed
 * @impact-areas  payment, accounting, admin-dashboard
 * @version       2026-12
 *
 * Le grand livre de garde est tenu en KMF, arrondi à la commande : 6 655 XAF encaissés y valent 4 991 KMF.
 * Reconvertir ce montant perdrait ou créerait un franc. Chaque mouvement relit donc le montant réellement payé,
 * remis ou reçu. Seul un mouvement sans fait natif (perte décidée en KMF, part corrigée) est projeté par fx-authority.
 */
'use strict';

const fxAuthority = require('./fx-authority');

const LEDGER = 'KMF';
const isLedger = currency => !currency || currency === LEDGER;

// $1 marché, $2 devise. Une contre-écriture ou un contrôle total reprend le montant natif du fait qu'il vise.
const MOVEMENTS = `
  SELECT m.source, m.holder_id, m.delta_kmf, m.occurred_at,
         sign(m.delta_kmf) * CASE
           WHEN m.source = 'COLLECTION' THEN
             CASE WHEN o.display_currency = $2 AND cc.amount_kmf = o.total_kmf THEN o.display_total_amount END
           WHEN m.source IN ('TRANSFER_OUT', 'TRANSFER_IN') THEN
             CASE WHEN rec.received_currency = $2 AND abs(m.delta_kmf) = rec.amount_kmf THEN rec.received_amount END
           WHEN m.source = 'FINAL_CLOSURE' THEN
             CASE WHEN rec.received_currency = $2 AND abs(m.delta_kmf) = rec.amount_kmf THEN rec.received_amount END
           WHEN m.source = 'CUSTOMER_REFUND' THEN
             CASE WHEN rv.currency = $2 THEN rv.amount_minor / $3::numeric END
         END AS delta_native
    FROM cash_custody_movements m
    LEFT JOIN cash_collections cc ON m.source = 'COLLECTION' AND cc.id = m.ref_id
    LEFT JOIN orders o ON o.id = cc.order_id
    LEFT JOIN cash_custody_receipts rec ON rec.deposit_id = m.deposit_id AND rec.kind = 'RECEIVED'
    LEFT JOIN local_cash_refund_payouts po ON m.source = 'CUSTOMER_REFUND' AND po.id = m.ref_id
    LEFT JOIN local_item_refund_reservations rv ON rv.id = po.reservation_id
   WHERE m.market_id = $1::uuid`;

const minorFactor = currency => 10 ** (fxAuthority.MINOR_UNITS[currency] ?? 0);

/** Projection d'un montant KMF sans fait natif. Devise non autorisée : null, jamais un montant approché. */
async function project(amounts, currency) {
  try {
    return (await fxAuthority.convertMany({ amounts: amounts.map(value => String(value ?? 0)), from: LEDGER, to: currency })).map(row => row.amount);
  } catch (error) {
    if (error instanceof fxAuthority.FxError) return null;
    throw error;
  }
}

/** Soldes par détenteur et flux de la période, en devise du marché. null = devise du marché identique au grand livre ou non projetable. */
async function ledger(db, { marketId, currency, holderId = null, from = null, to = null }) {
  if (isLedger(currency)) return null;
  const { rows } = await db.query(
    `WITH m AS (${MOVEMENTS}${holderId ? ' AND m.holder_id = $6::uuid' : ''})
     SELECT holder_id, source,
            SUM(delta_native) AS native, SUM(delta_kmf) FILTER (WHERE delta_native IS NULL) AS rest,
            SUM(delta_native) FILTER (WHERE occurred_at::date BETWEEN $4::date AND $5::date) AS period_native,
            SUM(delta_kmf) FILTER (WHERE delta_native IS NULL AND occurred_at::date BETWEEN $4::date AND $5::date) AS period_rest
       FROM m GROUP BY holder_id, source`,
    [marketId, currency, minorFactor(currency), from, to, ...(holderId ? [holderId] : [])]
  );
  const add = (map, key, native, rest) => {
    const entry = map.get(key) || { native: 0, rest: 0 };
    entry.native += Number(native || 0);
    entry.rest += Number(rest || 0);
    map.set(key, entry);
  };
  const byHolder = new Map(), byFlow = new Map();
  for (const row of rows) {
    add(byHolder, String(row.holder_id), row.native, row.rest);
    add(byFlow, row.source, row.period_native, row.period_rest);
  }
  const keys = [...byHolder.keys()], flows = [...byFlow.keys()];
  const projected = await project([...keys.map(key => byHolder.get(key).rest), ...flows.map(key => byFlow.get(key).rest)], currency);
  if (!projected) return null;
  return {
    currency,
    holders: new Map(keys.map((key, index) => [key, byHolder.get(key).native + projected[index]])),
    flows: Object.fromEntries(flows.map((key, index) => [key, byFlow.get(key).native + projected[keys.length + index]])),
  };
}

/** Garde d'une personne dans la devise du marché ; null si la devise n'est pas projetable. */
async function holdingOf(db, holderId, marketId, currency) {
  const result = await ledger(db, { marketId, currency, holderId });
  return result ? result.holders.get(String(holderId)) ?? 0 : null;
}

/** Totaux attendus et encaissés de la période, lus sur les montants présentés au client. */
async function orderTotals(db, { marketId, currency, from, to, relayId = null }) {
  if (isLedger(currency)) return null;
  const relay = relayId ? ' AND o.relais_id = $5::uuid' : '';
  const params = [marketId, currency, from, to, ...(relayId ? [relayId] : [])];
  const [expected, collected] = (await Promise.all([
    db.query(`SELECT SUM(o.display_total_amount) FILTER (WHERE o.display_currency = $2) AS native,
                     SUM(o.total_kmf) FILTER (WHERE o.display_currency IS DISTINCT FROM $2) AS rest
                FROM orders o LEFT JOIN relais r ON r.id = o.relais_id
               WHERE o.market_id = $1 AND o.payment_mode = 'cash_relais' AND o.status IN ('available', 'collected')
                 AND o.created_at::date BETWEEN $3 AND $4 AND (r.id IS NULL OR r.market_id = $1)${relay}`, params),
    db.query(`SELECT SUM(o.display_total_amount) FILTER (WHERE o.display_currency = $2 AND cc.amount_kmf = o.total_kmf) AS native,
                     SUM(cc.amount_kmf) FILTER (WHERE o.display_currency IS DISTINCT FROM $2 OR cc.amount_kmf <> o.total_kmf) AS rest
                FROM cash_collections cc JOIN orders o ON o.id = cc.order_id LEFT JOIN relais r ON r.id = cc.relais_id
               WHERE o.market_id = $1 AND cc.confirmed_at::date BETWEEN $3 AND $4
                 AND (r.id IS NULL OR r.market_id = $1)${relayId ? ' AND cc.relais_id = $5::uuid' : ''}${relay}`, params),
  ])).map(result => result.rows[0] || {});
  const projected = await project([expected.rest, collected.rest], currency);
  return projected && { expected: Number(expected.native || 0) + projected[0], collected: Number(collected.native || 0) + projected[1] };
}

/** Remises annoncées, non encore acceptées. */
async function awaitingReply(db, { marketId, currency, holderId = null }) {
  if (isLedger(currency)) return null;
  const { rows: [row] } = await db.query(
    `SELECT SUM(d.declared_amount) FILTER (WHERE d.declared_currency = $2) AS native,
            SUM(d.amount_kmf) FILTER (WHERE d.declared_currency IS DISTINCT FROM $2) AS rest
       FROM cash_deposits d
      WHERE d.market_id = $1::uuid AND d.movement_kind <> 'LEGACY' AND d.status = 'pending'${holderId ? ' AND d.agent_id = $3::uuid' : ''}`,
    [marketId, currency, ...(holderId ? [holderId] : [])]
  );
  const projected = await project([row?.rest], currency);
  return projected && Number(row?.native || 0) + projected[0];
}

module.exports = { ledger, holdingOf, orderTotals, awaitingReply, project, isLedger, LEDGER };
