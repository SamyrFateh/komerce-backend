#!/usr/bin/env node
'use strict';

/**
 * Reuse previous green scoped CI jobs when the latest PR-head delta does not
 * intersect the gate's proof surface.
 *
 * Fail-closed rules:
 * - previous head must be an ancestor of current head;
 * - current base must already be contained in previous head;
 * - only a previous job with conclusion=success is reusable;
 * - any ambiguous/missing evidence yields reuse=false;
 * - gate impact is computed from the latest delta with the canonical
 *   pr-enforcement scope classifier.
 */

const fs = require('fs');
const cp = require('child_process');
const { classifyDiff } = require('./pr-enforcement-scope');

const JOBS = Object.freeze({
  backend: 'Backend gates',
  migrations: 'Migration and schema gates',
  from_scratch: 'From-scratch DB + integration + E2E API',
  dashboard: 'Dashboard canonical gates',
  boutique: 'Boutique source gates',
  governance: 'Governance and feature-first gates',
  provider_contracts: 'Isolated provider contract proof gates',
});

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
  if (!baseContained) {
    return { reuse, reasons, reuseCoverage, coverageReason, reason: 'current-base-not-contained-in-previous-head' };
  }

  const impact = gateImpact(scope);

  // Coverage is a sub-proof of Backend. It may be reused more narrowly than the
  // entire Backend gate: test/tooling-only deltas still rerun touched-tests,
  // quality, contracts and related tests, but cannot lower coverage because no
  // instrumented backend source changed.
  if (!previousJobGreen(jobs, 'backend')) {
    coverageReason = 'previous-backend-not-green';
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
function computeHistoryReuse({ currentHead, currentBase, candidates }) {
  const keys=Object.keys(JOBS);
  const reuse=Object.fromEntries(keys.map(k=>[k,false]));
  const reasons=Object.fromEntries(keys.map(k=>[k,'no-executed-proof']));
  const proofHeads={}, proofRuns={}, resolved=new Set();
  let reuseCoverage=false, coverageReason='no-executed-proof';
  for(const candidate of candidates){
    if(!candidate.ancestor||!candidate.baseContained)continue;
    const result=computeReuse({...candidate,currentHead,currentBase});
    const files=candidate.scope.changedFiles||[];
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
      if(!job||job.conclusion==='skipped')continue;
      resolved.add(key);
      const dbToolChanged=key==='from_scratch'&&files.some(f=>[
        'scripts/integration-impact-scope.js','scripts/run-integration-tests.js',
        'scripts/e2e-impact-scope.js','scripts/run-e2e-feature-tests.js',
        'scripts/ci-migrate.js','scripts/recette/staging-reset-classification.js',
        'jest.config.js',
      ].includes(f)||/^tests\/(?:helpers|fixtures|setup)\//.test(f));
      const invalidated=proofContractChanged||dbToolChanged;
      reuse[key]=!invalidated&&result.reuse[key];
      reasons[key]=invalidated?'proof-contract-changed':result.reasons[key];
      if(reuse[key]){
        proofHeads[key]=candidate.previousHead;
        proofRuns[key]=candidate.runId;
      }
      if(key==='backend'){
        reuseCoverage=!proofContractChanged&&result.reuseCoverage;
        coverageReason=proofContractChanged?'proof-contract-changed':result.coverageReason;
        if(reuseCoverage){proofHeads.coverage=candidate.previousHead;proofRuns.coverage=candidate.runId;}
      }
    }
    if(resolved.size===keys.length)break;
  }
  return {reuse,reasons,reuseCoverage,coverageReason,proofHeads,proofRuns,
    reason:'per-gate-history-proof-evaluated'};
}

function collectHistory(runsPath,currentHead,currentBase){
  const payload=JSON.parse(fs.readFileSync(runsPath,'utf8'));
  const candidates=[];
  const currentImpact=gateImpact(classifyDiff(currentBase,currentHead));
  const required=Object.keys(JOBS).filter(k=>currentImpact[k]);
  if(!required.length)return candidates;
  const repo=process.env.REPOSITORY, token=process.env.GH_TOKEN;
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||'')||!token)throw Error('missing-history-api-context');
  const runs=(payload.workflow_runs||[]).filter(r=>r.status==='completed'&&
    r.event==='workflow_dispatch'&&r.head_branch===process.env.HEAD_REF&&
    /^[0-9a-f]{40}$/.test(r.head_sha||'')&&r.head_sha!==currentHead&&Number.isSafeInteger(r.id))
    .sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))||b.id-a.id).slice(0,20);
  for(const run of runs){
    const previousHead=run.head_sha;
    if(!isAncestor(previousHead,currentHead)||!isAncestor(currentBase,previousHead))continue;
    // Stop on an unreadable run: never leap over a potentially failed proof.
    const response=cp.spawnSync('curl',['-fsSL','--max-time','10',
      '-H','Authorization: Bearer '+token,'-H','Accept: application/vnd.github+json',
      'https://api.github.com/repos/'+repo+'/actions/runs/'+run.id+'/jobs?per_page=100'],
      {encoding:'utf8',maxBuffer:4*1024*1024});
    if(response.status!==0)break;
    let data;try{data=JSON.parse(response.stdout);}catch{break;}
    if(!Array.isArray(data.jobs)||data.total_count!==data.jobs.length)break;
    candidates.push({previousHead,runId:run.id,jobs:normalizeJobs(data),
      scope:classifyDiff(previousHead,currentHead),ancestor:true,baseContained:true});
    const seen=new Set(candidates.flatMap(c=>c.jobs.filter(j=>j.conclusion&&j.conclusion!=='skipped').map(j=>j.name)));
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
      result={...computeHistoryReuse({currentHead,currentBase,candidates}),current_head:currentHead,current_base:currentBase,candidates:candidates.map(c=>({head:c.previousHead,run:c.runId}))};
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
  normalizeJobs,
  previousJobGreen,
  gateImpact,
  computeReuse,
  computeHistoryReuse,
};
