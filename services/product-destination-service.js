/**
 * @komerce-arch
 * @role          product-destination-service
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        db_or_transaction_executor, product_ref, enabled, excluded_sku_ids, server_resolved_actor
 * @outputs       product_destination_eligibility
 * @depends       db.js, services/supplier-source-resolution.js
 * @used-by       routes/admin-catalog-workspace.js
 * @db-read       products, product_skus, product_suppliers, suppliers, product_destination_eligibility
 * @db-write      product_destination_eligibility
 * @db-txn        caller_transaction_preserved
 * @doctrine      missing_eligibility_is_disabled, catalog_stays_unique_exposure_is_projection, eligibility_is_not_availability
 * @impact-areas  catalog, admin-dashboard
 * @version       2027-01
 */
'use strict';

const db = require('../db');
const { hasEligibleSourceSql, realSupplierSql } = require('./supplier-source-resolution');

const DESTINATION = 'FR';
// Circuit du Hub de Dubaï : source centrale admissible ; jamais un fournisseur de marché ni un stock local seul.
const HUB_SOURCED = `(${hasEligibleSourceSql({ productSql: 'p.id' })} OR ${realSupplierSql('p.id', 'NULL::text', 'p.procurement_supplier_id')})`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  throw err;
}

async function productId(executor, productRef) {
  const { rows: [product] } = await executor.query('SELECT id FROM products WHERE product_ref = $1', [String(productRef || '')]);
  if (!product) fail(404, 'product_not_found', 'Produit introuvable.');
  return product.id;
}

async function view(executor, id, productRef, row) {
  const { rows } = await executor.query(
    `SELECT id, sku, variant_combo FROM product_skus
      WHERE product_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 100`, [id]);
  return {
    skus: rows.map(item => ({
      id: item.id,
      label: Object.values(item.variant_combo || {}).join(' · ') || item.sku || 'Unité',
    })),
    product_ref: productRef,
    destination: DESTINATION,
    decided: Boolean(row), // faux = pas encore étudié, à distinguer d'un refus
    enabled: row ? row.enabled === true : false,
    excluded_sku_ids: row ? row.excluded_sku_ids : [],
  };
}

/** Autorisation d'un produit pour la France. Absence de ligne = non autorisé (fail-closed). */
async function read(productRef, executor = db) {
  const id = await productId(executor, productRef);
  const { rows: [row] } = await executor.query(
    'SELECT enabled, excluded_sku_ids FROM product_destination_eligibility WHERE product_id = $1 AND destination_code = $2',
    [id, DESTINATION]);
  return view(executor, id, productRef, row);
}

/** Décision de la Direction. N'expose, ne tarife et ne rend rien disponible. */
async function decide(productRef, body, actorId, executor = db) {
  const { enabled, excluded_sku_ids: excluded = [] } = body || {};
  if (typeof enabled !== 'boolean') fail(400, 'destination_enabled_required', 'Indiquez si le produit est autorisé.');
  if (!Array.isArray(excluded) || !excluded.every(id => typeof id === 'string' && UUID.test(id))) {
    fail(400, 'destination_excluded_skus_invalid', 'Liste de variantes exclues invalide.');
  }
  const id = await productId(executor, productRef);
  const unique = [...new Set(excluded.map(sku => sku.toLowerCase()))];
  if (unique.length) {
    const { rows: [found] } = await executor.query(
      'SELECT COUNT(*)::int AS n FROM product_skus WHERE product_id = $1 AND id = ANY($2::uuid[])', [id, unique]);
    if (found.n !== unique.length) fail(400, 'destination_excluded_skus_invalid', 'Une variante n’appartient pas à ce produit.');
  }
  if (enabled) {
    const { rows: [hub] } = await executor.query(`SELECT 1 AS ok FROM products p WHERE p.id = $1 AND ${HUB_SOURCED}`, [id]);
    if (!hub) fail(409, 'destination_hub_source_required', 'Ce produit ne passe pas par le Hub de Dubaï : livraison France impossible.');
  }
  const { rows: [row] } = await executor.query(
    `INSERT INTO product_destination_eligibility (product_id, destination_code, enabled, excluded_sku_ids, decided_by)
     VALUES ($1, $2, $3, $4::uuid[], $5)
     ON CONFLICT (product_id, destination_code)
     DO UPDATE SET enabled = EXCLUDED.enabled, excluded_sku_ids = EXCLUDED.excluded_sku_ids,
                   decided_by = EXCLUDED.decided_by, decided_at = now()
     RETURNING enabled, excluded_sku_ids`,
    [id, DESTINATION, enabled, unique, actorId]);
  return view(executor, id, productRef, row);
}

/** Décision groupée depuis la liste. Conserve les variantes exclues ; rend les produits refusés (hors Hub ou inconnus). */
async function decideMany(body, actorId, executor = db) {
  const { enabled, product_refs: refs } = body || {};
  if (typeof enabled !== 'boolean') fail(400, 'destination_enabled_required', 'Indiquez si les produits sont autorisés.');
  if (!Array.isArray(refs) || !refs.length || refs.length > 100 || !refs.every(ref => typeof ref === 'string' && ref)) {
    fail(400, 'destination_products_invalid', 'Sélectionnez de 1 à 100 produits.');
  }
  const unique = [...new Set(refs)];
  const { rows } = await executor.query(
    `WITH saved AS (
       INSERT INTO product_destination_eligibility (product_id, destination_code, enabled, decided_by)
       SELECT p.id, $2, $3, $4 FROM products p
        WHERE p.product_ref = ANY($1::text[]) AND ($3 = FALSE OR ${HUB_SOURCED})
       ON CONFLICT (product_id, destination_code)
       DO UPDATE SET enabled = EXCLUDED.enabled, decided_by = EXCLUDED.decided_by, decided_at = now()
       RETURNING product_id)
     SELECT p.product_ref FROM saved JOIN products p ON p.id = saved.product_id`,
    [unique, DESTINATION, enabled, actorId]);
  const updated = rows.map(row => row.product_ref);
  return { enabled, updated, refused: unique.filter(ref => !updated.includes(ref)) };
}

module.exports = { read, decide, decideMany };
