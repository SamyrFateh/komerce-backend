/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs = require('fs');
const path = require('path');
const sql = fs.readFileSync(path.join(__dirname,'../../migrations/467_e2e_recette_grants.sql'),'utf8');
test('migration persists exact operator, market, campaign, parent and grantor without bootstrap', () => {
  for (const field of ['operator_id','operator_role','granted_by','market_id','membership_id','parent_jti','simulation_scope']) {
    expect(sql).toContain(field);
  }
  expect(sql).toMatch(/operator_role IN \('admin','market_operator'\)/);
  expect(sql).toMatch(/expires_at <= issued_at \+ interval '8 hours'/);
  expect(sql).not.toMatch(/INSERT\s+INTO/i);
});
test('grant history is immutable except for one-way revocation', () => {
  expect(sql).toMatch(/BEFORE UPDATE OR DELETE ON public\.e2e_recette_grants/);
  expect(sql).toMatch(/OLD\.revoked_at IS NOT NULL OR NEW\.revoked_at IS NULL/);
  expect(sql).toContain("ARRAY['revoked_at','revoked_by','revocation_reason']");
  expect(sql).toContain('revoked_by IS NOT NULL');
  expect(sql).toContain('revocation_reason IS NOT NULL');
});
