#!/usr/bin/env node
'use strict';

/**
 * Idempotent dispatch planning for PR enforcement (CI-EFFICIENCY L1).
 *
 * Certification coordinates = (PR, head SHA, base SHA, proof contract). A run
 * already queued/in progress for the same head is never cancelled nor
 * duplicated by a non-content event; a new head may supersede runs of older
 * heads only. Pure function + thin REST CLI.
 */

// Events that can change a certification input.
const CONTENT_ACTIONS = new Set(['opened', 'synchronize', 'reopened']);
const ACTIVE = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);

function planDispatch({ action, changes = {}, headSha, baseSha, runs = [], currentVerdictState = null }) {
  const out = { dispatch: false, markPending: false, cancelRunIds: [], reason: '' };
  if (!/^[0-9a-f]{40}$/.test(headSha || '') || !/^[0-9a-f]{40}$/.test(baseSha || '')) {
    return { ...out, reason: 'invalid-coordinates' };
  }
  // Only runs of OTHER heads are ever cancelled: they certify a stale candidate.
  const stale = runs.filter(r => ACTIVE.has(r.status) && r.head_sha !== headSha).map(r => r.id);
  const sameHeadActive = runs.some(r => ACTIVE.has(r.status) && r.head_sha === headSha);

  if (action === 'edited') {
    const relevant = Boolean(changes && (changes.body || changes.title || changes.base));
    if (!relevant) return { ...out, reason: 'edited-without-certification-input' };
    // Body/title/base changed: the run must read the new metadata. It is queued
    // behind an active same-head run (concurrency group, no cancel), never instead of it.
    return { dispatch: true, markPending: true, cancelRunIds: stale, reason: sameHeadActive ? 'metadata-changed-queued-behind-active' : 'metadata-changed' };
  }
  if (!CONTENT_ACTIONS.has(action)) return { ...out, reason: 'non-certifying-event' };
  if (sameHeadActive) return { ...out, cancelRunIds: stale, reason: 'same-head-already-active' };
  if (action === 'reopened' && currentVerdictState === 'success') {
    return { ...out, cancelRunIds: stale, reason: 'same-head-already-certified' };
  }
  return { dispatch: true, markPending: true, cancelRunIds: stale, reason: 'new-or-unproven-coordinates' };
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('https://api.github.com' + path, {
    method,
    headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 204) throw new Error(method + ' ' + path + ' -> ' + res.status);
  return res.status === 204 ? null : res.json().catch(() => null);
}

async function main() {
  const env = process.env;
  const repo = env.REPOSITORY;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '')) throw new Error('bad-repository');
  const headRef = env.HEAD_REF;
  const runsPayload = await api(`/repos/${repo}/actions/workflows/pr-enforcement.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(headRef)}&per_page=30`);
  const statuses = await api(`/repos/${repo}/commits/${env.HEAD_SHA}/statuses?per_page=30`);
  const verdict = (statuses || []).find(s => s.context === 'Required verdict');
  let changes = {};
  try { changes = JSON.parse(env.EVENT_CHANGES || '{}') || {}; } catch { changes = {}; }
  const plan = planDispatch({
    action: env.EVENT_ACTION, changes, headSha: env.HEAD_SHA, baseSha: env.BASE_SHA,
    runs: (runsPayload && runsPayload.workflow_runs) || [], currentVerdictState: verdict ? verdict.state : null,
  });
  console.log('dispatch-plan ' + JSON.stringify(plan));
  for (const id of plan.cancelRunIds) await api(`/repos/${repo}/actions/runs/${id}/cancel`, { method: 'POST' }).catch(() => null);
  if (!plan.dispatch) return;
  await api(`/repos/${repo}/statuses/${env.HEAD_SHA}`, { method: 'POST', body: { state: 'pending', context: 'Required verdict', description: 'Trusted PR enforcement in progress' } });
  await api(`/repos/${repo}/actions/workflows/pr-enforcement.yml/dispatches`, { method: 'POST', body: {
    ref: headRef,
    inputs: { pr_number: String(env.PR_NUMBER), head_sha: env.HEAD_SHA, base_sha: env.BASE_SHA, head_ref: headRef, base_ref: env.BASE_REF },
  } });
}

if (require.main === module) main().catch(e => { console.error('dispatch-failed: ' + e.message); process.exit(1); });

module.exports = { planDispatch, ACTIVE };
