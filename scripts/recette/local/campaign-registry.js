/** @komerce-arch-lite
 * @role g6-local-campaign-registry
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Expand canonical matrix to market/configuration/branch cells; honest binding coverage and fail-closed dispatch.
 * @impact-areas recette, safety
 */
'use strict';
const matrix=require('../../../docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json');
const canonical=require('../canonical/stage-registry');
const {randomUUID,createHash}=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const check=(v,c)=>{if(!v)throw Error(c)};
const SPLITS=Object.freeze({N03:['SUSPENDED','ROUTE_MISSING'],N05:['NO_ACTIVE_SKU','SOI_INCOMPLETE'],N26:['N26a','N26b'],N39:['N39F1','N39F2','N39F3']});
const handlers=Object.freeze({
 M01:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'NOMINAL_14_STAGE_WITH_FINANCE_DOCUMENT_NOTIFICATION_AND_CANONICAL_ECO_ORACLES_CANDIDATE',ready:true}),
 M03:Object.freeze({family:'MIXED_MULTI_PO',module:'./campaign-local-stock',scope:'LOCAL_TWO_PICKUPS_SAME_ORDER_THREE_IMPORT_SOURCES_AND_LOCAL_LANE_CANDIDATE',ready:true}),
 M02:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_TECHNICAL_ONLY',ready:true}),
 N04:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_PDP_OVERSTOCK_AND_ZERO_STOCK_REFUSAL_PROBES_CANDIDATE',ready:true}),
 N07:Object.freeze({family:'CHECKOUT',module:'./campaign-local-stock',scope:'LOCAL_CHECKOUT_DOUBLE_CLICK_DELTA_WITH_FIN_ORACLE',ready:true}),
 N08:Object.freeze({family:'CHECKOUT',module:'./campaign-local-stock',scope:'LOCAL_CHECKOUT_CANONICAL_REPLAY_DELTA_WITH_FIN_ORACLE',ready:true}),
 N10:Object.freeze({family:'CHECKOUT',module:'./campaign-local-stock',scope:'LOCAL_CANONICAL_INVALID_SIGNATURE_DUPLICATE_AND_NO_SETTLEMENT_ORACLES_MARKED_FIXTURE_REQUIRED',ready:true}),
 N33:Object.freeze({family:'CHECKOUT',module:'./campaign-local-stock',scope:'LOCAL_AND_IMPORT_TWO_VARIANT_GESTURES_AND_PG_ORACLES',ready:true}),
 N35:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'CANONICAL_CAUSAL_ALLOCATIONS_AND_PERSISTED_N1_N2_MINIMUM_SAFE_FLOOR_DETAIL_CANDIDATE',ready:true}),
 N36:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'CANONICAL_MANUAL_PLACEMENT_AND_TYPED_ALIASES_ON_SHARED_CHAIN_CANDIDATE',ready:true}),
 N37:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_DOCUMENT_OWNER_FOREIGN_AND_ANONYMOUS_ACCESS_ORACLES_CANDIDATE',ready:true}),
 N38:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'CANONICAL_DRY_RUN_PLUS_SEPARATE_N38_PDF_POSTCOMMIT_INTEGRATION_TEST_NOT_CAMPAIGN_BOUND',ready:false}),
 N39F1:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_CLIENT_CANCEL_AT_CASH_WALLET_FULL_REFUND',ready:true}),
 N39F2:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_CLIENT_CANCEL_AT_COMMITMENT_REFUSAL',ready:true}),
 N39F3:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_CLIENT_CANCEL_AT_HANDOVER_REFUSAL',ready:true}),
 N11:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_PURCHASING_EDGE_CANDIDATE',ready:true}),
 N12:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_PURCHASING_EDGE_CANDIDATE',ready:true}),
 N13:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_PURCHASING_EDGE_CANDIDATE',ready:true}),
 N14:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_PURCHASING_EDGE_CANDIDATE',ready:true}),
 N40:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_PURCHASING_EDGE_CANDIDATE',ready:true}),
 N15:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_INCOMPLETE_KOMBOX_REQUIRES_MARKED_OTHER_RELAY_LABEL',ready:true}),
 N16:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_LOGISTICS_EDGE_CANDIDATE',ready:true}),
 N17:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_FORWARDER_ROLES_REQUIRES_MARKED_HELD_CUSTOMS_FIXTURE',ready:true}),
 N18:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_LOGISTICS_EDGE_CANDIDATE',ready:true}),
 N19:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_LOGISTICS_EDGE_CANDIDATE',ready:true}),
 N20:Object.freeze({family:'IMPORT',module:'./campaign-local-stock',scope:'LOCAL_SHARED_LOGISTICS_EDGE_CANDIDATE',ready:true}),
 N21:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_V44_V2_EDGE_CANDIDATE',ready:true}),
 N23:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_V44_V2_EDGE_CANDIDATE',ready:true}),
 N24:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_V44_V2_EDGE_CANDIDATE',ready:true}),
 N28:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_NATIVE_PICKUP_500_LOST_RESPONSE_AND_READBACK_CANDIDATE',ready:true}),
 N29:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_V44_V2_EDGE_CANDIDATE',ready:true}),
 N22:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_BIDIRECTIONAL_V2_REQUIRES_SECOND_MARKED_AVAILABLE_ORDER_FIXTURE',ready:true}),
 N25:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_SAV_NATIVE_SUFFIX_CANDIDATE',ready:true}),
 N26b:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_SAV_NATIVE_SUFFIX_CANDIDATE',ready:true}),
 N32:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_CANONICAL_RIGHTS_TABLE_REQUIRES_MARKED_FOREIGN_PO_AND_RESTRICTED_HUB',ready:true}),
 N09:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_TECHNICAL_UI_REFUSAL',ready:true}),
 N30:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_ORDER_360_AND_GLOBAL_COMMERCIAL_KPI_GET_CANDIDATE',ready:true}),
 N31:Object.freeze({family:'LOCAL_STOCK',module:'./campaign-local-stock',scope:'LOCAL_DISPLAY_SNAPSHOT_PLUS_SHARED_F1_ORIGINAL_REFUND_FX_ORACLE',ready:true}),
 N01:Object.freeze({family:'CATALOGUE',module:'./campaign-storefront',scope:'LOCAL_TECHNICAL_ONLY',ready:true}),
 N02:Object.freeze({family:'CATALOGUE',module:'./campaign-storefront',scope:'LOCAL_TECHNICAL_ONLY',ready:true}),
 N03:Object.freeze({family:'CATALOGUE',module:'./campaign-storefront',scope:'LOCAL_SUSPENDED_AND_ROUTE_ABSENT_CANDIDATE',ready:true}),
 N05:Object.freeze({family:'CATALOGUE',module:'./campaign-storefront',scope:'LOCAL_TECHNICAL_ONLY',ready:true}),
 N06:Object.freeze({family:'CHECKOUT',module:'./campaign-local-stock',scope:'LOCAL_NATIVE_MARKET_REPRICE_RECONFIRM_AND_RESTORE_CANDIDATE',ready:true}),
 M06:Object.freeze({family:'MANUAL_IMPORT',module:'./m06-complete-journey',scope:'C04_QUALIFIED_THREE_SELLERS_PREFLIGHT_BOUND_MANUAL_PO_EXECUTION_PENDING',ready:false})
});
// A blocker describes an actual missing requirement; it is not an executable
// adapter and must never increase the binding coverage.
const OPEN_GAPS=Object.freeze({
 M06:Object.freeze({code:'C04_QUALIFIED_MULTI_SELLER_CONTRACT',type:'PRODUCT_CONTRACT',detail:'Revised C04 requires one customer order, three distinct qualified manual sellers, three single-seller POs, shared Hub consolidation. Read-only qualified basket selection is wired. The existing G6-LOCAL fixed-quote simulation rejects local/whatsapp providers by design; qualified manual execution and per-PO payment proofs still need a separate bounded adapter. Do not weaken the existing guard or replay archived M06.'}),
 N26a:Object.freeze({code:'LOCAL_PSP_CAPTURE_REFUND_FIXTURE',type:'ISOLATED_PROVIDER_FIXTURE',detail:'Canonical partial-line refund requires confirmed original PSP capture and sandbox execution. No external provider traffic is authorized locally. Dedicated isolated payment adapter/fixture required; wallet SAV is a distinct scenario.'}),
 N27:Object.freeze({code:'RELIQUAT_STAGING_ONLY_RESERVATION',type:'ENVIRONMENT_CONTRACT',detail:'N27 read projection now defensively excludes collected/refunded units, invalid reasons and unresolved phases; the transactional owner aligns F3/F2 priority and fails closed on unknown phase. Unit cases are written. HTTP routes explicitly require staging and N27_REMNANT_RESERVATIONS_ENABLED=1; keep this gate. Isolated PostgreSQL qualification and campaign binding remain required.'}),
 N34:Object.freeze({code:'DEDICATED_SOURCE_INTEGRITY_PROOF',type:'BLOCKED_TOOL_PUBLICATION',detail:'Dedicated system-supplier guard and original explicit-source lineage proof remain unpublished. Do not substitute catalogue reads for actual immutability negatives.'}),
 N38:Object.freeze({code:'SCOPED_POSTCOMMIT_FAILURE_AND_RECOVERY',type:'ISOLATED_FAULT_FIXTURE',detail:'Dry-run reconciliation is wired. Existing errored pickup PDF is now detectable and retryable; a separate PostgreSQL integration test injects one failed PDF write, then verifies committed pickup and same-document recovery. Test execution and its binding to each campaign cell remain required. Never execute unrestricted global reconciliation on cloned data.'})
});
function baseProfile(id){return canonical.SCENARIO_PROFILES[id]?.base||id;}
function family(profile){
 if(canonical.DIRECT_CHROMIUM_SCENARIOS[profile])return 'CATALOGUE';
 const stages=canonical.SCENARIO_STAGE_IDS[profile];
 check(Array.isArray(stages),'LOCAL_CANONICAL_PROFILE_UNREGISTERED_'+profile.toUpperCase());
 if(profile==='M03')return 'MIXED_MULTI_PO';
 if(profile==='M06')return 'MANUAL_IMPORT';
 if(profile==='N34')return 'SOURCE_INTEGRITY';
 if(stages.includes('HUB_PO'))return 'IMPORT';
 if(stages.includes('LOCAL_RELAY_AVAILABLE')||['M02','N04','N09'].includes(profile))return 'LOCAL_STOCK';
 return 'CHECKOUT';
}
function expand(){
 const ids=matrix.scenarios.map(s=>s.id);
 check(ids.length===46&&new Set(ids).size===46,'LOCAL_MATRIX_SCOPE_DRIFT');
 const cells=[];
 for(const s of matrix.scenarios){
  const configurations=Object.entries(matrix.configurations).filter(([id,c])=>/^C0[1-5]$/.test(id)&&c.applies_to?.includes(s.id)).map(([id])=>id);
  for(const market of s.markets){
   check(['KM','CM','CG'].includes(market),'LOCAL_MATRIX_MARKET_DRIFT');
   for(const config of configurations.length?configurations:[null]){
    for(const branch of SPLITS[s.id]||[null]){
     const profile=['N26','N39'].includes(s.id)?branch:baseProfile(s.id);
     const graph=Object.hasOwn(canonical.SCENARIO_STAGE_IDS,profile)?canonical.graphFor(profile):null;
     const script=canonical.DIRECT_CHROMIUM_SCENARIOS[profile]||null;
     check(graph||script,'LOCAL_MATRIX_PROFILE_MISSING_'+profile.toUpperCase());
     const h=handlers[profile];
     const stageIds=graph?graph.order:[];
     const roles=graph?[...new Set(stageIds.flatMap(id=>graph.byId.get(id).roles))]:['client'];
     cells.push(Object.freeze({key:[s.id,config,branch,market].filter(Boolean).join('-'),id:s.id,profile,market,config,branch,stage_ids:stageIds,roles,
      family:family(profile),canonical_script:script,oracles:s.oracles||[],boundary_cases:s.boundary_cases||[],variants:s.variants?Object.keys(s.variants):[],
      binding:h?(h.ready?'BOUND_TECHNICAL':'PARTIAL_SCOPE'):'UNBOUND',scope:h?.scope||null,module:h?.module||null,ready:h?.ready===true}));
    }
   }
  }
 }
 check(new Set(cells.map(c=>c.key)).size===cells.length,'LOCAL_MATRIX_DUPLICATE_CELL');
 return Object.freeze(cells);
}
function coverage(cells=expand()){
 const byScenario=matrix.scenarios.map(s=>{
  const rows=cells.filter(c=>c.id===s.id);
  return {id:s.id,required:rows.length,bound:rows.filter(c=>c.ready).length,partial:rows.filter(c=>c.binding==='PARTIAL_SCOPE').length,unbound:rows.filter(c=>c.binding==='UNBOUND').length};
 });
 return {mode:'LOCAL_CAMPAIGN_BINDING_COVERAGE',scenario_count:byScenario.length,cell_count:cells.length,bound_cells:cells.filter(c=>c.ready).length,partial_cells:cells.filter(c=>c.binding==='PARTIAL_SCOPE').length,unbound_cells:cells.filter(c=>c.binding==='UNBOUND').length,fully_bound_scenarios:byScenario.filter(s=>s.required===s.bound).length,all_ready:cells.every(c=>c.ready),proof_scope:'WIRING_ONLY_NOT_EXECUTION',execution_authorized:false,byScenario,cells};
}
function closureReport(cells=expand()){
 const c=coverage(cells),pending=cells.filter(x=>!x.ready);
 const blockers=Object.entries(OPEN_GAPS).map(([profile,reason])=>({profile,...reason,cells:pending.filter(x=>x.profile===profile).map(x=>x.key)})).filter(b=>b.cells.length);
 return {scenario_count:c.scenario_count,cell_count:c.cell_count,fully_bound_scenarios:c.fully_bound_scenarios,bound_cells:c.bound_cells,partial_cells:c.partial_cells,unbound_cells:c.unbound_cells,blockers,unclassified:pending.filter(x=>!Object.hasOwn(OPEN_GAPS,x.profile)).map(x=>x.key),execution_authorized:false,verdict:'WIRING_REVIEW_ONLY'};
}
function assertReady(cells){
 check(Array.isArray(cells)&&cells.length>0&&cells.every(c=>c.ready&&handlers[c.profile]?.ready&&handlers[c.profile].module===c.module),'LOCAL_CAMPAIGN_ADAPTERS_INCOMPLETE');
 return true;
}
function executionOrder(cells){
 // Run F1 once per market before N31 consumes its exact report, without
 // replaying F1 or changing cell identities.
 const rest=cells.filter(c=>c.profile!=='N31'),fx=cells.filter(c=>c.profile==='N31');
 for(const c of fx)check(rest.filter(x=>x.profile==='N39F1'&&x.market===c.market).length===1,'LOCAL_CAMPAIGN_N31_F1_DEPENDENCY');
 return [...rest,...fx];
}
async function runAll({env,identity,getHealth}){
 const inventory=expand();
 assertReady(inventory);const cells=executionOrder(inventory),refundProofs=new Map();
 const cache=env.KOMERCE_RECIPE_CACHE;check(typeof cache==='string'&&path.isAbsolute(cache),'LOCAL_CAMPAIGN_CACHE_REQUIRED');
 const pending=path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json');
 check(!fs.existsSync(pending),'LOCAL_CAMPAIGN_PENDING_STOCK_RECONCILIATION');
 const out=path.join(cache,'g6-local-campaign-'+randomUUID());fs.mkdirSync(out,{recursive:false});
 const result={mode:'LOCAL_FULL_CAMPAIGN_TECHNICAL_ONLY',sha:identity.sha,db_fingerprint:identity.db_fingerprint,certified:false,external_effects:false,results:[],verdict:'NOT_PROVEN'};
 const save=()=>fs.writeFileSync(path.join(out,'campaign.json'),JSON.stringify(result,null,2));
 save();
 for(const cell of cells){
  await getHealth('/health/version');
  const h=handlers[cell.profile];check(h?.ready===true,'LOCAL_CAMPAIGN_HANDLER_NOT_READY');
  const run=require(h.module).run;check(typeof run==='function','LOCAL_CAMPAIGN_HANDLER_CONTRACT');
  try{
   if(cell.profile==='N31')check(refundProofs.has(cell.market),'LOCAL_CAMPAIGN_N31_F1_PROOF_REQUIRED');
   const proof=await run({env:{...env},identity,getHealth,market:cell.market,scenario:cell.profile,branch:cell.branch,configuration:cell.config,importPrefix:h.family==='IMPORT'||h.family==='MIXED_MULTI_PO',...(cell.profile==='N31'?{sharedRefundProof:refundProofs.get(cell.market)}:{})});
   check(proof?.sha===identity.sha&&proof.db_fingerprint===identity.db_fingerprint&&proof.market===cell.market&&proof.external_effects===false&&(proof.scenario_id===cell.profile||(Array.isArray(proof.results)&&proof.results.length===1&&proof.results[0].id===cell.profile&&proof.results[0].branch===cell.branch)),'LOCAL_CAMPAIGN_RESULT_SCOPE_DRIFT');
   if(cell.profile==='N39F1')refundProofs.set(cell.market,proof);
   result.results.push({key:cell.key,verdict:proof.verdict,report_sha256:createHash('sha256').update(JSON.stringify(proof)).digest('hex')});save();
  }catch(e){
   result.results.push({key:cell.key,verdict:'BLOCKED',reason:/^[A-Z0-9_]+$/.test(String(e.message))?e.message:'LOCAL_CAMPAIGN_CELL_FAILED'});save();throw e;
  }
 }
 result.verdict='LOCAL_CAMPAIGN_EXECUTED_REVIEW_REQUIRED';save();return result;
}
module.exports={expand,coverage,assertReady,runAll,handlers,executionOrder,closureReport,OPEN_GAPS};
