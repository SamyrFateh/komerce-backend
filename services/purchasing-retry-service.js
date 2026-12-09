/**
 * @komerce-arch
 * @role          purchasing-retry-service
 * @domain        purchasing
 * @layer         service
 * @criticality   medium
 * @inputs        failed_purchase_item, clock, db
 * @outputs       retry_state, purchasing_fallback_required_alert, purchasing_order_blocked_alert
 * @depends       db, utils/alerts.js, utils/rules.js, services/suppliers/http-timeout.js, services/purchasing-trigger-service.js, utils/logger.js
 * @used-by       bootstrap/crons.js, services/purchasing-trigger-service.js
 * @db-read       purchasing_retry_state, provider_health_state, orders, order_items, international_shipments, products, suppliers
 * @db-write      purchasing_retry_state, alerts
 * @db-txn        compatible_with_caller
 * @doctrine      bounded_retry, pause_retries_when_supplier_red, no_new_purchase_path, alert_once
 * @impact-areas  purchasing
 */
'use strict';

const { classifySupplierError } = require('./suppliers/http-timeout');

// ── Politique pure (paliers, echeance, seuils) ──
const HOUR_MS = 3600000;
const MINUTE_MS = 60000;
const MAX_RETRY_WINDOW_MS = 72 * HOUR_MS;
const BLOCKED_AFTER_MS = 96 * HOUR_MS;
const STEPS_MIN = [1, 5, 15];
const HOURLY_MIN = 60;

/** Delai avant la prochaine relance, apres la `attempts`-ieme tentative echouee (1 = premier echec). */
function nextRetryDelayMs(attempts) {
  const n = Math.max(1, Number(attempts) || 1);
  return (n <= STEPS_MIN.length ? STEPS_MIN[n - 1] : HOURLY_MIN) * MINUTE_MS;
}

function toMs(value) {
  if (value === null || value === undefined || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function finiteHours(value) {
  if (value === null || value === undefined || value === '') return null;
  const h = Number(value);
  return Number.isFinite(h) && h >= 0 ? h : null;
}

/**
 * Echeance = min(premier echec + 72 h, depart prevu - delai fournisseur->Hub - marge Hub).
 * Une donnee manquante (depart, delai, marge) => plafond de 72 h seul.
 */
function computeDeadline({ firstFailedAt, plannedDepartureAt, supplierToHubHours, hubMarginHours }) {
  const first = toMs(firstFailedAt);
  if (first === null) throw new TypeError('firstFailedAt requis');
  const cap = first + MAX_RETRY_WINDOW_MS;
  const departure = toMs(plannedDepartureAt);
  const transit = finiteHours(supplierToHubHours);
  const margin = finiteHours(hubMarginHours);
  if (departure === null || transit === null || margin === null) return new Date(cap);
  return new Date(Math.min(cap, departure - (transit + margin) * HOUR_MS));
}

const policy = { MAX_RETRY_WINDOW_MS, BLOCKED_AFTER_MS, nextRetryDelayMs, computeDeadline };

const RULE_TRANSIT = 'PURCHASING_SUPPLIER_TO_HUB_DEFAULT_HOURS';
const RULE_MARGIN = 'PURCHASING_HUB_MARGIN_HOURS';
const DEFAULT_TRANSIT_HOURS = 120;
const DEFAULT_MARGIN_HOURS = 48;
const BATCH_LIMIT = 25;
// Depart prevu : expedition ouverte (hub_ready) du marche de la commande, la plus proche ; aucune => plafond 72 h.
const DEPARTURE_SQL = `(SELECT MIN(s.planned_departure_at) FROM international_shipments s
   WHERE s.market_id = o.market_id AND s.stage = 'hub_ready' AND s.planned_departure_at IS NOT NULL)`;
const TRANSIT_SQL = (productRef) => `(SELECT sup.hub_transit_hours FROM products p
   JOIN suppliers sup ON sup.id = p.procurement_supplier_id WHERE p.id = ${productRef})`;
// Pause : fournisseur rouge (sante prestataires) => pas de relance a ce passage. L'echeance ne bouge pas ;
// a l'echeance, claimStops applique le repli comme avant (aucune condition de sante sur l'arret).
const PAUSED_SUPPLIER_SQL = `NOT EXISTS (SELECT 1 FROM order_items oi
            JOIN products p ON p.id = oi.product_id
            JOIN suppliers sup ON sup.id = p.procurement_supplier_id
            JOIN provider_health_state h ON h.provider = sup.platform AND h.status = 'red'
           WHERE oi.id = purchasing_retry_state.order_item_id)`;
const LEASE_MS = 5 * 60000;

function realDeps() {
  return {
    db: require('../db'),
    createAlert: require('../utils/alerts').createAlert,
    getRuleNumber: require('../utils/rules').getRuleNumber,
    triggerPurchasing: (id) => require('./purchasing-trigger-service').triggerPurchasing(id),
    now: () => new Date(),
    log: require('../utils/logger').child({ module: 'purchasing-retry' }),
  };
}

/** Enregistre/actualise l'etat de relance d'un article en echec. `client` : db ou client transactionnel. */
async function recordFailure(client, { orderId, itemId, productId, error }, deps = {}) {
  const d = { ...realDeps(), ...deps };
  const now = d.now();
  const outcome = classifySupplierError(error);
  const { rows: [prev] } = await client.query(
    'SELECT first_failed_at, attempts, stopped_at FROM purchasing_retry_state WHERE order_item_id = $1', [itemId]);
  if (prev && prev.stopped_at) return { stopped: true };
  const { rows: [ctx] } = await client.query(`
    SELECT ${DEPARTURE_SQL} AS planned_departure_at, ${TRANSIT_SQL('$2')} AS hub_transit_hours
      FROM orders o WHERE o.id = $1`, [orderId, productId || null]);
  const supplierToHubHours = ctx?.hub_transit_hours ?? await d.getRuleNumber(RULE_TRANSIT, DEFAULT_TRANSIT_HOURS);
  const hubMarginHours = await d.getRuleNumber(RULE_MARGIN, DEFAULT_MARGIN_HOURS);
  const firstFailedAt = prev ? prev.first_failed_at : now;
  const attempts = prev ? Number(prev.attempts) + 1 : 1;
  const deadline = policy.computeDeadline({
    firstFailedAt, plannedDepartureAt: ctx?.planned_departure_at, supplierToHubHours, hubMarginHours,
  });
  const nextRetryAt = outcome === 'retry' ? new Date(now.getTime() + policy.nextRetryDelayMs(attempts)) : null;
  await client.query(`
    INSERT INTO purchasing_retry_state
      (order_item_id, order_id, first_failed_at, attempts, next_retry_at, last_outcome, last_error_class, last_error_message, deadline_at, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT (order_item_id) DO UPDATE SET
      attempts = EXCLUDED.attempts, next_retry_at = EXCLUDED.next_retry_at, last_outcome = EXCLUDED.last_outcome,
      last_error_class = EXCLUDED.last_error_class, last_error_message = EXCLUDED.last_error_message,
      deadline_at = EXCLUDED.deadline_at, updated_at = EXCLUDED.updated_at
    WHERE purchasing_retry_state.stopped_at IS NULL`,
  [itemId, orderId, firstFailedAt, attempts, nextRetryAt, outcome,
    error?.code || error?.name || null, String(error?.message || '').slice(0, 500), deadline, now]);
  return { outcome, attempts, deadline, nextRetryAt };
}

/** Vrai si l'article a deja un etat de relance (donc deja alerte au premier echec). */
async function hasRetryState(client, itemId) {
  const { rows } = await client.query('SELECT 1 FROM purchasing_retry_state WHERE order_item_id = $1', [itemId]);
  return rows.length > 0;
}

/** L'article est couvert : plus de relance a suivre. */
async function recordSuccess(client, itemId) {
  await client.query('DELETE FROM purchasing_retry_state WHERE order_item_id = $1', [itemId]);
}

async function claimStops(d, now) {
  const { rows } = await d.db.query(`
    UPDATE purchasing_retry_state SET stopped_at = $1, fallback_alerted_at = $1, next_retry_at = NULL, updated_at = $1
     WHERE stopped_at IS NULL AND (last_outcome = 'definitive' OR deadline_at <= $1)
     RETURNING order_item_id, order_id, last_outcome, last_error_class, attempts`, [now]);
  for (const r of rows) {
    await d.createAlert(d.db, {
      type: 'purchasing_fallback_required', entityType: 'order', entityId: r.order_id, severity: 'high',
      title: `Repli achat requis — commande ${r.order_id}`,
      description: `order_item_id=${r.order_item_id} issue=${r.last_outcome} classe=${r.last_error_class || 'n/a'} essais=${r.attempts}. `
        + 'Ordre : sourcing manuel Hub, puis autre fournisseur, puis admin. Aucune action automatique cote client.',
    });
  }
  return rows.length;
}

async function claimBlocked(d, now) {
  const cutoff = new Date(now.getTime() - policy.BLOCKED_AFTER_MS);
  const { rows } = await d.db.query(`
    UPDATE purchasing_retry_state SET blocked_alerted_at = $1, updated_at = $1
     WHERE blocked_alerted_at IS NULL AND first_failed_at <= $2
     RETURNING order_item_id, order_id`, [now, cutoff]);
  for (const r of rows) {
    await d.createAlert(d.db, {
      type: 'purchasing_order_blocked', entityType: 'order', entityId: r.order_id, severity: 'high',
      title: `Commande bloquee en achat depuis 96 h — ${r.order_id}`,
      description: `order_item_id=${r.order_item_id} : achat non couvert 96 h apres le premier echec.`,
    });
  }
  return rows.length;
}

/** Recalcule les echeances des articles en relance (date de depart modifiee) : n'ecrit que les lignes dont l'echeance change. */
async function refreshDeadlines(d) {
  const { rows } = await d.db.query(`
    SELECT r.order_item_id, r.first_failed_at, r.deadline_at,
           ${DEPARTURE_SQL} AS planned_departure_at, ${TRANSIT_SQL('oi.product_id')} AS hub_transit_hours
      FROM purchasing_retry_state r
      JOIN orders o ON o.id = r.order_id
      JOIN order_items oi ON oi.id = r.order_item_id
     WHERE r.stopped_at IS NULL
     ORDER BY r.updated_at LIMIT 200`);
  if (!rows.length) return 0;
  const margin = await d.getRuleNumber(RULE_MARGIN, DEFAULT_MARGIN_HOURS);
  const defaultTransit = await d.getRuleNumber(RULE_TRANSIT, DEFAULT_TRANSIT_HOURS);
  let changed = 0;
  for (const r of rows) {
    const deadline = policy.computeDeadline({
      firstFailedAt: r.first_failed_at, plannedDepartureAt: r.planned_departure_at,
      supplierToHubHours: r.hub_transit_hours ?? defaultTransit, hubMarginHours: margin,
    });
    if (deadline.getTime() === new Date(r.deadline_at).getTime()) continue;
    await d.db.query('UPDATE purchasing_retry_state SET deadline_at = $2, updated_at = $3 WHERE order_item_id = $1 AND stopped_at IS NULL',
      [r.order_item_id, deadline, d.now()]);
    changed += 1;
  }
  return changed;
}

/** Une passe du job : arrets/alertes, puis relances dues via le declencheur d'achat existant (idempotent). */
async function runDueRetries(overrides = {}) {
  const d = { ...realDeps(), ...overrides };
  const now = d.now();
  const out = { refreshed: 0, stopped: 0, blocked: 0, retried: 0, errors: 0 };
  out.refreshed = await refreshDeadlines(d);
  out.stopped = await claimStops(d, now);
  out.blocked = await claimBlocked(d, now);
  // Bail court : un autre passage ne reprend pas les memes lignes avant la fin du bail.
  const { rows } = await d.db.query(`
    UPDATE purchasing_retry_state SET next_retry_at = $2, updated_at = $1
     WHERE order_item_id IN (
       SELECT order_item_id FROM purchasing_retry_state
        WHERE stopped_at IS NULL AND last_outcome = 'retry' AND next_retry_at <= $1 AND deadline_at > $1
          AND ${PAUSED_SUPPLIER_SQL}
        ORDER BY next_retry_at LIMIT ${BATCH_LIMIT} FOR UPDATE SKIP LOCKED)
       AND stopped_at IS NULL
     RETURNING order_id, order_item_id`, [now, new Date(now.getTime() + LEASE_MS)]);
  for (const orderId of [...new Set(rows.map((r) => r.order_id))]) {
    try {
      await d.triggerPurchasing(orderId);
      out.retried += 1;
    } catch (err) {
      out.errors += 1;
      d.log.error({ err, order_id: orderId }, '[PURCHASING-RETRY] relance echouee');
      for (const r of rows.filter((x) => x.order_id === orderId)) {
        await recordFailure(d.db, { orderId, itemId: r.order_item_id, productId: null, error: err }, d).catch(() => {});
      }
    }
  }
  return out;
}

module.exports = { hasRetryState, recordFailure, recordSuccess, runDueRetries, refreshDeadlines, nextRetryDelayMs, computeDeadline, MAX_RETRY_WINDOW_MS, BLOCKED_AFTER_MS };
