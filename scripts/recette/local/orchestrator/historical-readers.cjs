/** @komerce-arch-lite
 * @role local-recipe-historical-readers
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Read-only readers of historical recipe proofs (committed summaries and run reports in the local cache) producing consolidation evidence; no execution, no replay.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const REPO=path.resolve(__dirname,'..','..','..','..');
const H18='docs/recette/handovers/2026-12-18/';
const ev=(o)=>({target:'M06',proofKind:'REAL',market:null,actor:null,version:null,instance:null,...o});
/** committed P15bis dry-run summary : 82/82 ; DRY_RUN, never a real-proof PASS */
function p15(root=REPO){
 const f=path.join(root,H18,'p15bisout/RESULT-SUMMARY.json');if(!fs.existsSync(f))return [ev({recipe:'P15-DRYRUN',step:'RESULT_SUMMARY',state:'NOT_EXECUTED',reason:'SUMMARY_FILE_ABSENT',at:'2026-12-18T00:00:00Z'})];
 const b=fs.readFileSync(f),j=JSON.parse(b.toString('utf8'));
 const ok=j.verdict==='P15_DRY_RUN_TARGETED_PASS'&&j.passed===j.total&&j.businessWrites===0&&j.checkpointWrites===0&&Array.isArray(j.pg?.drift)&&j.pg.drift.length===0;
 return [ev({recipe:'P15-DRYRUN',step:'DRY_RUN_82_82',state:ok?'ACQUIS':'RESERVE',proofKind:'DRY_RUN',proofHash:sha(b),runId:'P15BIS-20261218',at:'2026-12-18T23:00:00Z',units:j.passed,reason:ok?undefined:'SUMMARY_NOT_CONSISTENT',source:f.slice(root.length+1)})];
}
/** G6 ledger : not a verdict source ; partial evidence is a RESERVE, absent evidence NOT_EXECUTED (never PASS). */
function g6Ledger(root=REPO){
 const f=path.join(root,'docs/recette/G6_46_EVIDENCE_LEDGER.json');if(!fs.existsSync(f))return [];
 const j=JSON.parse(fs.readFileSync(f,'utf8'));
 return j.scenarios.map(s=>{const e=s.evidence||[];return ev({recipe:'G6-LEDGER',step:s.id,state:e.length?'RESERVE':'NOT_EXECUTED',reason:e.length?'PARTIAL_SCOPE:'+e.map(x=>x.scope).join('+'):'NOT_YET_RECONCILED',runId:'G6-LEDGER',at:j.as_of+'T00:00:00Z',source:'G6_46_EVIDENCE_LEDGER.json'});});
}
/** generic run reports in the cache : rows[{id,state}] ; unreadable or absent => NOT_EXECUTED with a precise reason */
function cacheReports(recipe,prefix,{cache,target='M06'}){
 const miss=r=>[ev({recipe,step:'RUN_REPORT',target,state:'NOT_EXECUTED',reason:r,runId:'-',at:'2026-12-19T00:00:00Z'})];
 if(!cache||!fs.existsSync(cache))return miss('CACHE_ABSENT_ON_THIS_MACHINE');
 const dirs=fs.readdirSync(cache).filter(d=>d.startsWith(prefix)).sort();
 if(!dirs.length)return miss('NO_REPORT_WITH_PREFIX_'+prefix);
 const out=[];
 for(const d of dirs.slice(-3)){
  const f=path.join(cache,d,'report.json');if(!fs.existsSync(f))continue;
  let j;try{j=JSON.parse(fs.readFileSync(f,'utf8'));}catch{out.push(ev({recipe,step:d,target,state:'RESERVE',reason:'REPORT_UNREADABLE',runId:d,at:'2026-12-19T00:00:00Z'}));continue;}
  const rows=Array.isArray(j.rows)?j.rows:Array.isArray(j.checks)?j.checks:null;
  const at=fs.statSync(f).mtime.toISOString();
  if(!rows){out.push(ev({recipe,step:d,target,state:'RESERVE',reason:'REPORT_SHAPE_UNKNOWN',runId:d,at,proofHash:sha(fs.readFileSync(f))}));continue;}
  for(const r of rows){const st=['PASS','ACQUIS','FAIL','BLOCKED','RESERVE','NOT_EXECUTED'].includes(r.state)?r.state:(r.ok===true?'PASS':r.ok===false?'FAIL':null);
   if(!st)continue;out.push(ev({recipe,step:String(r.id||r.name||r.check),target,state:st,reason:r.reason||(st==='PASS'||st==='ACQUIS'?undefined:'ROW_'+st),runId:d,at,proofHash:sha(JSON.stringify(r))}));}
 }
 return out.length?out:miss('REPORTS_WITHOUT_ROWS');
}
const READERS=Object.freeze({
 'p15-summary':{read:(o)=>p15(o.root)},
 'g6-ledger':{read:(o)=>g6Ledger(o.root)},
 'cache-p13':{read:(o)=>cacheReports('P13-M06-FINAL','p13-',o)},
 'cache-p14':{read:(o)=>cacheReports('P14BIS-MARKET-RO','p14-market-readonly-',o)},
 'cache-ux':{read:(o)=>cacheReports('V44-ERGO-AUDIT','v44-ux-audit',o)},
 'cache-guide':{read:(o)=>cacheReports('V44-PANEL-GUIDE','v44-guided',o)},
 'cache-links':{read:(o)=>cacheReports('V44-LINK-CENSUS','v44-link',o)}
});
module.exports={READERS,p15,g6Ledger,cacheReports};
