/**
 * @komerce-arch
 * @role          canonical-sourcing-workspace-service
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        business_references, sourcing_action_payloads, authenticated_actor
 * @outputs       global_sourcing_projection, sourcing_mutation_result
 * @depends       db.js, services/pricing-engine.js, services/customs-dynamic-category-classifier.js, services/sourcing-analysis.js, services/sourcing-mutations.js, services/sourcing-candidate-actions.js, services/sourcing-import-dispatch.js, services/sourcing-source-autopilot.js, services/sourcing-source-registry.js, services/sourcing-provider-control-policy.js, services/suppliers/catalog-import-orchestrator.js, services/supplier-registry-service.js, utils/recipe-data.js
 * @used-by       routes/admin-sourcing-workspace.js
 * @db-read       products, sourcing_candidates, supplier_catalog_imports, suppliers, sourcing_sources, sourcing_captures, boutique_categories, boutique_subcategories
 * @db-write-via:sourcing-mutations products
 * @db-write-via:catalog-product-mutation-service products
 * @db-write-via:sourcing-candidate-actions sourcing_candidates, sourcing_candidate_events, products, catalog_media, product_variants, product_skus, product_sku_media
 * @db-write-via:catalog-import-orchestrator supplier_catalog_imports, sourcing_candidates
 * @db-write-via:sourcing-source-autopilot sourcing_sources, sourcing_captures
 * @db-write-via:sourcing-provider-control-policy sourcing_sources, sourcing_provider_control_events
 * @db-txn        delegated_to_domain_authorities
 * @doctrine      global_sourcing_authority, browser_business_refs_only, source_autopilot_authority_delegated, workspace_orchestrates_not_reimplements
 * @impact-areas  sourcing, catalog, admin-dashboard
 * @version       2026-09
 */

'use strict';

const db = require('../db');
const sourcingAnalysis = require('./sourcing-analysis');
const sourcingMutations = require('./sourcing-mutations');
const candidateActions = require('./sourcing-candidate-actions');
const importDispatch = require('./sourcing-import-dispatch');
const credentialService = require('./provider-credential-service');
const { isRecipeSourceRef, isRecipeSupplierName } = require('../utils/recipe-data');
const sourceAutopilot = require('./sourcing-source-autopilot');
const sourceRegistry = require('./sourcing-source-registry');
const providerPolicy = require('./sourcing-provider-control-policy');
const catalogImport = require('./suppliers/catalog-import-orchestrator');
const supplierRegistry = require('./supplier-registry-service');
const fxAuthority = require('./fx-authority');
const productMutation = require('./catalog-product-mutation-service');
const pricingEngine = require('./pricing-engine');
const categoryClassifier = require('./customs-dynamic-category-classifier');
const commercialMapping = require('./supplier-commercial-category-mapping');
const { resolveCommercialObjectTaxonomy, resolveCommercialTaxonomyVerdict } = require('./catalog-candidate-product-service');
const categoryAgreement = require('./commercial-category-agreement');

class SourcingWorkspaceError extends Error {
  constructor(status, message, code = null, details = null) {
    super(message);
    this.name = 'SourcingWorkspaceError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function stripInternalIds(value) {
  if (Array.isArray(value)) return value.map(stripInternalIds);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    const lowerKey = String(key).toLowerCase();
    if (lowerKey === 'id' || lowerKey === 'ids' || lowerKey.endsWith('_id') || lowerKey.endsWith('_ids') || /Ids?$/.test(key)) continue;
    out[key] = stripInternalIds(child);
  }
  return out;
}

async function resolveProductRef(productRef, q = db) {
  const { rows: [row] } = await q.query(
    'SELECT id, product_ref FROM products WHERE product_ref = $1',
    [productRef]
  );
  if (!row) throw new SourcingWorkspaceError(404, 'Produit introuvable', 'product_not_found');
  return row;
}

async function resolveCandidateRef(candidateRef, q = db) {
  const { rows: [row] } = await q.query(
    'SELECT id, candidate_ref FROM sourcing_candidates WHERE candidate_ref = $1',
    [candidateRef]
  );
  if (!row) throw new SourcingWorkspaceError(404, 'Candidat introuvable', 'candidate_not_found');
  return row;
}

async function listPortfolio() {
  const { synthesis, analysis } = await sourcingAnalysis.getPortfolioView();
  const products = Array.isArray(analysis?.products) ? analysis.products : [];
  const ids = products.map(p => p.id).filter(Boolean);
  const refById = new Map();
  if (ids.length) {
    const { rows } = await db.query(
      'SELECT id, product_ref FROM products WHERE id = ANY($1::uuid[])',
      [ids]
    );
    rows.forEach(row => refById.set(String(row.id), row.product_ref));
  }

  return {
    synthesis: stripInternalIds(synthesis || {}),
    products: products.map(product => ({
      ...stripInternalIds(product),
      product_ref: refById.get(String(product.id)) || product.product_ref || null,
    })),
  };
}

async function listImports() {
  const { rows } = await db.query(
    `SELECT i.import_ref,
            i.supplier_name,
            i.source_type,
            i.source_filename,
            i.notes,
            i.total_items,
            i.status,
            i.ready_count,
            i.quarantined_count,
            i.rejected_count,
            i.imported_at,
            i.finished_at,
            COUNT(sc.id)::int AS candidates_count,
            COUNT(sc.id) FILTER (WHERE sc.state = 'imported_to_catalog')::int AS imported_count
       FROM supplier_catalog_imports i
       LEFT JOIN sourcing_candidates sc ON sc.import_id = i.id
      GROUP BY i.id
      ORDER BY i.imported_at DESC
      LIMIT 100`
  );
  return rows;
}

async function listCandidates(focusedCandidateRef = null) {
  const { rows } = await db.query(
    `SELECT sc.candidate_ref,
            si.import_ref,
            p.product_ref,
            sc.supplier_name,
            sc.supplier_product_id,
            sc.product_name,
            sc.supplier_category,
            sc.purchase_price,
            sc.currency,
            sc.image_url,
            sc.product_url,
            sc.description,
            sc.stock_available,
            sc.min_order_qty,
            sc.supplier_delay_days,
            sc.weight_kg,
            sc.komerce_category,
            sc.commercial_taxonomy_review,
            sc.estimated_weight_kg,
            sc.estimated_volume_m3,
            sc.purchase_price_kmf,
            sc.target_margin_pct,
            sc.scan_result,
            sc.scan_at,
            sc.confidence,
            sc.state,
            sc.promotion_status,
            sc.promotion_reasons,
            sc.findings,
            sc.notes,
            sc.rejected_reason,
            sc.created_at,
            sc.updated_at
       FROM sourcing_candidates sc
       LEFT JOIN supplier_catalog_imports si ON si.id = sc.import_id
       LEFT JOIN products p ON p.id = sc.product_id
      ORDER BY CASE WHEN sc.candidate_ref = $1 THEN 0 ELSE 1 END,
               sc.updated_at DESC
      LIMIT 250`, [focusedCandidateRef]
  );
  return rows;
}

// Dedicated read-only registry. Keep the existing workspace/proof contract unchanged.
const CANDIDATE_REGISTRY_STATES = Object.freeze(['raw_imported','normalized','scanned','test_ready','watchlist','imported_to_catalog','quarantined','rejected','archived']);
async function listCandidateRegistry({ state = 'all', offset = '0' } = {}) {
  if (typeof state !== 'string' || (state !== 'all' && !CANDIDATE_REGISTRY_STATES.includes(state))
      || typeof offset !== 'string' || !/^\d{1,9}$/.test(offset)) {
    throw new SourcingWorkspaceError(400, 'Filtre ou pagination invalide.', 'sourcing_registry_invalid_filter');
  }
  const start = Number(offset), limit = 50;
  if (start % limit !== 0) throw new SourcingWorkspaceError(400, 'Pagination invalide.', 'sourcing_registry_invalid_filter');
  const { rows } = await db.query(
    `SELECT sc.candidate_ref, sc.product_name, sc.supplier_name, sc.state, p.product_ref
       FROM sourcing_candidates sc
       LEFT JOIN products p ON p.id = sc.product_id
      WHERE ($1::text IS NULL OR sc.state = $1)
      ORDER BY sc.updated_at DESC, sc.candidate_ref ASC
      LIMIT $2 OFFSET $3`, [state === 'all' ? null : state, limit + 1, start]);
  return { scope: { mode: 'global_sourcing' }, state, offset: start, limit,
    has_more: rows.length > limit, candidates: rows.slice(0, limit) };
}

function buildSummary({ portfolio, candidates, imports, suppliers, sources }) {
  const states = {};
  candidates.forEach(candidate => { states[candidate.state] = (states[candidate.state] || 0) + 1; });
  return {
    portfolio_products: portfolio.products.length,
    candidates_total: candidates.length,
    candidates_scanned: states.scanned || 0,
    candidates_watchlist: states.watchlist || 0,
    candidates_rejected: states.rejected || 0,
    candidates_promoted: states.imported_to_catalog || 0,
    imports: imports.length,
    sourcing_suppliers: suppliers.length,
    sourcing_sources: sources.length,
    sourcing_sources_autopilot_on: sources.filter(source => source.autopilot_enabled).length,
  };
}

// Mesure de chaque lecture (ms) pour l'en-tête Server-Timing : rend visible la section lente en prod.
function timed(timings, label, promise) {
  const startedAt = Date.now();
  return Promise.resolve(promise).finally(() => {
    if (timings) timings[label] = Date.now() - startedAt;
  });
}

async function buildWorkspace({ timings = null, candidateRef = null } = {}) {
  const [portfolio, imports, candidates, suppliers, sources] = await Promise.all([
    timed(timings, 'portfolio', listPortfolio()),
    timed(timings, 'imports', listImports()),
    timed(timings, 'candidates', listCandidates(candidateRef)),
    timed(timings, 'suppliers', supplierRegistry.listSuppliers()),
    timed(timings, 'sources', sourceAutopilot.listSources()),
  ]);
  return {
    scope: { mode: 'global_sourcing' },
    summary: buildSummary({ portfolio, candidates, imports, suppliers, sources }),
    portfolio,
    imports,
    candidates,
    suppliers,
    sources,
    connectors: importDispatch.connectorCatalog(),
  };
}

async function listCatalogSuppliers() {
  const { rows } = await db.query(
    `SELECT id, name, platform, owner_scope, system_key
       FROM suppliers
      WHERE is_active = TRUE AND deleted_at IS NULL
      ORDER BY CASE WHEN system_key = 'central_hub' THEN 0 ELSE 1 END, lower(name), id`
  );
  return rows.map(row => ({ ...row, recipe: isRecipeSupplierName(row.name) }));
}

function projectSourceControl(source) {
  const capabilities = {
    discovery: Boolean(source.discovery_enabled),
    sync: Boolean(source.sync_enabled),
    import: Boolean(source.import_enabled),
    production: Boolean(source.production_enabled),
  };
  const hardBlockers = [];
  if (!source.runtime_enabled) hardBlockers.push('Runtime autopilot désactivé');
  if (source.status !== 'active') hardBlockers.push('Source inactive');
  if (!source.connector_ready) hardBlockers.push(source.connector_reason || 'Connecteur non prêt');
  if (!source.discovery_ready) hardBlockers.push('Discovery non prête');
  // Fail-closed : l'état crédentiel est décidé par le backend (coffre / session / repli serveur).
  const credentialStatus = source.credential_status || 'missing';
  if (credentialStatus === 'missing') hardBlockers.push('Identifiants à configurer');
  if (credentialStatus === 'invalid') hardBlockers.push('Identifiants refusés ou expirés');

  const preparationRequired = [];
  if (credentialStatus === 'untested') preparationRequired.push('Test de connexion');
  if (!capabilities.discovery) preparationRequired.push('Discovery');
  if (!capabilities.sync) preparationRequired.push('Sync');
  if (!capabilities.import) preparationRequired.push('Import');
  if (!source.production_runtime_certified) preparationRequired.push('Certification runtime');
  if (!capabilities.production) preparationRequired.push('Production');

  const autopilotReady = hardBlockers.length === 0 && preparationRequired.length === 0;
  // Un import réellement certifié prouve aussi la connexion : une source déjà certifiée n'est
  // jamais « à tester ». Le test de connexion reste informatif et distinct de la certification.
  const connectionVerified = source.connection_test_status === 'ok' || Boolean(source.production_runtime_certified);
  const captureFailed = /fail|error/i.test(String(source.last_capture_status || ''));
  const enabled = Boolean(source.autopilot_enabled);
  let state;
  if (source.status !== 'active') state = 'archived';
  else if (enabled && autopilotReady) state = 'active';
  else if (!source.connector_ready || credentialStatus === 'missing') state = 'to_configure';
  else if (hardBlockers.length > 0 || enabled) state = 'blocked';
  else if (captureFailed) state = 'error';
  else if (!connectionVerified) state = 'connection_to_test';
  else if (preparationRequired.length > 0) state = 'to_certify';
  else state = 'ready';

  return {
    source_ref: source.source_ref,
    label: source.label || source.adapter_type || source.source_ref,
    recipe: isRecipeSourceRef(source.source_ref),
    display_name: source.display_name ?? null,
    supplier_name: source.supplier_name || null,
    autopilot_enabled: Boolean(source.autopilot_enabled),
    autopilot_ready: autopilotReady,
    activation_ready: hardBlockers.length === 0,
    blocker: hardBlockers[0] || (autopilotReady ? null : 'Préparation automatique requise'),
    hard_blockers: hardBlockers,
    preparation_required: preparationRequired,
    runtime_enabled: Boolean(source.runtime_enabled),
    connector_ready: Boolean(source.connector_ready),
    production_runtime_certified: Boolean(source.production_runtime_certified),
    state,
    archived: source.status !== 'active',
    connector_label: source.connector_label || null,
    connection: {
      connector_ready: Boolean(source.connector_ready),
      verified: connectionVerified,
      test_status: source.connection_test_status || null,
      test_code: source.connection_test_code || null,
      tested_at: source.connection_tested_at || null,
    },
    credential_status: credentialStatus,
    credential_in_vault: Boolean(source.credential_in_vault),
    auth: source.auth || { mode: 'none', scope: null, fields: [] },
    onboarding_ready: source.onboarding_ready === true,
    onboarding: source.onboarding || null,
    capabilities,
    last_capture_status: source.last_capture_status || null,
    last_capture_at: source.last_capture_at || null,
  };
}

async function listSourceControls() {
  const sources = await sourceAutopilot.listSources();
  return sources.map(projectSourceControl);
}

async function updatePortfolioProduct(productRef, body, actor) {
  const product = await resolveProductRef(productRef);
  const result = await sourcingMutations.updateProduct(product.id, body || {});
  if (result.status >= 400) {
    throw new SourcingWorkspaceError(result.status, result.body?.error || 'Mutation sourcing refusée', 'sourcing_product_update_failed');
  }
  return {
    success: true,
    product: {
      ...stripInternalIds(result.body?.product || {}),
      product_ref: productRef,
    },
    actor: actor?.id ? { role: actor.role } : null,
  };
}

async function importCatalog(body, actor) {
  let result = await catalogImport.importCatalog(body || {}, actor?.id || null, importDispatch.dispatchToConnector);
  if (result.status < 400) result = await candidateActions.handoffImportResult(result, actor?.id || null);
  if (result.status >= 400) {
    throw new SourcingWorkspaceError(result.status, result.body?.error || 'Import refusé', 'sourcing_import_failed', stripInternalIds(result.body || {}));
  }
  let importRef = null;
  if (result.body?.import_id) {
    const { rows: [row] } = await db.query('SELECT import_ref FROM supplier_catalog_imports WHERE id = $1', [result.body.import_id]);
    importRef = row?.import_ref || null;
  }
  return {
    ...stripInternalIds(result.body || {}),
    import_ref: importRef,
  };
}

const productText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

async function requireManualSupplier(supplierId, marketId) {
  const supplier = await supplierRegistry.requireSupplier(supplierId);
  if (!supplier.is_active) throw new SourcingWorkspaceError(409, 'Ce fournisseur est inactif', 'supplier_inactive');
  if (!['local', 'whatsapp'].includes(supplier.platform)) throw new SourcingWorkspaceError(409, 'Un fournisseur API s’importe depuis Sources', 'supplier_platform_manual_only');
  if (marketId ? String(supplier.owner_market_id) !== String(marketId) : supplier.owner_scope === 'market') throw new SourcingWorkspaceError(403, 'Cette fiche est gérée par le responsable de son marché', 'supplier_not_managed_here');
  return supplier;
}

/** Données brutes : les lignes partent en Raffinerie en gardant leur fournisseur. */
async function importSupplierProducts(supplierId, body, actor, { marketId = null } = {}) {
  const supplier = await requireManualSupplier(supplierId, marketId);
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!items.length || items.length > 200) throw new SourcingWorkspaceError(400, 'Ajoutez entre 1 et 200 produits', 'supplier_import_size');
  // Le contrat d'import ne connaît pas le franc CFA : prix indicatif converti à la parité fixe, original gardé dans la donnée brute.
  // Le prix d'achat réel se confirme ensuite sur l'offre, dans sa devise.
  const rows = [];
  for (const item of items) {
    const row = { supplier_product_id: productText(item?.reference), product_name: productText(item?.name), purchase_price: Number(item?.price), currency: productText(item?.currency).toUpperCase() };
    if (row.currency === 'XAF' && row.purchase_price > 0) {
      Object.assign(row, { source_price: row.purchase_price, source_currency: 'XAF',
        purchase_price: Number((await fxAuthority.convert({ amount: row.purchase_price, from: 'XAF', to: 'EUR' })).amount), currency: 'EUR' });
    }
    rows.push(row);
  }
  const result = await importCatalog({ source_type: 'manual', supplier_id: supplier.id, items: rows }, actor);
  return { supplier_id: supplier.id, import_ref: result.import_ref, accepted: Number(result.accepted || 0) };
}

/**
 * Fiche complète saisie à la main : même contrat source, mêmes contrôles et même brouillon inactif qu'un import,
 * sans étape manuelle de Raffinerie. Si un contrôle refuse, le candidat y reste avec son fournisseur.
 */
async function createSupplierProduct(supplierId, body, photoUrls, actor, { marketId = null, prefilled = false, draftOnly = false } = {}) {
  const supplier = await requireManualSupplier(supplierId, marketId);
  const name = productText(body?.name); const reference = productText(body?.reference); const description = String(body?.description || '').trim();
  const category = productText(body?.category); const subcategory = productText(body?.subcategory);
  const weight = Number(body?.weight_g); let price = draftOnly ? null : Number(body?.price); const stock = draftOnly ? null : Number(body?.stock); let currency = productText(body?.currency).toUpperCase();
  if (draftOnly && (body?.price != null || body?.stock != null || (Array.isArray(body?.units) && body.units.some(u => u.price != null || u.quantity != null)))) throw new SourcingWorkspaceError(422, 'Un brouillon sans achat ne contient aucun prix ni quantité.', 'supplier_draft_purchase_fields');
  const variants = [...new Set(String(body?.variants || '').split(',').map(productText).filter(Boolean))];
  const missing = [[name.length >= 2, 'nom'], [reference, 'référence fournisseur'], [description.length >= 20, 'description (20 caractères au moins)'], [category && subcategory, 'catégorie'],
    [weight > 0 || prefilled, 'poids'], [(draftOnly || price > 0) && /^[A-Z]{3}$/.test(currency), 'prix et devise'], [draftOnly || (Number.isInteger(stock) && stock >= 0 && body?.stock !== ''), 'quantité disponible'], [photoUrls.length > 0, 'photo']].filter(([ok]) => !ok).map(([, label]) => label);
  if (missing.length) throw new SourcingWorkspaceError(422, `À compléter : ${missing.join(', ')}`, 'supplier_product_incomplete');
  const { rows: [twin] } = await db.query('SELECT product_ref FROM products WHERE lower(btrim(name)) = lower($1) LIMIT 1', [name]);
  if (twin) throw new SourcingWorkspaceError(409, `Ce produit existe déjà (${twin.product_ref}) : utilisez « Rattacher »`, 'supplier_product_exists');
  if (draftOnly) {
    const { rows: [existing] } = await db.query('SELECT id FROM sourcing_candidates WHERE supplier_product_id=$1 AND (supplier_id=$2 OR supplier_name=$3) LIMIT 1', [reference,supplier.id,supplier.name]);
    if (existing) throw new SourcingWorkspaceError(409, 'Cette référence existe déjà : reprenez sa fiche.', 'supplier_draft_reference_exists');
  }
  // Même règle que l'import : le contrat ne connaît pas le franc CFA, l'offre locale garde le prix réel dans sa devise.
  const original = currency === 'XAF' ? { source_price: price, source_currency: 'XAF' } : {};
  if (currency === 'XAF') { if (!draftOnly) price = Number((await fxAuthority.convert({ amount: price, from: 'XAF', to: 'EUR' })).amount); currency = 'EUR'; }
  const units = Array.isArray(body?.units) && body.units.length ? body.units : variants.map(label => ({ label, quantity: stock }));
  // Achat local : la quantité annoncée vit sur l'offre. Seules les pièces comptées au relais deviennent du stock.
  const axis = productText(body?.axis) || 'variante';
  const announced = quantity => draftOnly ? null : (marketId ? 0 : quantity);
  // Un choix nommé (couleur, taille) ou l'ancien axe unique. Une photo appartient au premier choix : la couleur, pas la taille.
  const optionsOf = u => u?.options || (u?.label ? { [axis]: u.label } : {});
  const keys = Object.keys(optionsOf(units[0]));
  const unit = async (label, index, quantity = stock, variant = {}) => {
    const ref = productText(variant.reference) || (units.length ? `${reference}-${index + 1}` : reference);
    const variantPrice = variant.price == null ? price : original.source_currency === 'XAF' ? Number((await fxAuthority.convert({amount: variant.price, from:'XAF',to:'EUR'})).amount) : Number(variant.price);
    return { supplier_sku: ref, supplier_unit_ref: ref, option_values: label ? optionsOf({ ...variant, label }) : {}, stock_available: announced(quantity), purchase_price: variantPrice, currency, is_active: true,
      media_refs: label ? photoUrls.flatMap((_,i)=>body.photoVariants?.[i]===optionsOf({ ...variant, label })[keys[0]]?[`${reference}-photo-${i+1}`]:[]) : [],
      supplier_order_identity: { provider: supplier.platform, version: 1, payload: { supplier_id: supplier.id, supplier_unit_ref: ref } } };
  };
  const imported = await importCatalog({ source_type: 'manual', supplier_id: supplier.id, notes: draftOnly ? 'supplier_cockpit:draft_no_purchase' : 'supplier_cockpit:complete', items: [{
    schema_version: '2', source_locale: 'fr', ...original, ...(draftOnly ? {draft_only:true} : {}), supplier_product_id: reference, product_name: name, description, supplier_category: `${category} > ${subcategory}`,
    purchase_price: price, currency, stock_available: announced(stock), ...(weight > 0 ? { weight_kg: weight / 1000 } : {}), image_url: photoUrls[0], dimensions: body.dimensions || null,
    media: photoUrls.map((url, i) => ({ url, role: 'PRODUCT', supplier_media_id: `${reference}-photo-${i + 1}`, ...(body.photoVariants?.[i] ? { option_values: { [keys[0]]:body.photoVariants[i] } } : {}) })),
    option_axes: keys.map(key => ({ key, values: [...new Set(units.map(u => optionsOf(u)[key]))] })), sellable_units: units.length ? await Promise.all(units.map((u, i) => unit(u.label, i, u.quantity, u))) : [await unit(null, 0)],
  }] }, actor);
  const find = async () => (await db.query(
    `SELECT c.id, c.candidate_ref, c.komerce_category, p.product_ref FROM sourcing_candidates c JOIN supplier_catalog_imports i ON i.id = c.import_id LEFT JOIN products p ON p.id = c.product_id
      WHERE i.import_ref = $1 AND c.supplier_product_id = $2 LIMIT 1`, [imported.import_ref, reference])).rows[0];
  let candidate = await find();
  if (!candidate) throw new SourcingWorkspaceError(422, 'Produit refusé par les contrôles d’import', 'supplier_product_refused');
  try {
    // Douane non reconnue dans le titre : le lien rayon › douane géré par la Direction la complète, puis l'analyse est refaite.
    if (!candidate.product_ref && (!candidate.komerce_category || candidate.komerce_category === 'autre')) {
      const { rows: [link] } = await db.query('SELECT customs_category_key AS key FROM boutique_subcategories WHERE category_key = $1 AND key = $2', [category, subcategory]);
      if (link?.key) { await candidateActions.updateCandidate(candidate.id, { komerce_category: link.key }, actor?.id || null); await candidateActions.scanCandidate(candidate.id, actor?.id || null); }
    }
    if (!candidate.product_ref) { await confirmCandidateBoutiqueCategory(candidate.candidate_ref, { category, subcategory }, actor); candidate = await find(); }
    if (!candidate.product_ref) { await promoteCandidate(candidate.candidate_ref, {}, actor); candidate = await find(); }
  } catch (error) {
    if (!error?.status || error.status >= 500) throw error;
    return { supplier_id: supplier.id, status: 'TO_REFINE', candidate_ref: candidate.candidate_ref, reason: error.message };
  }
  // Une catégorie de douane reconnue crée le produit dès l'import, sans le rayon choisi par la personne : il fait foi.
  const productId = await db.withTransaction(async client => {
    const { rows: [product] } = await client.query('SELECT id, boutique_category_key, boutique_subcategory_key FROM products WHERE product_ref = $1 FOR UPDATE', [candidate.product_ref]);
    if (product.boutique_category_key !== category || product.boutique_subcategory_key !== subcategory) await productMutation.assignBoutiqueTaxonomy(client, product.id, category, subcategory);
    return product.id;
  });
  return { supplier_id: supplier.id, status: 'TO_APPROVE', candidate_ref: candidate.candidate_ref, product_ref: candidate.product_ref, product_id: productId };
}

async function replayImport(body, actor) {
  return importCatalog({ ...(body || {}), mode: 'replay' }, actor);
}


/**
 * Boutique-first review: no customs category is returned to the browser.
 * Existing confirmed provider mapping, object terms, then lexical proposals.
 * Ambiguous candidates still expose every active boutique pair for selection.
 */
async function getCandidateBoutiqueCategoryOptions(candidateRef) {
  const { rows:[candidate] } = await db.query(
    'SELECT candidate_ref, supplier_name, supplier_category, product_name, ' +
    'normalized_source_contract, commercial_taxonomy_review, state, scan_result ' +
    'FROM sourcing_candidates WHERE candidate_ref=$1', [candidateRef]);
  if (!candidate) throw new SourcingWorkspaceError(404, 'Produit Sourcing introuvable', 'candidate_not_found');
  const { rows:pairs } = await db.query(
    'SELECT bc.key AS category, bc.label AS category_label, ' +
    'bs.key AS subcategory, bs.label AS subcategory_label ' +
    'FROM boutique_categories bc JOIN boutique_subcategories bs ON bs.category_key=bc.key ' +
    'WHERE bc.is_active=TRUE AND bs.is_active=TRUE AND bc.filter_type IS NULL ' +
    'ORDER BY bc.display_order, bs.display_order');
  if (!pairs.length) throw new SourcingWorkspaceError(409,
    'Aucune catégorie boutique active.', 'sourcing_boutique_taxonomy_unavailable');
  const provider = candidate.normalized_source_contract?.supplier_name || candidate.supplier_name;
  const sourcePath = candidate.supplier_category;
  const saved = candidate.commercial_taxonomy_review?.status === 'CONFIRMED'
    ? candidate.commercial_taxonomy_review : null;
  let preferred = saved && { category:saved.category, subcategory:saved.subcategory };
  // The experimental category-only result is computed on demand. It never
  // writes a candidate decision, confirms a supplier mapping or creates a
  // draft. The operator must select a complete ACTIVE pair to advance.
  if (categoryAgreement.enabled() && categoryAgreement.eligibleSupplier(candidate)
      && !saved) {
    const verdict=await resolveCommercialTaxonomyVerdict(db,candidate);
    if (verdict.status==='CATEGORY_AUTO_REVIEW_REQUIRED') {
      const within=pairs.filter(pair=>pair.category===verdict.category);
      const proposed=within.find(pair=>pair.subcategory===verdict.proposed_subcategory);
      const suggestions=proposed?[{
        ...proposed,source:'OBJECT_LEAF_PROPOSAL',confidence:'review_required',
      }]:[];
      return {
        candidate_ref:candidateRef,product_name:candidate.product_name,
        supplier_category:sourcePath,source:'boutique_categories',
        categories:pairs,suggestions,
        category_decision:{status:verdict.status,category:verdict.category,
          source:verdict.source,requires_human_subcategory:true},
        note:'Catégorie reconnue par objet + branche fournisseur. La sous-catégorie doit être validée par un opérateur avant toute création de brouillon.',
      };
    }
    if (verdict.status==='REVIEW_REQUIRED') {
      return {candidate_ref:candidateRef,product_name:candidate.product_name,
        supplier_category:sourcePath,source:'boutique_categories',
        categories:pairs,suggestions:[],
        category_decision:{status:'REVIEW_REQUIRED',category:null,source:verdict.source},
        note:'Désaccord, objet absent ou racine inconnue : revue humaine sans suggestion forte.',
      };
    }
    if(verdict.status==='AUTO_CLASSIFIED') {
      preferred={category:verdict.category,subcategory:verdict.subcategory};
    }
  }
  if (!preferred && provider && sourcePath) {
    preferred = await commercialMapping.findConfirmed(provider, sourcePath);
  }
  if (!preferred) {
    preferred = await resolveCommercialObjectTaxonomy(db,candidate);
  }
  return {
    candidate_ref:candidateRef,
    product_name:candidate.product_name,
    supplier_category:sourcePath,
    source:'boutique_categories',
    categories:pairs,
    suggestions:commercialMapping.rankCommercialPairs(pairs,candidate,preferred),
    note:'Catégorie commerciale uniquement. Une suggestion incertaine exige une confirmation.',
  };
}

/** Confirm source -> boutique mapping and advance to a NON-PUBLISHED draft. */
async function confirmCandidateBoutiqueCategory(candidateRef, body, actor) {
  return candidateActions.confirmCandidateBoutiqueCategory(candidateRef, body, actor?.id || null);
}

// Remédiation guidée : réutilise STRICTEMENT les catégories actives du moteur
// économique / douanier, et le même scoreur que le scanner fournisseur.
async function getCandidateCategoryOptions(candidateRef) {
  const { rows:[candidate] } = await db.query(
    `SELECT candidate_ref, product_name, supplier_category, description,
            image_url, komerce_category, state
       FROM sourcing_candidates WHERE candidate_ref = $1`, [candidateRef]
  );
  if (!candidate) throw new SourcingWorkspaceError(404, 'Produit Sourcing introuvable', 'candidate_not_found');
  const config = await pricingEngine.loadGlobalConfig();
  const categories = Object.values(config.categories || {})
    .filter(cat => cat && cat.key && cat.key !== 'default' && cat.is_active !== false);
  if (!categories.length) {
    throw new SourcingWorkspaceError(409,
      'Aucune catégorie de calcul active. Compléter le référentiel douanier avant de classer ce produit.',
      'sourcing_no_active_category');
  }
  const signals = categoryClassifier.supplierSignals(candidate);
  const scored = categories.map(category => ({
    key:String(category.key),
    label:String(category.label || category.key),
    sub_label:String(category.sub_label || ''),
    score:categoryClassifier.scoreCategory(category, signals).score,
  }));
  const suggestions = scored.filter(item => item.score > 0)
    .sort((a,b) => b.score-a.score || a.label.localeCompare(b.label,'fr'))
    .slice(0,3).map(item => ({
      key:item.key, label:item.label,
      confidence:categoryClassifier.confidenceFor(item.score, scored.filter(cat=>cat.key!==item.key)
        .reduce((best,cat)=>Math.max(best,cat.score),0)),
    }));
  return {
    candidate_ref:candidate.candidate_ref,
    product_name:candidate.product_name,
    supplier_category:candidate.supplier_category,
    image_url:candidate.image_url,
    current_category:categories.some(cat=>cat.key===candidate.komerce_category) ? candidate.komerce_category : null,
    categories:scored.map(({key,label,sub_label})=>({key,label,sub_label}))
      .sort((a,b)=>a.label.localeCompare(b.label,'fr')),
    suggestions,
    source:'customs_categories',
    note:'Suggestions calculées à partir des règles de classification existantes. Validation humaine obligatoire.',
  };
}

// A numeric cost can be displayed only if the canonical Pricing result has
// a strictly positive finite value; never fabricate missing cost evidence.
function positiveFinite(value) {
  if(value === undefined || value === null || value === '') return null;
  const n=Number(value);
  return Number.isFinite(n) && n>0 ? n : null;
}

// Un seul geste opérateur : catégorie active validée, modification tracée,
// puis nouveau scan dans une transaction. Ne promeut jamais au Catalogue.
async function resolveCandidateCategory(candidateRef, categoryKey, actor) {
  if (typeof categoryKey !== 'string' || !categoryKey.trim() || categoryKey.length > 128) {
    throw new SourcingWorkspaceError(400,'Choisissez une catégorie existante.', 'sourcing_category_required');
  }
  const categoryOptions = await getCandidateCategoryOptions(candidateRef);
  const category = categoryOptions.categories.find(item=>item.key===categoryKey);
  if (!category) {
    throw new SourcingWorkspaceError(400,
      'Cette catégorie n’est pas active dans le référentiel Komerce.', 'sourcing_category_invalid');
  }
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const { rows:[candidate] } = await client.query(
      'SELECT id, state, product_id FROM sourcing_candidates WHERE candidate_ref = $1 FOR UPDATE',
      [candidateRef]);
    if (!candidate) throw new SourcingWorkspaceError(404,'Produit Sourcing introuvable','candidate_not_found');
    if (candidate.product_id || ['rejected','archived','imported_to_catalog'].includes(candidate.state)) {
      throw new SourcingWorkspaceError(409,
        'Ce produit est déjà remis, rejeté ou archivé. La correction Sourcing n’est plus possible.',
        'sourcing_candidate_not_editable');
    }
    await candidateActions.updateCandidate(candidate.id, { komerce_category:categoryKey }, actor?.id || null, client);
    const scanned = await candidateActions.scanCandidate(candidate.id, actor?.id || null, client);
    await client.query('COMMIT');
    return {
      candidate_ref:candidateRef,
      category:{key:category.key,label:category.label},
      state:scanned.state,
      scan:{
        decision:scanned.scan_result?.sourcing_decision || null,
        reason:scanned.scan_result?.reason || null,
        recommended_action:scanned.scan_result?.recommended_action || null,
        // Projection strictly from the canonical scan result. These are
        // economic diagnostics, not an accepted local selling price.
        economics:{
          variable_cost_complete_kmf:positiveFinite(scanned.scan_result?.variable_cost_complete_kmf),
          minimum_safe_price_kmf:positiveFinite(scanned.scan_result?.minimum_safe_price_kmf),
          test_price_kmf:positiveFinite(scanned.scan_result?.test_price_kmf),
          health_status:scanned.scan_result?.economic_test_health_status || 'unknown',
          market_price_decided:false,
        },
      },
      next_step:'Relire les coûts et le verdict. Prix de vente marché non décidé.',
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* erreur d'origine conservée */ }
    throw error;
  } finally { client.release(); }
}

async function updateCandidate(candidateRef, body, actor) {
  const candidate = await resolveCandidateRef(candidateRef);
  const row = await candidateActions.updateCandidate(candidate.id, body || {}, actor?.id || null);
  return { ...stripInternalIds(row), candidate_ref: candidateRef };
}

async function scanCandidate(candidateRef, actor) {
  const candidate = await resolveCandidateRef(candidateRef);
  const row = await candidateActions.scanCandidate(candidate.id, actor?.id || null);
  return { ...stripInternalIds(row), candidate_ref: candidateRef };
}

async function watchlistCandidate(candidateRef, actor) {
  const candidate = await resolveCandidateRef(candidateRef);
  return candidateActions.watchlistCandidate(candidate.id, actor?.id || null);
}

async function rejectCandidate(candidateRef, reason, actor) {
  const candidate = await resolveCandidateRef(candidateRef);
  return candidateActions.rejectCandidate(candidate.id, reason, actor?.id || null);
}

async function promoteCandidate(candidateRef, body, actor) {
  const candidate = await resolveCandidateRef(candidateRef);
  const result = await candidateActions.promoteCandidate(candidate.id, body || {}, actor?.id || null);
  let productRef = null;
  if (result.product_id) {
    const { rows: [product] } = await db.query('SELECT product_ref FROM products WHERE id = $1', [result.product_id]);
    productRef = product?.product_ref || null;
  }
  return {
    ...stripInternalIds(result),
    candidate_ref: candidateRef,
    product_ref: productRef,
  };
}

async function runSourceImportNow(sourceRef, actor) {
  return sourceAutopilot.runSourceImportNow(sourceRef, {
    actorId: actor?.id || null,
    reason: 'operator_import_live',
  });
}

// Préparation = tout ce qui précède l'interrupteur : capacités autorisées, premier passage
// borné réel, certification runtime, Production. Elle n'active JAMAIS l'autopilot.
async function prepareSource(sourceRef, actor, { requireConnectionTest = false } = {}) {
  const sources = await sourceAutopilot.listSources();
  const source = sources.find(row => row.source_ref === sourceRef);
  if (!source) throw new SourcingWorkspaceError(404, 'Source sourcing introuvable', 'sourcing_source_not_found');

  const projected = projectSourceControl(source);
  if (!projected.activation_ready) {
    throw new SourcingWorkspaceError(
      409,
      projected.hard_blockers[0] || 'Source non activable',
      'sourcing_source_activation_blocked',
      { blockers: projected.hard_blockers }
    );
  }
  if (requireConnectionTest && !projected.connection.verified) {
    throw new SourcingWorkspaceError(
      409,
      'Testez la connexion avant de préparer la source',
      'sourcing_source_connection_untested'
    );
  }

  const reason = 'cockpit_autopilot_activation';
  const enabledDuringPreparation = [];
  for (const capability of ['discovery', 'sync', 'import']) {
    if (projected.capabilities[capability]) continue;
    await providerPolicy.setCapability(sourceRef, capability, true, actor, reason);
    enabledDuringPreparation.push(capability);
  }

  let current = await sourceAutopilot.requireSource(sourceRef);
  let certificationRun = null;
  if (!providerPolicy.hasRuntimeCertification(current)) {
    certificationRun = await sourceAutopilot.runSourceImportNow(sourceRef, {
      actorId: actor?.id || null,
      reason: 'autopilot_activation_certification',
    });
    if (certificationRun.status !== 'certified') {
      throw new SourcingWorkspaceError(
        409,
        'Le premier import n’a pas produit une certification runtime exploitable',
        'sourcing_source_certification_incomplete',
        certificationRun
      );
    }
    current = await sourceAutopilot.requireSource(sourceRef);
  }

  if (!current.production_enabled) {
    await providerPolicy.setCapability(sourceRef, 'production', true, actor, reason);
    enabledDuringPreparation.push('production');
  }

  return {
    source_ref: sourceRef,
    prepared: enabledDuringPreparation.length > 0 || certificationRun != null,
    enabled_capabilities: enabledDuringPreparation,
    certification_run: certificationRun,
  };
}

async function prepareSourceForCertification(sourceRef, actor) {
  const prepared = await prepareSource(sourceRef, actor, { requireConnectionTest: true });
  return { ...prepared, autopilot_enabled: false };
}

// Décision propriétaire (27/12/2026) : ON n'est jamais une certification déguisée. « Préparer et
// certifier » reste un geste distinct ; ici, aucune capacité n'est ouverte à la place de l'opérateur.
async function activateSourceAutopilot(sourceRef) {
  const source = await sourceAutopilot.requireSource(sourceRef);
  if (!providerPolicy.hasRuntimeCertification(source)) {
    throw new SourcingWorkspaceError(
      409,
      'Source non certifiée : lancez d’abord « Préparer et certifier »',
      'sourcing_source_not_certified'
    );
  }
  return sourceAutopilot.setSourceActive(sourceRef, true, { runNow: true });
}

async function sourceControlFor(sourceRef) {
  const controls = await listSourceControls();
  return controls.find(row => row.source_ref === sourceRef) || null;
}

function registryError(err) {
  if (err instanceof sourceRegistry.SourceRegistryError || err instanceof credentialService.ProviderCredentialError) {
    return new SourcingWorkspaceError(err.status, err.message, err.code, err.details);
  }
  return err;
}

async function getSourceCatalog() {
  return sourceRegistry.getCatalog();
}

async function createSource(body, actor) {
  try {
    const created = await sourceRegistry.createSource(body || {});
    return { ...created, source: await sourceControlFor(created.source_ref), actor: actor?.id ? { role: actor.role } : null };
  } catch (err) { throw registryError(err); }
}

async function createSourceRequest(body, actor) {
  try { return await sourceRegistry.createConnectorRequest(body || {}, actor); }
  catch (err) { throw registryError(err); }
}

async function archiveSource(sourceRef, actor) {
  try {
    const result = await sourceRegistry.archiveSource(sourceRef, actor);
    return { ...result, source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

async function restoreSource(sourceRef, actor) {
  try {
    const result = await sourceRegistry.restoreSource(sourceRef, actor);
    return { ...result, source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

async function updateSource(sourceRef, body) {
  try {
    const result = await sourceRegistry.updateSource(sourceRef, body || {});
    return { ...result, source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

async function updateSourceRequest(requestRef, body) {
  try { return await sourceRegistry.updateConnectorRequest(requestRef, body || {}); }
  catch (err) { throw registryError(err); }
}

async function deleteSourceRequest(requestRef) {
  try { return await sourceRegistry.deleteConnectorRequest(requestRef); }
  catch (err) { throw registryError(err); }
}

async function listSourceRequests() {
  return sourceRegistry.listConnectorRequests();
}

async function testSourceConnection(sourceRef) {
  try {
    const result = await sourceRegistry.testSourceConnection(sourceRef);
    return { ...result, source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

// Identifiants fournisseur : le navigateur envoie un secret, il ne le relit jamais. Toutes les
// réponses ne portent que l'état (credential_status, dates, expiration) et la carte source.
async function credentialStatus(sourceRef) {
  try { return await credentialService.status(sourceRef); } catch (err) { throw registryError(err); }
}

async function configureCredentials(sourceRef, credentials, actor) {
  try {
    const result = await credentialService.configure(sourceRef, credentials, actor);
    return { ...result, source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

async function rotateCredentials(sourceRef, credentials, actor) {
  try {
    const result = await credentialService.rotate(sourceRef, credentials, actor);
    return { ...result, status: await credentialService.status(sourceRef), source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

async function revokeCredentials(sourceRef, actor) {
  try {
    const result = await credentialService.revoke(sourceRef, actor);
    return { ...result, source: await sourceControlFor(sourceRef) };
  } catch (err) { throw registryError(err); }
}

async function setSourceAutopilot(sourceRef, enabled) {
  return sourceAutopilot.setSourceActive(sourceRef, Boolean(enabled), { runNow: Boolean(enabled) });
}

module.exports = {
  timed,
  credentialStatus,
  configureCredentials,
  rotateCredentials,
  revokeCredentials,
  SourcingWorkspaceError,
  stripInternalIds,
  resolveProductRef,
  resolveCandidateRef,
  buildWorkspace,
  listCandidateRegistry,
  listCatalogSuppliers,
  projectSourceControl,
  listSourceControls,
  updatePortfolioProduct,
  importCatalog,
  importSupplierProducts,
  createSupplierProduct,
  replayImport,
  updateCandidate,
  getCandidateCategoryOptions,
  resolveCandidateCategory,
  getCandidateBoutiqueCategoryOptions,
  confirmCandidateBoutiqueCategory,
  scanCandidate,
  watchlistCandidate,
  rejectCandidate,
  promoteCandidate,
  runSourceImportNow,
  prepareSourceForCertification,
  activateSourceAutopilot,
  setSourceAutopilot,
  getSourceCatalog,
  createSource,
  createSourceRequest,
  archiveSource,
  restoreSource,
  updateSource,
  updateSourceRequest,
  deleteSourceRequest,
  listSourceRequests,
  testSourceConnection,
};
