#!/usr/bin/env node
'use strict';

/**
 * Per-gate input fingerprints (CI-EFFICIENCY, doctrine "preuve = empreinte des entrées").
 *
 * A proof is reusable only if the fingerprint of the files that can influence
 * the gate (plus the proof contract) is identical. The surfaces reuse the
 * canonical predicates of pr-enforcement-scope.js: no second classifier.
 * Doubt rule: any file outside a gate's declared surface that could matter is
 * folded into the surface (shared components, contract files, whole tree for
 * governance/preflight). A fingerprint can only add reruns, never remove a
 * check that the delta classifier requires: callers AND it with their rules
 * unless the fingerprints are strictly identical.
 */

const cp = require('child_process');
const crypto = require('crypto');
const scope = require('./pr-enforcement-scope');

// Bump to invalidate every previously produced proof.
const CONTRACT_VERSION = 'ci-proof-contract/1';

const CONTRACT_FILE = f =>
  /^(?:package(?:-lock)?\.json|jest[^/]*\.js|playwright[^/]*\.js)$/.test(f)
  || /^\.github\/workflows\/pr-enforcement(?:-dispatch)?\.yml$/.test(f)
  || /^scripts\/(?:ci-[^/]+|pr-enforcement-scope|pr-preflight|run-staged-related-tests)\.js$/.test(f);

// Shared front-end components are consumed by dashboards AND boutique.
const SHARED_COMPONENT = f =>
  /^public\/(?:js|css|helpers|features|icons|hub)\//.test(f) || /^public\/[^/]+\.(?:html|js|css)$/.test(f);

// ── Inputs read by the Jest suites (unit/invariants/contract/notifications) ─────────────────────
// Unit tests read repo files (dashboards, boutique, docs, scripts, workflows...). Their results are
// only reusable if every file they can read is unchanged: static extraction of the path references
// of each test file; doubt (reader unavailable) => the whole tree is an input.
const UNIT_TEST = f => /^tests\/(?:unit|invariants|contract|notifications)\/.+\.test\.js$/.test(f)
  || f === 'tests/parcelOptimization.test.js';

function extractRefs(src) {
  const refs = new Set();
  for (const m of String(src).matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n]){2,300})\1/g)) {
    let l = m[2];
    if (/\s/.test(l)) continue;
    l = l.replace(/^(?:\.\.?\/)+/, '').split(/\$\{|[*?{[]/)[0].replace(/\/$/, '');
    if (/^[\w.@-]+(?:\/[\w.@-]+)+$/.test(l) || /^[\w@-][\w.@-]*\.[A-Za-z0-9]{1,6}$/.test(l)) refs.add(l);
  }
  for (const m of String(src).matchAll(/\b(?:join|resolve)\(([^()]*)\)/g)) {
    const segs = [...m[1].matchAll(/(['"`])([^'"`\n$]*)\1/g)].map(x => x[2])
      .flatMap(x => x.split('/')).filter(x => x && x !== '..' && x !== '.');
    if (segs.length) refs.add(segs.join('/'));
  }
  return refs;
}

/** Predicate over file paths: covered by at least one path reference of a unit test. */
function referencedBy(refs) {
  const list = [...refs];
  return f => list.some(r => f === r || f.startsWith(r + '/'));
}

const SURFACES = Object.freeze({
  // ctx.unit(f): file readable by the unit suites ('(unknown)' reader => whole tree).
  backend: (f, ctx) => scope.isBackendFile(f) || scope.isGoldenCdrFile(f) || /^tools\/golden-cdr\//.test(f)
    || /^scripts\//.test(f) || ctx.unit(f),
  // The coverage job runs the whole unit suite: same readable inputs + instrumented sources.
  coverage: (f, ctx) => scope.isBackendSourceFile(f) || /^tests\/(?:unit|helpers|fixtures|setup)\//.test(f)
    || f === 'governance/coverage-thresholds.json' || /^scripts\//.test(f) || ctx.unit(f),
  migrations: f => scope.isMigrationFile(f) || scope.isLiveSchemaFile(f)
    || /^(?:docs\/db\/|scripts\/(?:check-(?:schema|migration)[^/]*|ci-migrate)\.js$)/.test(f),
  // DB rebuild + integration + API E2E: anything executable or SQL (doubt => run).
  // The E2E API suites serve public/: it is an input.
  from_scratch: f => !/^(?:docs\/(?!db\/)|.*\.md$)/.test(f),
  dashboard: f => scope.isDashboardFile(f) || /^tests\/e2e\//.test(f) || SHARED_COMPONENT(f),
  boutique: f => scope.isBoutiqueRelevant(f) || /^public\/boutique\//.test(f) || SHARED_COMPONENT(f),
  governance: f => scope.isGovernanceFile(f) || scope.isDashboardFile(f) || scope.isBoutiqueRelevant(f)
    || SHARED_COMPONENT(f) || /^(?:docs|governance)\//.test(f),
  provider_contracts: f => scope.isProviderProofOnlyFile(f),
  // Canonical preflight: whole tree + base + contract (lockfile included). The PR body is NOT an
  // input: its only body-dependent check (touched-tests justification) is the always-run Metadata gate.
  preflight: () => true,
});

function lsTree(ref) {
  const r = cp.spawnSync('git', ['ls-tree', '-r', '-z', ref], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('ls-tree-failed:' + String(r.stderr || '').trim());
  return r.stdout.split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    return { blob: line.slice(0, tab).split(' ')[2], path: line.slice(tab + 1) };
  });
}

function hashEntries(entries) {
  const h = crypto.createHash('sha256');
  for (const e of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    h.update(e.path + '\0' + e.blob + '\n');
  }
  return h.digest('hex');
}

/** Predicate: file readable by the unit suites. Unknown reader/test => everything (doubt rule). */
function unitReadable(entries, readText) {
  if (!readText) return () => true;
  const refs = new Set();
  for (const e of entries.filter(x => UNIT_TEST(x.path))) {
    const t = readText(e.path);
    if (typeof t !== 'string') return () => true;
    for (const r of extractRefs(t)) refs.add(r);
  }
  return referencedBy(refs);
}

function readBlobs(entries) {
  if (!entries.length) return new Map();
  const r = cp.spawnSync('git', ['cat-file', '--batch'], { input: entries.map(e => e.blob).join('\n') + '\n', maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const buf = r.stdout, out = new Map();
  let pos = 0;
  for (const e of entries) {
    const nl = buf.indexOf(10, pos);
    const head = buf.toString('utf8', pos, nl).split(' ');
    if (head[1] !== 'blob') return null;
    const size = Number(head[2]);
    out.set(e.path, buf.toString('utf8', nl + 1, nl + 1 + size));
    pos = nl + 1 + size + 1;
  }
  return out;
}

/**
 * entries: [{path, blob}]; readText(path) => string|null gives the test sources. Pure when
 * readText is injected. No reader (or an unreadable test) => the unit suites' inputs are unknown
 * => every file is an input of the Backend/coverage gates.
 */
function computeFingerprints(entries, { base = '', readText = null } = {}) {
  const contract = entries.filter(e => CONTRACT_FILE(e.path));
  const ctx = { unit: unitReadable(entries, readText) };
  const gates = {};
  for (const [gate, surface] of Object.entries(SURFACES)) {
    const own = entries.filter(e => !CONTRACT_FILE(e.path) && surface(e.path, ctx));
    const extra = gate === 'preflight' ? '\nbase=' + base : '';
    gates[gate] = crypto.createHash('sha256')
      .update(CONTRACT_VERSION + '\n' + hashEntries([...own, ...contract]) + extra).digest('hex');
  }
  return { v: CONTRACT_VERSION, gates };
}

function fingerprintsFromRef(ref, opts = {}) {
  const entries = lsTree(ref);
  const texts = readBlobs(entries.filter(e => UNIT_TEST(e.path)));
  return computeFingerprints(entries, { ...opts, readText: texts ? p => texts.get(p) : null });
}

const LINE = 'PROOF_FINGERPRINTS: ';
function formatLine(fp) { return LINE + JSON.stringify(fp); }
function parseLog(log) {
  const plain = String(log || '').replace(/\x1b\[[0-9;]*m/g, '');
  const found = [...plain.matchAll(/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?PROOF_FINGERPRINTS: (\{.*\})\s*$/gm)].map(m => m[1]);
  if (new Set(found).size !== 1) return null; // absent or ambiguous => no proof
  try {
    const fp = JSON.parse(found[0]);
    return fp && typeof fp.v === 'string' && fp.gates && typeof fp.gates === 'object' ? fp : null;
  } catch { return null; }
}

/** Result: {equal, reason}. Missing/ambiguous => not equal (gate runs). */
function compareGate(previous, current, gate) {
  if (!previous || !current) return { equal: false, reason: 'fingerprint-missing' };
  if (previous.v !== current.v) return { equal: false, reason: 'proof-contract-version-changed' };
  const a = previous.gates?.[gate], b = current.gates?.[gate];
  if (typeof a !== 'string' || typeof b !== 'string') return { equal: false, reason: 'fingerprint-missing' };
  return a === b ? { equal: true, reason: 'input-fingerprint-identical' }
    : { equal: false, reason: 'input-fingerprint-changed' };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const get = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : ''; };
  process.stdout.write(formatLine(fingerprintsFromRef(get('--ref') || 'HEAD', { base: get('--base') })) + '\n');
}

module.exports = {
  CONTRACT_VERSION, SURFACES, CONTRACT_FILE, SHARED_COMPONENT,
  UNIT_TEST, extractRefs, referencedBy, unitReadable, computeFingerprints, fingerprintsFromRef, formatLine, parseLog, compareGate,
};
