'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const {
  normalizeJobs,
  gateImpact,
  computeReuse,
  computeHistoryReuse,
  parseProofCoordinates,
  crossBaseCompatibility,
  proofSelectionCovers,
} = require('../../scripts/ci-gate-reuse');

const greenJobs = normalizeJobs({ jobs: [
  { name:'Backend gates', conclusion:'failure' },
  { name:'Migration and schema gates', conclusion:'success' },
  { name:'From-scratch DB + integration + E2E API', conclusion:'success' },
  { name:'Dashboard canonical gates', conclusion:'success' },
  { name:'Boutique source gates', conclusion:'skipped' },
  { name:'Governance and feature-first gates', conclusion:'success' },
  { name:'Isolated provider contract proof gates', conclusion:'skipped' },
] });

describe('CI per-gate green proof reuse', () => {
  test('maps delta scope to gate impact', () => {
    expect(gateImpact({
      backend:true,
      golden:false,
      migrations:false,
      dbRebuildRequired:false,
      integrationRequired:false,
      e2eApiRequired:false,
      dashboard:false,
      boutique:false,
      governance:true,
      providerProofOnly:false,
    })).toEqual({
      backend:true,
      migrations:false,
      from_scratch:false,
      dashboard:false,
      boutique:false,
      governance:true,
      provider_contracts:false,
    });
  });

  test('reuses green DB gates after a backend-only repair delta', () => {
    const result = computeReuse({
      previousHead:'old',
      currentHead:'new',
      currentBase:'base',
      jobs:greenJobs,
      ancestor:true,
      baseContained:true,
      scope:{
        backend:true,
        golden:false,
        migrations:false,
        dbRebuildRequired:false,
        integrationRequired:false,
        e2eApiRequired:false,
        dashboard:false,
        boutique:false,
        governance:true,
        providerProofOnly:false,
      },
    });

    expect(result.reuse.backend).toBe(false);
    expect(result.reuse.migrations).toBe(true);
    expect(result.reuse.from_scratch).toBe(true);
    expect(result.reuse.dashboard).toBe(true);
    expect(result.reuse.governance).toBe(false);
  });

  test('never reuses a previously failed or skipped job', () => {
    const result = computeReuse({
      previousHead:'old',
      currentHead:'new',
      currentBase:'base',
      jobs:greenJobs,
      ancestor:true,
      baseContained:true,
      scope:{
        backend:false, golden:false, migrations:false,
        dbRebuildRequired:false, integrationRequired:false, e2eApiRequired:false,
        dashboard:false, boutique:false, governance:false, providerProofOnly:false,
      },
    });
    expect(result.reuse.backend).toBe(false);
    expect(result.reuse.boutique).toBe(false);
    expect(result.reuse.provider_contracts).toBe(false);
  });

  test('migration delta invalidates migration and from-scratch reuse', () => {
    const result = computeReuse({
      previousHead:'old',
      currentHead:'new',
      currentBase:'base',
      jobs:greenJobs,
      ancestor:true,
      baseContained:true,
      scope:{
        backend:false, golden:false, migrations:true,
        dbRebuildRequired:true, integrationRequired:true, e2eApiRequired:false,
        dashboard:false, boutique:false, governance:true, providerProofOnly:false,
      },
    });
    expect(result.reuse.migrations).toBe(false);
    expect(result.reuse.from_scratch).toBe(false);
  });

  test.each([
    ['previous-head-not-ancestor', false, true],
    ['current-base-not-contained-in-previous-head', true, false],
  ])('fails closed on ancestry proof: %s', (reason, ancestor, baseContained) => {
    const result = computeReuse({
      previousHead:'old',
      currentHead:'new',
      currentBase:'base',
      jobs:greenJobs,
      ancestor,
      baseContained,
      scope:{},
    });
    expect(result.reason).toBe(reason);
    expect(Object.values(result.reuse).every(value => value === false)).toBe(true);
  });
});


describe('CI coverage proof reuse', () => {
  const allGreenJobs = normalizeJobs({ jobs: [
    { name:'Backend gates', conclusion:'success' },
    { name:'Migration and schema gates', conclusion:'success' },
    { name:'From-scratch DB + integration + E2E API', conclusion:'success' },
    { name:'Dashboard canonical gates', conclusion:'success' },
    { name:'Boutique source gates', conclusion:'success' },
    { name:'Governance and feature-first gates', conclusion:'success' },
    { name:'Isolated provider contract proof gates', conclusion:'success' },
  ] });

  test('reuses coverage proof for test-only delta while backend itself still reruns', () => {
    const result = computeReuse({
      previousHead:'old', currentHead:'new', currentBase:'base',
      jobs:allGreenJobs, ancestor:true, baseContained:true,
      scope:{
        backend:true, backendSource:false, golden:false, migrations:false,
        dbRebuildRequired:false, integrationRequired:false, e2eApiRequired:false,
        dashboard:false, boutique:false, governance:true, providerProofOnly:false,
      },
    });
    expect(result.reuse.backend).toBe(false);
    expect(result.reuseCoverage).toBe(true);
    expect(result.coverageReason).toBe('previous-green-coverage-reused-no-source-delta');
  });

  test('never reuses coverage when instrumented backend source changed', () => {
    const result = computeReuse({
      previousHead:'old', currentHead:'new', currentBase:'base',
      jobs:allGreenJobs, ancestor:true, baseContained:true,
      scope:{
        backend:true, backendSource:true, golden:false, migrations:false,
        dbRebuildRequired:false, integrationRequired:false, e2eApiRequired:false,
        dashboard:false, boutique:false, governance:true, providerProofOnly:false,
      },
    });
    expect(result.reuseCoverage).toBe(false);
    expect(result.coverageReason).toBe('latest-delta-touches-instrumented-source');
  });

  test('fails closed for coverage without a previous green backend proof', () => {
    const result = computeReuse({
      previousHead:'old', currentHead:'new', currentBase:'base',
      jobs:greenJobs, ancestor:true, baseContained:true,
      scope:{ backend:true, backendSource:false },
    });
    expect(result.reuseCoverage).toBe(false);
    expect(result.coverageReason).toBe('previous-coverage-not-green');
  });
});


describe('CI durable per-gate proof across skipped runs',()=>{
  const candidate=(head,jobs,scope={},extra={})=>({previousHead:head,runId:1,jobs:normalizeJobs({jobs}),scope,ancestor:true,baseContained:true,...extra});
  const db='From-scratch DB + integration + E2E API';
  const migrations='Migration and schema gates';
  const dashboard='Dashboard canonical gates';
  const check=candidates=>computeHistoryReuse({currentHead:'C',currentBase:'base',candidates});
  test('A green → B reused → C documentation: DB proof remains A, dashboard B',()=>{
    const r=check([
      candidate('B',[{name:db,conclusion:'skipped'},{name:migrations,conclusion:'skipped'},{name:dashboard,conclusion:'success'}],{changedFiles:['docs/contract/DEBT.md']}),
      candidate('A',[{name:db,conclusion:'success'},{name:migrations,conclusion:'success'},{name:dashboard,conclusion:'success'}],{changedFiles:['docs/contract/DEBT.md','tests/unit/one.test.js'],backend:true}),
    ]);
    expect(r.reuse.from_scratch).toBe(true);
    expect(r.reuse.migrations).toBe(true);
    expect(r.proofHeads).toMatchObject({from_scratch:'A',migrations:'A',dashboard:'B'});
  });
  test('does not cross a newer failed DB job',()=>{
    const r=check([candidate('B',[{name:db,conclusion:'failure'}]),candidate('A',[{name:db,conclusion:'success'}])]);
    expect(r.reuse.from_scratch).toBe(false);expect(r.reasons.from_scratch).toBe('previous-job-not-green');
  });
  test('invalidates old DB proof on a migration since A, even if B skipped',()=>{
    const r=check([candidate('B',[{name:db,conclusion:'skipped'}]),candidate('A',[{name:db,conclusion:'success'}],{dbRebuildRequired:true})]);
    expect(r.reuse.from_scratch).toBe(false);
  });
  test('no proof from divergent history or changed proof engine',()=>{
    const r=check([candidate('B',[{name:db,conclusion:'success'}],{}, {ancestor:false}),candidate('A',[{name:db,conclusion:'success'}],{changedFiles:['.github/workflows/pr-enforcement.yml']})]);
    expect(r.reuse.from_scratch).toBe(false);
  });
  test('skipped-only history never qualifies',()=>{
    expect(check([candidate('B',[{name:db,conclusion:'skipped'}])]).reuse.from_scratch).toBe(false);
  });
});

test('un changement du runner de preuve DB invalide la preuve historique',()=>{
 const r=computeHistoryReuse({currentHead:'C',currentBase:'base',candidates:[{previousHead:'A',runId:1,ancestor:true,baseContained:true,scope:{changedFiles:['scripts/integration-impact-scope.js']},jobs:normalizeJobs({jobs:[{name:'From-scratch DB + integration + E2E API',conclusion:'success'}]})}]});
 expect(r.reuse.from_scratch).toBe(false);
 expect(r.reasons.from_scratch).toBe('proof-contract-changed');
});


describe('CI — proven forward main sync',()=>{
  const db='From-scratch DB + integration + E2E API';
  const migrations='Migration and schema gates';
  const h='a'.repeat(40), b='b'.repeat(40);
  const scope={changedFiles:['migrations/458.sql','services/hub.js'],migrationFiles:['migrations/458.sql'],
    migrations:true,dbRebuildRequired:true,integrationRequired:true,e2eApiRequired:true};
  const full=()=>({mode:'full'});
  const compatible=(deltaScope={},baseDeltaScope={},currentScope=scope,previousScope=scope)=>
    crossBaseCompatibility({previousScope,currentScope,deltaScope,baseDeltaScope,integrationImpact:full,e2eImpact:full});
  const candidate=(compat,extra={})=>({previousHead:'old',runId:10,ancestor:true,baseContained:false,
    baseSync:{verified:true,previousBase:b,compatible:compat},scope:{},jobs:normalizeJobs({jobs:[
      {name:db,conclusion:'success'},{name:migrations,conclusion:'success'},
    ]}),...extra});
  const check=c=>computeHistoryReuse({currentHead:'new',currentBase:'main',candidates:[c]});
  test('base coords exact, repeated env lines allowed; ambiguous/missing values rejected',()=>{
    const log='2026-11-29T15:48:00.000Z   HEAD_SHA: '+h+'\n2026-11-29T15:48:00.000Z   BASE_SHA: '+b+'\n  BASE_SHA: '+b+'\n';
    expect(parseProofCoordinates(log,h)).toEqual({head:h,base:b});
    expect(parseProofCoordinates(log+'  BASE_SHA: '+'c'.repeat(40),h)).toBeNull();
    expect(parseProofCoordinates(log,'d'.repeat(40))).toBeNull();
    expect(parseProofCoordinates('HEAD_SHA: '+h,h)).toBeNull();
  });
  test('main advances only generated projections: DB/migration proof survives',()=>{
    const delta={changedFiles:['docs/FEATURE_360.json','docs/BUSINESS_FEATURE_GRAPH.md'],governance:true};
    const result=check(candidate(compatible(delta,delta),{scope:delta}));
    expect(result.reuse.from_scratch).toBe(true);
    expect(result.reuse.migrations).toBe(true);
    expect(result.proofHeads.from_scratch).toBe('old');
  });
  test('base sync cannot skip proof without verified provenance',()=>{
    expect(check(candidate(compatible(),{baseSync:null})).reuse.from_scratch).toBe(false);
    expect(check(candidate(compatible(),{ancestor:false})).reuse.from_scratch).toBe(false);
  });
  test('migration in main or changed schema invalidates DB and migration proofs',()=>{
    const delta={changedFiles:['migrations/459.sql'],migrations:true,dbRebuildRequired:true};
    const result=check(candidate(compatible(delta,delta),{scope:delta}));
    expect(result.reuse.from_scratch).toBe(false);
    expect(result.reuse.migrations).toBe(false);
  });
  test('runtime dependency change cannot inherit DB evidence across main',()=>{
    const delta={changedFiles:['services/shared-read.js']};
    expect(check(candidate(compatible(delta,delta),{scope:delta})).reuse.from_scratch).toBe(false);
  });
  test('new required E2E proof cannot inherit a prior integration-only job',()=>{
    expect(compatible({}, {},scope,{...scope,e2eApiRequired:false}).from_scratch).toBe(false);
  });
  test('absorbed PR file: earlier full proof covers new targeted proof; missing suite never does',()=>{
    expect(proofSelectionCovers({mode:'full'},{mode:'targeted',suites:['a']},'suites')).toBe(true);
    expect(proofSelectionCovers({mode:'targeted',suites:['a']},{mode:'targeted',suites:['a','b']},'suites')).toBe(false);
    expect(proofSelectionCovers({mode:'skip'},{mode:'full'},'suites')).toBe(false);
  });
});


describe('CI exact HEAD repeated dispatch, no artificial proof',()=>{
 const head='a'.repeat(40),base='b'.repeat(40);
 const green=normalizeJobs({jobs:[
   {name:'Backend gates',conclusion:'success'},
   {name:'Dashboard canonical gates',conclusion:'success'},
   {name:'Governance and feature-first gates',conclusion:'success'},
   {name:'From-scratch DB + integration + E2E API',conclusion:'success'},
   {name:'Migration and schema gates',conclusion:'success'},
 ]});
 const candidate=(extra={})=>({previousHead:head,runId:17,jobs:green,scope:{changedFiles:[]},ancestor:true,baseContained:true,provenBase:base,...extra});
 const check=c=>computeHistoryReuse({currentHead:head,currentBase:base,candidates:[c]});
 test('same exact HEAD and base preserves code-only green gates, rechecks metadata-sensitive ones',()=>{
  const r=check(candidate());
  expect(r.reuse.dashboard).toBe(true);
  expect(r.reuse.from_scratch).toBe(true);
  expect(r.reuse.migrations).toBe(true);
  // Backend no longer reads PR metadata (touched-tests moved to the metadata gate).
  expect(r.reuse.backend).toBe(true);
  expect(r.reuse.governance).toBe(false);
  expect(r.reuseCoverage).toBe(true);
  expect(r.proofRuns.dashboard).toBe(17);
 });
 test('no same-HEAD proof when executed base is absent or different',()=>{
  for(const provenBase of [null,'c'.repeat(40)]){
   const r=check(candidate({provenBase}));
   expect(Object.values(r.reuse).every(v=>v===false)).toBe(true);
   expect(r.reuseCoverage).toBe(false);
  }
 });
 test('cancelled or failed gate remains not reusable on identical code',()=>{
  const r=check(candidate({jobs:normalizeJobs({jobs:[
   {name:'Dashboard canonical gates',conclusion:'success'},
   {name:'Backend gates',conclusion:'cancelled'},
   {name:'Migration and schema gates',conclusion:'failure'},
  ]})}));
  expect(r.reuse.dashboard).toBe(true);
  expect(r.reuse.backend).toBe(false);
  expect(r.reuse.migrations).toBe(false);
  expect(r.reuseCoverage).toBe(false);
 });
});
