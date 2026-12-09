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


describe('purge des approbations : frontière maintenance locale', () => {
  const {purgeLocalFactoryApprovals}=require('../../services/sourcing-qualified-continuity-write');
  const admin={id:'00000000-0000-0000-0000-000000000001',role:'admin'};
  const previous={...process.env};
  beforeEach(()=>{
    process.env={...previous,NODE_ENV:'test',KOMERCE_ENV:'test'};
    delete process.env.RAILWAY_ENVIRONMENT_ID;
    delete process.env.RAILWAY_ENVIRONMENT_NAME;
  });
  afterEach(()=>{process.env={...previous};});
  test('accepte le UUID historique PostgreSQL et ne supprime que les approbations',async()=>{
    const query=jest.fn().mockResolvedValue({rowCount:2});
    await expect(purgeLocalFactoryApprovals({query},{mode:'factory',actor:admin})).resolves.toBe(2);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('DELETE FROM supplier_offer_continuity_approvals');
  });
  test.each([
    [{KOMERCE_ENV:'production'},'factory',admin],
    [{KOMERCE_ENV:'staging'},'factory',admin],
    [{RAILWAY_ENVIRONMENT_ID:'remote'},'factory',admin],
    [{RAILWAY_ENVIRONMENT_NAME:'remote'},'factory',admin],
    [{},'orders',admin],
    [{},'users',admin],
    [{},'factory',{...admin,role:'sourcing'}],
    [{},'factory',{role:'admin',id:'invalid'}],
    [{},'factory',{role:'admin',id:'00000000-0000-0000-0000-000000000000'}],
  ])('refus avant toute écriture : %j %s %j',async(env,mode,actor)=>{
    Object.assign(process.env,env);
    const query=jest.fn();
    await expect(purgeLocalFactoryApprovals({query},{mode,actor})).rejects.toMatchObject({status:403});
    expect(query).not.toHaveBeenCalled();
  });
});
