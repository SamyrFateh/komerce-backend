'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../middleware/require-pricing-global-authority', () => ({hasPricingGlobalAuthority: jest.fn()}));
jest.mock('../../services/market-delegation-service', () => ({resolveAuthorization: jest.fn(), audit: jest.fn()}));
const globalAuthority = require('../../middleware/require-pricing-global-authority');
const delegation = require('../../services/market-delegation-service');
const authority = require('../../services/economic-cost-write-authority');
const actor = {id:'u1', role:'user'}, client = {};
beforeEach(() => { jest.resetAllMocks(); delegation.resolveAuthorization.mockResolvedValue({market_id:'m1', assignment_id:'a1', membership_id:'s1'}); });
test('missing actor fails closed', async () => { await expect(authority.classifyActor(null,'CM')).rejects.toMatchObject({status:401}); });
test('admin without global grant cannot act centrally', async () => { globalAuthority.hasPricingGlobalAuthority.mockResolvedValue(false); await expect(authority.classifyActor({id:'a',role:'admin'},null)).rejects.toMatchObject({status:403}); });
test('market mismatch rejects without audit', async () => { await expect(authority.check(client,actor,'CM','m2',false,'consume',{record:true})).rejects.toMatchObject({code:'MARKET_SCOPE_DENIED'}); expect(delegation.audit).not.toHaveBeenCalled(); });
test('consume requires all capabilities and audits exact market', async () => { await expect(authority.check(client,actor,'CM','m1',false,'consume',{record:true})).resolves.toBe(true); expect(delegation.resolveAuthorization.mock.calls.map(c=>c[1].requiredCapability)).toEqual(['pricing.read','pricing.cost_component.update','structure.event.record']); expect(delegation.audit).toHaveBeenCalledWith(client,expect.objectContaining({marketId:'m1',actorUserId:'u1',action:'ECONOMIC_COST_WRITE_AUTHORIZED'})); });
test('preparation blocks actual even for central authority', async () => { await expect(authority.check(client,actor,'CM','m1',true,'actual',{preparationOnly:true})).rejects.toMatchObject({status:409}); expect(delegation.audit).not.toHaveBeenCalled(); });
