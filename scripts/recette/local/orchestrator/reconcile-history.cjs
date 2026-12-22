/** @komerce-arch-lite
 * @role local-recipe-history-reconcile
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Reconcile the historical V7.6/V7.7 KM capability grant/revoke proof (HTTP + audit + final PostgreSQL state) so it is ACQUIS without re-granting; pure decision, SELECT-only inputs.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const GRANT_REVOKE=/^P16\.5\.([A-Z]{2})\.CAPABILITY_GRANT_REVOKE$/;
const same=(a,b)=>JSON.stringify([...(a||[])].sort())===JSON.stringify([...(b||[])].sort());
/** historical row = {id,state,detail:{membership,initial,final,grant,revoke}} */
function historicalRow(report,market){
 const r=(report&&report.rows||[]).filter(x=>GRANT_REVOKE.test(x.id||'')&&x.id.split('.')[2]===market&&x.state==='PASS');
 return r.length===1?r[0]:null;
}
/** Look for the PASS row in the preferred report, then in every p16-* report of the cache (latest first). */
function findHistoricalReport(cache,preferred,market){
 const cands=[];if(preferred)cands.push(preferred);
 if(cache&&fs.existsSync(cache))for(const d of fs.readdirSync(cache).filter(x=>/^p16-\d{4}-/.test(x)).sort().reverse())cands.push(path.join(cache,d,'report.json'));
 for(const f of cands){try{if(!fs.existsSync(f))continue;const rep=JSON.parse(fs.readFileSync(f,'utf8'));const row=historicalRow(rep,market);if(row)return {file:f,report:rep,row};}catch{}}
 return null;
}
/**
 * facts (from PG, SELECT only): {membershipId, activeCaps:[..], capRows:[{capability,revoked_at,granted_at?}], auditCount:number|null}
 * Sufficient only if: historical PASS with HTTP 200/200, initial==final=={pricing.read}, same membership as the one resolved by reference,
 * PG final active caps == initial, a revoked row of the capability exists (proof the grant really happened), and (when an audit table is readable) audit rows exist.
 */
function judge({row,facts,capability}){
 const why=[],d=row&&row.detail||{};
 if(!row)return {sufficient:false,why:['NO_HISTORICAL_PASS_ROW']};
 if(d.grant!==200||d.revoke!==200)why.push('HTTP_NOT_200_200');
 if(!same(d.initial,['pricing.read'])||!same(d.final,['pricing.read']))why.push('HISTORICAL_STATE_NOT_BASELINE');
 if(!facts||!facts.membershipId)why.push('MEMBERSHIP_NOT_RESOLVED');
 else if(d.membership!==facts.membershipId)why.push('MEMBERSHIP_MISMATCH');
 if(facts&&!same(facts.activeCaps,['pricing.read']))why.push('PG_FINAL_STATE_NOT_BASELINE');
 if(facts&&!(facts.capRows||[]).some(x=>x.capability===capability&&x.revoked_at))why.push('NO_REVOKED_ROW_IN_PG');
 if(facts&&facts.auditCount!==null&&facts.auditCount<2)why.push('AUDIT_ROWS_MISSING');
 return {sufficient:why.length===0,why,http:{grant:d.grant,revoke:d.revoke},auditChecked:facts?facts.auditCount!==null:false};
}
module.exports={historicalRow,findHistoricalReport,judge,GRANT_REVOKE};
