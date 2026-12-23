'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({getClient:jest.fn()}));
jest.mock('../../services/fx-authority',()=>({MINOR_UNITS:{USD:2}}));
jest.mock('../../services/economic-cost-write-authority',()=>({}));
jest.mock('../../services/pricing-period-structure',()=>({recordStructureCostEvent:jest.fn()}));
const s=require('../../services/economic-cost-post-actual-service');
const raw={marketCode:'CM',periodStart:'2026-12-01',evidenceRef:' proof ',postId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',currency:'USD',amountNative:'12.34'};
test('actual preserves exact amount and trims evidence',()=>expect(s.parse(raw)).toMatchObject({amountNative:'12.3400',evidenceRef:'proof'}));
test.each([{marketCode:undefined},{periodStart:'2026-12-02'},{amountNative:'1.001'}])('invalid actual %p',delta=>expect(()=>s.parse({...raw,...delta})).toThrow());
