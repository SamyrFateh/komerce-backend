/**
 * @komerce-arch
 * @role          invoice-payments
 * @domain        documents
 * @layer         service
 * @criticality   high
 * @inputs        order row, wallet debit fact, mobile money fact
 * @outputs       payments actually made, each in its own currency
 * @depends       none
 * @used-by       services/invoice-service.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      invoice_displays_actual_payment_currency, native_fact_before_projection
 * @impact-areas  documents, payment
 * @version       2026-12
 */
'use strict';

const LEDGER = 'KMF';
const upper = value => String(value || '').toUpperCase();

/**
 * Paiements réels d'une commande. `orders.total_kmf`, `total_eur` et `display_total_amount` portent le reste
 * à payer APRÈS wallet ; le débit wallet est lu sur son écriture, dans la monnaie du wallet. Aucune conversion.
 */
function resolvePayments(order, { wallet = null, mobileMoney = null } = {}) {
  const payments = [];
  const marketUnit = Number(order.market_minor_unit) || 0;
  if (wallet && Number(wallet.amount) > 0) {
    const currency = upper(wallet.currency) || LEDGER;
    payments.push({ method: 'wallet', amount: Number(wallet.amount), currency, minor_unit: currency === LEDGER ? 0 : marketUnit });
  }
  const add = (amount, currency, minorUnit) => {
    if (Number(amount) > 0) payments.push({ method: order.payment_mode, amount: Number(amount), currency, minor_unit: minorUnit });
  };
  if (order.payment_mode === 'mobile_money') {
    if (mobileMoney) add(mobileMoney.amount, mobileMoney.currency, mobileMoney.minorUnit);
  } else if (Number(order.total_kmf) > 0) {
    const native = order.display_total_amount != null && order.display_currency && upper(order.display_currency) !== LEDGER;
    if (order.payment_mode === 'stripe_eur' || order.payment_mode === 'paypal_eur') add(order.total_eur, 'EUR', 2);
    else if (native) add(order.display_total_amount, upper(order.display_currency), marketUnit);
    else add(order.total_kmf, LEDGER, 0);
  }
  return payments;
}

/** Total unique si tout est dans la même monnaie ; sinon null : deux monnaies ne s'additionnent pas. */
function sumPayments(payments) {
  if (!payments.length || payments.some(p => p.currency !== payments[0].currency)) return null;
  const { currency, minor_unit: minorUnit } = payments[0];
  const factor = 10 ** minorUnit;
  return { amount: payments.reduce((sum, p) => sum + Math.round(p.amount * factor), 0) / factor, currency, minorUnit };
}

module.exports = { resolvePayments, sumPayments };
