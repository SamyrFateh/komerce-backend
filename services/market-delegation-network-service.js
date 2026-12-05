/**
 * @komerce-arch
 * @role          market-delegation-network-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated market operator, market code, relais payload
 * @outputs       relais read model, auditable network mutations
 * @depends       services/market-delegation-service.js, services/relais-mutation-service.js, services/user-mutation-service.js, services/credential-action-store.js
 * @used-by       routes/market-delegation-network.js
 * @db-read       assignment_capability_ceiling, assignment_memberships, membership_capabilities, users, markets, market_operating_assignments, relais, dashboard_global_access_grants, market_delegation_audit
 * @db-write      none
 * @db-write-via:relais-mutation-service relais
 * @db-write-via:user-mutation-service users
 * @db-write-via:market-delegation-service market_delegation_audit, assignment_memberships, membership_capabilities
 * @db-write-via:credential-action-store credential_action_tokens
 * @db-txn        caller-owned
 * @doctrine      network_authority_is_capability_based, client_market_id_never_authority, writer_not_owner_boundary
 * @impact-areas  market, delegation, logistics, network
 * @version       2026-09
 */
'use strict';

const {
  resolveActiveAssignmentByMarketCode,
  resolveAuthorization,
  audit,
  addMembership,
  assertGrantAllowed,
} = require('./market-delegation-service');

const relaisMutation = require('./relais-mutation-service');
const userMutation = require('./user-mutation-service');
const { createActionToken } = require('./credential-action-store');
const { createHash, randomBytes } = require('node:crypto');
const { normalizePhone } = require('../utils/phone');

function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') {
    throw new TypeError('market-delegation-network-service: executor.query requis');
  }
  return executor;
}

async function listRelais(executor, { marketId }) {
  return relaisMutation.listRelais(requireExecutor(executor), { marketId });
}

// Network commands already own the transaction and resolve the actor's market.
// Relay codes belong to logistics, not to the optional commercial wave feature.
async function withActiveRelayCode(db, marketId, relais) {
  if (relais.is_active !== true || relais.short_code) return relais;
  const short_code = await relaisMutation.ensureRelaisShortCode(db, { marketId, relaisId: relais.id });
  return { ...relais, short_code };
}

async function createRelais(executor, {
  marketCode, actorUserId, correlationId = null,
  name, agentName, phone, address, zone, hours, island, islandCode, latitude, longitude, photoUrl,
}) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: 'network.create' });

  // La validation des champs et l'écriture SQL appartiennent à logistics,
  // lifecycle owner de la table relais — market-delegation ne fait jamais de
  // SQL direct sur une table qu'il ne possède pas (doctrine writer_not_owner_boundary).
  const created = await relaisMutation.createRelais(db, {
    marketId: authz.market_id, marketCode: authz.market_code, name, agentName, phone, address, zone, hours, island, islandCode, latitude, longitude, photoUrl,
  });

  const relais = await withActiveRelayCode(db, authz.market_id, created);
  await audit(db, {
    actorUserId, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: 'network.create', action: 'NETWORK_RELAIS_CREATED',
    after: relais, correlationId,
  });

  return relais;
}

async function updateRelais(executor, { marketCode, relaisId, actorUserId, correlationId = null, patch = {} }) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: 'network.update' });

  const { before, after: updated } = await relaisMutation.updateRelais(db, { marketId: authz.market_id, marketCode: authz.market_code, relaisId, patch });
  const after = await withActiveRelayCode(db, authz.market_id, updated);

  await audit(db, {
    actorUserId, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: 'network.update', action: 'NETWORK_RELAIS_UPDATED',
    before, after, correlationId,
  });

  return after;
}

async function setRelaisActive(executor, { marketCode, relaisId, actorUserId, active, correlationId = null }) {
  const db = requireExecutor(executor);
  const capability = active ? 'network.update' : 'network.suspend';
  const authz = await resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: capability });

  const { before, after: updated, changed } = await relaisMutation.setRelaisActive(db, { marketId: authz.market_id, relaisId, active });
  const after = await withActiveRelayCode(db, authz.market_id, updated);
  const codeAssigned = !updated.short_code && !!after.short_code;
  if (!changed && !codeAssigned) return after; // idempotent, pas de bruit d'audit

  await audit(db, {
    actorUserId, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability, action: !changed && codeAssigned ? 'NETWORK_RELAIS_UPDATED' : active ? 'NETWORK_RELAIS_ACTIVATED' : 'NETWORK_RELAIS_SUSPENDED',
    before, after, correlationId,
  });

  return after;
}

// Capacités de membership relais existantes (pas de nouvelle capacité) : un agent appartient au marché
// s'il a une membership ACTIVE sur l'assignment du marché avec réception ou remise de colis.
const RELAY_MEMBER_CAPABILITIES = ['execution.parcel.receive', 'execution.parcel.collect'];

// admin : autorité centrale (pas de membership requise) ; sinon responsable pays via capability network.* sur son marché.
async function authorizeNetwork(db, { marketCode, actorUserId, actorRole, capability }) {
  if (actorRole === 'admin') {
    const a = await resolveActiveAssignmentByMarketCode(db, marketCode);
    return { ...a, membership_id: null, capabilities: ['network.read','network.create','network.update','network.suspend'] };
  }
  return resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: capability });
}

const INVITE_CAPABILITIES=Object.freeze(['execution.parcel.receive','execution.parcel.collect']);
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function invitationError(code,message,status=403){return Object.assign(Error(message),{code,status});}
// Only the existing market grantor and an explicitly authorized admin can provision
// the fixed logistics identity. No caller-supplied role, capability or market ID.
async function relayAgentAuthority(db,{marketCode,actorUserId,actorRole,expectedAssignment,lock=false}){
  if(!['admin','market_operator'].includes(actorRole))throw invitationError('RELAY_INVITE_ROLE','Création réservée à l’Admin et au responsable marché.');
  const scope=await resolveActiveAssignmentByMarketCode(db,marketCode);
  if(scope.lifecycle_status!=='ACTIVE'||(expectedAssignment!==undefined&&scope.assignment_id!==expectedAssignment))
    throw invitationError('RELAY_INVITE_ASSIGNMENT','Marché ou mandat actif modifié.',409);
  if(lock){
    const {rows:[locked]}=await db.query("SELECT a.id FROM market_operating_assignments a JOIN markets m ON m.id=a.market_id WHERE a.id=$1 AND a.market_id=$2 AND a.status='ACTIVE' AND m.lifecycle_status='ACTIVE' FOR UPDATE OF a,m",[scope.assignment_id,scope.market_id]);
    if(!locked)throw invitationError('RELAY_INVITE_ASSIGNMENT','Mandat modifié.',409);
  }
  if(lock)await db.query('SELECT capability FROM assignment_capability_ceiling WHERE assignment_id=$1 AND revoked_at IS NULL FOR SHARE',[scope.assignment_id]);
  let membershipId=null;
  if(actorRole==='admin'){
    const {rows:[grant]}=await db.query('SELECT 1 FROM dashboard_global_access_grants WHERE user_id=$1 AND revoked_at IS NULL'+(lock?' FOR SHARE':''),[actorUserId]);
    if(!grant)throw invitationError('RELAY_INVITE_GLOBAL_REQUIRED','Autorité centrale explicite requise.');
  }else{
    let auth=await resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:'network.update'});
    if(lock){
      const {rows:[member]}=await db.query("SELECT id FROM assignment_memberships WHERE id=$1 AND user_id=$2 AND assignment_id=$3 AND status='ACTIVE' FOR UPDATE",[auth.membership_id,actorUserId,scope.assignment_id]);
      if(!member)throw invitationError('RELAY_INVITE_ASSIGNMENT','Membership modifiée.',409);
      // Lock the grants already held; a concurrent revocation must wait.
      await db.query('SELECT capability FROM membership_capabilities WHERE membership_id=$1 AND revoked_at IS NULL FOR SHARE',[auth.membership_id]);
      auth=await resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:'network.update'});
    }
    const grantor=await resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:'team.grant'});
    if(auth.assignment_id!==scope.assignment_id||grantor.membership_id!==auth.membership_id||grantor.assignment_id!==scope.assignment_id)
      throw invitationError('RELAY_INVITE_ASSIGNMENT','Affectation modifiée.',409);
    membershipId=auth.membership_id;
  }
  try{await assertGrantAllowed(db,{assignmentId:scope.assignment_id,capabilities:INVITE_CAPABILITIES,actorUserId,actorIsCentral:actorRole==='admin'});}
  catch(e){if(String(e.code||'').startsWith('MARKET_DELEGATION_'))throw invitationError('RELAY_INVITE_CAPABILITIES','Capacités opérationnelles hors plafond ou non délégables.');throw e;}
  return {...scope,membership_id:membershipId};
}
async function canInviteRelayAgent(db,args){
  try{await relayAgentAuthority(db,args);return true;}catch(e){if([400,403,404,409].includes(e.status))return false;throw e;}
}
// Read only: a committed invitation audit proves identity creation, not email delivery.
// Absence is never a terminal refusal (the request may still be in flight).
async function readRelayInvitationRecovery(executor,{marketCode,relaisId,actorUserId,actorRole,expectedActor,expectedAssignment,correlationId}){
  const db=requireExecutor(executor);
  if(expectedActor!==actorUserId||![relaisId,expectedAssignment,correlationId].every(v=>typeof v==='string'&&UUID.test(v)))
    throw invitationError('RELAY_INVITE_PREPARATION','Préparation de reprise invalide.',400);
  const scope=await relayAgentAuthority(db,{marketCode,actorUserId,actorRole,expectedAssignment});
  const {rows}=await db.query("SELECT payload_after FROM market_delegation_audit WHERE action='NETWORK_RELAIS_AGENT_INVITED' AND actor_user_id=$1 AND market_id=$2 AND assignment_id=$3 AND correlation_id=$4",[actorUserId,scope.market_id,scope.assignment_id,correlationId]);
  if(!rows.length)return {market:{code:scope.market_code},assignment_id:scope.assignment_id,invitation_recovery:null};
  const fact=rows[0].payload_after;
  if(rows.length!==1||!fact||fact.relais_id!==relaisId||fact.assignment_id!==scope.assignment_id||fact.correlation_id!==correlationId||fact.role!=='agent_relais'||![fact.user_id,fact.membership_id].every(v=>typeof v==='string'&&UUID.test(v)))
    throw invitationError('RELAY_INVITE_CONFLICT','Preuve de reprise divergente.',409);
  return {market:{code:scope.market_code},assignment_id:scope.assignment_id,invitation_recovery:{state:'COMMITTED',actor_id:actorUserId,correlation_id:correlationId,assignment_id:scope.assignment_id,relais_id:relaisId,user_id:fact.user_id,membership_id:fact.membership_id,role:'agent_relais',invitation_sent:null}};
}
async function inviteRelayAgent(executor,{marketCode,relaisId,actorUserId,actorRole,expectedActor,expectedAssignment,correlationId,body}){
  const db=requireExecutor(executor);
  if(expectedActor!==actorUserId||!UUID.test(String(expectedAssignment||''))||!UUID.test(String(correlationId||''))||!UUID.test(String(relaisId||'')))
    throw invitationError('RELAY_INVITE_PREPARATION','Acteur, mandat, relais et référence de préparation requis.',400);
  if(!body||Object.keys(body).some(k=>!['full_name','email','phone'].includes(k))||typeof body.full_name!=='string'||typeof body.email!=='string'||(body.phone!=null&&typeof body.phone!=='string'))
    throw invitationError('RELAY_INVITE_INPUT','Identité professionnelle uniquement.',400);
  const name=body.full_name.trim(),email=body.email.trim().toLowerCase(),rawPhone=body.phone?.trim()||null,phone=rawPhone?normalizePhone(rawPhone):null;
  if(!name||name.length>200||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||(rawPhone&&!phone))
    throw invitationError('RELAY_INVITE_INPUT','Nom, email et téléphone valides requis.',400);
  const auth=await relayAgentAuthority(db,{marketCode,actorUserId,actorRole,expectedAssignment,lock:true});
  // Scope is derived from server. Same key is serialized by the assignment lock;
  // the audit is committed with the identity, membership and activation token.
  const digest=createHash('sha256').update(JSON.stringify([name,email,phone,relaisId])).digest('hex');
  const {rows:prior}=await db.query("SELECT payload_after FROM market_delegation_audit WHERE action='NETWORK_RELAIS_AGENT_INVITED' AND actor_user_id=$1 AND assignment_id=$2 AND correlation_id=$3",[actorUserId,auth.assignment_id,correlationId]);
  if(prior.length){
    const fact=prior[0].payload_after;
    if(prior.length!==1||fact?.digest!==digest||fact.relais_id!==relaisId)throw invitationError('RELAY_INVITE_CONFLICT','Référence déjà utilisée pour une autre préparation.',409);
    return {fact:{user_id:fact.user_id,relais_id:fact.relais_id,membership_id:fact.membership_id,assignment_id:auth.assignment_id,role:'agent_relais',correlation_id:correlationId},replayed:true};
  }
  const {rows:[relay]}=await db.query('SELECT id FROM relais WHERE id=$1 AND market_id=$2 AND is_active=TRUE FOR UPDATE',[relaisId,auth.market_id]);
  if(!relay)throw invitationError('NETWORK_RELAIS_NOT_FOUND','Relais introuvable.',404);
  const {rows:existing}=await db.query('SELECT id FROM users WHERE lower(email)=$1 OR ($2::text IS NOT NULL AND (phone=$2 OR whatsapp_phone=$2))',[email,phone]);
  if(existing.length)throw invitationError('RELAY_INVITE_DUPLICATE','Identité déjà existante. Utilisez le rattachement autorisé.',409);
  const passwordHash=await require('bcryptjs').hash(randomBytes(32).toString('hex'),12);
  const {rows:[user]}=await userMutation.createAdminUser(db,{fullName:name,email,phone,role:'agent_relais',currencyPref:auth.currency,passwordHash});
  const membership=await addMembership(db,{assignmentId:auth.assignment_id,userId:user.id,actorUserId,actorIsCentral:actorRole==='admin',capabilities:INVITE_CAPABILITIES,correlationId});
  const assigned=await userMutation.assignAgentRelais(db,{userId:user.id,relaisId});
  if(assigned.status!=='assigned')throw invitationError('AGENT_ASSIGN_REFUSED','Rattachement refusé.',409);
  await userMutation.markUserPendingActivation(db,user.id);
  const {token}=await createActionToken(db,{userId:user.id,purpose:'account_activation'});
  const fact={user_id:user.id,relais_id:relaisId,membership_id:membership.id,assignment_id:auth.assignment_id,role:'agent_relais',correlation_id:correlationId};
  await audit(db,{actorUserId,marketId:auth.market_id,assignmentId:auth.assignment_id,membershipId:auth.membership_id,capability:'network.update',action:'NETWORK_RELAIS_AGENT_INVITED',after:{...fact,digest,capabilities:INVITE_CAPABILITIES},correlationId});
  return {fact,token,email,replayed:false};
}

async function listRelaisAgents(executor, { marketCode, actorUserId, actorRole }) {
  const db = requireExecutor(executor);
  const authz = await authorizeNetwork(db, { marketCode, actorUserId, actorRole, capability: 'network.read' });
  const { rows } = await db.query(
    `SELECT DISTINCT u.id, u.full_name, u.email, u.relais_id
       FROM users u
       JOIN assignment_memberships am ON am.user_id = u.id AND am.assignment_id = $1::uuid AND am.status = 'ACTIVE'
       JOIN membership_capabilities mc ON mc.membership_id = am.id AND mc.revoked_at IS NULL AND mc.capability = ANY($2::text[])
      WHERE u.role = 'agent_relais'
      ORDER BY u.full_name`,
    [authz.assignment_id, RELAY_MEMBER_CAPABILITIES]
  );
  return rows;
}

async function assignAgentToRelais(executor, { marketCode, relaisId, userId, actorUserId, actorRole, correlationId = null }) {
  const db = requireExecutor(executor);
  const authz = await authorizeNetwork(db, { marketCode, actorUserId, actorRole, capability: 'network.update' });
  // 404 si le relais est d'un autre marché (jamais de fuite cross-market).
  const relais = await relaisMutation.getOwnedRelais(db, { marketId: authz.market_id, relaisId });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(userId || ''))) {
    const error = new Error('user_id invalide.');
    error.code = 'AGENT_ID_INVALID';
    error.status = 400;
    throw error;
  }
  const { rows: [agent] } = await db.query(
    `SELECT u.id, u.relais_id
       FROM users u
       JOIN assignment_memberships am ON am.user_id = u.id AND am.assignment_id = $2::uuid AND am.status = 'ACTIVE'
       JOIN membership_capabilities mc ON mc.membership_id = am.id AND mc.revoked_at IS NULL AND mc.capability = ANY($3::text[])
      WHERE u.id = $1::uuid AND u.role = 'agent_relais'
      LIMIT 1`,
    [userId, authz.assignment_id, RELAY_MEMBER_CAPABILITIES]
  );
  if (!agent) {
    const error = new Error('Cet agent relais n’appartient pas à ce marché.');
    error.code = 'AGENT_MARKET_MISMATCH';
    error.status = 403;
    throw error;
  }
  const res = await userMutation.assignAgentRelais(db, { userId, relaisId: relais.id });
  if (!['assigned', 'already'].includes(res.status)) {
    const error = new Error('Rattachement refusé : relais inactif ou agent invalide.');
    error.code = 'AGENT_ASSIGN_REFUSED';
    error.status = 409;
    throw error;
  }
  if (res.status === 'assigned') {
    await audit(db, {
      actorUserId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
      capability: 'network.update', action: 'NETWORK_RELAIS_AGENT_ASSIGNED',
      before: { user_id: userId, relais_id: agent.relais_id }, after: { user_id: userId, relais_id: relais.id }, correlationId,
    });
  }
  return { status: res.status, user_id: userId, relais_id: relais.id };
}

module.exports = {
  authorizeNetwork,
  listRelaisAgents,
  assignAgentToRelais,
  inviteRelayAgent,
  canInviteRelayAgent,
  readRelayInvitationRecovery,
  resolveActiveAssignmentByMarketCode,
  resolveAuthorization,
  listRelais,
  createRelais,
  updateRelais,
  setRelaisActive,
};
