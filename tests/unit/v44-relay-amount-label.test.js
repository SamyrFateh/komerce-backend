/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Montant à encaisser du poste relais V44 : devise réelle, jamais [object Object].
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v44/bridge/relay.js'), 'utf8');
const sandbox = { window: {}, Intl };
vm.runInNewContext(src, sandbox);
const label = sandbox.window.KomerceV44RelayAmountLabel;

describe('V44 relais : montant à encaisser', () => {
  test('affiche le montant dans la devise réelle du marché, jamais [object Object]', () => {
    const out = label({ amount: 12500, currency: 'KMF' });
    expect(out.replace(/\s/g, ' ')).toBe('12 500 KMF');
    expect(label({ amount: 30, currency: 'EUR' })).toContain('EUR');
    expect(out).not.toContain('[object Object]');
  });
  test('montant absent = « Non projeté »', () => {
    expect(label(null)).toBe('Non projeté');
    expect(label({ amount: null, currency: 'KMF' })).toBe('Non projeté');
  });
  test('les trois points de rendu passent par le formateur', () => {
    expect(src).not.toMatch(/textContent = (order|selected)\.amount;/);
    expect(src).not.toMatch(/esc\(row\.amount\)/);
  });
  test('aucun rendu V44/V43 ne reçoit un objet montant brut (garde [object Object])', () => {
    const root = path.join(__dirname, '../..');
    const files = [
      ...fs.readdirSync(path.join(root, 'public/dashboards/v44/bridge')).filter(f => f.endsWith('.js')).map(f => 'public/dashboards/v44/bridge/' + f),
      ...fs.readdirSync(path.join(root, 'scripts/v43-front')).filter(f => f.endsWith('.js')).map(f => 'scripts/v43-front/' + f),
    ];
    const bad = /(textContent|innerHTML)\s*\+?=\s*[\w.$]+\.(amount|montant)\s*;|esc\(\s*[\w.$]+\.(amount|montant)\s*\)|\$\{\s*[\w.$]+\.(amount|montant)\s*\}/;
    const hits = files.filter(f => bad.test(fs.readFileSync(path.join(root, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});
