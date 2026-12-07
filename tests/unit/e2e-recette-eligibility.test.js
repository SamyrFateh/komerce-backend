/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Fail-closed eligibility for temporary staging-only E2E recette.
 */
'use strict';
const { eligible, recetteEnabled, MAX_SECONDS } = require('../../services/e2e-recette-eligibility');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const now = 100000;
function fixture() {
  return {
    env: { KOMERCE_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'staging', E2E_RECETTE_ENABLED: '1' },
    now,
    operator: { id: id(1), role: 'market_operator', account_activation_required: false },
    parent: { jti: id(2), user_id: id(1), scoped: false, revoked: false, auth_time: now - 60, exp: now + 3600 },
    grant: { id: id(3), operator_id: id(1), parent_jti: id(2), market_id: id(4), granted_by: id(5),
      grantor_role: 'admin', simulation_scope: 'RCT-MOBILE', revoked_at: null, issued_at: now - 30, expires_at: now + 1800 },
    market: { id: id(4), is_active: true, lifecycle_status: 'ACTIVE' },
    membership: { id: id(6), user_id: id(1), market_id: id(4), status: 'ACTIVE',
      assignment_status: 'ACTIVE', is_operating_lead: true },
  };
}

test('eligible lead and admin with explicit valid grant', () => {
  const x = fixture();
  expect(eligible(x)).toBe(true);
  x.operator.role = 'admin';
  delete x.membership;
  expect(eligible(x)).toBe(true);
});
test.each([
  {}, { KOMERCE_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'staging', E2E_RECETTE_ENABLED: '1' },
  { KOMERCE_ENV: 'staging', E2E_RECETTE_ENABLED: '1' },
  { KOMERCE_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'production', E2E_RECETTE_ENABLED: '1' },
  { KOMERCE_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'staging' },
  { KOMERCE_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'staging', E2E_RECETTE_ENABLED: '1', KOMERCE_RECETTE_ISOLATED: 'true' },
])('environment fails closed: %j', env => expect(recetteEnabled(env)).toBe(false));
test.each([
  ['operator','role','agent_hub'], ['operator','account_activation_required',true],
  ['grant','revoked_at',now], ['grant','operator_id',id(9)], ['grant','market_id',id(9)],
  ['grant','granted_by',null], ['grant','grantor_role','market_operator'],
  ['grant','simulation_scope',null], ['grant','parent_jti',id(9)],
  ['grant','issued_at',now + 1], ['grant','expires_at',now], ['grant','expires_at',now + 3601],
  ['parent','revoked',true], ['parent','scoped',true], ['parent','user_id',id(9)], ['parent','exp',now],
  ['market','is_active',false], ['market','lifecycle_status','SUSPENDED'],
  ['membership','user_id',id(9)], ['membership','market_id',id(9)], ['membership','status','REVOKED'],
  ['membership','assignment_status','SUSPENDED'], ['membership','is_operating_lead',false],
])('rejects invalid %s.%s', (section, field, value) => {
  const x = fixture(); x[section][field] = value;
  expect(eligible(x)).toBe(false);
});
test('grant cannot exceed maximum lifetime even when parent lasts longer', () => {
  const x = fixture();
  x.parent.exp = now + MAX_SECONDS + 100;
  x.grant.expires_at = x.grant.issued_at + MAX_SECONDS + 1;
  expect(eligible(x)).toBe(false);
});
test('missing evidence rejects rather than granting fallback role access', () => {
  for (const key of ['grant','parent','market','membership','operator']) {
    const x = fixture(); delete x[key];
    expect(eligible(x)).toBe(false);
  }
});
