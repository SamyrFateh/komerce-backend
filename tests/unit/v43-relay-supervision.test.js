/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Suivi des relais du responsable : trois listes de travail, gestes délégués seulement, lecture refusée dite, aucun « Non disponible » répété.
 * @komerce-arch v43-front
 */
'use strict';
const root = '../../public/dashboards/v43/relay/';
global.V43RelayReader = require(root + 'relay-reader.js');
global.V43RelayViews = require(root + 'relay-views.js');
global.V43RelaySession = require(root + 'relay-session.js');
const S = require(root + 'relay-supervision.js');
const view = (tab, more) => ({ tab, open: null, query: '', all: new Set(), notice: '', ...more });
const order = (ref, more) => ({ ref, client: 'C1', market: 'KM', facts: { ready: 0, handed: 0, total: 2 }, ...more });
const R = more => ({ names: { C1: 'Awa <b>' }, orders: [], exec: { receive: ['KM'], cash: ['KM'], collect: ['KM'] }, relays: { KM: { rows: [{ id: 'r1', name: 'Moroni' }] } }, workspace: { markets: { KM: { localReceiptPending: [], incoming: [], toCollect: 0 } } }, kombox: { markets: {} }, ...more });

test('trois onglets seulement ; un compteur vide ne s’affiche pas', () => {
  const h = S.html(R(), view('cash'));
  expect((h.match(/role="tab"/g) || []).length).toBe(3);
  expect(h).not.toMatch(/Accueil|Historique|Non disponible|>0</);
  expect(h).toContain('Aucun paiement à encaisser.');
});
test('encaisser : montant exact, cible de la ligne, nom échappé ; sans délégation aucun geste', () => {
  const due = [order('A1', { cashPending: true, amount: { amount: 1500, currency: 'KMF' } })];
  const h = S.html(R({ orders: due }), view('cash', { open: 'cash|KM|A1' }));
  expect(h).toContain('data-wform="confirmCash"'); expect(h).toContain('value="KM|A1"'); expect(h).toMatch(/reçu et compté 1.500 KMF/);
  expect(h).toContain('Awa &lt;b&gt;'); expect(h).not.toContain('Awa <b>');
  const read = S.html(R({ orders: due, exec: null }), view('cash', { open: null }));
  expect(read).toContain('A1'); expect(read).not.toContain('data-km-relais-open');
});
test('réceptionner : KomBox arrivée avant celle en route, reçues à part', () => {
  const box = (ref, received) => ({ ref, state: 'SEALED', orders: [{ ref: 'A1', items: [{ product: 'P', received, handed: 0 }] }] });
  const h = S.html(R({ kombox: { markets: { KM: { shipments: [{ reference: 'E1', stage: 'in_transit', receivable: false, boxes: [box('K1', null)] }, { reference: 'E2', stage: 'arrived', receivable: true, boxes: [box('K2', null), box('K3', 1)] }] } } } }), view('tri'));
  expect(h.indexOf('K2')).toBeLessThan(h.indexOf('K1')); expect(h.indexOf('K1')).toBeLessThan(h.search(/KomBox reçues/i)); expect(h.search(/KomBox reçues/i)).toBeLessThan(h.indexOf('K3'));
});
test('remettre : commandes prêtes puis remises ; code exigé ; articles de la session un par un', () => {
  const orders = [order('A1', { facts: { ready: 2, handed: 0, total: 2 } }), order('A2', { facts: { ready: 0, handed: 1, total: 2 } })];
  const h = S.html(R({ orders }), view('pickup'));
  expect(h).toContain('name="credential"'); expect(h).toContain('2 articles prêts'); expect(h).toContain('1 sur 2 remis');
  const s = S.html(R({ orders, opSession: { units: [{ ref: 'U1' }, { ref: 'U2', selected: true }] } }), view('pickup'));
  expect(s).toContain('value="ARTICLE:U1"'); expect(s).not.toContain('value="ARTICLE:U2"'); expect(s).toContain('data-w="sessionConfirm"'); expect(s).not.toContain('sessionOpen');
});
test('lecture refusée : dite, jamais présentée comme vide sans avertissement', () => {
  expect(S.html(R({ workspace: { markets: { KM: null } } }), view('tri'))).toContain('Lecture impossible pour KM.');
});
test('recherche et longues listes : dix lignes puis « Voir les 12 »', () => {
  const orders = Array.from({ length: 12 }, (_, i) => order('B' + i, { facts: { ready: 0, handed: 1, total: 1 } }));
  expect(S.html(R({ orders }), view('pickup'))).toContain('Voir les 12');
  expect((S.html(R({ orders }), view('pickup', { query: 'b11' })).match(/class="ref"/g) || []).length).toBe(1);
});
test('zone : la lettre du tri se voit dans les commandes prêtes et pendant la remise ; une ancienne référence n’en a pas', () => {
  const orders = [order('CM-CM01-CGF3600', { facts: { ready: 2, handed: 0, total: 2 } }), order('K1ABC', { facts: { ready: 1, handed: 0, total: 1 } })];
  const h = S.html(R({ orders }), view('pickup'));
  expect(h.match(/class="zone"/g)).toHaveLength(1); expect(h).toContain('aria-label="Zone C">C<');
  expect(S.html(R({ orders, opSession: { units: [], refs: ['CM-CM01-CGF3600'] } }), view('pickup')).match(/class="zone"/g)).toHaveLength(2);
});
