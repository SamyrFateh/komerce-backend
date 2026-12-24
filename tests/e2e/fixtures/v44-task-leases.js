'use strict';
// Isolated API double: a write is authorized only by a claim on the same
// dossier and browser session. Keep coordination events separate from business writes.
function taskLeases(paths) {
  const allowed = new Set(paths), owners = new Map(), operations = [];
  const tokenOf = request => request.headers()['x-hub-task-session'];
  function owns(path, request) {
    return Boolean(owners.has(path) && owners.get(path) === tokenOf(request));
  }
  async function handle(route, path) {
    if (!allowed.has(path)) return false;
    const req = route.request(), token = tokenOf(req);
    const reply = (status, json) => route.fulfill({ status, json });
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(token || '')) {
      await reply(400, { code: 'INVALID_SESSION' }); return true;
    }
    const row = () => owners.has(path) ? { mine: owns(path, req), owner: 'Agent test', expires_at: new Date(Date.now() + 120000).toISOString() } : null;
    if (req.method() === 'GET') { await reply(200, { lease: row() }); return true; }
    const op = req.method() === 'POST' && req.postDataJSON()?.operation;
    if (!['claim', 'renew', 'release'].includes(op)) { await reply(405, { code: 'INVALID_OPERATION' }); return true; }
    if ((owners.has(path) && !owns(path, req)) || (op !== 'claim' && !owns(path, req))) {
      await reply(409, { code: 'LEASE_NOT_OWNED' }); return true;
    }
    operations.push({ path, operation: op });
    if (op === 'release') owners.delete(path); else owners.set(path, token);
    await reply(200, row() || { released: true }); return true;
  }
  return { handle, owns, operations };
}
module.exports = { taskLeases };
