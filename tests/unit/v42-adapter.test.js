/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Adaptateur V42 : la table d'acteurs est paramétrable (opts.actors) sans changer le comportement par défaut ; refus hors table.
 * @komerce-arch v43-front
 */
'use strict';
const adapter = require('../../public/dashboards/v42/v42-adapter.js');
test('table d\'acteurs par défaut : admin et agent Hub seulement', () => {
  expect(adapter.build({ session: { role: 'market_operator' }, board: {}, dossiers: {} })).toEqual({ denied: true, role: 'market_operator' });
});
test('opts.actors étend la table sans toucher au défaut', () => {
  const s = adapter.build({ session: { role: 'market_operator' }, board: { purchase_orders: [] }, dossiers: {} }, { actors: { market_operator: 'amina' } });
  expect(s.denied).toBeUndefined(); expect(s.actor).toBe('amina');
  expect(adapter.build({ session: { role: 'market_operator' }, board: {}, dossiers: {} })).toEqual({ denied: true, role: 'market_operator' });
});

test('atelier uses the projected packing rail without converting a null decision into a client request', () => {
  const po = { id: 'po', reference: 'PO', market: 'KM', purchase_step: 'received',
    order_lines: [{ order_ref: 'K1', product: 'Article', expected: 1, received: 1, relais_code: 'AJ01', requested_transport_rail: null, effective_transport_rail: 'SEA_STANDARD' }] };
  const base = { purchase_order_id: 'po', order_ref: 'K1', product: 'Article', relais_code: 'AJ01', quantity: 1, requested_transport_rail: null };
  const result = adapter.build({ session: { role: 'agent_hub' }, board: { purchase_orders: [po] },
    dossiers: { KM: { fillable: [{...base, effective_transport_rail: 'SEA_STANDARD'}, {...base, effective_transport_rail: null}],
      boxes: [{ reference: 'BOX', state: 'PACKED', contents: [{...base, qty: 1, effective_transport_rail: 'SEA_STANDARD'}] }] } } });
  expect(result.pos[0].lines[0].rail).toBe('SEA');
  expect(result.units.map(u => u.rail)).toEqual(['SEA', 'SEA', null]);
  expect(result.boxes[0].group).toBe('KM|AJ01|SEA');
});
