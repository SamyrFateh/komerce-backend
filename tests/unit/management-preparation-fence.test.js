'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const s=require('../../services/management-preparation-fence');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('foreign actor cannot cancel preparation',async()=>{const db={query:jest.fn()};await expect(s.cancelPreparation(db,{actorUserId:id,expectedActor:'other'})).rejects.toMatchObject({code:'MANAGEMENT_ACTOR_CHANGED',status:403});expect(db.query).not.toHaveBeenCalled();});
test('invalid protocol is rejected before locking',async()=>{const db={query:jest.fn()};await expect(s.cancelPreparation(db,{actorUserId:id,expectedActor:id,input:{protocol:'invalid'}})).rejects.toMatchObject({code:'MANAGEMENT_PREPARATION_INVALID',status:400});expect(db.query).not.toHaveBeenCalled();});
