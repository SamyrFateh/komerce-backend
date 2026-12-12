/**
 * @komerce-arch
 * @role          central-user-operation-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated global admin, prepared user operation and correlation
 * @outputs       exact historical proof of committed user administration
 * @depends       services/market-delegation-service.js
 * @used-by       routes/admin/users.js
 * @db-read       dashboard_global_access_grants, market_delegation_audit
 * @db-write      none
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      canonical_writers_preserved, no_token_recovery, no_automatic_resend, exact_preparation
 * @impact-areas  market, delegation, admin-dashboard, users
 * @version       2026-12
 */
'use strict';
const {audit,delegationError}=require('./market-delegation-service');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const fail=(code,message,status=409)=>{throw delegationError(code,message,status);};
const operations=['invite','grant','revoke','resend','role','password','anonymize'];
const roles=['client','agent_relais','agent_hub','agent_transitaire','admin','market_operator','finance','sourcing'];
function requestArgs(req,operation,targetId,marketCodes,scopeRole,targetRole){
 return {actorUserId:req.user.id,actorRole:req.user.role,expectedActor:req.get('X-Delegation-Actor'),
 correlationId:req.get('X-Correlation-Id'),marker:req.get('X-Management-Preparation'),operation,targetId,marketCodes,scopeRole,targetRole};
}
function normalizedSpec({operation,targetId,marketCodes,scopeRole,targetRole}){
 if(!operations.includes(operation)||!Array.isArray(marketCodes)||marketCodes.length>20||
 marketCodes.some(c=>typeof c!=='string'||!/^[A-Z]{2}$/.test(c))||new Set(marketCodes).size!==marketCodes.length||
 (operation==='invite'?targetId!==null:!uuid(targetId))||
 (operation==='invite'&&(marketCodes.length===0||scopeRole!=='manager'))||
 (operation==='grant'&&(marketCodes.length!==1||!['viewer','manager'].includes(scopeRole)))||
 (operation==='revoke'&&(marketCodes.length!==1||scopeRole!==null))||
 (['resend','password','anonymize'].includes(operation)&&(marketCodes.length!==0||scopeRole!==null))||
 (operation==='role'&&(!roles.includes(targetRole)||(targetRole==='market_operator'?(marketCodes.length===0||scopeRole!=='manager'):(marketCodes.length!==0||scopeRole!==null))))||
 (operation!=='role'&&targetRole!==undefined))
 fail('CENTRAL_USER_PREPARATION','Préparation utilisateur invalide.',400);
 return {operation,target_id:targetId,market_codes:[...marketCodes].sort(),scope_role:scopeRole,...(operation==='role'?{target_role:targetRole}:{})};
}
async function prepare(db,args,forWrite){
 if(args.marker!=='user-v43'||args.actorRole!=='admin'||args.expectedActor!==args.actorUserId||!uuid(args.correlationId))
 fail('CENTRAL_USER_AUTHORITY','Acteur ou préparation centrale invalide.',403);
 const spec=normalizedSpec(args);
 if(['password','anonymize'].includes(spec.operation)&&spec.target_id===args.actorUserId)fail('CENTRAL_USER_AUTHORITY','Geste sur son propre compte interdit.',403);
 const {rows:[grant]}=await db.query('SELECT 1 FROM dashboard_global_access_grants WHERE user_id=$1 AND revoked_at IS NULL FOR SHARE',[args.actorUserId]);
 if(!grant)fail('CENTRAL_USER_GLOBAL_REQUIRED','Autorité centrale explicite requise.',403);
 if(forWrite)await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['v43_central_user_operation:'+args.actorUserId+':'+args.correlationId]);
 const {rows}=await db.query("SELECT payload_after FROM market_delegation_audit WHERE action='CENTRAL_USER_OPERATION_COMMITTED' AND actor_user_id=$1 AND correlation_id=$2",[args.actorUserId,args.correlationId]);
 if(forWrite&&rows.length)fail('CENTRAL_USER_ALREADY_COMMITTED','Préparation déjà exécutée. Relire la preuve sans renvoyer.');
 return {actorUserId:args.actorUserId,correlationId:args.correlationId,spec,rows};
}
async function prepareCentralUserOperation(db,args){
 if(args.marker===undefined)return null;
 return prepare(db,args,true);
}
function factFor(p,userId){
 if(!uuid(userId)||(p.spec.target_id!==null&&p.spec.target_id!==userId))
 fail('CENTRAL_USER_FACT_INVALID','Identité du résultat divergente.');
 return {state:'COMMITTED',actor_id:p.actorUserId,correlation_id:p.correlationId,...p.spec,user_id:userId,invitation_sent:null};
}
// Global identity action: multi-market creation cannot be attributed to one
// arbitrary market. Exact scope codes, no names/email/tokens in the proof.
async function recordCentralUserOperation(db,p,{userId,scopes=null,revoked=null,resultRole=null,credentialChanged=false,anonymized=false}){
 if(!p)return;
 const fact=factFor(p,userId);
 if(p.spec.operation==='password'&&credentialChanged!==true)fail('CENTRAL_USER_FACT_INVALID','Réinitialisation non confirmée.');
 if(p.spec.operation==='anonymize'&&(anonymized!==true||!Array.isArray(scopes)||scopes.length!==0))fail('CENTRAL_USER_FACT_INVALID','Anonymisation ou retrait des affectations non confirmé.');
 if(p.spec.operation==='role'&&(resultRole!==p.spec.target_role||!Array.isArray(scopes)||scopes.length!==p.spec.market_codes.length||!p.spec.market_codes.every(code=>scopes.some(s=>s?.user_id===userId&&s.market_code===code&&s.scope_role===p.spec.scope_role))))
 fail('CENTRAL_USER_FACT_INVALID','Profil ou affectations résultants divergents.');
 if(['invite','grant'].includes(p.spec.operation)&&(!Array.isArray(scopes)||scopes.length!==p.spec.market_codes.length||!p.spec.market_codes.every(code=>scopes.some(s=>s?.user_id===userId&&s.market_code===code&&s.scope_role===p.spec.scope_role))))
 fail('CENTRAL_USER_FACT_INVALID','Affectations résultantes divergentes.');
 if(p.spec.operation==='revoke'&&(!revoked||revoked.market_code!==p.spec.market_codes[0]||!revoked.revoked_at))
 fail('CENTRAL_USER_FACT_INVALID','Retrait résultant divergent.');
 await audit(db,{actorUserId:p.actorUserId,action:'CENTRAL_USER_OPERATION_COMMITTED',after:fact,correlationId:p.correlationId});
}
async function readCentralUserOperation(db,args){
 const p=await prepare(db,args,false);
 if(!p.rows.length)return {user_recovery:null};
 const f=p.rows[0].payload_after;
 if(p.rows.length!==1||f?.state!=='COMMITTED'||f.actor_id!==p.actorUserId||f.correlation_id!==p.correlationId||
 f.operation!==p.spec.operation||f.target_id!==p.spec.target_id||JSON.stringify(f.market_codes)!==JSON.stringify(p.spec.market_codes)||
 f.scope_role!==p.spec.scope_role||f.target_role!==p.spec.target_role||f.invitation_sent!==null)
 fail('CENTRAL_USER_FACT_INVALID','Preuve de reprise divergente.');
 return {user_recovery:factFor(p,f.user_id)};
}
module.exports={requestArgs,prepareCentralUserOperation,recordCentralUserOperation,readCentralUserOperation};
