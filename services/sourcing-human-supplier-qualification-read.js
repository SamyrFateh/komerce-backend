/**
 * @komerce-arch
 * @role          sourcing-human-supplier-qualification-read
 * @domain        sourcing
 * @layer         service
 * @criticality   medium
 * @inputs        supplier_id (optionnel)
 * @outputs       listes de choix (fournisseurs humains, unités mappées) et état de qualification relu
 * @depends       db.js, utils/recipe-data.js
 * @used-by       routes/admin-sourcing-workspace.js
 * @db-read       suppliers, product_suppliers, products, product_skus
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md
 * @impact-areas  sourcing, admin-dashboard
 * @version       2026-12
 */
'use strict';

const db = require('../db');
const { isRecipeSupplierName } = require('../utils/recipe-data');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENCIES = ['AED', 'EUR', 'USD', 'KMF', 'PLN', 'XAF'];

function comboLabel(combo) {
  if (!combo || typeof combo !== 'object' || Array.isArray(combo)) return null;
  const parts = Object.entries(combo).map(([k, v]) => `${k} : ${v}`);
  return parts.length ? parts.join(', ') : null;
}

async function readQualificationOptions({ supplier_id: supplierId } = {}, q = db) {
  const { rows: suppliers } = await q.query(
    `SELECT id, name, lower(platform) AS platform FROM suppliers
      WHERE is_active = TRUE AND deleted_at IS NULL AND lower(platform) IN ('local','whatsapp')
        AND system_key IS DISTINCT FROM 'central_hub' AND owner_scope IS NULL
      ORDER BY lower(name), id LIMIT 500`);
  const out = {
    scope: 'human_supplier_qualification',
    currencies: CURRENCIES,
    suppliers: suppliers.map((s) => ({ supplier_id: s.id, name: s.name, provider: s.platform, recipe: isRecipeSupplierName(s.name) })),
    units: [],
  };
  if (supplierId == null || supplierId === '') return out;
  if (!UUID.test(String(supplierId)) || !suppliers.some((s) => s.id === String(supplierId).toLowerCase())) {
    return { ...out, supplier_error: 'supplier_not_human' };
  }
  const { rows } = await q.query(
    `SELECT p.product_ref, p.name, k.sku, k.variant_combo,
            (k.supplier_order_identity->>'provider') AS identity_provider,
            (k.supplier_order_identity->'payload'->>'supplier_id') AS identity_supplier
       FROM product_suppliers ps
       JOIN products p ON p.id = ps.product_id
       JOIN product_skus k ON k.product_id = p.id AND k.is_active = TRUE
      WHERE ps.supplier_id = $1 AND ps.is_active = TRUE AND ps.deleted_at IS NULL
      ORDER BY p.product_ref, k.sku LIMIT 300`, [String(supplierId).toLowerCase()]);
  out.units = rows.map((r) => ({
    product_ref: r.product_ref,
    product_name: r.name,
    sku: r.sku,
    option_label: comboLabel(r.variant_combo),
    qualified: ['local', 'whatsapp'].includes(r.identity_provider) && r.identity_supplier === String(supplierId).toLowerCase(),
  }));
  return out;
}

module.exports = { readQualificationOptions, CURRENCIES };
