/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const { nextStep, toBuy, todo, simulation, poRef, refusal } = require('../../public/dashboards/v44/bridge/hub-desk.js');
const now = Date.parse('2026-12-30T12:00:00Z'), ago = d => new Date(now - d * 864e5).toISOString();
const po = more => ({ id: 'a1b2c3d4-0000', market: 'KM', supplier: 'Deira', status: 'draft', created_at: ago(5), expected: 2, received: 0, anomalies: 0, ...more });

test('un achat n’a qu’une prochaine étape, dans l’ordre du service d’achat', () => {
  const c = { amount: 40, currency: 'AED' };
  expect([po(), po({ commitment_decision: c }), po({ commitment_decision: c, status: 'notified' }), po({ status: 'notified', sent_at: ago(1) }), po({ status: 'confirmed' }), po({ status: 'confirmed', payment_decision: c }), po({ status: 'hub_received' }), po({ status: 'cancelled' })].map(p => nextStep(p).key))
    .toEqual(['commander', 'commander', 'envoyer', 'confirmer', 'regler', 'attendre', 'fini', 'fini']);
  expect(poRef('a1b2c3d4')).toBe('PO-A1B2');
});
test('à acheter : seulement les lignes payées, regroupables et sans achat, du marché choisi', () => {
  const line = more => ({ line_id: 'l', groupable: true, cancelled: false, purchase_order_id: null, ...more });
  const g = { market_code: 'KM', supplier_id: 's', procurement_hub_ref: 'DXB', lines: [line(), line({ cancelled: true }), line({ purchase_order_id: 'x' }), line({ groupable: false })] };
  expect(toBuy({ groups: [g, { ...g, market_code: 'CM' }, { ...g, supplier_id: null }] }, 'KM').map(x => x.lines.length)).toEqual([1]);
  expect(toBuy({ groups: [g, { ...g, market_code: 'CM' }] }, 'ALL')).toHaveLength(2);
  expect(toBuy(null, 'ALL')).toEqual([]);
});
test('à faire : le plus ancien d’abord ; une attente normale n’est pas une tâche, un retard oui', () => {
  const waiting = d => po({ status: 'confirmed', payment_decision: {}, sent_at: ago(d) });
  expect(todo({ purchases: [waiting(1), po({ status: 'hub_received' })] }, now)).toEqual([]);
  const rows = todo({ purchases: [po({ created_at: ago(1) }), waiting(6), po({ anomalies: 1, created_at: ago(3) })], warehouse: { exceptions: [{ accepted_at: ago(9) }] } }, now);
  expect(rows.map(r => [r.kind, r.age])).toEqual([['warehouse', 9], ['po', 6], ['po', 3], ['po', 3], ['po', 1]]);
  expect(rows[0].url).toBe('/admin/hub-entrepot#isolees');
});
test('simulation de recette : jamais proposée sans éligibilité déclarée par le serveur', () => {
  const line = { simulation_scope: 'G6-LOCAL', cancelled: false, expected_unit_price: 20, supplier_currency: 'AED' }, order = { trigger_mode: 'manual', supplier_platform: 'local', supplier_id: 's' };
  expect(simulation({ purchase_order: order, lines: [line] })).toBeNull();
  expect(simulation({ purchase_order: order, lines: [line, { ...line, simulation_scope: null }], local_recipe: { scope: 'G6-LOCAL', eligible: true, qualified_human: true } })).toBeNull();
  expect(simulation({ purchase_order: order, lines: [line], local_recipe: { scope: 'G6-LOCAL', eligible: true, qualified_human: true } })).toEqual({ scope: 'G6-LOCAL', seller: 's', priced: true });
});
test('un refus est dit en clair ; un code inconnu reste lisible', () => {
  expect(refusal({ code: 'MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED', error: 'x' }, 409)).toMatch(/prix diffère/);
  expect(refusal({ code: 'PURCHASE_ORDER_SUBMIT_REFUSED', error: 'x', verdicts: [{ ready: false, reason: 'OFFRE_EXPIREE' }, { ready: true }] }, 409)).toMatch(/Motif : OFFRE_EXPIREE$/);
  expect(refusal({ error: 'CODE_BRUT' }, 403)).toBe('Action refusée par le serveur. Code : CODE_BRUT');
  expect(refusal(null, 500)).toBe('Demande refusée (500).');
});
