/**
 * @komerce-arch
 * @role          catalog-public-view
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        product_db_row
 * @outputs       public_product_view
 * @depends       services/supplier-source-resolution.js, services/central-hub-on-order.js
 * @used-by       routes/products.js
 * @db-read       catalog_product_sale_holds, catalog_media, catalog_media_visual_fr_reviews, sourcing_candidates, local_stock, local_stock_allocations, local_stock_variants, markets, product_market_exposure, product_market_price_drafts, product_skus, product_suppliers, product_variants, suppliers, supplier_local_offers
 * @db-write      (none)
 * @db-txn        (none)
 * @doctrine      docs/doctrine/DOCTRINE_CATALOGUE.md, only_LOCAL_ACTIVE_is_buyer_effective, visible_means_sellable
 * @impact-areas  catalog, product-discovery, modal, market-autonomy, checkout
 * @version       2026-09-business-truth
 */

'use strict';

const { skuSourceResolvedSql, realSupplierSql } = require('./supplier-source-resolution');
const { centralHubOnOrderSql } = require('./central-hub-on-order');
const { localVisualReplaySql } = require('./catalog-media-visual-fr-proof');

const PUBLIC_CATALOG_EXCLUDED_REF_PREFIXES = Object.freeze([
  'SHOWCASE-V2-',
]);

const PUBLIC_PRODUCT_FIELDS = [
  'id',
  'product_ref',
  'sku',
  'name',
  'description',
  'category',
  'subcategory',
  'price_aed',
  'price_kmf',
  'price_eur',
  'weight_kg',
  'dimensions_cm',
  'stock',
  'image_url',
  'images',
  'badge',
  'emoji',
  'fragility',
  'promo_pct',
  'is_available',
  'customs_risk_coeff',
  'has_couture',
  'sourcing_source',
  'requires_secure_transport',
  'unsold_price_kmf',
  'unsold_channel',
  'has_variants',
  'created_at',
];

function assertSqlAlias(alias) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) {
    throw new Error(`Alias SQL catalogue invalide: ${alias}`);
  }
  return alias;
}

function isSyntheticPublicMediaUrl(value) {
  const url = String(value || '').trim();
  return /^data:image\//i.test(url);
}

function isExcludedPublicProductRef(value) {
  const ref = String(value || '').trim().toUpperCase();
  if (!ref) return true;
  return PUBLIC_CATALOG_EXCLUDED_REF_PREFIXES.some((prefix) => ref.startsWith(prefix));
}

function canonicalProductImageSql(alias = 'p') {
  const a = assertSqlAlias(alias);
  return `COALESCE(
    (
      SELECT CASE
        WHEN vrev.text_presence='PRESENT'
         AND vrev.source_media_id=cm.source_media_id AND vrev.source_url=cm.url
         AND COALESCE(vrev.option_values,'{}'::jsonb)=COALESCE(cm.option_values,'{}'::jsonb)
         AND vrev.french_presentation->>'kind'='localized_image'
         AND vrev.french_presentation->>'reviewed'='true'
         AND vrev.french_presentation->>'url' ~* '^https://'
         AND vrev.french_presentation->>'url' <> cm.url
        THEN vrev.french_presentation->>'url'
        ELSE cm.url
      END
        FROM catalog_media cm
        LEFT JOIN catalog_media_visual_fr_reviews vrev ON vrev.media_id=cm.id
       WHERE cm.product_id=${a}.id AND cm.is_active=TRUE
         AND EXISTS (SELECT 1 FROM sourcing_candidates ssrc
                      WHERE ssrc.product_id=${a}.id AND ssrc.state='imported_to_catalog')
       ORDER BY cm.display_order ASC NULLS LAST, cm.created_at ASC
       LIMIT 1
    ),
    CASE
      WHEN NULLIF(BTRIM(${a}.image_url), '') NOT ILIKE 'data:image/%'
        THEN NULLIF(BTRIM(${a}.image_url), '')
      ELSE NULL
    END,
    (
      SELECT NULLIF(BTRIM(cm.url), '')
        FROM catalog_media cm
       WHERE cm.product_id = ${a}.id
         AND cm.is_active = TRUE
         AND NULLIF(BTRIM(cm.url), '') IS NOT NULL
         AND cm.url NOT ILIKE 'data:image/%'
       ORDER BY cm.display_order ASC NULLS LAST, cm.created_at ASC
       LIMIT 1
    ),
    (
      SELECT NULLIF(BTRIM(g.url), '')
        FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(${a}.images) = 'array'
            THEN ${a}.images ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS g(url, ordinal)
       WHERE NULLIF(BTRIM(g.url), '') IS NOT NULL
         AND g.url NOT ILIKE 'data:image/%'
         AND (g.url ~* '^https://[^[:space:]]+$' OR g.url LIKE '/%')
       ORDER BY g.ordinal
       LIMIT 1
    )
  )`;
}

// Garde unique de résolution fournisseur (services/supplier-source-resolution.js) : un SKU SUPPLIER n'est
// vendable que si une source admissible (association active, fournisseur actif) existe.
function supplierOrderIdentitySql(skuAlias) {
  const s = assertSqlAlias(skuAlias);
  return `((
    COALESCE(${s}.source, 'MANUAL') <> 'SUPPLIER'
    OR (
      NULLIF(BTRIM(${s}.supplier_sku), '') IS NOT NULL
      AND NULLIF(BTRIM(${s}.supplier_unit_ref), '') IS NOT NULL
      AND ${s}.supplier_order_identity IS NOT NULL
      AND jsonb_typeof(${s}.supplier_order_identity) = 'object'
      AND COALESCE(${s}.supplier_order_identity->>'provider', '')
          ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
      AND COALESCE(${s}.supplier_order_identity->>'version', '')
          ~ '^[1-9][0-9]*$'
      AND jsonb_typeof(${s}.supplier_order_identity->'payload') = 'object'
      AND ${s}.supplier_order_identity->'payload' <> '{}'::jsonb
    )
  )
  AND ${skuSourceResolvedSql(s)})`;
}

/**
 * Pièces d'une variante réellement comptées et ouvertes à la vente dans un marché, moins celles déjà engagées.
 * Même lecture que l'allocation du checkout (services/local-stock-service.js).
 */
function countedLocalQuantitySql(skuAlias, marketCodeSql = null) {
  const s = assertSqlAlias(skuAlias);
  return `COALESCE((SELECT MAX(lsv.qty_physical - COALESCE((SELECT SUM(la.quantity) FROM local_stock_allocations la
              WHERE la.local_stock_id = ls.id AND la.sku_id = ${s}.id AND la.consumed_at IS NULL AND la.released_at IS NULL), 0))
            FROM local_stock ls JOIN local_stock_variants lsv ON lsv.local_stock_id = ls.id AND lsv.sku_id = ${s}.id
            JOIN markets lsm ON lsm.id = ls.market_id
           WHERE ls.product_id = ${s}.product_id AND ls.commercial_exposure = 'ENABLED'${marketCodeSql ? ` AND lsm.code = ${marketCodeSql}` : ''}), 0)`;
}

/** Import : un vrai fournisseur (ou une offre locale approuvée) est exigé ; le stock local compté s'en passe. */
function importSupplierSql(skuAlias, productAlias) {
  const s = assertSqlAlias(skuAlias), p = assertSqlAlias(productAlias);
  return `(${realSupplierSql(`${s}.product_id`, `${s}.supplier_order_identity->>'provider'`, `${p}.procurement_supplier_id`)}
    OR EXISTS (SELECT 1 FROM supplier_local_offers o JOIN suppliers ls ON ls.id = o.supplier_id
                WHERE o.sku_id = ${s}.id AND o.status = 'APPROVED' AND ls.is_active = TRUE AND ls.deleted_at IS NULL))`;
}

function sellableSkuSql(skuAlias, productAlias, marketCodeSql = null) {
  const s = assertSqlAlias(skuAlias);
  return `(
    ${s}.is_active = TRUE
    AND ((((${s}.stock > 0 AND ${importSupplierSql(s, productAlias)}) OR ${countedLocalQuantitySql(s, marketCodeSql)} > 0) AND ${supplierOrderIdentitySql(s)})
      OR ${centralHubOnOrderSql(productAlias, s)})
    AND (${s}.price_kmf IS NULL OR ${s}.price_kmf > 0)
  )`;
}

/**
 * Gate statique de vendabilité utilisé AVANT d'exposer un produit à un client.
 *
 * La boutique ne promet pas un produit si Komerce ne connaît aucune unité
 * réellement vendable. Pour un produit SKU, toutes les unités actives qui ont
 * encore du stock doivent être statiquement commandables : on n'affiche jamais
 * une option AVAILABLE dont l'identité fournisseur est incomplète. Les SKU à
 * stock nul peuvent rester dans la fiche comme OUT_OF_STOCK.
 *
 * Le preflight fournisseur dynamique reste exécuté au checkout : ce gate ne
 * remplace pas la revalidation prix/stock/fret au moment du paiement.
 */
function sellableCatalogUnitSql(alias = 'p', marketCodeSql = null) {
  const a = assertSqlAlias(alias);
  return `(
    (
      ${a}.inventory_model = 'SKU'
      AND EXISTS (
        SELECT 1
          FROM product_skus sellable_sku
         WHERE sellable_sku.product_id = ${a}.id
           AND ${sellableSkuSql('sellable_sku', a, marketCodeSql)}
      )
      AND NOT EXISTS (
        SELECT 1
          FROM product_skus unsafe_sku
         WHERE unsafe_sku.product_id = ${a}.id
           AND unsafe_sku.is_active = TRUE
           AND unsafe_sku.stock > 0
           AND NOT (
             (unsafe_sku.price_kmf IS NULL OR unsafe_sku.price_kmf > 0)
             AND ${supplierOrderIdentitySql('unsafe_sku')}
             AND (${importSupplierSql('unsafe_sku', a)} OR ${countedLocalQuantitySql('unsafe_sku', marketCodeSql)} > 0)
           )
      )
    )
    OR
    (
      COALESCE(${a}.inventory_model, 'LEGACY_VARIANTS') <> 'SKU'
      AND (${realSupplierSql(`${a}.id`, 'NULL::text', `${a}.procurement_supplier_id`)}
        OR EXISTS (SELECT 1 FROM local_stock held WHERE held.product_id = ${a}.id AND held.commercial_exposure = 'ENABLED'))
      AND (
        (
          COALESCE(${a}.has_variants, FALSE) = FALSE
          AND (${a}.stock IS NULL OR ${a}.stock > 0)
        )
        OR
        (
          COALESCE(${a}.has_variants, FALSE) = TRUE
          AND EXISTS (
            SELECT 1
              FROM product_variants sellable_variant
             WHERE sellable_variant.product_id = ${a}.id
               AND (sellable_variant.stock IS NULL OR sellable_variant.stock > 0)
          )
        )
      )
    )
  )`;
}

/**
 * Prédicat SQL canonique d'exposition Boutique.
 *
 * "Visible" est une vérité commerciale, pas un synonyme de "publié" :
 * un produit visible est actif, disponible, montrable, possède au moins une
 * unité vendable, et — lorsqu'un marché est fourni — est exposé avec un prix
 * LOCAL_ACTIVE sur CE MÊME marché.
 */
/**
 * One buyer-facing visibility guard for real source-linked media. Rechecks
 * every active image even after Catalogue approval, including its identity,
 * reviewed pixel text and French customer presentation. Legacy catalogues
 * without a Sourcing lineage retain their existing visibility rules.
 */
function sourceVisualFrPublicReadySql(a) {
  const localReplay = localVisualReplaySql(a + '.id');
  const automatedReviewAllowed = process.env.KOMERCE_ENV === 'staging' ? 'TRUE' :
    localReplay === 'FALSE' ? 'FALSE' : `(${localReplay} AND
      vrev.reviewed_by ~* '^automation:github-actions:[0-9]{5,20}:[0-9a-f-]{36}$')`;
  return `NOT EXISTS (
    SELECT 1 FROM sourcing_candidates src
    WHERE src.product_id=${a}.id AND src.state='imported_to_catalog'
      AND (
        NOT EXISTS (SELECT 1 FROM catalog_media vm
                    WHERE vm.product_id=${a}.id AND vm.is_active=TRUE)
        OR EXISTS (
          SELECT 1 FROM catalog_media vm
          LEFT JOIN catalog_media_visual_fr_reviews vrev ON vrev.media_id=vm.id
          WHERE vm.product_id=${a}.id AND vm.is_active=TRUE
          AND NOT (
            vm.source_media_id IS NOT NULL AND vm.url ~* '^https://'
            AND vrev.source_media_id=vm.source_media_id AND vrev.source_url=vm.url
            AND COALESCE(vrev.option_values,'{}'::jsonb)=COALESCE(vm.option_values,'{}'::jsonb)
            AND NULLIF(BTRIM(vrev.reviewed_by),'') IS NOT NULL
            AND (vrev.reviewed_by NOT LIKE 'automation:github-actions:%'
                 OR ${automatedReviewAllowed})
            AND vrev.reviewed_at IS NOT NULL
            AND (
              vrev.text_presence='NONE'
              OR (
                vrev.text_presence='PRESENT'
                AND NULLIF(BTRIM(vrev.source_transcription),'') IS NOT NULL
                AND NULLIF(BTRIM(vrev.french_translation),'') IS NOT NULL
                AND vrev.french_presentation->>'reviewed'='true'
                AND (
                  (vrev.french_presentation->>'kind'='caption'
                   AND vrev.french_presentation->>'text'=vrev.french_translation)
                  OR
                  (vrev.french_presentation->>'kind'='localized_image'
                   AND vrev.french_presentation->>'url' ~* '^https://'
                   AND vrev.french_presentation->>'url'<>vm.url)
                )
              )
            )
          )
        )
      )
  )`;
}

// La provenance de la fiche, et non ses offres additionnelles, détermine son propriétaire.
function localSourceSql(alias = 'p', marketSql = null) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new TypeError('Alias catalogue invalide');
  return `EXISTS (SELECT 1 FROM sourcing_candidates scope_sc JOIN suppliers scope_s ON scope_s.id=scope_sc.supplier_id
    WHERE scope_sc.product_id=${alias}.id AND scope_sc.state='imported_to_catalog' AND scope_s.owner_scope='market'${marketSql ? ' AND scope_s.owner_market_id IS DISTINCT FROM '+marketSql : ''})`;
}
function publicCatalogVisibilitySql(alias = 'p', options = {}) {
  const a = assertSqlAlias(alias);
  const excludedRefs = PUBLIC_CATALOG_EXCLUDED_REF_PREFIXES
    .map((prefix) => `${a}.product_ref NOT LIKE '${prefix.replace(/'/g, "''")}%'`)
    .join(' AND ');

  const conditions = [
    `${a}.is_active = TRUE`,
    `${a}.reserved_request_id IS NULL`,
    `NOT ${localSourceSql(a, options.marketCodeParamIndex != null ? '(SELECT id FROM markets WHERE code=$'+Number(options.marketCodeParamIndex)+')' : null)}`,
    `${a}.is_available = TRUE`,
    'NOT EXISTS (SELECT 1 FROM catalog_product_sale_holds h WHERE h.product_id=' + a + '.id AND h.released_at IS NULL)',
    excludedRefs,
    `${canonicalProductImageSql(a)} IS NOT NULL`,
    sellableCatalogUnitSql(a, options.marketCodeParamIndex != null ? `$${Number(options.marketCodeParamIndex)}` : null),
    sourceVisualFrPublicReadySql(a),
  ].filter(Boolean);

  if (options.marketCodeParamIndex != null) {
    const idx = Number(options.marketCodeParamIndex);
    if (!Number.isInteger(idx) || idx < 1) {
      throw new Error(`marketCodeParamIndex invalide: ${options.marketCodeParamIndex}`);
    }
    conditions.push(
      `EXISTS (SELECT 1 FROM product_market_exposure pme ` +
      `JOIN markets pme_mkt ON pme_mkt.id = pme.market_id AND pme_mkt.is_active = TRUE ` +
      `WHERE ${a}.id = pme.product_id AND pme_mkt.code = $${idx} ` +
      `AND pme.commercial_exposure = 'ENABLED')`
    );
    conditions.push(
      `EXISTS (SELECT 1 FROM product_market_price_drafts pmpd ` +
      `JOIN markets pmpd_mkt ON pmpd_mkt.id = pmpd.market_id AND pmpd_mkt.is_active = TRUE ` +
      `WHERE ${a}.id = pmpd.product_id AND pmpd_mkt.code = $${idx} ` +
      `AND pmpd.status = 'LOCAL_ACTIVE')`
    );
  }

  return conditions.join(' AND ');
}

function isPublicCatalogProduct(row) {
  if (!row || row.is_active === false || row.is_available === false) return false;
  if (isExcludedPublicProductRef(row.product_ref)) return false;
  const imageUrl = String(row.image_url || '').trim();
  if (!imageUrl || isSyntheticPublicMediaUrl(imageUrl)) return false;
  return true;
}

function publicProductColumns(alias = 'p') {
  const a = assertSqlAlias(alias);
  return PUBLIC_PRODUCT_FIELDS.map((field) => {
    if (field === 'category') {
      return `COALESCE(${a}.boutique_category_key, ${a}.category) AS category`;
    }
    if (field === 'subcategory') {
      return `COALESCE(${a}.boutique_subcategory_key, ${a}.subcategory) AS subcategory`;
    }
    if (field === 'image_url') {
      return `${canonicalProductImageSql(a)} AS image_url`;
    }
    return `${a}.${field}`;
  }).join(',\n         ');
}

function toPublicProduct(row) {
  if (!row) return row;
  const out = {};
  for (const field of PUBLIC_PRODUCT_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(row, field)) {
      out[field] = row[field];
    }
  }
  if (Object.prototype.hasOwnProperty.call(row, 'variants')) {
    out.variants = row.variants;
  }
  return out;
}

module.exports = {
  countedLocalQuantitySql,
  PUBLIC_CATALOG_EXCLUDED_REF_PREFIXES,
  PUBLIC_PRODUCT_FIELDS,
  isSyntheticPublicMediaUrl,
  isExcludedPublicProductRef,
  isPublicCatalogProduct,
  canonicalProductImageSql,
  sellableCatalogUnitSql,
  localSourceSql,
  publicCatalogVisibilitySql,
  publicProductColumns,
  toPublicProduct,
};
