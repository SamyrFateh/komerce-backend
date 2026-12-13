/**
 * Monte Alertes & exceptions V43 (/dashboards/v43/action/) sur une API simulée en lecture seule (tests uniquement).
 * La fixture est DÉRIVÉE du module de la référence : `actionRowsFromMaquette` lit le tableau `exceptions` du seed de la maquette ; jamais un fichier versionné.
 * Toute clé doit exister dans le sérialiseur serveur (tests/unit/v43-action-adapter-contract.test.js).
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
const SEVERITY = { Critique: 'critical', Urgent: 'urgent', Normal: 'warning' };
// Propriétaires du seed -> valeurs `owner_role` du serveur (services/signal-service.js).
const OWNER = { transit: 'customs', finance: 'finance', hub: 'hub', agent: 'hub', relay: 'relais', support: 'admin', sourcing: 'sourcing', financeGroup: 'finance' };

const actionRowsFromMaquette = (page, market) => page.evaluate(m => ({
  name: markets[m][0], currency: markets[m][1],
  rows: exceptions.filter(x => x.market === m).map(x => ({ id: x.id, priority: x.priority, owner: x.owner, motif: x.motif, status: x.status }))
}), market);

const signal = x => ({ signal_ref: 'KSG-' + String(Number(String(x.id).replace(/\D/g, ''))).padStart(6, '0'), family: 'ops', signal_type: 'exception', severity: SEVERITY[x.priority], title: x.motif, summary: null, recommendation: null,
  confidence: null, owner_role: OWNER[x.owner], status: x.status === 'Ouvert' ? 'open' : 'resolved', source_module: null, created_at: '2026-11-27T08:00:00.000Z', updated_at: '2026-11-27T08:00:00.000Z', expires_at: null,
  auto_resolves: false, exception_evidence: { source: null, observed_at: null, closure: 'manual_control', proof_status: 'not_established' }, actions: [],
  work_item: { owner_role: OWNER[x.owner], instruction: null, href: null, actionable: false }, entity: null });
function workspace(code, data, status, severity = '') {
  const sel = (data.rows || []).filter(x => (status === 'resolved') === (x.status !== 'Ouvert') && (!severity || SEVERITY[x.priority] === severity));
  const crit = sel.filter(x => SEVERITY[x.priority] !== 'warning').length;
  return { scope: { mode: 'market_decision_signals', label: 'Centre d’actions · ' + data.name, market_dimension: 'canonical', market: { code, name: data.name, currency: data.currency }, market_note: '' },
    summary: { total_active: sel.length, urgent: crit, warning: sel.length - crit, info: 0, ops: sel.length, economic: 0, sourcing: 0, disputes: 0 },
    work_queues: [], work_queues_basis: 'visible_page', signals: sel.map(signal), pagination: { total: sel.length, limit: 100, offset: 0 } };
}

async function mountAction(page, { role = 'admin', markets = ['CM', 'KM'], memberships = null, models = {}, reads = [], writes = [], deny = [] } = {}) {
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url()), p = u.pathname;
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + p); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p.startsWith('/api/')) reads.push(p + u.search);
    if (p === '/api/auth/me') return r.fulfill({ json: { id: 'f761a3ed-0000-4000-8000-000000000001', role } });
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, memberships }); return r.fulfill({ status: c.status, json: c.json }); }
    const m = /^\/api\/admin\/action-center\/market\/([A-Z]{2})$/.exec(p);
    if (m) {
      if (deny.includes(m[1]) || !models[m[1]]) return r.fulfill({ status: 403, json: { code: 'decision_signal_global_access_denied' } });
      return r.fulfill({ json: workspace(m[1], models[m[1]], u.searchParams.get('status'), u.searchParams.get('severity')) });
    }
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/action/index.html', { waitUntil: 'domcontentloaded' });
}
module.exports = { mountAction, actionRowsFromMaquette, workspace, signal, ORIGIN };
