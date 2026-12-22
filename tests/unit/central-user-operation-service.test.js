'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const s=require('../../services/central-user-operation-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('central role without explicit global grant cannot prepare invitation',async()=>{const db={query:jest.fn().mockResolvedValue({rows:[]})};await expect(s.prepareCentralUserOperation(db,{marker:'user-v43',actorRole:'admin',actorUserId:id,expectedActor:id,correlationId:id,operation:'invite',targetId:null,marketCodes:['KM'],scopeRole:'manager'})).rejects.toMatchObject({code:'CENTRAL_USER_GLOBAL_REQUIRED',status:403});expect(db.query).toHaveBeenCalledTimes(1);});
