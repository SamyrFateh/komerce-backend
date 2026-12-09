/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { STATE, evaluateOfferContinuity } = require('../../services/sourcing-offer-continuity');
const identity = { provider: 'local', version: 1, payload: { supplier_id: 's1', supplier_sku: 'SKU-1' } };
function facts(overrides = {}, normalized = {}, approval = {}) {
  const common = { source_id: 'src1', principal_ref: 'seller1' };
  const unit = { supplier_unit_ref: 'U1', supplier_order_identity: identity, stock_available: 5, purchase_price: 10, currency: 'EUR' };
  return {
    observation: { ...common, observation_id: 'obs1', observed_at: '2026-12-08T10:00:00Z', normalized: { ...unit, ...normalized } },
    approved: { ...common, ...unit, ...approval },
    policy: { max_age_ms: 86400000, renew_before_ms: 3600000 },
    now: '2026-12-08T12:00:00Z', quantity: 2,
    ...overrides,
  };
}
describe('continuité sourcing : preuves et échéances', () => {
  test('valide une observation exacte sans inventer une prolongation', () => {
    expect(evaluateOfferContinuity(facts())).toEqual({ state: STATE.VALID, reason: null, sellable: true, alert: false, expires_at: '2026-12-09T10:00:00.000Z', observation_id: 'obs1' });
  });
  test('alerte avant échéance sans décaler celle-ci', () => {
    expect(evaluateOfferContinuity(facts({ now: '2026-12-09T09:00:00Z' }))).toMatchObject({ state: STATE.RENEW, sellable: true, alert: true, expires_at: '2026-12-09T10:00:00.000Z' });
  });
  test.each([
    [{ now: '2026-12-09T10:00:00Z' }, {}, {}, 'OBSERVATION_EXPIRED'],
    [{ policy: null }, {}, {}, 'POLICY_MISSING_OR_INVALID'],
    [{ quantity: 6 }, {}, {}, 'INSUFFICIENT_AVAILABILITY'],
    [{}, { stock_available: null }, {}, 'AVAILABILITY_UNKNOWN'],
    [{}, { purchase_price: 11 }, {}, 'PRICE_REVIEW_REQUIRED'],
    [{}, { currency: 'USD' }, {}, 'PRICE_REVIEW_REQUIRED'],
    [{}, { supplier_unit_ref: 'U2' }, {}, 'UNIT_REF_MISMATCH'],
    [{}, {}, { source_id: 'src2' }, 'SOURCE_SCOPE_UNPROVEN'],
    [{}, { is_active: false }, {}, 'UNIT_UNAVAILABLE'],
    [{}, { supplier_order_identity: { ...identity, payload: { supplier_id: 's2' } } }, {}, 'IDENTITY_CHANGED'],
  ])('suspend sans approbation implicite : %s %s %s %s', (overrides, normalized, approval, reason) => {
    expect(evaluateOfferContinuity(facts(overrides, normalized, approval))).toEqual({ state: STATE.SUSPENDED, reason, sellable: false, alert: true });
  });
});
