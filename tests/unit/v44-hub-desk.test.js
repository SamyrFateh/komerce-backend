/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const { nextStep, toBuy, todo, simulation, poRef, refusal, orderMessage, offerProof, badge, PURPOSE, poStep, orderStep, late, relanceMessage, category, kanban, ticket, level, COLUMNS } = require('../../public/dashboards/v44/bridge/hub-desk.js');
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
test('le message au fournisseur dit quoi, combien, à quel prix et où livrer, sans code interne', () => {
  const line = { product_name: 'Alternateur', effective_quantity: 2, expected_unit_price: 42000, supplier_currency: 'XAF', supplier_sku: 'D-8C08-1' };
  const text = orderMessage([line, { product_name: 'Filtre', quantity: 1, supplier_sku: 'CJ-77' }], { hub: 'DXB', ref: 'PO-A1B2' });
  expect(text).toMatch(/2 × Alternateur — 42\s000 XAF l’unité/);
  expect(text).toMatch(/1 × Filtre \(réf\. CJ-77\)\nLivraison : Hub Komerce DXB\.\nRéférence : PO-A1B2\./);
  expect(text).not.toContain('D-8C08');
});
test('la preuve n’est préremplie que si toutes les offres sont validées', () => {
  expect(offerProof([{ offer_approved_at: '2027-01-02T08:00:00Z' }])).toBe('Offre fournisseur validée le 02/01/2027');
  expect(offerProof([{ offer_approved_at: '2027-01-02T08:00:00Z' }, { offer_approved_at: null }])).toBe('');
  expect(offerProof([])).toBe('');
});
test('le chiffre d’un onglet est entre parenthèses', () => {
  expect([badge('faire', 3), badge('achats', 1)]).toEqual(['(3)', '(1)']);
});
test('chaque onglet dit ce qu’on y fait', () => {
  expect(Object.keys(PURPOSE)).toEqual(['faire', 'achats', 'suivi', 'histo']);
});
test('le bandeau dit où en est l’achat', () => {
  expect(poStep({ status: 'draft' })).toBe(0);
  expect(poStep({ status: 'notified', sent_at: '2027-01-02' })).toBe(1);
  expect(poStep({ status: 'confirmed', payment_decision: {}, expected: 1 })).toBe(3);
  expect(poStep({ status: 'cancelled' })).toBeNull();
});
test('le bandeau dit qui agit sur une commande', () => {
  expect(orderStep({ current_phase: 'Réception Hub', next_action: 'Attendre le fournisseur', current_expected: 'Attendre 1 article' }))
    .toMatchObject({ index: 1, who: 'le fournisseur' });
  expect(orderStep({ current_phase: 'Achats', current_status: 'PO brouillon' })).toMatchObject({ index: 0, who: 'vous' });
  expect(orderStep({ current_phase: 'Achats', next_action: 'Constituer PO' }).text).toBe('Commander chez le fournisseur');
  expect(orderStep({ current_phase: 'Terminé' })).toMatchObject({ index: 5, who: '' });
});
test('un incident de réception remonte sur son achat, même reçu', () => {
  const rows = todo({ purchases: [{ id: 'abcd1234', status: 'hub_received', supplier: 'S', market: 'KM' }],
    warehouse: { exceptions: [{ purchase_order_id: 'abcd1234', accepted_at: '2027-01-01' }] } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: 'po', text: '1 incident à la réception (agents)', tone: 'alerte' });
});
test('une livraison qui tarde est à relancer, pas avant deux jours', () => {
  const p = { status: 'confirmed', payment_decision: {}, expected: 2, received: 0, sent_at: '2027-01-01T00:00:00Z' };
  expect(late(p, Date.parse('2027-01-02T00:00:00Z'))).toBe(false);
  expect(late(p, Date.parse('2027-01-04T00:00:00Z'))).toBe(true);
  expect(relanceMessage('PO-1')).toContain('PO-1');
});
test('le Kanban range chaque ordre d’achat dans son étape', () => {
  const cols = kanban({ groups: [{ supplier_id: 's', market_code: 'KM', lines: [{ order_reference: 'A', created_at: '2027-01-01', effective_quantity: 1 }] }],
    orders: [{ current_status: 'Bloqué · sourcing requis', reference: 'B' }],
    purchases: [{ id: 'p1', status: 'notified', sent_at: '2027-01-01' }, { id: 'p2', status: 'confirmed', expected: 1 },
      { id: 'p3', status: 'confirmed', payment_decision: {}, expected: 1, received: 0, sent_at: '2026-12-01' },
      { id: 'p4', status: 'confirmed', payment_decision: {}, expected: 1, received: 0, sent_at: '2027-01-02' }] }, Date.parse('2027-01-02T12:00:00Z'));
  expect(cols.map(c => c.key)).toEqual(COLUMNS.map(c => c[0]));
  expect(cols.map(c => c.cards.length)).toEqual([1, 1, 1, 2, 1]);
  expect(category({ kind: 'group' })).toBe('commander');
});

test('carte Kanban : pays et PO, couleur selon le statut', () => {
  expect(ticket({ ref: 'PO-1', purchase: { market: 'KM' } })).toEqual({ code: 'KM', name: 'PO-1' });
  expect(ticket({ ref: 'A, B', group: { market_code: 'CG', supplier_name: 'Garage' } })).toEqual({ code: 'CG', name: 'Garage' });
  expect(level({ kind: 'group', age: 0 })).toBe('ok');
  expect(level({ kind: 'group', age: 3 })).toBe('attente');
  expect(level({ kind: 'po', tone: 'alerte', label: 'Relancer', age: 5 })).toBe('attente');
  expect(level({ kind: 'order', tone: 'alerte', label: 'Voir la commande' })).toBe('alerte');
});
