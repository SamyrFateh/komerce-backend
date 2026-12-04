/**
 * @brief Montage de l'application canonique (routes API simulées, lecture seule) pour les comparaisons pixel V42.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const CANONICAL = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'canonical');
const ORIGIN = 'http://komerce.test';
const RAIL = { SEA: 'SEA_STANDARD', AIR: 'AIR_EXPRESS' };
const sum = (a, f) => a.reduce((n, x) => n + f(x), 0);

/** Projette le seed de la maquette vers la forme /api/hub/board (lecture seule, aucune valeur inventée). */
function seedToBoard(seed) {
  const stepOf = { commitment: 'draft', buy: 'sent', arrival: 'received' };
  const deliveryOf = id => (seed.deliveries || []).find(d => d.poIds.includes(id));
  const settled = p => p.stage === 'arrival' && sum(p.lines, l => Math.max(0, l.qty - l.good - l.resolved)) === 0
    && seed.units.filter(u => u.po === p.id && u.state !== 'labelled' && u.state !== 'packed' && u.state !== 'dispatched').length === 0
    && !seed.exceptions.some(e => e.po === p.id && e.state !== 'closed');
  const purchase_orders = seed.pos.map(p => {
    const ordered = sum(p.lines, l => l.qty), received = sum(p.lines, l => l.good);
    const d = deliveryOf(p.id);
    return {
      id: p.id, reference: p.id, market: p.market, supplier: p.supplier,
      order_references: [...new Set(p.lines.map(l => l.order))], order_count: new Set(p.lines.map(l => l.order)).size,
      order_lines: p.lines.map(l => ({ order_ref: l.order, product: (seed._derived.products || {})[l.sku] || null, product_sku_id: null, ordered: l.qty, relais_code: l.relay, requested_transport_rail: RAIL[l.rail], fifo_rank: null, fifo_next: false, expected: l.qty, received: l.good, missing: Math.max(0, l.qty - l.good) })), ordered, expected: ordered, received, missing: Math.max(0, ordered - received), anomalies: sum(p.lines, l => l.bad),
      purchase_stage: stepOf[p.stage] === 'draft' ? 'draft' : 'sent', purchase_step: stepOf[p.stage], trigger_mode: (seed.dirV2 || {})[p.id]?.mode === 'api' ? 'auto' : 'manual',
      amount: (seed.dirV2 || {})[p.id] ? { value: (seed.dirV2[p.id].actual ?? seed.dirV2[p.id].estimate), currency: 'EUR' } : null, exceptions: [], cancelled: false, reception_complete: false, physical_settled: settled(p),
      receipt_evidence: d ? [{ reference: d.id, received_at: '2026-11-29T10:00:00Z' }] : [],
    };
  });
  const groups = new Map();
  for (const u of seed.units) {
    const k = [u.market, u.relay, u.rail].join('|');
    const g = groups.get(k) || { market: u.market, relay: u.relay, relay_code: u.relay, rail: RAIL[u.rail], group_key: k, to_pack: 0, boxes_in_progress: 0, boxes_to_dispatch: 0, boxes_to_attach: 0, boxes_to_handover: 0 };
    if (u.state === 'labelled' && !u.box) g.to_pack++;
    groups.set(k, g);
  }
  for (const b of seed.boxes) {
    const g = groups.get(b.group); if (!g) continue;
    if (b.state === 'open') g.boxes_in_progress++;
    if (b.state === 'sealed' && !b.ship) g.boxes_to_attach++;
    if (b.state === 'sealed' && b.ship) g.boxes_to_handover++;
  }
  return {
    scope: 'HUB_GLOBAL', markets: ['KM', 'CM', 'CG'], orders: [], purchase_orders,
    relay_reception: seed.ships.filter(s => s.state === 'accepted').map(s => ({ market: 'KM', relay_code: 'AJ01', shipment_ref: s.id, boxes_waiting: seed.boxes.filter(b => b.ship === s.id && !b.relayReceipt).length, boxes_received: seed.boxes.filter(b => b.ship === s.id && b.relayReceipt).length })),
    customer_orders_pending: (seed._derived?.customer_orders_pending || []).map(o => ({ market: o.market, order_ref: o.order_ref, articles: o.articles })), relay_reception: [], logistics_work: [...groups.values()],
    logistics_work: [...groups.values()],
  };
}

async function mountApp(page, role, board) {
  await page.route(ORIGIN + '/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() !== 'GET') return route.fulfill({ status: 405, body: 'readonly' });
    if (url.pathname === '/admin/hub') return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { role, id: 'f761a3ed-0000-4000-8000-000000000001' } });
    if (url.pathname === '/api/hub/board') return route.fulfill({ json: board });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/admin/hub', { waitUntil: 'domcontentloaded', timeout: 20000 });
}

/** Routes communes : coque canonique + auth ; `extra` répond aux lectures spécifiques du poste. */
async function mountPage(page, pagePath, role, extra) {
  await page.route(ORIGIN + '/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() !== 'GET') return route.fulfill({ status: 405, body: 'readonly' });
    if (url.pathname === pagePath) return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { role, id: 'f761a3ed-0000-4000-8000-000000000001', full_name: role === 'agent_transitaire' ? 'Atlas Transit' : undefined } });
    const hit = extra(url);
    return hit !== undefined ? route.fulfill({ json: hit }) : route.fulfill({ status: 404, body: '' });
  });
}
/** Poste Relais : aucun départ confié tant que le seed n'a pas d'expédition (seed.ships vide). */
async function mountRelay(page, seed, query = '') {
  await mountPage(page, '/admin/relais-live', 'agent_relais', url => {
    if (url.pathname === '/api/relay/dashboard') return { kpi: {}, alertes: [] };
    if (url.pathname === '/api/relay/orders') return { total: 0, orders: [] };
    if (url.pathname === '/api/relay/incidents') return { incidents: [] };
    if (url.pathname.endsWith('/relay-shipments')) return { shipments: (seed.ships || []).filter(s => s.state === 'accepted').map(s => ({ reference: s.id, receivable: true, boxes: seed.boxes.filter(b => b.ship === s.id).map(b => ({ reference: b.id, orders: [] })) })) };
    if (url.pathname === '/api/admin/dashboard/context') return { actor: { id: 'f761a3ed-0000-4000-8000-000000000002', role: 'agent_relais' }, access: { mode: 'market', allowedMarkets: ['KM'], defaultMarket: 'KM', capabilities: [] } };
  });
  await page.goto(ORIGIN + '/admin/relais-live?market=KM' + query, { waitUntil: 'domcontentloaded', timeout: 20000 });
}
/** Poste Transitaire : expéditions confiées = seed.ships (vide en base). */
async function mountTransit(page, seed) {
  const shipments = (seed.ships || []).map(s => ({ reference: s.id, stage: s.state === 'handed' ? 'handed_over' : 'hub_ready', forwarder_name: s.provider, hub_unit_count: seed.boxes.filter(b => b.ship === s.id).length }));
  await mountPage(page, '/admin/workspaces/shipping-customs', 'agent_transitaire', url => {
    if (url.pathname.endsWith('/shipping-customs/market/KM/international')) return { shipments };
    if (url.pathname.endsWith('/shipping-customs/market/KM')) return { scope: { code: 'KM', name: 'Comores' }, summary: {}, queues: {}, transit: { ready: [] } };
    if (url.pathname === '/api/admin/dashboard/context') return { actor: { id: 'f761a3ed-0000-4000-8000-000000000009', role: 'agent_transitaire' }, access: { mode: 'global', allowedMarkets: ['KM'], defaultMarket: 'KM', capabilities: [] } };
  });
  await page.goto(ORIGIN + '/admin/workspaces/shipping-customs?market=KM', { waitUntil: 'domcontentloaded', timeout: 20000 });
}
const MOUNTS = { hub: (p, role, seed) => mountApp(p, role, seedToBoard(seed)), relay: (p, role, seed, sc) => mountRelay(p, seed, sc.query), transit: (p, role, seed) => mountTransit(p, seed) };
const ROOTS = { hub: '.kmc-hub-app-content', relay: '.kmc-relay-v42', transit: '[data-transit-v42]' };
module.exports = { seedToBoard, mountApp, MOUNTS, ROOTS, ORIGIN };
