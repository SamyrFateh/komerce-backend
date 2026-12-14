/** @komerce-arch-lite
 * @role g6-local-qualification-policy
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Distinguish shared canonical behavior from market integration and differential obligations without fabricated execution.
 * @impact-areas recette, safety
 */
'use strict';
const check=(v,c)=>{if(!v)throw Error(c);};
const VERSION='CANONICAL_FIRST_V1';
// Owner decision: KM/CM/CG use the same canonical engines. These profiles
// exercise an invariant, not a market-dependent value or a specific provider.
const SHARED=new Set(['N03','N04','N05','N07','N08','N09','N11','N12','N13','N14','N15','N16','N17','N18','N19','N20','N21','N22','N23','N24','N25','N27','N28','N29','N30','N33','N34','N36','N38','N39F2','N39F3','N40']);
// These obligations still exercise a market value, provider configuration,
// authorization boundary or persisted money/document facts. No assumed equality
// of currency rates, provider availability or market-owned data.
const DIFFERENTIAL=new Set(['N01','N02','N06','N10','N26a','N26b','N31','N32','N35','N37','N39F1']);
const INTEGRATION=new Set(['M02']);
function signature(c){return JSON.stringify([c.profile,c.config,c.branch,c.module,c.canonical_script,c.stage_ids,c.roles,c.oracles,c.boundary_cases,c.variants]);}
function classify(c,cells){
 const byKey=k=>cells.find(x=>x.key===k);
 const share=(source,extra=[],reason='SHARED_CANONICAL_INVARIANT')=>{
  check(source&&source.key!==c.key&&source.market==='KM'&&signature(source)===signature(c),'LOCAL_QUALIFICATION_CANONICAL_SIGNATURE_DRIFT');
  for(const k of extra)check(byKey(k)&&byKey(k).market===c.market,'LOCAL_QUALIFICATION_INTEGRATION_DEPENDENCY_DRIFT');
  return {kind:'SHARED',references:[source.key,...extra],reason};
 };
 if(c.profile==='M01'){
  check(['C01','C02','C03'].includes(c.config),'LOCAL_QUALIFICATION_IMPORT_CONFIG_DRIFT');
  if(c.market==='KM')return {kind:'CANONICAL',references:[],reason:'DISTINCT_IMPORT_CONFIGURATION'};
  if(c.config==='C03')return {kind:'INTEGRATION',references:[],reason:'MARKET_NOMINAL_MULTI_SOURCE_CHAIN'};
  return share(byKey('M01-'+c.config+'-KM'),[c.id+'-C03-'+c.market],'SHARED_IMPORT_CONFIGURATION_PLUS_MARKET_INTEGRATION');
 }
 if(['M03','M06'].includes(c.profile)){check(c.market==='KM','LOCAL_QUALIFICATION_SPECIAL_MARKET_DRIFT');return {kind:'CANONICAL',references:[],reason:'DISTINCT_BUSINESS_BEHAVIOR'};}
 if(INTEGRATION.has(c.profile))return {kind:'INTEGRATION',references:[],reason:'MARKET_LOCAL_STOCK_LANE'};
 if(DIFFERENTIAL.has(c.profile))return {kind:'DIFFERENTIAL',references:[],reason:c.profile==='N39F1'?'SAME_MARKET_FX_REFUND_DEPENDENCY':'MARKET_CONFIGURATION_OR_BOUNDARY'};
 check(SHARED.has(c.profile),'LOCAL_QUALIFICATION_UNCLASSIFIED_PROFILE');
 if(c.market==='KM')return {kind:'CANONICAL',references:[],reason:'CANONICAL_BEHAVIOR_REFERENCE'};
 return share(cells.find(x=>x.market==='KM'&&signature(x)===signature(c)));
}
function plan(cells){
 const rows=cells.map(c=>({key:c.key,...classify(c,cells)}));
 const counts={CANONICAL:0,DIFFERENTIAL:0,INTEGRATION:0,SHARED:0};
 for(const x of rows)counts[x.kind]++;
 for(const x of rows)for(const k of x.references)check(rows.some(y=>y.key===k&&y.kind!=='SHARED'),'LOCAL_QUALIFICATION_REFERENCE_NOT_DIRECT');
 return {version:VERSION,reference_market:'KM',total:rows.length,planned_executions:rows.length-counts.SHARED,counts,rows};
}
function shareState(row,ledger,verify){
 check(row.kind==='SHARED'&&row.references.length>0,'LOCAL_QUALIFICATION_SHARED_REQUIRED');
 const refs=row.references.map(k=>ledger.find(x=>x.key===k));
 check(refs.every(Boolean),'LOCAL_QUALIFICATION_REFERENCE_MISSING');
 if(!refs.every(x=>x.status==='PASS'))return {status:'SHARED_PENDING',reason:'LOCAL_CANONICAL_REFERENCE_PENDING',references:row.references,proofs:[]};
 // Only actual current-runtime direct positive proofs may be inherited. Historical,
 // other inherited, partial and uncertain results are never a proof source.
 const proofs=refs.map(x=>{verify(x);check(/^[a-f0-9]{64}$/.test(x.proof_sha256||''),'LOCAL_QUALIFICATION_REFERENCE_HASH_REQUIRED');return {key:x.key,proof_sha256:x.proof_sha256};});
 return {status:'COVERED_CANONICAL',reason:'LOCAL_CANONICAL_REFERENCE_VERIFIED',references:row.references,proofs};
}
module.exports={VERSION,classify,plan,shareState};
