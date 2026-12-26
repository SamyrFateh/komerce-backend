/**
 * @komerce-arch
 * @role          canonical-admin-context-resolver
 * @domain        admin-dashboard
 * @layer         service
 * @criticality   high
 * @inputs        authenticated_admin, dashboard_global_access_grants, operator_market_scopes, markets, market_delegation_memberships
 * @outputs       server_resolved_admin_context
 * @depends       services/market-control-plane.js, db.js, middleware/require-dashboard-global-authority.js, services/market-delegation-service.js
 * @used-by       routes/admin-dashboard-market.js
 * @db-read       dashboard_global_access_grants, operator_market_scopes, markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, users, relais
 * @db-write      none
 * @db-txn        none
 * @doctrine      server_global_context_explicit, central_hub_logistics_context_not_dashboard_grant, server_market_scope_is_authority, delegated_capability_projection_is_never_authority, delegated_capability_projection_stays_market_scoped
 * @impact-areas  admin-dashboard, market-authorization, canonical
 * @version       2026-09
 */

'use strict';

const db = require('../db');
const { hasDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');
const { CENTRAL_TRANSIT_ROLES } = require('../config/central-transit-roles');
const { resolveAuthorization, listAuthorizedMarketsForCapability } = require('./market-delegation-service');
const { getPreparationChecklist } = require('./market-control-plane');

class DashboardAccessDeniedError extends Error {
  constructor() {
    super('dashboard_access_denied');
    this.name = 'DashboardAccessDeniedError';
    this.code = 'dashboard_access_denied';
  }
}

async function getAllActiveMarketCodes() {
  const { rows } = await db.query(
    `SELECT code
     FROM markets
     WHERE is_active = TRUE
     ORDER BY code ASC`
  );
  // Le navigateur refuse tout le contexte si un seul code n'est pas ISO alpha-2 : un marché mal codé
  // ne doit pas fermer le poste du Hub, de la direction et des transitaires.
  return rows.map(row => row.code).filter(code => /^[A-Z]{2}$/.test(String(code)));
}

async function getScopedMarketCodes(userId) {
  const { rows } = await db.query(
    `SELECT m.code
     FROM operator_market_scopes oms
     JOIN markets m ON m.id = oms.market_id
     WHERE oms.user_id = $1
       AND oms.revoked_at IS NULL
       AND m.is_active = TRUE
     ORDER BY oms.granted_at ASC, m.code ASC`,
    [userId]
  );
  return rows.map(row => row.code);
}

/**
 * Workspace-only market selection: never derive it from users.role, user.country
 * or an unrelated operator_market_scopes legacy row.
 *
 * The market delegation service applies ACTIVE membership + assignment +
 * capability ceiling + non-revoked grant. Individual workspace API routes
 * continue to enforce their own rights for every selected market.
 */
const WORKSPACE_READ_CAPABILITIES = Object.freeze({
  finance: Object.freeze(['finance.read']),
});

async function getWorkspaceMarketCodes(user) {
  if (CENTRAL_TRANSIT_ROLES.includes(user.role)) {
    // Central Hub serves imported orders from all ACTIVE markets.
    // These codes are a read-only logistics filter, not an authorization
    // to access prices, teams, finance or market-scoped business actions.
    return getAllActiveMarketCodes();
  }
  if (user.role === 'agent_relais') {
    // Physical relay binding is the server-side authority for Relay workspaces.
    const { rows } = await db.query(
      `SELECT DISTINCT m.code
         FROM users u
         JOIN relais r ON r.id = u.relais_id AND r.is_active = TRUE
         JOIN markets m ON m.id = r.market_id AND m.is_active = TRUE
        WHERE u.id = $1::uuid
        ORDER BY m.code`,
      [user.id]
    );
    return rows.map(row => row.code);
  }

  let capabilities = WORKSPACE_READ_CAPABILITIES[user.role];
  let existingScope;
  if (user.role === 'market_operator') {
    // Preserve the established operator scope. Granular delegates without a
    // legacy scope can now enter their canonical workspace through proven
    // membership capabilities, never through an invented dashboard grant.
    // Decision 20/12/2026 : la portee historique est conservee ET completee par les marches prouves par
    // delegation (dont un marche en preparation) ; avant, la portee historique masquait tout marche delegue.
    existingScope = await getScopedMarketCodes(user.id);
    capabilities = ['dashboard.market.read','operations.read','finance.read','catalog.read',
      'pricing.read','client.read','team.read','network.read','market_config.read',
      'provider.manage','client.case.handle','local_offer.manage'];
  }
  if (!capabilities) return getScopedMarketCodes(user.id);

  const lists = await Promise.all(capabilities.map(requiredCapability =>
    listAuthorizedMarketsForCapability(db, { userId: user.id, requiredCapability })
  ));
  const delegatedCodes = [...new Set(lists.flatMap(rows =>
    rows.map(row => row.market_code).filter(Boolean)
  ))];
  if (!delegatedCodes.length) return typeof existingScope === 'undefined' ? [] : existingScope;

  // Only operators with preparation capabilities proven by the delegation
  // service may enter a PROVISIONING workspace. Never include a suspended market.
  const { rows } = await db.query(
    user.role === 'market_operator'
      ? `SELECT code FROM markets WHERE (is_active = TRUE OR lifecycle_status = 'PROVISIONING') AND code = ANY($1::text[]) ORDER BY code ASC`
      : `SELECT code FROM markets WHERE is_active = TRUE AND code = ANY($1::text[]) ORDER BY code ASC`,
    [delegatedCodes]
  );
  const codes = rows.map(row => row.code);
  if (typeof existingScope === 'undefined' || !existingScope.length) return codes;
  return [...new Set([...existingScope, ...codes])].sort();
}

// LOT B (audit dashboard.market.read) : dashboard.market.read est
// DELEGATION/MARKET/DELEGABLE au registre — elle n'est jamais fabriquée ici
// juste parce que mode === 'market' (même fix que client.read). Sa détention
// réelle vit uniquement dans delegatedCapabilities[marketCode], jamais dans
// cette liste de base.
function capabilitiesFor(mode) {
  // V1 Hub is not Admin central: do not advertise dashboard/global business
  // capabilities from a logistics-wide set of visible market codes.
  if (mode === 'hub') return [];
  const base = ['pilotage.read'];
  if (mode === 'global') base.push('dashboard.global.read');
  return base;
}

// Codes d'erreur `market-delegation-service::resolveAuthorization` qui ne
// signifient rien d'autre que « ce user ne détient aucune capability
// DELEGATION active sur ce marché » (pas de Market Operating Assignment
// actif, pas de membership active, marché inconnu/inactif). Ce ne sont
// jamais des pannes : l'UI doit juste projeter une liste vide pour ce
// marché, jamais faire échouer tout le AdminContext.
const NO_DELEGATED_CAPABILITY_CODES = new Set([
  'MARKET_MEMBERSHIP_REQUIRED',
  'MARKET_ASSIGNMENT_NOT_ACTIVE',
  'MARKET_NOT_FOUND',
  'MARKET_CODE_INVALID',
]);

// Projette, marché par marché, les capabilities DELEGATION réellement
// détenues par ce user (assignment_memberships / membership_capabilities).
// ATTENTION (GAP 3B / LOT A) :
//  - ce n'est JAMAIS une autorité : chaque route market-delegation revérifie
//    systématiquement `requireMarketDelegatedCapability(...)` server-side ;
//  - la projection reste strictement scoped à chaque `code` — on ne fabrique
//    jamais une union qui ferait croire qu'une capability détenue sur un
//    marché existe aussi sur un autre.
async function delegatedCapabilitiesByMarket(userId, marketCodes, preparation = null) {
  const entries = await Promise.all(marketCodes.map(async code => {
    try {
      // requiredCapability volontairement omis (null) : on veut la liste
      // complète des capabilities actives sur CE marché, pas la vérification
      // d'une capability précise.
      const authz = await resolveAuthorization(db, { userId, marketCode: code, requiredCapability: null, allowProvisioningProjection: true });
      if (preparation && authz.lifecycle_status === 'PROVISIONING') {
        const checklist = await getPreparationChecklist(db, authz);
        if (checklist) preparation[code] = checklist;
      }
      return [code, authz.capabilities];
    } catch (error) {
      if (error && NO_DELEGATED_CAPABILITY_CODES.has(error.code)) return [code, []];
      throw error;
    }
  }));
  return Object.fromEntries(entries);
}

// Métadonnées de présentation uniquement, sur le périmètre déjà résolu.
// Aucun droit ni taux de change n'est déduit de ces devises.
async function marketCurrenciesFor(allowedMarkets, preparationCodes = []) {
  const { rows } = await db.query(
    preparationCodes.length
      ? `SELECT code, currency FROM markets WHERE (is_active = TRUE OR (lifecycle_status = 'PROVISIONING' AND code = ANY($2::text[]))) AND code = ANY($1::text[])`
      : `SELECT code, currency FROM markets WHERE is_active = TRUE AND code = ANY($1::text[])`,
    preparationCodes.length ? [allowedMarkets, preparationCodes] : [allowedMarkets]
  );
  const currencies = new Map(rows.map(row => [row.code, row.currency]));
  return Object.freeze(Object.fromEntries(allowedMarkets.map(code => {
    const currency = currencies.get(code);
    return [code, typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null];
  })));
}

async function resolveDashboardAdminContext(user) {
  if (!user || !user.id || !user.role) throw new DashboardAccessDeniedError();

  // Four operational profiles V1: Hub is a CENTRAL logistics actor, NOT a
  // subordinate of a country's market team. Never project dashboard-global
  // authority or delegated commercial capabilities onto this role.
  const centralHub = user.role === 'agent_hub';
  const globalAuthority = user.role === 'admin' || (!centralHub && user.role !== 'market_operator' && await hasDashboardGlobalAuthority(user.id));
  const allowedMarkets = globalAuthority
    ? await getAllActiveMarketCodes()
    : await getWorkspaceMarketCodes(user);

  if (!allowedMarkets.length) {
    throw new DashboardAccessDeniedError();
  }

  // UI context only. Every business API separately enforces its own role
  // and operation guard; 'hub' must never behave like 'global' in guards.
  const mode = centralHub ? 'hub' : globalAuthority ? 'global' : 'market';

  // Un admin global voit déjà tout (dashboard.global.read) : cette projection
  // ne sert qu'à décider une visibilité UI pour un opérateur scopé, donc on
  // ne la calcule (et n'interroge la DELEGATION) qu'en mode market.
  const preparation = {};
  const delegatedCapabilities = mode === 'market' && !CENTRAL_TRANSIT_ROLES.includes(user.role)
    ? await delegatedCapabilitiesByMarket(user.id, allowedMarkets, user.role === 'market_operator' ? preparation : null)
    : {};

  // Marche en preparation deja autorise pour l'operateur (getWorkspaceMarketCodes) : sa devise est projetee
  // meme sans checklist, sinon le shell V44 refuse toute la session (« Contexte marche incomplet »).
  const preparationCodes = [...new Set([...Object.keys(preparation), ...(user.role === 'market_operator' ? allowedMarkets : [])])];
  const marketCurrencies = await marketCurrenciesFor(allowedMarkets, preparationCodes);

  return Object.freeze({
    actor: Object.freeze({ id: String(user.id), role: String(user.role) }),
    access: Object.freeze({
      mode,
      allowedMarkets: Object.freeze([...allowedMarkets]),
      marketCurrencies,
      defaultMarket: mode === 'global' ? null : allowedMarkets[0],
      capabilities: Object.freeze(capabilitiesFor(mode)),
      ...(Object.keys(preparation).length ? { preparation: Object.freeze(preparation) } : {}),
      delegatedCapabilities: Object.freeze(
        Object.fromEntries(
          Object.entries(delegatedCapabilities).map(([code, caps]) => [code, Object.freeze([...caps])])
        )
      ),
    }),
  });
}

module.exports = {
  DashboardAccessDeniedError,
  getAllActiveMarketCodes,
  getScopedMarketCodes,
  getWorkspaceMarketCodes,
  capabilitiesFor,
  delegatedCapabilitiesByMarket,
  resolveDashboardAdminContext,
};
