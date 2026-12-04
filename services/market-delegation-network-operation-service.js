/**
 * @komerce-arch
 * @role          market-delegation-network-operation-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated actor, exact market mandate, operation and correlation
 * @outputs       transaction-bound operation proof; minimal historical recovery
 * @depends       services/market-delegation-service.js
 * @used-by       routes/market-delegation-network.js, routes/market-delegation-provider.js
 * @db-read       markets, market_operating_assignments, dashboard_global_access_grants, assignment_memberships, membership_capabilities, assignment_capability_ceiling, market_delegation_audit
 * @db-write      none
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      canonical_writer_preserved, exact_actor_mandate_and_correlation, no_replay_without_proof
 * @impact-areas  market, delegation, network, providers-services
 * @version       2026-12
 */
'use strict';

const {resolveAuthorization,resolveActiveAssignmentByMarketCode,delegationError,audit}=require('./market-delegation-service');
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const operations=Object.freeze({
  relay_create:'network.create',relay_update:'network.update',relay_activate:'network.update',
  relay_suspend:'network.suspend',relay_assign:'network.update',
  provider_create:'provider.manage',provider_update:'provider.manage',provider_activate:'provider.manage',provider_suspend:'provider.manage',
});
const fail=(code,message,status=409)=>{throw delegationError(code,message,status);};

function requestArgs(req,operation,targetId=null,agentId=null){
  return {marketCode:req.params.marketCode,actorUserId:req.user.id,actorRole:req.user.role,
    expectedActor:req.headers['x-delegation-actor'],expectedAssignment:req.headers['x-delegation-assignment'],
    correlationId:req.headers['x-correlation-id'],operation,targetId,agentId};
}

async function prepare(db,args,forWrite){
  const {marketCode,actorUserId,actorRole,expectedActor,expectedAssignment,correlationId,operation,targetId,agentId}=args;
  if(!Object.hasOwn(operations,operation)||expectedActor!==actorUserId||![expectedAssignment,correlationId].every(uuid)||
      (operation.endsWith('_create')?targetId!==null:!uuid(targetId))||
      (operation==='relay_assign'?!uuid(agentId):agentId!==null))
    fail('NETWORK_OPERATION_PREPARATION','Préparation réseau invalide.',400);
  const capability=operations[operation],central=operation==='relay_assign'&&actorRole==='admin';
  // This is the only existing ordinary network writer with a central-role branch.
  // Prepared central calls require the explicit global grant, not the role alone.
  const authority=async()=>{
    if(central){
      const {rows:[grant]}=await db.query('SELECT 1 FROM dashboard_global_access_grants WHERE user_id=$1 AND revoked_at IS NULL FOR SHARE',[actorUserId]);
      if(!grant)fail('NETWORK_OPERATION_GLOBAL_REQUIRED','Autorité centrale explicite requise.',403);
      return {...await resolveActiveAssignmentByMarketCode(db,marketCode),membership_id:null};
    }
    const scope=await resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:capability});
    if(!operation.startsWith('provider_')&&!scope.capabilities.includes('network.read'))
      fail('NETWORK_OPERATION_READ_REQUIRED','Lecture réseau requise.',403);
    return scope;
  };
  const initial=await authority();
  if(initial.assignment_id!==expectedAssignment)fail('NETWORK_OPERATION_SCOPE_CHANGED','Mandat modifié.');
  const {rows:[locked]}=await db.query("SELECT a.id FROM market_operating_assignments a JOIN markets m ON m.id=a.market_id WHERE a.id=$1 AND m.id=$2 AND a.status='ACTIVE' AND m.lifecycle_status=$3 FOR SHARE OF a,m",[initial.assignment_id,initial.market_id,initial.lifecycle_status]);
  if(!locked)fail('NETWORK_OPERATION_SCOPE_CHANGED','Mandat modifié.');
  if(!central){
    const {rows:[member]}=await db.query("SELECT id FROM assignment_memberships WHERE id=$1 AND assignment_id=$2 AND user_id=$3 AND status='ACTIVE' FOR SHARE",[initial.membership_id,initial.assignment_id,actorUserId]);
    if(!member)fail('NETWORK_OPERATION_SCOPE_CHANGED','Affectation modifiée.',403);
    await db.query('SELECT capability FROM membership_capabilities WHERE membership_id=$1 AND revoked_at IS NULL FOR SHARE',[initial.membership_id]);
    await db.query('SELECT capability FROM assignment_capability_ceiling WHERE assignment_id=$1 AND revoked_at IS NULL FOR SHARE',[initial.assignment_id]);
  }
  const scope=await authority();
  if(scope.assignment_id!==expectedAssignment||scope.market_id!==initial.market_id||scope.membership_id!==initial.membership_id)
    fail('NETWORK_OPERATION_SCOPE_CHANGED','Mandat ou affectation modifié.');
  if(forWrite)await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['v43_network_operation:'+actorUserId+':'+correlationId]);
  const {rows}=await db.query("SELECT payload_after FROM market_delegation_audit WHERE action='NETWORK_OPERATION_COMMITTED' AND actor_user_id=$1 AND market_id=$2 AND assignment_id=$3 AND correlation_id=$4",[actorUserId,scope.market_id,scope.assignment_id,correlationId]);
  if(forWrite&&rows.length)fail('NETWORK_OPERATION_ALREADY_COMMITTED','Préparation déjà exécutée. Relire la preuve sans renvoyer.');
  return {scope,actorUserId,correlationId,operation,targetId,agentId,rows};
}

function factFor(p,objectId){
  if(!uuid(objectId)||(p.targetId!==null&&p.targetId!==objectId))fail('NETWORK_OPERATION_FACT_INVALID','Objet divergent.');
  return {state:'COMMITTED',actor_id:p.actorUserId,assignment_id:p.scope.assignment_id,correlation_id:p.correlationId,
    operation:p.operation,target_id:p.targetId,agent_id:p.agentId,object_id:objectId};
}

// Preserve legacy callers and canonical writers. Record completion in the same
// transaction, including valid no-op status/assignment requests. COMMITTED proves
// the request was handled, not necessarily a change or current object state.
async function executeNetworkOperation(db,args,writer){
  if(args.expectedAssignment===undefined)return writer();
  const p=await prepare(db,args,true);
  const result=await writer();
  let objectId;
  if(p.operation==='relay_assign'){
    if(result?.user_id!==p.agentId||result.relais_id!==p.targetId||!['assigned','already'].includes(result.status))
      fail('NETWORK_OPERATION_FACT_INVALID','Rattachement divergent.');
    objectId=result.relais_id;
  }else{
    if(result?.market_id!==p.scope.market_id)fail('NETWORK_OPERATION_FACT_INVALID','Marché du résultat divergent.');
    if((p.operation==='relay_create'||p.operation==='relay_activate')&&result.is_active!==true||
       p.operation==='relay_suspend'&&result.is_active!==false||
       p.operation==='provider_create'&&result.status!=='pending'||
       p.operation==='provider_activate'&&result.status!=='active'||
       p.operation==='provider_suspend'&&result.status!=='suspended')
      fail('NETWORK_OPERATION_FACT_INVALID','État du résultat divergent.');
    objectId=result.id;
  }
  const fact=factFor(p,objectId);
  await audit(db,{actorUserId:p.actorUserId,marketId:p.scope.market_id,assignmentId:p.scope.assignment_id,
    membershipId:p.scope.membership_id,capability:operations[p.operation],action:'NETWORK_OPERATION_COMMITTED',after:fact,correlationId:p.correlationId});
  return result;
}

async function readNetworkOperation(db,args){
  const p=await prepare(db,args,false),market={code:p.scope.market_code};
  if(!p.rows.length)return {market,assignment_id:p.scope.assignment_id,network_recovery:null};
  const fact=p.rows[0].payload_after;
  if(p.rows.length!==1||fact?.state!=='COMMITTED'||fact.actor_id!==p.actorUserId||fact.assignment_id!==p.scope.assignment_id||
      fact.correlation_id!==p.correlationId||fact.operation!==p.operation||fact.target_id!==p.targetId||fact.agent_id!==p.agentId)
    fail('NETWORK_OPERATION_FACT_INVALID','Preuve de reprise divergente.');
  return {market,assignment_id:p.scope.assignment_id,network_recovery:factFor(p,fact.object_id)};
}

module.exports={requestArgs,executeNetworkOperation,readNetworkOperation};
