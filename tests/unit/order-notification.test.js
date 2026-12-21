/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const mockReconcile=jest.fn();
jest.mock('../../services/client-notification-service',()=>({reconcileOrderForId:(...args)=>mockReconcile(...args)}));
const svc=require('../../services/notifications/order');
beforeEach(()=>jest.clearAllMocks());
test('all standard order hooks project only the committed in-app milestone',async()=>{
 await svc.notifyOrderCreated({id:'o'});
 await svc.notifyPaymentConfirmed('o');
 await svc.notifyStatusChange({id:'o'},'shipped');
 await svc.notifyCancellation({id:'o'});
 expect(mockReconcile.mock.calls).toEqual([['o'],['o'],['o'],['o']]);
});
