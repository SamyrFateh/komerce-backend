/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Expéditions & douane V43 : démarrage (shipping-boot.js : refus neutre, échec « Lecture impossible », succès, GET seuls), vues (shipping-views.js : refus par marché, sélecteur,
 * vue Transitaire minimale, « Autres actions ») et module extrait (shipping-reference.js) consommé sur des lecteurs E ; aucune écriture.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, shippingCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/shipping/shipping-reference.js');
const views = require('../../scripts/v43-front/shipping-views.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const file = 'shipping/shipping-boot.js';

describe('démarrage d\'Expéditions & douane V43', () => {
  test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, shippingCfg(async () => ({ denied: true }), v));
    expect(r.main.innerHTML).toContain('data-v43-denied'); expect(v.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled();
  });
  test('403 : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
    const forbidden = await boot(file, shippingCfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
    expect(forbidden.main.innerHTML).toContain('data-v43-denied');
    const down = await boot(file, shippingCfg(async () => { throw new Error('503'); }));
    expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
  });
  test('succès : rendu depuis l\'état de l\'adaptateur, prêt signalé au shell same-origin', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, shippingCfg(async () => ({ denied: false, market: 'KM', scopes: ['KM'] }), v));
    expect(v.render).toHaveBeenCalled(); expect(r.parent.postMessage).toHaveBeenCalledWith({ type: 'km-v43-shipping-ready' }, 'http://x');
  });
  test('GET same-origin uniquement, aucun stockage navigateur', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
  });
});

describe('vues d\'Expéditions & douane V43 : rendu par le module extrait', () => {
  const parcel = (o, u) => ({ order: o, parcel: 'P-' + o, units: u, status: 's' });
  const ship = (ref, over = {}) => ({ ref, active: true, status: 'pending', held: false, holdReason: null, journey: null, transitaire: 'T', mode: 'sea', cif: 1000, customs: 100, freight: 50, parcels: 1, declaredAt: null, ...over });
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM', 'CM'], caps: { destinations: ['shipping', 'orders'] }, scope: { name: 'Comores', currency: 'KMF' },
    transit: { ready: [parcel('K1', 2)], inTransit: [parcel('K2', 1)] }, customs: { shipments: [ship('D1', { held: true, holdReason: 'Mainlevée attendue', journey: 'J-1' }), ship('D2', { active: false })], candidates: 3 } };
  let slot;
  const out = () => ({ innerHTML: '', ownerDocument: { getElementById: () => slot } });
  beforeEach(() => { slot = { innerHTML: '' }; });
  test('lignes du serveur : colis par jalon, dossier actif en douane avec sa retenue ; sélecteur de marché ; dossiers et montants sous « Autres actions »', () => {
    const el = out(); views.render(el, base, '');
    for (const t of ['K1', 'K2', 'D1', 'Transitaire', 'Transport', 'Douane', 'Mainlevée attendue', '<select id="market">']) expect(el.innerHTML).toContain(t);
    expect(el.innerHTML).not.toContain('D2'); expect(el.innerHTML).not.toContain('1000');
    expect(slot.innerHTML).toContain('Autres actions'); expect(slot.innerHTML).toContain('1000 KMF'); expect(slot.innerHTML).toContain('Colis sans dossier : 3');
    const proofs = out(); views.render(proofs, base, 'Manifestes & preuves'); expect(proofs.innerHTML).toContain('J-1');
  });
  test('Transitaire : onglets En transit et En douane seuls, aucun montant', () => {
    const el = out(); views.render(el, { ...base, role: 'agent_transitaire', scopes: ['KM'] }, '');
    expect(el.innerHTML).not.toContain('Manifestes'); expect(el.innerHTML).not.toContain('Coûts documentés'); expect(slot.innerHTML).not.toContain('Dossiers de douane'); expect(slot.innerHTML).toContain('data-wform="boxScan"');
  });
  test('marché refusé par le serveur : « Non projeté », jamais un compteur ; aucune valeur absente affichée comme zéro', () => {
    const el = out(); views.render(el, { ...base, scopes: ['KM'], transit: null, customs: null }, '');
    expect(el.innerHTML).toContain('data-projection="non-projete"'); expect(el.innerHTML).not.toContain('<select'); expect(slot.innerHTML).toBe('');
    const np = out(); views.render(np, { ...base, transit: { ready: [parcel('K1', null)], inTransit: [] } }, '');
    expect(np.innerHTML).toContain('Non projeté'); expect(np.innerHTML).not.toMatch(/<td>0<\/td>/);
  });
});
