/**
 * Monte Expéditions & douane V43 (/dashboards/v43/shipping/) sur une API simulée en lecture seule (tests uniquement).
 * La fixture est DÉRIVÉE du module de la référence : `shippingRowsFromMaquette` lit control52 (étapes FORWARDER, TRANSPORT, CUSTOMS) ; jamais un fichier versionné.
 * Toute clé doit exister dans le sérialiseur serveur (tests/unit/v43-shipping-adapter-contract.test.js).
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';

/** Dans la page de la maquette : positions physiques du marché (transitaire, transport, douane). */
const shippingRowsFromMaquette = (page, market) => page.evaluate(m => ({
  name: markets[m][0], currency: markets[m][1],
  rows: control52.filter(x => x.market === m && ['FORWARDER', 'TRANSPORT', 'CUSTOMS'].includes(x.stage)).map(x => ({ ref: x.ref, stage: x.stage, units: x.units, health: x.health, cause: x.cause }))
}), market);

const parcel = (x, status) => ({ reference: 'P-' + x.ref, status, weight_kg: null, shipped_at: null, updated_at: null, order_ref: x.ref, destination_island: null, client_name: null, relais_name: null, item_count: x.units });
const shipment = x => ({ reference: x.ref, shipment_date: null, transitaire_name: 'Transitaire', transport_mode: 'sea', cif_value_kmf: 1000, customs_paid_kmf: 100, freight_kmf: 50, total_weight_kg: null, nb_parcels: 1,
  allocation_method: null, status: 'pending', is_active: true, declared_at: null, created_at: null, linked_parcels: 1, customs_held: x.health !== 'GREEN', hold_reason: x.health !== 'GREEN' ? x.cause : null, hold_held_at: null, hold_held_by_role: null, journey_reference: null });
function workspace(code, data) {
  const rows = data.rows;
  const ready = rows.filter(x => x.stage === 'FORWARDER').map(x => parcel(x, 'shipped')), inTransit = rows.filter(x => x.stage === 'TRANSPORT').map(x => parcel(x, 'in_transit'));
  const shipments = rows.filter(x => x.stage === 'CUSTOMS').map(shipment);
  return { scope: { code, name: data.name || 'Marché ' + code, currency: data.currency || 'XAF' }, summary: { transit_ready: ready.length, transit_active: inTransit.length, customs_pending: shipments.length, customs_declared: 0, customs_candidates: 0 },
    signals: {}, transit: { ready, in_transit: inTransit, history: [] }, customs: { shipments, candidates: [] } };
}
async function mountShipping(page, { role = 'admin', markets = ['CM', 'KM'], memberships = null, models = {}, reads = [], writes = [], deny = [], onWrite = null, onJourney = null, query = "" } = {}) {
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url()), p = u.pathname;
    if (r.request().method() !== 'GET' && onWrite) { const rq = r.request(); writes.push({ method: rq.method(), path: p, body: rq.postDataJSON() }); const reply = await onWrite(rq.method(), p, rq.postDataJSON(), writes.length); return reply === null ? r.abort('connectionreset') : r.fulfill(reply); }
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + p); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p.startsWith('/api/')) reads.push(p + u.search);
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, memberships }); return r.fulfill({ status: c.status, json: c.json }); }
    const journey = /^\/api\/admin\/workspaces\/shipping-customs\/market\/([A-Z]{2})\/international(?:\/([^/]+))?$/.exec(p);
    if (journey && onJourney) return r.fulfill(await onJourney(journey[1], journey[2] && decodeURIComponent(journey[2])));
    const m = /^\/api\/admin\/workspaces\/shipping-customs\/market\/([A-Z]{2})$/.exec(p);
    if (m) {
      if (deny.includes(m[1]) || !models[m[1]]) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      return r.fulfill({ json: workspace(m[1], models[m[1]]) });
    }
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/shipping/index.html' + query, { waitUntil: 'domcontentloaded' });
}
module.exports = { mountShipping, shippingRowsFromMaquette, workspace, ORIGIN };
