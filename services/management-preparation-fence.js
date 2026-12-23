/**
 * @komerce-arch
 * @role          management-preparation-fence
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated actor, canonical recovery family and prepared correlation
 * @outputs       durable non-execution fence or refusal
 * @depends       services/market-delegation-service.js
 * @depends-note  canonical recovery readers
 * @used-by       routes/market-delegation-management-recovery.js, routes/admin-market-control-plane.js, routes/admin/users.js, routes/market-delegation-network.js, routes/market-delegation-provider.js, routes/market-delegation-team.js
 * @used-by-note  V43 management writers
 * @db-read       market_delegation_audit, markets, market_operating_assignments
 * @db-write      none
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      terminal_non_execution_requires_permanent_fence, canonical_authority
 * @impact-areas  market, delegation, authorization
 * @version       2026-12
 */
'use strict';
const {audit,delegationError}=require('./market-delegation-service');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const fail=(code,message,status=409)=>{throw delegationError(code,message,status);};
const protocol='v43-fence-1',canceledAction='MANAGEMENT_PREPARATION_CANCELED';
const positiveActions=['NETWORK_RELAIS_AGENT_INVITED','OPERATING_LEAD_REPLACED','TEAM_OPERATION_COMMITTED','NETWORK_OPERATION_COMMITTED','CENTRAL_USER_OPERATION_COMMITTED','CENTRAL_MARKET_OPERATION_COMMITTED'];
const keys={relay_invite:['marketCode','expectedAssignment','relaisId'],lead:['marketCode','expectedAssignment','fromMembershipId','toMembershipId'],
 team:['marketCode','expectedAssignment','operation','targetId'],network:['marketCode','expectedAssignment','operation','targetId','agentId'],
 user:['operation','targetId','marketCodes','scopeRole'],market:['marketCode','operation','selection','marketId','assignmentId','marketStatus','assignmentStatus']};
function same(a,b){
 if(a===b)return true;
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>same(x,b[i]));
 return !!a&&!!b&&typeof a==='object'&&typeof b==='object'&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
}
function normalize(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||input.protocol!==protocol||!Object.hasOwn(keys,input.family)||!uuid(input.correlationId)||Object.keys(input).sort().join(',')!=='correlationId,family,protocol,spec')
   fail('MANAGEMENT_PREPARATION_INVALID','Préparation non clôturable.',400);
 const spec=input.spec,allowed=input.family==='user'&&spec?.operation==='role'?[...keys.user,'targetRole']:keys[input.family];
 if(!spec||typeof spec!=='object'||Array.isArray(spec)||Object.keys(spec).length!==allowed.length||allowed.some(k=>!Object.hasOwn(spec,k)))
   fail('MANAGEMENT_PREPARATION_INVALID','Préparation non clôturable.',400);
 const canonical=Object.fromEntries(allowed.map(k=>[k,spec[k]]));
 if(input.family==='user'&&Array.isArray(canonical.marketCodes))canonical.marketCodes=[...canonical.marketCodes].sort();
 if(Object.hasOwn(canonical,'marketCode')&&(typeof canonical.marketCode!=='string'||!/^[A-Z]{2}$/.test(canonical.marketCode)))
   fail('MANAGEMENT_PREPARATION_INVALID','Marché invalide.',400);
 return {protocol,family:input.family,correlationId:input.correlationId,spec:canonical};
}
async function lock(db,actor,correlation){
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['v43_management_fence:'+actor+':'+correlation]);
}
async function canceled(db,actor,correlation){
 return (await db.query('SELECT payload_after FROM market_delegation_audit WHERE action=$1 AND actor_user_id=$2 AND correlation_id=$3',[canceledAction,actor,correlation])).rows;
}
// Same first lock and transaction as cancellation; never release it before COMMIT.
async function guardPreparedWrite(db,req){
 const actor=req.user?.id,expected=req.headers?.['x-delegation-actor'],correlation=req.headers?.['x-correlation-id'];
 if(!uuid(actor)||expected!==actor||!uuid(correlation))return;
 await lock(db,actor,correlation);
 if((await canceled(db,actor,correlation)).length)
   fail('MANAGEMENT_PREPARATION_CANCELED','Préparation définitivement clôturée sans exécution.');
}
async function readCanonical(db,p,actor,role){
 const args={...p.spec,actorUserId:actor,actorRole:role,expectedActor:actor,correlationId:p.correlationId};
 switch(p.family){
 case 'relay_invite':return (await require('./market-delegation-network-service').readRelayInvitationRecovery(db,args)).invitation_recovery;
 case 'lead':return (await require('./market-provisioning-service').readOperatingLeadRecovery(db,args)).lead_recovery;
 case 'team':return (await require('./market-delegation-team-service').readTeamOperation(db,args)).team_recovery;
 case 'network':return (await require('./market-delegation-network-operation-service').readNetworkOperation(db,args)).network_recovery;
 case 'user':return (await require('./central-user-operation-service').readCentralUserOperation(db,{...args,marker:'user-v43'})).user_recovery;
 case 'market':return (await require('./central-market-operation-service').readCentralMarketOperation(db,{...args,marker:'market-v43'})).market_recovery;
 }
}
async function cancelPreparation(db,{actorUserId,actorRole,expectedActor,input}){
 if(!uuid(actorUserId)||expectedActor!==actorUserId)fail('MANAGEMENT_ACTOR_CHANGED','Acteur de gestion modifié.',403);
 const p=normalize(input);
 await lock(db,actorUserId,p.correlationId);
 // The exact canonical reader validates its closed operation and current authority.
 const positive=await readCanonical(db,p,actorUserId,actorRole);
 if(positive!==null)fail('MANAGEMENT_PREPARATION_EXECUTED','Une exécution existe ou la preuve est indisponible. Relire le résultat.');
 const committed=(await db.query('SELECT action FROM market_delegation_audit WHERE actor_user_id=$1 AND correlation_id=$2 AND action=ANY($3::text[])',[actorUserId,p.correlationId,positiveActions])).rows;
 if(committed.length)fail('MANAGEMENT_PREPARATION_EXECUTED','Une preuve existe pour cette référence. Aucun abandon.');
 const fact={state:'NOT_EXECUTED',actor_id:actorUserId,protocol:p.protocol,family:p.family,correlationId:p.correlationId,spec:p.spec};
 const prior=await canceled(db,actorUserId,p.correlationId);
 if(prior.length){
  if(prior.length!==1||!same(prior[0].payload_after,fact))fail('MANAGEMENT_PREPARATION_CONFLICT','Clôture divergente.');
  return fact;
 }
 let marketId=null,assignmentId=null;
 if(p.spec.marketCode){
  const {rows:[market]}=await db.query('SELECT id FROM markets WHERE code=$1',[p.spec.marketCode]);
  marketId=market?.id??null;
  if(p.family==='market'&&p.spec.marketId!==null&&p.spec.marketId!==marketId)fail('MANAGEMENT_PREPARATION_CONFLICT','Market ID divergent.');
  assignmentId=p.spec.expectedAssignment??p.spec.assignmentId??null;
  if(assignmentId){
   const {rows:[assignment]}=await db.query('SELECT id FROM market_operating_assignments WHERE id=$1 AND market_id=$2',[assignmentId,marketId]);
   if(!assignment)fail('MANAGEMENT_PREPARATION_CONFLICT','Mandat divergent.');
  }
 }
 await audit(db,{actorUserId,marketId,assignmentId,action:canceledAction,after:fact,correlationId:p.correlationId});
 return fact;
}
module.exports={guardPreparedWrite,cancelPreparation};
