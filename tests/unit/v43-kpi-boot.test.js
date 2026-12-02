/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Pilotage et Commerce V43 : démarrage (refus neutre, échec « Lecture impossible », succès, relecture à la période du shell, GET seuls) et vues (refus par marché, sélecteur,
 * « Autres actions » hors maquette, aucune marge) ; aucune écriture.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, pilotCfg, commerceCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/pilot/pilot-reference.js');
require('../../public/dashboards/v43/commerce/commerce-reference.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');

for (const [id, cfg, Name] of [['pilot', pilotCfg, 'Pilot'], ['commerce', commerceCfg, 'Commerce']]) {
  const file = id + '/' + id + '-boot.js';
  describe('démarrage de ' + Name + ' V43', () => {
    test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
      const v = { render: jest.fn() };
      const r = await boot(file, cfg(async () => ({ denied: true }), v));
      expect(r.main.innerHTML).toContain('data-v43-denied'); expect(v.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled();
    });
    test('403 : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
      const forbidden = await boot(file, cfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
      expect(forbidden.main.innerHTML).toContain('data-v43-denied');
      const down = await boot(file, cfg(async () => { throw new Error('503'); }));
      expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
    });
    test('succès : rendu, prêt signalé au shell same-origin ; la période du shell (même origine, fenêtre parente) relance la lecture, tout autre message est ignoré', async () => {
      const v = { render: jest.fn() }, load = jest.fn(async () => ({ denied: false, market: 'KM', scopes: ['KM'], period: '30 jours' }));
      const r = await boot(file, cfg(load, v));
      expect(v.render).toHaveBeenCalledTimes(1); expect(r.parent.postMessage).toHaveBeenCalledWith({ type: 'km-v43-' + id + '-ready' }, 'http://x');
      const onMessage = r.window.addEventListener.mock.calls.find(c => c[0] === 'message')[1];
      await onMessage({ origin: 'http://evil', source: r.parent, data: { type: 'km-v43-period', period: '7 jours' } });
      await onMessage({ origin: 'http://x', source: {}, data: { type: 'km-v43-period', period: '7 jours' } });
      expect(load).toHaveBeenCalledTimes(1);
      await onMessage({ origin: 'http://x', source: r.parent, data: { type: 'km-v43-period', period: '90 jours' } });
      expect(load).toHaveBeenLastCalledWith(expect.any(Function), { market: 'KM', period: '90 jours' }); expect(v.render).toHaveBeenCalledTimes(2);
    });
    test('GET same-origin uniquement, aucun stockage navigateur', () => {
      const t = read(file);
      expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
    });
  });
}
describe('vues de Pilotage V43', () => {
  const views = require('../../scripts/v43-front/pilot-views.js');
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM', 'CM'], period: '30 jours', caps: { destinations: ['pilot', 'eco'] }, scope: { name: 'Comores', currency: 'KMF' }, generatedAt: null,
    kpis: { paid: { value: '10', unit: 'KMF' }, alerts: null, delays: null, result: null }, cash: null, clocks: { flow: { from: '2026-10-29', to: '2026-11-27', timezone: 'UTC' }, economic: { period_start: '2026-11-01' } } };
  let slot; const out = () => ({ innerHTML: '', ownerDocument: { getElementById: () => slot } });
  beforeEach(() => { slot = { innerHTML: '' }; });
  test('sélecteur de marché ; horloges du serveur sous « Autres actions » ; lecture absente : « Non projeté », aucune carte', () => {
    const el = out(); views.render(el, base);
    expect(el.innerHTML).toContain('<select id="market">'); expect(slot.innerHTML).toContain('Autres actions'); expect(slot.innerHTML).toContain('2026-11-01');
    const none = out(); views.render(none, { ...base, kpis: null, clocks: null });
    expect(none.innerHTML).toContain('data-projection="non-projete"'); expect(none.innerHTML).not.toContain('class="card'); expect(slot.innerHTML).toBe('');
  });
});
describe('vues de Commerce V43', () => {
  const views = require('../../scripts/v43-front/commerce-views.js');
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM'], period: '30 jours', caps: { destinations: ['commerce'] }, scope: { name: 'Comores', currency: 'KMF' }, generatedAt: null,
    kpis: { paid: { value: '10', unit: 'KMF' }, orders: '3', basket: { value: '5', unit: 'KMF' }, soldProducts: '2' }, buyers: { paid: null, completeness: 'unknown', unidentified: null }, products: [],
    signals: [{ key: 'o', label: 'Commandes annulées', helper: 'h', count: '3' }], window: { from: 'a', to: 'b', timezone: 'UTC' } };
  let slot; const out = () => ({ innerHTML: '', ownerDocument: { getElementById: () => slot } });
  beforeEach(() => { slot = { innerHTML: '' }; });
  test('indicateurs hors maquette et signaux du serveur sous « Autres actions » ; aucune marge ; lecture absente : Non projeté', () => {
    const el = out(); views.render(el, base);
    expect(el.innerHTML).not.toContain('<select id="market">'); expect(slot.innerHTML).toContain('Commandes annulées'); expect(slot.innerHTML).toContain('Panier moyen'); expect(slot.innerHTML).not.toMatch(/[Mm]arge/);
    const none = out(); views.render(none, { ...base, kpis: null });
    expect(none.innerHTML).toContain('data-projection="non-projete"'); expect(slot.innerHTML).toBe('');
  });
});
