/** @komerce-arch-lite
 * @role g6-local-recipe-m06-on-p16-runner
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Entry of the explicit M06-on-P16 replay (prepare|test|resume|retest|readback): the unchanged M06 adapters run retargeted to P16 by the loader installed by M06-P16-Guard; fixtures only through the native routes, no business SQL.
 * @impact-areas recette, safety
 */
'use strict';
const m=require('../orchestrator/m06-on-p16.cjs');
const cmd=process.argv[2];
const fail=c=>{console.error(c);process.exitCode=1;};
(async()=>{
 m.assertQualified({command:process.env.KOMERCE_M06_P16_COMMAND,target:process.env.KOMERCE_M06_P16_TARGET,recipe:process.env.KOMERCE_M06_P16_RECIPE});
 if(!m.COMMANDS.includes(cmd))throw Object.assign(Error('LOCAL_M06_P16_COMMAND_UNKNOWN'),{code:'LOCAL_M06_P16_COMMAND_UNKNOWN'});
 if(process.env.KOMERCE_RECIPE_RUNTIME_SHA!==require('../orchestrator/target-registry.cjs').getTarget('P16').sha)throw Object.assign(Error('LOCAL_M06_P16_RUNTIME_PIN_MISMATCH'),{code:'LOCAL_M06_P16_RUNTIME_PIN_MISMATCH'});
 const cli=require('../recipe-cli.js');
 if(cmd==='readback'){
  const identity=await cli.status();
  const j=require('../m06-complete-journey').journalState(process.env.KOMERCE_RECIPE_CACHE,identity);
  return {...identity,mode:'LOCAL_M06_P16_READBACK',writes:0,checkpoints:j?{dir:j.dir,completed:j.state.completed.length,pending:j.state.pending?.stage_id||null}:null};
 }
 return cli.main([cmd,'M06']);
})().then(r=>{console.log(JSON.stringify(r,null,2));if(r&&r.verdict&&r.verdict!=='PASS'&&/FAIL/.test(String(r.verdict)))process.exitCode=20;})
 .catch(e=>fail(/^LOCAL_SHA_DRIFT:attendu=[a-f0-9]{40} observe=\S*$/.test(String(e.message))?String(e.message):/^LOCAL_[A-Z0-9_]+$/.test(String(e.message).split(':')[0])?String(e.message).split(':')[0]:'LOCAL_M06_P16_FAILED'));
