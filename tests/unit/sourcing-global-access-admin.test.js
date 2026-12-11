'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const svc = require('../../services/sourcing-global-access-admin');

const ADMIN = { id: '33333333-3333-4333-8333-333333333333', role: 'admin' };
const U = '11111111-1111-4111-8111-111111111111';
const q = (...results) => ({ query: jest.fn(async () => results.shift() || { rows: [] }) });

test('refuse un non-admin, un motif absent/court, un rôle non éligible, un utilisateur inconnu', async () => {
  await expect(svc.grant({ userId: U, reason: 'motif valable', actor: { ...ADMIN, role: 'sourcing' } }, q())).rejects.toMatchObject({ code: 'SOURCING_ACCESS_ADMIN_ONLY', status: 403 });
  await expect(svc.grant({ userId: U, reason: '', actor: ADMIN }, q())).rejects.toMatchObject({ code: 'SOURCING_ACCESS_REASON_REQUIRED', status: 400 });
  await expect(svc.revoke({ userId: U, reason: 'abc', actor: ADMIN }, q())).rejects.toMatchObject({ code: 'SOURCING_ACCESS_REASON_REQUIRED' });
  await expect(svc.grant({ userId: U, reason: 'motif valable', actor: ADMIN }, q({ rows: [{ id: U, role: 'client' }] }))).rejects.toMatchObject({ code: 'SOURCING_ACCESS_ROLE_NOT_ELIGIBLE', status: 422 });
  await expect(svc.grant({ userId: U, reason: 'motif valable', actor: ADMIN }, q({ rows: [] }))).rejects.toMatchObject({ code: 'SOURCING_ACCESS_USER_NOT_FOUND', status: 404 });
  await expect(svc.grant({ userId: 'x', reason: 'motif valable', actor: ADMIN }, q())).rejects.toMatchObject({ code: 'SOURCING_ACCESS_USER_INVALID' });
});

test('accorde (acteur + motif écrits), idempotent si déjà actif', async () => {
  const c = q({ rows: [{ id: U, role: 'sourcing' }] }, { rows: [{ granted_at: 'now' }] });
  await expect(svc.grant({ userId: U, reason: ' Poste sourcing ', actor: ADMIN }, c)).resolves.toMatchObject({ status: 'GRANTED', idempotent: false });
  expect(c.query.mock.calls[1][1]).toEqual([U, ADMIN.id, 'Poste sourcing']);
  const again = q({ rows: [{ id: U, role: 'admin' }] }, { rows: [] });
  await expect(svc.grant({ userId: U, reason: 'motif valable', actor: ADMIN }, again)).resolves.toMatchObject({ status: 'ALREADY_GRANTED', idempotent: true });
});

test('retire (acteur + motif), idempotent si déjà retiré', async () => {
  const c = q({ rows: [{ id: U, role: 'sourcing' }] }, { rows: [{ revoked_at: 'now' }] });
  await expect(svc.revoke({ userId: U, reason: 'Départ du poste', actor: ADMIN }, c)).resolves.toMatchObject({ status: 'REVOKED', active: false });
  expect(c.query.mock.calls[1][1]).toEqual([U, ADMIN.id, 'Départ du poste']);
  await expect(svc.revoke({ userId: U, reason: 'Départ du poste', actor: ADMIN }, q({ rows: [{ id: U, role: 'admin' }] }, { rows: [] }))).resolves.toMatchObject({ status: 'ALREADY_REVOKED', idempotent: true });
});

test('liste : rôles éligibles avec état relu', async () => {
  const out = await svc.listEligible(q({ rows: [{ id: U, full_name: 'A', email: 'a@x', role: 'sourcing', active: true, granted_at: 't', reason: 'r' }, { id: 'v', full_name: 'B', email: 'b@x', role: 'admin', active: false, granted_at: 't', reason: 'r' }] }));
  expect(out.users.map(u => [u.active, u.reason])).toEqual([[true, 'r'], [false, null]]);
});

test('façade : même contrat que le writer générique du domaine sourcing', () => {
  expect(Object.keys(svc).sort()).toEqual(['ELIGIBLE_ROLES', 'grant', 'listEligible', 'revoke']);
  expect(svc.ELIGIBLE_ROLES).toEqual(['admin', 'sourcing']);
});
