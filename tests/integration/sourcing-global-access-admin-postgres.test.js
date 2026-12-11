'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration sourcing-global-access-admin-postgres.test.js
 * @brief Accord / retrait de l'accès Sourcing global sur PostgreSQL réel : la garde existante accepte puis refuse.
 */
const crypto = require('crypto');
const db = require('../../db');
const svc = require('../../services/sourcing-global-access-admin');
const { hasSourcingGlobalAuthority } = require('../../middleware/require-sourcing-global-authority');

jest.setTimeout(30000);
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;
describeDb('accès Sourcing global — PostgreSQL réel', () => {
  const run = crypto.randomUUID().slice(0, 8);
  const adminId = crypto.randomUUID(); const opId = crypto.randomUUID(); const clientId = crypto.randomUUID();
  const actor = { id: adminId, role: 'admin' };
  const phone = (i) => '+2693' + String((parseInt(run, 16) + i) % 10000000).padStart(7, '0');

  beforeAll(async () => {
    for (const [id, role, i] of [[adminId, 'admin', 1], [opId, 'sourcing', 2], [clientId, 'client', 3]]) {
      await db.query(`INSERT INTO users (id, full_name, email, phone, role) VALUES ($1,$2,$3,$4,$5)`, [id, `SGA ${role} ${run}`, `sga-${role}-${run}@komerce.test`, phone(i), role]);
    }
  });
  afterAll(async () => {
    await db.query('DELETE FROM sourcing_global_access_grants WHERE user_id = ANY($1::uuid[])', [[adminId, opId, clientId]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  test('sans accord : la garde refuse', async () => { expect(await hasSourcingGlobalAuthority(opId)).toBe(false); });
  test('accord : la garde accepte ; idempotent ; acteur et motif écrits', async () => {
    expect(await svc.grant({ userId: opId, reason: 'Poste sourcing RM5712', actor })).toMatchObject({ status: 'GRANTED' });
    expect(await hasSourcingGlobalAuthority(opId)).toBe(true);
    expect(await svc.grant({ userId: opId, reason: 'autre motif', actor })).toMatchObject({ status: 'ALREADY_GRANTED', idempotent: true });
    const { rows: [g] } = await db.query('SELECT granted_by, reason FROM sourcing_global_access_grants WHERE user_id=$1', [opId]);
    expect(g).toEqual({ granted_by: adminId, reason: 'Poste sourcing RM5712' });
  });
  test('liste relue côté serveur', async () => {
    const { users } = await svc.listEligible();
    expect(users.find(u => u.user_id === opId)).toMatchObject({ active: true, reason: 'Poste sourcing RM5712' });
    expect(users.find(u => u.user_id === clientId)).toBeUndefined();
  });
  test('retrait : la garde refuse ; audit acteur + motif ; idempotent ; ré-accord possible', async () => {
    expect(await svc.revoke({ userId: opId, reason: 'Fin de mission', actor })).toMatchObject({ status: 'REVOKED' });
    expect(await hasSourcingGlobalAuthority(opId)).toBe(false);
    const { rows: [g] } = await db.query('SELECT revoked_by, revoke_reason FROM sourcing_global_access_grants WHERE user_id=$1', [opId]);
    expect(g).toEqual({ revoked_by: adminId, revoke_reason: 'Fin de mission' });
    expect(await svc.revoke({ userId: opId, reason: 'Fin de mission', actor })).toMatchObject({ status: 'ALREADY_REVOKED', idempotent: true });
    expect(await svc.grant({ userId: opId, reason: 'Retour au poste', actor })).toMatchObject({ status: 'GRANTED' });
    expect(await hasSourcingGlobalAuthority(opId)).toBe(true);
  });
  test('refus : non-admin, rôle non éligible, motif absent', async () => {
    await expect(svc.grant({ userId: opId, reason: 'motif valable', actor: { id: opId, role: 'sourcing' } })).rejects.toMatchObject({ status: 403 });
    await expect(svc.grant({ userId: clientId, reason: 'motif valable', actor })).rejects.toMatchObject({ code: 'SOURCING_ACCESS_ROLE_NOT_ELIGIBLE' });
    await expect(svc.grant({ userId: opId, reason: '', actor })).rejects.toMatchObject({ code: 'SOURCING_ACCESS_REASON_REQUIRED' });
  });
});
