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
const BASIS='CANONICAL_MATURE_ORDER_PERIOD_DECISION';
function observationCount(e){return e?.basis===BASIS&&Number.isSafeInteger(e.matureOrderCount)&&e.matureOrderCount>=0?e.matureOrderCount:null;}
function evaluate(e,recorded,{min=MIN_OBSERVATIONS}={}){
 const n=observationCount(e),detail={observations:n,required:min,basis:e?.basis??null,periodStart:e?.periodStart??null,sourceStatus:e?.status??null,sourceReason:e?.reason??null,fullEconomicResult:false};
 const reserve=reason=>({state:'RESERVE',reason,detail});
 if(!e||e.basis!==BASIS||e.evaluationSnapshot!=='SEPARATE_CANONICAL_DECISION_READ'||e.fullEconomicResult!==false)return reserve('P16_PROFITABILITY_EVIDENCE_SHAPE_UNKNOWN');
 if(e.status==='NOT_DECISIONAL')return reserve('P16_CANONICAL_DECISION_NOT_READY');
 if(e.status!=='AVAILABLE_ON_MATURE_COHORT'||!['COVERED','UNCOVERED'].includes(e.gateStatus)||e.reason!==null||n===null)return reserve('P16_PROFITABILITY_EVIDENCE_SHAPE_UNKNOWN');
 if(!Number.isSafeInteger(min)||min<MIN_OBSERVATIONS||n<min)return reserve('P16_NON_DECISIONAL_NO_SOURCE_OBSERVATIONS');
 const money=v=>typeof v==='string'&&/^-?\d+\.\d{2}$/.test(v)&&Number.isFinite(Number(v));
 if(!money(e.contributionKmf)||!money(e.structureKmf)||Number(e.structureKmf)<=0||typeof e.coverageRatio!=='string'||!e.coverageRatio.trim()||!Number.isFinite(Number(e.coverageRatio)))return reserve('P16_DECISION_AMOUNTS_UNAVAILABLE');
 // A mature-cohort coverage decision is not a full economic result.
 return {state:'RESERVE',reason:'P16_FULL_ECONOMIC_RESULT_NOT_PROVEN',detail:{...detail,cohortDecisionVerified:true,gateStatus:e.gateStatus}};
}
module.exports={MIN_OBSERVATIONS,observationCount,evaluate};
