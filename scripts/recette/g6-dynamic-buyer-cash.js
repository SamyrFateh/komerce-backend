#!/usr/bin/env node
/** @komerce-arch-lite
 * @role g6-dynamic-buyer-cash-entrypoint
 * @domain orders
 * @layer script
 * @owner backend-core
 * @purpose Owner-only fresh M01/M02 staging replay up to real relay cash, never claim full M01.
 * @impact-areas staging-only
 */
'use strict';
const {marketProfile}=require('./canonical/market-profile');
const fs=require('node:fs'),path=require('node:path');
const {SCENARIO_STAGE_IDS,scenarioProfile,nextStageId}=require('./canonical/stage-registry');
const {bootstrapFreshScenario}=require('./canonical/fresh-buyer-bootstrap');
const {createRealBuyerCashAdapters}=require('./canonical/real-buyer-cash-adapters');
const {isNegative,classifyNegative}=require('./canonical/negative-scenarios');
const {runNegativeScenario}=require('./canonical/negative-runner');
const db=require('../../db');
const ROOT=path.resolve(__dirname,'../..');
const OUT=path.join(ROOT,'test-results/g6-dynamic-buyer-cash/report.json');
async function main({env=process.env}={}){
 fs.mkdirSync(path.dirname(OUT),{recursive:true});
 const state={schema:'komerce-g6-dynamic-buyer-cash/1',scenario_id:String(env.G6_CANONICAL_SCENARIO||'M01'),market:marketProfile(env).code,
  verdict:'NOT_PROVEN',full_chain_certified:false,production_permitted:false,stages:[],
  ...(env.G6_CANONICAL_SCENARIO==='M06'&&env.G6_M06_INPUT_MODE==='STAGING_REHEARSAL'
   ?{evidence_class:'STAGING_REHEARSAL_SIMULATED_ONLY',real_world_purchase_certified:false,
     real_world_physical_handover_certified:false}:{}),};
 const save=()=>fs.writeFileSync(OUT,JSON.stringify(state,null,2)+'\n');
 save();
 try{
  marketProfile(env);
  const scenario=scenarioProfile(env.G6_CANONICAL_SCENARIO);
  if(env.GITHUB_EVENT_NAME!=='issues'||env.GITHUB_ACTOR!==env.GITHUB_REPOSITORY_OWNER||
   env.GITHUB_REPOSITORY!=='SamyrFateh/komerce-backend'||env.KOMERCE_ENV!=='staging')
   throw Error('G6_DYNAMIC_OWNER_STAGING_GUARD');
  const adapters=createRealBuyerCashAdapters({db,env});
  // Scénarios négatifs N (G6-G4A) : Golden jusqu'au point d'arrêt, geste négatif, oracle PG lecture seule.
  if(isNegative(scenario)){
   const n=await runNegativeScenario({scenario,env,db,adapters});
   state.order_id=n.order_id||null;state.reference=n.reference||null;state.stages=n.stages;
   state.verdict=n.verdict;state.next_stage='CLEANUP_g6-cleanup-recette';
   save();return state;
  }
  const toStage=env.G6_DYNAMIC_TO_STAGE||'RELAY_CASH';
  if(!SCENARIO_STAGE_IDS[scenario].filter(x=>x!=='BUYER').includes(toStage))
   throw Error('G6_DYNAMIC_UNMIGRATED_TO_STAGE');
  let result;
  if(env.G6_V44_RESUME_SENT_RUN&&!env.G6_V44_RESUME_DRAFT_RUN)throw Error('V44_SENT_RESUME_DRAFT_REQUIRED');
  if(env.G6_V44_RESUME_DRAFT_RUN&&!env.G6_V44_RESUME_PAID_RUN)throw Error('V44_DRAFT_RESUME_CASH_REQUIRED');
  if(env.G6_V44_RESUME_PAID_RUN&&env.G6_V44_RESUME_SOURCE_RUN!=='47635359144')throw Error('V44_PAID_RESUME_SOURCE_REQUIRED');
  if(env.G6_V44_M06_RESUME_RUN){
   if(scenario!=='M06'||toStage!=='M06_SAV_ORACLE'||env.G6_V44_M06_NATIVE!=='1'||env.GITHUB_RUN_ATTEMPT!=='1'||env.G6_V44_RESUME_SOURCE_RUN)throw Error('V44_M06_RESUME_ENTRY_GUARD');
   const {context,checkpoints}=await adapters.importV44M06ManualPurchase();
   state.order_id=context.order_id;state.reference=context.order_reference;state.resume_source_run=env.G6_V44_M06_RESUME_RUN;save();
   result=await require('./canonical/dynamic-runner').executeBoundJourney({fromStage:env.G6_V44_M06_RECEIPT_RESUME_RUN==='48111383578'?'M06_RECEIVING':'M06_MANUAL_PURCHASE',toStage,context,checkpoints,adapters});
  }else if(env.G6_V44_RESUME_SOURCE_RUN==='47635359144'){
   if(scenario!=='M01'||toStage!=='HUB_SHIPMENT'||env.G6_V44_M01_NATIVE!=='1'||env.GITHUB_RUN_ATTEMPT!=='1')
    throw Error('V44_FRESH_RESUME_ENTRY_GUARD');
   const {context,checkpoint,cashCheckpoint,draftCheckpoint,sentCheckpoints}=await adapters.importV44FreshBuyer();
   state.order_id=context.order_id;state.reference=context.order_reference;
   state.buyer_source={run_id:checkpoint.source_run_id,staging_sha:checkpoint.source_staging_sha,evidence_sha256:checkpoint.evidence_sha256};
   save();
   if(env.G6_V44_RESUME_PAID_RUN){
    if(!cashCheckpoint)throw Error('V44_PAID_RESUME_PROOF_REQUIRED');
    state.cash_source={run_id:cashCheckpoint.source_run_id,staging_sha:cashCheckpoint.source_staging_sha,evidence_sha256:cashCheckpoint.evidence_sha256};
    save();
   }
   if(env.G6_V44_RESUME_DRAFT_RUN){
    if(!draftCheckpoint||!cashCheckpoint)throw Error('V44_DRAFT_RESUME_PROOF_REQUIRED');
    state.draft_source={run_id:draftCheckpoint.source_run_id,staging_sha:draftCheckpoint.source_staging_sha,evidence_sha256:draftCheckpoint.evidence_sha256};save();
   }
   const checkpoints=[checkpoint,cashCheckpoint,draftCheckpoint,...sentCheckpoints].filter(Boolean);
   const fromStage=sentCheckpoints.length?'HUB_VENDOR_SIMULATION':draftCheckpoint?'HUB_COMMITMENT':cashCheckpoint?'HUB_PO':'RELAY_CASH';
   result=await require('./canonical/dynamic-runner').executeBoundJourney({fromStage,toStage,context,checkpoints,adapters});
  }else result=await bootstrapFreshScenario({scenario,toStage,adapters});
  state.order_id=result.order_id;state.reference=result.order_reference;
  state.stages=result.stages;state.chain_sha256=result.chain_sha256;
  const ids=SCENARIO_STAGE_IDS[scenario];
  state.next_stage=(scenario==='M01'?nextStageId(toStage):ids[ids.indexOf(toStage)+1])||'COMPLETED_'+scenario;
  state.verdict='G6_DYNAMIC_FRESH_'+toStage+'_CHROMIUM_PG_PASS_NOT_FULL_'+scenario;
  save();
  return state;
 }catch(err){
  state.verdict='BLOCKED';state.error=require("./canonical/observability").fullError(err);
  // M03 : un écran ou un produit manquant est un verdict explicite, jamais un contournement.
  const msg=String(err&&err.message||'');
  const gap=/G6_M03_(SCREEN_MISSING|PRODUCT_GAP)/.exec(msg)||(/G6_M03_ORDER_COLLECTED_BEFORE_IMPORT_DELIVERY/.test(msg)?[null,'PRODUCT_GAP']:null);
  if(state.scenario_id==='M03'&&gap){state.verdict=gap[1];state.detail=msg.slice(0,600)}
  // N : écran manquant, défaut produit ou prérequis absent = verdict explicite, jamais un contournement.
  const ng=isNegative(state.scenario_id)?classifyNegative(state.scenario_id,msg):null;
  if(ng){state.verdict=ng==='PREREQ_MISSING_MULTI_SKU'?ng:ng+'_'+state.scenario_id;state.detail=msg.slice(0,600)}
  try{const b=JSON.parse(fs.readFileSync(path.join(ROOT,'test-results/g6-p2-buyer-order/report.json'),'utf8'));state.reference=state.reference||b.order?.reference||null}catch(_){}
  save();throw err;
 }finally{await db.pool.end();}
}
if(require.main===module)main().catch(e=>{console.error('[G6_DYNAMIC] '+e.message);process.exitCode=2});
module.exports={main};
