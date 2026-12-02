/**
 * Monte Supervision des opérations V43 (/dashboards/v43/ops/) sur une API simulée en lecture seule (tests uniquement).
 * La fixture est DÉRIVÉE du module de la référence : `opsRowsFromMaquette` lit control52 ; les indicateurs de comptage sont « Non certifié » dans la maquette (aucun chiffre à dériver) ; jamais un fichier versionné.
 * Toute clé doit exister dans le sérialiseur serveur (tests/unit/v43-ops-adapter-contract.test.js).
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
const STAGES = ['ORDER', 'PURCHASING', 'SUPPLIER', 'HUB_RECEIVING', 'HUB_CONTROL', 'FORWARDER', 'TRANSPORT', 'CUSTOMS', 'RELAY'];
const HEALTHS = ['GREEN', 'ORANGE', 'RED', 'UNKNOWN'];
const PHASES = { ORDER: ['ORDER'], PURCHASING: ['PURCHASING', 'SUPPLIER'], HUB: ['HUB_RECEIVING', 'HUB_CONTROL'], CUSTOMS: ['FORWARDER', 'TRANSPORT', 'CUSTOMS'], RELAY: ['RELAY'] };
const TOKEN = 'a'.repeat(32);

/** Dans la page de la maquette : positions de la chaîne (control52) et valeurs littérales des indicateurs, pour un marché. */
const opsRowsFromMaquette = (page, market) => page.evaluate(m => ({
  name: markets[m][0], currency: markets[m][1],
  rows: control52.filter(x => x.market === m).map(x => ({ ref: x.ref, stage: x.stage, health: x.health, cause: x.cause }))
}), market);

const row = x => ({ order_reference: x.ref, stage: x.stage, local_only: false, health: x.health, exception: x.health === 'GREEN' ? null : { code: 'SIGNAL', summary: x.cause, owner_role: null, severity: null },
  exceptions: [], envelope: { type: 'ORDER', refs: [x.ref] }, split: false, transitions: [], lineage: { purchase_orders: [], hub_units: [], parcels: [] } });
function chainFor(rows, drill = null) {
  const counts = Object.fromEntries(STAGES.map(s => [s, Object.fromEntries(HEALTHS.map(h => [h, 0]))]));
  for (const x of rows) counts[x.stage][x.health]++;
  const shown = drill ? rows.filter(x => PHASES[drill.phase].includes(x.stage) && (!drill.health || x.health === drill.health)) : rows;
  return { stages: STAGES.map(key => ({ key, label: key })), population: { total: rows.length, shown: shown.length, limit: 25, complete: !drill, clock: 'current_active_orders', simulation_scope: 'real_only' },
    ...(drill ? {} : { population_census: { token: TOKEN, stage_counts: counts } }),
    ...(drill ? { drill: { phase: drill.phase, health: drill.health, page: 1, page_size: 25, total: shown.length, token: TOKEN } } : {}),
    orders: shown.map(row), by_stage: {}, structural_alerts: [] };
}
const operations = (code, data) => ({ scope: { code, name: data.name || 'Marché ' + code, currency: data.currency || 'XAF' }, thresholds: {}, kpis: [
  { key: 'colis_transit', label: 'Colis en transit', value: null, unit: 'count' }, { key: 'disponibles_relais', label: 'Disponibles relais', value: null, unit: 'count' }],
  active_orders: [], critical_delays: [], signals: [], control_chain: chainFor(data.rows), work_queues: { pending_cash_total: null }, data_quality: { scope_mode: 'market' } });

async function mountOps(page, { role = 'admin', markets = ['CM', 'KM'], memberships = null, models = {}, reads = [], writes = [], deny = [] } = {}) {
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url()), p = u.pathname;
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + p); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p.startsWith('/api/')) reads.push(p + u.search);
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, memberships }); return r.fulfill({ status: c.status, json: c.json }); }
    const m = /^\/api\/admin\/dashboard\/operations\/market\/([A-Z]{2})$/.exec(p);
    if (m) {
      if (deny.includes(m[1]) || !models[m[1]]) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      const q = u.searchParams;
      if (q.has('chain_drill')) {
        if (q.get('token') !== TOKEN) return r.fulfill({ status: 400, json: { error: 'invalid_control_chain_drill', code: 'invalid_control_chain_drill' } });
        const c = chainFor(models[m[1]].rows, { phase: q.get('chain_drill'), health: q.get('health') });
        return c.population.shown ? r.fulfill({ json: c }) : r.fulfill({ status: 409, json: { error: 'control_chain_population_changed', code: 'control_chain_population_changed' } });
      }
      return r.fulfill({ json: operations(m[1], models[m[1]]) });
    }
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/ops/index.html', { waitUntil: 'domcontentloaded' });
}
module.exports = { mountOps, opsRowsFromMaquette, chainFor, operations, STAGES, HEALTHS, PHASES, ORIGIN };
