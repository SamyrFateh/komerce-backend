/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db',()=>({}));
jest.mock('../../services/sourcing-qualified-continuity-write',()=>({}));
const {parsePage,listPage}=require('../../services/sourcing-qualified-continuity-worklist');
test('rejects incomplete cursor',()=>expect(()=>parsePage({after_sku:'A'})).toThrow('CONTINUITY_PAGE_CURSOR_INVALID'));
test('rejects excessive page size',()=>expect(()=>parsePage({limit:51})).toThrow('CONTINUITY_PAGE_LIMIT_INVALID'));
test('database failure is not converted into a business refusal',async()=>{const client={query:jest.fn().mockResolvedValue({rows:[{product_ref:'P',sku:'S'}]})};await expect(listPage(client,{}, {inspectFn:async()=>{throw Error('SQL failure');}})).rejects.toThrow('SQL failure');});
