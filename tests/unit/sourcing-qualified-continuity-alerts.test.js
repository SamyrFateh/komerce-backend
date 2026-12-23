/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../services/sourcing-qualified-continuity-worklist',()=>({listPage:jest.fn()}));
const {desired,sweep}=require('../../services/sourcing-qualified-continuity-alerts');
test('invalid verdict is rejected',()=>expect(()=>desired({sellable:true})).toThrow('CONTINUITY_ALERT_VERDICT_INVALID'));
test('healthy offer resolves its alert',()=>expect(desired({sellable:true,alert:false})).toBeNull());
test('concurrent sweep performs no page or alert write',async()=>{const page=jest.fn(),sync=jest.fn();const client={query:jest.fn().mockResolvedValue({rows:[{locked:false}]})};expect(await sweep(client,{page,sync})).toEqual({status:'already_running',scanned:0});expect(page).not.toHaveBeenCalled();expect(sync).not.toHaveBeenCalled();});
