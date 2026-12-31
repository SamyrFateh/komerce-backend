/**
 * @komerce-arch
 * @role          canonical-action-center-workspace-service
 * @domain        decision-signals
 * @layer         service
 * @criticality   high
 * @inputs        signal_ref, signal_filters, authenticated_actor, server_resolved_market
 * @outputs       canonical_action_center_projection, signal_lifecycle_results
 * @depends       db.js, services/signal-admin-service.js, services/signal-service.js, utils/currency.js
 * @used-by       routes/admin-action-center.js
 * @db-read       orders, products, parcels, cash_collections, supplier_execution_payments, disputes, markets, currency_parities
 * @db-write      none
 * @db-txn        none
 * @doctrine      action_center_manages_derived_signals_only, browser_business_refs_only, exact_market_scope_or_global_null
 * @impact-areas  decision-signals, admin-dashboard, orders, catalog, logistics, purchasing, market-authorization
 * @version       2026-09
 */

'use strict';

const db = require('../db');
const signalAdminService = require('./signal-admin-service');
const signalService = require('./signal-service');
const currency = require('../utils/currency');

const SIGNAL_REF_RE = /^KSG-\d{6,}$/;

// Délai de traitement par gravité, en heures (décision propriétaire du 31/12/2026). Une simple information n'a pas d'échéance.
const TREATMENT_HOURS = Object.freeze({ critical: 4, urgent: 24, warning: 72 });

/** Échéance d'une alerte active. Un report volontaire suspend le retard jusqu'à sa fin. */
function deadlineOf(signal, now = Date.now()) {
  const hours = TREATMENT_HOURS[signal.severity];
  const created = new Date(signal.created_at).getTime();
  if (!hours || !Number.isFinite(created) || !['open', 'acknowledged', 'snoozed'].includes(signal.status)) return { due_at: null, overdue: false };
  const snoozed = signal.status === 'snoozed' ? new Date(signal.snoozed_until).getTime() : NaN;
  const due = Math.max(created + hours * 3600000, Number.isFinite(snoozed) ? snoozed : 0);
  return { due_at: new Date(due).toISOString(), overdue: due < now };
}

function httpError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

function requireSignalRef(signalRef) {
  const ref = String(signalRef || '').trim().toUpperCase();
  if (!SIGNAL_REF_RE.test(ref)) {
    throw httpError(400, 'Référence signal invalide', 'action_center_signal_ref_invalid');
  }
  return ref;
}

function actionSet(status, signalType = null) {
  const manual = signalType && signalAdminService.isAutoResolved(signalType) ? [] : ['resolve'];
  if (status === 'open') return ['acknowledge', 'snooze', ...manual];
  if (status === 'acknowledged') return ['snooze', ...manual];
  if (status === 'snoozed') return manual;
  return [];
}

function countMap(rows, key) {
  return Object.fromEntries((rows || []).map(row => [row[key], Number(row.count) || 0]));
}

function requireMarket(market) {
  if (!market || !market.id || !market.code) {
    throw httpError(500, 'Contexte marché serveur manquant', 'action_center_market_context_missing');
  }
  return market;
}

async function resolveEntityBusinessRefs(signals, marketId = null) {
  const idsByType = new Map();
  for (const signal of signals) {
    if (!signal.entity_type || !signal.entity_id) continue;
    if (!idsByType.has(signal.entity_type)) idsByType.set(signal.entity_type, new Set());
    idsByType.get(signal.entity_type).add(String(signal.entity_id));
  }

  const maps = {
    order: new Map(),
    product: new Map(),
    parcel: new Map(),
    cash_collection: new Map(),
    supplier_payment: new Map(),
    dispute: new Map(),
  };

  const orderIds = [...(idsByType.get('order') || [])];
  const productIds = [...(idsByType.get('product') || [])];
  const parcelIds = [...(idsByType.get('parcel') || [])];
  const cashIds = [...(idsByType.get('cash_collection') || [])];
  const supplierPaymentIds = [...(idsByType.get('supplier_payment') || [])];
  const disputeIds = [...(idsByType.get('dispute') || [])];
  const queries = [];
  if (disputeIds.length && marketId != null) {
    queries.push(db.query(
      `SELECT d.id::text AS internal_id, o.reference AS order_reference
       FROM disputes d JOIN orders o ON o.id = d.order_id
       WHERE d.id::text = ANY($1::text[]) AND o.market_id = $2::uuid AND o.simulation_scope IS NULL`,
      [disputeIds, marketId]
    ).then(({ rows }) => rows.forEach(row => maps.dispute.set(row.internal_id, {
      type: 'dispute', ref: row.order_reference || null,
      label: row.order_reference ? `Litige · ${row.order_reference}` : 'Litige client',
      parent_order_ref: row.order_reference || null,
      href: row.order_reference ? `/admin/orders/${encodeURIComponent(row.order_reference)}` : null,
    }))));
  }

  if (orderIds.length) {
    queries.push(db.query(
      `SELECT id::text AS internal_id, reference
         FROM orders
        WHERE id::text = ANY($1::text[])
          AND ($2::uuid IS NULL OR market_id = $2::uuid)`,
      [orderIds, marketId]
    ).then(({ rows }) => rows.forEach(row => maps.order.set(row.internal_id, {
      type: 'order', ref: row.reference, label: row.reference,
      href: row.reference ? `/admin/orders/${encodeURIComponent(row.reference)}` : null,
    }))));
  }

  if (productIds.length) {
    queries.push(db.query(
      `SELECT id::text AS internal_id, product_ref, name
         FROM products
        WHERE id::text = ANY($1::text[])`,
      [productIds]
    ).then(({ rows }) => rows.forEach(row => maps.product.set(row.internal_id, {
      type: 'product', ref: row.product_ref, label: row.name || row.product_ref,
      href: row.product_ref ? `/admin/products/${encodeURIComponent(row.product_ref)}` : null,
    }))));
  }

  if (parcelIds.length) {
    queries.push(db.query(
      `SELECT p.id::text AS internal_id, p.reference AS tracking_number, o.reference AS order_reference
         FROM parcels p
         LEFT JOIN orders o ON o.id = p.order_id
        WHERE p.id::text = ANY($1::text[])
          AND ($2::uuid IS NULL OR o.market_id = $2::uuid)`,
      [parcelIds, marketId]
    ).then(({ rows }) => rows.forEach(row => maps.parcel.set(row.internal_id, {
      type: 'parcel', ref: row.tracking_number || null,
      label: row.tracking_number || 'Colis', parent_order_ref: row.order_reference || null,
      href: row.order_reference ? `/admin/orders/${encodeURIComponent(row.order_reference)}` : null,
    }))));
  }

  if (cashIds.length) {
    queries.push(db.query(
      `SELECT cc.id::text AS internal_id, o.reference AS order_reference
         FROM cash_collections cc
         LEFT JOIN orders o ON o.id = cc.order_id
        WHERE cc.id::text = ANY($1::text[])
          AND ($2::uuid IS NULL OR o.market_id = $2::uuid)`,
      [cashIds, marketId]
    ).then(({ rows }) => rows.forEach(row => maps.cash_collection.set(row.internal_id, {
      type: 'cash_collection', ref: row.order_reference || null,
      label: row.order_reference ? `Cash · ${row.order_reference}` : 'Encaissement cash',
      parent_order_ref: row.order_reference || null,
      href: row.order_reference ? `/admin/orders/${encodeURIComponent(row.order_reference)}` : null,
    }))));
  }

  if (supplierPaymentIds.length && marketId == null) {
    queries.push(db.query(
      `SELECT p.id::text AS internal_id, p.provider, p.payment_ref, p.purchase_order_id
         FROM supplier_execution_payments p
        WHERE p.id::text = ANY($1::text[])`,
      [supplierPaymentIds]
    ).then(({ rows }) => rows.forEach(row => maps.supplier_payment.set(row.internal_id, {
      type: 'supplier_payment',
      ref: row.payment_ref || null,
      label: row.payment_ref ? `${row.provider || 'Provider'} · ${row.payment_ref}` : `${row.provider || 'Provider'} · paiement fournisseur`,
      href: row.purchase_order_id ? `/admin/workspaces/purchasing?po=${encodeURIComponent(row.purchase_order_id)}` : null,
    }))));
  }

  await Promise.all(queries);
  return maps;
}

// The uncovered balance is stored in the economic base. Never recover a
// numeric amount by parsing a legacy human-readable title.
function uncoveredBase(signal) {
  const raw = signal.meta?.amount_kmf;
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

async function cashDisplay(signal, market, target) {
  const base = uncoveredBase(signal);
  const unit = market ? market.currency || null : 'KMF';
  if (base === null || !unit || !target || target.currency !== unit) return { value: null, unit, label: null };
  try {
    const value = currency.roundToMinorUnit(await currency.projectAmount(base, 'KMF', unit), target.minor_unit);
    if (!Number.isFinite(value)) throw new Error('Montant non fini');
    return { value, unit, label: currency.formatAmount(value, target) };
  } catch (_) {
    return { value: null, unit, label: null };
  }
}

function publicSignal(signal, entityMaps, canManage = true) {
  const entityMap = entityMaps[signal.entity_type];
  const entity = signal.entity_id && entityMap
    ? entityMap.get(String(signal.entity_id)) || { type: signal.entity_type, ref: null, label: signal.entity_type, href: null }
    : (signal.entity_type ? { type: signal.entity_type, ref: null, label: signal.entity_type, href: null } : null);

  const ownerRole = signal.owner_role || null;
  const recommendation = signal.recommendation || null;
  const workHref = entity && entity.href ? entity.href : null;

  return {
    signal_ref: signal.signal_ref,
    family: signalAdminService.familyForType(signal.signal_type),
    signal_type: signal.signal_type,
    severity: signal.severity,
    title: signal.signal_type === 'cash_expiring' ? 'Cash non couvert' : signal.title,
    ...(signal.signal_type === 'cash_expiring' ? { amount: { value: uncoveredBase(signal), unit: 'KMF' } } : {}),
    summary: signal.summary || null,
    recommendation,
    confidence: signal.confidence || null,
    owner_role: ownerRole,
    status: signal.status,
    snoozed_until: signal.status === 'snoozed' ? signal.snoozed_until || null : null,
    source_module: signal.source_module || null,
    created_at: signal.created_at,
    ...deadlineOf(signal),
    updated_at: signal.updated_at,
    expires_at: signal.expires_at || null,
    auto_resolves: signalAdminService.isAutoResolved(signal.signal_type),
    exception_evidence: Object.freeze({
      source: signal.source_module || null,
      observed_at: signal.updated_at || signal.created_at || null,
      closure: signalAdminService.isAutoResolved(signal.signal_type) ? 'source_reconciliation' : 'manual_control',
      proof_status: 'not_established',
    }),
    // Une action n'est proposée que si l'appelant peut l'exécuter (decision_signal.manage) : la garde serveur
    // refuse déjà le reste, mais l'écran ne doit pas offrir un bouton voué au 403.
    actions: canManage ? actionSet(signal.status, signal.signal_type) : [],
    work_item: Object.freeze({
      owner_role: ownerRole,
      instruction: recommendation,
      href: workHref,
      actionable: Boolean(ownerRole && recommendation && workHref),
    }),
    entity,
  };
}

function workQueues(signals) {
  const counts = new Map();
  for (const signal of signals || []) {
    const owner = signal.owner_role || 'unassigned';
    counts.set(owner, (counts.get(owner) || 0) + 1);
  }
  return Object.freeze([...counts.entries()]
    .map(([owner_role, count]) => Object.freeze({ owner_role, count }))
    .sort((a, b) => b.count - a.count || a.owner_role.localeCompare(b.owner_role)));
}

function summaryFromStats(stats) {
  const bySeverity = countMap(stats.bySeverity, 'severity');
  const byFamily = countMap(stats.byFamily, 'family');
  return {
    total_active: stats.total,
    urgent: (bySeverity.urgent || 0) + (bySeverity.critical || 0),
    warning: bySeverity.warning || 0,
    info: bySeverity.info || 0,
    ops: byFamily.ops || 0,
    economic: byFamily.eco || 0,
    sourcing: byFamily.sourcing || 0,
    disputes: byFamily.disputes || 0,
  };
}

async function buildScopedWorkspace({ market = null, filters = {}, canManage = true } = {}) {
  const marketId = market ? requireMarket(market).id : null;
  const status = filters.status;
  if (status !== undefined && !['open', 'acknowledged', 'snoozed', 'resolved'].includes(status)) {
    throw httpError(400, 'État de signal invalide', 'action_center_invalid_status');
  }
  const scopedFilters = {
    ...(status === undefined ? {} : { status }),
    severity: filters.severity,
    signal_type: filters.signal_type,
    owner_role: filters.owner_role,
    family: filters.family,
    limit: filters.limit || 100,
    offset: filters.offset || 0,
    market_id: marketId,
  };
  const [list, stats] = await Promise.all([
    signalAdminService.listSignals(scopedFilters),
    signalAdminService.getStats({ market_id: marketId }),
  ]);
  const entityMaps = await resolveEntityBusinessRefs(list.signals, marketId);
  const hasCash = list.signals.some(signal => signal.signal_type === 'cash_expiring');
  let target = market ? null : { currency: 'KMF', minor_unit: 0 };
  if (hasCash && market) {
    try {
      const resolved = await currency.getMarketCurrency(marketId);
      if (resolved.currency === market.currency && Number.isInteger(resolved.minor_unit) && resolved.minor_unit >= 0) target = resolved;
    } catch (_) { /* Preserve the alert; the amount remains explicitly unavailable. */ }
  }
  const signals = await Promise.all(list.signals.map(async signal => {
    const projected = publicSignal(signal, entityMaps, canManage);
    if (signal.signal_type === 'cash_expiring') projected.amount_display = await cashDisplay(signal, market, target);
    return projected;
  }));

  return {
    scope: market ? {
      mode: 'market_decision_signals',
      label: `Centre d’actions · ${market.name || market.code}`,
      market_dimension: 'canonical',
      market: {
        code: market.code,
        name: market.name || market.code,
        currency: market.currency || null,
      },
      market_note: 'Seuls les signaux rattachés à ce Market ID canonique sont visibles et actionnables.',
    } : {
      mode: 'global_decision_signals',
      label: 'Centre d’actions central Komerce',
      market_dimension: 'canonical',
      market: null,
      market_note: 'Vue centrale limitée aux signaux globaux ; les signaux pays restent isolés dans leur Market ID.',
    },
    summary: summaryFromStats(stats),
    work_queues: workQueues(list.signals),
    work_queues_basis: 'visible_page',
    signals,
    pagination: { total: list.total, limit: list.limit, offset: list.offset },
  };
}

async function buildWorkspace(filters = {}, { canManage = true } = {}) {
  return buildScopedWorkspace({ filters, canManage });
}

async function buildMarketWorkspace(market, filters = {}, { canManage = true } = {}) {
  return buildScopedWorkspace({ market: requireMarket(market), filters, canManage });
}

async function generateSignals(types) {
  if (types != null && !Array.isArray(types)) {
    throw httpError(400, 'types doit être un tableau', 'action_center_generate_types_invalid');
  }
  return signalService.generateSignals(types || null);
}

async function acknowledge(signalRef, marketId = null) {
  const ref = requireSignalRef(signalRef);
  const result = await signalAdminService.acknowledgeByRef(ref, marketId);
  if (!result) throw httpError(404, 'Signal introuvable ou déjà acquitté', 'action_center_signal_not_open');
  return { signal_ref: result.signal_ref, status: result.status };
}

async function snooze(signalRef, hours, marketId = null) {
  const ref = requireSignalRef(signalRef);
  const result = await signalAdminService.snoozeByRef(ref, hours, marketId);
  if (!result) throw httpError(404, 'Signal introuvable ou non actif', 'action_center_signal_not_active');
  return { signal_ref: result.signal_ref, status: result.status, snoozed_until: result.snoozed_until };
}

function requireResolutionNote(note) {
  if (!signalAdminService.normalizeResolutionNote(note)) {
    throw httpError(400, 'Une note de résolution (3 à 500 caractères) est obligatoire', 'action_center_resolution_note_required');
  }
}

async function resolve(signalRef, user, marketId = null, note = null) {
  const ref = requireSignalRef(signalRef);
  requireResolutionNote(note);
  const result = await signalAdminService.resolveByRef(ref, user && user.id, marketId, undefined, note);
  if (!result) throw httpError(404, 'Signal introuvable, non actif ou fermé automatiquement', 'action_center_signal_not_active');
  return { signal_ref: result.signal_ref, status: result.status, resolved_at: result.resolved_at };
}

module.exports = {
  buildWorkspace,
  buildMarketWorkspace,
  buildScopedWorkspace,
  generateSignals,
  acknowledge,
  snooze,
  resolve,
  publicSignal,
  deadlineOf,
  workQueues,
  actionSet,
  requireSignalRef,
  requireResolutionNote,
};
