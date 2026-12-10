'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { forDomain, DOMAINS } = require('../../services/global-authority-grants-admin');

const ADMIN = { id: '33333333-3333-4333-8333-333333333333', role: 'admin' };
const U = '11111111-1111-4111-8111-111111111111';
const q = (...results) => ({ query: jest.fn(async () => results.shift() || { rows: [] }) });

test('cinq domaines, tables du registre central', () => {
  expect(DOMAINS).toEqual(['catalog', 'dashboard', 'decision_signal', 'pricing', 'sourcing']);
  const { CENTRAL_AUTHORITY } = require('../../config/market-delegation-capabilities');
  for (const d of DOMAINS) expect(forDomain(d)).toBeDefined();
  expect(Object.keys(CENTRAL_AUTHORITY).sort()).toEqual([...DOMAINS].sort());
});
test('domaine inconnu refusé', () => { expect(() => forDomain('x; DROP TABLE users')).toThrow(); });

describe.each(DOMAINS)('%s', (d) => {
  const svc = forDomain(d); const P = d.toUpperCase();
  test('refus : non-admin, motif absent, rôle non éligible, introuvable', async () => {
    await expect(svc.grant({ userId: U, reason: 'motif valable', actor: { ...ADMIN, role: 'sourcing' } }, q())).rejects.toMatchObject({ code: `${P}_ACCESS_ADMIN_ONLY`, status: 403 });
    await expect(svc.grant({ userId: U, reason: '', actor: ADMIN }, q())).rejects.toMatchObject({ code: `${P}_ACCESS_REASON_REQUIRED` });
    await expect(svc.grant({ userId: U, reason: 'motif valable', actor: ADMIN }, q({ rows: [{ id: U, role: 'client' }] }))).rejects.toMatchObject({ code: `${P}_ACCESS_ROLE_NOT_ELIGIBLE`, status: 422 });
    await expect(svc.grant({ userId: U, reason: 'motif valable', actor: ADMIN }, q({ rows: [] }))).rejects.toMatchObject({ code: `${P}_ACCESS_USER_NOT_FOUND` });
  });
  test('accorde (acteur + motif), idempotent ; retire, idempotent', async () => {
    const c = q({ rows: [{ id: U, role: 'admin' }] }, { rows: [{ granted_at: 'n' }] });
    await expect(svc.grant({ userId: U, reason: ' Poste central ', actor: ADMIN }, c)).resolves.toMatchObject({ status: 'GRANTED' });
    expect(c.query.mock.calls[1][1]).toEqual([U, ADMIN.id, 'Poste central']);
    await expect(svc.grant({ userId: U, reason: 'motif valable', actor: ADMIN }, q({ rows: [{ id: U, role: 'admin' }] }, { rows: [] }))).resolves.toMatchObject({ status: 'ALREADY_GRANTED', idempotent: true });
    const r = q({ rows: [{ id: U, role: 'admin' }] }, { rows: [{ revoked_at: 'n' }] });
    await expect(svc.revoke({ userId: U, reason: 'Fin de mission', actor: ADMIN }, r)).resolves.toMatchObject({ status: 'REVOKED', active: false });
    expect(r.query.mock.calls[1][1]).toEqual([U, ADMIN.id, 'Fin de mission']);
    await expect(svc.revoke({ userId: U, reason: 'Fin de mission', actor: ADMIN }, q({ rows: [{ id: U, role: 'admin' }] }, { rows: [] }))).resolves.toMatchObject({ status: 'ALREADY_REVOKED', idempotent: true });
  });
  test('liste : portée du domaine', async () => {
    const out = await svc.listEligible(q({ rows: [{ id: U, full_name: 'A', email: 'a@x', role: 'admin', active: true, granted_at: 't', reason: 'r' }] }));
    expect(out.scope).toBe(`${d}_global_access`);
  });
});
