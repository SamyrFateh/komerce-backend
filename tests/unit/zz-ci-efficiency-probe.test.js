'use strict';

/** @test-kind unit @test-runner jest @test-requires none
 * Sonde temporaire CI-EFFICIENCY (cas « échec localisé ») : rouge en CI uniquement, à supprimer. */
test('sonde CI-EFFICIENCY', () => {
  expect(process.env.GITHUB_ACTIONS ? 'rouge-volontaire' : 'vert').toBe('vert');
});
