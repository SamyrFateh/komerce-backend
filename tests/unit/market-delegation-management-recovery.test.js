/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../middleware/auth',()=>({authenticate:(req,res,next)=>{req.user={id:'acteur',role:'market_operator'};next();}}));
jest.mock('../../db',()=>({getClient:jest.fn()}));
jest.mock('../../services/management-preparation-fence',()=>({cancelPreparation:jest.fn()}));
const db=require('../../db');
const {cancelPreparation}=require('../../services/management-preparation-fence');
const router=require('../../routes/market-delegation-management-recovery');
const express=require('express'),request=require('supertest');
test('l’abandon refuse la preuve divergente et annule la transaction',async()=>{
 const client={query:jest.fn(),release:jest.fn()};db.getClient.mockResolvedValue(client);
 cancelPreparation.mockRejectedValue(Object.assign(Error('Divergent'),{status:409,code:'MANAGEMENT_PREPARATION_CONFLICT'}));
 const app=express();app.use(express.json(),router);
 const response=await request(app).post('/management/recovery/cancel').set('X-Delegation-Actor','autre').send({});
 expect(response.status).toBe(409);
 expect(client.query.mock.calls).toEqual([['BEGIN'],['ROLLBACK']]);
 expect(client.release).toHaveBeenCalled();
});
