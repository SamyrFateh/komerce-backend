/**
 * @komerce-arch
 * @role          scan-terminal-scoped-auth
 * @domain        auth
 * @layer         middleware
 * @criticality   high
 * @inputs        canonical staff session for pairing, scanner Bearer for execution
 * @outputs       restricted terminal actor, never a canonical session
 * @depends       db, jsonwebtoken, crypto, utils/credential-session-guard, utils/auth-token-policy, services/scanner-token-revocation-service
 * @db-read       users, revoked_tokens
 * @db-write      none
 * @db-write-via:scanner-token-revocation-service revoked_tokens
 * @doctrine      scoped_tokens_never_upgrade, current_staff_role_and_relay_binding, no_credential_in_url
 * @impact-areas  auth, logistics
 * @version       2026-12
 */
'use strict';
const jwt = require('jsonwebtoken');
const {randomUUID} = require('crypto');
const db = require('../db');
const {revokeScannerToken}=require('../services/scanner-token-revocation-service');
const {sessionPredatesCredentials} = require('../utils/credential-session-guard');

const ROLES = Object.freeze(['agent_hub','agent_transitaire','agent_relais','admin']);
const TOKEN_USE = 'scan-terminal';
const SCOPE = 'scan:terminal';
const AUDIENCE = 'komerce-scan-terminal';
const ISSUER = 'komerce';
const MAX_SECONDS = 8 * 60 * 60;
// Opt-in server-side only; read-only tokens never gain business write rights.
const writesEnabled = () => process.env.SCAN_TERMINAL_WRITES === '1';
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const now = () => Math.floor(Date.now()/1000);
const validId = v => typeof v==='string' && UUID.test(v);
const deny = (res,status,code) => res.status(status).json({code});
const options = () => ({algorithms:['HS256'],audience:AUDIENCE,issuer:ISSUER});

function validActor(user) {
  return validId(user?.id) && ROLES.includes(user.role)
    && (user.role !== 'agent_relais' || validId(user.relais_id))
    && user.account_activation_required !== true;
}
function mintTerminal(user,parent,clock=now()) {
  if(!validActor(user)||parent?.scoped!==false||!validId(parent.jti)
    ||!Number.isSafeInteger(parent.authTime)||parent.authTime<=0||parent.authTime>clock
    ||!Number.isSafeInteger(parent.exp)||parent.exp<=clock
    ||sessionPredatesCredentials(parent.authTime,user.credentials_changed_at)) return null;
  const exp=Math.min(parent.exp,clock+MAX_SECONDS);
  const claims={id:user.id,role:user.role,relais_id:user.role==='agent_relais'?user.relais_id:null,
    token_use:TOKEN_USE,scope:SCOPE,mode:user.role!=='admin'&&writesEnabled()?'operational':'read_only',jti:randomUUID(),parent_jti:parent.jti,
    auth_time:parent.authTime,iat:clock,exp};
  const token=jwt.sign(claims,process.env.JWT_SECRET,{algorithm:'HS256',audience:AUDIENCE,issuer:ISSUER});
  return {token,expires_at:new Date(exp*1000).toISOString(),role:user.role,mode:claims.mode};
}
function validClaims(c,clock=now()) {
  return c?.token_use===TOKEN_USE&&c.scope===SCOPE&&c.aud===AUDIENCE&&c.iss===ISSUER
    &&['read_only','operational'].includes(c.mode)&&validId(c.id)&&validId(c.jti)&&validId(c.parent_jti)&&c.jti!==c.parent_jti
    &&ROLES.includes(c.role)&&(c.role!=='admin'||c.mode==='read_only')&&(c.role==='agent_relais'?validId(c.relais_id):c.relais_id===null)
    &&Number.isSafeInteger(c.auth_time)&&c.auth_time>0
    &&Number.isSafeInteger(c.iat)&&c.iat>=c.auth_time&&c.iat<=clock
    &&Number.isSafeInteger(c.exp)&&c.exp>clock&&c.exp-c.iat<=MAX_SECONDS;
}
function sameActor(user,c) {
  return validActor(user)&&user.id===c.id&&user.role===c.role
    &&(c.role!=='agent_relais'||user.relais_id===c.relais_id)
    &&!sessionPredatesCredentials(c.auth_time,user.credentials_changed_at);
}
async function authenticateTerminal(req,res,next) {
  // Do not read the ordinary auth cookie. Only an explicit scanner Bearer
  // is accepted here; ordinary session tokens fail both audience and scope.
  const header=req.headers?.authorization;
  if(typeof header!=='string'||!header.startsWith('Bearer ')||header.length>4096) return deny(res,401,'SCAN_TERMINAL_TOKEN_REQUIRED');
  let c;
  try { c=jwt.verify(header.slice(7),process.env.JWT_SECRET,options()); }
  catch { return deny(res,401,'SCAN_TERMINAL_TOKEN_INVALID'); }
  if(!validClaims(c))return deny(res,401,'SCAN_TERMINAL_TOKEN_INVALID');
  try {
    const {rows:revoked}=await db.query('SELECT 1 FROM revoked_tokens WHERE jti IN ($1,$2) LIMIT 1',[c.jti,c.parent_jti]);
    if(revoked.length)return deny(res,401,'SCAN_TERMINAL_REVOKED');
    const {rows:[user]}=await db.query(
      'SELECT id,role,relais_id,account_activation_required,credentials_changed_at FROM users WHERE id=$1',[c.id]);
    if(!sameActor(user,c))return deny(res,403,'SCAN_TERMINAL_ACTOR_CHANGED');
    // Kept distinct from req.auth: scoped credentials never become sessions.
    req.scanTerminal={actor:user,jti:c.jti,expires:c.exp,mode:user.role!=='admin'&&c.mode==='operational'&&writesEnabled()?'operational':'read_only'};
    return next();
  } catch(err){return next(err);}
}
async function revokeTerminal(req,res,next) {
  try {
    await revokeScannerToken(db,{jti:req.scanTerminal.jti,expires:req.scanTerminal.expires});
    return res.status(204).end();
  } catch(err){return next(err);}
}
module.exports={ROLES,mintTerminal,validClaims,sameActor,authenticateTerminal,revokeTerminal};
