/**
 * @komerce-arch
 * @role          supplier-payment-orchestrator
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        canonical payment fact + injected provider payment operation
 * @outputs       replay-safe supplier payment lifecycle result
 * @depends       services/supplier-payment-state.js
 * @used-by       services/suppliers/cj-supplier-payment-runtime.js
 * @used-by-note  future provider payment adapters
 * @db-read       supplier_execution_payments
 * @db-write      supplier_execution_payments, supplier_execution_events
 * @db-txn        owns_intent_then_outcome_transactions
 * @doctrine      docs/doctrine/DOCTRINE_SUPPLIER_PAYMENT_FACT.md
 * @impact-areas  purchasing, supplier-integration
 * @version       2026-10
 */
'use strict';

const {
  prepareSupplierPayment,
  canInvokeProviderPayment,
  markPaymentRequested,
  markPaymentAmbiguous,
  markPaymentSucceeded,
  markPaymentRejected,
} = require('./supplier-payment-state');

function boundedMessage(error) {
  const raw = String(error?.message || error || 'provider_payment_error').trim();
  return raw.slice(0, 300);
}

/** Transaction 1 : autorisation, plafond et intention « requested » validés AVANT tout appel fournisseur. */
async function commitIntent(client, payment) {
  await require('./g6-local-recipe-scope-guard').assertNoExternalSupplierPayment(client,payment.purchaseOrderId);
  const prepared = await prepareSupplierPayment(client, payment);
  // P04 : aucun appel fournisseur sans autorisation de paiement de la directrice (montant et devise bornés).
  await require('./hub-authorization-service').assertPaymentAuthorized(
    client, payment.purchaseOrderId, prepared.expected_amount, prepared.currency,
    { excludePaymentKey: prepared.payment_execution_key });
  const gate = await canInvokeProviderPayment(client, {
    provider: prepared.provider,
    paymentExecutionKey: prepared.payment_execution_key,
  });
  if (gate.allowed) {
    await markPaymentRequested(client, {
      provider: prepared.provider,
      paymentExecutionKey: prepared.payment_execution_key,
    });
  }
  return { prepared, gate };
}

/**
 * Trois temps, jamais dans une seule transaction : intention validée, appel fournisseur, résultat validé.
 * Un arrêt entre l'appel et le résultat laisse donc « requested » en base : le rejeu est refusé et passe
 * par la relecture fournisseur, au lieu de débiter une seconde fois.
 */
async function executeSupplierPayment(database, {
  payment,
  invokeProviderPayment,
  classifyProviderError = () => 'ambiguous',
} = {}) {
  if (!payment || typeof payment !== 'object') throw new Error('SUPPLIER_PAYMENT_INPUT_REQUIRED');
  if (typeof invokeProviderPayment !== 'function') throw new Error('SUPPLIER_PAYMENT_PROVIDER_CALL_REQUIRED');
  // Un client déjà en transaction annulerait l'intention en cas de panne : refus avant tout effet.
  if (!database || typeof database.withTransaction !== 'function') {
    throw new Error('SUPPLIER_PAYMENT_DURABLE_INTENT_REQUIRED');
  }

  const { prepared, gate } = await database.withTransaction(client => commitIntent(client, payment));

  if (!gate.allowed) {
    return {
      invoked: false,
      reason: gate.reason,
      payment: gate.payment || prepared,
    };
  }

  const record = (mark, extra = {}) => database.withTransaction(client => mark(client, {
    provider: prepared.provider,
    paymentExecutionKey: prepared.payment_execution_key,
    ...extra,
  }));

  let providerResult;
  try {
    providerResult = await invokeProviderPayment({
      payment_execution_key: prepared.payment_execution_key,
      payment_ref: prepared.payment_ref || null,
      expected_amount: Number(prepared.expected_amount),
      currency: prepared.currency,
    });
  } catch (error) {
    const classification = classifyProviderError(error);
    if (classification === 'rejected') {
      const rejected = await record(markPaymentRejected);
      return {
        invoked: true,
        outcome: 'rejected',
        payment: rejected,
        provider_error: boundedMessage(error),
      };
    }

    const ambiguous = await record(markPaymentAmbiguous);
    return {
      invoked: true,
      outcome: 'ambiguous',
      payment: ambiguous,
      provider_error: boundedMessage(error),
    };
  }

  if (!providerResult || providerResult.verdict !== 'succeeded') {
    const ambiguous = await record(markPaymentAmbiguous);
    return {
      invoked: true,
      outcome: 'ambiguous',
      payment: ambiguous,
      provider_result: providerResult || null,
    };
  }

  const succeeded = await record(markPaymentSucceeded, {
    observedAmount: providerResult.observed_amount,
    reconciliationStatus: providerResult.reconciliation_status || 'matched',
    paymentRef: providerResult.payment_ref || prepared.payment_ref || null,
    realDebitVerified: providerResult.real_debit_verified === true,
  });

  return {
    invoked: true,
    outcome: 'succeeded',
    payment: succeeded,
    provider_result: providerResult,
  };
}

module.exports = { executeSupplierPayment };
