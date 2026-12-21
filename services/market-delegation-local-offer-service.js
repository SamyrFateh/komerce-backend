/**
 * @komerce-arch
 * @role          market-delegation-local-offer-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated market operator, market code, service/physical_offer exposure decision
 * @outputs       service/physical_offer read models, auditable exposure mutations
 * @depends       services/market-delegation-team-service.js, services/market-delegation-service.js, services/providers-service.js
 * @used-by       routes/market-delegation-local-offer.js
 * @db-read       market_delegation_audit, physical_offers, product_skus, products
 * @db-write      none
 * @db-write-via:providers-service services, physical_offers
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      local_offer_authority_is_capability_based, client_market_id_never_authority, writer_not_owner_boundary
 * @impact-areas  market, delegation, providers-services
 * @version       2026-09
 */
'use strict';

const { audit } = require('./market-delegation-service');
const { resolveActiveAssignmentByMarketCode, resolveAuthorization } = require('./market-delegation-team-service');
const providersService = require('./providers-service');

function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') {
    throw new TypeError('market-delegation-local-offer-service: executor.query requis');
  }
  return executor;
}

function delegationError(code, message, status = 403) {
  const error = new Error(message || code);
  error.code = code;
  error.status = status;
  return error;
}

async function listServices(executor, { marketId }) {
  return providersService.listServicesForMarket(marketId, requireExecutor(executor));
}

async function listPhysicalOffers(executor, { marketId }) {
  return providersService.listPhysicalOffersForMarket(marketId, requireExecutor(executor));
}

async function setServiceExposure(executor, { marketCode, actorUserId, correlationId = null, serviceId, exposure }) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: 'local_offer.manage' });

  let result;
  try {
    result = await providersService.setServiceExposure(serviceId, authz.market_id, exposure, db);
  } catch (error) {
    if (/exposition invalide/.test(error.message)) {
      throw delegationError('LOCAL_OFFER_EXPOSURE_INVALID', error.message, 400);
    }
    throw error;
  }
  if (!result) throw delegationError('LOCAL_OFFER_NOT_FOUND', 'Service introuvable.', 404);
  if (!result.changed) return result.after;

  await audit(db, {
    actorUserId, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: 'local_offer.manage',
    action: exposure === 'ENABLED' ? 'LOCAL_SERVICE_EXPOSED' : 'LOCAL_SERVICE_HIDDEN',
    before: result.before, after: result.after, correlationId,
  });
  return result.after;
}

async function setPhysicalOfferExposure(executor, { marketCode, actorUserId, correlationId = null, physicalOfferId, exposure }) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: 'local_offer.manage' });

  let result;
  try {
    result = await providersService.setPhysicalOfferExposure(physicalOfferId, authz.market_id, exposure, db);
  } catch (error) {
    if (/exposition invalide/.test(error.message)) {
      throw delegationError('LOCAL_OFFER_EXPOSURE_INVALID', error.message, 400);
    }
    throw error;
  }
  if (!result) throw delegationError('LOCAL_OFFER_NOT_FOUND', 'Offre physique introuvable.', 404);
  if (!result.changed) return result.after;

  await audit(db, {
    actorUserId, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: 'local_offer.manage',
    action: exposure === 'ENABLED' ? 'LOCAL_PHYSICAL_OFFER_EXPOSED' : 'LOCAL_PHYSICAL_OFFER_HIDDEN',
    before: result.before, after: result.after, correlationId,
  });
  return result.after;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const norm = (v) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ');

/**
 * Creation of a local physical offer (draft, DISABLED, no stock, no publication).
 * Market and capability come from the server (route code + assignment), never from the body.
 * Idempotent through the audit trail (correlation_id = Idempotency-Key) and serialized per
 * market/provider/title with an advisory lock; a duplicate (same provider+title or same
 * provider+product+SKU) is refused. The caller owns the transaction.
 */
async function createPhysicalOffer(executor, { marketCode, actorUserId, idempotencyKey, providerId, title, description = null, zone = null, productId = null, skuId = null }) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: 'local_offer.manage' });
  if (!idempotencyKey || String(idempotencyKey).length > 200) {
    throw delegationError('LOCAL_OFFER_IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key requis.', 400);
  }
  const cleanTitle = norm(title);
  if (cleanTitle.length < 3 || cleanTitle.length > 160) throw delegationError('LOCAL_OFFER_TITLE_INVALID', 'Titre requis (3 à 160 caractères).', 400);
  const cleanDescription = description == null || norm(description) === '' ? null : String(description).trim().slice(0, 2000);
  const cleanZone = zone == null || norm(zone) === '' ? null : norm(zone).slice(0, 120);
  if (!providerId || !UUID_RE.test(String(providerId))) throw delegationError('LOCAL_OFFER_PROVIDER_REQUIRED', 'Prestataire requis.', 400);
  if (!productId || !UUID_RE.test(String(productId))) throw delegationError('LOCAL_OFFER_PRODUCT_REQUIRED', 'Produit exact requis.', 400);
  if (skuId != null && !UUID_RE.test(String(skuId))) throw delegationError('LOCAL_OFFER_SKU_INVALID', 'Identifiant SKU invalide.', 400);

  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`local_offer_create_key:${authz.market_id}:${idempotencyKey}`]);
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`local_offer_create:${authz.market_id}:${providerId}`]);
  const expected = { provider_id: String(providerId), title: cleanTitle, description: cleanDescription, zone: cleanZone, product_id: String(productId), sku_id: skuId == null ? null : String(skuId) };
  const { rows: [prior] } = await db.query(
    `SELECT actor_user_id, payload_after FROM market_delegation_audit
      WHERE market_id = $1::uuid AND action = 'LOCAL_PHYSICAL_OFFER_CREATED' AND correlation_id = $2 LIMIT 1`,
    [authz.market_id, idempotencyKey]
  );
  if (prior) {
    const p = prior.payload_after || {};
    if (String(prior.actor_user_id) !== String(actorUserId) || Object.entries(expected).some(([k, v]) => (p[k] ?? null) !== v)) {
      throw delegationError('LOCAL_OFFER_CREATE_REPLAY_MISMATCH', 'Cette clé désigne une autre offre.', 409);
    }
    return { replayed: true, physical_offer: p };
  }

  const provider = await providersService.getProvider(providerId, db);
  if (!provider || String(provider.market_id) !== String(authz.market_id)) {
    throw delegationError('LOCAL_OFFER_PROVIDER_NOT_FOUND', 'Prestataire inconnu pour ce marché.', 404);
  }
  if (provider.status !== 'active') throw delegationError('LOCAL_OFFER_PROVIDER_NOT_QUALIFIED', 'Prestataire non qualifié (statut actif requis).', 422);
  const { rows: [product] } = await db.query('SELECT id, is_active FROM products WHERE id = $1', [productId]);
  if (!product) throw delegationError('LOCAL_OFFER_PRODUCT_NOT_FOUND', 'Produit introuvable.', 404);
  if (!product.is_active) throw delegationError('LOCAL_OFFER_PRODUCT_INACTIVE', 'Produit inactif.', 422);
  if (skuId != null) {
    const { rows: [sku] } = await db.query('SELECT id FROM product_skus WHERE id = $1 AND product_id = $2', [skuId, productId]);
    if (!sku) throw delegationError('LOCAL_OFFER_SKU_MISMATCH', 'SKU étranger au produit.', 422);
  }
  const { rows: dup } = await db.query(
    `SELECT id FROM physical_offers
      WHERE market_id = $1::uuid AND provider_id = $2::uuid
        AND (lower(btrim(title)) = lower($3) OR (product_id = $4::uuid AND sku_id IS NOT DISTINCT FROM $5::uuid))
      LIMIT 1`,
    [authz.market_id, providerId, cleanTitle, productId, skuId == null ? null : skuId]
  );
  if (dup.length) throw delegationError('LOCAL_OFFER_DUPLICATE', 'Offre déjà existante pour ce prestataire.', 409);

  const created = await providersService.createPhysicalOffer(
    { providerId, title: cleanTitle, description: cleanDescription, marketId: authz.market_id, zone: cleanZone, productId, skuId: skuId == null ? null : skuId }, db);
  await audit(db, {
    actorUserId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: 'local_offer.manage', action: 'LOCAL_PHYSICAL_OFFER_CREATED',
    before: null, after: { ...expected, physical_offer_id: created.id, status: created.status, commercial_exposure: created.commercial_exposure },
    correlationId: idempotencyKey,
  });
  return { replayed: false, physical_offer: created };
}

module.exports = {
  createPhysicalOffer,
  resolveActiveAssignmentByMarketCode,
  resolveAuthorization,
  listServices,
  listPhysicalOffers,
  setServiceExposure,
  setPhysicalOfferExposure,
};
