/**
 * @komerce-arch
 * @role          pickup-collection-recorder
 * @domain        logistics
 * @layer         service
 * @criticality   critical
 * @inputs        client, order, agentId, role, pickupMethod, notes, authorizationVersion?, documentChecked?
 * @outputs       { scanId, collectedAt, parcelId, parcelReference, orderStatus, partial }
 * @depends       services/order-reference-v2.js, services/order-delivery-wave-service.js, services/order-status-machine.js, services/order-mutation-service.js, services/pickup-secret-rotation-service.js, utils/parcelSync.js
 * @used-by       services/pickup-collection-service.js, services/pickup-exceptional-collection-service.js
 * @db-write      scans, pickup_reveal_codes, pickup_print_tokens
 * @db-write-via:order-reference-v2 pickup_client_session_items
 * @db-write-via:order-status-machine product_variants, order_status_history, orders, products
 * @db-write-via:order-mutation-service orders
 * @db-write-via:parcelSync parcels, parcel_items
 * @db-write-via:order-delivery-wave-service order_delivery_waves
 * @db-txn        participant (client transactionnel obligatoire)
 * @doctrine      docs/architecture/IMPACT_FEATURE_FIRST_FULFILLMENT_MIXTE.md R9-R10
 * @impact-areas  logistics, pickup
 * @version       2026-09
 */
'use strict';

const {
  finalizePickupCollection,
  setExceptionalPickupAttemptState,
} = require('./order-mutation-service');
const { transitionOrderStatus } = require('./order-status-machine');
const { rotatePickupSecretAfterPartialCollection } = require('./pickup-secret-rotation-service');
const { safeSyncScanToParcels } = require('../utils/parcelSync');
const { collectPickupUnits } = require('./scan-engine');
const { closeWaveWhenFullyHandedOff } = require('./order-delivery-wave-service');
const referenceV2 = require('./order-reference-v2');

async function purgePickupCaches(client, orderId) {
  await client.query('DELETE FROM pickup_reveal_codes WHERE order_id = $1', [orderId]);
  await client.query('DELETE FROM pickup_print_tokens WHERE order_id = $1', [orderId]);
}

async function recordCanonicalCollection({
  client,
  order,
  agentId,
  role,
  pickupMethod,
  notes,
  authorizationVersion = null,
  documentChecked = false,
  parcelId = null, // colis précis ; null = comportement historique
  pickupSessionId = null, // V2: exact persisted received unit reservations
  units = null, // V35 : liste exacte d'unités [{order_item_id, quantity}] remises atomiquement (retrait partiel)
}) {
  if (!client) throw new Error('_recordCanonicalCollection: client transactionnel requis');
  if (!order || (units ? ['cancelled', 'refunded'].includes(order.status) : order.status !== 'available')) {
    throw new Error('_recordCanonicalCollection: commande non disponible au retrait');
  }

  const isV2 = referenceV2.isOrderReference(order.reference);
  if (isV2 && (!pickupSessionId || !units)) {
    throw Object.assign(new Error('Remise V2 : session client et unités identifiées requises.'),{code:'PICKUP_V2_EXACT_UNIT_REQUIRED'});
  }
  const isExceptional = pickupMethod === 'AUTHORIZED_NAME_ID_CHECK';
  if (pickupMethod !== 'PICKUP_CODE' && !isExceptional) {
    throw new Error('_recordCanonicalCollection: méthode de retrait inconnue');
  }
  if (isExceptional && (
    !Number.isInteger(authorizationVersion) || authorizationVersion <= 0 || documentChecked !== true
  )) {
    throw new Error('_recordCanonicalCollection: preuve nominative incomplète');
  }
  if (!isExceptional && (authorizationVersion !== null || documentChecked !== false)) {
    throw new Error('_recordCanonicalCollection: preuve code incohérente');
  }

  const { rows: [scan] } = await client.query(
    `INSERT INTO scans (
       order_id, step, scan_code, scanned_by, notes, pickup_method,
       authorization_version, document_checked, pickup_relais_id
     ) VALUES ($1, 'collected', $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      order.id,
      order.reference,
      agentId,
      notes,
      pickupMethod,
      authorizationVersion,
      documentChecked,
      order.relais_id,
    ]
  );

  if (units) {
    const articleReferences = isV2 ? await referenceV2.bindPickupCollectionProof(client,{order,sessionId:pickupSessionId,scanId:scan.id,units}) : null;
    // V35 : remise atomique d'une liste d'unités. Le scan article n'est qu'une attestation de présence ;
    // la quantité remise vient d'ici, par le seul owner de qty_collected (scan-engine).
    const physical = await collectPickupUnits(client, units);
    let finalStatus = 'available';
    let firstParcel = null;
    for (const completedId of physical.completedParcelIds) {
      const sync = await safeSyncScanToParcels({
        order_id: order.id, step: 'collected', scan_id: scan.id, target_one_available: true,
        target_parcel_id: completedId, scanned_by: agentId, notes,
      }, client);
      if (!sync.synced) {
        const error = new Error('La synchronisation du colis ciblé a échoué');
        error.code = 'PARCEL_SYNC_INCOMPLETE';
        throw error;
      }
      finalStatus = sync.orderStatus;
      firstParcel = firstParcel || sync;
    }
    const unitsPartial = finalStatus !== 'collected';
    if (unitsPartial) {
      await setExceptionalPickupAttemptState(client, { orderId: order.id, attempts: 0, blockedUntil: null });
      await rotatePickupSecretAfterPartialCollection({ client, orderId: order.id, relaisId: order.relais_id || null });
    } else {
      await finalizePickupCollection(client, { orderId: order.id, method: pickupMethod });
      await purgePickupCaches(client, order.id);
    }
    await closeWaveWhenFullyHandedOff(client, order.id);
    return {
      scanId: scan.id, collectedAt: new Date(), parcelId: firstParcel ? firstParcel.parcelId : null,
      parcelReference: firstParcel ? firstParcel.parcelReference : null,
      orderStatus: finalStatus, partial: unitsPartial,
      ...(isV2 ? {article_references:articleReferences} : {}),
    };
  }

  // V1 fulfillment mixte : la collecte normale cible exactement UN parcel
  // AVAILABLE. parcelSync choisit le premier prêt selon un ordre stable,
  // verrouille ce lot et recalcule ensuite le parent sur TOUS les parcels.
  const syncResult = await safeSyncScanToParcels({
    order_id: order.id,
    step: 'collected',
    scan_id: scan.id,
    target_one_available: true,
    target_parcel_id: parcelId,
    scanned_by: agentId,
    notes,
  }, client);

  if (!syncResult.synced) {
    if (syncResult.reason === 'no_available_parcel') {
      const error = new Error('Aucun colis de cette commande n’est prêt au retrait');
      error.code = 'NO_PARCEL_AVAILABLE';
      throw error;
    }

    // Un échec technique (reason absent) n'est JAMAIS une commande legacy.
    // Sinon le fallback order-level peut annoncer collected après une erreur PG.
    if (syncResult.reason !== 'no_parcels') {
      const error = new Error('La synchronisation du colis ciblé a échoué');
      error.code = 'PARCEL_SYNC_INCOMPLETE';
      throw error;
    }

    // Compatibilité commandes historiques sans parcels : le parent reste la
    // seule unité physique connue, donc l'ancien fallback order-level demeure.
    const transition = await transitionOrderStatus({
      orderId: order.id,
      newStatus: 'collected',
      actor: { id: agentId, role },
      source: 'scan',
      scanId: scan.id,
      note: notes + ' (fallback legacy, aucun parcel)',
      dbClient: client,
    });

    if (!transition.success || transition.noop || transition.newStatus !== 'collected') {
      const error = new Error(
        transition.error || 'La transition canonique vers collected a été refusée'
      );
      error.code = transition.noop ? 'COLLECTION_CONFLICT' : 'TRANSITION_REFUSED';
      throw error;
    }

    await finalizePickupCollection(client, { orderId: order.id, method: pickupMethod });
    await purgePickupCaches(client, order.id);
    await closeWaveWhenFullyHandedOff(client, order.id);

    return {
      scanId: scan.id,
      collectedAt: new Date(),
      parcelId: null,
      parcelReference: null,
      orderStatus: 'collected',
      partial: false,
    };
  }

  if (syncResult.parcelsUpdated !== 1) {
    const error = new Error('Le retrait doit cibler exactement un colis');
    error.code = 'PARCEL_SYNC_INCOMPLETE';
    throw error;
  }

  if (!['available', 'collected'].includes(syncResult.orderStatus)) {
    const error = new Error('Le statut parent après retrait est incohérent');
    error.code = 'PARCEL_SYNC_INCOMPLETE';
    throw error;
  }

  const partial = syncResult.orderStatus === 'available';

  if (partial) {
    // Le lot est bien retiré mais la commande reste vivante. L'ancien secret
    // a servi une fois : on le remplace atomiquement par un nouveau secret
    // order-level, révélation one-shot réouverte pour le prochain lot.
    await setExceptionalPickupAttemptState(client, {
      orderId: order.id,
      attempts: 0,
      blockedUntil: null,
    });
    await rotatePickupSecretAfterPartialCollection({
      client,
      orderId: order.id,
      relaisId: order.relais_id || null,
    });
  } else {
    await finalizePickupCollection(client, { orderId: order.id, method: pickupMethod });
    await purgePickupCaches(client, order.id);
  }

  await closeWaveWhenFullyHandedOff(client, order.id);

  return {
    scanId: scan.id,
    collectedAt: new Date(),
    parcelId: syncResult.parcelId || null,
    parcelReference: syncResult.parcelReference || null,
    orderStatus: syncResult.orderStatus,
    partial,
  };
}

function mapCanonicalCollectionError(err) {
  const statusByCode = {
    COLLECTION_CONFLICT: 409,
    TRANSITION_REFUSED: 409,
    PARCEL_SYNC_INCOMPLETE: 409,
    NO_PARCEL_AVAILABLE: 409,
    PICKUP_UNITS_NOT_AVAILABLE: 409,
    PICKUP_V2_EXACT_UNIT_REQUIRED: 409,
    PICKUP_V2_COLLECTION_PROOF_REQUIRED: 409,
  };
  const status = err && statusByCode[err.code];
  if (!status) return null;
  return {
    status,
    body: {
      error: err.message || 'La remise ne peut pas être enregistrée',
      code: err.code,
    },
  };
}

module.exports = { recordCanonicalCollection, mapCanonicalCollectionError };
