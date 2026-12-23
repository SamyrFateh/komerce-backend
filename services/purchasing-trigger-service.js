/**
 * @komerce-arch
 * @role          purchasing-trigger-service
 * @domain        purchasing
 * @layer         service
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db, services/notification-service.js, services/hub-reference.js, services/purchase-line-snapshot.js, services/purchasing-grouped-service.js, services/supplier-source-resolution.js, services/supplier-execution-persistence.js, services/suppliers/supplier-order-identity.js, services/suppliers/canonical-unit-purchasing-gate.js, services/suppliers/procurement-execution-boundary.js, services/suppliers/execution-adapter-registry.js, services/purchasing-retry-service.js, utils/logger.js
 * @used-by       routes/cash.js, routes/purchasing.js
 * @db-read       order_items, orders, product_skus, product_suppliers, products, purchase_lines, suppliers
 * @db-write      alerts, purchase_lines, purchasing_retry_state
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change, docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md, docs/doctrine/DOCTRINE_PROCUREMENT_FULFILLMENT.md, docs/doctrine/DOCTRINE_CANONICAL_UNIT_PURCHASING.md
 * @impact-areas  purchasing, supplier-integration
 */

'use strict';

const db = require('../db');
const { notifyText } = require('../services/notification-service');
const { createAlert } = require('../utils/alerts');
const {
  requireSupplierMoney,
  loadExactSoldSku,
  resolveExactSkuProcurementReadiness,
  resolveLocalRecipeSkuSnapshot,
  buildPurchaseTarget,
  buildManualCatalogPurchaseTarget,
  insertOpenPurchaseLine,
  findItemCoverage,
  resolveProcurementHubRef,
} = require('./purchase-line-snapshot');
const localRecipe=require('./g6-local-recipe-scope-guard');
const { resolveSupplierSource, SOURCE_STATUS } = require('./supplier-source-resolution');
const { shared: { assertCommercialPurchaseItem, commercialRead } } = require('./purchasing-grouped-service');
const { hasRetryState, recordFailure, recordSuccess } = require('./purchasing-retry-service');
const log = require('../utils/logger').child({ module: 'purchasing-trigger' });

async function notifyAdminNoSupplier(order, item) {
  const msg = [
    '⚠️ KOMERCE — Sourcing requis',
    `Commande : ${order.reference}`,
    `Produit : ${item.product_name} (x${item.quantity})`,
    `Catégorie : ${item.category}`,
    '',
    'Aucun fournisseur mappé pour ce produit.',
    '→ Sourcer manuellement et mapper via /api/purchasing/suppliers/:id/map',
  ].join('\n');
  if (order.simulation_scope!==localRecipe.SCOPE && process.env.ADMIN_PHONE) {
    notifyText(process.env.ADMIN_PHONE, msg, 'sourcing_alert', order.id).catch(err => log.error({ err }, 'Notification sourcing_alert failed'));
  }
  log.warn('[PURCHASING] Aucun fournisseur pour produit:', item.product_name, '— commande:', order.reference);
}

// Résolution via la fonction partagée (services/supplier-source-resolution.js) : association active la plus
// prioritaire pour le produit et la plateforme du SKU vendu. Non résolue → null (« Sourcing requis ») ;
// ambiguë ou provider interdit → erreur explicite, jamais de choix arbitraire.
async function loadSupplierMapping(client, item, exactSku) {
  const provider = exactSku?.supplier_order_identity?.provider || null;
  const knownManualSupplier = ['local','whatsapp'].includes(provider);
  const requiredSupplierId = knownManualSupplier ? exactSku.supplier_order_identity.payload?.supplier_id : null;
  if (knownManualSupplier && (typeof requiredSupplierId !== 'string' || !requiredSupplierId.trim())) {
    throw Object.assign(new Error('Identité du fournisseur réel absente de l’unité vendue.'), {code:'PURCHASE_QUALIFIED_SUPPLIER_REQUIRED'});
  }
  const res = await resolveSupplierSource(client, {
    productId: item.product_id,
    provider,
    assignedSupplierId: item.procurement_supplier_id || null,
    requiredSupplierId,
  });
  if (res.status === SOURCE_STATUS.RESOLVED) return res.mapping;
  if (res.status === SOURCE_STATUS.UNRESOLVED) return null;
  const err = new Error(`SUPPLIER_SOURCE_${res.status}: produit ${item.product_id}, provider ${provider || 'n/a'}`);
  err.code = `SUPPLIER_SOURCE_${res.status}`;
  throw err;
}

async function alertItemFailure(client, orderId, item, savepointIdx, itemErr) {
  await client.query(`ROLLBACK TO SAVEPOINT po_item_${savepointIdx}`).catch(() => {});
  log.error({ err: itemErr, order_id: orderId, product_id: item.product_id, sku_id: item.sku_id || null }, '[PURCHASING] Erreur création ligne achat');
  // Lot B : une relance qui echoue ne recree pas l'alerte (une seule au premier echec).
  let alreadyAlerted = false;
  try {
    await client.query(`SAVEPOINT po_item_${savepointIdx}_known`);
    alreadyAlerted = await hasRetryState(client, item.id);
    await client.query(`RELEASE SAVEPOINT po_item_${savepointIdx}_known`);
  } catch (_) {
    await client.query(`ROLLBACK TO SAVEPOINT po_item_${savepointIdx}_known`).catch(() => {});
  }
  if (!alreadyAlerted) try {
    await client.query(`SAVEPOINT po_item_${savepointIdx}_alert`);
    await createAlert(client, {
      type: 'purchasing_po_creation_failed', entityType: 'order', entityId: orderId, severity: 'medium',
      title: `PO creation failed — order ${orderId} product ${item.product_name}`,
      description: `product_id=${item.product_id} sku_id=${item.sku_id || 'none'} error=${itemErr.message}`,
    });
    await client.query(`RELEASE SAVEPOINT po_item_${savepointIdx}_alert`);
  } catch (alertErr) {
    await client.query(`ROLLBACK TO SAVEPOINT po_item_${savepointIdx}_alert`).catch(() => {});
    log.error(`[PURCHASING] alert insert failed for ${item.product_name}:`, alertErr.message);
  }
  // Lot B : etat de relance borne (best-effort, jamais bloquant pour le flux d'achat).
  try {
    await client.query(`SAVEPOINT po_item_${savepointIdx}_retry`);
    await recordFailure(client, { orderId, itemId: item.id, productId: item.product_id, error: itemErr });
    await client.query(`RELEASE SAVEPOINT po_item_${savepointIdx}_retry`);
  } catch (retryErr) {
    await client.query(`ROLLBACK TO SAVEPOINT po_item_${savepointIdx}_retry`).catch(() => {});
    log.error({ err: retryErr }, '[PURCHASING] etat de relance non enregistre');
  }
}

// Lot B : tout article non en erreur sur ce passage n'a plus d'etat de relance a suivre.
async function settleRetryState(client, orderId, items, results) {
  try {
    await client.query('SAVEPOINT po_retry_settle');
    for (let i = 0; i < items.length; i += 1) {
      if (results[i] && results[i].status !== 'error') await recordSuccess(client, items[i].id);
    }
    await client.query('RELEASE SAVEPOINT po_retry_settle');
  } catch (err) {
    await client.query('ROLLBACK TO SAVEPOINT po_retry_settle').catch(() => {});
    log.error({ err, order_id: orderId }, '[PURCHASING] nettoyage etat de relance echoue');
  }
}

/**
 * Besoin d'achat (P0-5) : un seul chemin. Chaque article IMPORT payé devient exactement UNE ligne d'achat
 * OUVERTE (sans PO), regroupée ensuite par le Hub. Aucune PO par commande, aucun appel fournisseur,
 * aucune notification d'achat : l'engagement passe par les PO regroupées (préparation → validation → envoi).
 * SKU exact (id vendu) : identité + prix canoniques figés. Sinon : mapping fournisseur manuel (prix éventuellement
 * inconnu, exigé à la confirmation). Rejeu idempotent : un article déjà couvert n'est jamais racheté.
 */
function buildOpenSnapshot(ps, exactSku, canonicalMoney) {
  if (ps?.system_key === 'central_hub' || exactSku?.manualCatalogSku) {
    throw Object.assign(new Error('Achat fournisseur refusé : identité commerciale exacte requise.'), { code: 'PURCHASE_QUALIFIED_SUPPLIER_REQUIRED' });
  }
  if (exactSku && canonicalMoney) {
    return { ...buildPurchaseTarget(ps, exactSku, canonicalMoney), productSkuId: exactSku.id };
  }
  const money = requireSupplierMoney({ supplier_unit_price: Number(ps.supplier_price_aed), supplier_currency: 'AED' });
  return {
    purchaseTarget: ps, money, unitPriceAed: money ? money.amount : null,
    supplierUnitRef: null, supplierOrderIdentity: null, productSkuId: null,
  };
}

// Juste après l'encaissement, les traitements qui suivent le paiement (facture, fidélité) tiennent brièvement la
// commande. Une collision passagère est relue pendant une seconde au plus ; au-delà, l'alerte et la relance prennent le relais.
const BUSY_RETRIES = 5;
const BUSY_WAIT_MS = 200;
async function readCommercialState(client, savepointIdx, itemId, orderId) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await commercialRead(client, `
    SELECT oi.id AS commercial_item_id, o.id AS commercial_order_id, oi.fulfillment_source,
           o.status::text AS order_status, o.payment_status::text AS payment_status,
           to_jsonb(o)->>'payment_mode' AS payment_mode
      FROM order_items oi JOIN orders o ON o.id=oi.order_id
     WHERE oi.id=$1 AND o.id=$2 FOR SHARE OF o,oi NOWAIT
        `, [itemId, orderId]);
    } catch (err) {
      if (err.code !== 'PURCHASE_COMMERCIAL_STATE_BUSY' || attempt >= BUSY_RETRIES) throw err;
      await client.query(`ROLLBACK TO SAVEPOINT po_item_${savepointIdx}`);
      await new Promise((resolve) => { setTimeout(resolve, BUSY_WAIT_MS); });
    }
  }
}

/**
 * @param {string} orderId
 * @param {object} [options]
 * @param {object} [options.context] Transmis à la readiness du SKU exact (seam de test). Vide par défaut.
 */
async function triggerPurchasing(orderId, options = {}) {
  const readinessContext = options.context || {};
  const results = [];
  const { rows: [order] } = await db.query(`SELECT o.* FROM orders o WHERE o.id = $1`, [orderId]);
  if (!order) throw new Error(`Commande introuvable : ${orderId}`);
  const { rows: items } = await db.query(`
    SELECT oi.*, p.name AS product_name, p.category, p.price_aed, p.procurement_supplier_id
    FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1
  `, [orderId]);

  // 1) HORS TRANSACTION (autocommit, avant le BEGIN) : tout ce qui est lent ou sans besoin du verrou (SKU exact,
  //    readiness canonique, résolution fournisseur). La connexion n'est jamais « idle in transaction » pendant ce
  //    calcul : une readiness lente ne peut plus déclencher idle_in_transaction_session_timeout. Lecture seule,
  //    résultats rejoués sous verrou dans la transaction courte ci-dessous.
  // 2) TRANSACTION COURTE : uniquement les écritures (couverture, ligne d'achat, alerte d'échec).
  //    Les notifications sortantes sont collectées et envoyées APRÈS le COMMIT.
  const afterCommit = [];
  const client = await db.getClient();
  let releaseErr = null;
  // Une coupure de connexion (avant ou pendant la transaction) ne doit jamais devenir une exception non rattrapée.
  const onClientError = (err) => { releaseErr = releaseErr || err; log.error({ err }, '[PURCHASING] erreur de connexion'); };
  client.on('error', onClientError);
  try {
    const prepared = [];
    for (const item of items) {
      if (item.fulfillment_source === 'LOCAL_STOCK') { prepared.push({ local: true }); continue; }
      const prep = { exactSku: null, canonicalMoney: null, ps: null, readinessErr: null, supplierErr: null };
      try {
        prep.exactSku = await loadExactSoldSku(client, item);
        prep.canonicalMoney = order.simulation_scope===localRecipe.SCOPE
          ? await resolveLocalRecipeSkuSnapshot(client,orderId,prep.exactSku,item.quantity)
          : prep.exactSku && !prep.exactSku.manualCatalogSku
            ? await resolveExactSkuProcurementReadiness(client, prep.exactSku, item.quantity, readinessContext)
            : null;
      } catch (e) { prep.readinessErr = e; }
      if (!prep.readinessErr) {
        try { prep.ps = await loadSupplierMapping(client, item, prep.exactSku); } catch (e) { prep.supplierErr = e; }
      }
      prepared.push(prep);
    }
    await client.query('BEGIN');
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      const prep = prepared[idx];
      await client.query(`SAVEPOINT po_item_${idx}`);

      if (prep.local) {
        results.push({ item: item.product_name, status: 'local_stock_no_purchase', purchase_order_id: null });
        await client.query(`RELEASE SAVEPOINT po_item_${idx}`);
        continue;
      }

      if (prep.readinessErr) {
        await client.query(`ROLLBACK TO SAVEPOINT po_item_${idx}`).catch(() => {});
        await alertItemFailure(client, orderId, item, idx, prep.readinessErr);
        results.push({ item: item.product_name, status: 'error', error: prep.readinessErr.message });
        continue;
      }

      try {
        if (prep.supplierErr) throw prep.supplierErr;
        if (!prep.ps) {
          afterCommit.push(() => notifyAdminNoSupplier(order, item));
          results.push({ item: item.product_name, status: 'no_supplier', purchase_order_id: null });
          await client.query(`RELEASE SAVEPOINT po_item_${idx}`);
          continue;
        }
        // Read the authoritative order again inside the short write transaction.
        // Never create a need from the pre-read snapshot if payment or order changed.
        const { rows: [current] } = await readCommercialState(client, idx, item.id, orderId);
        if (!current) throw Object.assign(new Error('Article de commande indisponible'),{status:409,code:'ORDER_ITEM_NOT_FOUND'});
        await assertCommercialPurchaseItem(client,current);
        const coverage = await findItemCoverage(client, item);
        if (coverage) {
          results.push({ item: item.product_name, status: 'already_exists', purchase_order_id: coverage.id || null, purchase_order_status: coverage.status || null });
          await client.query(`RELEASE SAVEPOINT po_item_${idx}`);
          continue;
        }
        const snapshot = buildOpenSnapshot(prep.ps, prep.exactSku, prep.canonicalMoney);
        const line = await insertOpenPurchaseLine(client, { item, ps: prep.ps, snapshot, quantity: item.quantity });
        results.push({ item: item.product_name, status: 'line_opened', purchase_order_id: null, purchase_line_id: line.id });
        await client.query(`RELEASE SAVEPOINT po_item_${idx}`);
      } catch (itemErr) {
        await client.query(`ROLLBACK TO SAVEPOINT po_item_${idx}`).catch(() => {});
        await alertItemFailure(client, orderId, item, idx, itemErr);
        results.push({ item: item.product_name, status: 'error', error: itemErr.message });
      }
    }
    await settleRetryState(client, orderId, items, results);
    await client.query('COMMIT');
  } catch (globalErr) {
    releaseErr = releaseErr || globalErr;
    await client.query('ROLLBACK').catch(() => {});
    throw globalErr;
  } finally {
    client.removeListener('error', onClientError);
    client.release(releaseErr || undefined);
  }

  // 3) APRÈS COMMIT : notifications (jamais bloquantes pour le résultat métier).
  for (const send of afterCommit) {
    try { await send(); } catch (err) { log.error({ err }, '[PURCHASING] notification post-commit échouée'); }
  }

  const opened = results.filter((r) => r.status === 'line_opened');
  if (opened.length > 0) log.info(`[PURCHASING] Commande ${orderId} — ${opened.length} besoin(s) d'achat ouvert(s)`);
  return { purchase_orders: results };
}

module.exports = { triggerPurchasing, _requireSupplierMoney: requireSupplierMoney };
