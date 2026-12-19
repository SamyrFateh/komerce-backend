/** @komerce-arch-lite
 * @role local-recipe-exit-codes
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Distinct process exit codes: certified vs runner-OK-but-not-proven vs FAIL vs BLOCKED, so promotion gates cannot read NOT_PROVEN as success.
 * @impact-areas recette, safety
 */
'use strict';
const EXIT=Object.freeze({CERTIFIED:0,RUNNER_ERROR:1,NOT_PROVEN:10,FAIL:20,BLOCKED:30});
/** rows: report rows ({state}); certifiedOk: verdict computed by the runner (all lots PASS/ACQUIS, guards green). */
function exitCodeFor({rows=[],certifiedOk=false,fatal=false}){
 if(fatal&&!rows.some(r=>r.state==='FAIL'||r.state==='BLOCKED'))return rows.length?EXIT.RUNNER_ERROR:EXIT.RUNNER_ERROR;
 if(rows.some(r=>r.state==='FAIL'))return EXIT.FAIL;
 if(rows.some(r=>r.state==='BLOCKED'))return EXIT.BLOCKED;
 return certifiedOk?EXIT.CERTIFIED:EXIT.NOT_PROVEN;
}
const NAME=Object.fromEntries(Object.entries(EXIT).map(([k,v])=>[v,k]));
module.exports={EXIT,NAME,exitCodeFor};
