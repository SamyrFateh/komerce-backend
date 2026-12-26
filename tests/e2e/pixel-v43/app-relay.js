/**
 * Monte le Comptoir Relais V43 servi par l'application (/dashboards/v43/relay/) sur une API simulée (tests uniquement).
 * La fixture est DÉRIVÉE du module de la référence (commandes, clients, articles) : `relayRowsFromMaquette` lit la maquette, jamais un fichier versionné.
 */
'use strict';
const path = require('path');
const { readFileSync } = require('fs');
const { injectV44Bridge, v44Policy } = require('../../../bootstrap/v44-front');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
const RELAY = { relais_id: '9b1f0000-0000-4000-8000-0000000000a1', name: 'AJ01', market_code: 'KM' };

/** Dans la page de la maquette (acteur relais) : commandes du relais, clients, articles et faits calculés par la maquette. */
const relayRowsFromMaquette = page => page.evaluate(() => {
  const rows = v43Rows().map(o => ({ ref: o.ref, client: o.client, name: v43Names[o.client], rail: o.rail, amount: o.amount, paid: v43Paid(o), facts: (({ ready, handed, total }) => ({ ready, handed, total }))(v43Facts(o)),
    items: v43Lines(o).map(l => ({ name: product[l.sku][0], qty: l.qty })) }));
  return rows;
});

/** Réponses API dérivées des lignes de la maquette. Le seed du relais KM ne contient AUCUNE KOMBOX : `shipments` est vide par défaut (parité) ; `collected: true` ajoute des encaissements (le seed n'en contient aucun : « Aucun encaissement ») ; `kombox: true` ajoute un scénario de test non dérivé du seed (vues avec données). `extra` permet d'ajouter une ligne d'un autre relais/marché pour les tests de refus. */
function apiFromRows(rows, { relayName = RELAY.name, market = 'KM', extra = [], kombox = false, collected = false } = {}) {
  const orders = rows.map((r, i) => ({ id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'), reference: r.ref, status: r.facts.handed && r.facts.handed === r.facts.total ? 'collected' : r.facts.ready ? 'available' : 'in_transit',
    market_code: market, payment_mode: r.rail === 'cash' ? 'cash_relais' : 'card', payment_status: r.paid ? 'paid' : 'pending', a_encaisser: { amount: r.amount, currency: 'KMF', available: true },
    total_kmf: r.amount, client_nom: r.name, client_phone: r.client.replace(/\D/g, ''), relais_nom: relayName, relay_ready_units: r.facts.ready, relay_handed_units: r.facts.handed,
    nb_items: r.items.length, incidents_ouverts: 0, available_at: null, created_at: '2026-11-29T08:00:00Z' }));
  const all = [...orders, ...extra];
  const details = Object.fromEntries(orders.map((o, i) => [o.id, { order: { id: o.id, reference: o.reference }, items: rows[i].items.map(x => ({ produit: x.name, quantity: x.qty, prix_kmf: 0 })) }]));
  const pending = orders.filter(o => o.payment_mode === 'cash_relais' && o.payment_status !== 'paid');
  const dashboard = { kpi: { cash_a_encaisser: pending.length, montant_cash_par_devise: pending.length ? [{ currency: 'KMF', amount: pending.reduce((n, o) => n + o.total_kmf, 0) }] : [], cash_sans_montant_local: 0 }, alertes: [] };
  const collections = { collections: (!collected ? [] : orders).filter(o => o.payment_mode === 'cash_relais' && o.payment_status === 'paid').map((o, i) => ({ id: 'aaaa' + String(i).padStart(4, '0') + '-0000-4000-8000-000000000000', order_reference: o.reference, amount_kmf: o.total_kmf, confirmed_at: '2026-11-29T10:00:00Z', agent_name: 'Agent relais' })) };
  // Lectures V35 : expéditions > KOMBOX > commandes > articles (clés du sérialiseur relay-shipment-receipt) et files du relais (operations-workspace).
  const shipments = { market: { id: 'm-' + market, code: market }, shipments: !kombox ? [] : [{ reference: 'EXP-TEST-1', stage: 'local_delivery', forwarder_name: 'Transitaire test', transport_mode: 'air', receivable: true,
    boxes: [{ unit_id: 'u-1', reference: 'KB-TEST-1', state: 'ARRIVED', bags: [], orders: orders.map((o, i) => ({ order_id: o.id, reference: o.reference, items: rows[i].items.map((x, k) => ({
      order_item_id: 'i-' + i + '-' + k, product: x.name, ordered: x.qty + 1, expected: x.qty, shipped: x.qty, missing: 1, received: k ? x.qty : null, received_gap: k ? 0 : null, incident_id: null, handed: o.relay_handed_units ? 1 : 0 })) })) }] }] };
  const workspace = { scope: { code: market, name: 'Marché', currency: 'KMF' }, summary: { relay_to_receive: kombox ? 1 : 0, relay_to_collect: orders.filter(o => o.relay_ready_units).length }, queues: { relay: { to_receive: [],
    to_collect: orders.filter(o => o.relay_ready_units).map(o => ({ reference: 'P-' + o.reference, order_ref: o.reference, status: 'available', item_count: o.relay_ready_units, relais_name: relayName })) } } };
  return { orders: { total: all.length, orders: all }, details, dashboard, collections, deposits: { deposits: [] }, incidents: { incidents: [] }, shipments, workspace };
}

async function mountRelay(page, { role = 'agent_relais', api, relay = RELAY, markets = [], writes = [], reads = [], custody = null, ops = null, onWrite = null, memberships = null, v44 = false, leases = null }) {
  const delegated = memberships || (role === 'market_operator' ? markets.map(m => ({ market_code: m, capabilities: ['operations.read'] })) : null);
  const origin = v44 ? 'https://komerce.test' : ORIGIN;
  await page.route(origin + '/**', async r => {
    const u = new URL(r.request().url());
    if (leases && await leases.handle(r, u.pathname)) return;
    if (leases && r.request().method() === 'POST') {
      const match = u.pathname.match(/\/orders\/([^/]+)\/confirm-cash$/);
      const receipt = u.pathname.endsWith('/receive');
      const leasePath = match ? '/api/relay/task-leases/relay_cash/' + match[1] : receipt ? u.pathname.replace(/\/receive$/, '/task-lease') : null;
      if (leasePath && !leases.owns(leasePath, r.request())) return r.fulfill({ status: 409, json: { code: 'LEASE_NOT_OWNED' } });
    }
    if (r.request().method() !== 'GET' && onWrite) { const rq = r.request(); writes.push({ method: rq.method(), path: u.pathname, body: rq.postDataJSON() }); const reply = await onWrite(rq.method(), u.pathname, rq.postDataJSON(), writes.length); return reply === null ? r.abort('connectionreset') : r.fulfill(reply); }
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + u.pathname); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (v44 && u.pathname === '/admin') {
      const frozen = readFileSync(path.join(__dirname, '../../../docs/recette/v44/Komerce_V44_maquette.html'));
      return r.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': v44Policy(frozen), 'x-admin-generation': 'v44-r0' }, body: injectV44Bridge(frozen) });
    }
    if (v44 && ['/dashboards/v44/bridge/r0.js', '/dashboards/v44/bridge/post-navigation.js', '/dashboards/v44/bridge/mobile.js', '/dashboards/v44/bridge/relay.js', '/dashboards/v44/bridge/logistics-presentation.js', '/dashboards/v44/bridge/transaction-forms.css'].includes(u.pathname)) return r.fulfill({ path: path.join(V43, '..', u.pathname.slice('/dashboards/'.length)) });
    // V44 mounts the canonical SAV workspace in the relay iframe; serve its actual scripts.
    if (v44 && ['/dashboards/canonical/js/primitives.js', '/dashboards/canonical/js/operations-workspace.js', '/dashboards/canonical/css/operations-workspace.css'].includes(u.pathname)) return r.fulfill({ path: path.join(V43, '..', u.pathname.slice('/dashboards/'.length)) });
    if (u.pathname.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, u.pathname.slice('/dashboards/v43/'.length)) });
    if (u.pathname.startsWith('/api/')) reads.push(u.pathname);
    if (v44 && u.pathname === '/api/auth/me') return r.fulfill({ json: { id: 'relay-actor', role } });
    if (u.pathname === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, relay, memberships: delegated }); return r.fulfill({ status: c.status, json: c.json }); }
    if (u.pathname === '/api/relay/tracking') {
      const offset=Number(u.searchParams.get('offset')||0),limit=Number(u.searchParams.get('limit')||30);
      const ref=(u.searchParams.get('reference')||'').toUpperCase();
      const statuses=(u.searchParams.get('status')||'').split(',').filter(Boolean);
      const orders=api.orders.orders.filter(o=>(!ref||o.reference.toUpperCase().includes(ref))&&(!statuses.length||statuses.includes(o.status))).map(o=>({
        id:o.id,reference:o.reference,status:o.status,payment_status:o.payment_status,created_at:'2026-12-10T00:00:00Z',incidents_open:0,
        items:(api.details[o.id]?.items||[]).map((i,n)=>({id:o.id+'-'+n,product:i.produit,quantity:i.quantity,ready:n===0?o.relay_ready_units:0,handed:n===0?o.relay_handed_units:0,shipped:0,received:0,article_references:[]}))
      }));
      return r.fulfill({json:{orders:orders.slice(offset,offset+limit),offset,limit,has_more:orders.length>offset+limit}});
    }
    if (u.pathname === '/api/relay/orders') return r.fulfill({ json: api.orders });
    if (u.pathname === '/api/relay/orders/details') return r.fulfill({ json: { details: Object.fromEntries((u.searchParams.get('ids') || '').split(',').filter(id => api.details[id]).map(id => [id, api.details[id]])) } });
    if (u.pathname.startsWith('/api/relay/orders/')) { const d = api.details[decodeURIComponent(u.pathname.split('/').pop())]; return d ? r.fulfill({ json: d }) : r.fulfill({ status: 404, body: '' }); }
    if (u.pathname === '/api/relay/incidents') return r.fulfill({ json: api.incidents });
    if (u.pathname === '/api/relay/dashboard') return r.fulfill({ json: api.dashboard });
    if (u.pathname === '/api/cash/collections') return r.fulfill({ json: api.collections });
    if (u.pathname === '/api/cash/deposits') return r.fulfill({ json: api.deposits });
    if (u.pathname.startsWith('/api/admin/workspaces/operations/market/')) {
      const rest = u.pathname.split('/api/admin/workspaces/operations/market/')[1].split('/'), code = rest[0], sub = rest.slice(1).join('/');
      if (role === 'agent_hub' || (ops && ops.deny)) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      if (code !== api.workspace.scope.code) return r.fulfill({ status: 403, json: { code: 'relay_actor_market_mismatch' } });
      if (sub === '') return r.fulfill({ json: api.workspace });
      if (sub === 'relay-shipments') return r.fulfill({ json: api.shipments });
      if (sub === 'relay/boxes/scan') return u.searchParams.get('code') === 'KB-TEST-1' ? r.fulfill({ json: { ok: true, shipment_reference: 'EXP-TEST-1', stage: 'local_delivery', box_reference: 'KB-TEST-1', items: [{ order_item_id: 'i-0-0', product: 'Article test', expected_in_box: 2, repere: null, attested: false, received: null }] } }) : r.fulfill({ status: 404, json: { code: 'HUB_LABEL_NOT_FOUND' } });
      return r.fulfill({ status: 404, body: '' });
    }
    if (/\/cash-custody$/.test(u.pathname)) return custody ? r.fulfill({ json: custody }) : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(origin + (v44 ? '/admin' : '/dashboards/v43/relay/index.html'), { waitUntil: 'domcontentloaded' });
}
module.exports = { mountRelay, relayRowsFromMaquette, apiFromRows, RELAY, ORIGIN };
