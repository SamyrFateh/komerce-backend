/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
jest.mock('../../db',()=>({query:jest.fn()}));
jest.mock('../../middleware/auth',()=>({authenticate:(req,res,next)=>{req.user={role:'agent_relais'};req.auth={scoped:false};next();},requireRole:()=> (req,res,next)=>next()}));
jest.mock('../../middleware/rate-limit',()=>({authLimiter:(req,res,next)=>next(),pickupSessionOpenLimiter:(req,res,next)=>next()}));
jest.mock('../../middleware/scan-terminal-auth',()=>({ROLES:['agent_relais','agent_hub','agent_transitaire','admin'],mintTerminal:jest.fn(),authenticateTerminal:(req,res,next)=>{
 const role=req.get('test-role');if(!role)return res.status(401).end();
 req.scanTerminal={actor:{id:'agent',role,relais_id:'11111111-1111-4111-8111-111111111111'},expires:2000000000,mode:req.get('test-mode')||'operational'};next();
},revokeTerminal:(req,res)=>res.status(204).end()}));
jest.mock('../../services/verify-qr-collection',()=>({openClientSession:jest.fn(),scanClientSessionItem:jest.fn(),confirmClientSession:jest.fn(),cancelClientSession:jest.fn(),readClientSession:jest.fn()}));
jest.mock('../../services/hub-box-custody-scans',()=>({CustodyError:class extends Error{},confirmBoxScan:jest.fn()}));
jest.mock('../../services/hub-opaque-labels',()=>({LabelError:class extends Error{},resolveLabel:jest.fn(),inspectLabelAcrossActiveMarkets:jest.fn()}));
jest.mock('../../services/market-delegation-service',()=>({resolveAuthorization:jest.fn()}));
const labels=require('../../services/hub-opaque-labels'),delegation=require('../../services/market-delegation-service');
const express=require('express'),request=require('supertest');
const db=require('../../db'),pickup=require('../../services/verify-qr-collection'),custody=require('../../services/hub-box-custody-scans');
const app=express();app.use(express.json());app.use('/api/scan-terminal',require('../../routes/scan-terminal'));
const url='/api/scan-terminal',id='11111111-1111-4111-8111-111111111111';
beforeEach(()=>{jest.clearAllMocks();for(const fn of Object.values(pickup))fn.mockResolvedValue({status:200,body:{orders:[]}});db.query.mockResolvedValue({rows:[{id:'m',code:'KM',lifecycle_status:'ACTIVE'}]});custody.confirmBoxScan.mockResolvedValue({confirmed:true});});
test('terminal inconnu refusé, rôle relais limité à V35',async()=>{
 expect((await request(app).post(url).send({action:'pickup_open',credential:'ABCD1234'})).status).toBe(401);
 const a=await request(app).get(url).set('test-role','agent_relais');
 expect(a.body.operations).toEqual(['inspect_label','pickup_open','pickup_scan','pickup_confirm','pickup_cancel']);
 const b=await request(app).post(url).set('test-role','agent_relais').send({action:'pickup_scan',session_id:id,code:'ARTICLE'});
 expect(b.status).toBe(200);
 expect(pickup.scanClientSessionItem).toHaveBeenCalledWith({sessionId:id,agent:{id:'agent',role:'agent_relais',relais_id:id},code:'ARTICLE'});
});
test.each([{action:'confirm_cash'},{action:'pickup_scan',session_id:id,code:'ARTICLE',actor_id:'other'},{action:'pickup_confirm',session_id:id,confirmed:false},{action:'pickup_scan',session_id:id,code:'ARTICLE',market_id:'other'}])('refuse geste/autorité non autorisé %j',async body=>{
 const r=await request(app).post(url).set('test-role','agent_relais').send(body);
 expect([400,403]).toContain(r.status);
 expect(Object.values(pickup).every(fn=>fn.mock.calls.length===0)).toBe(true);
});
const scan={action:'custody_scan',market:'KM',shipment_ref:'DEP-01',event_type:'CARRIER_ACCEPTED',code:'KQ1_X',proof_ref:'preuve-01',confirmed:true};
test('transitaire : marché serveur, preuve explicite et writer canonique',async()=>{
 const r=await request(app).post(url).set('test-role','agent_transitaire').send(scan);
 expect(r.status).toBe(201);
 expect(db.query.mock.calls[0][0]).toContain("lifecycle_status='ACTIVE'");
 expect(db.query.mock.calls[0][1]).toEqual(['KM']);
 expect(custody.confirmBoxScan).toHaveBeenCalledWith({id:'m',code:'KM',lifecycle_status:'ACTIVE'},expect.objectContaining({role:'agent_transitaire'}),'DEP-01',{event_type:'CARRIER_ACCEPTED',qr_code:'KQ1_X',proof_ref:'preuve-01',confirmed:true});
});
test('étape d’un autre rôle, marché inactif, confirmation absente : aucun writer',async()=>{
 expect((await request(app).post(url).set('test-role','agent_hub').send(scan)).status).toBe(403);
 expect((await request(app).post(url).set('test-role','agent_transitaire').send({...scan,confirmed:false})).status).toBe(400);
 db.query.mockResolvedValue({rows:[]});
 expect((await request(app).post(url).set('test-role','agent_transitaire').send(scan)).status).toBe(404);
 expect(custody.confirmBoxScan).not.toHaveBeenCalled();
});

test.each(['pickup_open','pickup_scan','pickup_confirm','pickup_cancel','custody_scan'])('jeton essai interdit le writer %s',async action=>{
 const r=await request(app).post(url).set('test-role','agent_relais').set('test-mode','read_only').send({action});
 expect(r.status).toBe(403);expect(Object.values(pickup).every(fn=>fn.mock.calls.length===0)).toBe(true);
 expect(custody.confirmBoxScan).not.toHaveBeenCalled();
});
test('essai : lecture de l’étiquette avec rattachement et capacité exacts, réponse minimisée',async()=>{
 delegation.resolveAuthorization.mockResolvedValue({market_id:'m'});
 labels.resolveLabel.mockResolvedValue({target_type:'ARTICLE',short_alias:'ABCDEFGH',order_id:'private',relais_id:id});
 const r=await request(app).post(url).set('test-role','agent_relais').set('test-mode','read_only').send({action:'inspect_label',code:'ABCDEFGH'});
 expect(r.status).toBe(200);expect(r.body).toEqual({ok:true,read_only:true,label:{type:'ARTICLE',alias:'ABCDEFGH',market:'KM'}});
 expect(delegation.resolveAuthorization).toHaveBeenCalledWith(db,{userId:'agent',marketCode:'KM',requiredCapability:'execution.parcel.receive'});
 expect(labels.resolveLabel).toHaveBeenCalledWith(db,{code:'ABCDEFGH',marketId:'m',relaisId:id});
 expect(db.query.mock.calls.every(([sql])=>/^SELECT /.test(sql))).toBe(true);
 expect(Object.values(pickup).every(fn=>fn.mock.calls.length===0)).toBe(true);
});
test('essai : aucun choix de relais client, scope refusé, transitaire limité aux KOMBOX',async()=>{
 const r=await request(app).post(url).set('test-role','agent_relais').set('test-mode','read_only').send({action:'inspect_label',code:'ABCDEFGH',market:'CG'});
 expect(r.status).toBe(400);expect(labels.resolveLabel).not.toHaveBeenCalled();
 delegation.resolveAuthorization.mockResolvedValue({market_id:'other'});
 expect((await request(app).post(url).set('test-role','agent_relais').set('test-mode','read_only').send({action:'inspect_label',code:'ABCDEFGH'})).status).toBe(403);
 expect(labels.resolveLabel).not.toHaveBeenCalled();
 labels.resolveLabel.mockResolvedValue({target_type:'ARTICLE',short_alias:'ABCDEFGH'});
 expect((await request(app).post(url).set('test-role','agent_transitaire').set('test-mode','read_only').send({action:'inspect_label',code:'ABCDEFGH',market:'KM'})).status).toBe(404);
});

test.each(['ARTICLE','COMBOX'])('admin inspecte %s sans marché fourni ni writer',async type=>{
 labels.inspectLabelAcrossActiveMarkets.mockResolvedValue({type,alias:'ABCDEFGH',market:type==='ARTICLE'?'KM':'CG'});
 const info=await request(app).get(url).set('test-role','admin').set('test-mode','read_only');
 expect(info.body.operations).toEqual(['inspect_label']);expect(info.body.custody_steps).toEqual([]);
 const r=await request(app).post(url).set('test-role','admin').set('test-mode','read_only').send({action:'inspect_label',code:'ABCDEFGH'});
 expect(r.status).toBe(200);expect(r.body).toEqual({ok:true,read_only:true,label:{type,alias:'ABCDEFGH',market:type==='ARTICLE'?'KM':'CG'}});
 expect(labels.inspectLabelAcrossActiveMarkets).toHaveBeenCalledWith(db,{code:'ABCDEFGH'});
 expect(labels.resolveLabel).not.toHaveBeenCalled();expect(delegation.resolveAuthorization).not.toHaveBeenCalled();
 expect(Object.values(pickup).every(fn=>fn.mock.calls.length===0)).toBe(true);expect(custody.confirmBoxScan).not.toHaveBeenCalled();
});
test('admin : même un contexte opérationnel forcé ne permet aucune mutation',async()=>{
 for(const action of ['pickup_open','pickup_scan','pickup_confirm','pickup_cancel','custody_scan','confirm_cash']){
  expect((await request(app).post(url).set('test-role','admin').set('test-mode','operational').send({action})).status).toBe(403);
 }
 expect((await request(app).get(url+'/pickup/'+id).set('test-role','admin').set('test-mode','operational')).status).toBe(403);
 expect((await request(app).post(url).set('test-role','admin').send({action:'inspect_label',code:'ABCDEFGH',market:'KM'})).status).toBe(400);
 expect(Object.values(pickup).every(fn=>fn.mock.calls.length===0)).toBe(true);expect(custody.confirmBoxScan).not.toHaveBeenCalled();expect(labels.inspectLabelAcrossActiveMarkets).not.toHaveBeenCalled();
});
