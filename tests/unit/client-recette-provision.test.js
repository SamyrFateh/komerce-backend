/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { run, CLIENTS, emailOf } = require('../../scripts/recette/client-recette-provision');
const { isG6BuyerName, isGuidedBuyerName, guidedOnlineTestPayment, verifyMarkedG6Buyer, findMarkedG6BuyerByPhone } = require('../../services/g6-staging-buyer-identity-guard');
const env = { KOMERCE_ENV: 'staging', DATABASE_URL: 'postgresql://u:p@db.test:5432/staging', STAGING_BASE_URL: 'https://staging.test',
  EXPECTED_RAILWAY_ENVIRONMENT: 'staging', KOMERCE_STAGING_RESET_DB_PIN: 'db.test:5432/staging', KOMERCE_STAGING_E2E_PROVISION_ACK: 'PROVISION-STAGING-E2E' };
const user = { id: 'u1', role: 'client', email: 'recette-client-cg@komerce.co' };

function harness(existing = []) {
  const sql = [];
  const client = { release: jest.fn(), query: jest.fn(async (text) => {
    sql.push(text);
    if (/u\.role='admin'/.test(text)) return { rows: [{ id: 'admin' }] };
    if (/FROM markets/.test(text)) return { rows: [{ is_active: true }] };
    if (/AS marked FROM users/.test(text)) return { rows: existing };
    return { rows: [{ id: 'x' }], rowCount: 1 };
  }) };
  const users = { createAdminUser: jest.fn(async () => ({ rows: [{ id: 'new' }] })) };
  return { sql, users, args: { db: { getClient: async () => client }, users, bcrypt: { hash: async () => 'hash' }, guard: async () => ({ confirmed: true }) } };
}

test('paiement en ligne du client guidé : staging et prestataire en mode test, jamais en réel ni pour un autre client', () => {
  const env = { KOMERCE_ENV: 'staging', STRIPE_SECRET_KEY: 'sk_test_x', PAYPAL_ENV: 'sandbox' }, other = { ...user, email: 'x' + user.email };
  const allowed = (e, u = user) => ['stripe_eur', 'paypal_eur', 'autre'].map(mode => guidedOnlineTestPayment(u, mode, e));
  expect(allowed(env)).toEqual([true, true, false]);
  expect(allowed({ ...env, STRIPE_SECRET_KEY: 'sk_live_x', PAYPAL_ENV: 'production' })).toEqual([false, false, false]);
  expect(allowed({ ...env, KOMERCE_ENV: 'production' })).toEqual([false, false, false]);
  expect(allowed(env, other)).toEqual([false, false, false]);
});

test('client guidé : nom exact, rôle client, marqueur en base et staging seulement', async () => {
  expect(CLIENTS.map(c => emailOf(c.market))).toEqual(['recette-client-km@komerce.co', 'recette-client-cm@komerce.co', 'recette-client-cg@komerce.co']);
  expect([isGuidedBuyerName(user), isG6BuyerName(user)]).toEqual([true, false]);
  for (const bad of [{ ...user, role: 'admin' }, { ...user, email: 'x' + user.email }, { ...user, email: user.email + '.evil' }, { ...user, email: 'recette-client-fr@komerce.co' }]) expect(isGuidedBuyerName(bad)).toBe(false);
  const db = rows => ({ query: jest.fn().mockResolvedValue({ rows }) });
  await expect(verifyMarkedG6Buyer(db([{ ok: 1 }]), user, { KOMERCE_ENV: 'staging' })).resolves.toBe(true);
  await expect(verifyMarkedG6Buyer(db([]), user, { KOMERCE_ENV: 'staging' })).rejects.toMatchObject({ code: 'G6_MARKED_BUYER_REQUIRED' });
  const prod = db([{ ok: 1 }]);
  await expect(verifyMarkedG6Buyer(prod, user, { KOMERCE_ENV: 'production' })).resolves.toBe(false);
  expect(prod.query).not.toHaveBeenCalled();
});

test('le code de fixture G6 ne vise jamais le client guidé : il suit le chemin ordinaire', async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
  await findMarkedG6BuyerByPhone(db, CLIENTS[2].phone, { KOMERCE_ENV: 'staging' });
  expect(db.query.mock.calls[0][0]).toContain('^g6-e2e-');
});

test('à blanc : même code, tout est annulé ; réel : validé', async () => {
  const dry = harness();
  expect(await run({ ...dry.args, mode: 'dry-run', env })).toMatchObject({ committed: false, clients: [{ market: 'KM', status: 'created' }, { market: 'CM', status: 'created' }, { market: 'CG', status: 'created' }] });
  expect(dry.sql).toContain('ROLLBACK'); expect(dry.sql).not.toContain('COMMIT');
  const real = harness();
  const report = await run({ ...real.args, mode: 'execute', env });
  expect(report.committed).toBe(true); expect(real.sql).toContain('COMMIT');
  expect(JSON.stringify(report)).not.toMatch(/hash|password/i);
});

test('un compte existant n’est jamais modifié ; un homonyme réel arrête tout', async () => {
  const same = harness([{ id: 'u1', role: 'client', same: true, marked: true }]);
  expect((await run({ ...same.args, mode: 'execute', env })).clients.map(c => c.status)).toEqual(['unchanged', 'unchanged', 'unchanged']);
  expect(same.users.createAdminUser).not.toHaveBeenCalled();
  const clash = harness([{ id: 'u2', role: 'client', same: false, marked: false }]);
  await expect(run({ ...clash.args, mode: 'execute', env })).rejects.toThrow(/CLIENT_RECETTE_CONFLICT/);
  expect(clash.sql).toContain('ROLLBACK'); expect(clash.users.createAdminUser).not.toHaveBeenCalled();
});

test('refus hors staging', async () => {
  await expect(run({ ...harness().args, mode: 'execute', env: { ...env, KOMERCE_ENV: 'production' } })).rejects.toThrow();
});

test('le responsable n’est pas guidé vers un comptoir où la commande simulée est invisible', () => {
  const J = require('../../public/dashboards/v44/bridge/guided-journey.js');
  const step = { id: 'encaisser', page: 'relay', roles: ['agent_relais'] };
  const caps = { role: 'market_operator', markets: [{ market_code: 'CG', capabilities: ['execution.cash.confirm'] }] };
  expect(J.mine(step, caps, 'CG', { counter: true })).toBe(true);
  expect(J.mine(step, caps, 'CG', { counter: false })).toBe(false);
  expect(J.mine(step, { role: 'agent_relais' }, 'CG', { counter: false })).toBe(true);
});
