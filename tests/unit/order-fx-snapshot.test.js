/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db',()=>({query:jest.fn()}));
const {refundEurForKmf,assertRefundWithinCaptured}=require('../../services/order-fx-snapshot');
const order={id:'order-1',total_kmf:1000,total_eur:2.03};
test('final refund uses exact remaining captured EUR',()=>{
 expect(refundEurForKmf({order,refundKmf:500,prior:{kmf:500,eur:1.02}})).toBe(1.01);
});
test('missing captured amount is rejected',()=>{
 expect(()=>refundEurForKmf({order:{total_kmf:1000},refundKmf:100})).toThrow();
});
test('refund exceeding remaining KMF is rejected',()=>{
 expect(()=>refundEurForKmf({order,refundKmf:501,prior:{kmf:500,eur:1.02}})).toThrow();
});
test('cumulative EUR over capture is rejected',async()=>{
 const client={query:jest.fn().mockResolvedValue({rows:[{kmf:'500',eur:'1.02'}]})};
 await expect(assertRefundWithinCaptured(client,order,500,1.02,'partial')).rejects.toMatchObject({code:'REFUND_EXCEEDS_CAPTURED'});
 expect(client.query.mock.calls[0][1]).toEqual([order.id,'partial']);
});
