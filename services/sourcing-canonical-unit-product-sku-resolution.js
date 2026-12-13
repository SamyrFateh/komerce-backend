/**
 * @komerce-arch
 * @role          sourcing-canonical-unit-product-sku-resolution
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        product_sku_id
 * @outputs       exact_canonical_unit_resolution
 * @depends       db.js, services/sourcing-catalog-product-linkage.js, services/sourcing-canonical-unit-projection.js, services/suppliers/supplier-order-identity.js
 * @used-by       services/suppliers/canonical-unit-purchasing-gate.js
 * @db-read       product_skus, sourcing_canonical_entities, sourcing_canonical_entity_refs, sourcing_sources, sourcing_resolution_bindings, sourcing_observations, sourcing_captures, supplier_catalog_imports
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_CANONICAL_UNIT_PURCHASING.md
 * @impact-areas  sourcing, purchasing
 * @version       2026-09
 */
'use strict';

const db = require('../db');
const linkage = require('./sourcing-catalog-product-linkage');
const projection = require('./sourcing-canonical-unit-projection');
const { identitiesMatch } = require('./suppliers/supplier-order-identity');

const STATUS = Object.freeze({
  RESOLVED: 'RESOLVED',
  NO_UNIT: 'NO_UNIT',
  AMBIGUOUS_PRODUCT: 'AMBIGUOUS_PRODUCT',
  AMBIGUOUS_UNIT: 'AMBIGUOUS_UNIT',
  NO_SUPPLIER_IDENTITY: 'NO_SUPPLIER_IDENTITY',
  INACTIVE_UNIT: 'INACTIVE_UNIT',
});

const REF_PRIORITY = Object.freeze([
  'supplier_unit_ref',
  'unit.source_ref',
  'source_ref',
  'supplier_variant_id',
  'supplier_sku',
]);

function normalizeProvider(value) {
  return String(value || '').trim().toLowerCase() || null;
}

function providerFromNamespace(namespace) {
  const parts = String(namespace || '').trim().toLowerCase().split(':').filter(Boolean);
  if (!parts.length) return null;
  return parts[0] === 'api' ? (parts[1] || null) : parts[0];
}

function providerForRef(unit, ref) {
  const provenance = unit.provenance || [];
  const source = provenance.find((item) => String(item.source_id) === String(ref.namespace));
  return normalizeProvider(source?.adapter_type) || providerFromNamespace(ref.namespace);
}

function selectExactUnitRef(unit, refs, provider, qualifiedNamespaces = []) {
  const allowedValues = new Set(refs.map(String));
  const candidates = (unit.identity?.deterministic_refs || []).filter((ref) => {
    if (!allowedValues.has(String(ref.value))) return false;
    if (provider && providerForRef(unit, ref) !== provider && !qualifiedNamespaces.includes(ref.namespace)) return false;
    return REF_PRIORITY.includes(String(ref.kind));
  });
  candidates.sort((a, b) =>
    REF_PRIORITY.indexOf(String(a.kind)) - REF_PRIORITY.indexOf(String(b.kind))
    || String(a.namespace).localeCompare(String(b.namespace))
    || String(a.value).localeCompare(String(b.value))
  );
  return candidates[0] || null;
}

async function resolveCanonicalUnitForProductSku(productSkuId, query = db.query.bind(db), {
  productLinkageFn = linkage.findCanonicalProductIdsForCatalogProduct,
  projectionFn = projection.collectCanonicalUnitProjectionById,
} = {}) {
  const skuResult = await query(`
    SELECT id, product_id, supplier_sku, supplier_unit_ref,
           supplier_order_identity, stock, price_kmf, is_active, source
      FROM product_skus WHERE id = $1
  `, [productSkuId]);
  const sku = skuResult.rows?.[0];
  if (!sku) return { status: STATUS.NO_UNIT, product_sku_id: productSkuId };

  const canonicalProductIds = await productLinkageFn(sku.product_id, query);
  if (!canonicalProductIds.length) {
    return { status: STATUS.NO_UNIT, product_sku_id: productSkuId, legacy_sku: sku };
  }
  if (canonicalProductIds.length > 1) {
    return {
      status: STATUS.AMBIGUOUS_PRODUCT,
      product_sku_id: productSkuId,
      canonical_product_ids: [...canonicalProductIds].sort(),
      legacy_sku: sku,
    };
  }

  const refs = [...new Set([sku.supplier_unit_ref, sku.supplier_sku].filter(Boolean).map(String))];
  if (!refs.length) return { status: STATUS.NO_UNIT, product_sku_id: productSkuId, legacy_sku: sku };
  const legacyProvider = normalizeProvider(sku.supplier_order_identity?.provider);
  const human = ['local', 'whatsapp'].includes(legacyProvider);
  const legacyIdentity = sku.supplier_order_identity;
  const qualifiedManual = human && sku.supplier_unit_ref && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(legacyIdentity?.payload?.supplier_id || ''));
  // Ingestion mode is distinct from execution provider. Manual/CSV evidence is only eligible
  // when the bound observation, import's operating supplier and exact sold unit all agree.
  const unitResult = await query(`
    SELECT unit.canonical_entity_id, array_agg(DISTINCT source.source_id) AS matched_namespaces
      FROM sourcing_canonical_entities unit
      JOIN sourcing_canonical_entities offer ON offer.canonical_entity_id = unit.parent_entity_id
      JOIN sourcing_canonical_entity_refs ref ON ref.canonical_entity_id = unit.canonical_entity_id
      JOIN sourcing_sources source ON source.source_id = ref.source_id
     WHERE unit.grain::text = 'unit' AND unit.status = 'active'
       AND offer.grain::text = 'offer' AND offer.status = 'active'
       AND offer.parent_entity_id = $1::uuid
       AND ref.ref_kind IN ('unit.source_ref', 'source_ref', 'supplier_unit_ref', 'supplier_sku', 'supplier_variant_id')
       AND ref.ref_value = ANY($2::text[])
       AND ($3::text IS NULL OR lower(source.adapter_type) = $3 OR (
         $4::jsonb IS NOT NULL AND source.adapter_type IN ('manual','csv')
         AND ref.ref_value = $5::text
         AND EXISTS (
           SELECT 1 FROM sourcing_resolution_bindings rb
           JOIN sourcing_observations ob ON ob.observation_id = rb.observation_id
           JOIN sourcing_captures cap ON cap.capture_id = ob.capture_id
           JOIN supplier_catalog_imports imp ON imp.id::text = cap.stats->>'import_id'
          WHERE rb.canonical_entity_id = unit.canonical_entity_id AND rb.ended_at IS NULL
            AND ob.grain::text = 'unit' AND cap.source_id = source.source_id
            AND cap.status IN ('complete','partial')
            AND imp.supplier_id::text = $4::jsonb->'payload'->>'supplier_id'
            AND ob.normalized->'supplier_order_identity' = $4::jsonb
            AND ob.normalized->>'supplier_unit_ref' = $5::text
         )
       ))
     GROUP BY unit.canonical_entity_id
     ORDER BY unit.canonical_entity_id
  `, [canonicalProductIds[0], refs, legacyProvider, qualifiedManual ? JSON.stringify(legacyIdentity) : null, qualifiedManual ? sku.supplier_unit_ref : null]);

  const unitIds = (unitResult.rows || []).map((row) => row.canonical_entity_id);
  if (!unitIds.length) return { status: STATUS.NO_UNIT, product_sku_id: productSkuId, legacy_sku: sku };
  if (unitIds.length > 1) {
    return { status: STATUS.AMBIGUOUS_UNIT, product_sku_id: productSkuId, canonical_unit_ids: unitIds, legacy_sku: sku };
  }

  const unit = await projectionFn(unitIds[0], query);
  if (!unit) return { status: STATUS.NO_UNIT, product_sku_id: productSkuId, legacy_sku: sku };
  const state = unit.current_state || {};
  if (state.is_active === false || ['deleted', 'removed', 'inactive'].includes(String(state.availability || '').toLowerCase())) {
    return { status: STATUS.INACTIVE_UNIT, product_sku_id: productSkuId, canonical_unit: unit, legacy_sku: sku };
  }
  if (!state.supplier_order_identity) {
    return { status: STATUS.NO_SUPPLIER_IDENTITY, product_sku_id: productSkuId, canonical_unit: unit, legacy_sku: sku };
  }

  const canonicalProvider = normalizeProvider(state.supplier_order_identity?.provider);
  if (legacyProvider && canonicalProvider && legacyProvider !== canonicalProvider) {
    return { status: STATUS.NO_SUPPLIER_IDENTITY, reason: 'PROVIDER_MISMATCH', product_sku_id: productSkuId, canonical_unit: unit, legacy_sku: sku };
  }
  if (human && !identitiesMatch(state.supplier_order_identity, legacyIdentity)) {
    return { status: STATUS.NO_SUPPLIER_IDENTITY, reason: 'SUPPLIER_IDENTITY_MISMATCH', product_sku_id: productSkuId, canonical_unit: unit, legacy_sku: sku };
  }
  const namespaces = qualifiedManual ? (unitResult.rows[0].matched_namespaces || []) : [];
  const exactRef = selectExactUnitRef(unit, human && sku.supplier_unit_ref ? [sku.supplier_unit_ref] : refs, canonicalProvider || legacyProvider, namespaces);
  if (!exactRef) {
    return { status: STATUS.NO_SUPPLIER_IDENTITY, reason: 'UNIT_REF_NOT_PROVEN', product_sku_id: productSkuId, canonical_unit: unit, legacy_sku: sku };
  }

  return {
    status: STATUS.RESOLVED,
    product_sku_id: productSkuId,
    canonical_unit_id: unit.canonical_unit_id,
    supplier_unit_ref: exactRef.value,
    supplier_order_identity: state.supplier_order_identity,
    canonical_unit: unit,
    legacy_sku: sku,
  };
}

module.exports = { STATUS, resolveCanonicalUnitForProductSku, _selectExactUnitRef: selectExactUnitRef };
