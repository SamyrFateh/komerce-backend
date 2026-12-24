'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const s=require('../../services/hub-task-leases');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('unknown task is rejected',()=>expect(()=>s.validate('unknown',id,id)).toThrow());
test('foreign lease refuses canonical gesture',async()=>{const q={query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{actor_id:'other',session_token:id}]})};await expect(s.assertLease(q,{marketId:id,kind:'purchase',key:id,actorId:id,token:id})).rejects.toMatchObject({status:409,code:'HUB_TASK_LEASE_REQUIRED'});expect(q.query).toHaveBeenCalledTimes(2);});
test('global task cannot use market scope',async()=>{const q={query:jest.fn()};await expect(s.assertLease(q,{marketId:id,kind:'finance_payment',key:id,actorId:id})).rejects.toMatchObject({status:400});expect(q.query).not.toHaveBeenCalled();});
