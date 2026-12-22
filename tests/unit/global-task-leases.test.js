'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../middleware/require-sourcing-global-authority',()=>({hasSourcingGlobalAuthority:jest.fn()}));
const s=require('../../services/global-task-leases');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('finance scope rejects non finance actor before query',async()=>{const q={query:jest.fn()};await expect(s.financeScope(q,{actor:{role:'admin',id},paymentId:id,token:id})).rejects.toMatchObject({status:403});expect(q.query).not.toHaveBeenCalled();});
test('invalid operation never opens transaction',async()=>{const db={withTransaction:jest.fn()};await expect(s.change(db,jest.fn(),{operation:'takeover'})).rejects.toMatchObject({status:400});expect(db.withTransaction).not.toHaveBeenCalled();});
