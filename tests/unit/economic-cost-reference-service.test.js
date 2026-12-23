'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({getClient:jest.fn()}));
jest.mock('../../services/economic-cost-write-authority',()=>({}));
jest.mock('../../services/market-structure-charge-reference',()=>({}));
jest.mock('../../services/market-delegation-service',()=>({}));
const s=require('../../services/economic-cost-reference-service');
const raw={marketCode:'CM',familyId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',code:'FIXED_COST',label:'Fixed cost',economicNature:'FIXED',allocationPerimeter:'DIRECT',allocationBasis:'units',source:'STRUCTURE',reason:'proof'};
test('market structure is direct',()=>expect(s.parsePost(raw)).toMatchObject({marketCode:'CM',allocationPerimeter:'DIRECT',resourceId:null}));
test.each([{marketCode:null},{allocationPerimeter:'MUTUALIZED'},{economicNature:'VARIABLE'}])('invalid structure %p',delta=>expect(()=>s.parsePost({...raw,...delta})).toThrow());
