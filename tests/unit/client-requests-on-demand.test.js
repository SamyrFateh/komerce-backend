'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');
const mockList = jest.fn();
const mockRead = jest.fn();
const mockPost = jest.fn();
const mockAttachment = jest.fn();
const mockTx = {};
jest.mock('../../db', () => ({withTransaction: fn=>fn(mockTx)}));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req,res,next)=>{ if(!req.headers.authorization)return res.sendStatus(401); req.user={id:'actor-1',role:req.headers.authorization};next(); },
  requireRole: roles=>(req,res,next)=>roles.includes(req.user.role)?next():res.sendStatus(403)
}));
jest.mock('../../middleware/require-verified-identity',()=>({requireVerifiedIdentityForCheckout:(_req,_res,next)=>next()}));
jest.mock('../../middleware/rate-limit',()=>({clientRequestLimiter:(_req,_res,next)=>next()}));
jest.mock('../../middleware/upload',()=>({validateMagicBytes:(_req,_res,next)=>next()}));
jest.mock('../../services/market-delegation-client-request-service',()=>({list:mockList,read:mockRead,post:mockPost,attachment:mockAttachment}));
jest.mock('../../services/signal-service',()=>({upsertSignal:jest.fn(),resolveSignalForEntity:jest.fn()}));
jest.mock('../../services/client-notification-service',()=>({emitClientRequestReply:jest.fn()}));
const mockDesk={suppliers:jest.fn(),qualify:jest.fn(),take:jest.fn(),forward:jest.fn(),reply:jest.fn(),read:jest.fn()};
jest.mock('../../services/client-request-treatment-service',()=>mockDesk);
jest.mock('../../services/client-request-proposal-service',()=>({FEATURE:'client_proposals',forClient:jest.fn(async()=>null),forMarket:jest.fn(async()=>({enabled:false,can_switch:false,proposal:null}))}));
jest.mock('../../services/market-feature-switch-service',()=>({set:jest.fn()}));
const router=require('../../routes/client-requests');
function app(){const a=express();a.use(express.json());a.use('/api',router);a.use((_err,_req,res,_next)=>res.sendStatus(500));return a}
beforeEach(()=>jest.clearAllMocks());
test('unauthenticated request never reaches conversation service',async()=>{
  await request(app()).get('/api/client-requests').expect(401);
  expect(mockList).not.toHaveBeenCalled();
});
test('market read uses URL market and authenticated actor, never query impersonation',async()=>{
  mockList.mockResolvedValue([]);
  const res=await request(app()).get('/api/markets/CM/client-requests?actor=admin&market=CG').set('Authorization','market_operator').expect(200);
  expect(mockList).toHaveBeenCalledWith(mockTx,expect.objectContaining({scope:'market',market:'CM',actor:{id:'actor-1',role:'market_operator',verifiedOtpPhone:null}}));
  expect(res.headers['cache-control']).toBe('private, no-store');
});
test('Hub route rejects an authenticated client before service invocation',async()=>{
  await request(app()).get('/api/hub/client-requests').set('Authorization','client').expect(403);
  expect(mockList).not.toHaveBeenCalled();
});
test('attachment refusal is preserved and no attachment bytes escape',async()=>{
  mockAttachment.mockRejectedValueOnce(Object.assign(new Error('denied'),{status:404,code:'NOT_FOUND'}));
  const res=await request(app()).get('/api/client-requests/REQ-1/attachments/private').set('Authorization','client').expect(404);
  expect(res.body.code).toBe('NOT_FOUND');
  expect(res.headers['cache-control']).toBe('private, no-store');
});
test('dashboard uses server-scoped endpoints, channel separation and bounded photo rendering',()=>{
  const dir=path.join(__dirname,'../../public/dashboards/canonical');
  const js=fs.readFileSync(path.join(dir,'js/client-requests.js'),'utf8');
  const css=fs.readFileSync(path.join(dir,'css/client-requests.css'),'utf8');
  expect(js).toContain("hub?'/api/hub/client-requests':'/api/markets/'");
  expect(js).toContain("if(m.visibility!==channel&&!step)continue");
  expect(js).toContain("credentials:'include',cache:'no-store'");
  expect(js).toContain("composer.hidden=!canWrite||r.status==='closed'");
  expect(css).toContain('.kmc-client-request-compose[hidden]{display:none}');
  expect(css).toContain('overflow:auto');
});
test('six photos travel in one send with the optional comment, a seventh is refused before the service',async()=>{
  mockPost.mockResolvedValue({row:{id:'r',market_id:'m'},request:{reference:'REQ-1'},message:{id:'m1'}});
  const send=n=>{let r=request(app()).post('/api/client-requests/REQ-1/messages').set('Authorization','client').field('body','Référence');for(let i=0;i<n;i++)r=r.attach('photos',Buffer.from('p'+i),'photo.jpg');return r};
  await send(6).expect(201);
  expect(mockPost.mock.calls[0][1].files).toHaveLength(6);
  const refused=await send(7).expect(400);
  expect(refused.body.code).toBe('CONVERSATION_UPLOAD_LIMIT');
  expect(mockPost).toHaveBeenCalledTimes(1);
});
test('agent desk routes pass only the expected fields and return the refreshed file',async()=>{
  mockDesk.suppliers.mockResolvedValue([{id:'s1'}]);mockDesk.read.mockResolvedValue({request:{reference:'D-1'}});
  const post=(path,body)=>request(app()).post('/api/markets/CM/client-requests/D-1/'+path).set('Authorization','market_operator').send(body);
  const list=await request(app()).get('/api/markets/CM/client-request-suppliers').set('Authorization','market_operator').expect(200);
  expect(JSON.stringify(list.body)).toContain('s1');
  await post('qualification',{value:'sufficient'}).expect(200);
  await post('take',{}).expect(200);
  await post('forward',{supplier_id:'s1',channel:'whatsapp',text:'x'}).expect(200);
  await post('supplier-reply',{outcome:'more',note:'x'}).expect(200);
  expect(mockDesk.qualify).toHaveBeenCalledWith(mockTx,expect.objectContaining({market:'CM',ref:'D-1',value:'sufficient'}));
  expect(mockDesk.take).toHaveBeenCalledTimes(1);
  expect(mockDesk.forward).toHaveBeenCalledWith(mockTx,expect.objectContaining({supplierId:'s1',channel:'whatsapp',text:'x'}));
  expect(mockDesk.reply).toHaveBeenCalledWith(mockTx,expect.objectContaining({body:expect.objectContaining({outcome:'more'})}));
  await request(app()).post('/api/markets/CM/client-requests/D-1/take').send({}).expect(401);
  expect(mockDesk.read).toHaveBeenCalledTimes(4);
});
