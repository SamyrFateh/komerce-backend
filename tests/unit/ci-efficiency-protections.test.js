'use strict';

/**
 * @test-kind unit @test-runner jest @test-requires none
 * CI-EFFICIENCY §11 : protections contre les faux verts (cas positifs et négatifs).
 */
const fp = require('../../scripts/ci-input-fingerprint');
const { computeHistoryReuse, JOBS, COVERAGE_JOB } = require('../../scripts/ci-gate-reuse');
const { planDispatch } = require('../../scripts/ci-dispatch-plan');
const { decideVerdict } = require('../../scripts/ci-verdict-guard');
const { decide: decideConsume } = require('../../scripts/ci-require-verdict');
const guard = require('../../scripts/ci-path-delta-guard');

const H = 'a'.repeat(40), H2 = 'b'.repeat(40), B = 'c'.repeat(40);
const base = [
  ['services/orders.js', '1'], ['routes/orders.js', '2'], ['tests/unit/orders.test.js', '3'],
  ['migrations/400_x.sql', '4'], ['public/dashboards/canonical/css/hub.css', '5'],
  ['public/dashboards/canonical/js/hub.js', '6'], ['public/boutique/css/boutique-desktop.css', '7'],
  ['public/js/shared-widget.js', '8'], ['docs/NOTES.md', '9'], ['package-lock.json', 'a1'],
  ['scripts/ci-gate-reuse.js', 'a2'], ['governance/coverage-thresholds.json', 'a3'],
].map(([path, blob]) => ({ path, blob }));
const touch = (paths, entries = base) => entries.map(e => (paths.includes(e.path) ? { ...e, blob: e.blob + 'x' } : e));
// Unit-test sources: one test reads a dashboards JS file, none reads CSS/boutique/docs.
const TEXTS = { 'tests/unit/orders.test.js': "const s=require('../../services/orders'); fs.readFileSync('public/dashboards/canonical/js/hub.js','utf8')" };
const F = (entries, o) => fp.computeFingerprints(entries, { readText: p => (p in TEXTS ? TEXTS[p] : ''), ...o });
const changed = (a, b) => Object.keys(a.gates).filter(g => a.gates[g] !== b.gates[g]);

describe('fingerprints: invalidation per dependency', () => {
  const ref = F(base);
  test('CSS-only change does not touch Backend, coverage, migrations or DB proofs', () => {
    const c = changed(ref, F(touch(['public/dashboards/canonical/css/hub.css'])));
    expect(c).toEqual(expect.arrayContaining(['dashboard', 'governance', 'preflight']));
    // from_scratch: E2E API serves public/, so it is an input (the job only runs when the impact analysis requires it).
    for (const g of ['backend', 'coverage', 'migrations', 'provider_contracts']) expect(c).not.toContain(g);
  });
  test('backend source change invalidates backend, coverage, DB proof, governance, preflight', () => {
    const c = changed(ref, F(touch(['services/orders.js'])));
    expect(c).toEqual(expect.arrayContaining(['backend', 'coverage', 'from_scratch', 'governance', 'preflight']));
    expect(c).not.toContain('boutique');
  });
  test('migration invalidates DB proofs, not front-end proofs', () => {
    const c = changed(ref, F(touch(['migrations/400_x.sql'])));
    expect(c).toEqual(expect.arrayContaining(['migrations', 'from_scratch']));
    expect(c).not.toContain('dashboard');
    expect(c).not.toContain('boutique');
  });
  test('test-contract change (CI engine, lockfile) invalidates every gate', () => {
    for (const f of ['scripts/ci-gate-reuse.js', 'package-lock.json']) {
      expect(changed(ref, F(touch([f]))).sort()).toEqual(Object.keys(ref.gates).sort());
    }
  });
  test('contract version bump makes older proofs unusable', () => {
    const old = { ...ref, v: 'ci-proof-contract/0' };
    expect(fp.compareGate(old, ref, 'backend')).toEqual({ equal: false, reason: 'proof-contract-version-changed' });
  });
  test('negative: a dashboards JS file read by unit tests invalidates the Backend and coverage proofs', () => {
    const c = changed(ref, F(touch(['public/dashboards/canonical/js/hub.js'])));
    expect(c).toEqual(expect.arrayContaining(['backend', 'coverage', 'dashboard']));
  });
  test('positive: boutique CSS read by no unit test leaves Backend/coverage untouched', () => {
    const c = changed(ref, F(touch(['public/boutique/css/boutique-desktop.css'])));
    expect(c).toContain('boutique');
    expect(c).not.toContain('backend');
    expect(c).not.toContain('coverage');
  });
  test('a directory read by a unit test makes its whole subtree an input; an unreadable test => whole tree', () => {
    const texts = { 'tests/unit/orders.test.js': "fs.readdirSync(path.join(ROOT,'public','boutique'))" };
    const G = e => fp.computeFingerprints(e, { readText: p => texts[p] || '' });
    expect(changed(G(base), G(touch(['public/boutique/css/boutique-desktop.css'])))).toContain('backend');
    const blind = e => fp.computeFingerprints(e, { readText: () => null });
    expect(changed(blind(base), blind(touch(['docs/NOTES.md'])))).toContain('backend');
    expect(changed(fp.computeFingerprints(base), fp.computeFingerprints(touch(['docs/NOTES.md'])))).toContain('coverage');
  });
  test('shared component invalidates all of its consumers (dashboard, boutique) but not backend', () => {
    const c = changed(ref, F(touch(['public/js/shared-widget.js'])));
    expect(c).toEqual(expect.arrayContaining(['dashboard', 'boutique', 'governance']));
    expect(c).not.toContain('backend');
  });
  test('doc-only change replays governance + preflight only; a new base replays only the preflight; a PR body change replays nothing', () => {
    expect(changed(ref, F(touch(['docs/NOTES.md']))).sort()).toEqual(['governance', 'preflight']);
    expect(changed(F(base, { bodySha: 'x' }), F(base, { bodySha: 'y' }))).toEqual([]);
    expect(changed(F(base, { base: H }), F(base, { base: H2 }))).toEqual(['preflight']);
  });
  test('missing or ambiguous fingerprints never match', () => {
    expect(fp.compareGate(null, ref, 'backend').equal).toBe(false);
    expect(fp.parseLog('no line')).toBeNull();
    const line = fp.formatLine(ref);
    expect(fp.parseLog('2026-12-01T10:00:00Z ' + line)).toEqual(ref);
    expect(fp.parseLog(line + '\n' + fp.formatLine(F(touch(['services/orders.js']))))).toBeNull();
  });
});

describe('proof reuse engine with fingerprints', () => {
  const jobs = Object.values(JOBS).map(name => ({ name, conclusion: 'success' }));
  const cand = (fingerprints, scope = { changedFiles: [] }) => ({
    previousHead: H, runId: 7, jobs, scope, ancestor: true, baseContained: true, provenBase: B, fingerprints,
  });
  const run = (c, cur) => computeHistoryReuse({ currentHead: H2, currentBase: B, candidates: [c], currentFingerprints: cur });
  const ref = F(base);
  test('identical inputs reuse the green proof even if the delta classifier saw churn', () => {
    const r = run(cand(ref, { changedFiles: ['services/orders.js'], backend: true, backendSource: true }), ref);
    expect(r.reuse.backend).toBe(true);
    expect(r.reasons.backend).toBe('input-fingerprint-identical');
    expect(r.reuse.dashboard).toBe(true);
  });
  test('changed Backend inputs invalidate backend but keep the unrelated dashboard proof', () => {
    const r = run(cand(ref), F(touch(['services/orders.js'])));
    expect(r.reuse.backend).toBe(false);
    expect(r.reasons.backend).toBe('input-fingerprint-changed');
    expect(r.reuse.dashboard).toBe(true);
    expect(r.reuseCoverage).toBe(false);
  });
  test('proof contract version change invalidates all candidate proofs', () => {
    const r = run(cand({ ...ref, v: 'ci-proof-contract/0' }), ref);
    expect(Object.values(r.reuse).some(Boolean)).toBe(false);
  });
  test('failed/cancelled/skipped jobs are never a proof, even with identical inputs', () => {
    for (const conclusion of ['failure', 'cancelled']) {
      const c = cand(ref); c.jobs = jobs.map(j => (j.name === JOBS.dashboard ? { ...j, conclusion } : j));
      expect(run(c, ref).reuse.dashboard).toBe(false);
    }
    const c = cand(ref); c.jobs = jobs.map(j => (j.name === JOBS.dashboard ? { ...j, conclusion: 'skipped' } : j));
    expect(run(c, ref).reuse.dashboard).toBe(false);
  });
  test('coverage proof is independent of the Backend conclusion but a failed coverage job is no proof', () => {
    const c = cand(ref); c.jobs = [...jobs.map(j => (j.name === JOBS.backend ? { ...j, conclusion: 'failure' } : j)), { name: COVERAGE_JOB, conclusion: 'success' }];
    expect(run(c, ref).reuseCoverage).toBe(true);
    const d = cand(ref); d.jobs = [...jobs, { name: COVERAGE_JOB, conclusion: 'failure' }];
    expect(run(d, ref).reuseCoverage).toBe(false);
  });
  test('same HEAD: governance is rechecked (Debt Zero), Backend and the preflight are reused', () => {
    const r = computeHistoryReuse({ currentHead: H, currentBase: B, currentFingerprints: ref, candidates: [cand(ref)] });
    expect(r.reuse.backend).toBe(true);
    expect(r.reuse.governance).toBe(false);
    expect(r.reuse.preflight).toBe(true); // same head+base+contract: no replay (body is the Metadata gate)
  });
  test('repeated dispatch of a certified head cannot reach an older head proof for governance', () => {
    const skipped = { ...cand(ref), jobs: jobs.map(j => (j.name === JOBS.governance || j.name === JOBS.preflight ? { ...j, conclusion: 'skipped' } : j)) };
    const older = { ...cand(ref), previousHead: 'd'.repeat(40), runId: 3 };
    const r = computeHistoryReuse({ currentHead: H, currentBase: B, currentFingerprints: ref, candidates: [skipped, older] });
    expect(r.reuse.governance).toBe(false);
    expect(r.reuse.preflight).toBe(true);
    expect(r.reuse.backend).toBe(true);
  });
  test('after a revert, an older green proof with IDENTICAL inputs is found past a newer candidate with different inputs', () => {
    const newer = { ...cand({ ...ref, v: 'ci-proof-contract/9' }), previousHead: 'e'.repeat(40), runId: 9 };
    const older = { ...cand(ref), previousHead: 'd'.repeat(40), runId: 3 };
    const r = computeHistoryReuse({ currentHead: H2, currentBase: B, currentFingerprints: ref, candidates: [newer, older] });
    expect(r.reuse.backend).toBe(true);
    expect(r.proofRuns.backend).toBe(3);
    expect(r.reuse.preflight).toBe(true);
  });
  test('a newer candidate with identical inputs that FAILED is never bypassed by an older green one', () => {
    const failed = { ...cand(ref), previousHead: 'e'.repeat(40), runId: 9, jobs: jobs.map(j => (j.name === JOBS.backend ? { ...j, conclusion: 'failure' } : j)) };
    const older = { ...cand(ref), previousHead: 'd'.repeat(40), runId: 3 };
    const r = computeHistoryReuse({ currentHead: H2, currentBase: B, currentFingerprints: ref, candidates: [failed, older] });
    expect(r.reuse.backend).toBe(false);
  });
  test('preflight: body-only edit => no replay (positive); changed content, base or lockfile => replay (negative)', () => {
    expect(run(cand(ref), ref).reuse.preflight).toBe(true);
    expect(run(cand(ref), F(base, { bodySha: 'edited' })).reuse.preflight).toBe(true);
    expect(run(cand(ref), F(touch(['docs/NOTES.md']))).reuse.preflight).toBe(false);
    expect(run(cand(ref), F(touch(['docs/NOTES.md']))).reuse.backend).toBe(true);
    expect(run(cand(ref), F(base, { base: H2 })).reuse.preflight).toBe(false);
    expect(run(cand(ref), F(touch(['package-lock.json']))).reuse.preflight).toBe(false);
    const noFp = run(cand(null), ref);
    expect(noFp.reuse.preflight).toBe(false);
  });
});

describe('dispatch idempotence', () => {
  const run = (id, head, status = 'in_progress') => ({ id, head_sha: head, status });
  const plan = o => planDispatch({ headSha: H, baseSha: B, ...o });
  test('draft -> ready_for_review never dispatches', () => {
    expect(plan({ action: 'ready_for_review', runs: [run(1, H)] }).dispatch).toBe(false);
    expect(plan({ action: 'converted_to_draft' }).dispatch).toBe(false);
  });
  test('edit without title/body/base change does not dispatch; body edit dispatches without cancelling the same head', () => {
    expect(plan({ action: 'edited', changes: {} }).dispatch).toBe(false);
    const p = plan({ action: 'edited', changes: { body: { from: 'x' } }, runs: [run(1, H)] });
    expect(p.dispatch).toBe(true);
    expect(p.cancelRunIds).toEqual([]);
  });
  test('duplicate content event on an active same head is skipped; same head is never cancelled', () => {
    const p = plan({ action: 'synchronize', runs: [run(1, H)] });
    expect(p).toMatchObject({ dispatch: false, cancelRunIds: [] });
  });
  test('a new head cancels only runs of older heads', () => {
    const p = plan({ action: 'synchronize', runs: [run(1, H2), run(2, H), run(3, H2, 'completed')] });
    expect(p.cancelRunIds).toEqual([1]);
    expect(p.dispatch).toBe(false); // same head already active
    expect(plan({ action: 'synchronize', runs: [run(1, H2)] })).toMatchObject({ dispatch: true, cancelRunIds: [1] });
  });
  test('reopened on an already certified head does not replay; unproven coordinates do', () => {
    expect(plan({ action: 'reopened', currentVerdictState: 'success' }).dispatch).toBe(false);
    expect(plan({ action: 'reopened', currentVerdictState: 'failure' }).dispatch).toBe(true);
    expect(plan({ action: 'opened' }).dispatch).toBe(true);
  });
  test('malformed coordinates never dispatch', () => {
    expect(planDispatch({ action: 'opened', headSha: 'nope', baseSha: B }).dispatch).toBe(false);
  });
});

describe('verdict guard', () => {
  const green = { changes: 'success', preflight: 'success', metadata: 'success', unit_coverage: 'success', provider_contracts: 'skipped',
    backend: 'success', migrations: 'skipped', from_scratch: 'skipped', dashboard: 'success', boutique: 'skipped', governance: 'success' };
  const scope = { backend: true, unit_coverage: true, dashboard: true, governance: true, metadata: true };
  const d = o => decideVerdict({ runHead: H, currentHead: H, results: green, scope, reuse: {}, ...o });
  test('all required proofs valid => success', () => expect(d({})).toMatchObject({ publish: true, state: 'success' }));
  test('an old run finishing after a new head exists publishes nothing (no overwrite)', () => {
    expect(d({ currentHead: H2 })).toMatchObject({ publish: false });
    expect(d({ currentHead: H2, results: { ...green, backend: 'failure' } }).publish).toBe(false);
  });
  test('cancelled run publishes nothing (pending stays, fail-closed)', () => {
    expect(d({ results: { ...green, backend: 'cancelled' } })).toMatchObject({ publish: false, state: 'none' });
  });
  test('absent or stale proof is never green: in-scope gate skipped without reuse fails', () => {
    expect(d({ results: { ...green, dashboard: 'skipped' } })).toMatchObject({ state: 'failure' });
    expect(d({ results: { ...green, dashboard: 'skipped' }, reuse: { dashboard: true } }).state).toBe('success');
    expect(d({ results: { ...green, unit_coverage: 'skipped' } }).state).toBe('failure');
    expect(d({ results: { ...green, preflight: 'skipped' } }).state).toBe('failure');
    expect(d({ results: { ...green, preflight: 'skipped' }, reuse: { preflight: true } }).state).toBe('success');
    expect(d({ results: { ...green, metadata: 'skipped' } }).state).toBe('failure');
  });
  test('sync with main without impact: every gate skipped but Metadata evaluated => green; Metadata skipped => red', () => {
    const allSkipped = { changes: 'success', preflight: 'skipped', metadata: 'success', unit_coverage: 'skipped', provider_contracts: 'skipped',
      backend: 'skipped', migrations: 'skipped', from_scratch: 'skipped', dashboard: 'skipped', boutique: 'skipped', governance: 'skipped' };
    expect(d({ results: allSkipped, rebaseNoImpact: true, reuse: { preflight: true } }).state).toBe('success');
    expect(d({ results: { ...allSkipped, metadata: 'skipped' }, rebaseNoImpact: true, reuse: { preflight: true } }))
      .toMatchObject({ state: 'failure', reason: 'metadata-gate-missing-or-failed' });
  });
  test('Metadata gate job is never conditioned on scope, reuse, rebase or repair', () => {
    const wf = require('fs').readFileSync(require('path').join(__dirname, '../../.github/workflows/pr-enforcement.yml'), 'utf8');
    const job = wf.slice(wf.indexOf('  metadata:\n'), wf.indexOf('  unit_coverage:\n'));
    expect(job).not.toMatch(/^    if:/m);
  });
  test('unknown head or failed job never succeeds', () => {
    expect(d({ currentHead: '' }).publish).toBe(false);
    expect(d({ results: { ...green, governance: 'failure' } }).state).toBe('failure');
  });
});

describe('consumers of the verdict proof (fail closed)', () => {
  const s = (state, at) => ({ context: 'Required verdict', state, created_at: at, id: Number(at.slice(-2)) });
  test('green only when the newest Required verdict for the SHA is success', () => {
    expect(decideConsume([s('success', '2026-12-01T10:00:01Z')])).toBe('ok');
    expect(decideConsume([s('failure', '2026-12-01T10:00:02Z'), s('success', '2026-12-01T10:00:01Z')])).toBe('failed');
    expect(decideConsume([s('pending', '2026-12-01T10:00:02Z'), s('success', '2026-12-01T10:00:01Z')])).toBe('pending');
    expect(decideConsume([])).toBe('absent');
  });
});

describe('path-delta guard (replaces whole-PR-diff paths trigger)', () => {
  const patterns = ['public/dashboards/canonical/js/hub-*.js', 'tests/e2e/hub-*.spec.js'];
  const e = (p, b) => ({ path: p, blob: b });
  const prev = [e('public/dashboards/canonical/js/hub-a.js', '1'), e('tests/e2e/hub-a.spec.js', '2'), e('docs/x.md', '3')];
  test('unrelated commit (docs) since last green run => skip', () => {
    const cur = [...prev.slice(0, 2), e('docs/x.md', '4')];
    expect(guard.decideSkip({ patterns, previousEntries: prev, currentEntries: cur, workflowPath: 'w.yml' }).skip).toBe(true);
  });
  test('matching file changed => run; no previous green proof => run; unparsable filter => run', () => {
    const cur = [e('public/dashboards/canonical/js/hub-a.js', '9'), prev[1], prev[2]];
    expect(guard.decideSkip({ patterns, previousEntries: prev, currentEntries: cur, workflowPath: 'w.yml' }).skip).toBe(false);
    expect(guard.decideSkip({ patterns, previousEntries: null, currentEntries: prev, workflowPath: 'w.yml' }).skip).toBe(false);
    expect(guard.decideSkip({ patterns: null, previousEntries: prev, currentEntries: prev, workflowPath: 'w.yml' }).skip).toBe(false);
  });
  test('empty surface or negated globs never skip', () => {
    expect(guard.decideSkip({ patterns: ['nothing/**'], previousEntries: prev, currentEntries: prev, workflowPath: 'w.yml' }).skip).toBe(false);
    expect(guard.parsePaths('on:\n  pull_request:\n    paths:\n      - \'!a/**\'\n')).toBeNull();
  });
  test('every path-filtered workflow we wired has a parsable surface', () => {
    const fs = require('fs'), path = require('path');
    const dir = path.join(__dirname, '../../.github/workflows');
    for (const f of fs.readdirSync(dir)) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      if (!t.includes('ci-path-delta-guard.js')) continue;
      expect(guard.parsePaths(t)).not.toBeNull();
      expect(t).toMatch(/needs: delta/);
    }
  });
});

describe('anti-hole guard on the real repository', () => {
  const cp = require('child_process'), fs = require('fs');
  test('every tracked file referenced by a unit test is an input of the Backend and coverage gates', () => {
    const tracked = cp.spawnSync('git', ['ls-files'], { encoding: 'utf8', maxBuffer: 1e9 }).stdout.split('\n').filter(Boolean);
    const entries = tracked.map(path => ({ path, blob: 'x' }));
    const unit = fp.unitReadable(entries, p => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } });
    const tests = tracked.filter(fp.UNIT_TEST).slice(0, 400);
    const set = new Set(tracked);
    const holes = [];
    for (const t of tests) {
      const src = fs.readFileSync(t, 'utf8');
      // Independent naive extraction: any quoted repo-relative path to an existing file.
      for (const m of src.matchAll(/['"`]((?:\.\.\/)*(?:public|docs|scripts|governance|migrations|config|bootstrap|\.github|tools|features|capabilities)\/[\w./-]+\.[a-z]{1,5})['"`]/g)) {
        const f = m[1].replace(/^(\.\.\/)+/, '');
        if (set.has(f) && !unit(f)) holes.push(t + ' -> ' + f);
      }
    }
    expect(holes).toEqual([]);
    expect(unit('public/dashboards/canonical/js/hub-workstation.js')).toBe(true);
  });
});
