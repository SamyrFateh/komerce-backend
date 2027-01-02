/**
 * @komerce-arch
 * @role          market-delegation-local-stock-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        actor user, market code, product_id, relais_id, qty_received, proof_ref, Idempotency-Key
 * @outputs       local_stock_row, receipt_audit, exposure_row
 * @depends       services/local-stock-service.js, services/market-delegation-service.js, services/market-central-authority.js, services/market-delegation-team-service.js
 * @db-read       supplier_local_offers, suppliers, products, product_skus, relais, local_stock, market_delegation_audit, catalog_global_access_grants, markets
 * @db-write      none
 * @db-write-via:local-stock-service local_stock
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned-atomic
 * @doctrine      country_lead_only_local_stock_declaration, market_pool_stock_km_main, no_second_stock_writer
 * @impact-areas  market-delegation, local-stock
 * @version       2026-11
 */
'use strict';

/**
 * Décision propriétaire (W3) : seul le responsable pays du marché (membership active avec la
 * capability local_offer.manage de l'offre locale) déclare une réception et décide de l'exposition.
 * Admin et tout autre rôle sans délégation : 403 sur les écritures. Lecture centrale distincte. Stock en pool par marché (location KM_MAIN, lue par le checkout) ;
 * le relais de réception, le justificatif et la quantité sont tracés dans market_delegation_audit.
 * Aucun second writer : setLocalStock / setLocalStockExposure.
 */
const localStock = require('./local-stock-service');
const { audit } = require('./market-delegation-service');
const { resolveAuthorization } = require('./market-delegation-team-service');
const { resolveCentralAuthorization } = require('./market-central-authority');

const CAPABILITY = 'local_offer.manage';
const POOL_LOCATION = 'KM_MAIN';
const MAX_QTY = 1000000;

function err(code, message, status) {
  return Object.assign(new Error(message), { code, status });
}

async function authorize(db, { actorUserId, actorRole, marketCode }) {
  if (actorRole === 'admin') return resolveCentralAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: CAPABILITY });
  return resolveAuthorization(db, { userId: actorUserId, marketCode, requiredCapability: CAPABILITY });
}

// W3 writers retain authorize() exactly as before. Only the read model may
// be consulted by any authenticated central admin (A1),
// for one explicitly selected active market. Never grant a W3 writer here.
async function authorizeStockRead(db, actor) {
  if (actor.actorRole !== 'admin') return authorize(db, actor);
  if (!actor.actorUserId) throw err('AUTH_REQUIRED', 'Authentification requise.', 401);
  const code = String(actor.marketCode || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) throw err('MARKET_REQUIRED', 'Marché explicite requis.', 400);
  const { rows: markets } = await db.query(
    'SELECT id AS market_id, code AS market_code FROM markets WHERE code = $1 AND is_active = TRUE LIMIT 1',
    [code]
  );
  if (!markets.length) throw err('MARKET_NOT_FOUND', 'Marché introuvable.', 404);
  return markets[0];
}

async function listMarketStock(db, { actorUserId, actorRole, marketCode }) {
  const authz = await authorizeStockRead(db, { actorUserId, actorRole, marketCode });
  const { rows } = await db.query(
    `SELECT ls.product_id, p.name, p.image_url, ls.location, ls.qty_physical, ls.commercial_exposure, ls.updated_at
       FROM local_stock ls JOIN products p ON p.id = ls.product_id
      WHERE ls.market_id = $1::uuid ORDER BY ls.updated_at DESC LIMIT 200`,
    [authz.market_id]
  );
  const relais = await db.query(
    `SELECT id, name FROM relais WHERE market_id = $1::uuid AND is_active = TRUE ORDER BY name`,
    [authz.market_id]
  );
  return { authz, stock: rows, relais: relais.rows };
}

// Recherche pour la réception : nom, référence KOMERCE ou SKU. Mêmes droits que la déclaration ; produits actifs seulement.
async function searchReceivableProducts(db, { actorUserId, actorRole, marketCode, search }) {
  const authz = await authorize(db, { actorUserId, actorRole, marketCode });
  const term = String(search || '').trim();
  if (term.length < 2 || term.length > 80) {
    throw err('LOCAL_STOCK_SEARCH_INVALID', 'Saisissez entre 2 et 80 caractères.', 400);
  }
  const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
  const { rows } = await db.query(
    `SELECT p.id, p.product_ref, p.name,
            COALESCE((SELECT json_agg(json_build_object('id', k.id, 'sku', k.sku, 'options', k.variant_combo) ORDER BY k.created_at, k.id)
                        FROM product_skus k WHERE k.product_id = p.id AND k.is_active AND k.sku IS NOT NULL), '[]'::json) AS skus
       FROM products p
      WHERE p.is_active
        AND NOT ${require('./catalog-market-exposure-service').localSourceSql('p','$3::uuid')}
        AND (p.name ILIKE $1 OR p.product_ref ILIKE $1
             OR EXISTS (SELECT 1 FROM product_skus s WHERE s.product_id = p.id AND s.is_active AND s.sku ILIKE $1))
      ORDER BY (upper(p.product_ref) = upper($2)) DESC,
               EXISTS (SELECT 1 FROM product_skus x WHERE x.product_id = p.id AND x.is_active AND upper(x.sku) = upper($2)) DESC,
               p.name, p.product_ref
      LIMIT 21`,
    [like, term, authz.market_id]
  );
  return { authz, products: rows.slice(0, 20), more: rows.length > 20 };
}

async function declareReceipt(db, {
  actorUserId, actorRole, marketCode, productId, skuId = null, relaisId, qtyReceived, proofRef, note = null, idempotencyKey, localOfferId = null,
}) {
  const authz = await authorize(db, { actorUserId, actorRole, marketCode });
  if (!idempotencyKey || String(idempotencyKey).length > 200) {
    throw err('LOCAL_STOCK_IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key requis.', 400);
  }
  if (!Number.isInteger(qtyReceived) || qtyReceived <= 0 || qtyReceived > MAX_QTY) {
    throw err('LOCAL_STOCK_QTY_INVALID', 'qty_received doit être un entier > 0.', 400);
  }
  const proof = String(proofRef || '').trim();
  if (!proof || proof.length > 200) throw err('LOCAL_STOCK_PROOF_REQUIRED', 'proof_ref obligatoire (200 caractères max).', 400);
  if (!productId || !relaisId) throw err('LOCAL_STOCK_FIELDS_REQUIRED', 'product_id et relais_id requis.', 400);
  await require('./catalog-market-exposure-service').assertMarketProduct(db, productId, authz.market_id);
  const cleanNote = note == null ? null : String(note).slice(0, 500);

  const { rows: [relais] } = await db.query(
    'SELECT id, market_id FROM relais WHERE id = $1 AND is_active = TRUE', [relaisId]);
  if (!relais || String(relais.market_id) !== String(authz.market_id)) {
    throw err('LOCAL_STOCK_RELAIS_MARKET_MISMATCH', 'Relais inconnu, inactif ou hors de ce marché.', 422);
  }
  const { rows: [product] } = await db.query('SELECT id, is_active FROM products WHERE id = $1', [productId]);
  if (!product) throw err('LOCAL_STOCK_PRODUCT_NOT_FOUND', 'Produit introuvable.', 404);
  if (!product.is_active) throw err('LOCAL_STOCK_PRODUCT_INACTIVE', 'Produit inactif : réception refusée.', 422);

  if (skuId != null) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(skuId))) {
      throw err('LOCAL_STOCK_SKU_INVALID', 'Identifiant SKU invalide.', 400);
    }
    const { rows: [sku] } = await db.query('SELECT id FROM product_skus WHERE id=$1 AND product_id=$2', [skuId, productId]);
    if (!sku) throw err('LOCAL_STOCK_SKU_MISMATCH', 'SKU étranger au produit.', 422);
  }
  // Réception depuis une offre locale : même marché, même variante, offre approuvée. Le fournisseur reste sur la réception.
  let supplier = null;
  if (localOfferId != null) {
    const { rows: [offer] } = await db.query(
      `SELECT o.id, o.supplier_id, s.name FROM supplier_local_offers o JOIN suppliers s ON s.id = o.supplier_id
        WHERE o.id::text = $1 AND o.market_id = $2::uuid AND o.product_id = $3 AND o.sku_id = $4 AND o.status = 'APPROVED'`,
      [String(localOfferId), authz.market_id, productId, skuId]);
    if (!offer) throw err('LOCAL_STOCK_OFFER_INVALID', 'Offre locale introuvable, non approuvée ou d’une autre variante.', 422);
    supplier = { local_offer_id: offer.id, supplier_id: offer.supplier_id, supplier_name: offer.name };
  }
  // Plusieurs tailles ou couleurs : la réception dit laquelle, sinon le stock vendable serait faux.
  if (skuId == null) {
    const { rows: [count] } = await db.query('SELECT COUNT(*)::int AS n FROM product_skus WHERE product_id = $1 AND is_active = TRUE', [productId]);
    if (Number(count?.n) > 1) throw err('LOCAL_STOCK_SKU_REQUIRED', 'Choisissez la variante reçue (taille, couleur…).', 422);
  }
  // Serialize the idempotency key and lock the physical pool in the SAME transaction as its audit.
  const lockKey = `local_stock_receipt:${authz.market_id}:${productId}`;
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`local_stock_receipt_key:${authz.market_id}:${idempotencyKey}`]);
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
    const { rows: [prior] } = await db.query(
      `SELECT actor_user_id, payload_after FROM market_delegation_audit
        WHERE market_id = $1::uuid AND action = 'LOCAL_STOCK_RECEIPT' AND correlation_id = $2 LIMIT 1`,
      [authz.market_id, idempotencyKey]
    );
    if (prior) {
      const expected = { product_id: productId, sku_id: skuId ?? null, relais_id: relaisId,
        qty_received: qtyReceived, proof_ref: proof, note: cleanNote, local_offer_id: supplier?.local_offer_id ?? null };
      if (String(prior.actor_user_id) !== String(actorUserId) ||
          Object.entries(expected).some(([key,value]) => (prior.payload_after?.[key] ?? null) !== value)) {
        throw err('LOCAL_STOCK_RECEIPT_REPLAY_MISMATCH', 'Cette clé désigne une autre réception.', 409);
      }
      await db.query('COMMIT');
      return { replayed: true, ...prior.payload_after };
    }

    // Re-check the active structure under the same row locks as post-visa revisions.
    // The historical idempotent replay above remains valid and never adds stock.
    const {rows:[currentProduct]}=await db.query('SELECT id,is_active,has_variants FROM products WHERE id=$1 FOR SHARE',[productId]);
    if(!currentProduct?.is_active)throw err('LOCAL_STOCK_PRODUCT_INACTIVE','Produit inactif : réception refusée.',422);
    if(skuId!=null){
      const {rows:[currentSku]}=await db.query('SELECT id,is_active FROM product_skus WHERE id=$1 AND product_id=$2 FOR KEY SHARE',[skuId,productId]);
      if(currentSku?.is_active!==true)throw err('LOCAL_STOCK_SKU_INACTIVE','Variante retirée : réception refusée.',409);
    }else if(currentProduct.has_variants){
      throw err('LOCAL_STOCK_SKU_REQUIRED','Choisissez la variante reçue.',422);
    }
    const before = await localStock.getLocalStock(productId, authz.market_id, POOL_LOCATION, { executor: db, forUpdate: true });
    const previousQty = before ? Number(before.qty_physical) : 0;
    const row = await localStock.setLocalStock({
      productId, marketId: authz.market_id, location: POOL_LOCATION,
      qtyPhysical: previousQty + qtyReceived, actorUserId, executor: db,
    });
    if (skuId != null) await localStock.addVariantStock(db, { localStockId: row.id, skuId, quantity: qtyReceived });
    const result = {
      product_id: productId, ...(skuId ? { sku_id: skuId } : {}), relais_id: relaisId, qty_received: qtyReceived, proof_ref: proof, note: cleanNote, ...(supplier || {}),
      location: POOL_LOCATION, qty_before: previousQty, qty_after: Number(row.qty_physical),
    };
    await audit(db, {
      actorUserId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
      capability: CAPABILITY, action: 'LOCAL_STOCK_RECEIPT',
      before: { qty_physical: previousQty }, after: result, correlationId: idempotencyKey,
    });
    await db.query('COMMIT');
    return { replayed: false, ...result, stock: row };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

// Exact proof of an already committed receipt; same authority as the writer,
// limited to the authenticated actor, canonical market and original key.
async function getReceiptProof(db,{actorUserId,actorRole,marketCode,idempotencyKey}) {
  const authz=await authorize(db,{actorUserId,actorRole,marketCode});
  if(typeof idempotencyKey!=='string'||!idempotencyKey||idempotencyKey.length>200)
    throw err('LOCAL_STOCK_IDEMPOTENCY_KEY_REQUIRED','Clé de réception requise.',400);
  const {rows:[row]}=await db.query(
    `SELECT payload_after FROM market_delegation_audit
       WHERE market_id=$1::uuid AND correlation_id=$2 AND actor_user_id=$3::uuid
         AND action='LOCAL_STOCK_RECEIPT' LIMIT 1`,
    [authz.market_id,idempotencyKey,actorUserId]);
  if(!row?.payload_after)throw err('LOCAL_STOCK_RECEIPT_NOT_FOUND','Réception introuvable.',404);
  return {market:{code:authz.market_code},idempotency_key:idempotencyKey,receipt:row.payload_after};
}

async function setExposure(db, { actorUserId, actorRole, marketCode, productId, exposure, correlationId = null }) {
  const authz = await authorize(db, { actorUserId, actorRole, marketCode });
  await require('./catalog-market-exposure-service').assertMarketProduct(db, productId, authz.market_id);
  if (!['ENABLED', 'DISABLED'].includes(exposure)) {
    throw err('LOCAL_STOCK_EXPOSURE_INVALID', 'commercial_exposure doit valoir ENABLED ou DISABLED.', 400);
  }
  const before = await localStock.getLocalStock(productId, authz.market_id, POOL_LOCATION);
  if (!before) throw err('LOCAL_STOCK_NOT_FOUND', 'Aucun stock local déclaré pour ce produit.', 404);
  const row = await localStock.setLocalStockExposure(productId, authz.market_id, exposure, POOL_LOCATION);
  await audit(db, {
    actorUserId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: CAPABILITY, action: exposure === 'ENABLED' ? 'LOCAL_STOCK_EXPOSED' : 'LOCAL_STOCK_HIDDEN',
    before: { commercial_exposure: before.commercial_exposure }, after: { product_id: productId, commercial_exposure: row.commercial_exposure },
    correlationId,
  });
  return row;
}

module.exports = { searchReceivableProducts, declareReceipt, getReceiptProof, setExposure, listMarketStock, POOL_LOCATION, CAPABILITY };
