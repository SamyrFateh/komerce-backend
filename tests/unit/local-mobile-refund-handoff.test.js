'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({withTransaction:jest.fn()}));
jest.mock('../../services/documents/refund-receipt',()=>({issue:jest.fn()}));
const {recordManualMobileRefund: run}=require('../../services/local-mobile-refund-handoff');
const id='11111111-1111-4111-8111-111111111111';
const input={action:'approve',orderId:id,orderItemId:id,reservationId:id,actor:{id,role:'admin'}};
test('rejects non-admin before transaction',async()=>{const db={withTransaction:jest.fn()};await expect(run({...input,actor:{id,role:'agent_relais'},db})).rejects.toMatchObject({code:'LOCAL_MOBILE_REFUND_ADMIN_REQUIRED'});expect(db.withTransaction).not.toHaveBeenCalled();});
test('rejects unsupported action before transaction',async()=>{const db={withTransaction:jest.fn()};await expect(run({...input,action:'retry',db})).rejects.toMatchObject({code:'LOCAL_MOBILE_REFUND_REQUEST_INVALID'});expect(db.withTransaction).not.toHaveBeenCalled();});
test('maps unique proof collision to replay conflict',async()=>{const db={withTransaction:jest.fn().mockRejectedValue({code:'23505'})};await expect(run({...input,db})).rejects.toMatchObject({code:'LOCAL_MOBILE_REFUND_REPLAY_CONFLICT'});});
