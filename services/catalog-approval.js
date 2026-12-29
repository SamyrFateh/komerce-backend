/**
 * @komerce-arch
 * @role          catalog-approval-queue
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        product_id, admin_user, reject_reason, override_fields
 * @outputs       queue_page, approved_product, rejected_product, overridden_product
 * @depends       db.js, services/catalog-overrides.js, services/catalog-certification.js, services/product-publication-guard.js, services/product-sku-service.js, services/catalog-publication-decision-audit.js, utils/alerts.js, utils/rules.js
 * @used-by       routes/admin/catalog-approval.js, services/catalog-workspace.js
 * @db-read       catalog_media, products, sourcing_candidates
 * @db-write      products
 * @db-write-via:catalog-publication-decision-audit catalog_publication_decision_audit
 * @db-write-via:alerts-persistence-boundary alerts
 * @db-txn        first_publication_serialized_by_catalog_cap_lock
 * @doctrine      docs/doctrine/DOCTRINE_CATALOGUE.md §5, §6, §7, §9
 * @impact-areas  catalog, admin-dashboard
 * @version       2026-09
 */

'use strict';

/**
 * KOMERCE — File d'approbation / curation catalogue.
 *
 * Toute première publication passe ici. La source peut être native FR,
 * préparée manuellement ou assistée par IA ; la donnée fournisseur brute
 * étrangère reste bloquée par product-publication-guard.
 *
 * Le cap catalogue est une contrainte métier, pas un simple indicateur UI :
 * les publications sont sérialisées dans une transaction via advisory lock,
 * puis le nombre de produits actifs est comparé à CATALOG_CAP_MVP avant UPDATE.
 */

const db = require('../db');
const { localSourceSql } = require('./catalog-market-exposure-service');
const { createAlert } = require('../utils/alerts');
const { getRuleNumber } = require('../utils/rules');
const { upsertOverrides, finalizeReviewedManualPreparation } = require('./catalog-overrides');
const { certifyCatalogProduct } = require('./catalog-certification');
const { inspectCatalogVisualFrEvidence } = require('./catalog-visual-fr-evidence-read');
const { validatePublicationUpdate } = require('./product-publication-guard');
const { activateProductSkuInventoryModel } = require('./product-sku-service');
const { recordCatalogPublicationDecision } = require('./catalog-publication-decision-audit');
const log = require('../utils/logger').child({ module: 'catalog-approval' });

const PENDING_SOURCES = Object.freeze(['connector_raw', 'ai_enriched', 'manual']);
const CATALOG_CAP_FALLBACK = 120;
const PUBLICATION_LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtext('komerce:catalog:first-publication'))";

/**
 * Page de la file d'approbation : candidats jamais publiés.
 */
async function getApprovalQueue(q = db, { limit = 50, offset = 0 } = {}) {
  const { rows: items } = await q.query(
    `SELECT id, name, description, category, fragility, emoji, price_kmf, stock,
            lifecycle_status, content_source, needs_review, enrichment_confidence, created_at
       FROM products
      WHERE lifecycle_status = 'candidate'
        AND is_active = FALSE
        AND content_source IN ('connector_raw', 'ai_enriched', 'manual') AND NOT ${localSourceSql('products')}
      ORDER BY needs_review DESC, enrichment_confidence ASC NULLS FIRST
      LIMIT $1 OFFSET $2`,
    [limit, offset]
  );

  const { rows: [{ count }] } = await q.query(
    `SELECT COUNT(*) FROM products
      WHERE lifecycle_status = 'candidate'
        AND is_active = FALSE
        AND content_source IN ('connector_raw', 'ai_enriched', 'manual') AND NOT ${localSourceSql('products')}`
  );

  return { items, total: Number(count), limit, offset };
}

async function loadCandidate(q, productId) {
  const { rows: [product] } = await q.query(`SELECT *, ${localSourceSql('products')} AS local_source, EXISTS (SELECT 1 FROM sourcing_candidates ca WHERE ca.product_id=products.id AND ca.state='imported_to_catalog') AS sourced FROM products WHERE id = $1`, [productId]);
  return product || null;
}

function isPending(product) {
  return product.lifecycle_status === 'candidate'
    && !product.is_active
    && PENDING_SOURCES.includes(product.content_source);
}

async function assertCatalogCapacity(q) {
  const cap = Math.max(1, Number(await getRuleNumber('CATALOG_CAP_MVP', CATALOG_CAP_FALLBACK)) || CATALOG_CAP_FALLBACK);
  const { rows: [{ count }] } = await q.query('SELECT COUNT(*)::int AS count FROM products WHERE is_active = TRUE');
  const published = Number(count) || 0;
  if (published >= cap) {
    return {
      ok: false,
      result: {
        status: 409,
        body: {
          error: `Cap catalogue atteint (${published}/${cap}) : sortir une référence avant d'en publier une nouvelle`,
          code: 'catalog_cap_reached',
          catalog_cap_mvp: cap,
          published_products: published,
        },
      },
    };
  }
  return { ok: true, cap, published };
}

/**
 * Sérialise les décisions de première publication en production. Lorsqu'un
 * client transactionnel est injecté (tests ou orchestration externe), le
 * caller reste propriétaire de sa transaction et nous appliquons seulement
 * les contrôles fonctionnels.
 */
async function withPublicationDecision(q, work) {
  if (q === db && typeof db.withTransaction === 'function') {
    return db.withTransaction(async client => {
      await client.query(PUBLICATION_LOCK_SQL);
      return work(client);
    });
  }
  return work(q);
}

async function preparePublication(q, before) {
  const verdict = await certifyCatalogProduct(q, before.id);
  if (!verdict) return { ok: false, result: { status: 404, body: { error: 'Produit introuvable' } } };

  // Compatibilité des produits natifs / historiques : la certification
  // fournisseur stricte ne s'applique qu'aux produits réellement issus du
  // Sourcing. Ils restent néanmoins soumis au même publication guard.
  if (verdict.row.has_sourcing_candidate !== true) {
    const check = validatePublicationUpdate({
      before,
      patch: { is_active: true },
      context: { catalogMediaCount: Number(verdict.row.active_media || 0) },
    });
    if (!check.ok) {
      return { ok: false, result: { status: 422, body: { error: check.error, code: check.code } } };
    }
    return { ok: true, verdict };
  }

  if (!verdict.certification.certified) {
    const guardCode = verdict.certification.publication_guard;
    const guardReason = (verdict.certification.reasons || []).find(reason => reason === `publication_guard:${guardCode}`);
    return {
      ok: false,
      result: {
        status: 422,
        body: {
          error: guardReason
            ? `Publication refusée : ${guardCode}`
            : 'Certification Catalogue incomplète',
          code: guardReason ? guardCode : 'catalog_certification_failed',
          reasons: verdict.certification.reasons,
          certification_version: verdict.certification.certification_version,
        },
      },
    };
  }

  // Source-linked first publication is forbidden until EACH active original
  // image has a real, source- and variant-matched human review. Re-evaluate
  // inside the same publication transaction: the UI/GET is never the authority.
  const visual = await inspectCatalogVisualFrEvidence(q, before.id);
  if (visual.ready !== true) {
    return {
      ok: false,
      result: {
        status: 422,
        body: {
          error: 'Publication refusée : revue visuelle française des images fournisseur incomplète',
          code: 'visual_fr_review_required',
          reasons: [visual.code, ...visual.results.filter(item => !item.ready)
            .map(item => item.reason || item.state)],
          visual_fr_reason: visual.code,
          visual_fr_results: visual.results,
        },
      },
    };
  }

  try {
    await activateProductSkuInventoryModel(q, before.id);
  } catch (error) {
    return {
      ok: false,
      result: {
        status: error.status || 422,
        body: {
          error: error.message,
          code: error.code || 'catalog_sku_cutover_not_ready',
          reasons: error.reasons || [],
        },
      },
    };
  }

  return { ok: true, verdict };
}

async function publish(q, before) {
  const preparation = await preparePublication(q, before);
  if (!preparation.ok) return preparation.result;

  const capacity = await assertCatalogCapacity(q);
  if (!capacity.ok) return capacity.result;

  const { rows: [product] } = await q.query(
    `UPDATE products
        SET is_active = TRUE,
            is_available = TRUE,
            quality_validated = TRUE,
            needs_review = FALSE,
            lifecycle_status = 'active',
            updated_at = NOW()
      WHERE id = $1
        AND lifecycle_status = 'candidate'
        AND is_active = FALSE
      RETURNING *`,
    [before.id]
  );

  if (!product) {
    return { status: 409, body: { error: 'Candidat déjà décidé (publication concurrente)', code: 'not_pending' } };
  }
  return { status: 200, body: product };
}

async function approveProduct(q = db, productId, adminUser, { marketActor = null } = {}) {
  return withPublicationDecision(q, async tx => {
    const before = await loadCandidate(tx, productId);
    if (!before) return { status: 404, body: { error: 'Produit introuvable' } };
    if (!isPending(before)) {
      return { status: 409, body: { error: 'Candidat déjà décidé ou hors file de curation', code: 'not_pending' } };
    }

    if (marketActor) {
      if (!before.local_source && before.sourced) return { status: 403, body: { code: 'CENTRAL_APPROVAL_REQUIRED', error: 'Validation Direction requise' } };
      if (before.local_source) {
        const auth = await require('./market-supplier-service').authorize(tx, marketActor);
        await require('./catalog-market-exposure-service').assertMarketProduct(tx, productId, auth.market_id);
        if (String(adminUser?.id) !== String(marketActor.actorUserId)) return { status: 403, body: { code: 'LOCAL_ACTOR_MISMATCH', error: 'Acteur invalide' } };
      }
    } else if (before.local_source) return { status: 403, body: { code: 'LOCAL_APPROVAL_REQUIRED', error: 'Validation du responsable de marché requise' } };
    let reviewed = before;
    const reviewablePreparedContent = before.needs_review === true
      && (before.content_source === 'ai_enriched' || before.content_source === 'manual')
      && (before.name_source || before.description_source);
    if (reviewablePreparedContent) {
      reviewed = await finalizeReviewedManualPreparation(tx, productId);
    }

    const result = await publish(tx, reviewed);
    if (result.status === 200) {
      await recordCatalogPublicationDecision(tx, {
        action: 'CATALOG_PRODUCT_APPROVED',
        productId,
        productRef: result.body.product_ref || before.product_ref,
        actor: adminUser,
        before,
        after: result.body,
      });
      log.info(`Approuvé par ${adminUser?.id || 'admin'} — produit ${productId}`);
    }
    return result;
  });
}

async function rejectProduct(q = db, productId, { reason } = {}, adminUser) {
  if (!reason || !String(reason).trim()) {
    return { status: 400, body: { error: 'Raison de rejet obligatoire' } };
  }

  const work = async tx => {
    const before = await loadCandidate(tx, productId);
    if (!before) return { status: 404, body: { error: 'Produit introuvable' } };
    if (!isPending(before)) {
      return { status: 409, body: { error: 'Candidat déjà décidé ou hors file de curation', code: 'not_pending' } };
    }

    if (before.local_source) return { status: 403, body: { code: 'LOCAL_APPROVAL_REQUIRED', error: 'Validation du responsable de marché requise' } };
    const { rows: [product] } = await tx.query(
      `UPDATE products
          SET is_active = FALSE,
              lifecycle_status = 'rejected',
              needs_review = FALSE,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [productId]
    );

    await recordCatalogPublicationDecision(tx, {
      action: 'CATALOG_PRODUCT_REJECTED',
      productId,
      productRef: product.product_ref || before.product_ref,
      actor: adminUser,
      reason,
      before,
      after: product,
    });

    try {
      await createAlert(tx, {
        type: 'catalog_approval_reject',
        entityType: 'product',
        entityId: productId,
        severity: 'low',
        title: `Produit rejeté en approbation: ${reason}`,
        description: `Raison: ${reason} — décidé par ${adminUser?.id || 'admin'}`,
      });
    } catch (err) {
      log.warn({ err }, '[catalog-approval] alerte rejet ignorée:');
    }

    log.info(`Rejeté par ${adminUser?.id || 'admin'} — produit ${productId}: ${reason}`);
    return { status: 200, body: product };
  };

  if (q === db && typeof db.withTransaction === 'function') return db.withTransaction(work);
  return work(q);
}

async function overrideAndApprove(q = db, productId, { fields, reason } = {}, adminUser) {
  if (!fields || !Object.keys(fields).length) {
    return { status: 400, body: { error: 'Aucun champ à corriger fourni' } };
  }

  return withPublicationDecision(q, async tx => {
    const before = await loadCandidate(tx, productId);
    if (!before) return { status: 404, body: { error: 'Produit introuvable' } };
    if (!isPending(before)) {
      return { status: 409, body: { error: 'Candidat déjà décidé ou hors file de curation', code: 'not_pending' } };
    }

    if (before.local_source) return { status: 403, body: { code: 'LOCAL_APPROVAL_REQUIRED', error: 'Validation du responsable de marché requise' } };
    // Refuse avant d'écrire les overrides quand le catalogue est plein.
    const capacity = await assertCatalogCapacity(tx);
    if (!capacity.ok) return capacity.result;

    let overrideResult;
    try {
      overrideResult = await upsertOverrides(tx, productId, fields, { reason: reason || null, setBy: adminUser?.id || null });
    } catch (err) {
      if (err.code === 'OVERRIDE_FIELD_NOT_ALLOWED' || err.code === 'FRENCH_NOT_DETECTED') {
        return { status: 422, body: { error: err.message, code: err.code } };
      }
      throw err;
    }

    // Une correction humaine explicite clôt la revue éditoriale d'une fiche
    // pipeline à faible confiance. La source brute reste conservée dans
    // name_source/description_source ; seule la présentation client devient manual.
    const reviewablePreparedContent = overrideResult.product?.needs_review === true
      && (overrideResult.product?.content_source === 'ai_enriched' || overrideResult.product?.content_source === 'manual')
      && (overrideResult.product?.name_source || overrideResult.product?.description_source);
    if (reviewablePreparedContent) {
      overrideResult.product = await finalizeReviewedManualPreparation(tx, productId);
    }

    // Cap déjà contrôlé sous le même advisory lock ; certification + éventuelle
    // bascule SKU utilisent exactement la même frontière que l'approbation simple.
    const preparation = await preparePublication(tx, overrideResult.product);
    if (!preparation.ok) return preparation.result;
    const { rows: [product] } = await tx.query(
      `UPDATE products
          SET is_active = TRUE,
              is_available = TRUE,
              quality_validated = TRUE,
              needs_review = FALSE,
              lifecycle_status = 'active',
              updated_at = NOW()
        WHERE id = $1
          AND lifecycle_status = 'candidate'
          AND is_active = FALSE
        RETURNING *`,
      [overrideResult.product.id]
    );
    if (!product) {
      return { status: 409, body: { error: 'Candidat déjà décidé (publication concurrente)', code: 'not_pending' } };
    }

    const result = { status: 200, body: { ...product, overridden: overrideResult.overridden } };
    await recordCatalogPublicationDecision(tx, {
      action: 'CATALOG_PRODUCT_OVERRIDDEN_AND_APPROVED',
      productId,
      productRef: product.product_ref || before.product_ref,
      actor: adminUser,
      reason: reason || null,
      overriddenFields: overrideResult.overridden,
      before,
      after: product,
    });
    log.info(`Corrigé + approuvé par ${adminUser?.id || 'admin'} — produit ${productId} (${overrideResult.overridden.join(', ')})`);
    return result;
  });
}

module.exports = {
  PENDING_SOURCES,
  CATALOG_CAP_FALLBACK,
  getApprovalQueue,
  approveProduct,
  rejectProduct,
  overrideAndApprove,
  _test: { isPending, assertCatalogCapacity, withPublicationDecision, preparePublication },
};