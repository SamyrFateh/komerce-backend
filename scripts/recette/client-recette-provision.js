#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role client-recette-provision
 * @domain infrastructure
 * @layer script
 * @owner backend-core
 * @purpose Crée un client de recette guidée par marché (KM, CM, CG) : marqué E2E, donc toujours simulé au Hub. Connexion par téléphone et code.
 * @db-read users,markets
 * @db-write users,e2e_test_accounts
 * @impact-areas staging,recette
 *
 * --dry-run exécute le même code puis annule. --execute exige PROVISION-STAGING-E2E.
 * Aucun mot de passe connu ni nécessaire : le client s'identifie par téléphone et code à sa commande. Un compte existant n'est jamais modifié.
 */
'use strict';
const crypto = require('node:crypto');
const { assertProvisionAllowed, markE2eTestAccount, ProvisionRefusal } = require('./staging-e2e-provision');
// Numéros fictifs fixes : hors production, aucun message ne part vers un numéro hors liste autorisée.
const CLIENTS = Object.freeze([
  { market: 'KM', phone: '+2693000269', currency: 'KMF' },
  { market: 'CM', phone: '+237600000237', currency: 'XAF' },
  { market: 'CG', phone: '+242060000242', currency: 'XAF' },
]);
const emailOf = market => 'recette-client-' + market.toLowerCase() + '@komerce.co';

async function run({ db, mode, env = process.env, guard, users, bcrypt }) {
  assertProvisionAllowed(mode, env);
  const target = await (guard || require('./target-guard').confirmTarget)({ db, env });
  if (target?.confirmed !== true) throw new ProvisionRefusal('E2E_PROVISION_TARGET_NOT_CONFIRMED');
  const report = { mode, committed: false, clients: [] }, c = await db.getClient();
  try {
    await c.query('BEGIN');
    const { rows: [admin] } = await c.query("SELECT u.id FROM users u JOIN e2e_test_accounts e ON e.user_id=u.id WHERE u.role='admin' ORDER BY u.created_at LIMIT 1");
    if (!admin) throw new ProvisionRefusal('E2E_PROVISION_ADMIN_MISSING');
    for (const { market, phone, currency } of CLIENTS) {
      const email = emailOf(market);
      const { rows: [m] } = await c.query('SELECT is_active FROM markets WHERE code=$1', [market]);
      if (m?.is_active !== true) throw new ProvisionRefusal('MARKET_NOT_ACTIVE', market);
      const { rows } = await c.query('SELECT u.id,u.role::text AS role,lower(u.email)=$1 AS same,EXISTS(SELECT 1 FROM e2e_test_accounts e WHERE e.user_id=u.id) AS marked FROM users u WHERE lower(u.email)=$1 OR u.phone=$2 OR u.whatsapp_phone=$2', [email, phone]);
      if (rows.length) {
        if (rows.length !== 1 || !rows[0].same || rows[0].role !== 'client' || !rows[0].marked) throw new ProvisionRefusal('CLIENT_RECETTE_CONFLICT', market);
        report.clients.push({ market, email, phone, status: 'unchanged' }); continue;
      }
      const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('base64url'), 12);
      const { rows: [created] } = await users.createAdminUser(c, { fullName: 'Client Recette ' + market, email, phone, role: 'client', currencyPref: currency, passwordHash });
      await markE2eTestAccount(c, { userId: created.id, actorId: admin.id });
      report.clients.push({ market, email, phone, status: 'created' });
    }
    await c.query(mode === 'execute' ? 'COMMIT' : 'ROLLBACK');
    report.committed = mode === 'execute';
    return report;
  } catch (error) { await c.query('ROLLBACK').catch(() => {}); throw error; } finally { c.release(); }
}
async function main() {
  const mode = process.argv.includes('--execute') ? 'execute' : process.argv.includes('--dry-run') ? 'dry-run' : null;
  assertProvisionAllowed(mode, process.env);
  const db = require('../../db');
  try { process.stdout.write(JSON.stringify(await run({ db, mode, users: require('../../services/user-mutation-service'), bcrypt: require('bcryptjs') }), null, 2) + '\n'); }
  finally { await db.pool?.end?.(); }
}
if (require.main === module) main().catch(e => { process.stderr.write('REFUS: ' + (e instanceof ProvisionRefusal ? e.message : e.code || e.name) + '\n'); process.exit(1); });
module.exports = { run, CLIENTS, emailOf };
