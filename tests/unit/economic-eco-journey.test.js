/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

jest.mock('../../db', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.mock('../../services/pricing-market-coverage', () => ({ computeMarketCoverage: jest.fn() }));

const db = require('../../db');
const { computeMarketCoverage } = require('../../services/pricing-market-coverage');
const policyService = require('../../services/pricing-market-decision-policy');
const { buildEcoJourney, classifyCostCenters } = require('../../services/economic-eco-journey');
const { computeGaps, readinessFromGaps } = require('../../services/market-control-plane');

const MARKET = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-19T08:00:00.000Z');
const ALL = Object.fromEntries(policyService.ECO_ATTESTATION_KEYS.map(k => [k, { validated: true, justification: 'Validé par le responsable marché.' }]));

function input(extra = {}) {
  return { version: 'KM-ECO-1', window_days: 30, maturity_threshold: 0.9, coverage_threshold: 1, max_disposition_ratio: 0.05,
    source: 'responsable-marche', evidence_ref: 'decision://km/eco-1', rationale: 'Politique économique ouverture KM.', ...extra };
}
const okCenters = { canonical_missing: [], canonical_present: ['A'], complementary_audited: [], to_qualify: [] };
const policyRow = (att) => ({ ...input(), eco_attestations: att, effective_from: NOW.toISOString() });

beforeEach(() => jest.clearAllMocks());

describe('attestations de politique', () => {
  test('une validation sans justification suffisante ou inconnue est refusée', () => {
    expect(() => policyService.normalizePolicyInput(input({ eco_attestations: { floor: { validated: true, justification: 'court' } } }), ACTOR, { now: NOW })).toThrow(/justification/);
    expect(() => policyService.normalizePolicyInput(input({ eco_attestations: { inconnue: { validated: true, justification: 'Justification longue' } } }), ACTOR, { now: NOW })).toThrow(/not a known/);
    expect(() => policyService.normalizePolicyInput(input({ eco_attestations: { floor: { validated: false, justification: 'Justification longue' } } }), ACTOR, { now: NOW })).toThrow(/validated/);
  });
  test('une politique historique sans validation reste valide mais incomplète', () => {
    const n = policyService.normalizePolicyInput(input(), ACTOR, { now: NOW });
    expect(n.eco_attestations).toBeNull();
    expect(policyService.missingEcoAttestations(null)).toEqual(policyService.ECO_ATTESTATION_KEYS);
    expect(policyService.missingEcoAttestations(ALL)).toEqual([]);
  });
  test('l’enregistrement persiste les validations dans l’événement append-only', async () => {
    const client = { query: jest.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ id: MARKET }] })
      .mockResolvedValueOnce({ rows: [policyRow(ALL)] }).mockResolvedValueOnce({}), release: jest.fn() };
    db.getClient.mockResolvedValue(client);
    const res = await policyService.recordMarketDecisionPolicy(MARKET, input({ eco_attestations: ALL }), ACTOR, { now: NOW });
    expect(JSON.parse(client.query.mock.calls[2][1][14])).toEqual(ALL);
    expect(res.eco_attestations).toEqual(ALL);
  });
  test('antidatage refusé, y compris avec validations complètes', () => {
    expect(() => policyService.normalizePolicyInput(input({ eco_attestations: ALL, effective_from: '2026-12-01T00:00:00Z' }), ACTOR, { now: NOW })).toThrow(/backdated/);
  });
});

describe('readiness canonique ready_for_activation', () => {
  const snapshot = (economicPolicy) => ({
    market: { is_active: false, lifecycle_status: 'PROVISIONING', fx_ready: true, currency_unit_valid: true, business_timezone: 'Africa/Douala' },
    assignment: { status: 'ACTIVE', central_referent_user_id: 'x' }, ceiling: [{ capability: 'c', amount_bearing: false }],
    team: [{ capabilities: ['team.grant'], is_operating_lead: true }], cashPolicy: { cash_enabled: true }, paymentProviders: [], relaisActive: 1,
    preparation: { routableRelays: 1, prices: { drafts: 1, authorized: 0, active: 0 }, economic: { ready: true }, economicPolicy },
  });
  test('sans politique approuvée l’ouverture est refusée', () => {
    const r = readinessFromGaps(computeGaps(snapshot({ ready: false, missing: ['politique économique'] })));
    expect(r.ready_for_activation).toBe(false);
    expect(r.platform.blockers.map(b => b.code)).toEqual(['NO_ECONOMIC_POLICY']);
  });
  test('politique complète : plus aucun blocage économique', () => {
    const r = readinessFromGaps(computeGaps(snapshot({ ready: true, missing: [] })));
    expect(r.ready_for_activation).toBe(true);
  });
  test('getEconomicPolicyReadiness : politique historique sans validations ≠ approuvée', async () => {
    const { getEconomicPolicyReadiness } = require('../../services/market-control-plane');
    const exec = { query: jest.fn().mockResolvedValueOnce({ rows: [policyRow(null)] }) };
    expect(await getEconomicPolicyReadiness(exec, MARKET, NOW)).toMatchObject({ ready: false, version: 'KM-ECO-1' });
    exec.query.mockResolvedValueOnce({ rows: [policyRow(ALL)] });
    expect(await getEconomicPolicyReadiness(exec, MARKET, NOW)).toEqual({ ready: true, missing: [], version: 'KM-ECO-1' });
    exec.query.mockResolvedValueOnce({ rows: [] });
    expect((await getEconomicPolicyReadiness(exec, MARKET, NOW)).ready).toBe(false);
  });
});

describe('parcours ECO', () => {
  test('centres : canoniques, complémentaires audités (P17.4D) et à qualifier', () => {
    const c = classifyCostCenters([{ code: 'A' }, { code: 'X', manuallyConfigured: true }, { code: 'Y', manuallyConfigured: false }], ['A', 'B'], ['B']);
    expect(c).toEqual({ canonical_missing: ['B'], canonical_present: ['A'], complementary_audited: ['X'], to_qualify: ['Y'] });
  });
  test('ECO.02 distingue un centre à créer d’un centre sans responsable, sans doublon', () => {
    const detail = centers => buildEcoJourney({ lifecycleStatus: 'ACTIVE', centers: { ...okCenters, ...centers }, policy: null, decision: null }).steps[1];
    expect(detail({ canonical_missing: ['Logistique', 'LOG'] })).toMatchObject({ status: 'TODO', detail: 'Centres à créer : Logistique (LOG).' });
    expect(detail({ canonical_missing: ['LOG'], awaiting_owner: ['LOG'] })).toMatchObject({ status: 'TODO', detail: 'Centres sans responsable : Logistique (LOG).' });
  });
  test('prochaine action = premier contrôle manquant, rien n’est fabriqué', () => {
    const j = buildEcoJourney({ lifecycleStatus: 'PROVISIONING', centers: { ...okCenters, canonical_missing: ['B'] }, policy: null, decision: { decision_status: 'NOT_DECISIONAL', reason: 'MARKET_DECISION_POLICY_REQUIRED' } });
    expect(j.next_action).toMatchObject({ step: 'ECO.02', tab: 'centers' });
    expect(j.steps.find(s => s.id === 'ECO.09').status).toBe('BLOCKED');
    expect(j.steps.find(s => s.id === 'ECO.10').status).toBe('LATER');
    expect(j.availability).toMatchObject({ policy_approved: false, observations_mature: false, real_result_available: false });
  });
  test('cas positif : politique complète sur centres complets, résultat réel seulement si décisionnel', () => {
    const policy = { version: 'KM-ECO-1', eco_attestations: ALL };
    const refused = buildEcoJourney({ lifecycleStatus: 'PROVISIONING', centers: okCenters, policy, historyCount: 1,
      decision: { decision_status: 'NOT_DECISIONAL', reason: 'POLICY_DOES_NOT_COVER_CANONICAL_PERIOD' } });
    expect(refused.next_action.step).toBe('ECO.09');
    expect(refused.availability).toMatchObject({ policy_approved: true, observations_mature: false, real_result_available: false, reason: 'POLICY_DOES_NOT_COVER_CANONICAL_PERIOD' });
    const positive = buildEcoJourney({ lifecycleStatus: 'ACTIVE', centers: okCenters, policy, historyCount: 2, decision: { decision_status: 'COVERED' } });
    expect(positive.availability).toMatchObject({ policy_approved: true, observations_mature: true, real_result_available: true });
    expect(positive.progress).toEqual({ done: 9, total: 9 });
    expect(positive.next_action).toBeNull();
    for (const id of ['ECO.09','ECO.10','ECO.11']) expect(positive.steps.find(s=>s.id===id)).toMatchObject({ status: 'TODO', optional: true });
  });
  test('refus temporel : politique enregistrée aujourd’hui non rétroactive (moteur réel)', async () => {
    db.query.mockResolvedValue({ rows: [{ ...policyRow(ALL), effective_from: NOW.toISOString() }] });
    computeMarketCoverage.mockRejectedValue(new Error('coverage policy does not cover canonical period'));
    const r = await policyService.evaluateMarketDecision(MARKET, { at: NOW });
    expect(r).toMatchObject({ decision_status: 'NOT_DECISIONAL', reason: 'POLICY_DOES_NOT_COVER_CANONICAL_PERIOD', coverage: null });
    expect(r.decisional_from).toBe('2027-01-18T08:00:00.000Z');
  });
  test('cas positif fixture : politique antérieure couvrant la fenêtre', async () => {
    db.query.mockResolvedValue({ rows: [{ ...policyRow(ALL), effective_from: '2026-10-01T00:00:00.000Z' }] });
    computeMarketCoverage.mockResolvedValue({ coverage_status: 'COVERED', authorization: 'ALLOW', reason: 'OK', denominator_n3_kmf: 0, mature_order_ids: [] });
    const r = await policyService.evaluateMarketDecision(MARKET, { at: NOW });
    expect(r.decision_status).toBe('COVERED');
  });
});
