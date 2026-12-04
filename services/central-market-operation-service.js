/**
 * @komerce-arch
 * @role          central-market-operation-service
 * @domain        market-control-plane
 * @layer         service
 * @criticality   high
 * @inputs        authenticated central admin, exact market and mandate preparation
 * @outputs       transaction-bound historical control-plane operation proof
 * @depends       services/market-delegation-service.js
 * @used-by       routes/admin-market-control-plane.js
 * @db-read       users, markets, market_operating_assignments, market_delegation_audit
 * @db-write      none
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      central_by_role_declared, canonical_writers_preserved, exact_market_mandate, no_automatic_replay
 * @impact-areas  market, market-delegation, authorization
 * @version       2026-12
 */
'use strict';
const {audit,delegationError}=require('./market-delegation-service');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const fail=(code,message,status=409)=>{throw delegationError(code,message,status);};
const ops=['provision','reprovision','timezone','lifecycle','assignment','attest','revoke'];
const fields=['operation','market_code','market_id','assignment_id','market_status','assignment_status','selection'];
function requestArgs(req,operation,selection,marketCode=req.params.marketCode){
 return {actorUserId:req.user.id,actorRole:req.user.role,expectedActor:req.get('X-Delegation-Actor'),
 correlationId:req.get('X-Correlation-Id'),marker:req.get('X-Management-Preparation'),operation,marketCode,selection,
 marketId:req.get('X-Management-Market-Id')??null,assignmentId:req.get('X-Management-Assignment')??null,
 marketStatus:req.get('X-Management-Market-Status')??null,assignmentStatus:req.get('X-Management-Assignment-Status')??null};
}
function normalizedSpec({operation,marketCode,marketId,assignmentId,marketStatus,assignmentStatus,selection}){
 if(!ops.includes(operation)||typeof marketCode!=='string'||!/^[A-Z]{2}$/.test(marketCode)||
 (operation==='provision'?(marketId!==null||marketStatus!==null||assignmentId!==null||assignmentStatus!==null):(!uuid(marketId)||!['PROVISIONING','ACTIVE','SUSPENDED','CLOSED'].includes(marketStatus)))||
 (assignmentId===null?assignmentStatus!==null:(!uuid(assignmentId)||!['DRAFT','ACTIVE','SUSPENDED','ENDED'].includes(assignmentStatus)))||
 (['provision','reprovision','attest','revoke'].includes(operation)&&!uuid(selection))||
 (operation==='reprovision'&&(marketStatus!=='PROVISIONING'||(assignmentStatus!==null&&assignmentStatus!=='ENDED')))||
 (operation==='timezone'&&(marketStatus!=='PROVISIONING'||assignmentStatus!=='ACTIVE'||typeof selection!=='string'||!/^[A-Za-z0-9_+/-]{1,100}$/.test(selection)))||
 (operation==='lifecycle'&&!['ACTIVE','SUSPENDED'].includes(selection))||
 (operation==='assignment'&&(!['ACTIVE','SUSPENDED','ENDED'].includes(selection)||!['ACTIVE','SUSPENDED'].includes(assignmentStatus))))
 fail('CENTRAL_MARKET_PREPARATION','Préparation marché invalide.',400);
 return {operation,market_code:marketCode,market_id:marketId,assignment_id:assignmentId,market_status:marketStatus,assignment_status:assignmentStatus,selection};
}
async function prepare(db,args,forWrite){
 if(args.marker!=='market-v43'||args.actorRole!=='admin'||args.expectedActor!==args.actorUserId||!uuid(args.correlationId))
 fail('CENTRAL_MARKET_AUTHORITY','Acteur ou préparation centrale invalide.',403);
 const spec=normalizedSpec(args);
 // Preserve the existing central-by-role control-plane authority, not the
 // distinct explicit global grant contract of the Users or lead-transfer routes.
 const {rows:[actor]}=await db.query('SELECT role FROM users WHERE id=$1 FOR SHARE',[args.actorUserId]);
 if(actor?.role!=='admin')fail('CENTRAL_MARKET_AUTHORITY','Admin actuel requis.',403);
 if(forWrite)await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['v43_central_market_operation:'+args.actorUserId+':'+args.correlationId]);
 const {rows}=await db.query("SELECT market_id,assignment_id,payload_after FROM market_delegation_audit WHERE action='CENTRAL_MARKET_OPERATION_COMMITTED' AND actor_user_id=$1 AND correlation_id=$2",[args.actorUserId,args.correlationId]);
 if(forWrite){
  if(rows.length)fail('CENTRAL_MARKET_ALREADY_COMMITTED','Préparation déjà exécutée. Relire la preuve sans renvoyer.');
  const {rows:[market]}=await db.query('SELECT id,lifecycle_status FROM markets WHERE code=$1 FOR UPDATE',[spec.market_code]);
  if((market?.id??null)!==spec.market_id||(market?.lifecycle_status??null)!==spec.market_status)
   fail('CENTRAL_MARKET_SCOPE_CHANGED','Marché modifié.');
  if(market){
   // Same selection as getControlPlane; freeze the expected mandate before its writer.
   const {rows:[assignment]}=await db.query("SELECT id,status FROM market_operating_assignments WHERE market_id=$1 ORDER BY (status='ACTIVE') DESC,created_at DESC LIMIT 1 FOR UPDATE",[market.id]);
   if((assignment?.id??null)!==spec.assignment_id||(assignment?.status??null)!==spec.assignment_status)
    fail('CENTRAL_MARKET_SCOPE_CHANGED','Mandat modifié.');
  }
 }
 return {actorUserId:args.actorUserId,correlationId:args.correlationId,spec,rows};
}
function factFor(p,marketId,assignmentId,objectId){
 const s=p.spec,reprovision=['provision','reprovision'].includes(s.operation),document=['attest','revoke'].includes(s.operation);
 if(!uuid(marketId)||(s.market_id!==null&&s.market_id!==marketId)||
 (reprovision?(!uuid(assignmentId)||assignmentId===s.assignment_id):assignmentId!==s.assignment_id)||
 !uuid(objectId)||(!document&&objectId!==marketId)||(s.operation==='revoke'&&objectId!==s.selection))
 fail('CENTRAL_MARKET_FACT_INVALID','Identité du résultat divergente.');
 return {state:'COMMITTED',actor_id:p.actorUserId,correlation_id:p.correlationId,...s,result_market_id:marketId,result_assignment_id:assignmentId,object_id:objectId};
}
async function executeCentralMarketOperation(db,args,writer){
 if(args.marker===undefined)return writer();
 const p=await prepare(db,args,true),s=p.spec;
 const result=await writer();
 let marketId=s.market_id,assignmentId=s.assignment_id,objectId=marketId;
 switch(s.operation){
  case 'provision':case 'reprovision':
   if(result?.market?.code!==s.market_code||result.market.lifecycle_status!=='PROVISIONING'||result.market.is_active!==false||
       result.central_referent_user_id!==s.selection||result.lead?.kind!=='membership')
    fail('CENTRAL_MARKET_FACT_INVALID','Provisionnement divergent.');
   marketId=result.market.id;assignmentId=result.assignment_id;objectId=marketId;break;
  case 'timezone':
   if(result?.market?.id!==marketId||result.market.code!==s.market_code||result.market.business_timezone!==s.selection)
    fail('CENTRAL_MARKET_FACT_INVALID','Fuseau divergent.');
   break;
  case 'lifecycle':
   if(result?.after?.id!==marketId||result.after.code!==s.market_code||result.after.lifecycle_status!==s.selection||result.after.is_active!==true)
    fail('CENTRAL_MARKET_FACT_INVALID','État du marché divergent.');
   break;
  case 'assignment':
   if(result?.assignment_id!==assignmentId||result.status!==s.selection)
    fail('CENTRAL_MARKET_FACT_INVALID','Mandat résultant divergent.');
   break;
  case 'attest':
   if(result?.market_id!==marketId||result.carrier_id!==s.selection)
    fail('CENTRAL_MARKET_FACT_INVALID','Attestation divergente.');
   objectId=result.id;break;
  case 'revoke':
   if(result?.market_id!==marketId||result.id!==s.selection||!result.revoked_at)
    fail('CENTRAL_MARKET_FACT_INVALID','Révocation divergente.');
   objectId=result.id;break;
 }
 const fact=factFor(p,marketId,assignmentId,objectId);
 await audit(db,{actorUserId:p.actorUserId,marketId,assignmentId,action:'CENTRAL_MARKET_OPERATION_COMMITTED',after:fact,correlationId:p.correlationId});
 return result;
}
async function readCentralMarketOperation(db,args){
 const p=await prepare(db,args,false),market={code:p.spec.market_code};
 if(!p.rows.length)return {market,market_recovery:null};
 const row=p.rows[0],f=row.payload_after;
 if(p.rows.length!==1||f?.state!=='COMMITTED'||f.actor_id!==p.actorUserId||f.correlation_id!==p.correlationId||
 fields.some(k=>f[k]!==p.spec[k])||row.market_id!==f.result_market_id||row.assignment_id!==f.result_assignment_id)
 fail('CENTRAL_MARKET_FACT_INVALID','Preuve de reprise divergente.');
 return {market,market_recovery:factFor(p,f.result_market_id,f.result_assignment_id,f.object_id)};
}
module.exports={requestArgs,executeCentralMarketOperation,readCentralMarketOperation};
