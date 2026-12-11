/** @komerce-arch-lite
 * @role g6-local-relay-edges-injection-proposal
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Isolated injection diff proposal for GPT (campaign-local-stock.js, registry, CLI, PS); not loaded at runtime.
 * @impact-areas recette
 */
'use strict';
const INJECTION_DIFF=`
--- campaign-registry.js (handlers)
+ const edges=require('./campaign-relay-edges');
+ N21:{family:'LOCAL_STOCK',module:'./campaign-relay-edges',scope:'LOCAL_RELAY_EDGE_CANDIDATE_RUNTIME_QUALIFICATION_REQUIRED',ready:false}, // idem N22,N23,N24,N29,N32,N25,N26b (profile key of branch N26b)
--- campaign-local-stock.js
  after pass('LOCAL_RELAY_AVAILABLE',...) for N21/N22/N23/N24/N29/N32:
+ if(edges.SCENARIOS.includes(scenario)&&edges.CELLS[scenario].checkpoint==='LOCAL_RELAY_AVAILABLE'){
+   const r=await edges.run({scenario,db,order,actors:{agent:relay,...},fixture,identity,stage,pass,probe,read,attest,shot,oracles,negative:req('./scripts/recette/canonical/negative-scenarios'),syntheticCode,last4,wrongCodes,realCode,persistIntents});
+   report.edges=r;assertFinished();...return report;}
  after pass('LOCAL_CLIENT_PICKUP',...) for N25/N26b: same call with d.sav={doubleIntake,decideCompensation}, d.stock.
  N22 requires fixture.second_order (second relay A/B order); N24 requires actors.agent2.
--- recipe-cli.js / komerce.ps1: no change needed beyond campaign selection of the 24 cells (boundCells()).
`;
module.exports={INJECTION_DIFF};
