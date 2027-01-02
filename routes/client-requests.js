/**
 * @komerce-arch
 * @role          client-requests-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated client, market agent or Hub actor
 * @outputs       authorized private dossier, message, attachment
 * @depends       middleware/auth.js, middleware/require-verified-identity.js, middleware/rate-limit.js, middleware/upload.js, services/market-delegation-client-request-service.js, services/client-request-treatment-service.js, services/client-request-proposal-service.js, services/market-feature-switch-service.js, services/conversation-service.js, services/signal-service.js, services/client-notification-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-delegation-client-request-service client_requests
 * @db-write-via:client-request-treatment-service client_requests, client_request_consultations
 * @db-write-via:client-request-proposal-service client_request_proposals, conversation_messages
 * @db-write-via:market-feature-switch-service market_feature_switches
 * @db-write-via:conversation-service conversation_messages, conversation_attachments
 * @db-write-via:signal-service signals
 * @db-write-via:client-notification-service client_notifications
 * @db-txn        caller-owned
 * @doctrine      market_scope_is_server_authority, private_conversation
 * @impact-areas  market-delegation, notifications, dashboard
 */
'use strict';
const express=require('express');
const multer=require('multer');
const path=require('node:path');
const db=require('../db');
const {authenticate,requireRole}=require('../middleware/auth');
const {requireVerifiedIdentityForCheckout}=require('../middleware/require-verified-identity');
const {clientRequestLimiter}=require('../middleware/rate-limit');
const {validateMagicBytes}=require('../middleware/upload');
const {MAX_PHOTOS}=require('../services/conversation-service');
const requestService=require('../services/market-delegation-client-request-service');
const treatment=require('../services/client-request-treatment-service');
const proposals=require('../services/client-request-proposal-service');
const requests=require('../services/market-delegation-client-request-service');
const clientOrders=require('../services/client-request-order-service');
const {runOrderCheckout}=require('../services/order-checkout-service');
const switches=require('../services/market-feature-switch-service');
const {upsertSignal,resolveSignalForEntity}=require('../services/signal-service');
const {emitClientRequestReply}=require('../services/client-notification-service');
const router=express.Router();
const clientAuth=[authenticate,requireVerifiedIdentityForCheckout,requireRole(['client'])];
const hubAuth=[authenticate,requireRole(['admin','agent_hub'])];
const marketAuth=[authenticate];
const formats=new Set(['.jpg','.jpeg','.png','.webp']);
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:MAX_PHOTOS,fields:12,fieldSize:10000,parts:MAX_PHOTOS+13},fileFilter(_req,file,cb){
  if(!formats.has(path.extname(file.originalname).toLowerCase()))return cb(Object.assign(new Error('CONVERSATION_IMAGE_INVALID'),{status:415,code:'CONVERSATION_IMAGE_INVALID'}));
  cb(null,true);
}}).array('photos',MAX_PHOTOS);
function photoUpload(req,res,next){
  upload(req,res,err=>{
    if(err instanceof multer.MulterError)return res.status(400).json({code:'CONVERSATION_UPLOAD_LIMIT',error:'Limite de pièces jointes dépassée.'});
    if(err)return next(err);
    return validateMagicBytes(req,res,next);
  });
}
function fail(code,status=400){throw Object.assign(new Error(code),{code,status});}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function cursor(req,scope){const value=req.query.before;if(value==null)return null;if(typeof value!=='string'||value.length>80||(scope==='messages'&&!UUID.test(value)))fail('CLIENT_REQUEST_CURSOR_INVALID');return value}
function actor(req){return {id:req.user.id,role:req.user.role,verifiedOtpPhone:req.auth?.verifiedOtpPhone||null}}
function params(req,scope){return {actor:actor(req),scope,market:req.params.code,ref:req.params.ref}}
function verifyFields(req,allowed){
  if(Object.keys(req.body||{}).some(k=>!allowed.includes(k)))fail('CLIENT_REQUEST_FIELD_FORBIDDEN');
}
function resultResponse(res,body,status=200){res.set('Cache-Control','private, no-store');return res.status(status).json(body)}
function wrap(fn){return async(req,res,next)=>{try{return await fn(req,res)}catch(err){if(Number.isInteger(err.status)&&err.status>=400&&err.status<500)return resultResponse(res,{code:err.code||'CLIENT_REQUEST_REFUSED',error:err.status===404?'Demande introuvable.':err.message},err.status);return next(err)}}}
function signalKey(row){return {signal_type:'client_request_awaiting_reply',market_id:row.market_id,entity_type:'client_request',entity_id:row.id}}
async function awaiting(q,row){
  return upsertSignal({...signalKey(row),severity:'info',title:'Demande client à traiter',summary:'Une réponse du conseiller est attendue.',source_module:'market-delegation-client-request-service',target_shell:'bo',target_view:'clients',target_filters:{client_request_ref:row.reference},owner_role:'market_operator'},q);
}
async function answered(q,row,message){
  await resolveSignalForEntity(signalKey(row),q);
  await emitClientRequestReply({dbClient:q,userId:row.user_id,requestId:row.id,reference:row.reference,messageId:message.id});
}
async function marketDossier(q,input){
  const data=await treatment.read(q,input);
  data.request.commercial=await proposals.forMarket(q,input);
  return data;
}
router.post('/client-requests',...clientAuth,clientRequestLimiter,photoUpload,wrap(async(req,res)=>{
  verifyFields(req,['market','motif','product_id','sku_id','body']);
  const b=req.body||{};
  const result=await db.withTransaction(async q=>{
    const r=await requestService.create(q,{actor:actor(req),market:b.market,motif:b.motif,productId:b.product_id||null,skuId:b.sku_id||null,body:b.body||'',files:req.files||[]});
    await awaiting(q,r.row);return {request:r.request,message:r.message};
  });
  return resultResponse(res,result,201);
}));
function listHandler(scope){return wrap(async(req,res)=>{
    const requests=await db.withTransaction(q=>requestService.list(q,{...params(req,scope),before:cursor(req,'requests')}));
    return resultResponse(res,{requests});
  });}
function readHandler(scope){return wrap(async(req,res)=>{
    const data=await db.withTransaction(async q=>{
      const input=params(req,scope);
      const dossier=await requestService.read(q,{...input,before:cursor(req,'messages')});
      if(scope==='client'){dossier.request.proposal=await proposals.forClient(q,input);dossier.request.ordering=await clientOrders.state(q,await requests.find(q,await requests.authority(q,input.actor,'client'),input.ref));}
      return dossier;
    });
    return resultResponse(res,data);
  });}
function postHandler(scope){return wrap(async(req,res)=>{
    verifyFields(req,['body','visibility']);
    const b=req.body||{};
    const visibility=b.visibility||(scope==='hub'?'internal':'client');
    const data=await db.withTransaction(async q=>{
      const r=await requestService.post(q,{...params(req,scope),visibility,body:b.body||'',files:req.files||[]});
      if(scope==='client')await awaiting(q,r.row);
      else if(scope==='market'&&visibility==='client')await answered(q,r.row,r.message);
      return {request:r.request,message:r.message};
    });
    return resultResponse(res,data,201);
  });}
function attachmentHandler(scope){return wrap(async(req,res)=>{
    const file=await db.withTransaction(q=>requestService.attachment(q,{...params(req,scope),attachmentId:req.params.id}));
    res.set({'Content-Type':file.mime,'Content-Length':String(file.size_bytes),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Content-Disposition':'inline'});
    return res.send(file.content);
  });}
router.get('/client-requests',...clientAuth,listHandler('client'));
router.get('/client-requests/:ref',...clientAuth,readHandler('client'));
router.post('/client-requests/:ref/messages',...clientAuth,clientRequestLimiter,photoUpload,postHandler('client'));
router.get('/client-requests/:ref/attachments/:id',...clientAuth,attachmentHandler('client'));
router.get('/markets/:code/client-requests',...marketAuth,listHandler('market'));
router.get('/markets/:code/client-requests/:ref',...marketAuth,wrap(async(req,res)=>resultResponse(res,await db.withTransaction(q=>marketDossier(q,{...params(req,'market'),before:cursor(req,'messages')})))));
router.post('/markets/:code/client-requests/:ref/messages',...marketAuth,clientRequestLimiter,photoUpload,postHandler('market'));
router.get('/markets/:code/client-requests/:ref/attachments/:id',...marketAuth,attachmentHandler('market'));
// Proposition au client (interrupteur par marché, éteint par défaut).
router.get('/markets/:code/client-requests/:ref/proposal-preview',...marketAuth,wrap(async(req,res)=>resultResponse(res,await db.withTransaction(q=>proposals.preview(q,params(req,'market'))))));
router.post('/markets/:code/client-requests/:ref/proposal',...marketAuth,clientRequestLimiter,photoUpload,treat(['amount','label','delay_days','risk_acknowledged','safety_professional'],async(q,input,req)=>{
  const sent=await proposals.send(q,{...input,body:req.body,files:req.files||[]});
  await answered(q,sent.row,sent.message);
}));
router.post('/markets/:code/client-requests/:ref/proposal-withdrawal',...marketAuth,clientRequestLimiter,treat([],async(q,input)=>{
  const done=await proposals.withdraw(q,input);
  await answered(q,done.row,done.message);
}));
router.put('/markets/:code/features/client-ordering',...marketAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,['enabled']);
  return resultResponse(res,await db.withTransaction(q=>switches.set(q,{actor:actor(req),market:req.params.code,feature:clientOrders.FEATURE,enabled:req.body?.enabled})));
}));
// Après l'accord : la fiche réservée est préparée, puis la commande passe par le parcours normal.
router.post('/client-requests/:ref/order',...clientAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,['version','relais_id']);
  const ready=await db.withTransaction(q=>clientOrders.prepare(q,{...params(req,'client'),version:req.body?.version}));
  const relais=String(req.body?.relais_id||'');
  const body={items:[{product_id:ready.product_id,quantity:1}],relais_id:relais,payment_mode:'cash_relais'};
  // Le total du serveur est calculé d'abord : jamais plus que le prix accepté par le client.
  const quote=await runOrderCheckout({user:req.user,body,previewOnly:true});
  if(!quote.ok)return res.status(quote.status).json(quote.body);
  if(Number(quote.preview.total_market_amount)>ready.amount+0.01)return res.status(409).json({code:'PROPOSAL_PRICE_MISMATCH',error:'Le total a changé. Votre conseiller vous envoie une nouvelle proposition.'});
  const result=await runOrderCheckout({user:req.user,body:{...body,expected_total_kmf:quote.preview.total_kmf},idempotencyKey:`proposal-${ready.proposal_id}-${relais}`.slice(0,100)});
  if(!result.ok)return res.status(result.status).json(result.body);
  return res.status(result.replayed?200:201).json({order_reference:result.order.reference,cash_ref_code:result.order.cash_ref_code});
}));
router.put('/markets/:code/features/client-proposals',...marketAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,['enabled']);
  return resultResponse(res,await db.withTransaction(q=>switches.set(q,{actor:actor(req),market:req.params.code,feature:proposals.FEATURE,enabled:req.body?.enabled})));
}));
router.post('/client-requests/:ref/proposal',...clientAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,['version','decision']);
  return resultResponse(res,await db.withTransaction(async q=>{
    const input=params(req,'client');
    const done=await proposals.decide(q,{...input,version:req.body?.version,decision:req.body?.decision});
    if(done.changed)await awaiting(q,done.row);
    return {proposal:await proposals.forClient(q,input)};
  }));
}));
// Traitement par l'agent : chaque geste rend le dossier à jour, relu au serveur.
function treat(allowed,work){return wrap(async(req,res)=>{
  verifyFields(req,allowed);
  return resultResponse(res,await db.withTransaction(async q=>{const input=params(req,'market');await work(q,input,req);return marketDossier(q,input)}));
});}
router.get('/markets/:code/client-request-suppliers',...marketAuth,wrap(async(req,res)=>resultResponse(res,{suppliers:await db.withTransaction(q=>treatment.suppliers(q,params(req,'market')))})));
router.post('/markets/:code/client-requests/:ref/qualification',...marketAuth,clientRequestLimiter,treat(['value'],(q,input,req)=>treatment.qualify(q,{...input,value:req.body?.value})));
router.post('/markets/:code/client-requests/:ref/take',...marketAuth,clientRequestLimiter,treat([],(q,input)=>treatment.take(q,input)));
router.post('/markets/:code/client-requests/:ref/forward',...marketAuth,clientRequestLimiter,treat(['supplier_id','channel','text'],(q,input,req)=>treatment.forward(q,{...input,supplierId:req.body?.supplier_id,channel:req.body?.channel,text:req.body?.text})));
router.post('/markets/:code/client-requests/:ref/supplier-reply',...marketAuth,clientRequestLimiter,photoUpload,treat(['outcome','item_label','cost_amount','cost_currency','weight_kg','delay_days','valid_days','safety_critical','note'],(q,input,req)=>treatment.reply(q,{...input,body:req.body,files:req.files||[]})));
router.get('/hub/client-requests',...hubAuth,listHandler('hub'));
router.get('/hub/client-requests/:ref',...hubAuth,readHandler('hub'));
router.post('/hub/client-requests/:ref/messages',...hubAuth,clientRequestLimiter,photoUpload,postHandler('hub'));
router.get('/hub/client-requests/:ref/attachments/:id',...hubAuth,attachmentHandler('hub'));
router.post('/markets/:code/client-requests/:ref/close',...marketAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,['reason']);
  const data=await db.withTransaction(async q=>{
    const r=await requestService.transition(q,{...params(req,'market'),target:'closed',reason:req.body?.reason});
    if(r.changed)await resolveSignalForEntity(signalKey(r.row),q);
    return {request:r.request};
  });
  return resultResponse(res,data);
}));
router.post('/markets/:code/client-requests/:ref/reopen',...marketAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,['reason']);
  const data=await db.withTransaction(async q=>{
    const r=await requestService.transition(q,{...params(req,'market'),target:'in_progress',reason:req.body?.reason||''});
    return {request:r.request};
  });return resultResponse(res,data);
}));
router.post('/markets/:code/client-requests/:ref/hub-share',...marketAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,[]);
  return resultResponse(res,await db.withTransaction(q=>requestService.share(q,{...params(req,'market'),shared:true})));
}));
router.delete('/markets/:code/client-requests/:ref/hub-share',...marketAuth,clientRequestLimiter,wrap(async(req,res)=>{
  verifyFields(req,[]);
  return resultResponse(res,await db.withTransaction(q=>requestService.share(q,{...params(req,'market'),shared:false})));
}));
module.exports=router;
