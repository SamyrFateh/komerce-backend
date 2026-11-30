/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8');
const src = read('public/boutique/js/b-withdrawals.js');

describe('V35 « Mes retraits » : écran client', () => {
  test('lit la liste des relais puis émet le justificatif par le bouton, sans rejeu automatique', () => {
    expect(src).toContain("apiGet('/api/pickup/client-session/relays')");
    expect(src).toContain("apiPost('/api/pickup/client-session/credential', { relais_id: relay.relais_id }, { retries: 0 })");
    expect(src).toContain('Afficher mon QR et mon code');
    expect(src).toContain('Renouveler');
  });
  test('un justificatif par relais : carte, QR image, code, aucun montant', () => {
    expect(src).toContain("'data-withdrawal-relay'");
    expect(src).toContain("'data-withdrawal-code'");
    expect(src).toContain('qr.src = credential.qr_data_url');
    expect(src).not.toMatch(/\.(amount|total|price|currency)\b/i);
  });
  test('silencieux sans article à retirer ; la liste des commandes reste utilisable si la lecture échoue', () => {
    expect(src).toMatch(/if \(!relays\.length\) return null/);
    expect(src).toMatch(/catch \(_\) \{\s*return null;/);
  });
  test('monté depuis le suivi après la liste des commandes', () => {
    const t = read('public/boutique/js/b-tracking.js');
    expect(t).toContain("import { renderWithdrawals } from './b-withdrawals.js'");
    expect(t.indexOf('renderMyOrdersList(el, orders);')).toBeLessThan(t.indexOf('await renderWithdrawals(el)'));
  });
  test('rendu par textContent uniquement (pas d’innerHTML)', () => {
    expect(src).not.toMatch(/innerHTML/);
  });
});
