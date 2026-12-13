'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration global-authority-grants-admin-postgres.test.js
 * @brief Octroi / retrait des cinq autorités globales sur PostgreSQL réel : chaque garde existante refuse, accepte, puis refuse après retrait.
 */
const crypto = require('crypto');
const db = require('../../db');
const { forDomain, DOMAINS } = require('../../services/global-authority-grants-admin');
const guards = {
  catalog: require('../../middleware/require-catalog-global-authority').hasCatalogGlobalAuthority,
  dashboard: require('../../middleware/require-dashboard-global-authority').hasDashboardGlobalAuthority,
  decision_signal: require('../../middleware/require-decision-signal-global-authority').hasDecisionSignalGlobalAuthority,
  pricing: require('../../middleware/require-pricing-global-authority').hasPricingGlobalAuthority,
  sourcing: require('../../middleware/require-sourcing-global-authority').hasSourcingGlobalAuthority,
};
const TABLES = { catalog: 'catalog_global_access_grants', dashboard: 'dashboard_global_access_grants', decision_signal: 'decision_signal_global_access_grants', pricing: 'pricing_global_access_grants', sourcing: 'sourcing_global_access_grants' };

jest.setTimeout(30000);
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;
describeDb('autorités globales — PostgreSQL réel', () => {
  const run = crypto.randomUUID().slice(0, 8);
  const adminId = crypto.randomUUID(); const targetId = crypto.randomUUID(); const clientId = crypto.randomUUID();
  const actor = { id: adminId, role: 'admin' };
  const phone = (i) => '+2693' + String((parseInt(run, 16) + i) % 10000000).padStart(7, '0');
  beforeAll(async () => {
    for (const [id, role, i] of [[adminId, 'admin', 1], [targetId, 'admin', 2], [clientId, 'client', 3]]) {
      await db.query(`INSERT INTO users (id, full_name, email, phone, role) VALUES ($1,$2,$3,$4,$5)`, [id, `GA ${role} ${run}`, `ga-${i}-${run}@komerce.test`, phone(i), role]);
    }
  });
  afterAll(async () => {
    for (const t of Object.values(TABLES)) await db.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [[adminId, targetId, clientId]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  describe.each(DOMAINS)('%s', (d) => {
    const svc = forDomain(d);
    test('refus avant, accepté après accord (acteur + motif), idempotent', async () => {
      expect(await guards[d](targetId)).toBe(false);
      expect(await svc.grant({ userId: targetId, reason: 'Poste central RM5712', actor })).toMatchObject({ status: 'GRANTED' });
      expect(await guards[d](targetId)).toBe(true);
      expect(await svc.grant({ userId: targetId, reason: 'autre motif', actor })).toMatchObject({ status: 'ALREADY_GRANTED', idempotent: true });
      const { rows } = await db.query(`SELECT granted_by, reason FROM ${TABLES[d]} WHERE user_id=$1 AND revoked_at IS NULL`, [targetId]);
      expect(rows).toEqual([{ granted_by: adminId, reason: 'Poste central RM5712' }]);
      expect((await svc.listEligible()).users.find(u => u.user_id === targetId)).toMatchObject({ active: true });
    });
    test('refus après retrait (audit acteur + motif), idempotent, ré-accord possible', async () => {
      expect(await svc.revoke({ userId: targetId, reason: 'Fin de mission', actor })).toMatchObject({ status: 'REVOKED' });
      expect(await guards[d](targetId)).toBe(false);
      const { rows: [g] } = await db.query(`SELECT revoked_by, revoke_reason FROM ${TABLES[d]} WHERE user_id=$1 ORDER BY granted_at DESC LIMIT 1`, [targetId]);
      expect(g).toEqual({ revoked_by: adminId, revoke_reason: 'Fin de mission' });
      expect(await svc.revoke({ userId: targetId, reason: 'Fin de mission', actor })).toMatchObject({ status: 'ALREADY_REVOKED', idempotent: true });
      expect(await svc.grant({ userId: targetId, reason: 'Retour au poste', actor })).toMatchObject({ status: 'GRANTED' });
      expect(await guards[d](targetId)).toBe(true);
    });
    test('refus : non-admin, client non éligible, motif absent', async () => {
      await expect(svc.grant({ userId: targetId, reason: 'motif valable', actor: { id: targetId, role: 'client' } })).rejects.toMatchObject({ status: 403 });
      await expect(svc.grant({ userId: clientId, reason: 'motif valable', actor })).rejects.toMatchObject({ status: 422 });
      await expect(svc.grant({ userId: targetId, reason: '', actor })).rejects.toMatchObject({ status: 400 });
    });
  });
});
