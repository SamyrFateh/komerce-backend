/**
 * @komerce-arch
 * @role          delegated-relay-agent-provisioning
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated market operator, server-resolved market, owned relay, professional identity
 * @outputs       pending activation relay agent, internal one-time credential token
 * @depends       services/market-delegation-service.js, services/relais-mutation-service.js, services/user-mutation-service.js, services/credential-action-store.js
 * @db-read       users
 * @db-write      none
 * @db-write-via:user-mutation-service users
 * @db-write-via:market-delegation-service assignment_memberships, membership_capabilities, market_delegation_audit
 * @db-write-via:credential-action-store credential_action_tokens
 * @db-txn        caller-owned
 * @doctrine      exact_capability_no_global_role_mutation, identity_unique, email_after_commit
 * @impact-areas  market, logistics, auth-identity
 * @version       2026-12
 */
'use strict';
const bcrypt=require('bcryptjs');
const {randomBytes}=require('node:crypto');
const delegation=require('./market-delegation-service');
const relais=require('./relais-mutation-service');
const users=require('./user-mutation-service');
const credentials=require('./credential-action-store');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// No money-bearing, network-management, team-management, cross-market or Hub grants.
const RELAY_CAPABILITIES=Object.freeze(['execution.parcel.receive','execution.parcel.collect']);
function fail(code,message,status=403){throw delegation.delegationError(code,message,status);}
async function provisionRelayAgent(db,{marketCode,relaisId,actorUserId,actorRole,identity,correlationId=null}){
 if(actorRole!=='market_operator'||!actorUserId)fail('RELAY_AGENT_PROVISION_DENIED','Création déléguée réservée au responsable habilité.');
 if(!UUID.test(String(relaisId||'')))fail('NETWORK_RELAIS_NOT_FOUND','Relais introuvable.',404);
 if(!identity||typeof identity!=='object'||Array.isArray(identity)||Object.keys(identity).some(k=>!['full_name','email'].includes(k)))fail('RELAY_AGENT_IDENTITY_INVALID','Seuls le nom et l’email sont acceptés.',400);
 const fullName=typeof identity.full_name==='string'?identity.full_name.trim():'';
 const email=typeof identity.email==='string'?identity.email.trim().toLowerCase():'';
 if(!fullName||fullName.length>200||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail('RELAY_AGENT_IDENTITY_INVALID','Nom et email valides requis.',400);
 // Three existing exact capabilities, including their active ceilings.
 const authz=await delegation.resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:'network.update'});
 for(const cap of ['team.invite','team.grant']){
   const other=await delegation.resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:cap});
   if(other.assignment_id!==authz.assignment_id||other.membership_id!==authz.membership_id)fail('RELAY_AGENT_SCOPE_CHANGED','Le périmètre a changé.');
 }
 const target=await relais.getOwnedRelais(db,{marketId:authz.market_id,relaisId});
 if(target.is_active!==true)fail('RELAY_AGENT_RELAIS_INACTIVE','Relais inactif.',409);
 try{
  await delegation.assertGrantAllowed(db,{assignmentId:authz.assignment_id,capabilities:RELAY_CAPABILITIES,actorUserId,actorIsCentral:false});
 }catch(error){
  if(['MARKET_DELEGATION_CAPABILITY_ABOVE_CEILING','MARKET_DELEGATION_GRANTOR_MEMBERSHIP_REQUIRED','MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR'].includes(error.code))fail('RELAY_AGENT_GRANT_DENIED','Délégation des capacités terrain refusée.');
  throw error;
 }
 // Never convert, attach or reset a pre-existing identity.
 const {rows:existing}=await db.query('SELECT id FROM users WHERE lower(email)=$1 LIMIT 1',[email]);
 if(existing.length)fail('RELAY_AGENT_IDENTITY_EXISTS','Une identité existe déjà.',409);
 const passwordHash=await bcrypt.hash(randomBytes(32).toString('hex'),12);
 let user;
 try{
  const result=await users.createAdminUser(db,{fullName,email,role:'agent_relais',currencyPref:authz.currency,passwordHash});
  user=result.rows[0];
 }catch(error){if(error.code==='23505')fail('RELAY_AGENT_IDENTITY_EXISTS','Une identité existe déjà.',409);throw error;}
 await users.markUserPendingActivation(db,user.id);
 const membership=await delegation.addMembership(db,{assignmentId:authz.assignment_id,userId:user.id,actorUserId,capabilities:RELAY_CAPABILITIES,actorIsCentral:false,correlationId});
 const binding=await users.assignAgentRelais(db,{userId:user.id,relaisId:target.id});
 if(binding.status!=='assigned')fail('RELAY_AGENT_ASSIGN_REFUSED','Rattachement du nouveau compte refusé.',409);
 await delegation.audit(db,{actorUserId,marketId:authz.market_id,assignmentId:authz.assignment_id,membershipId:authz.membership_id,capability:'team.invite',action:'NETWORK_RELAY_AGENT_PROVISIONED',after:{user_id:user.id,relais_id:target.id,membership_id:membership.id,capabilities:RELAY_CAPABILITIES},correlationId});
 const activation=await credentials.createActionToken(db,{userId:user.id,purpose:'account_activation'});
 return {user:{id:user.id,full_name:user.full_name,email:user.email,role:'agent_relais',relais_id:target.id,account_activation_required:true},token:activation.token};
}
module.exports={provisionRelayAgent,RELAY_CAPABILITIES};
