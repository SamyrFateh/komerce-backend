/**
 * @komerce-arch
 * @role          e2e-recette-session-owner
 * @domain        market-delegation
 * @layer         service
 * @criticality   critical
 * @inputs        canonical session, approved request, exact simulated shipment and typed action
 * @outputs       temporary grant or canonical logistics result and durable audit
 * @depends       db, services/e2e-recette-eligibility, services/hub-box-custody-scans, services/international-shipment-journey, utils/credential-session-guard
 * @db-read       users, markets, assignment_memberships, market_operating_assignments, revoked_tokens, e2e_recette_grants, e2e_recette_requests, international_shipments, international_shipment_hub_units, hub_box_effective_placements, hub_purchase_allocations, orders
 * @db-write      e2e_recette_grants, e2e_recette_requests, e2e_recette_action_audit
 * @db-write-via:hub-box-custody-scans hub_box_custody_scans
 * @db-write-via:international-shipment-journey international_shipments, international_shipment_events
 * @db-txn        serializable_caller_owned
 * @doctrine      exact_campaign_scope, no_impersonation_token, canonical_writers, dual_identity_audit
 * @impact-areas  authorization, logistics, recette
 * @version       2026-12
 */
'use strict';
const db = require('../db');
const { eligible, recetteEnabled, MAX_SECONDS } = require('./e2e-recette-eligibility');
const custody = require('./hub-box-custody-scans');
const journey = require('./international-shipment-journey');
const { sessionPredatesCredentials } = require('../utils/credential-session-guard');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = v => typeof v === 'string' && UUID.test(v);
const text = (v,min,max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const sec = v => Math.floor(new Date(v).getTime()/1000);
const now = () => Math.floor(Date.now()/1000);
const fail = (status,code) => { throw Object.assign(new Error(code),{status,code}); };
const ACTIONS = Object.freeze({
  HUB_HANDOVER:'agent_hub', handed_over:'agent_hub',
  CARRIER_ACCEPTED:'agent_transitaire', CARRIER_LOADED:'agent_transitaire',
  CARRIER_DEPARTED:'agent_transitaire', forwarder_received:'agent_transitaire',
  in_transit:'agent_transitaire', arrived:'agent_transitaire',
});
const exact = (obj,keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k=>Object.hasOwn(obj,k));
function assertEnabled() { if (!recetteEnabled()) fail(404,'E2E_RECETTE_DISABLED'); }
function session(user,auth) {
  if (!validId(user?.id) || auth?.scoped !== false || !validId(auth.jti) ||
      !Number.isSafeInteger(auth.authTime) || auth.authTime <= 0 || auth.authTime > now() ||
      !Number.isSafeInteger(auth.exp) || auth.exp <= now()) fail(403,'E2E_SESSION_REQUIRED');
  return {user_id:user.id,jti:auth.jti,auth_time:auth.authTime,exp:auth.exp,scoped:false,revoked:false};
}
async function serial(work) {
  assertEnabled();
  return db.withTransaction(async q=>{
    await q.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
    assertEnabled();
    return work(q);
  });
}
async function userRow(q,id) {
  const {rows:[u]}=await q.query('SELECT id,role,account_activation_required,credentials_changed_at FROM users WHERE id=$1 FOR SHARE',[id]);
  return u;
}
async function liveSession(q,parent) {
  const u=await userRow(q,parent.user_id);
  const {rows}=await q.query('SELECT 1 FROM revoked_tokens WHERE jti=$1 LIMIT 1',[parent.jti]);
  if (!u || u.account_activation_required !== false || rows.length || parent.exp <= now() ||
      sessionPredatesCredentials(parent.auth_time,u.credentials_changed_at)) fail(403,'E2E_SESSION_REVOKED');
  return u;
}
async function marketRow(q,codeOrId,byId=false) {
  const {rows:[m]}=await q.query('SELECT id,code,name,currency,is_active,lifecycle_status FROM markets WHERE '+(byId?'id':'code')+'=$1 FOR SHARE',[codeOrId]);
  if (!m || m.is_active!==true || m.lifecycle_status!=='ACTIVE') fail(403,'E2E_MARKET_DENIED');
  return m;
}
async function lead(q,u,m) {
  if (u.role==='admin') return null;
  if (u.role!=='market_operator') fail(403,'E2E_OPERATOR_DENIED');
  const {rows}=await q.query(`SELECT am.id,am.user_id,a.market_id,am.status,am.is_operating_lead,a.status AS assignment_status
    FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id
    WHERE am.user_id=$1 AND a.market_id=$2 AND am.status='ACTIVE' AND am.is_operating_lead=TRUE
      AND am.revoked_at IS NULL AND (am.effective_until IS NULL OR am.effective_until>clock_timestamp())
      AND a.status='ACTIVE' AND a.effective_from<=clock_timestamp()
      AND (a.effective_until IS NULL OR a.effective_until>clock_timestamp()) FOR SHARE OF am,a`,[u.id,m.id]);
  if (rows.length!==1) fail(403,'E2E_LEAD_REQUIRED');
  return rows[0];
}
// Lock the exact shipment. Every KOMBOX must contain effective placements,
// and every allocation/order must belong to this immutable simulation scope.
async function scopedShipment(q,m,reference,scope,byId=false) {
  const {rows:[s]}=await q.query('SELECT id,reference,stage,hub_draft FROM international_shipments WHERE market_id=$1 AND '+(byId?'id':'reference')+'=$2 FOR UPDATE',[m.id,reference]);
  if (!s || s.hub_draft!==true) fail(404,'E2E_SHIPMENT_DENIED');
  const {rows}=await q.query(`SELECT h.physical_unit_id,p.allocation_id,a.market_id,o.id AS order_id,o.simulation_scope
      FROM international_shipment_hub_units h
      LEFT JOIN hub_box_effective_placements p ON p.box_unit_id=h.physical_unit_id
      LEFT JOIN hub_purchase_allocations a ON a.id=p.allocation_id LEFT JOIN orders o ON o.id=a.order_id
      WHERE h.shipment_id=$1`,[s.id]);
  if (!rows.length || rows.some(r=>!r.order_id || r.market_id!==m.id || r.simulation_scope!==scope))
    fail(403,'E2E_SHIPMENT_SCOPE_DENIED');
  return s;
}
function parentFrom(r) {
  return {user_id:r.operator_id,jti:r.parent_jti,auth_time:Number(r.parent_auth_time),exp:sec(r.parent_expires_at),scoped:false,revoked:false};
}
function grantForPolicy(g,grantor) {
  return {...g,issued_at:sec(g.issued_at),expires_at:sec(g.expires_at),grantor_role:grantor?.role};
}
function configuredActor(env,marketCode,role) {
  try {
    const mapping=JSON.parse(env.E2E_RECETTE_FIXTURE_ACTORS||'{}');
    const id=mapping?.[marketCode]?.[role];
    return validId(id)?id:null;
  } catch { return null; }
}
async function context(user,auth) {
  assertEnabled();
  const parent=session(user,auth);
  return serial(async q=>{
    const u=await liveSession(q,parent);
    if (!['admin','market_operator'].includes(u.role)) fail(403,'E2E_OPERATOR_DENIED');
    const {rows:markets}=await q.query(`SELECT DISTINCT m.code FROM markets m
      WHERE m.is_active=TRUE AND m.lifecycle_status='ACTIVE' AND ($1='admin' OR EXISTS (
        SELECT 1 FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id
        WHERE am.user_id=$2 AND a.market_id=m.id AND am.status='ACTIVE' AND am.is_operating_lead=TRUE AND am.revoked_at IS NULL
          AND (am.effective_until IS NULL OR am.effective_until>clock_timestamp()) AND a.status='ACTIVE'
          AND a.effective_from<=clock_timestamp() AND (a.effective_until IS NULL OR a.effective_until>clock_timestamp()))) ORDER BY m.code`,[u.role,u.id]);
    const {rows:requests}=await q.query(`SELECT r.id,r.operator_id,r.operator_role,r.simulation_scope,r.reason,r.requested_at,
      m.code AS market,s.reference AS shipment,r.grant_id,g.expires_at,g.revoked_at,
      (r.operator_id=$1 AND r.parent_jti=$2) AS own_session
      FROM e2e_recette_requests r JOIN markets m ON m.id=r.market_id JOIN international_shipments s ON s.id=r.shipment_id
      LEFT JOIN e2e_recette_grants g ON g.id=r.grant_id
      WHERE (r.operator_id=$1 AND r.parent_jti=$2) OR ($3='admin' AND ((r.grant_id IS NULL
        AND r.requested_at>clock_timestamp()-interval '15 minutes') OR (g.revoked_at IS NULL AND g.expires_at>clock_timestamp())))
      ORDER BY r.requested_at DESC LIMIT 100`,[u.id,parent.jti,u.role]);
    return {role:u.role,markets:markets.map(m=>m.code),requests};
  });
}
async function requestGrant(user,auth,b) {
  if (!exact(b,['market','shipment','simulation_scope','reason']) || !/^[A-Z]{2}$/.test(b.market) ||
      !text(b.shipment,3,96) || !/^[A-Z][A-Z0-9-]{1,31}$/.test(b.simulation_scope) ||
      !text(b.reason,3,500)) fail(400,'E2E_REQUEST_INVALID');
  const parent=session(user,auth);
  return serial(async q=>{
    const u=await liveSession(q,parent),m=await marketRow(q,b.market),membership=await lead(q,u,m);
    const s=await scopedShipment(q,m,b.shipment.trim(),b.simulation_scope);
    const {rows:[r]}=await q.query(`INSERT INTO e2e_recette_requests(operator_id,operator_role,membership_id,market_id,shipment_id,
      parent_jti,parent_auth_time,parent_expires_at,simulation_scope,reason)
      VALUES($1,$2,$3,$4,$5,$6,$7,to_timestamp($8),$9,$10) RETURNING id`,
      [u.id,u.role,membership?.id||null,m.id,s.id,parent.jti,parent.auth_time,parent.exp,b.simulation_scope,b.reason.trim()]);
    return r;
  });
}
async function approve(user,auth,id) {
  if (!validId(id)) fail(400,'E2E_REQUEST_INVALID');
  const parent=session(user,auth);
  return serial(async q=>{
    const admin=await liveSession(q,parent);
    if (admin.role!=='admin') fail(403,'E2E_GRANTOR_DENIED');
    const {rows:[r]}=await q.query(`SELECT * FROM e2e_recette_requests WHERE id=$1 AND grant_id IS NULL
      AND requested_at>clock_timestamp()-interval '15 minutes' FOR UPDATE`,[id]);
    if (!r) fail(404,'E2E_REQUEST_NOT_PENDING');
    const targetParent=parentFrom(r),u=await liveSession(q,targetParent),m=await marketRow(q,r.market_id,true),membership=await lead(q,u,m);
    if (u.role!==r.operator_role || (membership?.id||null)!==r.membership_id) fail(403,'E2E_OPERATOR_CHANGED');
    await scopedShipment(q,m,r.shipment_id,r.simulation_scope,true);
    const clock=now(),expires=Math.min(targetParent.exp,clock+MAX_SECONDS);
    if (expires<=clock) fail(403,'E2E_SESSION_REVOKED');
    const {rows:[g]}=await q.query(`INSERT INTO e2e_recette_grants(operator_id,operator_role,granted_by,market_id,membership_id,parent_jti,
      simulation_scope,reason,issued_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9),to_timestamp($10)) RETURNING *`,
      [u.id,u.role,admin.id,m.id,membership?.id||null,targetParent.jti,r.simulation_scope,r.reason,clock,expires]);
    if (!eligible({operator:u,grant:grantForPolicy(g,admin),parent:targetParent,market:m,membership,now:clock})) fail(403,'E2E_GRANT_DENIED');
    await q.query('UPDATE e2e_recette_requests SET grant_id=$2 WHERE id=$1',[id,g.id]);
    return {id:g.id,expires_at:g.expires_at};
  });
}
async function revoke(user,auth,id) {
  if (!validId(id)) fail(400,'E2E_GRANT_INVALID');
  const parent=session(user,auth);
  return serial(async q=>{
    const u=await liveSession(q,parent);
    const {rows:[g]}=await q.query('SELECT * FROM e2e_recette_grants WHERE id=$1 FOR UPDATE',[id]);
    if (!g || (u.role!=='admin' && g.operator_id!==u.id)) fail(404,'E2E_GRANT_NOT_FOUND');
    if (!g.revoked_at) await q.query("UPDATE e2e_recette_grants SET revoked_at=clock_timestamp(),revoked_by=$2,revocation_reason='Fin de recette' WHERE id=$1",[id,u.id]);
    return {revoked:true};
  });
}
function validateAction(b) {
  if (!b || !Object.hasOwn(ACTIONS,b.action) || !validId(b.grant_id) ||
      b.confirmed!==true || !text(b.proof_ref,3,240)) fail(400,'E2E_ACTION_INVALID');
  const scan=/^[A-Z_]+$/.test(b.action);
  const keys=['grant_id','action','proof_ref','confirmed',...(scan?['code']:[]),
    ...(b.action==='handed_over'?['forwarder_name','transport_mode']:[]),
    ...(['CARRIER_DEPARTED','in_transit'].includes(b.action)?['container_sealed']:[])];
  if (!exact(b,keys) || (scan&&!text(b.code,1,128)) ||
    (b.action==='handed_over'&&(!text(b.forwarder_name,2,180)||!['air','sea'].includes(b.transport_mode))) ||
    (keys.includes('container_sealed')&&typeof b.container_sealed!=='boolean')) fail(400,'E2E_ACTION_INVALID');
  return {scan,role:ACTIONS[b.action]};
}
async function act(user,auth,b) {
  const {scan,role}=validateAction(b),parent=session(user,auth);
  return serial(async q=>{
    const u=await liveSession(q,parent);
    const {rows:[g]}=await q.query('SELECT * FROM e2e_recette_grants WHERE id=$1 FOR UPDATE',[b.grant_id]);
    if (!g || g.operator_id!==u.id || g.parent_jti!==parent.jti || g.operator_role!==u.role) fail(403,'E2E_GRANT_DENIED');
    const grantor=await userRow(q,g.granted_by),m=await marketRow(q,g.market_id,true),membership=await lead(q,u,m);
    if (grantor?.account_activation_required!==false || (membership?.id||null)!==g.membership_id ||
      !eligible({operator:u,grant:grantForPolicy(g,grantor),parent,market:m,membership})) fail(403,'E2E_GRANT_DENIED');
    const {rows:[r]}=await q.query('SELECT * FROM e2e_recette_requests WHERE grant_id=$1 FOR SHARE',[g.id]);
    if (!r || r.operator_id!==u.id || r.parent_jti!==parent.jti || r.market_id!==m.id || r.simulation_scope!==g.simulation_scope) fail(403,'E2E_REQUEST_DENIED');
    const s=await scopedShipment(q,m,r.shipment_id,g.simulation_scope,true);
    const actorId=configuredActor(process.env,m.code,role),actor=actorId?await userRow(q,actorId):null;
    if (!actor || actor.role!==role || actor.account_activation_required!==false || actor.id===u.id)
      fail(403,'E2E_FIXTURE_ACTOR_REQUIRED');
    // These are pre-approved fixture identities, not generic tokens or sessions.
    // Reuse the canonical transaction and commit the audit with the domain result.
    const tx={withTransaction:work=>work(q)};
    const result=scan?await custody.confirmBoxScan(m,actor,s.reference,{
      event_type:b.action,qr_code:b.code,proof_ref:b.proof_ref,confirmed:true,container_sealed:b.container_sealed},tx):
      await journey.transition(m,actor,s.reference,{to_stage:b.action,proof_ref:b.proof_ref,
        forwarder_name:b.forwarder_name,transport_mode:b.transport_mode,container_sealed:b.container_sealed},tx);
    await q.query(`INSERT INTO e2e_recette_action_audit(grant_id,operator_id,actor_id,actor_role,shipment_id,action,result)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,[g.id,u.id,actor.id,role,s.id,b.action,JSON.stringify(result)]);
    return result;
  });
}
module.exports={context,requestGrant,approve,revoke,act,validateAction,configuredActor,ACTIONS};
