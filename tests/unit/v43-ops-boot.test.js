/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Supervision des opérations V43 : démarrage (ops-boot.js : refus neutre, échec « Lecture impossible », succès, GET seuls), vues (ops-views.js : refus de lecture par marché,
 * sélecteur de marché, état du détail) et module extrait (ops-reference.js) consommé par les vues sur des lecteurs E ; aucune écriture.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, opsCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/ops/ops-reference.js');
const views = require('../../scripts/v43-front/ops-views.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const file = 'ops/ops-boot.js';

describe('démarrage de Supervision V43', () => {
  test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, opsCfg(async () => ({ denied: true }), v));
    expect(r.main.innerHTML).toContain('data-v43-denied'); expect(r.main.innerHTML).toContain('Supervision non disponible');
    expect(v.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled(); expect(r.parent.postMessage).not.toHaveBeenCalled();
  });
  test('403 du serveur : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
    const forbidden = await boot(file, opsCfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
    expect(forbidden.main.innerHTML).toContain('data-v43-denied');
    const down = await boot(file, opsCfg(async () => { throw new Error('503'); }));
    expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
  });
  test('succès : rendu depuis l\'état de l\'adaptateur, prêt signalé au shell same-origin', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, opsCfg(async () => ({ denied: false, market: 'KM', scopes: ['KM'] }), v));
    expect(v.render).toHaveBeenCalled(); expect(r.parent.postMessage).toHaveBeenCalledWith({ type: 'km-v43-ops-ready' }, 'http://x');
  });
  test('GET same-origin uniquement, aucun stockage navigateur', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
  });
});

describe('vues de Supervision V43 : rendu par le module extrait', () => {
  const caps = { destinations: ['ops', 'orders'] };
  const chain = { total: 2, census: { token: 'a'.repeat(32), cells: { RELAY: { GREEN: 1, RED: 1 } } }, orders: [] };
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM', 'CM'], caps, scope: { name: 'Comores', currency: 'KMF' }, chain, kpis: { transit: null, available: null }, pendingCash: null, drill: null };
  const out = () => ({ innerHTML: '', ownerDocument: { getElementById: () => slot } });
  let slot;
  beforeEach(() => { slot = { innerHTML: '' }; });
  test('marché lisible : chaîne, sélecteur de marché (plusieurs périmètres), nom du marché du serveur', () => {
    const el = out(); views.render(el, base, { phase: null, health: null });
    expect(el.innerHTML).toContain('Où en sont les commandes ?'); expect(el.innerHTML).toContain('<select id="market">');
    expect(el.innerHTML).toContain('2 commandes positionnées');
    const one = out(); views.render(one, { ...base, scopes: ['KM'] }, { phase: null, health: null }); expect(one.innerHTML).toContain('Comores · KMF');
  });
  test('marché refusé par le serveur : « Non projeté », jamais un compteur ; un seul périmètre : pas de sélecteur', () => {
    const el = out(); views.render(el, { ...base, scopes: ['KM'], chain: null }, { phase: null, health: null });
    expect(el.innerHTML).toContain('data-projection="non-projete"'); expect(el.innerHTML).not.toContain('<select'); expect(el.innerHTML).not.toContain('commandes positionnées');
  });
  test('détail : lignes du serveur et état « affichées sur total » hors du corps', () => {
    const el = out(); views.render(el, { ...base, drill: { phase: 'RELAY', health: null, total: 2, rows: [{ ref: 'K1', stage: 'RELAY', health: 'RED', cause: 'Mainlevée attendue' }] } }, { phase: 'RELAY', health: null });
    expect(el.innerHTML).toContain('Mainlevée attendue'); expect(el.innerHTML).toContain('K1'); expect(slot.innerHTML).toContain('1 sur 2');
  });
});
