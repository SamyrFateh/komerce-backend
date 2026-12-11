/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const { build } = require('../../scripts/lib/feature-360-builder');

describe('Feature 360 internal API projection', () => {
  test('reuses Business Feature Graph resolution for multi-file and string APIs', () => {
    // PR enforcement regenerates derived docs in its governance job and restores
    // them afterwards. Unit jobs have the checked-in graph, which can predate
    // a new API declaration. Reconstruct the canonical graph in memory, using
    // the same scope flags as governance; no shared-file writes or fake edges.
    const argv = process.argv;
    let generated;
    try {
      process.argv = [...argv.slice(0, 2), '--dash-root', 'public', '--boutique-root', 'public/boutique'];
      jest.isolateModules(() => {
        generated = require('../../scripts/business-graph-gen').build();
      });
    } finally {
      process.argv = argv;
    }
    expect(generated.fatal).not.toBe(true);
    expect(generated.model).toBeDefined();
    const model = build({ businessFeatureGraph: generated.model });
    const byId = new Map(model.features.map(feature => [feature.id, feature]));

    const auth = byId.get('auth');
    const infrastructure = byId.get('infrastructure');

    expect(auth.governanceHealth.unresolvedInternalApis).toBe(0);
    expect(auth.architecturalDebt.debtItems.filter(item => item.type === 'UNRESOLVED_INTERNAL_API')).toEqual([]);
    expect(infrastructure.governanceHealth.unresolvedInternalApis).toBe(0);
    expect(infrastructure.interfaces.internalApis).toContainEqual({
      fn: null, file: 'services/g6-local-c04-qualified-fixtures.js', status: 'resolved',
    });
    expect(infrastructure.architecturalDebt.debtItems.filter(item => item.type === 'UNRESOLVED_INTERNAL_API')).toEqual([]);
  });
});
