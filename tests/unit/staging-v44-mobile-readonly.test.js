/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const path = require('node:path');
const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/staging-v44-mobile-readonly.yml'), 'utf8');
describe('Permanent staging guided recipe guards', () => {
  const guided = workflow.split('  guided_preflight:')[1];
  test('main only', () => { expect(guided.match(/refs\/heads\/main/g)).toHaveLength(2); });
  test('ancestor checks in both jobs', () => { expect(guided.match(/git merge-base --is-ancestor/g)).toHaveLength(2); });
  test('exact checkout in both jobs', () => { expect(guided.match(/git checkout --detach/g)).toHaveLength(2); });
  test('read-only database and staging attestation', () => { expect(guided).toContain('default_transaction_read_only=on'); expect(guided).toContain('EXPECTED_RAILWAY_ENVIRONMENT: staging'); });
  test('scoped verdict required', () => { expect(guided).toContain('PASS_SCOPED_CONTROLS'); });
});

