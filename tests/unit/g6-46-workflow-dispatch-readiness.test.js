/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.resolve(__dirname,'../..');
const matrix=JSON.parse(fs.readFileSync(path.join(ROOT,'docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json'),'utf8'));
const workflow=fs.readFileSync(path.join(ROOT,'.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml'),'utf8');
const n34Workflow=fs.readFileSync(path.join(ROOT,'.github/workflows/staging-g6-n34-unified.yml'),'utf8');
const resolver=workflow.split('\n').find(x=>x.includes('G6_CANONICAL_SCENARIO:'))||'';
const isTitle=(id,mk)=>workflow.includes("github.event.issue.title == '[staging-op] g6-dynamic-fresh-full-"+id+'-'+mk+"'");
const hasBranch=id=>resolver.includes("contains(github.event.issue.title, '-full-"+id+"-') && '"+id+"'");
const alias=x=>{
 if(x.id==='M04')return [{id:'M01',markets:['CM']}];
 if(x.id==='M05')return [{id:'M01',markets:['CG']}];
 if(x.id==='N26')return ['N26a','N26b'].map(id=>({id,markets:x.markets}));
 if(x.id==='N39')return ['N39F1','N39F2','N39F3'].map(id=>({id,markets:x.markets}));
 return [{id:x.id,markets:x.markets}];
};
describe('G6 — 46 scenarios: matrix → true workflow dispatch and declared blockers',()=>{
 test('the business source remains exactly M01-M06 + N01-N40, no shadow registry',()=>{
  expect(matrix.scenarios.map(x=>x.id)).toEqual([
   ...Array.from({length:6},(_,i)=>'M'+String(i+1).padStart(2,'0')),
   ...Array.from({length:40},(_,i)=>'N'+String(i+1).padStart(2,'0'))
  ]);
  expect(new Set(matrix.scenarios.map(x=>x.id)).size).toBe(46);
 });
 test('46 scenario IDs have an explicit technical dispatch (not a métier PASS), including M06 KM',()=>{
  expect(matrix.scenarios).toHaveLength(46);
  for(const scenario of matrix.scenarios){
   for(const caseId of alias(scenario)){
    if(caseId.id==='N34'){
     for(const market of caseId.markets)expect(n34Workflow).toContain("g6-dynamic-fresh-full-N34-"+market+"'");
     expect(n34Workflow).toContain('node scripts/recette/g6-n34-final-verdict.js');
     continue;
    }
    for(const market of caseId.markets)
     expect(isTitle(caseId.id,market)).toBe(true);
    // The buyer orchestrator must receive the real ID. Otherwise the issue
    // title can be accepted while the job silently runs default M01.
    if(caseId.id!=='M01')expect(hasBranch(caseId.id)).toBe(true);
   }
  }
 });
 test('M06 KM uses the standard campaign title and retains operator-proof guardrails',()=>{
  expect(isTitle('M06','KM')).toBe(true);
  expect(hasBranch('M06')).toBe(true);
  expect(workflow).not.toContain('g6-m06-certify-KM');
  expect(workflow).toContain("github.event.issue.title == '[staging-op] g6-dynamic-fresh-full-M06-KM' && 'M06_SAV_ORACLE'");
  const rehearsalTitles = "(github.event.issue.title == '[staging-op] g6-m06-rehearsal-KM' || (github.event.issue.title == '[staging-op] g6-v44-m06-rehearsal-KM' || (github.event.issue.title == '[staging-op] g6-v44-resume-KUUIL5C-M06-KM' && github.run_attempt == 1)))";
  const preflight = workflow.split('\n').find((line,i,lines)=>lines[i-1]?.includes('Validate real operator facts OR explicit simulated M06 rehearsal before buyer'));
  expect(preflight.trim()).toBe("if: github.event.issue.title == '[staging-op] g6-dynamic-fresh-full-M06-KM' || "+rehearsalTitles);
  expect(workflow).toContain('if: '+rehearsalTitles);
  expect(workflow).toContain(rehearsalTitles+" && 'M06_SAV_ORACLE'");
  expect(workflow).toContain("G6_V44_M06_RESUME_RUN: ${{ github.event.issue.title == '[staging-op] g6-v44-resume-KUUIL5C-M06-KM' && '47927116608' || '' }}");
  expect(workflow).toContain('Authenticate exact M06 KUUIL5C checkpoint archive');
  expect(workflow.indexOf('node scripts/recette/g6-m06-input-preflight.js')).toBeLessThan(workflow.indexOf('node scripts/recette/g6-dynamic-buyer-cash.js'));
  for(const name of ['G6_M06_ACTUAL_PURCHASE_CAPTURE','G6_M06_PAYMENT_AUTHORIZATION_PROOF',
    'G6_M06_RECEIPT_PROOF_REF','G6_M06_COMBOX_PROOF_REF','G6_M06_FORWARDER_NAME',
    'G6_M06_TRANSPORT_MODE','G6_M06_HANDOVER_PROOF_REF'])
    expect(workflow).toContain(name+": ${{ github.event.issue.title == '[staging-op] g6-dynamic-fresh-full-M06-KM' && secrets."+name+" || '' }}");
  expect(workflow).toContain('g6-m06-input-preflight.js');
   expect(workflow).toContain("github.event.issue.title == '[staging-op] g6-m06-rehearsal-KM'");
   expect(resolver).toContain(rehearsalTitles+" && 'M06'");
   expect(workflow).toContain('m06-staging-rehearsal-inputs.js');
});
test('N39 phases, N26 branches and G5A route/SOI options are never replaced by M01 fallback',()=>{
  for(const id of ['N39F1','N39F2','N39F3','N26a','N26b','N01','N02','N03','N05','N06'])
   expect(hasBranch(id)).toBe(true);
  for(const mk of ['KM','CM','CG']){
   expect(isTitle('N03-ROUTE',mk)).toBe(true);
   expect(isTitle('N05-SOI',mk)).toBe(true);
  }
  expect(workflow).toMatch(/G6_G5A_NEGATIVE_BRANCH:.*ROUTE_MISSING.*SOI_INCOMPLETE/);
  expect(resolver).toContain("|| 'M01' }}");
  for(const id of ['N39F1','N39F2','N39F3'])
   expect(resolver.indexOf("'-full-"+id+"-'")).toBeLessThan(resolver.lastIndexOf("|| 'M01'"));
 });
 test('strict owner-only staging guard and shared serialization cannot regress',()=>{
  expect(workflow).toContain("github.actor == github.repository_owner");
  expect(workflow).toContain("github.event.issue.user.login == github.repository_owner");
  expect(workflow).toContain("group: komerce-g6-canonical-real-transaction");
  expect(workflow).toContain("cancel-in-progress: false");
  expect(workflow).toContain("node scripts/recette/target-guard.js");
  expect(workflow).toContain("E2E_EXPECTED_DEPLOY_SHA");
  expect(workflow).toContain("node scripts/recette/g6-negative-g5a-storefront-chromium.js");
  expect(workflow).toContain("node scripts/recette/g6-negative-n06-price-changed-chromium.js");
  expect(workflow).toContain("node scripts/recette/g6-dynamic-buyer-cash.js");
 });
});
