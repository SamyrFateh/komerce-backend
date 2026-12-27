/**
 * @komerce-arch
 * @role          products-http-facade
 * @domain        catalog
 * @layer         route
 * @criticality   high
 * @inputs        product_filters, product_id, optional_market_code, admin_product_payload
 * @outputs       market_aware_product_list, market_aware_product_detail, product_mutation_result
 * @depends       db.js, middleware/auth.js, middleware/upload.js, services/product-media-storage.js, services/catalog-public-view.js, services/market-local-price-resolution-service.js, services/catalog-product-source-read-service.js
 * @depends-note  validators.js
 * @used-by       bootstrap/api-routes.js, public/boutique/js/b-catalog.js, public/boutique/js/b-modal-core.js, komerce-api.js
 * @db-read       product_skus, product_variants, products
 * @db-write      none
 * @db-txn        product_reference_stable, deactivate_not_delete
 * @doctrine      catalogue_source_db, produit_reference_stable, produit_desactive_non_supprime, only_LOCAL_ACTIVE_is_buyer_effective
 * @impact-areas  catalog, product-discovery, modal, admin-products, suggestions, market-autonomy
 * @version       2026-09
 */

'use strict';
/**
 * KOMERCE — Catalogue produits
 *
 * GET /api/products            — liste paginée + filtres
 * GET /api/products/:id        — détail produit
 * POST /api/products           — créer un produit (admin)
 * PUT  /api/products/:id       — modifier un produit (admin)
 * DELETE /api/products/:id     — désactiver (admin)
 */

const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');
const productMediaStorage = require('../services/product-media-storage');
const { validate } = require('../middleware/validate');
const { products } = require('../validators');
const productAdminService = require('../services/product-admin-service');
const {
  publicCatalogVisibilitySql,
  publicProductColumns,
  toPublicProduct,
} = require('../services/catalog-public-view');
const { applyActiveMarketPricesToCatalogRows, markMarketContextRequired } = require('../services/market-local-price-resolution-service');
const { readCatalogProductSource } = require('../services/catalog-product-source-read-service');
const log = require('../utils/logger').child({ module: 'products' });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUUID(req, res, next) {
  if (!UUID_RE.test(req.params.id)) {
    return res.status(400).json({ error: 'ID produit invalide' });
  }
  next();
}

router.get('/', async (req, res, next) => {
  try {
    const {
      category,
      subcategory,
      search,
      min_price,
      max_price,
      in_stock,
      market = null,
      limit  = 100,
      offset = 0,
    } = req.query;

    const MAX_LIMIT = 1000;
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 100), MAX_LIMIT);
    const params = [];
    let pi = 1;

    // Le marché n'est jamais une autorité venant du client sans validation :
    // seul un code à 2 lettres majuscules est accepté comme placeholder de
    // filtre ; une valeur malformée est silencieusement ignorée (comportement
    // historique préservé, pas d'erreur 400 sur un paramètre de confort).
    const marketCode = market && /^[A-Z]{2}$/i.test(market) ? String(market).toUpperCase() : null;
    let marketCodeParamIndex = null;
    if (marketCode) {
      marketCodeParamIndex = pi++;
      params.push(marketCode);
    }

    // Le prédicat canonique inclut, en contexte marché, exposition ENABLED +
    // LOCAL_ACTIVE. Il est donc appliqué AVANT ORDER BY / LIMIT / OFFSET : une
    // page ne peut plus être vidée après coup par un filtre buyer-effectif.
    const conditions = [publicCatalogVisibilitySql('p', marketCodeParamIndex ? { marketCodeParamIndex } : {})];

    if (category) {
      conditions.push(`COALESCE(p.boutique_category_key, p.category) = $${pi++}`);
      params.push(category);
    }
    if (subcategory) {
      conditions.push(`COALESCE(p.boutique_subcategory_key, p.subcategory) = $${pi++}`);
      params.push(subcategory);
    }
    if (search) {
      conditions.push(`(p.name ILIKE $${pi} OR p.description ILIKE $${pi})`);
      params.push(`%${search}%`);
      pi++;
    }
    if (min_price) {
      conditions.push(`p.price_kmf >= $${pi++}`);
      params.push(Number(min_price));
    }
    if (max_price) {
      conditions.push(`p.price_kmf <= $${pi++}`);
      params.push(Number(max_price));
    }
    if (in_stock === 'true') conditions.push('(p.stock IS NULL OR p.stock > 0)');

    const where = conditions.join(' AND ');
    const { rows } = await db.query(
      `SELECT ${publicProductColumns('p')}
         FROM products p
        WHERE ${where}
        ORDER BY p.sort_order ASC, p.created_at DESC, p.id ASC
        LIMIT $${pi} OFFSET $${pi + 1}`,
      [...params, safeLimit, Number(offset)]
    );
    const priced = marketCode
      ? await applyActiveMarketPricesToCatalogRows(db, { marketCode, products: rows })
      : markMarketContextRequired(rows);
    // Défense en profondeur : le SQL marché a déjà exclu les produits sans
    // LOCAL_ACTIVE avant pagination. Le filtre mémoire interdit néanmoins de
    // réexposer un NOT_DECISIONAL si le resolver évolue indépendamment.
    const projectedRows = marketCode
      ? priced.filter((p) => p.purchasable !== false)
      : priced;

    // Même `where` que la requête paginée : l'assiette du COUNT est donc
    // strictement identique, sans deuxième implémentation du gate marché.
    const { rows: [{ count }] } = await db.query(
      `SELECT COUNT(*) FROM products p WHERE ${where}`,
      params
    );

    res.json({
      products: projectedRows,
      total: Number(count),
      limit: safeLimit,
      offset: Number(offset),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/categories', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT COALESCE(p.boutique_category_key, p.category) AS category,
              COUNT(*) AS count,
              array_agg(DISTINCT COALESCE(p.boutique_subcategory_key, p.subcategory))
                FILTER (WHERE COALESCE(p.boutique_subcategory_key, p.subcategory) IS NOT NULL) AS subcategories
         FROM products p
        WHERE ${publicCatalogVisibilitySql('p')}
        GROUP BY COALESCE(p.boutique_category_key, p.category)
        ORDER BY COALESCE(p.boutique_category_key, p.category)`
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

router.get('/subcategories', async (req, res, next) => {
  try {
    const { category } = req.query;
    const conditions = [
      publicCatalogVisibilitySql('p'),
      'COALESCE(p.boutique_subcategory_key, p.subcategory) IS NOT NULL',
    ];
    const params = [];
    let pi = 1;
    if (category) {
      conditions.push(`COALESCE(p.boutique_category_key, p.category) = $${pi++}`);
      params.push(category);
    }
    const { rows } = await db.query(
      `SELECT COALESCE(p.boutique_category_key, p.category) AS category,
              COALESCE(p.boutique_subcategory_key, p.subcategory) AS subcategory,
              COUNT(*) AS count
         FROM products p
        WHERE ${conditions.join(' AND ')}
        GROUP BY COALESCE(p.boutique_category_key, p.category),
                 COALESCE(p.boutique_subcategory_key, p.subcategory)
        ORDER BY category, subcategory`,
      params
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

router.use(require('./catalog-product-detail'));

router.get('/:id', requireUUID, async (req, res, next) => {
  try {
    const rawMarket = req.query.market || null;
    const marketCode = rawMarket && /^[A-Z]{2}$/i.test(rawMarket) ? String(rawMarket).toUpperCase() : null;
    const detailConditions = [publicCatalogVisibilitySql('p', marketCode ? { marketCodeParamIndex: 2 } : {})];
    const detailParams = marketCode ? [req.params.id, marketCode] : [req.params.id];
    const { rows } = await db.query(
      `SELECT * FROM products p WHERE p.id = $1 AND ${detailConditions[0]}`,
      detailParams
    );
    if (!rows.length) return res.status(404).json({ error: 'Produit introuvable' });

    const sourceRead = await readCatalogProductSource({
      productId: req.params.id,
      legacyRow: rows[0],
      query: db.query.bind(db),
      headers: req.headers,
    });
    if (sourceRead.diagnostic) log.debug({ productId: req.params.id, mode: sourceRead.mode, ...sourceRead.diagnostic }, 'catalog product source read');

    const [product] = await applyActiveMarketPricesToCatalogRows(db, {
      marketCode: rawMarket,
      products: [sourceRead.row],
    });

    // Doctrine L1 : marché explicite + NOT_DECISIONAL (aucun LOCAL_ACTIVE)
    // → produit non disponible sur ce marché, jamais de prix global affiché
    // comme achetable en silence.
    if (rawMarket && product.purchasable === false) {
      return res.status(404).json({ error: 'Produit non disponible sur ce marché' });
    }

    if (product.has_variants) {
      const { rows: vRows } = await db.query(
        `SELECT variant_type, variant_value, stock, price_kmf, image_url, images, sku, display_order
           FROM product_variants
          WHERE product_id = $1
          ORDER BY variant_type, display_order ASC, variant_value ASC`,
        [product.id]
      );
      const variants = {};
      for (const v of vRows) {
        if (!variants[v.variant_type]) variants[v.variant_type] = [];
        const imgs = Array.isArray(v.images) && v.images.length > 0
          ? v.images
          : (v.image_url ? [v.image_url] : []);
        variants[v.variant_type].push({
          value: v.variant_value,
          stock: v.stock,
          price_kmf: v.price_kmf,
          image_url: v.image_url,
          images: imgs,
          sku: v.sku,
        });
      }
      product.variants = variants;
    }

    res.json(toPublicProduct(product));
  } catch (err) {
    next(err);
  }
});

router.post('/', authenticate, requireRole(['admin']), validate(products.create), async (req, res, next) => {
  try {
    const result = await productAdminService.createProduct(db, req.body, req.user);
    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.put('/:id', authenticate, requireRole(['admin']), requireUUID, validate(products.update), async (req, res, next) => {
  try {
    const result = await productAdminService.updateProduct(db, req.params.id, req.body, req.user);
    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', authenticate, requireRole(['admin']), requireUUID, validate(products.delete), async (req, res, next) => {
  try {
    const result = await productAdminService.deleteProduct(db, req.params.id);
    return res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

async function discardUploadedMedia(items) {
  for (const item of items || []) {
    if (!item?.fileId) continue;
    try { await productMediaStorage.deleteProductImage(item.fileId); }
    catch (error) { log.warn(`Nettoyage ImageKit impossible pour un média produit: ${error.message}`); }
  }
}

router.post('/:id/image', authenticate, requireRole(['admin']), requireUUID, upload.single('image'), upload.validateMagicBytes, async (req, res, next) => {
  let stored = null;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Aucune image envoyée. Champ attendu : "image" (multipart/form-data)' });
    }
    stored = await productMediaStorage.uploadProductImage(req.file, req.params.id);
    const result = await productAdminService.setMainImage(db, req.params.id, stored.url);
    if (result.status === 404) {
      await discardUploadedMedia([stored]);
      return res.status(404).json(result.body);
    }
    log.info(`Image persistante uploadée pour "${result.body.product.name}" — ${stored.url}`);
    return res.json(result.body);
  } catch (err) {
    if (stored) await discardUploadedMedia([stored]);
    next(err);
  }
});

router.post('/:id/images', authenticate, requireRole(['admin']), requireUUID, upload.array('images', 5), upload.validateMagicBytes, async (req, res, next) => {
  const stored = [];
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Aucune image envoyée. Champ attendu : "images" (max 5)' });
    }
    for (const file of req.files) {
      stored.push(await productMediaStorage.uploadProductImage(file, req.params.id));
    }
    const imageUrls = stored.map(item => item.url);
    const result = await productAdminService.appendImages(db, req.params.id, imageUrls);
    if (result.status === 404) {
      await discardUploadedMedia(stored);
      return res.status(404).json(result.body);
    }
    const { product_name, ...body } = result.body;
    log.info(`${imageUrls.length} images uploadées pour "${product_name}"`);
    return res.json(body);
  } catch (err) {
    await discardUploadedMedia(stored);
    next(err);
  }
});

router.get('/:id/variants', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    const { rows: [product] } = await db.query(
      'SELECT id, name, has_variants FROM products WHERE id = $1',
      [req.params.id]
    );
    if (!product) return res.status(404).json({ error: 'Produit introuvable' });
    const { rows: variants } = await db.query(
      `SELECT id, variant_type, variant_value, sku, stock, price_kmf,
              image_url, images, display_order, created_at, updated_at
         FROM product_variants
        WHERE product_id = $1
        ORDER BY variant_type, display_order ASC, variant_value ASC`,
      [req.params.id]
    );
    res.json({
      product_id: product.id,
      product_name: product.name,
      has_variants: product.has_variants,
      variants,
      count: variants.length,
    });
  } catch (err) { next(err); }
});

router.put('/:id/variants', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    const result = await productAdminService.replaceVariants(db, req.params.id, req.body.variants);
    res.json(result);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    if (err.status === 409) return res.status(409).json({ error: err.message, hint: err.hint });
    if (err.code === '23505') return res.status(409).json({ error: 'Doublon détecté — deux variantes ont le même type et la même valeur', detail: err.detail });
    next(err);
  }
});

router.delete('/:id/variants/:variantId', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    const result = await productAdminService.deleteVariant(db, req.params.id, req.params.variantId);
    return res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

router.get('/:id/skus', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    if (req.query.candidates === '1') {
      const result = await productAdminService.getSkuCandidates(db, req.params.id);
      return res.json(result);
    }
    const { rows: [product] } = await db.query(
      'SELECT id, name, has_variants, inventory_model FROM products WHERE id = $1',
      [req.params.id]
    );
    if (!product) return res.status(404).json({ error: 'Produit introuvable' });
    const { rows: skus } = await db.query(
      `SELECT id, sku, variant_combo, stock, price_kmf, is_active, created_at, updated_at
         FROM product_skus WHERE product_id = $1
         ORDER BY variant_combo NULLS FIRST, created_at`,
      [req.params.id]
    );
    res.json({
      product_id: product.id,
      product_name: product.name,
      inventory_model: product.inventory_model,
      skus,
      count: skus.length,
    });
  } catch (err) { next(err); }
});

router.get('/:id/skus/readiness', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    const result = await productAdminService.auditProductSkuReadiness(db, req.params.id);
    res.json(result);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    next(err);
  }
});

router.post('/:id/skus', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    const result = await productAdminService.upsertProductSku(db, req.params.id, req.body);
    res.status(201).json(result);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    if (err.status === 409) return res.status(409).json({ error: err.message });
    next(err);
  }
});

router.delete('/:id/skus/:skuId', authenticate, requireRole(['admin']), requireUUID, async (req, res, next) => {
  try {
    const result = await productAdminService.deactivateProductSku(db, req.params.id, req.params.skuId);
    return res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

module.exports = router;
