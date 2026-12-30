/**
 * @komerce-arch
 * @role          session-capabilities-read-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated user id, persisted role
 * @outputs       session_capability_projection
 * @depends       services/action-center-agent-scope.js, middleware/require-sourcing-global-authority.js
 * @used-by       routes/market-delegation-session.js
 * @db-read       users, relais, markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, capability_registry, operator_market_scopes, sourcing_global_access_grants, dashboard_global_access_grants
 * @db-write      none
 * @db-txn        none
 * @doctrine      capability_is_the_authority_not_role, relay_id_is_server_boundary, read_only_projection, front_shows_only_what_server_allows
 * @impact-areas  authorization, back-office-shell
 * @version       2026-12
 */
'use strict';


/**
 * Règles d'accès aux destinations du back-office V43 : miroir des gardes des lectures existantes (une destination n'est offerte que si la
 * lecture qu'elle consomme l'autoriserait). Hub : routes/hub.js hubRead ; Relais : routes/relay-dashboard.js relayRead ; Caisse relais :
 * routes/cash.js requireRelaisOrAdmin ; Finance : routes/admin-finance-accounting-workspace.js requireFinanceRead ; Prix & économie : routes/admin-pricing-workspace.js requirePricingReadCapability('pricing.read'). Les autres destinations ne sont offertes qu'à l'admin central tant que leur lecture n'est pas raccordée.
 */
const DESTINATION_RULES = Object.freeze({
  pilot: { roles: ['admin'], delegated: 'dashboard.market.read', delegatedRoles: ['market_operator'] },
  commerce: { roles: ['admin'], delegated: 'dashboard.market.read', delegatedRoles: ['market_operator'] },
  action: { roles: ['admin'], delegated: 'dashboard.market.read', delegatedRoles: ['market_operator'] },
  ops: { roles: ['admin'], delegated: 'operations.read', delegatedRoles: ['market_operator'] },
  orders: { roles: ['admin'], delegated: 'dashboard.market.read', delegatedRoles: ['market_operator'] },
  clients: { roles: ['admin'], delegated: 'client.read', delegatedRoles: ['market_operator'] },
  catalog: { roles: ['admin'], delegated: 'catalog.read', delegatedRoles: ['market_operator'] },
  users: { roles: ['admin'], delegated: 'team.read', delegatedRoles: ['market_operator'] },
  stock: { roles: ['admin'], delegated: 'operations.read', delegatedRoles: ['market_operator'] },
  docs: { roles: ['admin', 'market_operator', 'finance', 'sourcing', 'agent_hub', 'agent_relais', 'agent_transitaire', 'support'] },
  // B5 : only the existing read authorities, no delegated writer or central role.
  communications: { roles: ['admin'], delegated: 'client.read', delegatedRoles: ['market_operator'] },
  markets: { roles: ['admin'], delegated: 'team.read', delegatedRoles: ['market_operator'] },
  providers: { roles: ['admin'], delegated: ['network.read', 'provider.manage'], delegatedRoles: ['market_operator'] },
  settings: { roles: ['admin'], delegated: 'market_config.read', delegatedRoles: ['market_operator'] },
  // Le relais n'a pas accès au tableau du Hub (route gardée) : ses départs et arrivées sont annoncés dans son comptoir.
  hub: { roles: ['admin', 'agent_hub', 'finance', 'sourcing', 'support'], delegated: 'operations.read', delegatedRoles: ['market_operator'] },
  relay: { roles: ['admin', 'agent_relais'], delegated: 'operations.read' },
  cash: { roles: ['admin', 'agent_relais'], delegated: 'finance.read' },
  eco: { roles: ['admin'], delegated: 'pricing.read' },
  // Vue Transitaire minimale : routes/admin-shipping-customs-workspace.js (GET /market/:code, CENTRAL_TRANSIT_ROLES : tout marché ACTIF, sans membership).
  // Responsable de marché : page Douane offerte avec hub.supervise (retenir / libérer) ou customs.clear (dédouaner) ; la lecture et les gestes restent gardés par route.
  shipping: { roles: ['agent_transitaire'], delegated: ['hub.supervise', 'customs.clear'], delegatedRoles: ['market_operator'] },
});
const CENTRAL_ONLY = Object.freeze(['shipping', 'sourcing',
  'markets', 'settings', 'communications']);
const DESTINATION_ORDER = Object.freeze(['pilot', 'commerce', 'action', 'ops', 'hub', 'shipping', 'relay', 'sourcing', 'catalog', 'stock', 'orders',
  'clients', 'eco', 'cash', 'markets', 'users', 'settings', 'providers', 'docs', 'communications']);

/** Destinations CONTEXTUELLES (hors des 20 de la navigation, atteintes par un raccourci propriétaire) : lecture seule, droits miroir de routes/purchasing.js (guard admin). */
const CONTEXTUAL_RULES = Object.freeze({ purchase: { roles: ['admin'] } });
function contextualFor({ role }) { return Object.entries(CONTEXTUAL_RULES).filter(([, r]) => r.roles.includes(role)).map(([d]) => d); }

/** Fonction pure : destinations autorisées pour (rôle persisté, marchés délégués avec capacités). */
function destinationsFor({ role, markets, sourcingWrite = false, financePosting = false, financeMarkets }) {
  if (!role || role === 'client') return [];
  const held = new Set(markets.flatMap(m => m.capabilities));
  const out = new Set();
  if (role === 'admin') CENTRAL_ONLY.forEach(d => out.add(d));
  for (const [dest, rule] of Object.entries(DESTINATION_RULES)) {
    const delegated = [rule.delegated].flat().some(capability => held.has(capability));
    if (rule.roles.includes(role) || (delegated && (!rule.delegatedRoles || rule.delegatedRoles.includes(role)))) out.add(dest);
  }
  if (role === 'sourcing' && sourcingWrite) out.add('sourcing');
  // Projection d'accès au poste Finance, pas une autorité de règlement.
  // Le writer B4 revalide rôle et grant à chaque demande.
  if (role === 'finance') {
    if (financePosting || financeMarkets?.length) out.add('cash');
    else if (Array.isArray(financeMarkets)) out.delete('cash');
  }
  return DESTINATION_ORDER.filter(d => out.has(d));
}

async function readCentralRole(db, userId) {
  const { rows } = await db.query('SELECT role, relais_id FROM users WHERE id=$1::uuid LIMIT 1', [userId]);
  return rows[0] || null;
}

// Decision proprietaire 20/12/2026 : un marche en preparation (PROVISIONING) est visible de son equipe,
// limite aux seules capacites de preparation admises par le serveur (resolveAuthorization), jamais les autres lectures
// (ex. dashboard.market.read : le pilotage d'un marche non ouvert repondait 404) ;
// aucune autre ecriture avant l'ouverture. L'autorisation reste verifiee route par route.
// Miroir exact de PREPARATION_CAPABILITIES, PREPARATION_PRICING_CAPABILITIES et PREPARATION_REFERENCE_CAPABILITIES
// (services/market-delegation-service.js) ; l'autorisation route par route reste la seule autorite.
const PREPARATION_PROJECTION = Object.freeze([
  'team.read', 'team.invite', 'team.grant', 'team.revoke',
  'network.read', 'network.create', 'network.update', 'network.suspend',
  'market_config.read',
  'pricing.read', 'pricing.decide', 'pricing.cost_component.update', 'structure.event.record', 'pricing.policy.set',
]);

async function readMembershipCapabilities(db, userId) {
  const { rows } = await db.query(
    `SELECT m.code AS market_code, mc.capability
       FROM assignment_memberships am
       JOIN market_operating_assignments a ON a.id = am.assignment_id AND a.status = 'ACTIVE'
       JOIN markets m ON m.id = a.market_id AND m.lifecycle_status IN ('ACTIVE','SUSPENDED','PROVISIONING')
       JOIN membership_capabilities mc ON mc.membership_id = am.id AND mc.revoked_at IS NULL
       JOIN assignment_capability_ceiling acc ON acc.assignment_id = a.id AND acc.capability = mc.capability AND acc.revoked_at IS NULL
       JOIN capability_registry cr ON cr.capability = acc.capability
        AND (m.lifecycle_status = 'ACTIVE' OR (m.lifecycle_status = 'SUSPENDED' AND cr.effect = 'READ')
             OR (m.lifecycle_status = 'PROVISIONING' AND cr.capability = ANY($2::text[])))
      WHERE am.user_id = $1::uuid AND am.status = 'ACTIVE'
      ORDER BY m.code, mc.capability`,
    [userId, PREPARATION_PROJECTION]
  );
  const byMarket = new Map();
  for (const r of rows) {
    if (!byMarket.has(r.market_code)) byMarket.set(r.market_code, new Set());
    byMarket.get(r.market_code).add(r.capability);
  }
  return [...byMarket].map(([market_code, caps]) => ({ market_code, capabilities: [...caps].sort() }));
}

/**
 * Projection en lecture seule de la session : rôle persisté (relu en base, jamais le jeton seul), marchés et capacités déléguées,
 * affectation relais, destinations autorisées. Aucun writer.
 */
async function getSessionCapabilities(db, { userId }) {
  const user = await readCentralRole(db, userId);
  if (!user) return null;
  let markets;
  if (user.role === 'admin') {
    // Admin central : marchés activement affectés (même lecture que /catalog/authorized-markets), sans capacité déléguée.
    const { rows: central } = await db.query(
      `SELECT m.code AS market_code FROM markets m JOIN market_operating_assignments a ON a.market_id = m.id AND a.status = 'ACTIVE'
        WHERE m.lifecycle_status IN ('ACTIVE','SUSPENDED') ORDER BY m.code`);
    markets = [...new Set(central.map(r => r.market_code))].map(market_code => ({ market_code, capabilities: [] }));
  } else if (user.role === 'agent_transitaire') {
    // Acteur de transit CENTRAL (config/central-transit-roles) : tout marché ACTIF, sans membership ni capacité déléguée (même règle que la lecture du workspace).
    const { rows: active } = await db.query(`SELECT m.code AS market_code FROM markets m WHERE m.lifecycle_status = 'ACTIVE' AND m.is_active = TRUE ORDER BY m.code`);
    markets = active.map(r => ({ market_code: r.market_code, capabilities: [] }));
  } else {
    markets = await readMembershipCapabilities(db, userId);
    // Le Hub central sans délégation est autorisé à lire le tableau Hub sur les marchés actifs.
    // Même périmètre que hub-global-board.getGlobalBoard ; aucune capacité déléguée synthétique.
    // Une affectation explicite conserve son périmètre : aucun élargissement de ses droits.
    if (user.role === 'agent_hub' && markets.length === 0) {
      const { rows: active } = await db.query('SELECT code AS market_code FROM markets WHERE is_active = TRUE ORDER BY code');
      markets = [...new Set(active.map(r => r.market_code))].map(market_code => ({ market_code, capabilities: [] }));
    }
  }
  // Miroir de requireWorkspaceReadAccess/financePostingAuthority :
  // grant dashboard global explicite, jamais déduit du rôle Finance.
  let financePosting = false, financeMarkets = [];
  if (user.role === 'finance') {
    const { rows: grants } = await db.query(
      'SELECT 1 FROM dashboard_global_access_grants WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1', [userId]);
    financePosting = grants.length > 0;
    const { rows: active } = await db.query(
      'SELECT code AS market_code FROM markets WHERE is_active = TRUE ORDER BY code');
    const activeCodes = [...new Set(active.map(r => r.market_code))];
    const byCode = new Map(markets.map(m => [m.market_code, m]));
    financeMarkets = activeCodes.filter(code => financePosting || byCode.get(code)?.capabilities.includes('finance.read'));
    if (financePosting) {
      // Préserver les capabilities déléguées ; aucun grant synthétique.
      for (const code of financeMarkets) if (!byCode.has(code)) byCode.set(code, { market_code: code, capabilities: [] });
      markets = [...byCode.values()].sort((a,b) => a.market_code.localeCompare(b.market_code));
    }
  }
  let relay = null;
  if (user.relais_id) {
    const { rows } = await db.query(
      `SELECT r.id, r.name, r.is_active, m.code AS market_code FROM relais r LEFT JOIN markets m ON m.id = r.market_id WHERE r.id=$1::uuid LIMIT 1`,
      [user.relais_id]);
    if (rows[0] && rows[0].is_active) relay = { relais_id: rows[0].id, name: rows[0].name, market_code: rows[0].market_code || null };
  }
  const role = user.role;
  const sourcingWrite = ['admin', 'sourcing'].includes(role)
    && await require('../middleware/require-sourcing-global-authority').hasSourcingGlobalAuthority(userId, db);
  const destinations = destinationsFor({ role, markets, sourcingWrite, financePosting, financeMarkets });
  if (['agent_hub', 'agent_relais', 'agent_transitaire'].includes(role)) {
    const { resolveScope } = require('./action-center-agent-scope');
    try {
      await resolveScope({ ...user, id: userId }, db);
      destinations.push('action');
    } catch (error) {
      if (error.status !== 403) throw error;
    }
  }
  return { role, central: role === 'admin', relay, markets, destinations, sourcingWrite, contextual: contextualFor({ role }), financePosting, financeMarkets };
}

module.exports = { getSessionCapabilities, destinationsFor, contextualFor, CONTEXTUAL_RULES, DESTINATION_RULES, DESTINATION_ORDER };
