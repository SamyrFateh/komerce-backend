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
 * @db-read       economic_cost_centers, economic_cost_posts, economic_cost_budget_revisions, economic_cost_commitments, market_delegation_audit, markets, market_eco_step_validations, pricing_market_decision_policy_events
 * @db-write      market_eco_step_validations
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
const STEP_KEYS = Object.freeze(Object.values(ATTESTED));

class EcoValidationError extends Error {
  constructor(code, message) { super(message); this.code = code; this.status = 400; }
}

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
function buildEcoJourney({ lifecycleStatus, centers, policy, decision, historyCount = 0, activationControl = null, validations = {}, evidence = null }) {
  const opened = lifecycleStatus === 'ACTIVE';
  const missingAtt = policy ? policyService.missingEcoAttestations(policy.eco_attestations) : policyService.ECO_ATTESTATION_KEYS.slice();
  const centersOk = centers.canonical_missing.length === 0 && centers.to_qualify.length === 0;
  const status = {};
  status['ECO.01'] = ['DONE', decision ? 'Diagnostic serveur lu.' : 'Diagnostic indisponible : relire.'];
  if (!decision) status['ECO.01'][0] = 'TODO';
  const labelOf = new Map(analyticalCenterDefinitions().map(def => [def.code, def.label]));
  const named = code => `${labelOf.get(code)} (${code})`;
  const awaiting = centers.awaiting_owner || [];
  const missingCodes = centers.canonical_missing.filter(x => labelOf.has(x) && !awaiting.includes(x));
  const missingNames = missingCodes.map(named);
  // Un centre absent est déjà nommé par son code ; seules les familles manquantes d'un centre présent s'ajoutent.
  const missingFamilies = centers.canonical_missing.filter(x => !labelOf.has(x) && !awaiting.includes(x) && !missingCodes.some(code => x === labelOf.get(code) || x.startsWith(labelOf.get(code) + ' — ')));
  status['ECO.02'] = centersOk
    ? ['DONE', `Centres de coûts complets : ${centers.canonical_present.join(', ')}.` + (centers.complementary_audited.length ? ` Complémentaires audités : ${centers.complementary_audited.join(', ')}.` : '') + ' Approbation formelle en ECO.08.']
    : ['TODO', [missingNames.length && `Centres à créer : ${missingNames.join(', ')}.`, awaiting.length && `Centres sans responsable : ${awaiting.map(named).join(', ')}.`, missingFamilies.length && `Familles à compléter : ${missingFamilies.join(', ')}.`, centers.to_qualify.length && `Centres à qualifier : ${centers.to_qualify.join(', ')}.`].filter(Boolean).join(' ')];
  const preparation = { charges: 'Verifier les charges, budgets et imputations dans les centres de couts.', coefficient: 'Examiner le coefficient calcule et applique, puis justifier le choix.', floor: 'Examiner le prix plancher et ses composantes.', margin: 'Definir et justifier la marge souhaitee.', simulation: 'Simuler les consequences tarifaires avant approbation.' };
  // Preuve préparatoire (validation motivée du responsable) OU validation portée par la politique : jamais une valeur déduite.
  const proofs = {};
  for (const [id, key] of Object.entries(ATTESTED)) {
    const prep = validations[key] || null;
    const inPolicy = !missingAtt.includes(key);
    proofs[id] = prep ? { source: 'PREPARATION', recorded_at: prep.recorded_at, evidence_ref: prep.evidence_ref } : inPolicy ? { source: 'POLICY', recorded_at: policy.effective_from || null, evidence_ref: policy.evidence_ref || null } : null;
    status[id] = proofs[id]
      ? ['DONE', proofs[id].source === 'PREPARATION' ? 'Validation préparatoire enregistrée, indépendante de l’approbation (ECO.08).' : 'Validation historisée dans la politique en vigueur.']
      : ['TODO', preparation[key]];
  }
  const policyReady = Boolean(policy) && missingAtt.length === 0;
  status['ECO.08'] = policyReady ? ['DONE', `Version ${policy.version} approuvée.`] : ['TODO', 'Aucune politique complète approuvée.'];
  status['ECO.09'] = opened ? ['TODO', 'Ouverture historique : preuve d’exécution requise.']
    : !policyReady || !centersOk ? ['BLOCKED', 'Prérequis économiques incomplets (centres de coûts, politique).']
    : activationControl?.ready_for_activation === true ? ['DONE', 'Contrôle serveur satisfait ; ouverture non exécutée.'] : ['TODO', 'Contrôle serveur d’ouverture non encore satisfait.'];
  status['ECO.10'] = opened ? ['TODO', 'Ajustements ciblés disponibles dans les ateliers.'] : ['LATER', 'Après ouverture.'];
  status['ECO.11'] = opened ? ['TODO', 'Nouvelle version uniquement si la doctrine change.'] : ['LATER', 'Après ouverture.'];
  status['ECO.12'] = historyCount > 0 ? ['DONE', `${historyCount} version(s) conservée(s) dans l’historique.`] : ['TODO', 'Aucune version historisée.'];
  // Marché déjà ouvert : ces étapes ne servent qu'en cas de besoin et ne retiennent plus la progression.
  const optional = id => opened && ['ECO.09', 'ECO.10', 'ECO.11'].includes(id);
  const steps = STEPS.map(([id, label, tab]) => ({ id, label, tab, status: status[id][0], detail: status[id][1], ...(optional(id) ? { optional: true } : {}), ...(proofs[id] !== undefined ? { proof: proofs[id] } : {}) }));
  const next = steps.find(step => !step.optional && (step.status === 'TODO' || step.status === 'BLOCKED'));
  const decisional = ['COVERED', 'UNCOVERED'].includes(decision?.decision_status);
  return {
    steps,
    progress: { done: steps.filter(step => !step.optional && step.status === 'DONE').length, total: steps.filter(step => !step.optional).length },
    next_action: next ? { step: next.id, tab: next.tab, label: next.label, detail: next.detail } : null,
    // Trois notions distinctes, jamais confondues.
    availability: {
      policy_approved: policyReady,
      policy_version: policyReady ? policy.version : null,
      observations_mature: decisional,
      real_result_available: decisional,
      reason: decisional ? null : (decision?.reason || 'DECISION_UNAVAILABLE'),
    },
    cost_centers: centers,
    activation_control: activationControl,
    // Observations serveur (faits relus), distinctes des validations humaines et des résultats réels.
    evidence,
  };
}

/** Faits observés sans calcul économique : structure de charges, budgets et engagements du marché. */
async function observeEvidence(executor, marketId) {
  const { rows: [r] } = await executor.query(
    `SELECT count(DISTINCT p.id)::int AS posts,
            count(DISTINCT p.id) FILTER (WHERE EXISTS (SELECT 1 FROM economic_cost_budget_revisions b WHERE b.post_id=p.id))::int AS budgeted_posts,
            count(DISTINCT p.id) FILTER (WHERE p.structure_charge_id IS NOT NULL)::int AS structure_linked_posts,
            (SELECT count(*)::int FROM economic_cost_commitments k JOIN economic_cost_posts kp ON kp.id=k.post_id JOIN economic_cost_centers kc ON kc.id=kp.center_id WHERE kc.market_id=$1::uuid) AS commitments
       FROM economic_cost_posts p JOIN economic_cost_centers c ON c.id=p.center_id
      WHERE c.market_id=$1::uuid AND c.is_active`, [marketId]);
  return { posts: r?.posts || 0, budgeted_posts: r?.budgeted_posts || 0, structure_linked_posts: r?.structure_linked_posts || 0, commitments: r?.commitments || 0 };
}

async function readStepValidations(executor, marketId) {
  const { rows } = await executor.query(
    `SELECT DISTINCT ON (step_key) step_key, justification, evidence_ref, recorded_at
       FROM market_eco_step_validations WHERE market_id=$1::uuid ORDER BY step_key, recorded_at DESC, id DESC`, [marketId]);
  return Object.fromEntries(rows.map(r => [r.step_key, { justification: r.justification, evidence_ref: r.evidence_ref, recorded_at: r.recorded_at }]));
}

/**
 * Validation préparatoire ECO.03-ECO.07 : append-only, sans approbation de politique, sans valeur économique.
 * Refusée si le fait observé manque (aucune attestation fictive) ; idempotente si identique à la dernière.
 */
async function recordStepValidation(executor, market, input = {}, actorId) {
  if (!actorId) throw new EcoValidationError('eco_actor_required', 'Acteur requis.');
  const step = String(input.step || '');
  if (!STEP_KEYS.includes(step)) throw new EcoValidationError('eco_step_unknown', 'Validation inconnue.');
  const justification = String(input.justification || '').trim();
  const evidenceRef = String(input.evidence_ref || '').trim();
  if (justification.length < 10 || justification.length > 1000) throw new EcoValidationError('eco_justification_invalid', 'Justification de 10 à 1000 caractères requise.');
  if (evidenceRef.length < 3 || evidenceRef.length > 1000) throw new EcoValidationError('eco_evidence_ref_invalid', 'Référence de preuve requise.');
  const [centerRows, evidence, previous] = await Promise.all([
    executor.query('SELECT code FROM economic_cost_centers WHERE market_id=$1::uuid AND is_active', [market.id]),
    observeEvidence(executor, market.id),
    readStepValidations(executor, market.id),
  ]);
  const readiness = await getCostReferenceReadiness(executor, market.id);
  const canonical = analyticalCenterDefinitions().map(def => def.code);
  if (canonical.some(code => !centerRows.rows.some(r => r.code === code)) || readiness.missing.length) throw new EcoValidationError('eco_centers_incomplete', 'Les centres de coûts canoniques doivent être complets (ECO.02).');
  if (step === 'charges' && (evidence.posts === 0 || evidence.budgeted_posts === 0)) throw new EcoValidationError('eco_charges_evidence_missing', 'Aucun poste budgété observé : rien à valider pour les charges.');
  const last = previous[step];
  if (last && last.justification === justification && last.evidence_ref === evidenceRef) return { step, recorded: false, ...last };
  const { rows: [row] } = await executor.query(
    `INSERT INTO market_eco_step_validations (market_id, step_key, justification, evidence_ref, observed, recorded_by)
     VALUES ($1::uuid,$2,$3,$4,$5::jsonb,$6::uuid) RETURNING recorded_at`,
    [market.id, step, justification, evidenceRef, JSON.stringify(evidence), actorId]);
  return { step, recorded: true, justification, evidence_ref: evidenceRef, recorded_at: row.recorded_at, observed: evidence };
}

async function readEcoJourney(executor, market) {
  const canonicalCodes = analyticalCenterDefinitions().map(def => def.code);
  const [{ rows: centerRows }, readiness, policy, history, validations, evidence] = await Promise.all([
    executor.query(
      `SELECT c.code, c.is_active,
              EXISTS(SELECT 1 FROM market_delegation_audit a WHERE a.action='ECONOMIC_COST_REFERENCE_CONFIGURED' AND a.market_id IS NOT DISTINCT FROM c.market_id AND a.payload_after->>'kind'='CENTER' AND a.payload_after->>'id'=c.id::text AND a.payload_after->>'code'=c.code) AS "manuallyConfigured"
         FROM economic_cost_centers c WHERE c.market_id=$1::uuid ORDER BY c.code`, [market.id]),
    getCostReferenceReadiness(executor, market.id),
    policyService.getCurrentMarketDecisionPolicy(market.id),
    policyService.listMarketDecisionPolicyHistory(market.id, { limit: 100 }),
    readStepValidations(executor, market.id),
    observeEvidence(executor, market.id),
  ]);
  // Un centre n'est actif qu'avec un responsable (contrainte economic_cost_center_active_owner) : créé et affecté sont deux constats distincts.
  const activeRows = centerRows.filter(row => row.is_active !== false);
  const awaitingOwner = centerRows.filter(row => row.is_active === false && canonicalCodes.includes(row.code)).map(row => row.code);
  let decision = null;
  try { decision = await policyService.evaluateMarketDecision(market.id); } catch (_) { decision = null; }
  let activationControl = null;
  if (market.lifecycle_status === 'PROVISIONING') {
    const control = await getControlPlane(executor, market.code);
    if (control.market.id === market.id && control.preparation?.economicPolicy) activationControl = { ready_for_activation: control.readiness.ready_for_activation, economic_policy_ready: control.preparation.economicPolicy.ready, blocker_codes: control.gaps.map(g => g.code) };
  }
  return buildEcoJourney({
    lifecycleStatus: market.lifecycle_status,
    centers: { ...classifyCostCenters(activeRows, canonicalCodes, readiness.missing), awaiting_owner: awaitingOwner },
    policy, decision, historyCount: history.length, activationControl, validations, evidence,
  });
}

module.exports = { STEPS, STEP_KEYS, EcoValidationError, classifyCostCenters, buildEcoJourney, readEcoJourney, observeEvidence, readStepValidations, recordStepValidation };
