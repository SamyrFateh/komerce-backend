/**
 * @komerce-arch
 * @role          catalog-certification
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        canonical catalog candidate facts
 * @outputs       versioned certification verdict and reasons
 * @depends       services/product-publication-guard.js, utils/certification-accounting.js
 * @used-by       services/catalog-approval.js, scripts/catalog-e2e-712-acceptance.js, scripts/catalog-refinery-final-acceptance.js
 * @db-read       boutique_categories, boutique_subcategories, catalog_media, product_market_exposure, product_skus, products, sourcing_candidates, product_suppliers, suppliers
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_CERTIFICATION_CATALOGUE_SOURCING.md
 * @impact-areas  catalog, sourcing, staging-e2e, ci
 * @version       2026-09-v1
 */
'use strict';

const { validatePublicationUpdate } = require('./product-publication-guard');
const { evaluateQualifiedSupplierOffer } = require('./catalog-qualified-supplier-offer');
const { skuSourceResolvedSql, eligibleSourceFromWhereSql } = require('./supplier-source-resolution');
const { inspectMediaSet } = require('./catalog-media-visual-fr-proof');
const { reconcileCertificationBatch } = require('../utils/certification-accounting');

const CATALOG_CERTIFICATION_VERSION = 'catalog-certification-v1';
const ACCEPTED_SOURCING_DECISIONS = Object.freeze(['TEST', 'PRIORITY']);

function nonEmpty(value) {
  return String(value || '').trim().length > 0;
}

function sourceContractV2(row = {}) {
  return String(row?.normalized_source_contract?.schema_version || '') === '2';
}

function isCentralHubManualContract(row = {}) {
  const contract = row.normalized_source_contract || {};
  return row.source_supplier_system_key === 'central_hub'
    && contract.source_kind === 'central_hub_manual'
    && !Object.prototype.hasOwnProperty.call(contract, 'supplier_name')
    && !Object.prototype.hasOwnProperty.call(contract, 'supplier_product_id')
    && !Object.prototype.hasOwnProperty.call(contract, 'sellable_units');
}

function editorialReady(row = {}) {
  const locale = String(row.source_locale || '').trim().toLowerCase().replace('_', '-');
  const sourceAllowed = row.content_source === 'manual'
    || row.content_source === 'ai_enriched'
    || (row.content_source === 'connector_raw' && (locale === 'fr' || locale.startsWith('fr-')));
  return row.needs_review === false && sourceAllowed;
}

function evaluateCatalogProductCertification(row = {}, options = {}) {
  const reasons = [];
  const publicationGuard = options.publicationGuard || validatePublicationUpdate;
  const requireAcceptedSourcingDecision = options.requireAcceptedSourcingDecision !== false;
  const requireSourceIdentity = options.requireSourceIdentity !== false;
  const requireSourceContractV2 = options.requireSourceContractV2 !== false;
  const requireSupplierSku = options.requireSupplierSku !== false;
  const hubManual = isCentralHubManualContract(row);

  // Legacy Hub-coordinated sourcing is not a qualified commercial offer.
  // Owned inventory has its separate fulfilment path and no new supplier PO.
  if (row.source_supplier_system_key === 'central_hub'
      || row.normalized_source_contract?.source_kind === 'central_hub_manual') {
    reasons.push('catalog_real_supplier_required');
  }

  if (row.has_sourcing_candidate === true && !hubManual) {
    reasons.push(...evaluateQualifiedSupplierOffer(row));
  }

  if (requireSourceIdentity && !hubManual) {
    if (!nonEmpty(row.supplier_name)) reasons.push('supplier_name_missing');
    if (!nonEmpty(row.supplier_product_id)) reasons.push('supplier_product_id_missing');
  }

  // Circuit entièrement local (décision du propriétaire, 27/12/2026) : le verdict du sourcing mesure un import et exige sa douane.
  // Une exclusion reste bloquante ; la perte est refusée à l'activation du prix par le responsable du marché.
  const localCircuit = row.source_supplier_owner_scope === 'market'
    && String(row.sourcing_decision || '').toUpperCase() !== 'EXCLUDED';
  if (requireAcceptedSourcingDecision && !localCircuit
      && !ACCEPTED_SOURCING_DECISIONS.includes(String(row.sourcing_decision || '').toUpperCase())) {
    reasons.push('decision_not_accepted');
  }

  if (requireSourceContractV2 && !sourceContractV2(row)) reasons.push('source_contract_v2_missing');
  if (!nonEmpty(row.name)) reasons.push('name_missing');
  if (!nonEmpty(row.description)) reasons.push('description_missing');
  if (!editorialReady(row)) reasons.push('french_editorial_not_ready');

  if (!nonEmpty(row.category)) reasons.push('customs_category_missing');
  if (!nonEmpty(row.boutique_category_key)) reasons.push('boutique_category_missing');
  if (!nonEmpty(row.boutique_subcategory_key)) reasons.push('boutique_subcategory_missing');
  if (row.taxonomy_active !== true) reasons.push('boutique_taxonomy_inactive_or_invalid');

  if (Number(row.active_media || 0) < 1) reasons.push('media_missing');
  if (requireSupplierSku && !hubManual) {
    if (Number(row.active_supplier_skus || 0) < 1) reasons.push('active_supplier_sku_missing');
    if (Number(row.complete_supplier_skus || 0) !== Number(row.active_supplier_skus || 0)) {
      reasons.push('supplier_order_identity_incomplete');
    }
    // A technically complete SKU is still not orderable without an eligible
    // supplier mapping. Refuse publication instead of silently hiding it in Boutique.
    if (Number(row.unresolved_supplier_skus || 0) > 0) {
      reasons.push('supplier_mapping_missing');
    }
  }

  // A requalification is NOT a first publication; only the lifecycle and existing
  // market exposure checks differ. All source, commercial, editorial and media guards persist.
  if (options.requalification === true) {
    if (row.lifecycle_status !== 'active' || row.is_active !== true) reasons.push('not_active_revision');
  } else {
    if (row.lifecycle_status !== 'candidate' || row.is_active === true) reasons.push('not_inactive_candidate');
    if (Number(row.enabled_markets || 0) > 0) reasons.push('market_exposure_enabled');
  }

  const publication = publicationGuard({
    before: {
      ...row,
      is_active: false,
      is_available: false,
    },
    patch: { is_active: true, is_available: true },
    context: {
      catalogMediaCount: Number(row.active_media || 0),
      // Only source-linked, structurally certified catalogue drafts may defer
      // the global reference price. Market-local buyer activation stays gated.
      allowDeferredLocalPrice: row.has_sourcing_candidate === true,
    },
  });
  if (!publication.ok) reasons.push(`publication_guard:${publication.code}`);

  return {
    certification_version: CATALOG_CERTIFICATION_VERSION,
    certified: reasons.length === 0,
    reasons,
    publication_guard: publication.ok ? 'PASS' : publication.code,
  };
}

// Independent evidence gate. No stored review means no visual-FR certification.
 // Publication paths remain unchanged until source-linked reviews are persisted.
function evaluateVisualFrCatalogCertification(row = {}, media, reviews) {
  const technical = evaluateCatalogProductCertification(row);
  const visual = inspectMediaSet(media, reviews);
  return {
    certified: technical.certified && visual.ready,
    technical_certified: technical.certified,
    technical_reasons: technical.reasons,
    visual_fr_certified: visual.ready,
    visual_fr_reason: visual.code,
    visual_fr_results: visual.results,
  };
}

async function loadCatalogProductCertificationFacts(q, productId) {
  const { rows } = await q.query(
    `WITH media AS (
       SELECT product_id,
              COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active_media
         FROM catalog_media
        WHERE product_id=$1
        GROUP BY product_id
     ),
     sku AS (
       SELECT product_id,
              COUNT(*) FILTER (WHERE source='SUPPLIER')::int AS supplier_skus,
              COUNT(*) FILTER (WHERE source='SUPPLIER' AND is_active=TRUE)::int AS active_supplier_skus,
              COUNT(*) FILTER (
                WHERE source='SUPPLIER'
                  AND is_active=TRUE
                  AND NULLIF(BTRIM(supplier_unit_ref), '') IS NOT NULL
                  AND jsonb_typeof(supplier_order_identity) = 'object' AND supplier_order_identity <> '{}'::jsonb
              )::int AS complete_supplier_skus,
              COUNT(*) FILTER (
                WHERE source='SUPPLIER' AND is_active=TRUE AND stock>0
                  AND NOT ${skuSourceResolvedSql('sk')}
              )::int AS unresolved_supplier_skus
         FROM product_skus sk
        WHERE sk.product_id=$1
        GROUP BY product_id
     ),
     exposure AS (
       SELECT product_id,
              COUNT(*) FILTER (WHERE commercial_exposure='ENABLED')::int AS enabled_markets
         FROM product_market_exposure
        WHERE product_id=$1
        GROUP BY product_id
     )
     SELECT p.id AS product_id,
            p.product_ref,
            p.name,
            p.description,
            p.source_locale,
            p.category,
            p.boutique_category_key,
            p.boutique_subcategory_key,
            CASE WHEN bc.key IS NOT NULL AND bs.key IS NOT NULL THEN TRUE ELSE FALSE END AS taxonomy_active,
            p.price_kmf,
            p.cost_kmf,
            p.stock,
            p.weight_kg,
            p.dimensions_cm,
            p.fragility,
            p.requires_secure_transport,
            p.content_source,
            p.needs_review,
            p.lifecycle_status,
            p.is_active,
            p.is_available,
            p.inventory_model,
            p.has_variants,
            sc.id IS NOT NULL AS has_sourcing_candidate,
            sc.supplier_name,
            sc.supplier_product_id,
            sc.normalized_source_contract,
            source_supplier.system_key AS source_supplier_system_key,
            source_supplier.id AS source_supplier_id,
            source_supplier.is_active AS source_supplier_active,
            source_supplier.deleted_at AS source_supplier_deleted_at,
            source_supplier.platform AS source_supplier_platform,
            source_supplier.owner_scope AS source_supplier_owner_scope,
            UPPER(COALESCE(sc.scan_result->>'sourcing_decision','UNKNOWN')) AS sourcing_decision,
            COALESCE(media.active_media,0)::int AS active_media,
            COALESCE(sku.supplier_skus,0)::int AS supplier_skus,
            COALESCE(sku.active_supplier_skus,0)::int AS active_supplier_skus,
            COALESCE(sku.complete_supplier_skus,0)::int AS complete_supplier_skus,
            COALESCE(sku.unresolved_supplier_skus,0)::int AS unresolved_supplier_skus,
            COALESCE(exposure.enabled_markets,0)::int AS enabled_markets
       FROM products p
       LEFT JOIN LATERAL (
         SELECT candidate.id,
                candidate.supplier_name,
                candidate.supplier_product_id,
                candidate.normalized_source_contract,
                candidate.supplier_id,
                candidate.scan_result
           FROM sourcing_candidates candidate
          WHERE candidate.product_id=p.id
            AND candidate.state='imported_to_catalog'
          ORDER BY candidate.updated_at DESC NULLS LAST, candidate.created_at DESC
          LIMIT 1
       ) sc ON TRUE
       -- Un import API ne porte pas de fournisseur du registre : la preuve est alors le rattachement réel,
       -- celui que lira l'achat, pour la même plateforme que l'offre importée. Sans rattachement, refus maintenu.
       LEFT JOIN suppliers source_supplier ON source_supplier.id=COALESCE(sc.supplier_id,(
         SELECT ps.supplier_id
         ${eligibleSourceFromWhereSql({
           productSql: 'p.id',
           providerSql: "sc.normalized_source_contract->'sellable_units'->0->'supplier_order_identity'->>'provider'",
         })}
           AND sc.normalized_source_contract->'sellable_units'->0->'supplier_order_identity'->>'provider' IS NOT NULL
         ORDER BY ps.priority ASC, ps.created_at ASC, ps.id ASC
         LIMIT 1))
       LEFT JOIN media ON media.product_id=p.id
       LEFT JOIN sku ON sku.product_id=p.id
       LEFT JOIN exposure ON exposure.product_id=p.id
       LEFT JOIN boutique_categories bc
         ON bc.key=p.boutique_category_key AND bc.is_active=TRUE
       LEFT JOIN boutique_subcategories bs
         ON bs.category_key=bc.key
        AND bs.key=p.boutique_subcategory_key
        AND bs.is_active=TRUE
      WHERE p.id=$1
      LIMIT 1`,
    [productId]
  );
  return rows[0] || null;
}

async function certifyCatalogProduct(q, productId, options = {}) {
  const row = await loadCatalogProductCertificationFacts(q, productId);
  if (!row) return null;
  const sourced = row.has_sourcing_candidate === true;
  const hubManual = isCentralHubManualContract(row);
  const certification = evaluateCatalogProductCertification(row, {
    ...options,
    requireSourceIdentity: options.requireSourceIdentity ?? (sourced && !hubManual),
    requireSourceContractV2: options.requireSourceContractV2 ?? sourced,
    requireAcceptedSourcingDecision: options.requireAcceptedSourcingDecision ?? sourced,
    requireSupplierSku: options.requireSupplierSku ?? (sourced && !hubManual),
  });
  return { row, certification };
}

function certifyCatalogBatch(rows = [], { inputTotal = rows.length, options = {} } = {}) {
  const products = rows.map(row => ({
    ...row,
    certification: evaluateCatalogProductCertification(row, options),
  }));
  const certified = products.filter(row => row.certification.certified).length;
  const accounting = reconcileCertificationBatch({
    input_total: inputTotal,
    certified,
  });

  return {
    certification_version: CATALOG_CERTIFICATION_VERSION,
    products,
    accounting,
  };
}

module.exports = {
  CATALOG_CERTIFICATION_VERSION,
  ACCEPTED_SOURCING_DECISIONS,
  sourceContractV2,
  isCentralHubManualContract,
  editorialReady,
  evaluateCatalogProductCertification,
  evaluateVisualFrCatalogCertification,
  loadCatalogProductCertificationFacts,
  certifyCatalogProduct,
  certifyCatalogBatch,
};
