#!/usr/bin/env node
'use strict';

/**
 * Delta-aware replacement for the whole-PR-diff `paths:` trigger (CI-EFFICIENCY L6).
 * GitHub evaluates `on.pull_request.paths` on the full PR diff, so every push
 * replays the proof. Here the workflow's own path surface is fingerprinted at
 * the last successful run's head and at the current head: identical content =>
 * the proof is still valid and the heavy job is skipped (explicitly logged);
 * any difference, missing proof, unparsable filter or negated glob => it runs.
 */

const fs = require('fs');
const cp = require('child_process');
const crypto = require('crypto');

function parsePaths(yamlText) {
  const lines = String(yamlText).split('\n');
  const i = lines.findIndex(l => /^ {2}pull_request:\s*$/.test(l));
  if (i < 0) return null;
  let j = i + 1;
  while (j < lines.length && /^ {4}\S/.test(lines[j]) === false && /^ {2}\S/.test(lines[j]) === false) j++;
  if (!/^ {4}paths:\s*$/.test(lines[j] || '')) return null;
  const out = [];
  for (j += 1; j < lines.length; j++) {
    const m = lines[j].match(/^ {6}-\s+['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/);
    if (m) { out.push(m[1]); continue; }
    if (/^\s*(?:#.*)?$/.test(lines[j])) continue;
    break;
  }
  return out.length && !out.some(p => p.startsWith('!')) ? out : null;
}

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

function surfaceHash(entries, patterns, extra = []) {
  const res = patterns.map(globToRegex);
  const h = crypto.createHash('sha256');
  const own = entries.filter(e => res.some(r => r.test(e.path)) || extra.includes(e.path))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  for (const e of own) h.update(e.path + '\0' + e.blob + '\n');
  return { hash: h.digest('hex'), count: own.length };
}

/** Pure: skip only when the surface is non-empty-identical. */
function decideSkip({ patterns, previousEntries, currentEntries, workflowPath }) {
  if (!patterns) return { skip: false, reason: 'filter-unparsable-run' };
  if (!previousEntries) return { skip: false, reason: 'no-previous-green-proof-run' };
  const extra = [workflowPath, 'package-lock.json', 'scripts/ci-path-delta-guard.js'];
  const a = surfaceHash(previousEntries, patterns, extra), b = surfaceHash(currentEntries, patterns, extra);
  return a.hash === b.hash && b.count > 0
    ? { skip: true, reason: 'surface-identical-to-last-green-run' }
    : { skip: false, reason: 'surface-changed-since-last-green-run' };
}

function lsTree(ref) {
  const r = cp.spawnSync('git', ['ls-tree', '-r', '-z', ref], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) return null;
  return r.stdout.split('\0').filter(Boolean).map(l => { const t = l.indexOf('\t'); return { blob: l.slice(0, t).split(' ')[2], path: l.slice(t + 1) }; });
}

async function main() {
  const { WORKFLOW_FILE, HEAD_SHA, HEAD_REF, REPOSITORY, GH_TOKEN, GITHUB_OUTPUT } = process.env;
  const emit = d => { console.log('path-delta ' + JSON.stringify(d)); if (GITHUB_OUTPUT) fs.appendFileSync(GITHUB_OUTPUT, `skip=${d.skip}\nreason=${d.reason}\n`); };
  try {
    const patterns = parsePaths(fs.readFileSync(WORKFLOW_FILE, 'utf8'));
    const name = WORKFLOW_FILE.split('/').pop();
    const res = await fetch(`https://api.github.com/repos/${REPOSITORY}/actions/workflows/${name}/runs?event=pull_request&status=completed&branch=${encodeURIComponent(HEAD_REF)}&per_page=15`,
      { headers: { Authorization: 'Bearer ' + GH_TOKEN, Accept: 'application/vnd.github+json' } });
    const runs = res.ok ? ((await res.json()).workflow_runs || []).filter(r => r.conclusion === 'success' && r.head_sha !== HEAD_SHA) : [];
    let previousEntries = null;
    for (const r of runs) {
      if (cp.spawnSync('git', ['fetch', '--no-tags', '--depth=1', 'origin', r.head_sha]).status !== 0) continue;
      previousEntries = lsTree(r.head_sha); if (previousEntries) break;
    }
    emit(decideSkip({ patterns, previousEntries, currentEntries: lsTree(HEAD_SHA) || [], workflowPath: WORKFLOW_FILE }));
  } catch (e) { emit({ skip: false, reason: 'guard-error-run:' + e.message }); }
}

if (require.main === module) main();

module.exports = { parsePaths, globToRegex, surfaceHash, decideSkip };
