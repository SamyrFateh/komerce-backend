/**
 * Monte le Comptoir Relais V43 servi par l'application (/dashboards/v43/relay/) sur une API simulée (tests uniquement).
 * La fixture est DÉRIVÉE du module de la référence (commandes, clients, articles) : `relayRowsFromMaquette` lit la maquette, jamais un fichier versionné.
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
const RELAY = { relais_id: '9b1f0000-0000-4000-8000-0000000000a1', name: 'Relais AJ01' };

/** Dans la page de la maquette (acteur relais) : commandes du relais, clients, articles et faits calculés par la maquette. */
const relayRowsFromMaquette = page => page.evaluate(() => {
  const rows = v43Rows().map(o => ({ ref: o.ref, client: o.client, name: v43Names[o.client], rail: o.rail, amount: o.amount, paid: v43Paid(o), facts: (({ ready, handed, total }) => ({ ready, handed, total }))(v43Facts(o)),
    items: v43Lines(o).map(l => ({ name: product[l.sku][0], qty: l.qty })) }));
  return rows;
});

/** Réponses API dérivées des lignes de la maquette. `extra` permet d'ajouter une ligne d'un autre relais/marché pour les tests de refus. */
function apiFromRows(rows, { relayName = RELAY.name, market = 'KM', extra = [] } = {}) {
  const orders = rows.map((r, i) => ({ id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'), reference: r.ref, status: r.facts.handed && r.facts.handed === r.facts.total ? 'collected' : r.facts.ready ? 'available' : 'in_transit',
    market_code: market, payment_mode: r.rail === 'cash' ? 'cash_relais' : 'card', payment_status: r.paid ? 'paid' : 'pending', a_encaisser: { amount: r.amount, currency: 'KMF', available: true },
    total_kmf: r.amount, client_nom: r.name, client_phone: '+269' + r.client.replace(/\D/g, '').padStart(7, '0'), relais_nom: relayName, relay_ready_units: r.facts.ready, relay_handed_units: r.facts.handed,
    nb_items: r.items.length, incidents_ouverts: 0, available_at: null, created_at: '2026-11-29T08:00:00Z' }));
  const all = [...orders, ...extra];
  const details = Object.fromEntries(orders.map((o, i) => [o.id, { order: { id: o.id, reference: o.reference }, items: rows[i].items.map(x => ({ produit: x.name, quantity: x.qty, prix_kmf: 0 })) }]));
  const pending = orders.filter(o => o.payment_mode === 'cash_relais' && o.payment_status !== 'paid');
  const dashboard = { kpi: { cash_a_encaisser: pending.length, montant_cash_par_devise: pending.length ? [{ currency: 'KMF', amount: pending.reduce((n, o) => n + o.total_kmf, 0) }] : [], cash_sans_montant_local: 0 }, alertes: [] };
  const collections = { collections: orders.filter(o => o.payment_mode === 'cash_relais' && o.payment_status === 'paid').map((o, i) => ({ id: 'aaaa' + String(i).padStart(4, '0') + '-0000-4000-8000-000000000000', order_reference: o.reference, amount_kmf: o.total_kmf, confirmed_at: '2026-11-29T10:00:00Z', agent_name: 'Agent relais' })) };
  return { orders: { total: all.length, orders: all }, details, dashboard, collections, deposits: { deposits: [] }, incidents: { incidents: [] } };
}

async function mountRelay(page, { role = 'agent_relais', api, relay = RELAY, markets = [], writes = [], reads = [], custody = null }) {
  const memberships = role === 'market_operator' ? markets.map(m => ({ market_code: m, capabilities: ['operations.read'] })) : null;
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url());
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + u.pathname); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (u.pathname.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, u.pathname.slice('/dashboards/v43/'.length)) });
    if (u.pathname.startsWith('/api/')) reads.push(u.pathname);
    if (u.pathname === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, relay, memberships }); return r.fulfill({ status: c.status, json: c.json }); }
    if (u.pathname === '/api/relay/orders') return r.fulfill({ json: api.orders });
    if (u.pathname.startsWith('/api/relay/orders/')) { const d = api.details[decodeURIComponent(u.pathname.split('/').pop())]; return d ? r.fulfill({ json: d }) : r.fulfill({ status: 404, body: '' }); }
    if (u.pathname === '/api/relay/incidents') return r.fulfill({ json: api.incidents });
    if (u.pathname === '/api/relay/dashboard') return r.fulfill({ json: api.dashboard });
    if (u.pathname === '/api/cash/collections') return r.fulfill({ json: api.collections });
    if (u.pathname === '/api/cash/deposits') return r.fulfill({ json: api.deposits });
    if (/\/cash-custody$/.test(u.pathname)) return custody ? r.fulfill({ json: custody }) : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/relay/index.html', { waitUntil: 'domcontentloaded' });
}
module.exports = { mountRelay, relayRowsFromMaquette, apiFromRows, RELAY, ORIGIN };
