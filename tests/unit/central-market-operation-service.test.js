'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const s=require('../../services/central-market-operation-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('foreign actor cannot execute a prepared market operation', async()=>{const db={query:jest.fn()},writer=jest.fn(); await expect(s.executeCentralMarketOperation(db,{marker:'market-v43',actorRole:'admin',actorUserId:id,expectedActor:'other',correlationId:id},writer)).rejects.toMatchObject({code:'CENTRAL_MARKET_AUTHORITY',status:403}); expect(db.query).not.toHaveBeenCalled();expect(writer).not.toHaveBeenCalled();});
