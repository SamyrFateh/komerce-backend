/**
 * @komerce-arch
 * @role          sourcing-human-supplier-qualification
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        supplier_id, product_ref, sku, supplier_price, currency, stock_available, proof_file, note, actor
 * @outputs       qualified_human_supplier_unit (capture, observation unit, supplier_order_identity, liaison active)
 * @depends       db.js, services/suppliers/catalog-import-orchestrator.js, services/suppliers/supplier-order-identity.js, services/suppliers/normalized-product.js, services/supplier-source-resolution.js, services/sourcing-canonical-unit-product-sku-resolution.js, services/sourcing-qualified-continuity-write.js, services/sourcing-candidate-actions.js, services/catalog-promotion.js, services/product-media-storage.js
 * @used-by       routes/admin-sourcing-workspace.js
 * @db-read       suppliers, products, product_skus, sourcing_candidates, sourcing_candidate_events
 * @db-write      none
 * @db-write-via:catalog-import-orchestrator supplier_catalog_imports, sourcing_candidates, sourcing_sources, sourcing_captures, sourcing_observations, sourcing_canonical_entities, sourcing_resolution_bindings
 * @db-write-via:sourcing-candidate-actions sourcing_candidates, sourcing_candidate_events
 * @db-write-via:catalog-promotion product_skus
 * @db-txn        liaison_sku_candidat_relecture_in_one_transaction
 * @doctrine      docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md
 * @impact-areas  sourcing, purchasing, catalog
 * @version       2026-12
 */
'use strict';

const crypto = require('node:crypto');
const db = require('../db');
const catalogImport = require('./suppliers/catalog-import-orchestrator');
const { validateNormalizedProduct } = require('./suppliers/normalized-product');
const { normalizeIdentity, identitiesMatch } = require('./suppliers/supplier-order-identity');
const { resolveSupplierSource, SOURCE_STATUS } = require('./supplier-source-resolution');
const { resolveCanonicalUnitForProductSku } = require('./sourcing-canonical-unit-product-sku-resolution');
const continuityWrite = require('./sourcing-qualified-continuity-write');
const candidateActions = require('./sourcing-candidate-actions');
const catalogPromotion = require('./catalog-promotion');

const HUMAN_PROVIDERS = ['local', 'whatsapp'];
const CURRENCIES = ['AED', 'EUR', 'USD', 'KMF', 'PLN', 'XAF'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fail = (code, status = 409, details) => Object.assign(new Error(code), { code, status, ...(details ? { details } : {}) });
const text = (v) => (typeof v === 'string' ? v.trim() : '');

function validateInput(input = {}) {
  const supplierId = text(input.supplier_id).toLowerCase();
  const productRef = text(input.product_ref);
  const sku = text(input.sku);
  if (!UUID.test(supplierId)) throw fail('HUMAN_QUALIFICATION_SUPPLIER_REQUIRED', 400);
  if (!productRef || !sku) throw fail('HUMAN_QUALIFICATION_UNIT_REQUIRED', 400);
  const price = Number(input.supplier_price);
  if (!Number.isFinite(price) || price <= 0 || price > 10000000) throw fail('HUMAN_QUALIFICATION_PRICE_INVALID', 400);
  const currency = text(input.currency).toUpperCase();
  if (!CURRENCIES.includes(currency)) throw fail('HUMAN_QUALIFICATION_CURRENCY_INVALID', 400);
  const stockRaw = input.stock_available;
  const stock = typeof stockRaw === 'string' && stockRaw.trim() !== '' ? Number(stockRaw) : stockRaw;
  if (!Number.isSafeInteger(stock) || stock < 0) throw fail('HUMAN_QUALIFICATION_STOCK_INVALID', 400);
  const note = text(input.note).slice(0, 1000);
  return { supplierId, productRef, sku, price, currency, stock, note };
}

function validateProof(proof) {
  const sha = text(proof?.sha256).toLowerCase();
  const url = text(proof?.url);
  if (!/^[a-f0-9]{64}$/.test(sha) || !/^https:\/\//.test(url)) throw fail('HUMAN_QUALIFICATION_PROOF_REQUIRED', 422);
  return { sha256: sha, url, file_id: text(proof.file_id) || null };
}

function actorOf(actor) {
  if (!UUID.test(String(actor?.id || ''))) throw fail('HUMAN_QUALIFICATION_ACTOR_REQUIRED', 403);
  return String(actor.id);
}

function unitRefFor(supplierId, productId, skuId) {
  const h = crypto.createHash('sha256').update([supplierId, productId, skuId].join('|')).digest('hex').slice(0, 16);
  return `human-${h}`;
}

async function loadScope(q, v) {
  const { rows: [supplier] } = await q.query(
    `SELECT id, name, lower(platform) AS platform, system_key FROM suppliers
      WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`, [v.supplierId]);
  if (!supplier || supplier.system_key === 'central_hub') throw fail('HUMAN_QUALIFICATION_SUPPLIER_NOT_FOUND', 404);
  if (!HUMAN_PROVIDERS.includes(supplier.platform)) throw fail('HUMAN_QUALIFICATION_SUPPLIER_NOT_HUMAN', 422);
  const { rows } = await q.query(
    `SELECT p.id AS product_id, p.product_ref, p.name, k.id AS sku_id, k.sku, k.supplier_sku, k.variant_combo,
            k.supplier_unit_ref, k.supplier_order_identity
       FROM products p JOIN product_skus k ON k.product_id = p.id
      WHERE p.product_ref = $1 AND k.sku = $2 AND k.is_active = TRUE`, [v.productRef, v.sku]);
  if (rows.length !== 1) throw fail('HUMAN_QUALIFICATION_UNIT_NOT_FOUND', 404);
  // Produit déjà constitué par import puis promotion chez CE fournisseur : même référence produit fournisseur, sinon la résolution canonique créerait une seconde entité.
  const { rows: [prior] } = await q.query(
    `SELECT supplier_product_id, normalized_source_contract AS contract FROM sourcing_candidates
      WHERE product_id = $1 AND supplier_name = $2 AND supplier_product_id IS NOT NULL
      ORDER BY created_at LIMIT 1`, [rows[0].product_id, supplier.name]);
  return { supplier, unit: { ...rows[0], prior_supplier_product_id: prior?.supplier_product_id || null, prior_contract: prior?.contract || null } };
}

function buildContract({ supplier, unit, v, identity, unitRef, proof, actorId, at }) {
  const supplierSku = unit.supplier_sku || unit.sku;
  const combo = unit.variant_combo && typeof unit.variant_combo === 'object' && !Array.isArray(unit.variant_combo)
    && Object.values(unit.variant_combo).every((x) => typeof x === 'string' && x) ? unit.variant_combo : {};
  const contract = {
    schema_version: '2',
    supplier_name: supplier.name,
    supplier_product_id: unit.prior_supplier_product_id || `human:${unit.product_ref}`,
    product_name: unit.prior_contract?.product_name || (unit.name && unit.name.length >= 2 ? unit.name : unit.product_ref),
    // Mêmes indices d'identité que l'import initial : la résolution canonique rattache l'observation à l'entité existante.
    ...Object.fromEntries(['supplier_category', 'description', 'image_url', 'product_url'].filter((k) => unit.prior_contract?.[k]).map((k) => [k, unit.prior_contract[k]])),
    purchase_price: v.price,
    currency: v.currency,
    stock_available: v.stock,
    // Médias fournisseur de l'offre déjà constituée : conservés tels quels (le contrat source remplace le précédent).
    ...(Array.isArray(unit.prior_contract?.media) && unit.prior_contract.media.length ? { media: unit.prior_contract.media } : {}),
    option_axes: Object.entries(combo).map(([key, value]) => ({ key, values: [value] })),
    sellable_units: [{
      supplier_sku: supplierSku,
      supplier_unit_ref: unitRef,
      supplier_order_identity: identity,
      option_values: combo,
      stock_available: v.stock,
      purchase_price: v.price,
      currency: v.currency,
      is_active: true,
    }],
    raw_payload: {
      qualification: 'human_supplier',
      provider: identity.provider,
      proof_sha256: proof.sha256,
      proof_url: proof.url,
      note: v.note || null,
      qualified_by: actorId,
      qualified_at: at,
    },
  };
  const verdict = validateNormalizedProduct(contract);
  if (!verdict.valid) throw fail('HUMAN_QUALIFICATION_CONTRACT_INVALID', 422, { errors: verdict.errors });
  return { contract, supplierSku };
}

async function readbackResolved(d, client, unit, supplierId, identity, unitRef) {
  const resolved = await d.resolveUnit(unit.sku_id, client.query.bind(client));
  if (resolved.status !== 'RESOLVED' || resolved.supplier_unit_ref !== unitRef
      || !identitiesMatch(resolved.supplier_order_identity, identity)) {
    throw fail('HUMAN_QUALIFICATION_NOT_RESOLVED', 409, { status: resolved.status, reason: resolved.reason || null });
  }
  const obs = await d.loadObservation(client, {
    canonical_unit_id: resolved.canonical_unit_id, supplier_unit_ref: unitRef,
    supplier_order_identity: identity, supplier_id: supplierId,
  });
  return { canonical_unit_id: resolved.canonical_unit_id, observation_id: obs.observation_id, observation: obs };
}

function sameQualification(obs, v) {
  const n = obs?.normalized || {};
  return Number(n.purchase_price) === v.price && n.currency === v.currency && Number(n.stock_available) === v.stock;
}

async function lastProofSha(q, productId, supplierProductId) {
  const { rows: [row] } = await q.query(
    `SELECT e.changes->>'proof_sha256' AS sha FROM sourcing_candidate_events e
       JOIN sourcing_candidates c ON c.id = e.candidate_id
      WHERE c.product_id = $1 AND c.supplier_product_id = $2 AND e.changes->>'action' = 'HUMAN_SUPPLIER_QUALIFIED'
      ORDER BY e.created_at DESC LIMIT 1`, [productId, supplierProductId]);
  return row?.sha || null;
}

/**
 * Qualifie une unité exacte auprès d'un fournisseur humain (local / whatsapp).
 * Produit capture + observation `unit` portant la supplier_order_identity,
 * liaison canonique active, puis relit le serveur avant de rendre un succès.
 * N'assouplit aucune garde (MANUAL_SUPPLIER_IDENTITY_REQUIRED,
 * CONTINUITY_OBSERVATION_UNVERIFIED) : politique et approbation de continuité
 * restent des gestes distincts.
 */
async function qualifyHumanSupplierUnit(input, proofInput, actor, deps = {}) {
  const d = {
    db, importCatalog: catalogImport.importCatalog, resolveSource: resolveSupplierSource,
    link: candidateActions.linkCandidateToExistingProduct,
    applyIdentity: catalogPromotion.applyHumanSupplierIdentityToSku,
    resolveUnit: resolveCanonicalUnitForProductSku, loadObservation: continuityWrite.loadObservation, ...deps,
  };
  const actorId = actorOf(actor);
  const v = validateInput(input);
  const proof = validateProof(proofInput);
  const { supplier, unit } = await loadScope(d.db, v);

  const source = await d.resolveSource(d.db, { productId: unit.product_id, provider: supplier.platform, requiredSupplierId: supplier.id });
  if (source.status !== SOURCE_STATUS.RESOLVED || source.mapping?.supplier_id !== supplier.id) {
    throw fail('HUMAN_QUALIFICATION_SUPPLIER_MAPPING_REQUIRED');
  }

  // Référence d'unité déjà posée par la constitution de l'offre (import puis promotion) : conservée ; sinon dérivée de façon stable.
  const unitRef = unit.supplier_unit_ref || unitRefFor(supplier.id, unit.product_id, unit.sku_id);
  const identity = normalizeIdentity({ provider: supplier.platform, version: 1, payload: { supplier_id: supplier.id, supplier_unit_ref: unitRef } }, unitRef);
  if (unit.supplier_order_identity && !identitiesMatch(unit.supplier_order_identity, identity)) throw fail('HUMAN_QUALIFICATION_IDENTITY_CONFLICT');

  const supplierProductId = unit.prior_supplier_product_id || `human:${unit.product_ref}`;
  const base = { product_ref: unit.product_ref, sku: unit.sku, supplier_id: supplier.id, supplier_unit_ref: unitRef, supplier_order_identity: identity };

  // Idempotence : même preuve, même prix/devise/stock, déjà lu côté serveur = même résultat, aucune écriture.
  if (unit.supplier_order_identity && await lastProofSha(d.db, unit.product_id, supplierProductId) === proof.sha256) {
    const client = await d.db.getClient();
    try {
      const rb = await readbackResolved(d, client, unit, supplier.id, identity, unitRef);
      if (sameQualification(rb.observation, v)) {
        return { status: 'ALREADY_QUALIFIED', idempotent: true, ...base, canonical_unit_id: rb.canonical_unit_id, observation_id: rb.observation_id,
          supplier_price: v.price, currency: v.currency, stock_available: v.stock, proof_sha256: proof.sha256 };
      }
    } catch (err) {
      if (!String(err.code || '').startsWith('HUMAN_QUALIFICATION_') && !String(err.code || '').startsWith('CONTINUITY_')) throw err;
    } finally { client.release(); }
  }

  const at = new Date().toISOString();
  const { contract } = buildContract({ supplier, unit, v, identity, unitRef, proof, actorId, at });
  const imported = await d.importCatalog(
    { source_type: 'manual', supplier_id: supplier.id, supplier_name: supplier.name, notes: `human_supplier_qualification:${proof.sha256}` },
    actorId,
    async () => ({ products: [contract], invalid: [], principal_ref: `human-supplier:${supplier.id}` })
  );
  if (imported.status >= 400 || !imported.body?.import_id) throw fail('HUMAN_QUALIFICATION_IMPORT_REFUSED', imported.status || 422, { reason: imported.body?.error || null });
  if (Number(imported.body.accepted || 0) !== 1) throw fail('HUMAN_QUALIFICATION_IMPORT_REFUSED', 422, { errors: imported.body.errors || [] });
  const capture = imported.body.shadow_ingestion;
  if (capture?.status !== 'recorded') throw fail('HUMAN_QUALIFICATION_CAPTURE_FAILED', 502, { status: capture?.status || null });

  const client = await d.db.getClient();
  try {
    await client.query('BEGIN');
    await d.link(client, {
      importId: imported.body.import_id, supplierName: supplier.name, supplierProductId, productId: unit.product_id, actorId,
      audit: {
        product_ref: unit.product_ref, sku: unit.sku, supplier_id: supplier.id, provider: supplier.platform,
        supplier_unit_ref: unitRef, supplier_price: v.price, currency: v.currency, stock_available: v.stock,
        proof_sha256: proof.sha256, proof_url: proof.url, note: v.note || null, qualified_at: at,
      },
    });
    await d.applyIdentity(client, { productId: unit.product_id, skuId: unit.sku_id, supplierSku: unit.supplier_sku || unit.sku, supplierUnitRef: unitRef, identity });
    const rb = await readbackResolved(d, client, unit, supplier.id, identity, unitRef);
    await client.query('COMMIT');
    return { status: 'QUALIFIED', idempotent: false, ...base, canonical_unit_id: rb.canonical_unit_id, observation_id: rb.observation_id,
      supplier_price: v.price, currency: v.currency, stock_available: v.stock, proof_sha256: proof.sha256, qualified_by: actorId, qualified_at: at,
      next_step: 'POLITIQUE_ET_APPROBATION_DE_CONTINUITE_REQUISES' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { qualifyHumanSupplierUnit, validateInput, validateProof, unitRefFor, HUMAN_PROVIDERS };
