/**
 * @komerce-arch
 * @role          dashboard-metrics-helpers
 * @domain        dashboard
 * @layer         service
 * @criticality   high
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       services/cost-allocation/cost-types.js
 * @used-by       control-tower.js, costing.js, logistics.js, services/dashboard-commerce.js, services/dashboard-finance-canonical.js, services/dashboard-metrics/control-tower.js, services/dashboard-metrics/costing.js, services/dashboard-metrics/index.js, services/dashboard-metrics/logistics.js, services/dashboard-operations.js, services/dashboard-orders.js, services/dashboard-pilotage-market.js, services/dashboard-rct1-orders.js, services/logistics-control-chain-projection.js
 * @used-by-note  workspaces.js (services/dashboard-metrics/*)
 * @db-read       cash_collections, orders, parcels
 * @db-write      (none)
 * @db-txn        @none
 * @doctrine      pricing_market_viability_cost_scope
 * @impact-areas  dashboard, admin-dashboard, pricing
 * @version       2026-09
 */

/**
 * KOMERCE — Dashboard Metrics — Helpers & constantes (Lot C3 / LOT 2C MarketScope)
 * ════════════════════════════════════════════════════════════════════════
 *
 * Les filtres de requête historiques restent inchangés. `market_id` est une
 * extension INTERNE : il n'est jamais lu depuis req.query par les routes
 * dashboard. Il est injecté uniquement après résolution + autorisation
 * serveur du marché ciblé.
 *
 * IMPORTANT : les natures de coûts ne sont pas redéfinies ici. Le dashboard
 * consomme la classification canonique du moteur économique : `hub` est N1
 * variable et `risk_provision` est N2 variable ; seul `fixed_overhead` reste
 * une structure legacy au niveau des allocations commande.
 *
 * Le dashboard conserve temporairement `payment` dans un bucket séparé pour
 * compatibilité de ses requêtes historiques. Cela ne change pas sa nature :
 * `payment` reste N2 variable dans la source canonique cost-types.js.
 */

'use strict';

const { VARIABLE_COST_TYPES } = require('../cost-allocation/cost-types');

const ACTIVE_ORDER_STATUSES = Object.freeze([
  'confirmed', 'ordered', 'preparation', 'shipped', 'in_transit', 'available',
]);

// Seuils de retard NOMMÉS — une seule source pour tous les dashboards. Chaque libellé affiché
// porte son seuil ; un « retard » sans seuil n'a pas de sens stable (audit BACKOFFICE_CANONICAL_GAP, DASH-03).
//   - shipped_late_days : colis expédié sans arrivée au relais (Pilotage, Opérations)
//   - pickup_late_hours : commande disponible au relais non retirée (Commandes)
//   - payment_pending_hours : paiement en attente « ancien » (Commandes)
//   - stale_hours : commande sans mouvement (Commandes)
const LATE_THRESHOLDS = Object.freeze({
  shipped_late_days: 14,
  pickup_late_hours: 72,
  payment_pending_hours: 72,
  stale_hours: 72,
});

const VALID_PAID_STATUSES = Object.freeze(['paid']);

const TRANSIT_PARCEL_STATUSES = Object.freeze([
  'shipped', 'in_transit', 'arrived',
]);

const EXCLUDED_FROM_REVENUE = Object.freeze(['cancelled', 'refunded']);

// Compatibilité dashboard : payment reste séparé dans les requêtes legacy,
// mais la source économique canonique le classe bien dans N2 variable.
const EXPECTED_VARIABLE_COSTS = Object.freeze(
  VARIABLE_COST_TYPES.filter((type) => type !== 'payment')
);
// D1 : les charges de structure (fixed_overhead, forfait Hub) ne sont JAMAIS exigées
// par commande — elles relèvent de la période. Voir cost-allocation/cost-expectation.js
// pour les coûts applicables et attendus selon le stade.
const EXPECTED_FIXED_COSTS = Object.freeze([]);
const EXPECTED_PAYMENT_COSTS = Object.freeze(['payment']);
const EXPECTED_ALL_COSTS = Object.freeze([
  ...EXPECTED_VARIABLE_COSTS,
  ...EXPECTED_FIXED_COSTS,
  ...EXPECTED_PAYMENT_COSTS,
]);

// ═══════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════

function buildFiltersClause(filters = {}, orderAlias = 'o') {
  const where = ['1=1'];
  const params = [];
  let i = 1;

  if (filters.from) {
    where.push(`${orderAlias}.created_at >= $${i++}`);
    params.push(filters.from);
  }
  if (filters.to) {
    where.push(`${orderAlias}.created_at <= $${i++}`);
    params.push(filters.to);
  }
  if (filters.island) {
    where.push(`${orderAlias}.destination_island = $${i++}`);
    params.push(filters.island);
  }
  if (filters.relais_id) {
    where.push(`${orderAlias}.relais_id = $${i++}`);
    params.push(filters.relais_id);
  }
  if (filters.status) {
    where.push(`${orderAlias}.status::text = $${i++}`);
    params.push(filters.status);
  }
  if (filters.payment_status) {
    where.push(`${orderAlias}.payment_status::text = $${i++}`);
    params.push(filters.payment_status);
  }

  if (filters.market_id) {
    where.push(`${orderAlias}.market_id = $${i++}`);
    params.push(filters.market_id);
  }

  // L3 — un seul moteur, sélection explicite : par défaut l'activité RÉELLE seule ; un périmètre de
  // recette (faits simulés) n'est inclus que s'il est demandé, et alors seul.
  if (filters.simulation_scope) {
    where.push(`${orderAlias}.simulation_scope = $${i++}`);
    params.push(filters.simulation_scope);
  } else {
    where.push(`${orderAlias}.simulation_scope IS NULL`);
  }

  const whereSql = where.join(' AND ');
  return { where: assertParameterizedWhereClause(whereSql), params, nextParamIndex: i };
}

function assertParameterizedWhereClause(where) {
  const clause = String(where || '');
  const safePart = /^(?:1=1|[A-Za-z_][A-Za-z0-9_]*\.(?:created_at|destination_island|relais_id|status::text|payment_status::text|market_id|simulation_scope)\s*(?:=|>=|<=)\s*\$\d+|[A-Za-z_][A-Za-z0-9_]*\.simulation_scope IS NULL)$/;
  const parts = clause.split(' AND ');
  if (!parts.length || parts.some((part) => !safePart.test(part))) {
    throw new Error('Unsafe dashboard WHERE clause');
  }
  return clause;
}

function buildSignalMarketClause(filters = {}, signalAlias = 's', startParamIndex = 1) {
  if (!filters.market_id) {
    return { where: '1=1', params: [], nextParamIndex: startParamIndex };
  }

  const marketParam = `$${startParamIndex}`;
  const where = `(
    (${signalAlias}.entity_type = 'order' AND EXISTS (
      SELECT 1 FROM orders scope_o
      WHERE scope_o.id::text = ${signalAlias}.entity_id::text
        AND scope_o.market_id = ${marketParam}
    ))
    OR (${signalAlias}.entity_type = 'parcel' AND EXISTS (
      SELECT 1
      FROM parcels scope_p
      JOIN orders scope_o ON scope_o.id = scope_p.order_id
      WHERE scope_p.id::text = ${signalAlias}.entity_id::text
        AND scope_o.market_id = ${marketParam}
    ))
    OR (${signalAlias}.entity_type = 'cash_collection' AND EXISTS (
      SELECT 1
      FROM cash_collections scope_c
      JOIN orders scope_o ON scope_o.id = scope_c.order_id
      WHERE scope_c.id::text = ${signalAlias}.entity_id::text
        AND scope_o.market_id = ${marketParam}
    ))
  )`;

  return {
    where,
    params: [filters.market_id],
    nextParamIndex: startParamIndex + 1,
  };
}

function buildPreviousPeriod(filters) {
  if (!filters.from || !filters.to) return null;

  const from = new Date(filters.from);
  const to = new Date(filters.to);
  if (isNaN(from) || isNaN(to)) return null;

  const durationMs = to.getTime() - from.getTime();
  if (durationMs <= 0) return null;

  return {
    ...filters,
    from: new Date(from.getTime() - durationMs).toISOString(),
    to: new Date(from.getTime()).toISOString(),
  };
}

function computeDelta(currentValue, previousValue, vsPeriodLabel) {
  if (previousValue == null || previousValue === 0) {
    return {
      value: null,
      unit: '%',
      direction: 'flat',
      vs_period: vsPeriodLabel,
      is_comparable: false,
    };
  }
  const diff = currentValue - previousValue;
  const pct = (diff / Math.abs(previousValue)) * 100;
  return {
    value: Number(pct.toFixed(2)),
    unit: '%',
    direction: pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat'),
    vs_period: vsPeriodLabel,
    is_comparable: true,
  };
}

function _round(n) { return n != null && !isNaN(n) ? Math.round(Number(n)) : null; }

function makeKpi(key, label, value, unit, options = {}) {
  return {
    key,
    label,
    value,
    unit,
    delta: options.delta || null,
    data_quality: {
      completeness: options.completeness || 'complete',
      items_total: options.itemsTotal != null ? options.itemsTotal : null,
      items_with_data: options.itemsWithData != null ? options.itemsWithData : null,
      warning: options.warning || null,
      ...(options.extra || {}),
    },
    drill_to: options.drillTo || null,
  };
}

module.exports = {
  buildFiltersClause,
  assertParameterizedWhereClause,
  buildSignalMarketClause,
  buildPreviousPeriod,
  computeDelta,
  makeKpi,
  ACTIVE_ORDER_STATUSES,
  LATE_THRESHOLDS,
  VALID_PAID_STATUSES,
  TRANSIT_PARCEL_STATUSES,
  EXCLUDED_FROM_REVENUE,
  EXPECTED_VARIABLE_COSTS,
  EXPECTED_FIXED_COSTS,
  EXPECTED_PAYMENT_COSTS,
  EXPECTED_ALL_COSTS,
};
