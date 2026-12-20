'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),L=require('../../scripts/recette/local/orchestrator/loc.cjs');
const b={orderId:'o',offerId:'f',qty:2};
test('LOC stock une seule fois',()=>{
 assert.equal(L.judgeStockOnce({...b,movements:[{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'k'}]}).state,'PASS');
 assert.equal(L.judgeStockOnce({...b,movements:[{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'k'},{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'k'}]}).reason,'P16_LOC_REPLAY_DOUBLE_DECREMENT');
 assert.equal(L.judgeStockOnce({...b,movements:[{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'a'},{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'b'}]}).reason,'P16_LOC_CONCURRENT_DOUBLE_DECREMENT');
 assert.equal(L.judgeStockOnce({...b,cancelled:true,movements:[{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'a'}]}).reason,'P16_LOC_CANCEL_NOT_RESTORED_EXACTLY');
 assert.equal(L.judgeStockOnce({...b,movements:[{orderId:'o',offerId:'x',kind:'DECREMENT',qty:2}]}).state,'FAIL');
 assert.equal(L.judgeStockOnce({...b,observed:false}).state,'RESERVE');assert.equal(L.judgeStockOnce({...b,movements:[]}).state,'RESERVE');
});
test('LOC.12 suspension puis reactivation de la meme offre',()=>{
 const h={offerId:'f',action:'LOCAL_STOCK_HIDDEN',at:'2026-12-20T10:00:00Z'},e={offerId:'f',action:'LOCAL_STOCK_EXPOSED',at:'2026-12-20T11:00:00Z'};
 assert.equal(L.judgeSuspension('f',[h,e]).state,'PASS');assert.equal(L.judgeSuspension('f',[{...e,at:'2026-12-20T09:00:00Z'},h]).state,'RESERVE');
 assert.equal(L.judgeSuspension('f',[{...e,offerId:'z'},h]).reason,'P16_LOC_REACTIVATE_NOT_OBSERVED');assert.equal(L.judgeSuspension('f',[]).reason,'P16_LOC_SUSPEND_NOT_OBSERVED');
});
