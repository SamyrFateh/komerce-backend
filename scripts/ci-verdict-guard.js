#!/usr/bin/env node
'use strict';

/**
 * Required-verdict decision (CI-EFFICIENCY L2). Pure function + CLI.
 * - stale run (its head is no longer the PR head) => publishes nothing;
 * - any cancelled job => publishes nothing (the dispatcher's `pending` stays:
 *   fail-closed; relaunch with `gh workflow run pr-enforcement.yml` + inputs,
 *   or push/edit the PR);
 * - a gate in scope that is skipped without a proof, a reuse or a documented
 *   exemption is a FAILURE: skipped/cancelled never count as green;
 * - success only when every required gate is success or legitimately reused.
 */

const GATES = ['provider_contracts', 'backend', 'unit_coverage', 'migrations', 'from_scratch',
  'dashboard', 'boutique', 'governance', 'metadata'];

function decideVerdict({ runHead, currentHead, results = {}, scope = {}, reuse = {}, rebaseNoImpact = false, unitRepairOnly = false, delegated = [] }) {
  if (!currentHead || !runHead || runHead !== currentHead) {
    return { publish: false, state: 'none', reason: 'stale-run-head-differs-from-current-pr-head' };
  }
  const all = Object.values(results);
  if (all.includes('cancelled')) {
    return { publish: false, state: 'none', reason: 'cancelled-run-no-verdict' };
  }
  const fail = reason => ({ publish: true, state: 'failure', reason });
  if (results.changes !== 'success') return fail('scope-not-success');
  // Preflight: success, or a proof reused on an identical input fingerprint.
  if (results.preflight !== 'success' && !(results.preflight === 'skipped' && reuse.preflight === true)) {
    return fail('preflight-missing-or-not-proven');
  }
  // Controls the preflight left to a sibling job: that job must have really run and passed here.
  for (const job of delegated) if (results[job] !== 'success') return fail('delegated-control-not-proven:' + job);
  // The Metadata gate reads the live PR body: never reusable, never scope-conditioned.
  if (results.metadata !== 'success') return fail('metadata-gate-missing-or-failed');
  for (const gate of GATES.filter(g => g !== 'metadata')) {
    const r = results[gate];
    if (r === 'success') continue;
    if (r === 'skipped') {
      const inScope = scope[gate] === true;
      const proven = reuse[gate] === true || rebaseNoImpact === true
        || (unitRepairOnly === true && gate !== 'backend' && gate !== 'unit_coverage');
      if (!inScope || proven) continue;
      return fail('in-scope-gate-skipped-without-proof:' + gate);
    }
    return fail('gate-not-success:' + gate + '=' + r);
  }
  return { publish: true, state: 'success', reason: 'all-required-proofs-valid' };
}

function main() {
  const env = process.env;
  let input;
  try { input = JSON.parse(env.VERDICT_INPUT || '{}'); } catch { input = {}; }
  const decision = decideVerdict({ ...input, runHead: env.RUN_HEAD, currentHead: env.CURRENT_HEAD });
  console.log('verdict-decision ' + JSON.stringify(decision));
  const out = env.GITHUB_OUTPUT;
  if (out) require('fs').appendFileSync(out, `publish=${decision.publish}\nstate=${decision.state}\nreason=${decision.reason}\n`);
  process.exit(decision.state === 'success' ? 0 : 1);
}

if (require.main === module) main();

module.exports = { decideVerdict, GATES };
