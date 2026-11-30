/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs = require('fs');
const path = require('path');
const { NEGATIVE } = require('../../scripts/recette/canonical/negative-scenarios');
const { STAGE_IDS } = require('../../scripts/recette/canonical/stage-registry');

const SCRIPT = 'scripts/recette/g6-v35-ref-pickup-chromium.js';
const SHARED = 'scripts/recette/canonical/v35-pickup-session.js';
const src = fs.readFileSync(path.join(__dirname, '../..', SCRIPT), 'utf8') + fs.readFileSync(path.join(__dirname, '../..', SHARED), 'utf8');

describe('V35-REF : script de référence séparé des 46 scénarios', () => {
  test('hors registre : ni scénario négatif ni étape canonique', () => {
    expect(NEGATIVE).not.toContain('V35-REF');
    expect(STAGE_IDS.join(' ')).not.toMatch(/V35[-_]REF/i);
    expect(fs.readFileSync(path.join(__dirname, '../../scripts/recette/canonical/negative-runner.js'), 'utf8')).not.toContain('g6-v35-ref');
  });
  test('gestes par l’écran, prérequis explicites, aucune écriture SQL, aucune capture', () => {
    expect(src).toMatch(/PREREQ_MISSING_ORDER_/);
    expect(src).toMatch(/PREREQ_MISSING_PARTIAL_RECEIPTS/);
    expect(src).toContain('data-withdrawal-relay');
    expect(src).toMatch(/Renouveler|k-withdrawal-action/);
    expect(src).not.toMatch(/client-session\/credential/);
    expect(src).toContain("getByLabel('QR ou code de retrait du client')");
    expect(src).toContain("name:'Confirmer la remise'");
    expect(src).not.toMatch(/\b(INSERT|UPDATE|DELETE)\s/i);
    expect(src).not.toMatch(/screenshot/);
    expect(src).toMatch(/OLD_CREDENTIAL_REFUSED/);
    expect(src).toMatch(/UNPAID_ORDER_HANDED_OFF/);
  });
});
