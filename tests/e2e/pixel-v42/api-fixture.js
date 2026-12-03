/**
 * @brief Fixture API du pilote « maquette = front » : projette le seed de la maquette vers les lectures serveur existantes
 * (/api/hub/board?view=po et /api/hub/dossier?market=). Clés ⊆ sérialiseurs serveur (tests/unit/v42-adapter-contract.test.js).
 */
'use strict';
const { seedToBoard } = require('./app');
const RAIL = { SEA: 'SEA_STANDARD', AIR: 'AIR_EXPRESS' };
const BOX_STATE = { open: 'OPEN', sealed: 'PACKED' };

function seedToApi(seed) {
  const board = seedToBoard(seed);
  const proofOf = id => seed.pos.find(p => p.id === id)?.proof || {};
  for (const po of board.purchase_orders) {
    const p = seed.pos.find(x => x.id === po.id), received = p.lines.reduce((n, l) => n + l.good, 0);
    const confirmed = Boolean(p.proof.supplier) || received > 0;
    po.confirmed_at = confirmed ? '2026-11-29T09:00:00Z' : null;
    po.sent_at = p.stage === 'commitment' || p.stage === 'buy' ? null : '2026-11-28T09:00:00Z';
    po.purchase_step = p.stage === 'commitment' ? 'draft' : p.stage === 'buy' ? 'engaged' : received > 0 ? 'received' : 'sent';
    po.order_lines.forEach((ol, i) => { ol.expected = p.lines[i].qty; ol.received = p.lines[i].good; ol.missing = Math.max(0, p.lines[i].qty - p.lines[i].good); });
  }
  const name = sku => seed._derived.products[sku];
  const dossiers = {};
  for (const code of board.markets) {
    const pos = seed.pos.filter(p => p.market === code);
    const lineOf = id => { for (const p of seed.pos) { const l = p.lines.find(x => x.id === id); if (l) return [p, l]; } return []; };
    const rows = (units, boxId) => {
      const by = new Map();
      for (const u of units) { const [p, l] = lineOf(u.line); const k = u.line; const r = by.get(k) || { allocation_id: 'al-' + k, purchase_order_id: p.id, order_ref: l.order, product: name(l.sku), relais_code: l.relay, requested_transport_rail: RAIL[l.rail], n: 0, labels: 0 }; r.n++; if (u.printed) r.labels++; by.set(k, r); }
      return [...by.values()];
    };
    dossiers[code] = {
      purchase_orders: pos.map(p => ({ id: p.id, status: 'notified', supplier_name: p.supplier, procurement_hub_ref: proofOf(p.id).engagement || null, supplier_order_id: proofOf(p.id).supplier || null,
        confirmed_at: null, lines: p.lines.map(l => ({ order_ref: l.order, product: name(l.sku), anomaly: l.bad })) })),
      boxes: seed.boxes.filter(b => b.group.startsWith(code + '|')).map(b => ({ reference: b.id, state: BOX_STATE[b.state] || 'OPEN', shipment_ref: b.ship || null, gross_weight_kg: b.weight || null,
        contents: rows(seed.units.filter(u => u.box === b.id)).map(r => ({ allocation_id: r.allocation_id, purchase_order_id: r.purchase_order_id, order_ref: r.order_ref, product: r.product, qty: r.n, issued_label_count: r.labels, relais_code: r.relais_code, requested_transport_rail: r.requested_transport_rail })) })),
      fillable: rows(seed.units.filter(u => !u.box && pos.some(p => p.id === u.po))).map(r => ({ allocation_id: r.allocation_id, purchase_order_id: r.purchase_order_id, order_ref: r.order_ref, product: r.product, relais_code: r.relais_code, requested_transport_rail: r.requested_transport_rail, quantity: r.n, issued_label_count: r.labels })),
    };
  }
  return { board, dossiers };
}
module.exports = { seedToApi };
