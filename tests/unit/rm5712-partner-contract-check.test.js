'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
// Verrou CI du contrat partenaire RM #5712 : toute capability du registre doit être
// couverte par exactement un atelier (aucune inconnue, aucun doublon). Statique, sans base ni réseau.
const { execFileSync } = require('child_process');
const path = require('path');

describe('RM5712 — contrat partenaire vs registre des capabilities', () => {
  test('couverture statique complète, sans doublon ni capability inconnue', () => {
    const out = execFileSync(process.execPath,
      [path.join(__dirname, '../../scripts/recette/rm5712-partner-contract-check.js')],
      { encoding: 'utf8' });
    const report = JSON.parse(out);
    expect(report.errors).toEqual([]);
    expect(report.verdict).toBe('PASS');
    expect(report.covered).toBe(report.registered);
    expect(report.seed_applied).toBe(false);
  });
});
