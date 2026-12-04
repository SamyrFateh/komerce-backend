'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * @brief Administrative registry routes: authorization precedes file or metadata read.
 */
let mockUser=null,mockAllowed=null;
jest.mock('../../db',()=>({query:jest.fn()}));
jest.mock('../../middleware/auth',()=>({
 authenticate:(req,res,next)=>{if(!mockUser)return res.sendStatus(401);req.user=mockUser;next();},
 requireRole:roles=>(req,res,next)=>roles.includes(req.user.role)?next():res.sendStatus(403)
}));
jest.mock('../../middleware/require-market-delegated-capability',()=>({resolveReadScope:jest.fn(async()=>mockAllowed)}));
jest.mock('../../services/documents/communications-registry',()=>({list:jest.fn(),readPdf:jest.fn()}));
const express=require('express'),request=require('supertest');
const registry=require('../../services/documents/communications-registry');
const {resolveReadScope}=require('../../middleware/require-market-delegated-capability');
const app=express();app.use('/api/admin',require('../../routes/admin/documents'));
beforeEach(()=>{jest.clearAllMocks();mockUser=null;mockAllowed=null;registry.list.mockResolvedValue({records:[],total:0});registry.readPdf.mockResolvedValue(Buffer.from('%PDF-1.4'));});
test('unauthenticated and non-authorized roles never reach registry or file',async()=>{
 expect((await request(app).get('/api/admin/communications')).status).toBe(401);
 mockUser={id:'u',role:'agent_relais'};
 expect((await request(app).get('/api/admin/communications')).status).toBe(403);
 expect(registry.list).not.toHaveBeenCalled();expect(registry.readPdf).not.toHaveBeenCalled();
});
test('delegated scope is server-derived, filters are bounded, PDF denied',async()=>{
 mockUser={id:'u',role:'market_operator'};mockAllowed=['11111111-1111-4111-8111-111111111111'];
 expect((await request(app).get('/api/admin/communications?market_id=forged')).status).toBe(400);
 expect(registry.list).not.toHaveBeenCalled();
 const response=await request(app).get('/api/admin/communications?market=KM&limit=10');
 expect(response.status).toBe(200);expect(response.headers['cache-control']).toBe('private, no-store');
 expect(resolveReadScope).toHaveBeenCalledWith(expect.anything(),'client.read');
 expect(registry.list).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({marketIds:mockAllowed,marketCode:'KM',limit:10,canDownload:false}));
 expect((await request(app).get('/api/admin/communications/invoice:22222222-2222-4222-8222-222222222222/download')).status).toBe(403);
 expect(registry.readPdf).not.toHaveBeenCalled();
});
test('central private PDF, no cache, same not-found for unavailable or out of scope',async()=>{
 mockUser={id:'u',role:'admin'};
 const url='/api/admin/communications/invoice:22222222-2222-4222-8222-222222222222/download?market=KM';
 const response=await request(app).get(url);
 expect(response.status).toBe(200);expect(response.headers['content-type']).toContain('application/pdf');
 expect(response.headers['cache-control']).toBe('private, no-store');expect(response.headers['x-content-type-options']).toBe('nosniff');
 expect(registry.readPdf).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({marketIds:null,marketCode:'KM',id:'invoice:22222222-2222-4222-8222-222222222222'}));
 registry.readPdf.mockResolvedValue(null);
 expect((await request(app).get(url)).status).toBe(404);
});
