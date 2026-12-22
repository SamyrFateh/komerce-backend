/**
 * @komerce-arch
 * @role          hub-operations
 * @domain        logistics
 * @layer         service
 * @criticality   critical
 * @inputs        runtime_context, operator_command_payload
 * @outputs       physical_unit_result, custody_side_effects
 * @depends       db, services/hub-physical-identity.js, services/hub-reference.js, services/purchasing-completion-service.js
 * @used-by       routes/hub.js, routes/scans.js
 * @db-read       business_rules, hub_custody_events, hub_physical_units, parcel_items, parcels, products, scan_events
 * @db-write      products, scan_events
 * @db-write-via:hub-physical-identity hub_purchase_allocations, hub_physical_units, hub_physical_unit_placements, hub_custody_events, incidents, outbox_events
 * @db-txn        operator_command_atomic
 * @doctrine      HUB-001 Physical Identity, Allocation & Custody; HUB-002 Operator Execution Cutover; DOCTRINE_DENSITE_VALEUR
 * @impact-areas  logistics, purchasing, incident-management
 * @version       2026-10
 */

'use strict';

const db = require('../db');
const {
  HubPhysicalError,
  createPhysicalUnit,
  receiveSupplierPackage: receiveSupplierPackageCore,
  receiveSupplierPackageArrival,
  reconcileSupplierPackageContents,
  revalidateQuarantinedInbound,
  transitionPhysicalUnit,
  moveAllocationQuantity,
  recordPhysicalUnitOutcome,
} = require('./hub-physical-identity');

const { parseInboundTag, generatePhysicalReference } = require('./hub-reference');
const { findPriorReception, replayResponse } = require('./hub-receive-idempotency');
const { completeOrdersAfterHubReceipt, completeOrdersForPhysicalUnit } = require('./purchasing-completion-service');

const REPACK_MIN_GAIN_FALLBACK_CM3 = 2000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATOR_CONTAINER_TYPES = new Set(['HANDLING_UNIT', 'MARKET_PARCEL']);
const OPERATOR_MOVES = new Set(['SPLIT', 'MERGE', 'REPACK']);
const NEXT_OPERATOR_STATE = Object.freeze({
  RECEIVED: 'IDENTIFIED',
  IDENTIFIED: 'QUALITY_CHECKED',
  QUALITY_CHECKED: 'LOCATED',
  LOCATED: 'ALLOCATED',
  ALLOCATED: 'PICKED',
  PICKED: 'PACKED',
  PACKED: 'DISPATCHED',
});

function badRequest(message, code = 'HUB_OPERATOR_BAD_REQUEST') {
  const error = new Error(message);
  error.code = code;
  error.status = 400;
  return error;
}

function requireUuid(value, name) {
  if (!value || !UUID_RE.test(String(value))) {
    throw badRequest(`${name} doit être un UUID valide`, 'HUB_OPERATOR_UUID_INVALID');
  }
  return String(value);
}

function requireText(value, name, max = 200) {
  const text = String(value || '').trim();
  if (!text || text.length > max) throw badRequest(`${name} est requis`, 'HUB_OPERATOR_TEXT_INVALID');
  return text;
}

function hubErrorResponse(error) {
  const code = error && error.code;
  if (error && error.status === 400) {
    return { status: 400, body: { error: error.message, code } };
  }
  if (code === '23514' && /^HUB_ORDER_BAG_[A-Z_]+/.test(String(error.message || ''))) {
    const businessCode = String(error.message).match(/^HUB_ORDER_BAG_[A-Z_]+/)[0];
    return { status: 409, body: { error: 'Opération impossible : sac client non conforme', code: businessCode } };
  }
  if (code === '22P02' || String(code || '').startsWith('HUB_OPERATOR_')) {
    return { status: 400, body: { error: error.message, code } };
  }
  if (code === 'HUB_PHYSICAL_UNIT_NOT_FOUND' || code === 'INCIDENT_NOT_FOUND') {
    return { status: 404, body: { error: error.message, code } };
  }
  if (error instanceof HubPhysicalError || String(code || '').startsWith('HUB_')) {
    return { status: 409, body: { error: error.message, code } };
  }
  throw error;
}

async function withOperatorTransaction(work) {
  return db.withTransaction(async (client) => work(client));
}

async function loadPhysicalUnit(client, unitId) {
  const { rows: [unit] } = await client.query(
    'SELECT * FROM hub_physical_units WHERE id = $1 FOR UPDATE',
    [unitId]
  );
  if (!unit) {
    const error = new HubPhysicalError('HUB_PHYSICAL_UNIT_NOT_FOUND', 'Unité physique introuvable');
    throw error;
  }
  return unit;
}

async function transitionOperatorUnit(client, { unitId, toState, actorId, locationRef = null, details = {} }) {
  const unit = await loadPhysicalUnit(client, unitId);
  const expected = NEXT_OPERATOR_STATE[unit.state];
  if (!expected || expected !== toState) {
    throw new HubPhysicalError(
      'HUB_OPERATOR_TRANSITION_FORBIDDEN',
      `Transition opérateur interdite : ${unit.state} → ${toState}`
    );
  }
  if (['PACKED', 'DISPATCHED'].includes(toState) && unit.unit_type !== 'MARKET_PARCEL' &&
      !(toState === 'PACKED' && unit.unit_type === 'HANDLING_UNIT' && unit.order_id)) {
    throw new HubPhysicalError(
      'HUB_OPERATOR_OUTBOUND_TYPE_REQUIRED',
      `${toState} exige une unité MARKET_PARCEL`
    );
  }
  return transitionPhysicalUnit(client, {
    unitId,
    toState,
    actorId,
    locationRef,
    details,
  });
}

/**
 * L'ancien scan parcel_ref → safeSyncScanToParcels(order_id) est fermé.
 * La réception fournisseur canonique passe par receiveSupplierPackageCommand().
 */
/** Rejeu d'une réception (HB-01) : même réponse, mais la complétude des commandes de l'unité est recalculée. */
async function replayAndComplete(prior, contents, userId) {
  const response = replayResponse(prior, contents);
  if (response.status === 200 && !response.body.quarantined) {
    await completeOrdersForPhysicalUnit(prior.unit.id, { actor: { id: userId || null } });
  }
  return response;
}

async function receiveParcel() {
  return {
    status: 410,
    body: {
      error: 'Flux Hub legacy désactivé : utiliser POST /api/scans/hub/receive avec le manifeste Purchase Order exact.',
      code: 'HUB_LEGACY_PARCEL_SCAN_DISABLED',
    },
  };
}

async function receiveSupplierPackageCommand(payload, userId, { taskSession } = {}) {
  try {
    const contents = payload && payload.contents;
    const inboundTag = payload && payload.komerce_inbound_tag
      ? String(payload.komerce_inbound_tag).trim().toUpperCase()
      : null;
    const parsedPurchaseOrderId = inboundTag ? parseInboundTag(inboundTag) : null;

    if (inboundTag && !parsedPurchaseOrderId) {
      throw badRequest('komerce_inbound_tag invalide', 'HUB_INBOUND_TAG_INVALID');
    }

    const externalRef = payload && (payload.tracking_ref || payload.external_ref)
      ? String(payload.tracking_ref || payload.external_ref).trim()
      : null;
    const locationRef = payload && payload.location_ref ? String(payload.location_ref).trim() : null;

    if (!Array.isArray(contents) || contents.length === 0) {
      const reference = payload && payload.reference
        ? requireText(payload.reference, 'reference', 200)
        : generatePhysicalReference('SUPPLIER_PACKAGE');

      const result = await withOperatorTransaction(async (client) => {
        await require('./hub-task-leases').assertPoLeases(client,{kind:'receipt',keys:parsedPurchaseOrderId?[parsedPurchaseOrderId]:[],actorId:userId,token:taskSession});
        return receiveSupplierPackageArrival(client, {
        reference,
        externalRef,
        actorId: userId || null,
        locationRef,
        expectedPurchaseOrderId: parsedPurchaseOrderId,
        inboundTag,
        });
      });

      return {
        status: 201,
        body: {
          ...result,
          reconciliation_mode: parsedPurchaseOrderId ? 'PRE_RECONCILED_TAG' : 'UNRECONCILED',
        },
      };
    }

    const reference = payload && payload.reference
      ? requireText(payload.reference, 'reference', 200)
      : generatePhysicalReference('SUPPLIER_PACKAGE');
    const normalizedContents = contents.map((item) => ({
      purchase_order_id: requireUuid(item && item.purchase_order_id, 'purchase_order_id'),
      // Obligatoire côté service pour une PO regroupée (réception par ligne), ignoré sinon.
      ...(item && item.product_sku_id ? { product_sku_id: requireUuid(item.product_sku_id, 'product_sku_id') } : {}),
      quantity: Number(item && item.quantity),
      ...(item && item.evidence_code ? { evidence_code: requireText(item.evidence_code, 'evidence_code', 128) } : {}),
      ...(item && item.evidence_method === 'MANUAL'
        ? { evidence_method: 'MANUAL', evidence_ref: requireText(item.evidence_ref, 'evidence_ref', 500) } : {}),
    }));
    if (normalizedContents.some((item) => !Number.isInteger(item.quantity) || item.quantity <= 0)) {
      throw badRequest('quantity doit être un entier strictement positif');
    }

    // Idempotence : une référence fournie identifie la saisie (même contenu = déjà traité, sinon conflit).
    const explicitReference = Boolean(payload && payload.reference);
    if (explicitReference) {
      const prior = await findPriorReception(reference);
      if (prior) return replayAndComplete(prior, normalizedContents, userId);
    }

    let result;
    try {
      result = await withOperatorTransaction(async (client) => {
        await require('./hub-task-leases').assertPoLeases(client,{kind:'receipt',keys:normalizedContents.map(item=>item.purchase_order_id),actorId:userId,token:taskSession});
        return receiveSupplierPackageCore(client, {
        reference,
        externalRef,
        actorId: userId || null,
        locationRef,
        contents: normalizedContents,
        });
      });
    } catch (error) {
      // Course : deux envois simultanés de la même référence — le second relit l'état au lieu d'échouer en 500.
      if (explicitReference && error && error.code === '23505') {
        const prior = await findPriorReception(reference);
        if (prior) return replayAndComplete(prior, normalizedContents, userId);
      }
      throw error;
    }

    // PR 7 : après COMMIT, la complétude d'achat des commandes touchées par des lignes regroupées (jamais bloquante).
    if (!result.quarantined) await completeOrdersAfterHubReceipt(result.allocations, { actor: { id: userId || null } });

    return {
      status: result.quarantined ? 202 : 201,
      body: result,
    };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function reconcileSupplierPackageCommand(payload, userId, { taskSession } = {}) {
  try {
    const unitId = requireUuid(payload && payload.unit_id, 'unit_id');
    const contents = payload && payload.contents;
    if (!Array.isArray(contents) || contents.length === 0) {
      throw badRequest('contents doit contenir au moins une ligne réellement constatée au déballage');
    }
    const normalizedContents = contents.map((item) => ({
      purchase_order_id: requireUuid(item && item.purchase_order_id, 'purchase_order_id'),
      // Obligatoire côté service pour une PO regroupée (réception par ligne), ignoré sinon.
      ...(item && item.product_sku_id ? { product_sku_id: requireUuid(item.product_sku_id, 'product_sku_id') } : {}),
      quantity: Number(item && item.quantity),
      ...(item && item.evidence_code ? { evidence_code: requireText(item.evidence_code, 'evidence_code', 128) } : {}),
      ...(item && item.evidence_method === 'MANUAL'
        ? { evidence_method: 'MANUAL', evidence_ref: requireText(item.evidence_ref, 'evidence_ref', 500) } : {}),
    }));
    if (normalizedContents.some((item) => !Number.isInteger(item.quantity) || item.quantity <= 0)) {
      throw badRequest('quantity doit être un entier strictement positif');
    }

    const result = await withOperatorTransaction(async (client) => {
      await require('./hub-task-leases').assertPoLeases(client,{kind:'receipt',keys:normalizedContents.map(item=>item.purchase_order_id),actorId:userId,token:taskSession});
      return reconcileSupplierPackageContents(client, {
        unitId,
        contents: normalizedContents,
        actorId: userId || null,
        locationRef: payload.location_ref ? String(payload.location_ref).trim() : null,
      });
    });
    if (!result.quarantined) await completeOrdersAfterHubReceipt(result.allocations, { actor: { id: userId || null } });
    return { status: result.quarantined ? 202 : 200, body: result };
  } catch (error) {
    return hubErrorResponse(error);
  }
}


// A2 (#3900) : idempotence par clé d'opération. La clé (en-tête Idempotency-Key, portée par marché) est
// inscrite dans l'événement de garde de création (append-only) ; un verrou transactionnel sérialise les
// rejeux simultanés. Même clé + même contenu = même unité (200, replayed) ; même clé + contenu
// différent = 409 HUB_IDEMPOTENCY_KEY_REUSED. Sans clé : comportement historique inchangé.
async function findUnitByIdempotency(client, scope, fingerprint) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`hub-unit-create:${scope}`]);
  const { rows: [found] } = await client.query(
    `SELECT u.*, e.details->>'request_fingerprint' AS request_fingerprint
       FROM hub_custody_events e JOIN hub_physical_units u ON u.id = e.physical_unit_id
      WHERE e.event_type = 'STATE_TRANSITION' AND e.from_state IS NULL
        AND e.details->>'idempotency_scope' = $1
      ORDER BY e.created_at ASC LIMIT 1`,
    [scope]
  );
  if (!found) return null;
  if (found.request_fingerprint !== fingerprint) {
    const error = new HubPhysicalError('HUB_IDEMPOTENCY_KEY_REUSED', "Cette clé d'opération a déjà servi pour un contenu différent");
    throw error;
  }
  const { request_fingerprint: _omit, ...unit } = found;
  return unit;
}

async function createOperatorUnitCommand(payload, userId, options = {}) {
  try {
    const unitType = String(payload && payload.unit_type || '').trim().toUpperCase();
    if (!OPERATOR_CONTAINER_TYPES.has(unitType)) {
      throw badRequest('unit_type doit être HANDLING_UNIT ou MARKET_PARCEL');
    }
    const reference = payload && payload.reference
      ? requireText(payload.reference, 'reference', 200)
      : generatePhysicalReference(unitType);
    const orderId = payload && payload.order_id ? requireUuid(payload.order_id, 'order_id') : null;
    const bagPlan = payload && payload.bag_plan ? payload.bag_plan : null;
    // No new customer bag, even through a stale HTTP client or direct service call.
    // Keep legacy physical history readable; new customer flows use MARKET_PARCEL (COMBOX).
    if (orderId || bagPlan) {
      return { status: 410, body: {
        code: 'HUB_CUSTOMER_BAG_RETIRED',
        error: 'Plus de sacs clients numériques : préparer les articles directement en COMBOX.',
      } };
    }
    if (bagPlan && (!orderId || !Array.isArray(bagPlan) || bagPlan.length < 1 || bagPlan.length > 100 ||
      bagPlan.some(item => !item || !/^[0-9a-f-]{36}$/i.test(item.order_item_id) ||
        !Number.isInteger(Number(item.quantity)) || Number(item.quantity) <= 0))) {
      throw badRequest('Plan de sac invalide', 'HUB_ORDER_BAG_PLAN_INVALID');
    }
    if (orderId && unitType !== 'HANDLING_UNIT') throw badRequest('Un sac client exige HANDLING_UNIT', 'HUB_ORDER_BAG_REQUIRES_HANDLING_UNIT');
    const workshop = unitType === 'MARKET_PARCEL' ? options.workshop : null;
    // The market comes exclusively from trusted server options, never the request payload.
    const marketId = unitType === 'MARKET_PARCEL' && (options.marketId != null || workshop)
      ? requireUuid(options.marketId ?? workshop.market_id, 'marketId').toLowerCase() : null;
    if (marketId && workshop && String(workshop.market_id).toLowerCase() !== marketId) {
      throw badRequest('Atelier hors du marché autorisé', 'HUB_BOX_MARKET_MISMATCH');
    }
    if (marketId && options.idempotencyScope != null && String(options.idempotencyScope).toLowerCase() !== marketId) {
      throw badRequest('Scope de création hors du marché autorisé', 'HUB_BOX_MARKET_MISMATCH');
    }
    let idempotency = null;
    if (options.idempotencyKey !== undefined) {
      const key = String(options.idempotencyKey == null ? '' : options.idempotencyKey).trim();
      if (!key || key.length > 200) {
        throw badRequest('Idempotency-Key requise (1 à 200 caractères)', 'HUB_OPERATOR_IDEMPOTENCY_KEY_REQUIRED');
      }
      const scope = `${String(options.idempotencyScope || marketId || 'global')}:${unitType}:${key}`;
      // Le contenu demandé (hors référence générée) : une référence absente reste « absente ».
      const fingerprint = require('crypto').createHash('sha256').update(JSON.stringify({
        unit_type: unitType, reference: payload.reference ? reference : null, order_id: orderId, bag_plan: bagPlan,
        ...(workshop ? { workshop } : {}),
        external_ref: payload.external_ref ? String(payload.external_ref).trim() : null,
        location_ref: payload.location_ref ? String(payload.location_ref).trim() : null,
      })).digest('hex');
      idempotency = { scope, fingerprint };
    }
    const outcome = await withOperatorTransaction(async (client) => {
      if (idempotency) {
        const previous = await findUnitByIdempotency(client, idempotency.scope, idempotency.fingerprint);
        if (previous) {
          if (marketId && String(previous.market_id || '').toLowerCase() !== marketId) {
            throw new HubPhysicalError('HUB_BOX_MARKET_UNRESOLVED', 'KomBox historique sans rattachement au marché autorisé : rapprochement requis.');
          }
          return { unit: previous, replayed: true };
        }
      }
      const unit = await createPhysicalUnit(client, {
        reference,
        unitType,
        marketId,
        orderId,
        bagPlan,
        externalRef: payload.external_ref ? String(payload.external_ref).trim() : null,
        actorId: userId || null,
        locationRef: payload.location_ref ? String(payload.location_ref).trim() : null,
        initialState: 'RECEIVED',
        details: {
          operator_created: true, ...(!workshop && marketId ? { authorized_market_id: marketId } : {}),
          ...(workshop ? { workshop } : {}),
          ...(idempotency ? { idempotency_scope: idempotency.scope, request_fingerprint: idempotency.fingerprint } : {}),
        },
      });
      return { unit, replayed: false };
    });
    const unit = outcome.unit;
    return {
      status: outcome.replayed ? 200 : 201,
      body: {
        physical_unit: unit,
        label: { reference: unit.reference, kind: unit.order_id ? 'KOM-SAC' : unitType === 'HANDLING_UNIT' ? 'KOM-ITEM' : 'KOM-BOX' },
        ...(idempotency ? { replayed: outcome.replayed } : {}),
      },
    };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

// V44_TASK_LEASE_LOGISTICS_V1 - canonical box scope, same transaction as the gesture.
async function assertBoxLeases(client,ids,actorId,token){
  const keys=[...new Set(ids.map(id=>String(id).toLowerCase()))].sort();
  const {rows}=await client.query("SELECT id,market_id FROM hub_physical_units WHERE id=ANY($1::uuid[]) AND unit_type='MARKET_PARCEL' ORDER BY id",[keys]);
  if(token&&!rows.length)throw badRequest('Aucune KOMBOX dans le geste','HUB_TASK_INVALID');
  for(const row of rows){
    if(!row.market_id){if(token)throw badRequest('Marche KOMBOX non resolu','HUB_TASK_INVALID');continue;}
    await require('./hub-task-leases').assertLease(client,{marketId:row.market_id,kind:'packing',key:row.id,actorId,token});
  }
}

async function transitionOperatorUnitCommand(payload, userId, {taskSession} = {}) {
  try {
    const unitId = requireUuid(payload && payload.unit_id, 'unit_id');
    const toState = String(payload && payload.to_state || '').trim().toUpperCase();
    const result = await withOperatorTransaction(async (client) => {
      await assertBoxLeases(client,[unitId],userId,taskSession);
      return transitionOperatorUnit(client, {
      unitId,
      toState,
      actorId: userId || null,
      locationRef: payload.location_ref ? String(payload.location_ref).trim() : null,
      details: payload.details && typeof payload.details === 'object' ? payload.details : {},
      });
    });
    return { status: 200, body: result };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function moveAllocationCommand(payload, userId, {taskSession} = {}) {
  try {
    const fromUnitId = requireUuid(payload && payload.from_unit_id, 'from_unit_id');
    const toUnitId = requireUuid(payload && payload.to_unit_id, 'to_unit_id');
    const allocationId = requireUuid(payload && payload.allocation_id, 'allocation_id');
    const quantity = Number(payload && payload.quantity);
    const operationType = String(payload && payload.operation_type || '').trim().toUpperCase();
    if (!Number.isInteger(quantity) || quantity <= 0) throw badRequest('quantity doit être un entier strictement positif');
    if (!OPERATOR_MOVES.has(operationType)) throw badRequest('operation_type doit être SPLIT, MERGE ou REPACK');

    const result = await withOperatorTransaction(async (client) => {
      await assertBoxLeases(client,[fromUnitId,toUnitId],userId,taskSession);
      return moveAllocationQuantity(client, {
      fromUnitId,
      toUnitId,
      allocationId,
      quantity,
      operationType,
      evidenceMethod: payload && payload.evidence_method ? String(payload.evidence_method).trim().toUpperCase() : null,
      evidenceCode: payload && payload.evidence_code ? String(payload.evidence_code).trim() : null,
      evidenceRef: payload && payload.evidence_ref ? String(payload.evidence_ref).trim() : null,
      actorId: userId || null,
      locationRef: payload.location_ref ? String(payload.location_ref).trim() : null,
      });
    });
    return { status: 200, body: result };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

// V42 (C9) : retrait d'un article d'une KOMBOX ouverte (REPACK inverse, même moteur de placement).
const { removeAllocationFromBox } = require('./hub-box-article-removal');

async function removeFromBoxCommand(payload, userId, {taskSession} = {}) {
  try {
    const result = await withOperatorTransaction(async (client) => {
      await assertBoxLeases(client,[requireUuid(payload && payload.box_unit_id, 'box_unit_id')],userId,taskSession);
      return removeAllocationFromBox(client, {
      boxUnitId: requireUuid(payload && payload.box_unit_id, 'box_unit_id'),
      allocationId: requireUuid(payload && payload.allocation_id, 'allocation_id'),
      quantity: payload && payload.quantity !== undefined ? Number(payload.quantity) : 1,
      evidenceMethod: payload && payload.evidence_method ? String(payload.evidence_method).trim().toUpperCase() : null,
      evidenceCode: payload && payload.evidence_code ? String(payload.evidence_code).trim() : null,
      evidenceRef: payload && payload.evidence_ref ? String(payload.evidence_ref).trim() : null,
      actorId: userId || null,
      locationRef: payload && payload.location_ref ? String(payload.location_ref).trim() : null,
      });
    });
    return { status: 200, body: result };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function revalidateQuarantineCommand(payload, userId) {
  try {
    const unitId = requireUuid(payload && payload.unit_id, 'unit_id');
    const incidentId = requireUuid(payload && payload.incident_id, 'incident_id');
    const result = await withOperatorTransaction((client) => revalidateQuarantinedInbound(client, {
      unitId,
      incidentId,
      actorId: userId || null,
      locationRef: payload.location_ref ? String(payload.location_ref).trim() : null,
      notes: payload.notes ? String(payload.notes).trim() : null,
    }));
    if (result.resolved) await completeOrdersAfterHubReceipt(result.allocations, { actor: { id: userId || null } });
    return {
      status: result.resolved ? 200 : 409,
      body: result,
    };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function recordPhysicalOutcomeCommand(payload, userId) {
  try {
    const unitId = requireUuid(payload && payload.unit_id, 'unit_id');
    const outcomeType = String(payload && payload.outcome_type || '').trim().toUpperCase();
    const result = await withOperatorTransaction((client) => recordPhysicalUnitOutcome(client, {
      unitId,
      outcomeType,
      actorId: userId || null,
      locationRef: payload.location_ref ? String(payload.location_ref).trim() : null,
      details: payload.details && typeof payload.details === 'object' ? payload.details : {},
    }));
    return { status: 200, body: result };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function packParcel(unitId, userId, boxLabel, notes) {
  try {
    const id = requireUuid(unitId, 'parcel_id');
    const result = await withOperatorTransaction((client) => transitionOperatorUnit(client, {
      unitId: id,
      toState: 'PACKED',
      actorId: userId || null,
      details: {
        box_label: boxLabel || null,
        notes: notes || null,
        operator_action: 'pack',
      },
    }));
    return {
      status: 200,
      body: { message: `Unité ${id} emballée`, physical_unit: result.unit },
    };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function sealParcel(unitId, userId, notes) {
  try {
    const id = requireUuid(unitId, 'parcel_id');
    const result = await withOperatorTransaction((client) => transitionOperatorUnit(client, {
      unitId: id,
      toState: 'DISPATCHED',
      actorId: userId || null,
      details: { notes: notes || null, operator_action: 'seal_dispatch' },
    }));
    return {
      status: 200,
      body: { message: `Unité ${id} scellée et dispatchée`, physical_unit: result.unit },
    };
  } catch (error) {
    return hubErrorResponse(error);
  }
}

async function batchScan() {
  return {
    status: 410,
    body: {
      error: 'Batch scan legacy désactivé : chaque colis fournisseur doit être reçu avec son manifeste Purchase Order exact.',
      code: 'HUB_LEGACY_BATCH_SCAN_DISABLED',
    },
  };
}

// ══════════════════════════════════════════════════════════════════════════
// V-4 DOCTRINE_DENSITE_VALEUR — mesure produit. Ce rail n'altère pas
// l'identité/custody HUB-001 et reste volontairement indépendant.
// ══════════════════════════════════════════════════════════════════════════

async function computeVolumeTasks(parcelId) {
  const empty = { next_action: null, tasks: [] };
  try {
    const { rows: items } = await db.query(
      `SELECT pi.product_id,
              COALESCE(pi.product_name, pr.name) AS name,
              pi.quantity,
              pr.volume_cm3, pr.repack_volume_cm3, pr.repack_exempt
       FROM parcel_items pi
       JOIN products pr ON pr.id = pi.product_id
       WHERE pi.parcel_id = $1`,
      [parcelId]
    );
    if (!items.length) return empty;

    let minGain = REPACK_MIN_GAIN_FALLBACK_CM3;
    try {
      const { rows } = await db.query(
        `SELECT value FROM business_rules WHERE key = 'REPACK_MIN_GAIN_CM3' AND is_active = TRUE LIMIT 1`
      );
      if (rows[0]) {
        const v = rows[0].value && rows[0].value.value != null ? Number(rows[0].value.value) : Number(rows[0].value);
        if (!isNaN(v)) minGain = v;
      }
    } catch (_) {}

    const tasks = [];
    for (const it of items) {
      if (it.repack_exempt) continue;
      const vol = it.volume_cm3 != null ? Number(it.volume_cm3) : null;
      const repack = it.repack_volume_cm3 != null ? Number(it.repack_volume_cm3) : null;
      if (vol == null) {
        tasks.push({ task: 'measure', product_id: it.product_id, name: it.name, quantity: it.quantity,
          instruction: 'Mesurer L×l×h (cm) du produit emballé et saisir le volume' });
      } else if (repack != null && (vol - repack) >= minGain) {
        tasks.push({ task: 'repack', product_id: it.product_id, name: it.name, quantity: it.quantity,
          gain_cm3: Math.round(vol - repack),
          instruction: `Repacker en emballage optimisé (gain ${Math.round((vol - repack) / 1000)} dm³/unité)` });
      }
    }
    const next_action = tasks.some((t) => t.task === 'repack') ? 'repack'
      : tasks.some((t) => t.task === 'measure') ? 'measure_volume' : null;
    return { next_action, tasks };
  } catch (_) {
    return empty;
  }
}

async function recordVolume(productId, userId, payload) {
  const { volume_cm3, repack_volume_cm3 } = payload || {};
  if (volume_cm3 == null && repack_volume_cm3 == null) {
    return { status: 400, body: { error: 'Fournir volume_cm3 et/ou repack_volume_cm3' } };
  }
  const sets = [];
  const params = [];
  let i = 1;
  if (volume_cm3 != null) { sets.push(`volume_cm3 = $${i++}`); params.push(volume_cm3); }
  if (repack_volume_cm3 != null) { sets.push(`repack_volume_cm3 = $${i++}`); params.push(repack_volume_cm3); }
  params.push(productId);
  const { rows } = await db.query(
    `UPDATE products SET ${sets.join(', ')} WHERE id = $${i}
     RETURNING id, name, volume_cm3, repack_volume_cm3, repack_exempt`,
    params
  );
  if (!rows.length) return { status: 404, body: { error: 'Produit introuvable' } };
  const p = rows[0];
  const gain = (p.volume_cm3 != null && p.repack_volume_cm3 != null)
    ? Math.round(Number(p.volume_cm3) - Number(p.repack_volume_cm3)) : null;
  return { status: 200, body: { message: `Volume enregistré pour ${p.name}`, product: p, repack_gain_cm3: gain, recorded_by: userId } };
}

async function recordSealPhoto(parcelId, userId, photoUrl, notes = null) {
  const { rows: parcels } = await db.query('SELECT id, reference FROM parcels WHERE id = $1', [parcelId]);
  if (!parcels.length) return { status: 404, body: { error: 'Colis introuvable' } };
  const { rows } = await db.query(
    `INSERT INTO scan_events
       (parcel_id, event_type, scanned_by, actor_role, photo_urls, notes)
     VALUES ($1, 'seal_photo', $2, 'hub_agent', ARRAY[$3]::text[], $4)
     RETURNING id, created_at`,
    [parcelId, userId, photoUrl, notes]
  );
  const { rows: countRows } = await db.query(
    `SELECT COALESCE(SUM(cardinality(photo_urls)), 0) AS photo_count
       FROM scan_events WHERE parcel_id = $1 AND event_type = 'seal_photo'`,
    [parcelId]
  );
  return {
    status: 201,
    body: {
      message: `Photo de scellé enregistrée pour ${parcels[0].reference}`,
      event_id: rows[0].id,
      photo_url: photoUrl,
      photo_count: Number(countRows[0].photo_count),
      recorded_at: rows[0].created_at,
    },
  };
}

module.exports = {
  receiveParcel,
  receiveSupplierPackageCommand,
  reconcileSupplierPackageCommand,
  createOperatorUnitCommand,
  transitionOperatorUnitCommand,
  moveAllocationCommand,
  removeFromBoxCommand,
  revalidateQuarantineCommand,
  recordPhysicalOutcomeCommand,
  packParcel,
  sealParcel,
  batchScan,
  recordVolume,
  computeVolumeTasks,
  recordSealPhoto,
};
