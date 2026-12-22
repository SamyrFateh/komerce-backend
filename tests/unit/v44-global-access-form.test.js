'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { readFileSync } = require('fs');
const { join } = require('path');
const ui = require('../../public/dashboards/v44/bridge/global-access-admin.js');
const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/global-access-admin.js'), 'utf8');

describe('écran V44 — accès global', () => {
  test('un seul geste, déduit de l’état relu du compte', () => {
    expect(ui.nextAction(undefined)).toBeNull();
    expect(ui.nextAction({ active: true })).toMatchObject({ method: 'DELETE', active: false, label: 'Retirer l’accès' });
    expect(ui.nextAction({ active: false })).toMatchObject({ method: 'POST', active: true, label: 'Accorder l’accès' });
  });
  test('motif borné et succès uniquement après relecture serveur concordante', () => {
    expect([ui.reasonOk('non'), ui.reasonOk('Prise de poste'), ui.reasonOk('x'.repeat(501))]).toEqual([false, true, false]);
    const list = (active) => ({ scope: 'pricing_global_access', users: [{ user_id: 'u', active }] });
    expect(ui.verified(list(true), 'u', true, 'pricing')).toBe(true);
    expect(ui.verified(list(false), 'u', true, 'pricing')).toBe(false);
    expect(ui.verified(list(true), 'u', true, 'catalog')).toBe(false);
  });
  test('structure canonique V44 : carte, grille v4-form, aucun saut de ligne manuel', () => {
    expect(src).toContain('host.dataset.v44TransactionForms');
    expect(src).toContain("section.dataset.wform='globalAccess'");
    expect(src).toContain("form.className='v4-form'");
    expect(src).not.toContain("el('br'");
  });
});
