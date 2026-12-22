'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('node:fs');
const path = require('node:path');
const sql = fs.readFileSync(path.join(__dirname,'../../migrations/476_global_authority_revocation_audit.sql'),'utf8');
test('revocation audit is additive, nullable and idempotent on exactly four authority tables', () => {
  const statements = sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
  expect(statements.sort()).toEqual(['catalog','dashboard','decision_signal','pricing'].map(domain => `ALTER TABLE public.${domain}_global_access_grants ADD COLUMN IF NOT EXISTS revoked_by uuid, ADD COLUMN IF NOT EXISTS revoke_reason text`).sort());
});
