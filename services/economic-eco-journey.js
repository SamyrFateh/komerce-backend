/**
 * @komerce-arch
 * @role          economic-eco-journey-read-model
 * @domain        economic-engine
 * @layer         service
 * @criticality   medium
 * @inputs        market row, read-only DB executor
 * @outputs       ECO.01-ECO.12 progression, next useful action, policy/maturity/result availability
 * @depends       db, services/pricing-market-decision-policy.js, services/economic-cost-reference-service.js
 * @used-by       routes/admin-pricing-workspace.js
 * @db-read       economic_cost_centers, market_delegation_audit, markets, pricing_market_decision_policy_events
 * @db-write      none
 * @db-txn        none
 * @doctrine      eco_journey_is_projection_of_existing_truths, no_second_policy_engine, no_fabricated_economic_result
 * @impact-areas  economic-engine, pricing, market-provisioning
 * @version       2026-12
 */
'use strict';

const policyService = require('./pricing-market-decision-policy');
const { getControlPlane } = require('./market-control-plane');
const { analyticalCenterDefinitions, getCostReferenceReadiness } = require('./economic-cost-reference-service');

const STEPS = Object.freeze([
  ['ECO.01', 'Diagnostic économique', 'overview'],
  ['ECO.02', 'Complétude des centres de coûts', 'centers'],
  ['ECO.03', 'Charges, budgets, imputations', 'centers'],
  ['ECO.04', 'Coefficient calculé / appliqué et justification', 'overview'],
  ['ECO.05', 'Validation du plancher', 'overview'],
  ['ECO.06', 'Validation de la marge souhaitée', 'overview'],
  ['ECO.07', 'Simulation des conséquences tarifaires', 'overview'],
  ['ECO.08', 'Synthèse et approbation versionnée', 'overview'],
  ['ECO.09', 'Contrôle serveur avant ouverture', 'overview'],
  ['ECO.10', 'Ajustements après ouverture', 'centers'],
  ['ECO.11', 'Révision ciblée', 'overview'],
  ['ECO.12', 'Reprise, habilitations et cloisonnement', 'overview'],
]);
const ATTESTED = Object.freeze({ 'ECO.03': 'charges', 'ECO.04': 'coefficient', 'ECO.05': 'floor', 'ECO.06': 'margin', 'ECO.07': 'simulation' });

/** Pure : canoniques obligatoires / complémentaires audités (manuallyConfigured, P17.4D) / à qualifier. */
function classifyCostCenters(rows, canonicalCodes, canonicalMissing = []) {
  const canonical = new Set(canonicalCodes);
  const extra = rows.filter(row => !canonical.has(row.code));
  return {
    canonical_missing: [...new Set([...canonicalMissing, ...canonicalCodes.filter(code => !rows.some(row => row.code === code))])],
    canonical_present: rows.filter(row => canonical.has(row.code)).map(row => row.code),
    complementary_audited: extra.filter(row => row.manuallyConfigured === true).map(row => row.code),
    to_qualify: extra.filter(row => row.manuallyConfigured !== true).map(row => row.code),
  };
}

/** Pure : aucune valeur économique n'est calculée ici, seulement l'état des validations. */
function buildEcoJourney({ lifecycleStatus, centers, policy, decision, historyCount = 0, activationControl = null }) {
  const opened = lifecycleStatus === 'ACTIVE';
  const missingAtt = policy ? policyService.missingEcoAttestations(policy.eco_attestations) : policyService.ECO_ATTESTATION_KEYS.slice();
  const centersOk = centers.canonical_missing.length === 0 && centers.to_qualify.length === 0;
  const status = {};
  status['ECO.01'] = ['DONE', decision ? 'Diagnostic serveur lu.' : 'Diagnostic indisponible : relire.'];
  if (!decision) status['ECO.01'][0] = 'TODO';
  status['ECO.02'] = centersOk ? ['DONE', 'References completes : ' + centers.canonical_present.join(', ') + '. Complementaires audites : ' + (centers.complementary_audited.join(', ') || 'aucun') + '. Approbation formelle en ECO.08.'] : ['TODO', 'References manquantes : ' + (centers.canonical_missing.join(', ') || 'aucune') + '. Centres a qualifier : ' + (centers.to_qualify.join(', ') || 'aucun') + '.'];
  const preparation = { charges: 'Verifier les charges, budgets et imputations dans les centres de couts.', coefficient: 'Examiner le coefficient calcule et applique, puis justifier le choix.', floor: 'Examiner le prix plancher et ses composantes.', margin: 'Definir et justifier la marge souhaitee.', simulation: 'Simuler les consequences tarifaires avant approbation.' };
  for (const [id, key] of Object.entries(ATTESTED)) {
    status[id] = missingAtt.includes(key) ? ['TODO', preparation[key]] : ['DONE', 'Validation historisee dans la politique en vigueur.'];
  }
  const policyReady = Boolean(policy) && missingAtt.length === 0;
  status['ECO.08'] = policyReady ? ['DONE', `Version ${policy.version} approuvée.`] : ['TODO', 'Aucune politique complète approuvée.'];
  status['ECO.09'] = opened ? ['TODO', 'Historical opening: execution evidence required.']
    : !policyReady || !centersOk ? ['BLOCKED', 'Economic prerequisites incomplete.']
    : activationControl?.ready_for_activation === true ? ['DONE', 'Canonical server readiness verified; opening not executed.'] : ['TODO', 'Canonical activation readiness not proven.'];
  status['ECO.10'] = opened ? ['TODO', 'Ajustements ciblés disponibles dans les ateliers.'] : ['LATER', 'Après ouverture.'];
  status['ECO.11'] = opened ? ['TODO', 'Nouvelle version uniquement si la doctrine change.'] : ['LATER', 'Après ouverture.'];
  status['ECO.12'] = historyCount > 0 ? ['DONE', `${historyCount} version(s) conservée(s) dans l’historique.`] : ['TODO', 'Aucune version historisée.'];
  const steps = STEPS.map(([id, label, tab]) => ({ id, label, tab, status: status[id][0], detail: status[id][1] }));
  const next = steps.find(step => step.status === 'TODO' || step.status === 'BLOCKED');
  const decisional = ['COVERED', 'UNCOVERED'].includes(decision?.decision_status);
  return {
    steps,
    progress: { done: steps.filter(step => step.status === 'DONE').length, total: steps.length },
    next_action: next ? { step: next.id, tab: next.tab, label: next.label, detail: next.detail } : null,
    // Trois notions distinctes, jamais confondues.
    availability: {
      policy_approved: policyReady,
      observations_mature: decisional,
      real_result_available: decisional,
      reason: decisional ? null : (decision?.reason || 'DECISION_UNAVAILABLE'),
    },
    cost_centers: centers,
    activation_control: activationControl,
  };
}

async function readEcoJourney(executor, market) {
  const canonicalCodes = analyticalCenterDefinitions().map(def => def.code);
  const [{ rows: centerRows }, readiness, policy, history] = await Promise.all([
    executor.query(
      `SELECT c.code,
              EXISTS(SELECT 1 FROM market_delegation_audit a WHERE a.action='ECONOMIC_COST_REFERENCE_CONFIGURED' AND a.market_id IS NOT DISTINCT FROM c.market_id AND a.payload_after->>'kind'='CENTER' AND a.payload_after->>'id'=c.id::text AND a.payload_after->>'code'=c.code) AS "manuallyConfigured"
         FROM economic_cost_centers c WHERE c.market_id=$1::uuid AND c.is_active ORDER BY c.code`, [market.id]),
    getCostReferenceReadiness(executor, market.id),
    policyService.getCurrentMarketDecisionPolicy(market.id),
    policyService.listMarketDecisionPolicyHistory(market.id, { limit: 100 }),
  ]);
  let decision = null;
  try { decision = await policyService.evaluateMarketDecision(market.id); } catch (_) { decision = null; }
  let activationControl = null;
  if (market.lifecycle_status === 'PROVISIONING') {
    const control = await getControlPlane(executor, market.code);
    if (control.market.id === market.id && control.preparation?.economicPolicy) activationControl = { ready_for_activation: control.readiness.ready_for_activation, economic_policy_ready: control.preparation.economicPolicy.ready, blocker_codes: control.gaps.map(g => g.code) };
  }
  return buildEcoJourney({
    lifecycleStatus: market.lifecycle_status,
    centers: classifyCostCenters(centerRows, canonicalCodes, readiness.missing),
    policy, decision, historyCount: history.length, activationControl,
  });
}

module.exports = { STEPS, classifyCostCenters, buildEcoJourney, readEcoJourney };
