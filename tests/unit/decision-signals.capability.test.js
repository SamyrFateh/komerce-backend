'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const capability = require('../../capabilities/decision-signals.capability');

describe('capability decision-signals — contrat', () => {
  const consumes = capability.contract.consumes;

  test('déclare la consommation du prédicat réel/RCT1 partagé (dashboard)', () => {
    expect(consumes.some(c => /^dashboard \(services\/signal-simulation-scope\.js/.test(c))).toBe(true);
  });

  test('déclare la couverture cash canonique (payments), en lecture seule', () => {
    expect(consumes.some(c => /^payments \(services\/cash-deposit-service\.js/.test(c) && /lecture seule/.test(c))).toBe(true);
  });

  test('les services qui appliquent le prédicat RCT1 sont dans le périmètre de la capability', () => {
    const files = JSON.stringify(capability);
    expect(files).toContain('services/signal-admin-service.js');
    expect(files).toContain('services/radar-queries.js');
  });
});

describe('decision-signals — owner déclaré de signals (Lot A2)', () => {
  test('la capacité déclare signals comme lifecycle owner (RW!)', () => {
    const { parseDbTables } = require('../../scripts/lib/table-ownership');
    const entry = parseDbTables(require('../../capabilities/decision-signals.capability.js')).find(e => e.table === 'signals');
    expect(entry).toMatchObject({ mode: 'RW', declaredOwner: true });
  });
});

test('litige client : projection dérivée, dépendance Orders déclarée en lecture seule',()=>{
 expect(capability.contract.consumes.some(c=>/^orders \(/.test(c)&&c.includes('lecture seule'))).toBe(true);
 expect(capability.perimeter.in.some(i=>i.includes('client_dispute_open')&&i.includes('fermeture par la source'))).toBe(true);
});
