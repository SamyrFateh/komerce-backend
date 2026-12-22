/** @komerce-arch-lite
 * @role local-recipe-ref-resolver
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Resolve business identities by functional reference (email, market code, name) with a uniqueness check instead of hard-coded UUIDs; SELECT only.
 * @impact-areas recette, safety
 */
'use strict';
const bad=(c,extra)=>Object.assign(Error(c),{code:c,p16:c,...extra});
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** exactly one row, else a typed refusal. */
function one(rows,name){
 if(!rows||rows.length===0)throw bad('P16_REF_NOT_FOUND_'+name);
 if(rows.length>1)throw bad('P16_REF_AMBIGUOUS_'+name,{count:rows.length});
 const id=rows[0].id;if(id!==undefined&&!UUID.test(String(id)))throw bad('P16_REF_BAD_ID_'+name);
 return rows[0];
}
const SQL_SELECT_ONLY=/^\s*select\b/i;
async function resolveOne(db,name,sql,params){
 if(!SQL_SELECT_ONLY.test(sql)||/;\s*\S/.test(sql))throw bad('P16_REF_SQL_NOT_SELECT');
 return one((await db.query(sql,params)).rows,name);
}
/** active membership of a user (by email) in a market (by code). */
const resolveMembership=(db,{email,market})=>resolveOne(db,'MEMBERSHIP_'+market,
 "SELECT am.id FROM assignment_memberships am JOIN users u ON u.id=am.user_id JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' JOIN markets m ON m.id=a.market_id WHERE u.email=$1 AND m.code=$2 AND am.status='ACTIVE'",[email,market]);
const resolveProvider=(db,{name,marketId})=>resolveOne(db,'PROVIDER',
 'SELECT id,name,status,market_id FROM providers WHERE name=$1 AND market_id=$2',[name,marketId]);
const resolveRelais=(db,{name,marketId})=>resolveOne(db,'RELAIS',
 'SELECT id,name,is_active,market_id FROM relais WHERE name=$1 AND market_id=$2',[name,marketId]);
const resolveMarketOperator=(db,{email})=>resolveOne(db,'OPERATOR',"SELECT id,email,role FROM users WHERE email=$1 AND role='market_operator'",[email]);
/** reference-derived accounts (no hard-coded id, no cross-market guess). */
const operatorEmail=m=>'e2e.market.operator.'+String(m).toLowerCase()+'@komerce.test';
const viewerEmail=m=>'p16.viewer.'+String(m).toLowerCase()+'@komerce.test';
module.exports={one,resolveOne,resolveMembership,resolveProvider,resolveRelais,resolveMarketOperator,operatorEmail,viewerEmail,UUID};
