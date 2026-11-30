'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V35 R5: 46/46 business identifiers are covered by a stage sequence, a market profile or a documented direct Chromium handler.
 */
const fs = require('fs');
const path = require('path');
const registry = require('../../scripts/recette/canonical/stage-registry');

const root = path.resolve(__dirname, '../..');
const matrix = JSON.parse(fs.readFileSync(path.join(root, 'docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json'), 'utf8'));
const alias = id => ({ N26: ['N26a', 'N26b'], N39: ['N39F1', 'N39F2', 'N39F3'] }[id] || [id]);

describe('V35 R5 — registre 46', () => {
  test('46 identifiants, chacun couvert par séquence, profil marché ou handler direct documenté', () => {
    expect(matrix.scenarios).toHaveLength(46);
    const uncovered = [];
    for (const { id } of matrix.scenarios) {
      const covered = alias(id).every(x => registry.SCENARIO_STAGE_IDS[x] || registry.SCENARIO_PROFILES[x]
        || registry.DIRECT_CHROMIUM_SCENARIOS[x]);
      if (!covered) uncovered.push(id);
    }
    expect(uncovered).toEqual([]);
  });
  test('M04 et M05 sont des profils marché de M01, sans séquence copiée', () => {
    expect(registry.SCENARIO_PROFILES.M04).toEqual({ base: 'M01', market: 'CM' });
    expect(registry.SCENARIO_PROFILES.M05).toEqual({ base: 'M01', market: 'CG' });
    expect(registry.SCENARIO_STAGE_IDS.M04).toBeUndefined();
    expect(registry.SCENARIO_STAGE_IDS.M05).toBeUndefined();
  });
  test('N01, N02, N03, N05, N06 : absence de séquence documentée, script Chromium réel présent', () => {
    for (const id of ['N01', 'N02', 'N03', 'N05', 'N06']) {
      expect(registry.SCENARIO_STAGE_IDS[id]).toBeUndefined();
      expect(fs.existsSync(path.join(root, 'scripts/recette', registry.DIRECT_CHROMIUM_SCENARIOS[id]))).toBe(true);
    }
  });
});
