'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

let mockCatalogAllowed = true;
let mockActorRole = 'admin';
let mockWriteGrant = true;
let mockSourcingAllowed = true;

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    req.user = { id: 'admin-central', role: mockActorRole, full_name: 'Central Admin' };
    next();
  },
  requireRole: roles => (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ code: 'role_forbidden' });
    next();
  },
}));

jest.mock('../../middleware/require-catalog-global-authority', () => ({
  hasCatalogGlobalAuthority: async () => mockWriteGrant,
  requireCatalogGlobalAuthority: (req, res, next) => {
    if (!mockCatalogAllowed) return res.status(403).json({ code: 'catalog_global_access_denied' });
    req.catalogGlobalAuthority = true;
    next();
  },
}));

jest.mock('../../middleware/require-sourcing-global-authority', () => ({
  hasSourcingGlobalAuthority: async () => mockSourcingAllowed,
  requireSourcingGlobalAuthority: (req,res,next) => {
    if (!mockSourcingAllowed) return res.status(403).json({code:'sourcing_global_access_denied'});
    req.sourcingGlobalAuthority=true;
    next();
  },
}));

const mockBuildWorkspace = jest.fn();
const mockRegistryReadiness = jest.fn();
const mockGetProductDossier = jest.fn();
const mockCreateProduct = jest.fn();
const mockUpdateProduct = jest.fn();
const mockUpdateEditorial = jest.fn();
const mockClassifyProduct = jest.fn();
const mockRecoverProductSourceMedia = jest.fn();
const mockGetCanonicalMediaUploadTarget = jest.fn();
const mockAppendUploadedCanonicalMedia = jest.fn();
const mockDeactivateProduct = jest.fn();
const mockPrepareCandidateFrench = jest.fn();
const mockApproveCandidate = jest.fn();
const mockPrepareCentralHubDefaultSku = jest.fn();
const mockRejectCandidate = jest.fn();
const mockOverrideCandidate = jest.fn();
const mockCreateCategory = jest.fn();
const mockUpdateCategory = jest.fn();
const mockDeactivateCategory = jest.fn();
const mockCreateSubcategory = jest.fn();
const mockUpdateSubcategory = jest.fn();
const mockDeactivateSubcategory = jest.fn();

jest.mock('../../services/catalog-workspace', () => {
  class CatalogWorkspaceError extends Error {}
  return {
    CatalogWorkspaceError,
    buildWorkspace: (...args) => mockBuildWorkspace(...args),
    getRegistryReadiness: (...args) => mockRegistryReadiness(...args),
    getProductDossier: (...args) => mockGetProductDossier(...args),
    createProduct: (...args) => mockCreateProduct(...args),
    updateProduct: (...args) => mockUpdateProduct(...args),
    updateEditorial: (...args) => mockUpdateEditorial(...args),
    classifyProduct: (...args) => mockClassifyProduct(...args),
    recoverProductSourceMedia: (...args) => mockRecoverProductSourceMedia(...args),
    getCanonicalMediaUploadTarget: (...args) => mockGetCanonicalMediaUploadTarget(...args),
    appendUploadedCanonicalMedia: (...args) => mockAppendUploadedCanonicalMedia(...args),
    deactivateProduct: (...args) => mockDeactivateProduct(...args),
    prepareCandidateFrench: (...args) => mockPrepareCandidateFrench(...args),
    approveCandidate: (...args) => mockApproveCandidate(...args),
    prepareCentralHubDefaultSku: (...args) => mockPrepareCentralHubDefaultSku(...args),
    rejectCandidate: (...args) => mockRejectCandidate(...args),
    overrideCandidate: (...args) => mockOverrideCandidate(...args),
    createCategory: (...args) => mockCreateCategory(...args),
    updateCategory: (...args) => mockUpdateCategory(...args),
    deactivateCategory: (...args) => mockDeactivateCategory(...args),
    createSubcategory: (...args) => mockCreateSubcategory(...args),
    updateSubcategory: (...args) => mockUpdateSubcategory(...args),
    deactivateSubcategory: (...args) => mockDeactivateSubcategory(...args),
  };
});

jest.mock('../../services/boutique-taxonomy-admin', () => ({
  TaxonomyAdminError: class TaxonomyAdminError extends Error {},
}));

jest.mock('../../utils/logger', () => {
  const log = () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() });
  return { child: log, forModule: log };
});

const mockDestinationRead = jest.fn();
const mockDestinationDecide = jest.fn();
jest.mock('../../services/product-destination-service', () => ({
  read: (...args) => mockDestinationRead(...args),
  decide: (...args) => mockDestinationDecide(...args),
  decideMany: (...args) => mockDestinationDecide(...args),
}));

const express = require('express');
const request = require('supertest');
const router = require('../../routes/admin-catalog-workspace');

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/admin/workspaces/catalog', router);
  return instance;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCatalogAllowed = true;
  mockWriteGrant = true;
  mockActorRole = 'admin';
  mockSourcingAllowed = true;
  mockBuildWorkspace.mockResolvedValue({ scope: { mode: 'global_commercial_catalog' }, summary: {}, categories: [], products: [], approval: [] });
  mockGetProductDossier.mockResolvedValue({product_ref:'KPR-000088',identity:{title_fr:'Produit français'},markets:[]});
  mockRegistryReadiness.mockResolvedValue({ product_ref: 'KPR-000088', phase: 'catalog_approval',
    certification: { certified: false, reasons: ['media_missing', 'active_supplier_sku_missing'] } });
  mockCreateProduct.mockResolvedValue({ product_ref: 'KPR-000001', name: 'Produit' });
  mockUpdateProduct.mockResolvedValue({ product_ref: 'KPR-000001', price_kmf: 5000 });
  mockClassifyProduct.mockResolvedValue({ product_ref: 'KPR-000001', boutique_category_key: 'mode', boutique_subcategory_key: 'robes', approved: false });
  mockRecoverProductSourceMedia.mockResolvedValue({product_ref:'KPR-000001',media_recovered:2,audit_recorded:true,catalog_approved:false});
  mockGetCanonicalMediaUploadTarget.mockResolvedValue({id:'11111111-1111-4111-8111-111111111111',name:'Produit'});
  mockAppendUploadedCanonicalMedia.mockResolvedValue({media_id:'media-1',image_url:'https://ik.imagekit.io/komerce/products/test.jpg'});
  mockDeactivateProduct.mockResolvedValue({ product_ref: 'KPR-000001', deactivated: true });
  mockPrepareCandidateFrench.mockResolvedValue({ product_ref: 'KPR-000001', status: 'ok', needs_review: false });
  mockApproveCandidate.mockResolvedValue({ product_ref: 'KPR-000001', is_active: true });
  mockPrepareCentralHubDefaultSku.mockResolvedValue({ created: true, supplier_identity_created: false,
    sku: { id: 'sku-1', variant_combo: null, stock: 0, is_active: true } });
  mockRejectCandidate.mockResolvedValue({ product_ref: 'KPR-000001', rejected: true });
  mockOverrideCandidate.mockResolvedValue({ product_ref: 'KPR-000001', overridden: ['name'] });
});

test('admin central avec grant ouvre le Workspace global sans marché', async () => {
  const res = await request(app()).get('/api/admin/workspaces/catalog');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(mockBuildWorkspace).toHaveBeenCalledWith(expect.objectContaining({}));
});

test('market_operator ne peut pas appeler le catalogue global même avec un grant simulé', async () => {
  mockActorRole = 'market_operator';
  const res = await request(app()).get('/api/admin/workspaces/catalog');
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('role_forbidden');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
});

test('role admin seul ne suffit pas sans grant catalogue', async () => {
  mockCatalogAllowed = false;
  const res = await request(app()).get('/api/admin/workspaces/catalog');
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('catalog_global_access_denied');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
});

test.each([
  ['/api/admin/workspaces/catalog?market_id=market-cm', 'get'],
  ['/api/admin/workspaces/catalog/products', 'post'],
])('aucune dimension marché client ne peut entrer dans le catalogue global', async (url, method) => {
  const call = request(app())[method](url);
  const res = method === 'post' ? await call.send({ marketId: 'market-cm', name: 'X' }) : await call;
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('catalog_market_dimension_forbidden');
});

test('mutation produit utilise product_ref métier et acteur authentifié', async () => {
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/products/KPR-000001/update')
    .send({ price_kmf: 5000 });
  expect(res.status).toBe(200);
  expect(mockUpdateProduct).toHaveBeenCalledWith(
    'KPR-000001',
    { price_kmf: 5000 },
    expect.objectContaining({ id: 'admin-central', role: 'admin' })
  );
});

test('préparation française transmet le contenu manuel, product_ref et acteur authentifié', async () => {
  const body = {
    name: 'Titre français',
    description: 'Description française préparée hors runtime.',
  };
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/approval/KPR-000001/prepare-fr')
    .send(body);
  expect(res.status).toBe(200);
  expect(res.body.action).toBe('catalog_candidate_prepared_fr');
  expect(mockPrepareCandidateFrench).toHaveBeenCalledWith(
    'KPR-000001',
    body,
    expect.objectContaining({ id: 'admin-central', role: 'admin' })
  );
});

test('validation humaine utilise product_ref, jamais UUID navigateur', async () => {
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/approval/KPR-000001/approve')
    .send({});
  expect(res.status).toBe(200);
  expect(mockApproveCandidate).toHaveBeenCalledWith('KPR-000001', expect.objectContaining({ id: 'admin-central' }));
});

test('prépare le SKU interne Hub depuis la route Catalogue explicite', async () => {
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/approval/KPR-000001/prepare-hub-default-sku')
    .send({});
  expect(res.status).toBe(200);
  expect(res.body.action).toBe('hub_internal_default_sku_prepared');
  expect(res.body.result).toMatchObject({ created: true, supplier_identity_created: false,
    sku: { variant_combo: null, stock: 0, is_active: true } });
  expect(mockPrepareCentralHubDefaultSku).toHaveBeenCalledWith('KPR-000001',
    expect.objectContaining({ id: 'admin-central', role: 'admin' }));
});


test('erreur certification conserve reasons et version jusque dans la réponse HTTP', async () => {
  const workspace = require('../../services/catalog-workspace');
  const error = new workspace.CatalogWorkspaceError('Certification Catalogue incomplète');
  error.code = 'catalog_certification_failed';
  error.status = 422;
  error.reasons = ['boutique_subcategory_missing', 'media_missing'];
  error.certification_version = 'v-test';
  mockApproveCandidate.mockRejectedValueOnce(error);

  const res = await request(app())
    .post('/api/admin/workspaces/catalog/approval/KPR-000001/approve')
    .send({});

  expect(res.status).toBe(422);
  expect(res.body).toEqual(expect.objectContaining({
    error: 'Certification Catalogue incomplète',
    code: 'catalog_certification_failed',
    reasons: ['boutique_subcategory_missing', 'media_missing'],
    certification_version: 'v-test',
  }));
});

test('taxonomie Canonical transmet l’acteur authentifié au workspace owner', async () => {
  mockCreateCategory.mockResolvedValue({ key: 'Maison', label: 'Maison' });
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/categories')
    .send({ key: 'Maison', label: 'Maison' });

  expect(res.status).toBe(201);
  expect(mockCreateCategory).toHaveBeenCalledWith(
    { key: 'Maison', label: 'Maison' },
    expect.objectContaining({ id: 'admin-central', role: 'admin' })
  );
});

test('classement Boutique post-remise : le grant admin délègue sans publier', async () => {
  const body = { category: 'mode', subcategory: 'robes' };
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/products/KPR-000001/classify').send(body);
  expect(res.status).toBe(200);
  expect(res.body.action).toBe('catalog_product_classified');
  expect(res.body.result.approved).toBe(false);
  expect(mockClassifyProduct).toHaveBeenCalledWith('KPR-000001', body);
  expect(mockApproveCandidate).not.toHaveBeenCalled();
});

test('classification interdite sans autorité Catalogue globale', async () => {
  mockCatalogAllowed = false;
  const res = await request(app())
    .post('/api/admin/workspaces/catalog/products/KPR-000001/classify')
    .send({ category: 'mode', subcategory: 'robes' });
  expect(res.status).toBe(403);
  expect(mockClassifyProduct).not.toHaveBeenCalled();
});

test('Contrôle préalable : expose les raisons canoniques sans mutation ni chargement intégral', async () => {
  const res = await request(app()).get('/api/admin/workspaces/catalog?diagnose_product_ref=KPR-000088');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(res.body.certification.reasons).toEqual(['media_missing', 'active_supplier_sku_missing']);
  expect(mockRegistryReadiness).toHaveBeenCalledWith('KPR-000088');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
  expect(mockApproveCandidate).not.toHaveBeenCalled();
});
test('Contrôle préalable interdit sans le grant Catalogue', async () => {
  mockCatalogAllowed = false;
  const res = await request(app()).get('/api/admin/workspaces/catalog?diagnose_product_ref=KPR-000088');
  expect(res.status).toBe(403);
  expect(mockRegistryReadiness).not.toHaveBeenCalled();
});
test('Contrôle préalable interdit avec dimension marché client', async () => {
  const res = await request(app()).get('/api/admin/workspaces/catalog?diagnose_product_ref=KPR-000088&market_id=KM');
  expect(res.status).toBe(400);
  expect(mockRegistryReadiness).not.toHaveBeenCalled();
});

test('diagnostic hors file candidat : réponse de réexamen sans fausse certification', async () => {
  mockRegistryReadiness.mockResolvedValueOnce({
    product_ref: 'KPR-000085', phase: 'product_review', certification: null,
    findings: ['media_missing', 'description_missing'],
  });
  const res = await request(app()).get('/api/admin/workspaces/catalog?diagnose_product_ref=KPR-000085');
  expect(res.status).toBe(200);
  expect(res.body.phase).toBe('product_review');
  expect(res.body.certification).toBeNull();
  expect(res.body.findings).toEqual(['media_missing', 'description_missing']);
  expect(mockApproveCandidate).not.toHaveBeenCalled();
});

test('réintégration médias : autorisation Catalogue ET Sourcing, aucun champ navigateur', async () => {
  const url='/api/admin/workspaces/catalog/products/KPR-000001/recover-source-media';
  const ok=await request(app()).post(url).send({});
  expect(ok.status).toBe(200);
  expect(ok.body.result).toMatchObject({media_recovered:2,audit_recorded:true,catalog_approved:false});
  expect(mockRecoverProductSourceMedia).toHaveBeenCalledWith(
    'KPR-000001',expect.objectContaining({id:'admin-central',role:'admin'})
  );
  const unsafe=await request(app()).post(url).send({image_url:'https://example.org/image.jpg'});
  expect(unsafe.status).toBe(400);
  expect(unsafe.body.code).toBe('catalog_media_body_forbidden');
  expect(mockRecoverProductSourceMedia).toHaveBeenCalledTimes(1);
  mockSourcingAllowed=false;
  const denied=await request(app()).post(url).send({});
  expect(denied.status).toBe(403);
  expect(denied.body.code).toBe('sourcing_global_access_denied');
  mockCatalogAllowed=false;
  const deniedCatalog=await request(app()).post(url).send({});
  expect(deniedCatalog.status).toBe(403);
  expect(deniedCatalog.body.code).toBe('catalog_global_access_denied');
  expect(mockRecoverProductSourceMedia).toHaveBeenCalledTimes(1);
});

test('upload média canonique exige les deux grants et refuse une requête sans fichier', async () => {
  const url='/api/admin/workspaces/catalog/products/KPR-000001/media';
  const missing=await request(app()).post(url);
  expect(missing.status).toBe(400);
  expect(missing.body.code).toBe('catalog_media_upload_missing');
  expect(mockGetCanonicalMediaUploadTarget).not.toHaveBeenCalled();

  mockSourcingAllowed=false;
  const deniedSource=await request(app()).post(url);
  expect(deniedSource.status).toBe(403);
  expect(deniedSource.body.code).toBe('sourcing_global_access_denied');
  mockSourcingAllowed=true;
  mockCatalogAllowed=false;
  const deniedCatalog=await request(app()).post(url);
  expect(deniedCatalog.status).toBe(403);
  expect(deniedCatalog.body.code).toBe('catalog_global_access_denied');
  expect(mockAppendUploadedCanonicalMedia).not.toHaveBeenCalled();
});

test('Dossier Produit : lecture centrale et double autorité, aucun écrit', async () => {
  const url='/api/admin/workspaces/catalog?dossier_product_ref=KPR-000088';
  const response=await request(app()).get(url);
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(response.body).toMatchObject({product_ref:'KPR-000088',identity:{title_fr:'Produit français'}});
  expect(mockGetProductDossier).toHaveBeenCalledWith('KPR-000088');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
  mockSourcingAllowed=false;
  const deniedSource=await request(app()).get(url);
  expect(deniedSource.status).toBe(403);
  expect(mockGetProductDossier).toHaveBeenCalledTimes(1);
  mockSourcingAllowed=true; mockCatalogAllowed=false;
  const deniedCatalog=await request(app()).get(url);
  expect(deniedCatalog.status).toBe(403);
  expect(mockGetProductDossier).toHaveBeenCalledTimes(1);
  expect(mockApproveCandidate).not.toHaveBeenCalled();
});


test('la présentation boutique passe par l’autorité Catalogue globale', async () => {
  const url = '/api/admin/workspaces/catalog/products/KPR-000144/update';
  const change = { short_description: 'Coupe ample, dos fendu.' };
  mockUpdateEditorial.mockResolvedValue({ product_ref: 'KPR-000144' });
  const allowed = await request(app()).post(url).send({ editorial: change });
  expect(allowed.status).toBe(200);
  expect(mockUpdateEditorial).toHaveBeenCalledWith('KPR-000144', change);

  mockCatalogAllowed = false;
  mockUpdateEditorial.mockClear();
  const denied = await request(app()).post(url).send({ editorial: change });
  expect(denied.status).toBe(403);
  expect(mockUpdateEditorial).not.toHaveBeenCalled();
});

 test('lecture admin ne confère pas le grant explicite du Catalogue',async()=>{
  mockWriteGrant=false;
  const denied=await request(app()).get('/api/admin/workspaces/catalog?write_authority=1');
  expect(denied.status).toBe(200);expect(denied.body).toEqual({can_write:false});
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
  mockWriteGrant=true;const allowed=await request(app()).get('/api/admin/workspaces/catalog?write_authority=1');
  expect(allowed.body).toEqual({can_write:true});
  mockActorRole='market_operator';expect((await request(app()).get('/api/admin/workspaces/catalog?write_authority=1')).status).toBe(403);
 });

test('ajout média exige les deux grants explicites',async()=>{
 mockWriteGrant=true;mockSourcingAllowed=false;
 expect((await request(app()).get('/api/admin/workspaces/catalog?write_authority=media')).body).toEqual({can_write:false});
 mockSourcingAllowed=true;expect((await request(app()).get('/api/admin/workspaces/catalog?write_authority=media')).body).toEqual({can_write:true});
});

test('Livraison France : décision Direction, refusée sans autorité Catalogue', async () => {
  const url = '/api/admin/workspaces/catalog/products/KPR-000001/france';
  mockDestinationDecide.mockResolvedValue({ enabled: true });
  await request(app()).post(url).send({ enabled: true }).expect(200);
  expect(mockDestinationDecide).toHaveBeenCalledWith('KPR-000001', { enabled: true }, expect.anything());

  mockCatalogAllowed = false;
  mockDestinationDecide.mockClear();
  await request(app()).post(url).send({ enabled: true }).expect(403);
  mockCatalogAllowed = true;
  mockActorRole = 'agent';
  await request(app()).post(url).send({ enabled: true }).expect(403);
  expect(mockDestinationDecide).not.toHaveBeenCalled();
});

test('Livraison France : décision groupée fermée sans autorité Catalogue', async () => {
  const url = '/api/admin/workspaces/catalog/france';
  mockDestinationDecide.mockResolvedValue({ updated: ['KPR-000001'], refused: [] });
  await request(app()).post(url).send({ enabled: true, product_refs: ['KPR-000001'] }).expect(200);
  mockCatalogAllowed = false;
  await request(app()).post(url).send({ enabled: true, product_refs: ['KPR-000001'] }).expect(403);
  expect(mockDestinationDecide).toHaveBeenCalledTimes(1);
});
