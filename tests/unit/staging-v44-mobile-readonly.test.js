/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const path = require('node:path');
const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/staging-v44-mobile-readonly.yml'), 'utf8');

describe('Contrôle staging V44 mobile : lecture seule, depuis main', () => {
  test('main seulement, base en lecture seule vérifiée, environnement attesté', () => {
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).toContain('default_transaction_read_only=on');
    expect(workflow).toContain('EXPECTED_RAILWAY_ENVIRONMENT: staging');
  });
  test('plus aucun contrôle des anciens guides retirés', () => { expect(workflow).not.toContain('guided_recipe:'); });
});
