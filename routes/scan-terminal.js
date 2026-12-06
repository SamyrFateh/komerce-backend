/**
 * @komerce-arch
 * @role          scan-terminal-gateway
 * @domain        logistics
 * @layer         route
 * @criticality   high
 * @inputs        paired scanner credential, typed physical scan with exact context
 * @outputs       canonical scan result or refusal
 * @depends       middleware/auth, middleware/scan-terminal-auth, middleware/rate-limit, services/verify-qr-collection, services/hub-box-custody-scans, config/central-transit-roles, services/hub-opaque-labels, services/market-delegation-service, db
 * @db-read       markets, relais
 * @db-read-via:hub-opaque-labels hub_scan_labels, hub_purchase_allocations, hub_physical_units
 * @db-read-via:market-delegation-service markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling
 * @db-write      none
 * @db-write-via:verify-qr-collection pickup_client_sessions, pickup_client_session_items, orders, scans
 * @db-write-via:hub-box-custody-scans hub_box_custody_scans
 * @doctrine      no_generic_proxy, physical_scan_only, canonical_writers_and_guards, no_payment_or_back_office
 * @impact-areas  auth, logistics, orders
 * @version       2026-12
 */
'use strict';
const express=require('express');
const db=require('../db');
const {authenticate,requireRole}=require('../middleware/auth');
const terminal=require('../middleware/scan-terminal-auth');
const {authLimiter,pickupSessionOpenLimiter}=require('../middleware/rate-limit');
const pickup=require('../services/verify-qr-collection');
const custody=require('../services/hub-box-custody-scans');
const labels=require('../services/hub-opaque-labels');
const {resolveAuthorization}=require('../services/market-delegation-service');
const {CENTRAL_TRANSIT_ROLES}=require('../config/central-transit-roles');
const router=express.Router();
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const str=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max;
const exact=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k));
const response=(res,r)=>res.status(r.status).json(r.body);
const fail=(res,status,code)=>res.status(status).json({code});
const STEPS=Object.freeze({
  agent_hub:Object.freeze(['HUB_HANDOVER']),
  agent_transitaire:Object.freeze(['CARRIER_ACCEPTED','CARRIER_LOADED']),
});
function operations(role,mode){
  if(!terminal.ROLES.includes(role))return [];
  if(role==='admin'||mode!=='operational')return ['inspect_label'];
  if(role==='agent_relais')return ['inspect_label','pickup_open','pickup_scan','pickup_confirm','pickup_cancel'];
  return Object.hasOwn(STEPS,role)?['inspect_label','custody_scan']:[];
}
// Inspection never calls a domain writer or changes a shipment / withdrawal.
// Relay authority is the current DB binding plus exact existing capability.
// Hub and transit use their existing active-market central authority; transit
// may inspect only COMBOX labels (its physical custody objects).
async function inspectLabel(b,actor,res){
  // Admin inspection is deliberately separate from every operational writer.
  // Globally unique label identities resolve the market without a client hint.
  if(actor.role==='admin'){
    if(!exact(b,['action','code'])||!str(b.code,128))return fail(res,400,'SCAN_TERMINAL_SCAN_INVALID');
    const label=await labels.inspectLabelAcrossActiveMarkets(db,{code:b.code});
    return res.json({ok:true,read_only:true,label});
  }
  if(!exact(b,actor.role==='agent_relais'?['action','code']:['action','market','code'])
     ||!str(b.code,128)||actor.role!=='agent_relais'&&(typeof b.market!=='string'||!/^[A-Z]{2}$/.test(b.market)))
    return fail(res,400,'SCAN_TERMINAL_SCAN_INVALID');
  let market,relaisId=null;
  if(actor.role==='agent_relais'){
    relaisId=actor.relais_id;
    if(!UUID.test(relaisId||''))return fail(res,403,'SCAN_TERMINAL_RELAY_REQUIRED');
    ({rows:[market]}=await db.query(
      "SELECT m.id,m.code FROM relais r JOIN markets m ON m.id=r.market_id WHERE r.id=$1 AND m.is_active=TRUE AND m.lifecycle_status='ACTIVE' LIMIT 1",[relaisId]));
    if(!market)return fail(res,403,'SCAN_TERMINAL_RELAY_REQUIRED');
    const grant=await resolveAuthorization(db,{userId:actor.id,marketCode:market.code,requiredCapability:'execution.parcel.receive'});
    if(String(grant.market_id)!==String(market.id))return fail(res,403,'MARKET_SCOPE_DENIED');
  }else{
    if(!CENTRAL_TRANSIT_ROLES.includes(actor.role))return fail(res,403,'SCAN_TERMINAL_OPERATION_FORBIDDEN');
    ({rows:[market]}=await db.query(
      "SELECT id,code FROM markets WHERE code=$1 AND is_active=TRUE AND lifecycle_status='ACTIVE' LIMIT 1",[b.market]));
    if(!market)return fail(res,404,'MARKET_NOT_FOUND');
  }
  const label=await labels.resolveLabel(db,{code:b.code.trim(),marketId:market.id,relaisId});
  if(actor.role==='agent_transitaire'&&label.target_type!=='COMBOX')return fail(res,404,'HUB_LABEL_NOT_FOUND');
  if(!['ARTICLE','COMBOX'].includes(label.target_type))return fail(res,409,'SCAN_TERMINAL_LABEL_TYPE_INVALID');
  return res.json({ok:true,read_only:true,label:{type:label.target_type,alias:label.short_alias,market:market.code}});
}
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');next();});

// Pair on an existing authenticated agent browser, not on the scanner.
// The server's canonical session and CSRF guard remain untouched.
router.post('/pair',authLimiter,authenticate,requireRole(terminal.ROLES),(req,res)=>{
  if(!exact(req.body||{},[]))return fail(res,400,'SCAN_TERMINAL_PAIR_BODY_INVALID');
  const paired=terminal.mintTerminal(req.user,req.auth);
  if(!paired)return fail(res,403,'SCAN_TERMINAL_PAIR_FORBIDDEN');
  return res.status(201).json(paired);
});
router.use(terminal.authenticateTerminal);
router.get('/',(req,res)=>res.json({role:req.scanTerminal.actor.role,
  expires_at:new Date(req.scanTerminal.expires*1000).toISOString(),
  mode:req.scanTerminal.mode,
  operations:operations(req.scanTerminal.actor.role,req.scanTerminal.mode),
  custody_steps:req.scanTerminal.mode==='operational'?(STEPS[req.scanTerminal.actor.role]||[]):[]}));

router.post('/logout',terminal.revokeTerminal);

router.get('/pickup/:sessionId',async(req,res,next)=>{
  if(req.scanTerminal.mode!=='operational'||req.scanTerminal.actor.role!=='agent_relais')return fail(res,403,'SCAN_TERMINAL_OPERATION_FORBIDDEN');
  if(!UUID.test(req.params.sessionId))return fail(res,400,'PICKUP_SESSION_ID_INVALID');
  try{return response(res,await pickup.readClientSession({sessionId:req.params.sessionId,agent:req.scanTerminal.actor}));}
  catch(err){return next(err);}
});
router.post('/',(req,res,next)=>req.body?.action==='pickup_open'
  &&req.scanTerminal.mode==='operational'&&req.scanTerminal.actor.role==='agent_relais'?pickupSessionOpenLimiter(req,res,next):next(),
async(req,res,next)=>{
  const b=req.body,actor=req.scanTerminal.actor;
  if(!operations(actor.role,req.scanTerminal.mode).includes(b?.action))return fail(res,403,'SCAN_TERMINAL_OPERATION_FORBIDDEN');
  try{
    if(b.action==='inspect_label')return await inspectLabel(b,actor,res);
    if(b.action==='pickup_open'){
      if(!exact(b,['action','credential'])||!str(b.credential,128))return fail(res,400,'SCAN_TERMINAL_SCAN_INVALID');
      return response(res,await pickup.openClientSession({credential:b.credential.trim(),agent:actor}));
    }
    if(b.action==='pickup_scan'){
      if(!exact(b,['action','session_id','code'])||typeof b.session_id!=='string'||!UUID.test(b.session_id)||!str(b.code,128))
        return fail(res,400,'SCAN_TERMINAL_SCAN_INVALID');
      return response(res,await pickup.scanClientSessionItem({sessionId:b.session_id,agent:actor,code:b.code.trim()}));
    }
    if(b.action==='pickup_confirm'||b.action==='pickup_cancel'){
      if(!exact(b,['action','session_id','confirmed'])||typeof b.session_id!=='string'||!UUID.test(b.session_id)||b.confirmed!==true)
        return fail(res,400,'SCAN_TERMINAL_CONFIRMATION_REQUIRED');
      return response(res,await (b.action==='pickup_confirm'?pickup.confirmClientSession:pickup.cancelClientSession)({sessionId:b.session_id,agent:actor}));
    }
    if(b.action==='custody_scan'){
      if(!exact(b,['action','market','shipment_ref','event_type','code','proof_ref','confirmed'])
        ||typeof b.market!=='string'||!/^[A-Z]{2}$/.test(b.market)
        ||!str(b.shipment_ref,96)||!str(b.code,128)||!str(b.proof_ref,240)||b.confirmed!==true)
        return fail(res,400,'SCAN_TERMINAL_SCAN_INVALID');
      if(!CENTRAL_TRANSIT_ROLES.includes(actor.role)||!STEPS[actor.role]?.includes(b.event_type))
        return fail(res,403,'SCAN_TERMINAL_OPERATION_FORBIDDEN');
      // Identical, narrower central-transit authority: active market resolved
      // server-side. The custody writer checks role, stage, label, manifest,
      // preceding scan, distinct actor and uniqueness transactionally.
      const {rows:[market]}=await db.query(
        "SELECT id,code,name,currency,lifecycle_status FROM markets WHERE code=$1 AND is_active=TRUE AND lifecycle_status='ACTIVE' LIMIT 1",[b.market]);
      if(!market)return fail(res,404,'MARKET_NOT_FOUND');
      const result=await custody.confirmBoxScan(market,actor,b.shipment_ref.trim(),{
        event_type:b.event_type,qr_code:b.code.trim(),proof_ref:b.proof_ref.trim(),confirmed:true});
      return res.status(201).json({ok:true,result});
    }
    return fail(res,403,'SCAN_TERMINAL_OPERATION_FORBIDDEN');
  }catch(err){
    if(err instanceof labels.LabelError)return fail(res,err.status,err.code);
    if(err instanceof custody.CustodyError)return res.status(err.status).json({code:err.code,error:err.message});
    if(Number.isInteger(err?.status)&&err.status>=400&&err.status<500&&typeof err.code==='string')return fail(res,err.status,err.code);
    return next(err);
  }
});
module.exports=router;
