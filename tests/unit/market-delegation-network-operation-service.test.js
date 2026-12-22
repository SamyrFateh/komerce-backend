'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const s=require('../../services/market-delegation-network-operation-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('foreign actor cannot execute prepared network operation',async()=>{const db={query:jest.fn()},writer=jest.fn();await expect(s.executeNetworkOperation(db,{operation:'relay_create',actorUserId:id,expectedActor:'other',expectedAssignment:id,correlationId:id,targetId:null,agentId:null},writer)).rejects.toMatchObject({code:'NETWORK_OPERATION_PREPARATION',status:400});expect(db.query).not.toHaveBeenCalled();expect(writer).not.toHaveBeenCalled();});
