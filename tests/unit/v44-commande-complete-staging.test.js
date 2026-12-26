/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { STEPS, missing } = require('../../scripts/recette/v44-commande-complete-staging-chromium');
const read = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
const done = { scope: 'G6-BUYER', mode: 'cash_relais', items: 1, expected_items: 1, relay_ok: true, payment: 'paid', cash: 1, lines: 1, po: 1, pos: 1, commitments: 1, executions: 1, payments: 1, ordered: 1, received: 1, labels: 1, boxed: 1, boxes: 1, box_state: 'DISPATCHED', stage: 7, customs: true, relay_units: 1, status: 'collected', collected: 1, disputes: 0 };
describe('Commande complète V44 sur staging', () => {
  test('une commande terminée satisfait chaque étape, une étape manquante la refuse', () => {
    for (const s of STEPS) expect(missing(s, done)).toEqual([]);
    expect(missing('RELAY_CASH', { ...done, cash: 0 })).toEqual(['ENCAISSEMENT']);
    expect(missing('RELAY_CASH', { ...done, cash: 2 })).toEqual(['ENCAISSEMENT']);
    expect(missing('DIRECT_COMBOX', { ...done, box_state: 'RECEIVED' })).toEqual(['KOMBOX_FERMEE']);
    expect(missing('CLIENT_PICKUP', { ...done, status: 'available', collected: 0 })).toEqual(['REMISE_CLIENT']);
    expect(missing('BUYER', { ...done, scope: null })).toEqual(['COMMANDE']);
  });
  test('PostgreSQL en lecture seule, gestes réels partagés avec le guide, propriétaire seulement', () => {
    const src = read('scripts/recette/v44-commande-complete-staging-chromium.js'), flow = read('.github/workflows/v44-commande-complete-staging.yml');
    expect(src).toContain('default_transaction_read_only=on');
    expect(src).not.toMatch(/\b(INSERT INTO|UPDATE \w+ SET|DELETE FROM)\b/);
    expect(src).toContain("require('./local/c04-guided/gestes.cjs')");
    expect(flow).toContain('github.actor == github.repository_owner');
    expect(flow).toContain('Refuse any other staging write run in progress');
  });
});
