/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Pilot V43 : démarrage (refus neutre, échec « Lecture impossible », succès, relecture à la période du shell, GET seuls) et vues (refus par marché, sélecteur,
 * « Autres actions » hors maquette, aucune marge) ; aucune écriture.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, pilotCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/pilot/pilot-reference.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');

{
  const id = 'pilot', cfg = pilotCfg, Name = 'Pilot';
  const file = id + '/' + id + '-boot.js';
  describe('démarrage de ' + Name + ' V43', () => {
    test('accès refusé : message neutre, aucun rendu', async () => {
      const v = { render: jest.fn() };
      const r = await boot(file, { ...cfg(async () => ({ denied: true }), v), standalone: true });
      expect(r.main.innerHTML).toContain('data-v43-denied');
      expect(v.render).not.toHaveBeenCalled();
    });
    test('403 : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
      const forbidden = await boot(file, { ...cfg(async () => { const e = new Error('403'); e.status = 403; throw e; }), standalone: true });
      expect(forbidden.main.innerHTML).toContain('data-v43-denied');
      const down = await boot(file, { ...cfg(async () => { throw new Error('503'); }), standalone: true });
      expect(down.main.innerHTML).toContain('Lecture impossible');
      expect(down.main.innerHTML).not.toContain('data-v43-denied');
    });
    test('intégré : attend le contexte du shell same-origin et relit seulement les changements de contexte', async () => {
      const v = { render: jest.fn() };
      const load = jest.fn(async (_fetch, args) => ({ denied: false, ...args }));
      const r = await boot(file, cfg(load, v));
      expect(r.parent.postMessage).toHaveBeenCalledWith({ type: 'km-v43-compact-ready' }, 'http://x');
      expect(load).not.toHaveBeenCalled();
      const onMessage = r.window.addEventListener.mock.calls.find(c => c[0] === 'message')[1];
      const data = period => ({ type: 'km-v43-compact-context', market: { value: 'KM' }, period: { value: period } });
      onMessage({ origin: 'http://evil', source: r.parent, data: data('7 jours') });
      onMessage({ origin: 'http://x', source: {}, data: data('7 jours') });
      expect(load).not.toHaveBeenCalled();
      onMessage({ origin: 'http://x', source: r.parent, data: data('30 jours') });
      await new Promise(resolve => setImmediate(resolve));
      expect(v.render).toHaveBeenCalledTimes(1);
      onMessage({ origin: 'http://x', source: r.parent, data: data('30 jours') });
      expect(load).toHaveBeenCalledTimes(1);
      onMessage({ origin: 'http://x', source: r.parent, data: data('90 jours') });
      await new Promise(resolve => setImmediate(resolve));
      expect(load).toHaveBeenLastCalledWith(expect.any(Function), { market: 'KM', period: '90 jours' });
      expect(v.render).toHaveBeenCalledTimes(2);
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
  test('sélecteur de marché ; horloges du serveur sous « Autres actions » ; lecture absente : « Non disponible », aucune carte', () => {
    const el = out(); views.render(el, base);
    expect(el.innerHTML).toContain('<select id="market">'); expect(slot.innerHTML).toContain('Autres actions'); expect(slot.innerHTML).toContain('2026-11-01');
    const none = out(); views.render(none, { ...base, kpis: null, clocks: null });
    expect(none.innerHTML).toContain('data-projection="non-projete"'); expect(none.innerHTML).not.toContain('class="card'); expect(slot.innerHTML).toBe('');
  });
});
