/**
 * @komerce-arch
 * @role          hub-physical-proof
 * @domain        logistics
 * @layer         service
 * @criticality   high
 * @inputs        evidence_method, evidence_ref, scanned_code, purchase_allocation
 * @outputs       verified_physical_code, manual_proof_validity
 * @depends       services/hub-physical-codes.js
 * @used-by       services/hub-physical-identity.js
 * @db-read       none_direct_via_hub_physical_codes
 * @db-write      none
 * @db-txn        caller_owned_transaction_required
 * @doctrine      HUB-001 Physical Identity; proof_normalization_extracted_without_behavior_change
 * @impact-areas  logistics
 * @version       2026-11
 */
'use strict';

const MANUAL_PROOF_MIN_LENGTH = 6;

/** MANUAL n'est recevable qu'avec une référence de preuve d'au moins 6 caractères. */
function isManualProof(method, ref) {
  return method === 'MANUAL' && typeof ref === 'string' && ref.trim().length >= MANUAL_PROOF_MIN_LENGTH;
}

/**
 * Résout un code physique scanné et vérifie qu'il identifie le SKU de l'allocation.
 * `fail` (code, message) lève l'erreur métier de l'appelant.
 */
async function verifyScannedPhysicalCode(db, { allocation, code, fail, invalidCode, mismatchCode }) {
  const physicalCodes = require('./hub-physical-codes');
  let observation;
  try {
    observation = await physicalCodes.resolvePhysicalCode(db, {
      purchaseOrderId: allocation.purchase_order_id,
      code,
    });
  } catch (error) {
    fail(invalidCode, error.code || 'Code physique inconnu');
  }
  if (!observation.confirmed || String(observation.product_sku_id) !== String(allocation.product_sku_id)) {
    fail(mismatchCode);
  }
  return observation.code;
}

module.exports = { isManualProof, verifyScannedPhysicalCode, MANUAL_PROOF_MIN_LENGTH };
