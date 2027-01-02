/**
 * @komerce-arch
 * @role          canonical-catalog-workspace-route
 * @domain        catalog
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_central_admin, catalog_action_payload
 * @outputs       catalog_workspace_projection, catalog_mutation_result
 * @depends       middleware/auth.js, middleware/require-catalog-global-authority.js, middleware/require-sourcing-global-authority.js, middleware/upload.js, services/product-media-storage.js, services/catalog-workspace.js, services/catalog-product-quality-service.js, services/catalog-to-validate.js, services/product-sheet-service.js, middleware/product-sheet-upload.js, services/product-destination-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       catalog_global_access_grants
 * @db-write      none
 * @db-write-via  services/catalog-workspace.js, services/product-destination-service.js
 * @db-txn        delegated_to_catalog_domain_services
 * @doctrine      catalog_global_authority_explicit, workspace_acts_dashboard_observes, global_catalog_not_market_scoped
 * @impact-areas  admin-dashboard, catalog, authorization
 * @version       2026-09
 */

'use strict';

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { requireCatalogGlobalAuthority, hasCatalogGlobalAuthority } = require('../middleware/require-catalog-global-authority');
const { requireSourcingGlobalAuthority, hasSourcingGlobalAuthority } = require('../middleware/require-sourcing-global-authority');
const workspace = require('../services/catalog-workspace');
const quality = require('../services/catalog-product-quality-service');
const refineryFrench = require('../services/refinery-fr-recheck');
const taxonomy = require('../services/boutique-taxonomy-admin');
const log = require('../utils/logger').child({ module: 'admin-catalog-workspace' });
const upload = require('../middleware/upload');
const toValidate = require('../services/catalog-to-validate');
const productSheet = require('../services/product-sheet-service');
const sheetUpload = require('../middleware/product-sheet-upload');
const sheetVideo = require('../middleware/product-video-upload');
const productMediaStorage = require('../services/product-media-storage');
const destinations = require('../services/product-destination-service');

const router = express.Router();
const guard = [authenticate, requireRole(['admin']), requireCatalogGlobalAuthority];

function rejectMarketDimension(req, res, next) {
  const query = req.query || {};
  const body = req.body || {};
  const forbidden = ['market_id', 'marketId', 'market_code', 'marketCode'];
  if (forbidden.some(key => Object.prototype.hasOwnProperty.call(query, key) || Object.prototype.hasOwnProperty.call(body, key))) {
    return res.status(400).json({
      error: 'Le catalogue Canonical est global — aucun marché client n’est accepté',
      code: 'catalog_market_dimension_forbidden',
    });
  }
  next();
}

function sendError(err, res, next) {
  if (err instanceof workspace.CatalogWorkspaceError || err instanceof taxonomy.TaxonomyAdminError || err.status) {
    return res.status(err.status || 400).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(Array.isArray(err.reasons) && err.reasons.length ? { reasons: err.reasons } : {}),
      ...(err.certification_version ? { certification_version: err.certification_version } : {}),
    });
  }
  return next(err);
}

router.use(...guard, rejectMarketDimension);

// Consolidated projection reads pre-handoff supplier data. Catalogue grants
// do NOT implicitly authorize Sourcing reads. Preserve both authorities.
router.get('/', (req, res, next) => {
  if (req.query && ((req.query.unified === '1' && req.query.refinery_view !== '1') ||
      req.query.dossier_product_ref))
    return requireSourcingGlobalAuthority(req, res, next);
  return next();
}, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    // Reads by admin do not imply an explicit Catalogue write grant.
    if (req.query?.write_authority === 'media') {
      return res.json({can_write:await hasCatalogGlobalAuthority(req.user.id) === true && await hasSourcingGlobalAuthority(req.user.id) === true});
    }
    if (req.query?.write_authority === '1') {
      return res.json({can_write:await hasCatalogGlobalAuthority(req.user.id) === true});
    }
    if (req.query && req.query.diagnose_product_ref) {
      return res.json(await workspace.getRegistryReadiness(String(req.query.diagnose_product_ref)));
    }
    if (req.query && req.query.dossier_product_ref) {
      return res.json(await workspace.getProductDossier(String(req.query.dossier_product_ref)));
    }
    return res.json(await workspace.buildWorkspace(req.query));
  } catch (err) { next(err); }
});

// Signals from return requests are READ-ONLY; an authorized central Catalogue
// reviewer alone may record an observation, freeze or release a global sale hold.
router.get('/products/:productRef/quality', async (req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    res.json(await quality.qualityByRef(req.params.productRef));
  }catch(err){sendError(err,res,next);}
});

router.post('/products/:productRef/quality/:action', async (req,res,next)=>{
  try{
    const allowed=['note','freeze','release'];
    if(!allowed.includes(req.params.action))
      return res.status(404).json({error:'Action qualité inconnue',code:'quality_action_unknown'});
    res.set('Cache-Control','private, no-store');
    res.json({ok:true,result:await quality.change({
      actor:req.user,productRef:req.params.productRef,action:req.params.action,
      reason:req.body?.reason,comment:req.body?.comment
    })});
  }catch(err){sendError(err,res,next);}
});

router.post('/products', async (req, res, next) => {
  try {
    res.status(201).json({ ok: true, action: 'product_created', result: await workspace.createProduct(req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/products/:productRef/update', async (req, res, next) => {
  try {
    if (Object.hasOwn(req.body || {}, 'editorial')) {
      const { editorial } = req.body;
      if (!editorial || typeof editorial !== 'object' || Array.isArray(editorial) ||
          Object.keys(req.body).length !== 1 ||
          Object.keys(editorial).some(key => !['short_description', 'cover_media_id'].includes(key))) {
        return res.status(422).json({ code: 'catalog_editorial_invalid', error: 'Modification éditoriale invalide' });
      }
      return res.json({ ok: true, action: 'product_editorial_updated',
        result: await workspace.updateEditorial(req.params.productRef, editorial) });
    }
    res.json({ ok: true, action: 'product_updated', result: await workspace.updateProduct(req.params.productRef, req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

// A narrow, audited repair: SOURCE and CATALOG global grants are both
// mandatory, and the service independently rechecks source proof and draft
// state under a database lock. No URL is accepted in the request body.
router.post('/products/:productRef/recover-source-media',
  requireSourcingGlobalAuthority, async (req, res, next) => {
    try {
      if (req.body && Object.keys(req.body).length > 0) {
        return res.status(400).json({
          code:'catalog_media_body_forbidden',
          error:'Aucun média ni URL ne peut être fourni par le navigateur',
        });
      }
      res.json({ ok:true, action:'catalog_source_media_recovered',
        result:await workspace.recoverProductSourceMedia(req.params.productRef,req.user) });
    } catch (err) { sendError(err,res,next); }
  });

// Canonical media upload for an inactive sourcing-linked draft. The URL is
// produced by ImageKit server-side; the browser never supplies an image URL.
router.post('/products/:productRef/media', requireSourcingGlobalAuthority,
  upload.single('image'), upload.validateMagicBytes, async (req, res, next) => {
    let stored = null;
    try {
      if (!req.file) return res.status(400).json({
        code: 'catalog_media_upload_missing', error: 'Sélectionnez une image à téléverser',
      });
      const target = await workspace.getCanonicalMediaUploadTarget(req.params.productRef);
      stored = await productMediaStorage.uploadProductImage(req.file, target.id);
      const result = await workspace.appendUploadedCanonicalMedia(req.params.productRef, stored.url);
      return res.json({ ok: true, action: 'catalog_media_uploaded', result });
    } catch (err) {
      if (stored?.fileId) {
        try { await productMediaStorage.deleteProductImage(stored.fileId); }
        catch (cleanupError) { log.warn(`Nettoyage ImageKit impossible après refus média Catalogue: ${cleanupError.message}`); }
      }
      return sendError(err, res, next);
    }
  });

router.post('/products/:productRef/classify', async (req, res, next) => {
  try {
    res.json({
      ok: true, action: 'catalog_product_classified',
      result: await workspace.classifyProduct(req.params.productRef, req.body || {}),
    });
  } catch (err) { sendError(err, res, next); }
});

router.post('/products/:productRef/deactivate', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'product_deactivated', result: await workspace.deactivateProduct(req.params.productRef) });
  } catch (err) { sendError(err, res, next); }
});

// « Livraison France » : décision de la Direction, distincte de l'exposition marché.
router.post('/france', async (req, res, next) => {
  try { res.json(await destinations.decideMany(req.body, req.user.id)); }
  catch (err) { sendError(err, res, next); }
});
router.get('/products/:productRef/france', async (req, res, next) => {
  try { res.json(await destinations.read(req.params.productRef)); }
  catch (err) { sendError(err, res, next); }
});
router.post('/products/:productRef/france', async (req, res, next) => {
  try { res.json(await destinations.decide(req.params.productRef, req.body, req.user.id)); }
  catch (err) { sendError(err, res, next); }
});

// Separate authority: correct an ACTIVE handed-off product editorially.
 // This does not approve the product, suspend it or affect market exposure.
router.post('/refinery/:productRef/prepare-fr', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await refineryFrench.correctActiveFrench(req.params.productRef, req.body || {}, req.user);
    return res.json({ ok: true, action: 'refinery_active_editorial_recheck', result });
  } catch (err) { sendError(err, res, next); }
});

router.post('/approval/:productRef/prepare-fr', async (req, res, next) => {
  try {
    res.json({
      ok: true,
      action: 'catalog_candidate_prepared_fr',
      result: await workspace.prepareCandidateFrench(req.params.productRef, req.body || {}, req.user),
    });
  } catch (err) { sendError(err, res, next); }
});

router.post('/approval/:productRef/prepare-hub-default-sku', ...guard, async (req, res, next) => {
  try {
    const result = await workspace.prepareCentralHubDefaultSku(req.params.productRef, req.user);
    return res.json({ ok: true, action: 'hub_internal_default_sku_prepared', result });
  } catch (err) { sendError(err, res, next); }
});

router.post('/approval/:productRef/approve', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'catalog_candidate_approved', result: await workspace.approveCandidate(req.params.productRef, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/approval/:productRef/reject', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'catalog_candidate_rejected', result: await workspace.rejectCandidate(req.params.productRef, req.body && req.body.reason, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/approval/:productRef/override', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'catalog_candidate_overridden', result: await workspace.overrideCandidate(req.params.productRef, req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

// Écran « À valider » : une fiche simple, un geste.
router.get('/to-validate', async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.json(await toValidate.listQueue({ view: req.query.view })); } catch (err) { sendError(err, res, next); }
});
// Même fiche pour la Direction : produit saisi à la main, fournisseur créé sans quitter le parcours.
router.get('/product-sheet/form', requireSourcingGlobalAuthority, async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.json(await productSheet.readForm({ actorUserId: req.user.id, actorRole: req.user.role })); } catch (err) { sendError(err, res, next); }
});
router.get('/product-sheet/suggest', requireSourcingGlobalAuthority, async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.json(await productSheet.suggest(req.query.name)); } catch (err) { sendError(err, res, next); }
});
router.post('/product-sheet', requireSourcingGlobalAuthority, ...sheetUpload.accept, async (req, res, next) => {
  try {
    const actor = { actorUserId: req.user.id, actorRole: req.user.role };
    const result = await sheetUpload.withStoredFiles(req, req.user.id, files => productSheet.create(actor, req.body, files));
    res.status(201).json({ ok: true, action: 'create_product_sheet', result });
  } catch (err) { sendError(err, res, next); }
});
router.get('/to-validate/:productRef', async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.json(await toValidate.readProduct(req.params.productRef)); } catch (err) { sendError(err, res, next); }
});
router.get('/to-validate/:productRef/revision', async (req,res,next)=>{
  try {res.set('Cache-Control','private, no-store');res.json(await toValidate.readProduct(req.params.productRef,null,true));}catch(err){sendError(err,res,next);}
});
router.post('/to-validate/:productRef/revision', async (req,res,next)=>{
  try {res.json(await toValidate.writeSheetRevision(req.params.productRef,req.body||{},req.user));}catch(err){sendError(err,res,next);}
});
router.post('/to-validate/:productRef/revision/validate', async (req,res,next)=>{
  try {res.json(await toValidate.writeSheetRevision(req.params.productRef,req.body||{},req.user,null,true));}catch(err){sendError(err,res,next);}
});
// Photos et vidéo déposées dans la fiche à valider ; l'accès est contrôlé avant de recevoir le fichier.
const draftMediaAccess = async (req,res,next)=>{try {await toValidate.assertDraftMediaAccess(req.params.productRef);next();}catch(err){sendError(err,res,next);}};
const revisionMediaAccess = async (req,res,next)=>{try {await toValidate.assertRevisionPhotoAccess(req.params.productRef);next();}catch(err){sendError(err,res,next);}};
router.post('/to-validate/:productRef/photos',draftMediaAccess,upload.single('image'),upload.validateMagicBytes,async(req,res,next)=>{
  try {if(!req.file)return res.status(400).json({code:'sheet_photo_missing',error:'Choisissez une photo.'});res.status(201).json(await toValidate.addDraftPhoto(req.params.productRef,req.file));}catch(err){sendError(err,res,next);}
});
router.post('/to-validate/:productRef/video',draftMediaAccess,sheetVideo.accept,async(req,res,next)=>{
  try {res.status(201).json(await toValidate.addSheetVideo(req.params.productRef,req.file));}catch(err){sendError(err,res,next);}
});
router.post('/to-validate/:productRef/revision/video',revisionMediaAccess,sheetVideo.accept,async(req,res,next)=>{
  try {res.status(201).json(await toValidate.addSheetVideo(req.params.productRef,req.file,null,true));}catch(err){sendError(err,res,next);}
});
router.post('/to-validate/:productRef/revision/photos',
  async (req,res,next)=>{try {await toValidate.assertRevisionPhotoAccess(req.params.productRef);next();}catch(err){sendError(err,res,next);}},
  upload.single('image'),upload.validateMagicBytes,async(req,res,next)=>{
    try {res.json(await toValidate.stageRevisionPhoto(req.params.productRef,req.body||{},req.file,req.user));}catch(err){sendError(err,res,next);}
  });
router.get('/to-validate/:productRef/revision/photos/:photoId',async(req,res,next)=>{
  try {const image=await toValidate.readRevisionPhoto(req.params.productRef,req.params.photoId);res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Type':image.mime_type}).send(image.content);}catch(err){sendError(err,res,next);}
});
router.get('/to-validate/:productRef/purchase', requireSourcingGlobalAuthority, async (req,res,next)=>{try {res.set('Cache-Control','private, no-store');res.json(await productSheet.readHubDraftPurchase({actorUserId:req.user.id,actorRole:req.user.role},req.params.productRef));}catch(err){sendError(err,res,next);}});
router.post('/to-validate/:productRef/purchase', requireSourcingGlobalAuthority, async (req,res,next)=>{try {res.json(await productSheet.completeHubDraftPurchase({actorUserId:req.user.id,actorRole:req.user.role},req.params.productRef,req.body||{}));}catch(err){sendError(err,res,next);}});
router.post('/to-validate/:productRef/save', async (req,res,next)=>{
  try { res.json({ok:true,action:'save_simple_sheet_draft',result:await toValidate.saveDraftProduct(req.params.productRef,req.body||{},req.user)}); } catch(err){sendError(err,res,next);}
});
router.post('/to-validate/:productRef/validate', async (req, res, next) => {
  try { res.json({ ok: true, action: 'validate_simple_sheet', result: await toValidate.validateProduct(req.params.productRef, req.body || {}, req.user) }); } catch (err) { sendError(err, res, next); }
});

router.post('/categories', async (req, res, next) => {
  try {
    res.status(201).json({ ok: true, action: 'category_created', result: await workspace.createCategory(req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/categories/:key/update', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'category_updated', result: await workspace.updateCategory(req.params.key, req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/categories/:key/deactivate', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'category_deactivated', result: await workspace.deactivateCategory(req.params.key, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/categories/:key/subcategories', async (req, res, next) => {
  try {
    res.status(201).json({ ok: true, action: 'subcategory_created', result: await workspace.createSubcategory(req.params.key, req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/categories/:key/subcategories/:subKey/update', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'subcategory_updated', result: await workspace.updateSubcategory(req.params.key, req.params.subKey, req.body, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.post('/categories/:key/subcategories/:subKey/deactivate', async (req, res, next) => {
  try {
    res.json({ ok: true, action: 'subcategory_deactivated', result: await workspace.deactivateSubcategory(req.params.key, req.params.subKey, req.user) });
  } catch (err) { sendError(err, res, next); }
});

router.use((err, req, res, next) => {
  log.error({ err }, '[catalog-workspace] unhandled error');
  next(err);
});

module.exports = router;
module.exports._test = { rejectMarketDimension, sendError };
