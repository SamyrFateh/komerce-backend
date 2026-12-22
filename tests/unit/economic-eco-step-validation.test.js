/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

jest.mock('../../db', () => ({ query: jest.fn(), getClient: jest.fn() }));
jest.mock('../../services/pricing-market-coverage', () => ({ computeMarketCoverage: jest.fn() }));
jest.mock('../../services/economic-cost-reference-service', () => ({
  analyticalCenterDefinitions: () => [{ code: 'PUR' }, { code: 'LOG' }],
  getCostReferenceReadiness: jest.fn(),
}));

const refs = require('../../services/economic-cost-reference-service');
const policyService = require('../../services/pricing-market-decision-policy');
const journey = require('../../services/economic-eco-journey');

const MARKET = { id: '11111111-1111-4111-8111-111111111111', code: 'KM', lifecycle_status: 'PROVISIONING' };
const ACTOR = '22222222-2222-4222-8222-222222222222';
const okCenters = { canonical_missing: [], canonical_present: ['PUR', 'LOG'], complementary_audited: [], to_qualify: [] };
const JUST = 'Charges relues avec le responsable.';

/** Executor scripted by SQL fragment ; records every statement. */
function executor({ centers = ['PUR', 'LOG'], evidence = { posts: 3, budgeted_posts: 2, structure_linked_posts: 1, commitments: 0 }, last = [] } = {}) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM economic_cost_centers WHERE market_id/.test(sql)) return { rows: centers.map(code => ({ code })) };
      if (/count\(DISTINCT p\.id\)/.test(sql)) return { rows: [evidence] };
      if (/DISTINCT ON \(step_key\)/.test(sql)) return { rows: last };
      if (/INSERT INTO market_eco_step_validations/.test(sql)) return { rows: [{ recorded_at: '2026-12-19T10:00:00.000Z' }] };
      throw new Error('unexpected SQL ' + sql);
    }),
  };
}
const inserts = ex => ex.calls.filter(c => /^\s*INSERT/.test(c.sql));

beforeEach(() => { refs.getCostReferenceReadiness.mockResolvedValue({ missing: [] }); });

describe('validation préparatoire ECO.03-ECO.07 (indépendante de l’approbation)', () => {
  test('enregistre une validation motivée avec les observations serveur, sans politique', async () => {
    const ex = executor();
    const res = await journey.recordStepValidation(ex, MARKET, { step: 'charges', justification: JUST, evidence_ref: 'revue://km/charges' }, ACTOR);
    expect(res.recorded).toBe(true);
    expect(inserts(ex)).toHaveLength(1);
    const params = inserts(ex)[0].params;
    expect(params.slice(0, 4)).toEqual([MARKET.id, 'charges', JUST, 'revue://km/charges']);
    expect(JSON.parse(params[4])).toEqual({ posts: 3, budgeted_posts: 2, structure_linked_posts: 1, commitments: 0 });
    expect(params[5]).toBe(ACTOR);
  });
  test('aucune attestation fictive : charges refusées sans poste budgété observé', async () => {
    const ex = executor({ evidence: { posts: 2, budgeted_posts: 0, structure_linked_posts: 0, commitments: 0 } });
    await expect(journey.recordStepValidation(ex, MARKET, { step: 'charges', justification: JUST, evidence_ref: 'revue://x' }, ACTOR)).rejects.toMatchObject({ code: 'eco_charges_evidence_missing' });
    expect(inserts(ex)).toHaveLength(0);
  });
  test('refus si les centres canoniques sont incomplets (ECO.02 d’abord)', async () => {
    refs.getCostReferenceReadiness.mockResolvedValue({ missing: ['LOG'] });
    const ex = executor();
    await expect(journey.recordStepValidation(ex, MARKET, { step: 'floor', justification: JUST, evidence_ref: 'revue://x' }, ACTOR)).rejects.toMatchObject({ code: 'eco_centers_incomplete' });
    expect(inserts(ex)).toHaveLength(0);
  });
  test('étape inconnue, justification courte, preuve absente, acteur absent : refus sans écriture', async () => {
    const ex = executor();
    await expect(journey.recordStepValidation(ex, MARKET, { step: 'cost_centers', justification: JUST, evidence_ref: 'revue://x' }, ACTOR)).rejects.toMatchObject({ code: 'eco_step_unknown' });
    await expect(journey.recordStepValidation(ex, MARKET, { step: 'floor', justification: 'court', evidence_ref: 'revue://x' }, ACTOR)).rejects.toMatchObject({ code: 'eco_justification_invalid' });
    await expect(journey.recordStepValidation(ex, MARKET, { step: 'floor', justification: JUST, evidence_ref: '' }, ACTOR)).rejects.toMatchObject({ code: 'eco_evidence_ref_invalid' });
    await expect(journey.recordStepValidation(ex, MARKET, { step: 'floor', justification: JUST, evidence_ref: 'revue://x' }, null)).rejects.toMatchObject({ code: 'eco_actor_required' });
    expect(ex.calls).toHaveLength(0);
  });
  test('idempotent : une validation identique à la dernière n’écrit rien', async () => {
    const ex = executor({ last: [{ step_key: 'floor', justification: JUST, evidence_ref: 'revue://x', recorded_at: '2026-12-18T10:00:00.000Z' }] });
    const res = await journey.recordStepValidation(ex, MARKET, { step: 'floor', justification: JUST, evidence_ref: 'revue://x' }, ACTOR);
    expect(res.recorded).toBe(false);
    expect(inserts(ex)).toHaveLength(0);
  });
});

describe('parcours : preuves préparatoires distinctes de l’approbation', () => {
  const prep = { recorded_at: '2026-12-19T10:00:00.000Z', evidence_ref: 'revue://km', justification: JUST };
  test('ECO.03-ECO.07 DONE par validation préparatoire alors que ECO.08 reste à faire', () => {
    const j = journey.buildEcoJourney({ lifecycleStatus: 'PROVISIONING', centers: okCenters, policy: null, decision: null,
      validations: Object.fromEntries(journey.STEP_KEYS.map(k => [k, prep])) });
    for (const id of ['ECO.03', 'ECO.04', 'ECO.05', 'ECO.06', 'ECO.07']) {
      const s = j.steps.find(x => x.id === id);
      expect(s.status).toBe('DONE');
      expect(s.proof.source).toBe('PREPARATION');
    }
    expect(j.steps.find(x => x.id === 'ECO.08').status).toBe('TODO');
    expect(j.availability.policy_approved).toBe(false);
  });
  test('sans validation ni politique : TODO, aucune preuve inventée', () => {
    const j = journey.buildEcoJourney({ lifecycleStatus: 'PROVISIONING', centers: okCenters, policy: null, decision: null });
    for (const id of ['ECO.03', 'ECO.07']) {
      const s = j.steps.find(x => x.id === id);
      expect(s.status).toBe('TODO');
      expect(s.proof).toBeNull();
    }
  });
  test('la validation portée par la politique reste reconnue (source POLICY)', () => {
    const att = Object.fromEntries(policyService.ECO_ATTESTATION_KEYS.map(k => [k, { validated: true, justification: JUST }]));
    const j = journey.buildEcoJourney({ lifecycleStatus: 'PROVISIONING', centers: okCenters, decision: null, policy: { version: 'V1', eco_attestations: att, effective_from: '2026-12-19T09:00:00Z', evidence_ref: 'decision://km' } });
    expect(j.steps.find(x => x.id === 'ECO.04').proof.source).toBe('POLICY');
    expect(j.steps.find(x => x.id === 'ECO.08').status).toBe('DONE');
  });
  test('la migration 507 est append-only', () => {
    const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'migrations', '507_market_eco_step_validations.sql'), 'utf8');
    expect(sql).toMatch(/BEFORE UPDATE OR DELETE ON public\.market_eco_step_validations/);
    expect(sql).toMatch(/step_key IN \('charges', 'coefficient', 'floor', 'margin', 'simulation'\)/);
  });
});

describe('route eco-validations', () => {
  const route = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'routes', 'admin-pricing-workspace.js'), 'utf8');
  test('gardée par pricing.policy.set, ouverte en préparation, jamais en lecture seule', () => {
    expect(route).toMatch(/router\.post\('\/market\/:marketCode\/eco-validations', requirePricingCapability\('pricing\.policy\.set'/);
    expect(route).toMatch(/path==='\/eco-validations'/);
  });
});
