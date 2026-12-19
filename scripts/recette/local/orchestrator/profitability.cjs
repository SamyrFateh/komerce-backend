/** @komerce-arch-lite
 * @role local-recipe-profitability-evidence
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Judge the profitability decision of the economic cockpit from real observations only; never fabricates a decision, RESERVE with an exact justification otherwise.
 * @impact-areas recette, economic-cost-references
 */
'use strict';
const MIN_OBSERVATIONS=3;
const COUNT_KEYS=['observationCount','observations','sourceObservations','matureOrders','matureOrderCount','orderCount'];
const num=v=>typeof v==='number'?v:(v&&typeof v==='object'&&typeof v.count==='number'?v.count:Array.isArray(v)?v.length:null);
function observationCount(evidence){
 if(!evidence||typeof evidence!=='object')return null;
 for(const k of COUNT_KEYS)if(Object.hasOwn(evidence,k)){const n=num(evidence[k]);if(n!==null)return n;}
 for(const v of Object.values(evidence))if(v&&typeof v==='object'&&!Array.isArray(v))for(const k of COUNT_KEYS)if(Object.hasOwn(v,k)){const n=num(v[k]);if(n!==null)return n;}
 return null;
}
/** evidence = model.profitability.periodDecisionEvidence ; recorded = cockpit recorded balance ({decisional}). */
function evaluate(evidence,recorded,{min=MIN_OBSERVATIONS}={}){
 const n=observationCount(evidence),decisional=(evidence&&evidence.decisional===true)||(recorded&&recorded.decisional===true);
 const keys=evidence&&typeof evidence==='object'?Object.keys(evidence).slice(0,20):[];
 if(n===null)return {state:'RESERVE',reason:'P16_PROFITABILITY_EVIDENCE_SHAPE_UNKNOWN',detail:{evidenceKeys:keys,needed:'observation count field among '+COUNT_KEYS.join(',')}};
 if(n<min||!decisional)return {state:'RESERVE',reason:'P16_NON_DECISIONAL_NO_SOURCE_OBSERVATIONS',detail:{observations:n,required:min,decisional:!!decisional,closure:'creer des commandes matures de fixture P16 par les parcours natifs sur la periode, puis rejeu cible P16.4 PROFITABILITY_RESULT'}};
 return {state:'PASS',detail:{observations:n,required:min,decisional:true,basis:evidence.basis||null,periodStart:evidence.periodStart||null}};
}
module.exports={MIN_OBSERVATIONS,observationCount,evaluate};
