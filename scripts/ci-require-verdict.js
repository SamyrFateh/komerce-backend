#!/usr/bin/env node
'use strict';

/**
 * Consume the "Required verdict = success for this exact SHA" proof instead of
 * replaying `pr:preflight` (CI-EFFICIENCY L6). Fail-closed: absent, pending or
 * failed verdict => exit 1 after the bounded wait. REST only.
 */

function latestVerdict(statuses) {
  const list = (Array.isArray(statuses) ? statuses : []).filter(s => s && s.context === 'Required verdict');
  list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id);
  return list[0] || null;
}

function decide(statuses) {
  const v = latestVerdict(statuses);
  if (!v) return 'absent';
  return v.state === 'success' ? 'ok' : v.state === 'pending' ? 'pending' : 'failed';
}

async function main() {
  const { REPOSITORY: repo, SHA: sha, GH_TOKEN: token } = process.env;
  const waitMs = Number(process.env.WAIT_MINUTES || 12) * 60000;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '') || !/^[0-9a-f]{40}$/.test(sha || '') || !token) {
    console.error('require-verdict: bad inputs'); process.exit(2);
  }
  const deadline = Date.now() + waitMs;
  for (;;) {
    const res = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/statuses?per_page=50`, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' } });
    const state = res.ok ? decide(await res.json()) : 'absent';
    console.log('require-verdict state=' + state + ' sha=' + sha);
    if (state === 'ok') return;
    if (state === 'failed' || Date.now() >= deadline) { console.error('Required verdict is not green for this SHA: fail closed (no replay).'); process.exit(1); }
    await new Promise(r => setTimeout(r, 30000));
  }
}

if (require.main === module) main();

module.exports = { decide, latestVerdict };
