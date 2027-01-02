/**
 * @komerce-arch
 * @role          canonical-sourcing-workspace-api
 * @domain        sourcing
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_session, sourcing_global_grant, business_references, action_payloads
 * @outputs       global_sourcing_projection, sourcing_action_results, source_autopilot_switch_results, source_registry_results
 * @depends       services/supplier-registry-service.js, services/sourcing-human-supplier-qualification.js, services/sourcing-human-supplier-qualification-read.js, middleware/auth.js, middleware/require-sourcing-global-authority.js, services/import-runtime-runs.js, services/import-lot-registry.js, services/sourcing-workspace.js, services/sourcing-integrity-service.js, services/sourcing-catalog-change-observation.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  canonical sourcing workspace
 * @db-read       none
 * @db-write      none
 * @db-txn        delegated_to_sourcing_workspace_service
 * @doctrine      global_sourcing_authority, no_client_market_dimension, no_browser_internal_ids, source_autopilot_is_explicit_operator_authority, dashboard_observes_server_truth
 * @impact-areas  sourcing, catalog, partners, admin-dashboard
 * @version       2026-09
 */

'use strict';

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { hasSourcingGlobalAuthority, requireSourcingGlobalAuthority } = require('../middleware/require-sourcing-global-authority');
const workspace = require('../services/sourcing-workspace');
const sourcingHealth = require('../services/sourcing-integrity-service');
const catalogChangeObservation = require('../services/sourcing-catalog-change-observation');
const providerPolicy = require('../services/sourcing-provider-control-policy');
const importRuns = require('../services/import-runtime-runs');
const supplierRegistry = require('../services/supplier-registry-service');
const importLotRegistry = require('../services/import-lot-registry');

const router = express.Router();
const guard = [authenticate, requireRole(['admin', 'sourcing']), requireSourcingGlobalAuthority];
const MARKET_FIELDS = ['market_id', 'marketId', 'market_code', 'marketCode'];
const INTERNAL_ID_FIELDS = ['id', 'candidate_id', 'product_id', 'partner_id', 'import_id'];

function hasOwnAny(obj, names) {
  return Boolean(obj) && names.some(name => Object.prototype.hasOwnProperty.call(obj, name));
}

function rejectForbiddenDimensions(req, res, next) {
  if (hasOwnAny(req.query, MARKET_FIELDS) || hasOwnAny(req.body, MARKET_FIELDS)) {
    return res.status(400).json({
      error: 'Le Sourcing Canonical est global et ne reçoit aucune dimension marché client.',
      code: 'sourcing_market_dimension_forbidden',
    });
  }
  if (hasOwnAny(req.query, INTERNAL_ID_FIELDS) || hasOwnAny(req.body, INTERNAL_ID_FIELDS)) {
    return res.status(400).json({
      error: 'Les identifiants internes ne sont pas acceptés par le Sourcing Canonical.',
      code: 'sourcing_internal_id_forbidden',
    });
  }
  return next();
}

function readRequiresGrant(req) {
  return req.method === 'GET' && req.user.role === 'admin';
}

router.use(...guard, rejectForbiddenDimensions, async (req, res, next) => {
  const expectedActor = req.get('X-Sourcing-Actor');
  if (expectedActor !== undefined && expectedActor !== String(req.user.id)) {
    return res.status(403).json({ error: 'La session Sourcing a changé.', code: 'sourcing_actor_changed' });
  }
  try {
    if (expectedActor !== undefined && readRequiresGrant(req) && !await hasSourcingGlobalAuthority(req.user.id)) {
      return res.status(403).json({ error: 'Habilitation Sourcing révoquée.', code: 'sourcing_global_access_denied' });
    }
    return next();
  } catch (err) { return next(err); }
});

router.get('/operation-actor', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (readRequiresGrant(req) && !await hasSourcingGlobalAuthority(req.user.id)) {
      return res.status(403).json({ error: 'Autorité Sourcing indisponible ou révoquée.' });
    }
    return res.json({ actor: String(req.user.id), role: req.user.role });
  } catch (err) { return next(err); }
});

function timed(timings, label, promise) {
  const startedAt = Date.now();
  return Promise.resolve(promise).finally(() => { timings[label] = Date.now() - startedAt; });
}

// « portfolio;dur=120, candidates;dur=40 » : visible dans l'onglet Réseau du navigateur (Timing).
function serverTiming(timings) {
  return Object.entries(timings).map(([name, ms]) => `${name};dur=${ms}`).join(', ');
}

function sendAction(res, action, result, status = 200) {
  res.status(status).json({ ok: true, action, result });
}

function handleError(err, res, next) {
  if (err?.status) {
    return res.status(err.status).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.details ? { details: err.details } : {}),
    });
  }
  return next(err);
}

router.get('/', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const timings = {};
    // L7 : l'audit d'intégrité (≈17 s sur le staging) ne bloque plus le chargement ;
    // il n'est calculé que pour la vue diagnostic (?include=health).
    const withHealth = req.query.include === 'health';
    const [payload, health] = await Promise.all([
      workspace.buildWorkspace({ timings, candidateRef: req.query.candidate_ref || null }),
      withHealth ? timed(timings, 'health', sourcingHealth.buildHealthDashboard()) : Promise.resolve(null),
    ]);
    res.set('Server-Timing', serverTiming(timings));
    res.json(withHealth ? { ...payload, health } : payload);
  } catch (err) { handleError(err, res, next); }
});

router.get('/candidate-registry', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await workspace.listCandidateRegistry({ state: req.query.state, offset: req.query.offset }));
  } catch (err) { handleError(err, res, next); }
});

router.get('/catalog-suppliers', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await workspace.listCatalogSuppliers());
  } catch (err) { handleError(err, res, next); }
});

const RUN_REF_RE = /^KIR-\d{6,}$/;

function runNotFound(res) {
  return res.status(404).json({
    error: 'Run d’import introuvable',
    code: 'import_run_not_found',
  });
}

router.get('/import-runs', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ runs: await importRuns.listRuns({ limit: req.query.limit }) });
  } catch (err) { handleError(err, res, next); }
});

router.get('/import-passages', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await importRuns.listPassages({ limit: req.query.limit, offset: req.query.offset }));
  } catch (err) { handleError(err, res, next); }
});

router.get('/import-cockpit', async (req, res, next) => {
  try {
    const requestedRun = req.query.run ? String(req.query.run) : null;
    if (requestedRun && !RUN_REF_RE.test(requestedRun)) return runNotFound(res);

    const timings = {};
    const [lots, sourceControls, sourceRequests] = await Promise.all([
      timed(timings, 'lots', importLotRegistry.listLots({ limit: req.query.limit || 12 })),
      timed(timings, 'source_controls', workspace.listSourceControls()),
      timed(timings, 'source_requests', workspace.listSourceRequests()),
    ]);
    const selectedRef = requestedRun || lots[0]?.run_ref || null;
    let selectedLot = selectedRef ? lots.find(lot => lot.run_ref === selectedRef) : null;
    if (selectedRef && !selectedLot) selectedLot = await importLotRegistry.getLot(selectedRef);
    if (selectedRef && !selectedLot) return runNotFound(res);

    const [selected, runNav] = selectedRef
      ? await Promise.all([
          timed(timings, 'run', importRuns.getRun(selectedRef)),
          timed(timings, 'run_nav', importRuns.getRunNeighbors(selectedRef)),
        ])
      : [null, { older_ref: null, newer_ref: null }];
    if (selectedRef && !selected) return runNotFound(res);

    const visibleLots = selectedLot && !lots.some(lot => lot.run_ref === selectedLot.run_ref)
      ? [selectedLot, ...lots]
      : lots;

    res.set('Cache-Control', 'no-store');
    res.set('Server-Timing', serverTiming(timings));
    res.json({
      source_controls: sourceControls,
      source_requests: sourceRequests,
      lots: visibleLots,
      run_nav: runNav,
      selected: selected ? { ...selected, business: selectedLot } : null,
    });
  } catch (err) { handleError(err, res, next); }
});

router.get('/import-runs/:runRef', async (req, res, next) => {
  try {
    if (!RUN_REF_RE.test(req.params.runRef)) return runNotFound(res);
    const run = await importRuns.getRun(req.params.runRef);
    if (!run) return runNotFound(res);
    res.set('Cache-Control', 'no-store');
    res.json(run);
  } catch (err) { handleError(err, res, next); }
});

router.get('/import-runs/:runRef/population', async (req, res, next) => {
  try {
    if (!RUN_REF_RE.test(req.params.runRef)) return runNotFound(res);
    const kind = String(req.query.kind || '');
    if (!importRuns.POPULATION_KINDS.includes(kind)) {
      return res.status(400).json({ error: 'Population inconnue', code: 'import_population_kind_invalid' });
    }
    const population = await importRuns.getPopulation(req.params.runRef, kind);
    if (!population) return runNotFound(res);
    res.set('Cache-Control', 'no-store');
    res.json(population);
  } catch (err) { handleError(err, res, next); }
});

router.get('/import-runs/:runRef/items/:supplierProductId', async (req, res, next) => {
  try {
    if (!RUN_REF_RE.test(req.params.runRef)) return runNotFound(res);
    const trace = await importRuns.getProductTrace(
      req.params.runRef,
      req.params.supplierProductId
    );
    if (!trace) {
      return res.status(404).json({
        error: 'Produit introuvable dans ce run',
        code: 'import_run_item_not_found',
      });
    }
    res.set('Cache-Control', 'no-store');
    res.json(trace);
  } catch (err) { handleError(err, res, next); }
});

router.post('/import-runs/replay', async (req, res, next) => {
  try {
    sendAction(res, 'replay_import', await workspace.replayImport(req.body, req.user));
  } catch (err) { handleError(err, res, next); }
});

router.post('/imports', async (req, res, next) => {
  try { sendAction(res, 'import_catalog', await workspace.importCatalog(req.body, req.user)); }
  catch (err) { handleError(err, res, next); }
});

// Operator-only first intake seam: persists one exact stock observation for an
// already registered API source, never applies it to Catalog or Purchasing.
router.post('/sources/:sourceRef/catalog-changes/observe', async (req, res, next) => {
  try {
    const result = await catalogChangeObservation.recordUnitStockChange({
      sourceRef: req.params.sourceRef, envelope: req.body,
    });
    res.set('Cache-Control', 'no-store');
    sendAction(res, 'observe_unit_stock_change', result,
      result.status === 'recorded' ? 201 : 200);
  } catch (err) { handleError(err, res, next); }
});

// Registre opérateur des sources : catalogue canonique, création fail-closed, demande de
// connecteur, test de connexion. Aucune de ces routes n'active, ne certifie ni n'importe.
router.get('/sources/catalog', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await workspace.getSourceCatalog());
  } catch (err) { handleError(err, res, next); }
});

router.post('/sources', async (req, res, next) => {
  try { sendAction(res, 'create_source', await workspace.createSource(req.body, req.user), 201); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/requests', async (req, res, next) => {
  try { sendAction(res, 'request_source_connector', await workspace.createSourceRequest(req.body, req.user), 201); }
  catch (err) { handleError(err, res, next); }
});

router.patch('/sources/requests/:requestRef', async (req, res, next) => {
  try { sendAction(res, 'update_source_request', await workspace.updateSourceRequest(req.params.requestRef, req.body)); }
  catch (err) { handleError(err, res, next); }
});

router.delete('/sources/requests/:requestRef', async (req, res, next) => {
  try { sendAction(res, 'delete_source_request', await workspace.deleteSourceRequest(req.params.requestRef)); }
  catch (err) { handleError(err, res, next); }
});

router.patch('/sources/:sourceRef', async (req, res, next) => {
  try { sendAction(res, 'update_source', await workspace.updateSource(req.params.sourceRef, req.body)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/archive', async (req, res, next) => {
  try { sendAction(res, 'archive_source', await workspace.archiveSource(req.params.sourceRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/restore', async (req, res, next) => {
  try { sendAction(res, 'restore_source', await workspace.restoreSource(req.params.sourceRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/test-connection', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    sendAction(res, 'test_source_connection', await workspace.testSourceConnection(req.params.sourceRef));
  } catch (err) { handleError(err, res, next); }
});

// Identifiants fournisseur (coffre applicatif). Écriture réservée à l'admin ; aucune route ne
// renvoie un secret, pas même masqué. Réponses jamais mises en cache.
const adminOnly = requireRole(['admin']);
const noStore = (res) => res.set('Cache-Control', 'no-store');

function credentialsBody(req) {
  const credentials = req.body?.credentials;
  return credentials && typeof credentials === 'object' && !Array.isArray(credentials) ? credentials : {};
}

router.get('/sources/:sourceRef/credentials/status', async (req, res, next) => {
  try {
    noStore(res);
    sendAction(res, 'credentials_status', await workspace.credentialStatus(req.params.sourceRef));
  } catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/credentials', adminOnly, async (req, res, next) => {
  try {
    noStore(res);
    sendAction(res, 'configure_credentials',
      await workspace.configureCredentials(req.params.sourceRef, credentialsBody(req), req.user), 201);
  } catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/credentials/test', async (req, res, next) => {
  try {
    noStore(res);
    sendAction(res, 'test_source_connection', await workspace.testSourceConnection(req.params.sourceRef));
  } catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/credentials/rotate', adminOnly, async (req, res, next) => {
  try {
    noStore(res);
    sendAction(res, 'rotate_credentials',
      await workspace.rotateCredentials(req.params.sourceRef, credentialsBody(req), req.user));
  } catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/credentials/revoke', adminOnly, async (req, res, next) => {
  try {
    noStore(res);
    sendAction(res, 'revoke_credentials', await workspace.revokeCredentials(req.params.sourceRef, req.user));
  } catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/prepare', async (req, res, next) => {
  try { sendAction(res, 'prepare_source', await workspace.prepareSourceForCertification(req.params.sourceRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/capabilities/:capability', async (req,res,next)=>{
  try {
    sendAction(res,'set_provider_capability',await providerPolicy.setCapability(req.params.sourceRef,req.params.capability,req.body?.enabled,req.user,req.body?.reason));
  } catch(err){handleError(err,res,next);}
});

router.post('/sources/:sourceRef/import-now', async (req, res, next) => {
  try { sendAction(res, 'import_source_now', await workspace.runSourceImportNow(req.params.sourceRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/activate', async (req, res, next) => {
  try { sendAction(res, 'activate_source_autopilot', await workspace.activateSourceAutopilot(req.params.sourceRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/sources/:sourceRef/deactivate', async (req, res, next) => {
  try { sendAction(res, 'deactivate_source_autopilot', await workspace.setSourceAutopilot(req.params.sourceRef, false)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/products/:productRef/update', async (req, res, next) => {
  try { sendAction(res, 'update_sourcing_product', await workspace.updatePortfolioProduct(req.params.productRef, req.body, req.user)); }
  catch (err) { handleError(err, res, next); }
});


router.get('/candidates/:candidateRef/boutique-category-options', async (req,res,next) => {
  try {
    res.set('Cache-Control','no-store');
    res.json(await workspace.getCandidateBoutiqueCategoryOptions(req.params.candidateRef));
  } catch(error) { handleError(error,res,next); }
});

router.post('/candidates/:candidateRef/confirm-boutique-category', async (req,res,next) => {
  try {
    sendAction(res,'confirm_candidate_boutique_category',
      await workspace.confirmCandidateBoutiqueCategory(req.params.candidateRef,req.body,req.user));
  } catch(error) { handleError(error,res,next); }
});

// Production remediation : liste dynamique et suggestions du classificateur canonique.
// Ne pas confondre les catégories douanières/économiques avec la navigation boutique.
router.get('/candidates/:candidateRef/category-options', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await workspace.getCandidateCategoryOptions(req.params.candidateRef));
  } catch (err) { handleError(err, res, next); }
});

router.post('/candidates/:candidateRef/resolve-category', async (req, res, next) => {
  try {
    sendAction(res, 'resolve_candidate_category', await workspace.resolveCandidateCategory(
      req.params.candidateRef, req.body?.category_key, req.user));
  } catch (err) { handleError(err, res, next); }
});

router.post('/candidates/:candidateRef/update', async (req, res, next) => {
  try { sendAction(res, 'update_candidate', await workspace.updateCandidate(req.params.candidateRef, req.body, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/candidates/:candidateRef/scan', async (req, res, next) => {
  try { sendAction(res, 'scan_candidate', await workspace.scanCandidate(req.params.candidateRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/candidates/:candidateRef/promote', async (req, res, next) => {
  try { sendAction(res, 'promote_candidate', await workspace.promoteCandidate(req.params.candidateRef, req.body, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/candidates/:candidateRef/watchlist', async (req, res, next) => {
  try { sendAction(res, 'watchlist_candidate', await workspace.watchlistCandidate(req.params.candidateRef, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/candidates/:candidateRef/reject', async (req, res, next) => {
  try { sendAction(res, 'reject_candidate', await workspace.rejectCandidate(req.params.candidateRef, req.body?.reason || '', req.user)); }
  catch (err) { handleError(err, res, next); }
});

// Registre fournisseurs : une seule autorité, la table `suppliers` lue par les achats.
router.get('/suppliers', async (req, res, next) => {
  try {
    noStore(res);
    res.json({ scope: 'supplier_registry', suppliers: await supplierRegistry.listSuppliers() });
  } catch (err) { handleError(err, res, next); }
});

router.get('/suppliers/:supplierId', async (req, res, next) => {
  try { noStore(res); res.json(await supplierRegistry.getSupplier(req.params.supplierId)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/suppliers', async (req, res, next) => {
  try { sendAction(res, 'create_supplier', await supplierRegistry.createSupplier(req.body, req.user), 201); }
  catch (err) { handleError(err, res, next); }
});

router.post('/suppliers/:supplierId/update', async (req, res, next) => {
  try { sendAction(res, 'update_supplier', await supplierRegistry.updateSupplier(req.params.supplierId, req.body, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.get('/supplier-products', async (req, res, next) => {
  try { noStore(res); res.json({ scope: 'supplier_registry', products: await supplierRegistry.searchProducts(req.query.search) }); }
  catch (err) { handleError(err, res, next); }
});

router.post('/suppliers/:supplierId/products', async (req, res, next) => {
  try { sendAction(res, 'attach_supplier_product', await supplierRegistry.attachProduct(req.params.supplierId, req.body, req.user), 201); }
  catch (err) { handleError(err, res, next); }
});

router.post('/suppliers/:supplierId/imports', async (req, res, next) => {
  try { sendAction(res, 'import_supplier_products', await workspace.importSupplierProducts(req.params.supplierId, req.body, req.user), 201); }
  catch (err) { handleError(err, res, next); }
});

// Les photos sont téléversées par le serveur ; le navigateur ne fournit jamais d'adresse d'image.
const productPhotos = require('../middleware/upload');
const photoStorage = require('../services/product-media-storage');
router.post('/suppliers/:supplierId/new-product', productPhotos.array('photos', 5), productPhotos.validateMagicBytes, async (req, res, next) => {
  const stored = [];
  try {
    for (const file of req.files || []) stored.push(await photoStorage.uploadProductImage(file, req.params.supplierId));
    sendAction(res, 'create_supplier_product', await workspace.createSupplierProduct(req.params.supplierId, req.body, stored.map(photo => photo.url), req.user), 201);
  } catch (err) {
    for (const photo of stored) if (photo.fileId) await photoStorage.deleteProductImage(photo.fileId).catch(() => {});
    handleError(err, res, next);
  }
});

router.post('/suppliers/:supplierId/markets', async (req, res, next) => {
  try { sendAction(res, 'set_supplier_markets', await supplierRegistry.setLocalMarkets(req.params.supplierId, req.body?.markets, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/suppliers/:supplierId/deactivate', async (req, res, next) => {
  try { sendAction(res, 'deactivate_supplier', await supplierRegistry.setSupplierActive(req.params.supplierId, false, req.user)); }
  catch (err) { handleError(err, res, next); }
});

router.post('/suppliers/:supplierId/activate', async (req, res, next) => {
  try { sendAction(res, 'activate_supplier', await supplierRegistry.setSupplierActive(req.params.supplierId, true, req.user)); }
  catch (err) { handleError(err, res, next); }
});

const offerContinuity=require('../services/sourcing-qualified-continuity-write');
const globalTasks=require('../services/global-task-leases');
const taskDb=require('../db');
function offerTaskInput(req){return {actor:req.user,productRef:req.params.productRef,sku:req.params.sku,token:req.get('X-Hub-Task-Session'),operation:req.body?.operation};}
router.get('/offer-continuity/:productRef/:sku/task-lease',async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');res.json(await globalTasks.read(taskDb,globalTasks.offerScope,offerTaskInput(req)));}catch(e){handleError(e,res,next);}});
router.post('/offer-continuity/:productRef/:sku/task-lease',async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');res.json(await globalTasks.change(taskDb,globalTasks.offerScope,offerTaskInput(req)));}catch(e){handleError(e,res,next);}});
router.get('/offer-continuity/:productRef/:sku', async(req,res,next)=>{
 try {res.set('Cache-Control','private, no-store');res.json(await offerContinuity.operate({productRef:req.params.productRef,sku:req.params.sku,action:'review',actor:req.user}));}
 catch(e){handleError(e,res,next);}
});
router.post('/offer-continuity/:productRef/:sku/policy', async(req,res,next)=>{
 try {sendAction(res,'configure_offer_continuity_policy',await offerContinuity.operate({productRef:req.params.productRef,sku:req.params.sku,action:'policy',body:req.body,actor:req.user,taskLeaseToken:req.get('X-Hub-Task-Session')}));}
 catch(e){handleError(e,res,next);}
});
router.post('/offer-continuity/:productRef/:sku/approve', async(req,res,next)=>{
 try {sendAction(res,'approve_supplier_offer',await offerContinuity.operate({productRef:req.params.productRef,sku:req.params.sku,action:'approve',body:req.body,actor:req.user,taskLeaseToken:req.get('X-Hub-Task-Session')}));}
 catch(e){handleError(e,res,next);}
});

const offerContinuityWorklist=require('../services/sourcing-qualified-continuity-worklist');
router.get('/offer-continuity', async(req,res,next)=>{
 try {res.set('Cache-Control','private, no-store');res.json(await offerContinuityWorklist.list(req.query));}
 catch(e){handleError(e,res,next);}
});

// Qualifier un fournisseur humain (local / whatsapp) : preuve obligatoire téléversée
// côté serveur (jamais d'URL fournie par le navigateur), identité produite par le service canonique.
const humanQualification = require('../services/sourcing-human-supplier-qualification');
const productMediaStorage = require('../services/product-media-storage');
const proofUpload = require('../middleware/upload');
const humanQualificationRead = require('../services/sourcing-human-supplier-qualification-read');
router.get('/human-supplier-qualifications/options', async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.json(await humanQualificationRead.readQualificationOptions({ supplier_id: req.query.supplier_id })); }
  catch (err) { handleError(err, res, next); }
});
const HUMAN_QUALIFICATION_FIELDS = ['supplier_id', 'product_ref', 'sku', 'supplier_price', 'currency', 'stock_available', 'note'];
router.post('/human-supplier-qualifications', proofUpload.single('proof'), proofUpload.validateMagicBytes, async (req, res, next) => {
  let stored = null;
  try {
    const body = req.body || {};
    if (Object.keys(body).some(k => !HUMAN_QUALIFICATION_FIELDS.includes(k))) {
      return res.status(400).json({ error: 'Champ non autorisé.', code: 'HUMAN_QUALIFICATION_FIELD_FORBIDDEN' });
    }
    if (!req.file) return res.status(422).json({ error: 'La preuve (image) est obligatoire.', code: 'HUMAN_QUALIFICATION_PROOF_REQUIRED' });
    humanQualification.validateInput(body);
    const sha256 = require('crypto').createHash('sha256').update(req.file.buffer).digest('hex');
    stored = await productMediaStorage.uploadProductImage(req.file, `human-qualification/${String(body.supplier_id).toLowerCase()}`);
    const result = await humanQualification.qualifyHumanSupplierUnit(body, { sha256, url: stored.url, file_id: stored.fileId }, req.user);
    if (result.idempotent) { try { await productMediaStorage.deleteProductImage(stored.fileId); } catch (_) { /* doublon best-effort */ } }
    stored = null;
    sendAction(res, 'qualify_human_supplier', result, result.idempotent ? 200 : 201);
  } catch (err) {
    if (stored?.fileId) { try { await productMediaStorage.deleteProductImage(stored.fileId); } catch (_) { /* nettoyage best-effort */ } }
    handleError(err, res, next);
  }
});

const clientRequestSupplier = require('../services/client-request-supplier-service');
router.get('/client-requests/:ref/supplier', async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.json({ ...await clientRequestSupplier.read(req.params.ref), can_validate: await hasSourcingGlobalAuthority(req.user.id) }); }
  catch (err) { handleError(err, res, next); }
});
router.post('/client-requests/:ref/supplier', proofUpload.single('proof'), proofUpload.validateMagicBytes, async (req, res, next) => {
  let stored = null;
  try {
    const body = req.body || {};
    if (Object.keys(body).some(k => !['supplier_id', 'price', 'currency'].includes(k))) {
      return res.status(400).json({ error: 'Champ non autorisé.', code: 'CLIENT_REQUEST_FIELD_FORBIDDEN' });
    }
    if (!req.file) return res.status(422).json({ error: 'Ajoutez la photo de la réponse du fournisseur.', code: 'HUMAN_QUALIFICATION_PROOF_REQUIRED' });
    const sha256 = require('crypto').createHash('sha256').update(req.file.buffer).digest('hex');
    stored = await productMediaStorage.uploadProductImage(req.file, `client-request-supplier/${req.params.ref}`);
    const result = await clientRequestSupplier.validate({ ref: req.params.ref, supplierId: body.supplier_id, price: body.price,
      currency: body.currency, proof: { sha256, url: stored.url, file_id: stored.fileId }, actor: req.user });
    stored = null;
    sendAction(res, 'validate_client_request_supplier', result, 201);
  } catch (err) {
    if (stored?.fileId) { try { await productMediaStorage.deleteProductImage(stored.fileId); } catch (_) { /* nettoyage best-effort */ } }
    handleError(err, res, next);
  }
});

module.exports = router;
