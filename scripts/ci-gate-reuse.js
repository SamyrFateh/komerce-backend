#!/usr/bin/env node
'use strict';

/**
 * Reuse previous green scoped CI jobs when the latest PR-head delta does not
 * intersect the gate's proof surface.
 *
 * Fail-closed rules:
 * - previous head must be an ancestor of current head;
 * - current base must be contained in previous head, or an independently
 *   verified forward base sync must preserve the particular proof surface;
 * - only a previous job with conclusion=success is reusable;
 * - any ambiguous/missing evidence yields reuse=false;
 * - gate impact is computed from the latest delta with the canonical
 *   pr-enforcement scope classifier.
 */

const fs = require('fs');
const cp = require('child_process');
const { classifyDiff } = require('./pr-enforcement-scope');
const fingerprint = require('./ci-input-fingerprint');

const JOBS = Object.freeze({
  backend: 'Backend gates',
  migrations: 'Migration and schema gates',
  from_scratch: 'From-scratch DB + integration + E2E API',
  dashboard: 'Dashboard canonical gates',
  boutique: 'Boutique source gates',
  governance: 'Governance and feature-first gates',
  provider_contracts: 'Isolated provider contract proof gates',
  // Reusable only on identical input fingerprint (tree + base + contract).
  preflight: 'Reproduce canonical PR preflight on exact head',
});
// Coverage is its own job: its proof no longer depends on the Backend conclusion.
const COVERAGE_JOB = 'Unit coverage gates';

function git(args) {
  const r = cp.spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'git failed').trim());
  return String(r.stdout || '').trim();
}

function isAncestor(ancestor, descendant) {
  return cp.spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant]).status === 0;
}

function normalizeJobs(payload) {
  const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
  return jobs.map(job => ({
    name: String(job?.name || ''),
    conclusion: String(job?.conclusion || ''),
  }));
}

// Coverage proof: a green dedicated job, or (legacy runs / job skipped because
// it was itself reused) a green Backend job. A failed or cancelled coverage job
// is never a proof.
function previousCoverageGreen(jobs) {
  const cov = jobs.find(job => job.name === COVERAGE_JOB);
  if (cov && cov.conclusion && cov.conclusion !== 'skipped') return cov.conclusion === 'success';
  return previousJobGreen(jobs, 'backend');
}

function previousJobGreen(jobs, key) {
  const name = JOBS[key];
  return Boolean(jobs.find(job => job.name === name && job.conclusion === 'success'));
}

function gateImpact(scope) {
  return {
    backend: Boolean(scope.backend || scope.golden),
    migrations: Boolean(scope.migrations),
    from_scratch: Boolean(
      scope.dbRebuildRequired || scope.integrationRequired || scope.e2eApiRequired
    ),
    dashboard: Boolean(scope.dashboard),
    boutique: Boolean(scope.boutique),
    governance: Boolean(scope.governance),
    provider_contracts: Boolean(scope.providerProofOnly),
  };
}

function computeReuse({
  previousHead,
  currentHead,
  currentBase,
  jobs,
  scope,
  ancestor = true,
  baseContained = true,
  baseSync = null,
}) {
  const reuse = {};
  const reasons = {};
  let reuseCoverage = false;
  let coverageReason = 'not-proven';

  for (const key of Object.keys(JOBS)) {
    reuse[key] = false;
    reasons[key] = 'not-proven';
  }

  if (!previousHead || !currentHead || !currentBase) {
    return { reuse, reasons, reuseCoverage, coverageReason, reason: 'missing-sha' };
  }
  if (!ancestor) {
    return { reuse, reasons, reuseCoverage, coverageReason, reason: 'previous-head-not-ancestor' };
  }
  if (!baseContained && baseSync?.verified !== true) {
    return { reuse, reasons, reuseCoverage, coverageReason, reason: 'current-base-not-contained-in-previous-head' };
  }

  const impact = { ...gateImpact(scope), preflight: true };

  // Coverage is a sub-proof of Backend. It may be reused more narrowly than the
  // entire Backend gate: test/tooling-only deltas still rerun touched-tests,
  // quality, contracts and related tests, but cannot lower coverage because no
  // instrumented backend source changed.
  if (!previousCoverageGreen(jobs)) {
    coverageReason = 'previous-coverage-not-green';
  } else if (!baseContained && baseSync.compatible?.backend !== true) {
    coverageReason = 'base-sync-proof-scope-changed';
  } else if (scope.backendSource) {
    coverageReason = 'latest-delta-touches-instrumented-source';
  } else {
    reuseCoverage = true;
    coverageReason = 'previous-green-coverage-reused-no-source-delta';
  }

  for (const key of Object.keys(JOBS)) {
    if (!previousJobGreen(jobs, key)) {
      reasons[key] = 'previous-job-not-green';
      continue;
    }
    if (!baseContained && baseSync.compatible?.[key] !== true) {
      reasons[key] = 'base-sync-proof-scope-changed';
      continue;
    }
    if (impact[key]) {
      reasons[key] = 'latest-delta-impacts-gate';
      continue;
    }
    reuse[key] = true;
    reasons[key] = 'previous-green-proof-reused-no-delta-impact';
  }

  return {
    reuse,
    reasons,
    reuseCoverage,
    coverageReason,
    reason: 'per-gate-proof-evaluated',
    impact,
  };
}

// A skipped job is not a proof, but does not erase the last executed proof.
// Scan newest to oldest; never cross a newer actual failure to reuse older green.
function computeHistoryReuse({ currentHead, currentBase, candidates, currentFingerprints = null }) {
  const keys=Object.keys(JOBS);
  const reuse=Object.fromEntries(keys.map(k=>[k,false]));
  const reasons=Object.fromEntries(keys.map(k=>[k,'no-executed-proof']));
  const proofHeads={}, proofRuns={}, resolved=new Set();
  let reuseCoverage=false, coverageReason='no-executed-proof';
  const headRepeated=candidates.some(c=>c.previousHead===currentHead);
  for(const candidate of candidates){
    if(!candidate.ancestor||(!candidate.baseContained&&candidate.baseSync?.verified!==true))continue;
    const result=computeReuse({...candidate,currentHead,currentBase});
    const files=candidate.scope.changedFiles||[];
    // Exact-HEAD reuse is limited to code-only gates. PR metadata is read
    // live by the governance/preflight and backend touched-tests checks.
    const sameHead = candidate.previousHead === currentHead;
    const exactCoordinates = sameHead && candidate.provenBase === currentBase;
    // Changes to the proof engine, execution environment or CI gate itself
    // must not inherit results produced by a different contract.
    const proofContractChanged=files.some(f=>[
      '.github/workflows/pr-enforcement.yml',
      '.github/workflows/pr-enforcement-dispatch.yml',
      'scripts/ci-gate-reuse.js','scripts/pr-enforcement-scope.js',
      'package.json','package-lock.json',
    ].includes(f));
    for(const key of keys){
      if(resolved.has(key))continue;
      const job=candidate.jobs.find(j=>j.name===JOBS[key]);
      const covJob=key==='backend'?candidate.jobs.find(j=>j.name===COVERAGE_JOB):null;
      // Fingerprint scan: a candidate whose inputs differ says nothing about the current inputs;
      // keep looking for the newest candidate with IDENTICAL inputs (its result, green or not, decides).
      if(currentFingerprints&&candidate.fingerprints){
        const gs=key==='backend'?['backend','coverage']:[key];
        const cmps=gs.map(g=>fingerprint.compareGate(candidate.fingerprints,currentFingerprints,g));
        if(!cmps.some(c=>c.equal)){
          const ran=(job&&job.conclusion!=='skipped')||(covJob&&covJob.conclusion&&covJob.conclusion!=='skipped');
          if(ran&&reasons[key]==='no-executed-proof')reasons[key]=cmps[0].reason;
          continue;
        }
      }
      const backendRan=job&&job.conclusion!=='skipped';
      const covRan=covJob&&covJob.conclusion&&covJob.conclusion!=='skipped';
      if(!backendRan&&!covRan)continue;
      resolved.add(key);
      const dbToolChanged=key==='from_scratch'&&files.some(f=>[
        'scripts/integration-impact-scope.js','scripts/run-integration-tests.js',
        'scripts/e2e-impact-scope.js','scripts/run-e2e-feature-tests.js',
        'scripts/ci-migrate.js','scripts/recette/staging-reset-classification.js',
        'jest.config.js',
      ].includes(f)||/^tests\/(?:helpers|fixtures|setup)\//.test(f));
      // Backend no longer reads PR metadata (touched-tests moved to the metadata
      // gate). Governance/Debt Zero and the preflight read PR comments/body live.
      // Governance re-reads Debt Zero approvals live: a repeated dispatch of an already-certified head
      // (any candidate) must not reach an older head's proof through the chain (run 46646297660).
      // The preflight is NOT metadata-sensitive: its body-dependent check is the Metadata gate.
      const metadataSensitive = headRepeated && key==='governance';
      const unverifiedCoordinates = sameHead && !exactCoordinates;
      const invalidated=proofContractChanged||dbToolChanged||metadataSensitive||unverifiedCoordinates;
      reuse[key]=!invalidated&&result.reuse[key];
      reasons[key]=unverifiedCoordinates?'same-head-base-not-proven':metadataSensitive?'same-head-metadata-recheck':invalidated?'proof-contract-changed':result.reasons[key];
      // Input fingerprint: identical inputs + green job => valid proof (sound by
      // construction, even if the delta classifier saw a touched/reverted file);
      // different inputs => never reused. Missing fingerprints keep the delta rule.
      const fpJobGreen=job&&job.conclusion==='success';
      if(currentFingerprints&&candidate.fingerprints){
        const cmp=fingerprint.compareGate(candidate.fingerprints,currentFingerprints,key);
        if(!cmp.equal){reuse[key]=false;reasons[key]=cmp.reason;}
        else if(fpJobGreen&&!metadataSensitive&&!unverifiedCoordinates&&!dbToolChanged){
          reuse[key]=true;reasons[key]=cmp.reason;
        }
      }
      if(reuse[key]){
        proofHeads[key]=candidate.previousHead;
        proofRuns[key]=candidate.runId;
      }
      if(key==='backend'){
        reuseCoverage=!proofContractChanged&&!unverifiedCoordinates&&result.reuseCoverage;
        coverageReason=unverifiedCoordinates?'same-head-base-not-proven':proofContractChanged?'proof-contract-changed':result.coverageReason;
        if(currentFingerprints&&candidate.fingerprints){
          const cmp=fingerprint.compareGate(candidate.fingerprints,currentFingerprints,'coverage');
          if(!cmp.equal){reuseCoverage=false;coverageReason=cmp.reason;}
          else if(previousCoverageGreen(candidate.jobs)&&!unverifiedCoordinates){reuseCoverage=true;coverageReason=cmp.reason;}
        }
        if(reuseCoverage){proofHeads.coverage=candidate.previousHead;proofRuns.coverage=candidate.runId;}
      }
    }
    if(resolved.size===keys.length)break;
  }
  return {reuse,reasons,reuseCoverage,coverageReason,proofHeads,proofRuns,
    reason:'per-gate-history-proof-evaluated'};
}

// Exact coordinates from the completed scope job, never a guessed merge-base.
function parseProofCoordinates(log, expectedHead) {
  const plain=String(log||'').replace(/\x1b\[[0-9;]*m/g,'');
  const values=key=>[...new Set([...plain.matchAll(new RegExp('^(?:\\d{4}-\\d{2}-\\d{2}T\\S+\\s+)?\\s*'+key+':\\s*([0-9a-f]{40})\\s*$', 'gm'))].map(m=>m[1]))];
  const heads=values('HEAD_SHA'), bases=values('BASE_SHA');
  return heads.length===1&&heads[0]===expectedHead&&bases.length===1
    ? {head:heads[0],base:bases[0]} : null;
}
function derivedProjection(file) {
  return /^docs\/(?:FEATURE_360|BUSINESS_FEATURE_GRAPH)\.(?:json|md)$/.test(file);
}
function sameFiles(a,b) {
  return JSON.stringify([...new Set(a||[])].sort())===JSON.stringify([...new Set(b||[])].sort());
}
function proofSelectionCovers(previous,current,key) {
  if(!previous||!current)return false;
  if(current.mode==='skip')return true;
  if(previous.mode==='full')return ['full','targeted'].includes(current.mode);
  if(previous.mode!=='targeted'||current.mode!=='targeted')return false;
  return Array.isArray(previous[key])&&Array.isArray(current[key])&&
    current[key].every(value=>previous[key].includes(value));
}
function crossBaseCompatibility({previousScope,currentScope,deltaScope,baseDeltaScope,
  integrationImpact,e2eImpact}) {
  const oldFiles=previousScope.changedFiles||[], newFiles=currentScope.changedFiles||[];
  const sameSurface=sameFiles(oldFiles.filter(f=>!derivedProjection(f)),newFiles.filter(f=>!derivedProjection(f)));
  const oldImpact=gateImpact(previousScope);
  const files=deltaScope.changedFiles||[];
  const baseFiles=baseDeltaScope.changedFiles||[];
  // Migration checks are base-sensitive, even if the tested head already
  // contained an incoming schema change.
  const schemaRisk=[...files,...baseFiles].some(f=>/^migrations\/|^docs\/db\/|^docs\/SCHEMA\.md$|^bootstrap\/startup-migrations\.js$|^scripts\/(?:ci-db-bootstrap|ci-migrate|check-schema[^/]*|check-migration[^/]*)\.js$/.test(f));
  // A cross-base DB proof is conservative about indirect runtime dependencies.
  const dbRuntimeRisk=files.some(f=>/^(?:routes|services|middleware|utils|validators|core|bootstrap|db|config|features|scripts|governance|capabilities)\/|^(?:server\.js|db\.js|package(?:-lock)?\.json|jest[^/]*\.js)$|^tests\/(?!unit\/)/.test(f));
  const stableMigrationScope=sameFiles(previousScope.migrationFiles,currentScope.migrationFiles)&&
    Boolean(previousScope.schemaDump)===Boolean(currentScope.schemaDump);
  let dbScopeCovered=Boolean(oldImpact.from_scratch)&&
    (!currentScope.integrationRequired||previousScope.integrationRequired===true)&&
    (!currentScope.e2eApiRequired||previousScope.e2eApiRequired===true)&&
    (!currentScope.dbRebuildRequired||previousScope.dbRebuildRequired===true);
  if(dbScopeCovered&&!sameSurface) {
    if(currentScope.integrationRequired)
      dbScopeCovered=proofSelectionCovers(integrationImpact(oldFiles),integrationImpact(newFiles),'suites');
    if(dbScopeCovered&&currentScope.e2eApiRequired)
      dbScopeCovered=proofSelectionCovers(e2eImpact(oldFiles),e2eImpact(newFiles),'features');
  }
  return {
    backend:oldImpact.backend&&sameSurface,
    migrations:oldImpact.migrations&&stableMigrationScope&&!schemaRisk,
    from_scratch:dbScopeCovered&&!schemaRisk&&!dbRuntimeRisk,
    dashboard:oldImpact.dashboard&&sameFiles(previousScope.dashboardFiles,currentScope.dashboardFiles)&&!deltaScope.backendSource,
    boutique:oldImpact.boutique&&sameSurface&&!deltaScope.backendSource,
    governance:oldImpact.governance&&sameSurface,
    provider_contracts:oldImpact.provider_contracts&&sameSurface,
  };
}
function fetchActionsJsonOrLog(url,token) {
  const response=cp.spawnSync('curl',['-fsSL','--max-time','10',
    '-H','Authorization: Bearer '+token,'-H','Accept: application/vnd.github+json',url],
    {encoding:'utf8',maxBuffer:8*1024*1024});
  return response.status===0?response.stdout:null;
}
function collectHistory(runsPath,currentHead,currentBase){
  const payload=JSON.parse(fs.readFileSync(runsPath,'utf8'));
  const candidates=[];
  const currentScope=classifyDiff(currentBase,currentHead);
  const currentImpact=gateImpact(currentScope);
  const required=Object.keys(JOBS).filter(k=>currentImpact[k]);
  if(!required.length)return candidates;
  const repo=process.env.REPOSITORY, token=process.env.GH_TOKEN;
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||'')||!token)throw Error('missing-history-api-context');
  const runs=(payload.workflow_runs||[]).filter(r=>r.status==='completed'&&
    r.event==='workflow_dispatch'&&r.head_branch===process.env.HEAD_REF&&
    /^[0-9a-f]{40}$/.test(r.head_sha||'')&&Number.isSafeInteger(r.id))
    .sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))||b.id-a.id).slice(0,20);
  const currentFp=fingerprint.fingerprintsFromRef(currentHead,{base:currentBase});
  for(const run of runs){
    const previousHead=run.head_sha;
    if(!isAncestor(previousHead,currentHead))continue;
    const baseContained=isAncestor(currentBase,previousHead);
    // Never leap over unreadable evidence that might contain a failure.
    const api='https://api.github.com/repos/'+repo+'/actions';
    const response=fetchActionsJsonOrLog(api+'/runs/'+run.id+'/jobs?per_page=100',token);
    if(response===null)break;
    let data;try{data=JSON.parse(response);}catch{break;}
    if(!Array.isArray(data.jobs)||data.total_count!==data.jobs.length)break;
    const scope=classifyDiff(previousHead,currentHead);
    let baseSync=null, provenBase=null;
    if(previousHead===currentHead){
      // A repeated dispatch may use a different main/base. A matching SHA
      // alone is insufficient: require the executed scope job's coordinates.
      const scopeJob=data.jobs.find(j=>j.name==='Detect PR scope'&&j.conclusion==='success');
      if(!Number.isSafeInteger(scopeJob?.id))break;
      const log=fetchActionsJsonOrLog(api+'/jobs/'+scopeJob.id+'/logs',token);
      const coordinates=parseProofCoordinates(log,previousHead);
      if(!coordinates||coordinates.base!==currentBase)break;
      provenBase=coordinates.base;
    }
    if(!baseContained) {
      if(!isAncestor(currentBase,currentHead))break;
      const scopeJob=data.jobs.find(j=>j.name==='Detect PR scope'&&j.conclusion==='success');
      if(!Number.isSafeInteger(scopeJob?.id))break;
      const log=fetchActionsJsonOrLog(api+'/jobs/'+scopeJob.id+'/logs',token);
      const coordinates=parseProofCoordinates(log,previousHead);
      if(!coordinates||!isAncestor(coordinates.base,previousHead)||!isAncestor(coordinates.base,currentBase))break;
      const previousScope=classifyDiff(coordinates.base,previousHead);
      const baseDeltaScope=classifyDiff(coordinates.base,currentBase);
      baseSync={verified:true,previousBase:coordinates.base,compatible:crossBaseCompatibility({
        previousScope,currentScope,deltaScope:scope,baseDeltaScope,
        integrationImpact:require('./integration-impact-scope').computeImpact,
        e2eImpact:require('./e2e-impact-scope').computeImpact,
      })};
    }
    // Input fingerprints printed by the candidate's scope job (absent => delta rule only).
    let fingerprints=null;
    {
      const scopeJob=data.jobs.find(j=>j.name==='Detect PR scope'&&j.conclusion==='success');
      if(Number.isSafeInteger(scopeJob?.id))
        fingerprints=fingerprint.parseLog(fetchActionsJsonOrLog(api+'/jobs/'+scopeJob.id+'/logs',token));
    }
    candidates.push({previousHead,runId:run.id,jobs:normalizeJobs(data),
      scope,ancestor:true,baseContained,baseSync,provenBase,fingerprints});
    // A job only completes the search if its inputs match the current ones (or no fingerprint exists).
    const nameToGate=Object.fromEntries([...Object.entries(JOBS).map(([k,n])=>[n,k]),[COVERAGE_JOB,'coverage']]);
    const seen=new Set(candidates.flatMap(c=>c.jobs.filter(j=>j.conclusion&&j.conclusion!=='skipped'&&
      (!c.fingerprints||fingerprint.compareGate(c.fingerprints,currentFp,nameToGate[j.name]||'preflight').equal)).map(j=>j.name)));
    if(required.every(key=>seen.has(JOBS[key])))break;
  }
  return candidates;
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
}

function appendOutput(path, result) {
  if (!path) return;
  const lines = [];
  for (const key of Object.keys(JOBS)) {
    lines.push(`reuse_${key}=${result.reuse[key] ? 'true' : 'false'}`);
    lines.push(`reuse_${key}_reason=${result.reasons[key]}`);
    lines.push(`reuse_${key}_head=${result.proofHeads?.[key] || ''}`);
    lines.push(`reuse_${key}_run=${result.proofRuns?.[key] || ''}`);
  }
  lines.push(`reuse_coverage=${result.reuseCoverage ? 'true' : 'false'}`);
  lines.push(`reuse_coverage_reason=${result.coverageReason || 'not-proven'}`);
  lines.push(`reuse_previous_head=${result.proofHeads?.dashboard || result.previous_head || ''}`);
  fs.appendFileSync(path, lines.join('\n') + '\n', 'utf8');
}

function main(argv = process.argv.slice(2)) {
  const previousHead = argValue(argv, '--previous-head');
  const currentHead = argValue(argv, '--current-head');
  const currentBase = argValue(argv, '--current-base');
  const jobsPath = argValue(argv, '--jobs-json');
  const runsPath = argValue(argv, '--runs-json');
  const output = argValue(argv, '--github-output');

  let result;
  try {
    if (!currentHead || !currentBase) throw new Error('missing-sha');
    if (runsPath) {
      const candidates=collectHistory(runsPath,currentHead,currentBase);
      const currentFingerprints=fingerprint.fingerprintsFromRef(currentHead,
        {base:currentBase});
      process.stdout.write(fingerprint.formatLine(currentFingerprints)+'\n');
      result={...computeHistoryReuse({currentHead,currentBase,candidates,currentFingerprints}),current_head:currentHead,current_base:currentBase,candidates:candidates.map(c=>({head:c.previousHead,run:c.runId,base_sync:c.baseSync}))};
      appendOutput(output,result);
      process.stdout.write(JSON.stringify(result,null,2)+'\n');
      return;
    }
    if (!previousHead) throw new Error('missing-sha');
    const jobs = jobsPath && fs.existsSync(jobsPath)
      ? normalizeJobs(JSON.parse(fs.readFileSync(jobsPath, 'utf8')))
      : [];
    const ancestor = isAncestor(previousHead, currentHead);
    const baseContained = isAncestor(currentBase, previousHead);
    const scope = classifyDiff(previousHead, currentHead);

    result = {
      ...computeReuse({
        previousHead,
        currentHead,
        currentBase,
        jobs,
        scope,
        ancestor,
        baseContained,
      }),
      previous_head: previousHead,
      current_head: currentHead,
      current_base: currentBase,
      changed_files: scope.changedFiles,
    };
  } catch (error) {
    result = {
      reuse: Object.fromEntries(Object.keys(JOBS).map(key => [key, false])),
      reasons: Object.fromEntries(Object.keys(JOBS).map(key => [key, 'proof-error'])),
      reuseCoverage: false,
      coverageReason: 'proof-error',
      reason: `proof-error:${String(error.message || error)}`,
    };
  }

  appendOutput(output, result);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (require.main === module) main();

module.exports = {
  JOBS,
  COVERAGE_JOB,
  previousCoverageGreen,
  normalizeJobs,
  previousJobGreen,
  gateImpact,
  computeReuse,
  computeHistoryReuse,
  parseProofCoordinates,
  crossBaseCompatibility,
  proofSelectionCovers,
};
