'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ui = require('../../public/dashboards/v44/bridge/global-access-admin.js');

test('motif : 5 à 500 caractères', () => {
  expect(ui.reasonOk('')).toBe(false); expect(ui.reasonOk('abcd')).toBe(false);
  expect(ui.reasonOk('Poste sourcing')).toBe(true); expect(ui.reasonOk('x'.repeat(501))).toBe(false);
});
test('succès seulement si la relecture serveur confirme', () => {
  const list = (active) => ({ scope: 'sourcing_global_access', users: [{ user_id: 'u', active }] });
  expect(ui.verified(list(true), 'u', true)).toBe(true);
  expect(ui.verified(list(false), 'u', true)).toBe(false);
  expect(ui.verified({ scope: 'x', users: [] }, 'u', false)).toBe(false);
});
test('messages métier lisibles', () => {
  expect(ui.errorText({ code: 'PRICING_ACCESS_ROLE_NOT_ELIGIBLE' }, 422)).toMatch(/rôle/);
  expect(ui.errorText({}, 500)).toMatch(/500/);
});
test('monté par r0.js sur la page Utilisateurs pour un admin seulement', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(src).toMatch(/page === 'users' && caps\.role === 'admin'/);
  expect(src).toContain('/dashboards/v44/bridge/global-access-admin.js');
});
test('liste de choix des cinq domaines, relecture par domaine', () => {
  expect(ui.DOMAINS.map(d => d[0])).toEqual(['catalog', 'dashboard', 'decision_signal', 'pricing', 'sourcing']);
  expect(ui.verified({ scope: 'catalog_global_access', users: [{ user_id: 'u', active: true }] }, 'u', true, 'catalog')).toBe(true);
  expect(ui.verified({ scope: 'catalog_global_access', users: [{ user_id: 'u', active: true }] }, 'u', true, 'pricing')).toBe(false);
});
