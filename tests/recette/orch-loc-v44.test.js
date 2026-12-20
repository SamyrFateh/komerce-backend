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
test('judgeLoc : LOC.10 exige un decrement unique observe ; LOC.09 FAIL seulement sur exces',()=>{
 const c={offerId:'f',orderId:'o',orderOfferProductMatch:true,source:'LOCAL_STOCK',qty:2,paid:true,collected:2,stock:{before:5,afterPurchase:5,current:3},alloc:{active:0,consumed:2,released:0,restored:0}};
 const m=[{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'1'}];
 assert.equal(L.judgeLoc('LOC.10',{...c,movements:m}).state,'PASS');
 assert.equal(L.judgeLoc('LOC.10',{...c}).reason,'P16_LOC_STOCK_MOVEMENTS_NOT_OBSERVED');
 assert.equal(L.judgeLoc('LOC.10',{...c,movements:[...m,{orderId:'o',offerId:'f',kind:'DECREMENT',qty:2,key:'2'}]}).reason,'P16_LOC_CONCURRENT_DOUBLE_DECREMENT');
 assert.equal(L.judgeLoc('LOC.09',{...c,alloc:{active:2,consumed:0},stock:{before:5,afterPurchase:5,current:5},collected:0,movements:[]}).state,'PASS');
});
test('Lots-P16 : juges LOC cables (judgeLoc, judgeSuspension, mouvements correles)',()=>{
 const s=require('fs').readFileSync(require('path').join(__dirname,'../../scripts/recette/local/p16/Lots-P16.cjs'),'utf8');
 assert.match(s,/LOC\.judgeLoc\(loc,ch\)/);assert.match(s,/LOC\.judgeSuspension\(/);assert.match(s,/out\.movements=/);
});
