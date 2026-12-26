/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Vues du Comptoir Relais V43 (Réception & tri, Remise client) : valeurs serveur seules, « Non disponible » jamais zéro, échappement HTML, consultation de scan.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const views = require('../../scripts/v43-front/relay-views.js');
const h = { v43Nav: () => '<nav></nav>', v43Head: t => '<h1>' + t + '</h1>', stateTag: (t) => '<i>' + t + '</i>' };
const item = { product: '<b>Robe</b>', ordered: 3, expected: 2, shipped: 2, missing: 1, received: null, gap: null, incident: false, handed: 0 };
const R = { label: 'Relais A', canScan: true, marketCodes: ['KM'], names: {}, orders: [{ ref: 'K1', client: 'C', facts: { ready: null, handed: 1 } }],
  kombox: { read: true, markets: { KM: { shipments: [{ reference: 'EXP-1', stage: 'local_delivery', forwarder: null, mode: null, receivable: true, boxes: [{ ref: 'KB-1', state: 's', orders: [{ ref: 'K1', items: [item] }] }] }] }, CM: null } },
  workspace: { read: true, markets: { KM: { toReceive: 1, toCollect: null, parcels: [], incoming: [] } } } };
test('tri : non attesté et données absentes ne deviennent jamais zéro ; HTML échappé ; marché refusé = Non disponible', () => {
  const html = views.tri(R, h);
  expect(html).toContain('Non attesté'); expect(html).toContain('Expéditions : Non disponible'); expect(html).toContain('&lt;b&gt;Robe');
  expect(html).not.toContain('<b>Robe</b>'); expect(html).not.toMatch(/Reçu 0|écart 0/);
  expect(html).toContain('v43-lookup');
});
test('tri : lectures non faites = Non disponible, pas de formulaire de scan hors agent relais', () => {
  const html = views.tri({ kombox: { read: false, markets: {} } }, h);
  expect(html).toContain('data-projection="non-projete"'); expect(html).not.toContain('v43-lookup');
});
test('remise : prêtes null = Non disponible, remises lues, sessions de retrait Non disponible', () => {
  const html = views.pickup(R, h);
  expect(html).toContain('Prêtes Non disponible'); expect(html).toContain('remises 1'); expect(html).toContain('Sessions de retrait'); expect(html).toContain('colis à remettre Non disponible');
});
test('consultation de scan : refus, inconnu et contenu', () => {
  expect(views.lookupOut({ denied: true })).toContain('refusée'); expect(views.lookupOut({ unavailable: true })).toContain('Non disponible');
  expect(views.lookupOut({ kind: 'box', box: 'KB', shipment: 'E', items: [{ product: 'P', expected: 2, repere: null, attested: false, received: null }] })).toContain('Non attesté');
});

test('les gestes de réception restent disponibles dans un panneau fermé', () => {
  const html = views.other('tri', R, h);
  expect(html).toMatch(/^<details class="card" id="v43OtherActions">/);
  expect(html).toContain('data-wform="receiveShipment"');
});
