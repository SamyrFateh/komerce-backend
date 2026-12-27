#!/usr/bin/env node
'use strict';
/**
 * @komerce-arch
 * @role          staging-e2e-identities-provisioner
 * @domain        infrastructure
 * @layer         script
 * @criticality   high
 * @inputs        --dry-run | --execute ; DATABASE_URL, KOMERCE_ENV=staging, STAGING_BASE_URL, EXPECTED_RAILWAY_ENVIRONMENT, KOMERCE_STAGING_RESET_DB_PIN, KOMERCE_STAGING_E2E_PROVISION_ACK, E2E_<PROFIL>_EMAIL/_PASSWORD
 * @outputs       rapport JSON sans secret (statuts par profil, relais, droits)
 * @depends       db.js, scripts/recette/target-guard.js, services/user-mutation-service.js, services/market-operator-provisioning.js, services/relais-mutation-service.js, services/hub-authorization-service.js
 * @used-by       .github/workflows/staging-e2e-provision.yml
 * @db-read       users, markets, relais, delegation, e2e_test_accounts
 * @db-write      e2e_test_accounts (marqueur compte E2E, seul writer), users, assignment_memberships (is_operating_lead via writer d'equipe), relais, assignment/membership (writers canoniques), hub_authorization_grants, sourcing_global_access_grants (writer manquant, voir ci-dessous)
 * @db-txn        owned (une transaction ; dry-run = ROLLBACK)
 * @doctrine      staging_only_guard_before_any_write_dry_run_default_canonical_writers_idempotent_no_secret_in_output
 * @impact-areas  staging, recette, authorization
 * @version       2026-11
 *
 * Reconstruit les identités E2E de l'audit Chromium (mots de passe lus dans E2E_*_PASSWORD, jamais
 * affichés) + un relais actif par marché. Aucune donnée métier. Rejouable : met à jour sans dupliquer.
 * Le dry-run exécute exactement le même code dans une transaction annulée (rien n'est écrit).
 * Writers canoniques : createAdminUser / setUserPasswordHash, grantOperatorScope (délégation),
 * createRelais / setRelaisActive / assignAgentRelais, hub-authorization-service.grant.
 * WRITER MANQUANT : aucun service n'écrit sourcing_global_access_grants → fonction locale minimale
 * grantSourcingGlobalAuthority() (idempotente), à remplacer par un writer canonique.
 */

const ACK_VALUE = 'PROVISION-STAGING-E2E';
const MARKET_CODES = Object.freeze(['KM', 'CM', 'CG', 'DJ', 'YT']);
const HOME_MARKET = 'KM';
// Marches de recette supplementaires (E2E_PROVISION_EXTRA_MARKETS, defaut vide = comportement KM historique). YT et DJ restent exclus.
const EXTRA_MARKETS_ALLOWED = Object.freeze(['CM', 'CG']);
function parseExtraMarkets(env = process.env) {
  const list = String(env.E2E_PROVISION_EXTRA_MARKETS || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  for (const code of list) if (!EXTRA_MARKETS_ALLOWED.includes(code)) throw new ProvisionRefusal('E2E_PROVISION_EXTRA_MARKET_NOT_ALLOWED', code);
  return [...new Set(list)];
}
const PASSWORD_ROUNDS = 12;

// Un profil = un couple E2E_<PREFIX>_EMAIL / _PASSWORD. `optional` : profil sauté (avertissement) si absent.
const PROFILES = Object.freeze([
  { key: 'admin', prefix: 'ADMIN', role: 'admin', name: 'E2E Admin central', existingOnly: true },
  { key: 'market_operator', prefix: 'MARKET_OPERATOR', role: 'market_operator', name: 'E2E Responsable pays', scope: { market: HOME_MARKET, scopeRole: 'manager' } },
  // Independent single-market identities for the strict MKT-READ recertification.
  // Optional during ordinary reset provisioning; the dedicated certification
  // mode below makes all three pairs mandatory. Never inherit extraMarkets.
  ...['KM', 'CM', 'CG'].map((market) => ({
    key: `market_operator_${market.toLowerCase()}`,
    prefix: `MARKET_OPERATOR_${market}`,
    role: 'market_operator',
    name: `E2E Responsable ${market} mono-marché`,
    scope: { market, scopeRole: 'manager' },
    singleMarket: market,
    optional: true,
  })),
  { key: 'finance', prefix: 'FINANCE', role: 'finance', name: 'E2E Finance', scope: { market: HOME_MARKET, scopeRole: 'viewer' } },
  { key: 'sourcing', prefix: 'SOURCING', role: 'sourcing', name: 'E2E Sourcing', sourcingGrant: true },
  { key: 'agent_hub', prefix: 'AGENT_HUB', role: 'agent_hub', name: 'E2E Agent Hub' },
  { key: 'agent_relais', prefix: 'AGENT_RELAIS', role: 'agent_relais', name: 'E2E Agent Relais', relayMarket: HOME_MARKET },
  // Un agent par pays : la commande complète se joue dans chaque marché avec l'agent du relais de ce marché.
  ...['KM', 'CM', 'CG'].map((market) => ({
    key: `agent_relais_${market.toLowerCase()}`, prefix: `AGENT_RELAIS_${market}`, role: 'agent_relais', name: `E2E Agent Relais ${market}`, relayMarket: market, optional: true,
  })),
  { key: 'agent_transitaire', prefix: 'AGENT_TRANSITAIRE', role: 'agent_transitaire', name: 'E2E Agent Transitaire', scope: { market: HOME_MARKET, scopeRole: 'viewer' } },
  { key: 'hub_director', prefix: 'HUB_DIRECTOR', role: 'agent_hub', name: 'E2E Responsable Hub', optional: true,
    hubGrants: ['purchase_commitment', 'supplier_payment'] },
]);

class ProvisionRefusal extends Error {
  constructor(code, detail) { super(detail ? `${code}: ${detail}` : code); this.code = code; }
}

function databasePin(databaseUrl) {
  try { const u = new URL(databaseUrl); return `${u.hostname}:${u.port || '5432'}${u.pathname}`; } catch { return null; }
}

/** Gardes PURES, évaluées avant toute connexion et toute écriture. */
function assertProvisionAllowed(mode, env = process.env) {
  if (!['dry-run', 'execute'].includes(mode)) throw new ProvisionRefusal('E2E_PROVISION_MODE_REQUIRED', 'passer exactement --dry-run ou --execute');
  if (env.NODE_ENV === 'production' || env.KOMERCE_ENV === 'production') throw new ProvisionRefusal('E2E_PROVISION_REFUSED_PRODUCTION');
  if (env.KOMERCE_ENV !== 'staging') throw new ProvisionRefusal('E2E_PROVISION_REFUSED_NOT_STAGING', 'KOMERCE_ENV=staging requis');
  if (!env.DATABASE_URL) throw new ProvisionRefusal('E2E_PROVISION_DATABASE_URL_MISSING');
  if (!/^https:\/\//.test(String(env.STAGING_BASE_URL || ''))) throw new ProvisionRefusal('E2E_PROVISION_REFUSED_BASE_URL', 'STAGING_BASE_URL https requis');
  if (env.EXPECTED_RAILWAY_ENVIRONMENT !== 'staging') throw new ProvisionRefusal('E2E_PROVISION_REFUSED_ENV_PIN', 'EXPECTED_RAILWAY_ENVIRONMENT=staging requis');
  const pin = databasePin(env.DATABASE_URL);
  if (!pin || env.KOMERCE_STAGING_RESET_DB_PIN !== pin) throw new ProvisionRefusal('E2E_PROVISION_DATABASE_NOT_PINNED', 'KOMERCE_STAGING_RESET_DB_PIN doit égaler host:port/base de DATABASE_URL');
  if (mode === 'execute' && env.KOMERCE_STAGING_E2E_PROVISION_ACK !== ACK_VALUE) throw new ProvisionRefusal('E2E_PROVISION_ACK_MISSING', `KOMERCE_STAGING_E2E_PROVISION_ACK=${ACK_VALUE}`);
}

function passwordPolicyError(password) {
  return typeof password !== 'string' || password.length < 8 || !/[A-Z]/.test(password) || !/[0-9]/.test(password);
}

/** Lit les profils depuis l'environnement. Jamais de valeur dans les erreurs : seulement des NOMS de variables. */
function readProfiles(env = process.env) {
  const accounts = []; const skipped = []; const seen = new Set();
  const requireSingleMarket = env.E2E_REQUIRE_MARKET_OPERATOR_MONO === '1';
  for (const p of PROFILES) {
    const emailKey = `E2E_${p.prefix}_EMAIL`; const passKey = `E2E_${p.prefix}_PASSWORD`;
    const email = String(env[emailKey] || '').trim().toLowerCase(); const password = String(env[passKey] || '');
    if (!email || !password) {
      if (p.singleMarket && requireSingleMarket) {
        throw new ProvisionRefusal('E2E_SECRET_MISSING', [!email && emailKey, !password && passKey].filter(Boolean).join(', '));
      }
      if (p.optional) { skipped.push({ profile: p.key, reason: `secrets absents : ${emailKey} / ${passKey}`, action: 'créer ces 2 secrets puis relancer' }); continue; }
      throw new ProvisionRefusal('E2E_SECRET_MISSING', [!email && emailKey, !password && passKey].filter(Boolean).join(', '));
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ProvisionRefusal('E2E_EMAIL_INVALID', emailKey);
    if (!p.existingOnly && passwordPolicyError(password)) throw new ProvisionRefusal('E2E_PASSWORD_POLICY', passKey);
    if (seen.has(email)) throw new ProvisionRefusal('E2E_EMAIL_DUPLICATED', emailKey);
    seen.add(email);
    accounts.push({ ...p, email, password });
  }
  return { accounts, skipped };
}

function defaultDeps() {
  /* eslint-disable global-require */
  return {
    bcrypt: require('bcryptjs'),
    users: require('../../services/user-mutation-service'),
    operators: require('../../services/market-operator-provisioning'),
    relais: require('../../services/relais-mutation-service'),
    hubAuth: require('../../services/hub-authorization-service'),
    delegation: require('../../services/market-delegation-service'),
    team: require('../../services/market-delegation-team-service'),
    projector: require('../../services/market-scope-projector'),
  };
}

// Marqueur canonique des comptes E2E (migration 397) : seul writer, idempotent. Table absente (migration non appliquee) = refus net.
async function markE2eTestAccount(client, { userId, actorId }) {
  const { rowCount } = await client.query(
    `INSERT INTO e2e_test_accounts (user_id, created_by) VALUES ($1::uuid, $2::uuid) ON CONFLICT (user_id) DO NOTHING`, [userId, actorId]);
  return rowCount ? 'marked' : 'unchanged';
}

// WRITER MANQUANT (voir en-tête) : autorité Sourcing globale, grant explicite distinct.
async function grantSourcingGlobalAuthority(client, { userId, grantedBy }) {
  const { rowCount } = await client.query(
    `INSERT INTO sourcing_global_access_grants (user_id, granted_by, reason)
     VALUES ($1::uuid, $2::uuid, 'e2e_provision')
     ON CONFLICT (user_id) DO UPDATE SET revoked_at = NULL, granted_by = EXCLUDED.granted_by
       WHERE sourcing_global_access_grants.revoked_at IS NOT NULL`, [userId, grantedBy]);
  return rowCount ? 'granted' : 'unchanged';
}

async function ensureUser(client, deps, account) {
  const { rows: [existing] } = await client.query(
    'SELECT id, role::text AS role, password_hash, account_activation_required FROM users WHERE lower(email) = lower($1)', [account.email]);
  if (existing) {
    if (existing.role !== account.role) throw new ProvisionRefusal('E2E_PROVISION_ROLE_MISMATCH', account.key);
    if (account.existingOnly) return { id: existing.id, user: 'unchanged', password: 'not_touched' };
    let password = 'unchanged';
    const same = existing.password_hash ? await deps.bcrypt.compare(account.password, existing.password_hash) : false;
    if (!same) {
      await deps.users.setUserPasswordHash(client, { userId: existing.id, passwordHash: await deps.bcrypt.hash(account.password, PASSWORD_ROUNDS) });
      password = 'updated';
    }
    return { id: existing.id, user: 'existing', password, activation_pending: existing.account_activation_required === true };
  }
  if (account.existingOnly) throw new ProvisionRefusal('E2E_PROVISION_ADMIN_MISSING', 'le compte admin E2E doit déjà exister');
  const { rows: [created] } = await deps.users.createAdminUser(client, {
    fullName: account.name, email: account.email, phone: null, role: account.role, currencyPref: 'KMF',
    passwordHash: await deps.bcrypt.hash(account.password, PASSWORD_ROUNDS),
  });
  return { id: created.id, user: 'created', password: 'set' };
}

// Un agent relais appartient au marche de son relais : membership d'execution (reception + remise) via le writer canonique
// (addMembership ; borne par le plafond de l'assignment, jamais d'ecriture SQL directe). Idempotent.
// Encaissement au relais : doctrine OPERATIONS_WORKSPACE_4A (« confirm relay cash » = execution.cash.confirm, agent_relais).
// Capacité à montant : limite = celle du plafond du marché (jamais au-delà).
const RELAY_AGENT_CAPABILITIES = ['execution.parcel.receive', 'execution.parcel.collect', 'execution.cash.confirm'];
async function ensureRelayAgentMembership(client, deps, { userId, marketCode, actorId }) {
  const assignment = await deps.delegation.resolveActiveAssignmentByMarketCode(client, marketCode);
  const { rows: limited } = await client.query(
    `SELECT capability, limit_amount FROM assignment_capability_ceiling WHERE assignment_id = $1::uuid AND revoked_at IS NULL AND limit_amount IS NOT NULL`, [assignment.assignment_id]);
  const capabilityLimits = Object.fromEntries(limited.filter((r) => RELAY_AGENT_CAPABILITIES.includes(r.capability)).map((r) => [r.capability, Number(r.limit_amount)]));
  await deps.delegation.addMembership(client, {
    assignmentId: assignment.assignment_id, userId, actorUserId: actorId, capabilities: RELAY_AGENT_CAPABILITIES, capabilityLimits, actorIsCentral: true,
  });
  return { market: marketCode, capabilities: RELAY_AGENT_CAPABILITIES };
}

// Responsable pays E2E sur un marche supplementaire : membership manager (meme jeu que KM = tout le plafond DELEGABLE) par le writer
// canonique addMembership, avec, pour les capacites a montant, la limite du PLAFOND du marche (jamais au-dela : le plafond est la
// borne posee par le central ; ensureOperatorMembership ne passe aucune limite et echoue des que le plafond est fini), puis
// responsable d'exploitation par le writer d'equipe (inviteTeamMember, utilisateur existant). Idempotent.
async function ensureMarketOperatorLead(client, deps, { userId, email, marketCode, actorId }) {
  const assignment = await deps.delegation.resolveActiveAssignmentByMarketCode(client, marketCode);
  const assignmentId = assignment.assignment_id;
  const capabilities = await deps.operators.targetCapabilitiesForScope(client, { assignmentId, scope: 'manager' });
  const { rows: limited } = await client.query(
    `SELECT capability, limit_amount FROM assignment_capability_ceiling WHERE assignment_id = $1::uuid AND revoked_at IS NULL AND limit_amount IS NOT NULL`, [assignmentId]);
  const capabilityLimits = Object.fromEntries(limited.filter((r) => capabilities.includes(r.capability)).map((r) => [r.capability, Number(r.limit_amount)]));
  await deps.delegation.addMembership(client, { assignmentId, userId, actorUserId: actorId, capabilities, capabilityLimits, actorIsCentral: true });
  await deps.projector.projectAssignment(client, assignmentId);
  const { rows: [m] } = await client.query(
    `SELECT is_operating_lead FROM assignment_memberships WHERE assignment_id = $1::uuid AND user_id = $2::uuid AND status = 'ACTIVE'`, [assignmentId, userId]);
  let lead = m && m.is_operating_lead === true ? 'unchanged' : 'assigned';
  if (lead === 'assigned') {
    await deps.team.inviteTeamMember(client, { assignmentId, actorUserId: actorId, email, channel: 'EMAIL', grantsOperatingLead: true, actorIsCentral: true, capabilities, capabilityLimits });
  }
  return { market: marketCode, capabilities: capabilities.length, amount_limits: capabilityLimits, operating_lead: lead };
}

// La boutique range les relais des Comores par île : sans île, le relais de recette n'est jamais proposé au client.
const RELAY_ISLAND = Object.freeze({ KM: { island: 'Grande Comore', islandCode: 'MORONI' } });
async function ensureRelays(client, deps, actorId) {
  const out = {};
  for (const code of MARKET_CODES) {
    const { rows: [market] } = await client.query('SELECT id, is_active FROM markets WHERE code = $1', [code]);
    if (!market) throw new ProvisionRefusal('E2E_PROVISION_MARKET_MISSING', code);
    // Marché présent mais inactif (ex. DJ, migration 310 : préparé seulement) : jamais activé ici, relais non créé.
    if (market.is_active !== true) { out[code] = { status: 'skipped_market_inactive' }; continue; }
    const name = `E2E Relais ${code}`;
    const current = (await deps.relais.listRelais(client, { marketId: market.id })).find((r) => r.name === name);
    let relay = current; let status = 'unchanged';
    if (!current) {
      relay = await deps.relais.createRelais(client, { marketId: market.id, name, agentName: null, phone: '+000000000', address: `Point de recette ${code}`, zone: 'E2E', ...RELAY_ISLAND[code] });
      status = 'created';
    } else if (current.is_active !== true) {
      await deps.relais.setRelaisActive(client, { marketId: market.id, relaisId: current.id, active: true });
      status = 'reactivated';
    }
    if (current && RELAY_ISLAND[code] && !current.island_code) {
      await deps.relais.updateRelais(client, { marketId: market.id, relaisId: current.id, patch: RELAY_ISLAND[code] });
      status = 'island_set';
    }
    out[code] = { id: relay.id, status };
  }
  return out;
}

async function run({ db, mode, env = process.env, deps = defaultDeps(), guard } = {}) {
  assertProvisionAllowed(mode, env);
  const { accounts, skipped } = readProfiles(env);
  const extraMarkets = parseExtraMarkets(env);
  const confirmTarget = guard || require('./target-guard').confirmTarget;
  const target = await confirmTarget({ db, env });
  if (!target || target.confirmed !== true) throw new ProvisionRefusal('E2E_PROVISION_TARGET_NOT_CONFIRMED');

  const client = await db.getClient();
  const report = { mode, target_confirmed: true, profiles: [], relais: {}, skipped, warnings: skipped.map((s) => `${s.profile} sauté : ${s.reason}`) };
  const shim = { query: client.query.bind(client), withTransaction: (fn) => fn(client) };
  try {
    await client.query('BEGIN');
    const admin = accounts.find((a) => a.key === 'admin');
    const { rows: [adminRow] } = await client.query("SELECT id FROM users WHERE lower(email) = lower($1) AND role = 'admin'", [admin.email]);
    if (!adminRow) throw new ProvisionRefusal('E2E_PROVISION_ADMIN_MISSING', 'le compte admin E2E doit déjà exister');
    const actor = { id: adminRow.id, role: 'admin' };

    report.relais = await ensureRelays(client, deps, actor.id);
    for (const account of accounts) {
      const entry = { profile: account.key, role: account.role };
      const res = await ensureUser(client, deps, account);
      Object.assign(entry, { user: res.user, password: res.password });
      entry.e2e_marker = await markE2eTestAccount(client, { userId: res.id, actorId: actor.id });
      if (res.activation_pending) report.warnings.push(`${account.key} : activation en attente (compte invité) — non modifié`);
      if (account.scope) {
        const g = await deps.operators.grantOperatorScope(client, { userId: res.id, marketCode: account.scope.market, scopeRole: account.scope.scopeRole, grantedBy: actor.id });
        if (!['granted', 'replaced', 'unchanged'].includes(g.status)) throw new ProvisionRefusal('E2E_PROVISION_SCOPE_FAILED', `${account.key}:${g.status}`);
        entry.market_scope = { market: account.scope.market, role: account.scope.scopeRole, status: g.status };
      }
      if (account.relayMarket) {
        const a = await deps.users.assignAgentRelais(client, { userId: res.id, relaisId: report.relais[account.relayMarket].id });
        if (!['assigned', 'already'].includes(a.status)) throw new ProvisionRefusal('E2E_PROVISION_RELAY_ASSIGN_FAILED', `${account.key}:${a.status}`);
        entry.relais = { market: account.relayMarket, status: a.status };
        entry.relay_membership = await ensureRelayAgentMembership(client, deps, { userId: res.id, marketCode: account.relayMarket, actorId: actor.id });
      }
      if (extraMarkets.length && account.key === 'market_operator') {
        entry.extra_markets = [];
        for (const code of extraMarkets) entry.extra_markets.push(await ensureMarketOperatorLead(client, deps, { userId: res.id, email: account.email, marketCode: code, actorId: actor.id }));
      }
      if (extraMarkets.length && account.key === 'agent_relais') {
        entry.extra_relay_memberships = [];
        for (const code of extraMarkets) entry.extra_relay_memberships.push(await ensureRelayAgentMembership(client, deps, { userId: res.id, marketCode: code, actorId: actor.id }));
      }
      if (account.hubGrants) {
        entry.hub_grants = {};
        for (const type of account.hubGrants) {
          const grant = await deps.hubAuth.grant({ userId: res.id, authorizationType: type, actor }, shim);
          entry.hub_grants[type] = grant.idempotent_replay ? 'unchanged' : 'granted';
        }
      }
      if (account.sourcingGrant) entry.sourcing_global_authority = await grantSourcingGlobalAuthority(client, { userId: res.id, grantedBy: actor.id });
      report.profiles.push(entry);
    }
    if (mode === 'execute') await client.query('COMMIT'); else await client.query('ROLLBACK');
    report.committed = mode === 'execute';
    return report;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* erreur d'origine conservée */ }
    throw err;
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

async function main() {
  const mode = process.argv.includes('--execute') ? 'execute' : process.argv.includes('--dry-run') ? 'dry-run' : null;
  assertProvisionAllowed(mode, process.env);
  const db = require('../../db');
  try {
    process.stdout.write(`${JSON.stringify(await run({ db, mode }), null, 2)}\n`);
  } finally {
    if (db.pool && db.pool.end) await db.pool.end();
  }
}

if (require.main === module) {
  main().catch((e) => { process.stderr.write(`REFUS: ${e instanceof ProvisionRefusal ? e.message : (e.code || e.name || 'ERROR')}${!(e instanceof ProvisionRefusal) && (e.code === 'P0001' || /^MARKET_DELEGATION|^TEAM_|^TRANSITAIRE_/.test(String(e.code))) ? ' :: ' + String(e.message).slice(0, 240) : ''}\n`); process.exit(1); });
}

module.exports = { markE2eTestAccount, ensureRelayAgentMembership, RELAY_AGENT_CAPABILITIES, ACK_VALUE, PROFILES, MARKET_CODES, ProvisionRefusal, assertProvisionAllowed, readProfiles, run, grantSourcingGlobalAuthority };
