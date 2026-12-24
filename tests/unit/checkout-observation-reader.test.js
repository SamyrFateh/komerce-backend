/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {readCheckoutObservation}=require('../../services/checkout-observation-reader');
const buyerId='12345678-1234-1234-1234-123456789abc';
const market={id:'abcdefab-1234-1234-1234-123456789abc',code:'KM'};
const input={marketCode:'KM',buyerId,key:'checkout-123',central:false,authorizedMarkets:new Set([market.id])};
test('invalid key rejected before database access',async()=>{
 const db={query:jest.fn()};
 await expect(readCheckoutObservation(db,{...input,key:'bad'})).rejects.toMatchObject({status:400});
 expect(db.query).not.toHaveBeenCalled();
});
test('cross-market denied before order lookup',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[market]})};
 await expect(readCheckoutObservation(db,{...input,authorizedMarkets:new Set()})).rejects.toMatchObject({status:403});
 expect(db.query).toHaveBeenCalledTimes(1);
});
test('absence is non-conclusive and query is scoped to exact buyer/key/market',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[market]}).mockResolvedValueOnce({rows:[]})};
 await expect(readCheckoutObservation(db,input)).resolves.toMatchObject({state:'NOT_OBSERVED',order:null});
 expect(db.query.mock.calls[1][1]).toEqual([buyerId,input.key,market.id]);
});
test('committed projection excludes private fields',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[market]}).mockResolvedValueOnce({rows:[{reference:'KM-IT01-TEST00',status:'pending',secret:'private'}]})};
 const result=await readCheckoutObservation(db,input);
 expect(result).toMatchObject({state:'COMMITTED',order:{reference:'KM-IT01-TEST00'}});
 expect(result.order).not.toHaveProperty('secret');
});
test('divergent correlation fails closed',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[market]}).mockResolvedValueOnce({rows:[{},{}]})};
 await expect(readCheckoutObservation(db,input)).rejects.toMatchObject({status:409});
});
