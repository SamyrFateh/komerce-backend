/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db',()=>({}));
jest.mock('../../services/supplier-source-resolution',()=>({}));
jest.mock('../../services/sourcing-canonical-unit-product-sku-resolution',()=>({}));
const {validatePolicy,loadScope}=require('../../services/sourcing-qualified-continuity-write');
test('renewal window must be shorter than validity',()=>expect(()=>validatePolicy({max_age_ms:100,renew_before_ms:100})).toThrow('CONTINUITY_POLICY_INVALID'));
test('valid policy preserves exact durations',()=>expect(validatePolicy({max_age_ms:100,renew_before_ms:20})).toEqual({max_age_ms:100,renew_before_ms:20}));
test('ambiguous SKU cannot be approved',async()=>{const client={query:jest.fn().mockResolvedValue({rows:[{},{}]})};await expect(loadScope(client,'P','S')).rejects.toThrow('CONTINUITY_SKU_NOT_UNIQUE');});
