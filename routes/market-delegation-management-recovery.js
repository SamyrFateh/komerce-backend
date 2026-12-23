/**
 * @komerce-arch
 * @role          management-recovery-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated actor, explicit cancellation of one prepared decision
 * @outputs       durable NOT_EXECUTED proof or refusal
 * @depends       services/management-preparation-fence.js, middleware/auth.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  V43 management
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        explicit
 * @doctrine      cancellation_is_explicit_not_a_get_side_effect, no_business_replay
 * @impact-areas  market, delegation, authorization
 * @version       2026-12
 */
'use strict';
const express=require('express'),router=express.Router(),db=require('../db');
const {authenticate}=require('../middleware/auth');
const {cancelPreparation}=require('../services/management-preparation-fence');
router.post('/management/recovery/cancel',authenticate,async(req,res,next)=>{
 let client;
 try{
  client=await db.getClient();
  await client.query('BEGIN');
  const fact=await cancelPreparation(client,{actorUserId:req.user.id,actorRole:req.user.role,expectedActor:req.headers['x-delegation-actor'],input:req.body});
  await client.query('COMMIT');
  res.set('Cache-Control','private, no-store');res.json({recovery:fact});
 }catch(e){
  if(client)try{await client.query('ROLLBACK');}catch{}
  if(e?.code&&e?.status)return res.status(e.status).json({code:e.code,error:e.message});
  next(e);
 }finally{if(client)client.release();}
});
module.exports=router;
