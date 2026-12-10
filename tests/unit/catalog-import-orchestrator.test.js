'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * Tests unitaires — services/suppliers/catalog-import-orchestrator.js (Lot B1)
 *
 * Ce fichier n'avait AUCUN test avant extraction (zéro filet sur l'ancien
 * routes/sourcing-scanner.js). Ces tests verrouillent le comportement
 * iso-comportement de POST /catalogs/import déplacé ici :
 *
 *   - validation supplier_name / source_type
 *   - dispatch connecteur (erreur connecteur, aucun produit)
 *   - DSC-E1 : upsert idempotent (création vs mise à jour)
 *   - DSC-E2 : verrou des champs marqués 'manual', journalisation de l'événement
 *   - DSC-E3 : archivage full-snapshot des candidats disparus
 *   - erreurs par-produit n'interrompent pas le batch (results.errors)
 */

jest.mock('../../db');
jest.mock('../../services/supplier-catalog-scanner');
jest.mock('../../services/pricing-engine');
jest.mock('../../services/catalog-eligibility');
jest.mock('../../services/sourcing-observation-shadow-service');
jest.mock('../../services/suppliers/catalog-import-json');
jest.mock('../../services/suppliers/central-hub-supplier', () => ({
  resolveCatalogSupplier: jest.fn(),
}));

const db = require('../../db');
const scanner = require('../../services/supplier-catalog-scanner');
const pricingEngine = require('../../services/pricing-engine');
const eligibility = require('../../services/catalog-eligibility');
const shadow = require('../../services/sourcing-observation-shadow-service');
const centralHubSupplier = require('../../services/suppliers/central-hub-supplier');

const jsonImport = require('../../services/suppliers/catalog-import-json');
const providerPolicy = require('../../services/sourcing-provider-control-policy');
const importRuns = require('../../services/import-runtime-runs');
const itemEvents = require('../../services/import-runtime-item-events');

const { importCatalog } = require('../../services/suppliers/catalog-import-orchestrator');

const CONFIG = { finance: { aed_to_kmf: 110 } };

function makeNormalized(overrides = {}) {
  return {
    komerce_category: 'hygiene',
    estimated_weight_kg: 0.3,
    estimated_volume_m3: 0.001,
    purchase_price_kmf: 3500,
    target_margin_pct: 35,
    data_sources: {},
    ...overrides,
  };
}

function makeScan(overrides = {}) {
  return {
    scan_result: { score: 0.8 },
    sourcing_decision: 'TEST',
    reason: 'ok',
    recommended_action: 'import',
    confidence: 0.9,
    ...overrides,
  };
}

function makeV2Product(overrides = {}) {
  return {
    schema_version: '2',
    supplier_name: 'Acme',
    supplier_product_id: 'sku-1',
    product_name: 'Produit test',
    currency: 'AED',
    raw_payload: { source: 'unit-test' },
    ...overrides,
  };
}

describe('importCatalog', () => {
  beforeEach(() => {
    pricingEngine.loadGlobalConfig.mockResolvedValue(CONFIG);
    centralHubSupplier.resolveCatalogSupplier.mockReset();
    centralHubSupplier.resolveCatalogSupplier.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111', name: 'Acme', platform: 'local',
      owner_scope: null, system_key: null, auto_order: false,
      is_active: true, deleted_at: null,
    });
    require('../../utils/rules').invalidateCache();
  });

  // ── Validation ──────────────────────────────────────────────────────────

  test('refuse le Hub comme fournisseur commercial avant le dispatch', async () => {
    jest.clearAllMocks();
    centralHubSupplier.resolveCatalogSupplier.mockResolvedValue({
      id: 'central-hub-id', name: 'Fournisseur central Hub', platform: 'local',
      owner_scope: 'hub', system_key: 'central_hub', auto_order: false,
      is_active: true, deleted_at: null,
    });
    const dispatch = jest.fn().mockResolvedValue({ products: [], invalid: [] });
    const result = await importCatalog({ source_type: 'manual', supplier_id: '11111111-1111-4111-8111-111111111111', items: [] }, 1,
      dispatch);
    expect(centralHubSupplier.resolveCatalogSupplier).toHaveBeenCalledWith(db, {
      supplierId: '11111111-1111-4111-8111-111111111111', supplierName: '',
    });
    expect(result).toMatchObject({ status: 422, body: { code: 'CATALOG_REAL_SUPPLIER_REQUIRED' } });
    expect(dispatch).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  test('refuse un CSV sans référence du vendeur avant toute écriture', async () => {
    jest.clearAllMocks();
    const dispatch = jest.fn();
    const result = await importCatalog({ source_type: 'csv' }, 1, dispatch);
    expect(result).toMatchObject({ status: 422, body: { code: 'CATALOG_REAL_SUPPLIER_REQUIRED' } });
    expect(centralHubSupplier.resolveCatalogSupplier).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  test('un import manuel utilise la fiche du vendeur réel, jamais une identité Hub injectée', async () => {
    const dispatch = jest.fn().mockResolvedValue({ products: [], invalid: [] });
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual', manual_source_kind: 'central_hub_manual' }, 1, dispatch);
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/Aucun produit valide/);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      supplier_id: '11111111-1111-4111-8111-111111111111', supplier_name: 'Acme',
    }));
    expect(dispatch.mock.calls[0][0]).not.toHaveProperty('manual_source_kind');
  });

  test('rejette un source_type inconnu', async () => {
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'ftp' }, 1, jest.fn());
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/source_type doit être/);
  });

  test('relaie l\'erreur du connecteur en 400', async () => {
    const dispatch = jest.fn().mockRejectedValue(new Error('CSV invalide'));
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'csv' }, 1, dispatch);
    expect(result.status).toBe(400);
    expect(result.body.error).toBe('CSV invalide');
  });

  test('rejette si le connecteur ne retourne aucun produit', async () => {
    const dispatch = jest.fn().mockResolvedValue({ products: [], invalid: [{ row: 1, error: 'champ manquant' }] });
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'csv' }, 1, dispatch);
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/Aucun produit valide/);
    expect(result.body.invalid).toEqual([{ row: 1, error: 'champ manquant' }]);
  });

  test('source API sans identifiant fournisseur est refusee avant dispatch et avant toute ecriture', async () => {
    jest.clearAllMocks();
    const dispatch = jest.fn();
    const result = await importCatalog({ supplier_name: 'AliExpress', source_type: 'api' }, 1, dispatch);
    expect(result).toMatchObject({ status: 400, body: { code: 'API_SUPPLIER_ID_REQUIRED' } });
    expect(dispatch).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
    expect(shadow.recordCatalogImportObservationsShadow).not.toHaveBeenCalled();
  });

  test('candidat accepte en staging mais echec shadow => preuve API partielle et cause conservee', async () => {
    jest.clearAllMocks();
    const dispatch = jest.fn().mockResolvedValue({
      products: [makeV2Product({
        supplier_name: 'AliExpress',
        supplier_product_id: '1005006471612403',
        product_name: 'Produit test',
      })], invalid: [],
    });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-api-1' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) return Promise.resolve({
        rows: [{ id: 'candidate-api-1', data_sources: {}, was_updated: false }],
      });
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    shadow.recordCatalogImportObservationsShadow.mockRejectedValue(new Error('shadow cause for regression proof'));

    const result = await importCatalog({
      supplier_name: 'AliExpress', source_type: 'api', supplier_id: 'aliexpress',
    }, 1, dispatch);

    expect(result.status).toBe(200);
    expect(result.body.accepted).toBe(1);
    expect(result.body.pipeline_status).toBe('PARTIAL_BLOCKED');
    expect(result.body.canonical_resolved).toBe(false);
    expect(result.body.shadow_ingestion).toMatchObject({
      status: 'failed', code: 'SHADOW_OBSERVATION_FAILED', reason: 'shadow cause for regression proof',
    });
    expect(shadow.recordCatalogImportObservationsShadow).toHaveBeenCalledWith(
      expect.objectContaining({ supplierId: 'aliexpress', sourceType: 'api' })
    );
  });

  test('principal_ref fourni par le dispatcher serveur est transmis au shadow, jamais celui du corps HTTP', async () => {
    jest.clearAllMocks();
    const dispatch = jest.fn().mockResolvedValue({ products: [makeV2Product({ supplier_name: 'AliExpress', supplier_product_id: 'P1', product_name: 'Produit test' })], invalid: [], principal_ref: 'human-supplier:s1' });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'imp-1' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) return Promise.resolve({ rows: [{ id: 'c1', data_sources: {}, was_updated: false }] });
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    shadow.recordCatalogImportObservationsShadow.mockResolvedValue({ status: 'recorded', capture_id: 'cap' });
    await importCatalog({ supplier_name: 'AliExpress', source_type: 'api', supplier_id: 'aliexpress', principal_ref: 'spoof' }, 1, dispatch);
    expect(shadow.recordCatalogImportObservationsShadow).toHaveBeenCalledWith(expect.objectContaining({ principalRef: 'human-supplier:s1' }));
  });

  test('API TEST sans contrat source V2 reste PARTIAL_BLOCKED et UNACCOUNTED', async () => {
    jest.clearAllMocks();
    const dispatch = jest.fn().mockResolvedValue({
      products: [{ supplier_product_id: 'legacy-api-1', product_name: 'Legacy API product' }],
      invalid: [],
    });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-api-v1' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'candidate-api-v1', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    shadow.recordCatalogImportObservationsShadow.mockResolvedValue({
      status: 'recorded',
      capture_id: 'capture-api-v1',
      resolution: { status: 'resolved', review_required: 0, deferred_parent: 0 },
    });

    const result = await importCatalog({
      supplier_name: 'AliExpress',
      source_type: 'api',
      supplier_id: 'aliexpress',
    }, 1, dispatch);

    expect(result.body.pipeline_status).toBe('PARTIAL_BLOCKED');
    expect(result.body.source_certification).toMatchObject({
      ready_for_refinery: 0,
      certification_blocked: 1,
      unaccounted: 1,
      balanced: false,
    });
  });

  test('API source n annonce une resolution canonique que si le shadow a resolu ses identites', async () => {
    jest.clearAllMocks();
    const dispatch = jest.fn().mockResolvedValue({
      products: [makeV2Product({
        supplier_name: 'AliExpress',
        supplier_product_id: '1005006471612404',
        product_name: 'Produit resolu',
      })], invalid: [],
    });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-api-2' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) return Promise.resolve({
        rows: [{ id: 'candidate-api-2', data_sources: {}, was_updated: false }],
      });
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    shadow.recordCatalogImportObservationsShadow.mockResolvedValue({
      status: 'recorded', source_id: 'api:aliexpress', capture_id: 'capture-api-2',
      resolution: { status: 'resolved', review_required: 0, deferred_parent: 0 },
    });

    const result = await importCatalog({
      supplier_name: 'AliExpress', source_type: 'api', supplier_id: 'aliexpress',
    }, 1, dispatch);

    expect(result.body.pipeline_status).toBe('CANONICAL_RESOLVED');
    expect(result.body.canonical_resolved).toBe(true);
    expect(db.query.mock.calls.some(([sql, params]) =>
      String(sql).includes('production_certified_capture_id')
      && params[0] === 'api:aliexpress'
      && params[1] === 'capture-api-2'
    )).toBe(true);
  });

  test('source JSON : délègue au rail transactionnel dédié', async () => {
    jsonImport.importJsonCatalog.mockResolvedValue({ status: 200, body: { via: 'json' } });
    const body = { supplier_name: 'Acme', source_type: 'json' };
    const result = await importCatalog(body, 'u1', jest.fn());
    expect(jsonImport.importJsonCatalog).toHaveBeenCalledWith(body, 'u1');
    expect(result).toEqual({ status: 200, body: { via: 'json' } });
  });

  test('API résolue : un échec d’enregistrement de la certification runtime n’interrompt pas l’import', async () => {
    jest.clearAllMocks();
    jest.spyOn(providerPolicy, 'recordRuntimeCertification').mockRejectedValue(new Error('policy down'));
    const dispatch = jest.fn().mockResolvedValue({
      products: [makeV2Product({ supplier_name: 'AliExpress', supplier_product_id: '1005006471612405', product_name: 'Produit' })],
      invalid: [],
    });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-api-3' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) return Promise.resolve({ rows: [{ id: 'candidate-api-3', data_sources: {}, was_updated: false }] });
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    shadow.recordCatalogImportObservationsShadow.mockResolvedValue({
      status: 'recorded', source_id: 'api:aliexpress', capture_id: 'capture-api-3',
      resolution: { status: 'resolved', review_required: 0, deferred_parent: 0 },
    });
    const result = await importCatalog({ supplier_name: 'AliExpress', source_type: 'api', supplier_id: 'aliexpress' }, 1, dispatch);
    expect(result.status).toBe(200);
    expect(result.body.pipeline_status).toBe('CANONICAL_RESOLVED');
    expect(providerPolicy.recordRuntimeCertification).toHaveBeenCalled();
    providerPolicy.recordRuntimeCertification.mockRestore();
  });

  // ── ING-2 : seuil fichier malade (ING-I4) ────────────────────────────────

  test('fichier malade (>30% invalides, défaut) → import refusé en bloc, aucune écriture DB', async () => {
    const dispatch = jest.fn().mockResolvedValue({
      products: [{ product_name: 'Bon' }],
      invalid: [
        { errors: ['devise absente — colonne currency requise'] },
        { errors: ['devise absente — colonne currency requise'] },
        { errors: ['purchase_price non numérique : "abc"'] },
      ],
      unmapped_columns: ['couleur'],
    });
    db.query.mockImplementation(() => Promise.resolve({ rows: [] }));

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'csv' }, 1, dispatch);

    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/fichier malade/);
    expect(result.body.total).toBe(4);
    expect(result.body.accepted).toBe(1);
    expect(result.body.rejected).toBe(3);
    expect(result.body.reject_reasons).toEqual({
      'devise absente — colonne currency requise': 2,
      'purchase_price non numérique : "abc"': 1,
    });
    expect(result.body.unmapped_columns).toEqual(['couleur']);
    // Fichier malade → refus AVANT toute écriture (pas d'INSERT import)
    expect(db.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO supplier_catalog_imports'), expect.anything());
  });

  test('source API : les invalides sont quarantainés même au-dessus du seuil et les valides continuent', async () => {
    const product = makeV2Product({
      supplier_name: 'CJdropshipping',
      supplier_product_id: 'api-good-1',
      product_name: 'Produit valide',
    });
    const dispatch = jest.fn().mockResolvedValue({
      products: [product],
      invalid: [
        { errors: ['media absent'] },
        { errors: ['prix invalide'] },
        { errors: ['stock invalide'] },
      ],
      unmapped_columns: [],
    });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-api-quarantine' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-api-good-1', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    shadow.recordCatalogImportObservationsShadow.mockResolvedValue({
      status: 'recorded',
      capture_id: 'capture-api-quarantine',
      resolution: { status: 'resolved', review_required: 0, deferred_parent: 0 },
    });

    const result = await importCatalog({
      supplier_name: 'CJdropshipping',
      source_type: 'api',
      supplier_id: 'cj',
    }, 1, dispatch);

    expect(result.status).toBe(200);
    expect(result.body.accepted).toBe(1);
    expect(result.body.rejected).toBe(3);
    expect(result.body.pipeline_status).toBe('PARTIAL_BLOCKED');
    expect(result.body.source_certification).toMatchObject({
      input_total: 4,
      certified: 1,
      rejected: 3,
      unaccounted: 0,
      balanced: true,
    });
    expect(result.body.reject_reasons).toEqual({
      'media absent': 1,
      'prix invalide': 1,
      'stock invalide': 1,
    });
  });

  test('exclusion absolue est une issue rejetée explicite et équilibrée', async () => {
    jest.clearAllMocks();
    const product = makeV2Product({
      supplier_product_id: 'excluded-1',
      product_name: 'Produit interdit',
    });
    const dispatch = jest.fn().mockResolvedValue({ products: [product], invalid: [] });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-excluded' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-excluded', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    eligibility.checkEligibility.mockReturnValue({
      layer: 'absolute',
      label: 'Produit interdit',
      match: { type: 'keyword', value: 'forbidden' },
      legal_note: 'Blocage test',
    });

    const result = await importCatalog(
      { supplier_name: 'Acme', source_type: 'manual' },
      'user-1',
      dispatch
    );

    expect(scanner.scanCandidate).not.toHaveBeenCalled();
    expect(result.body.pipeline_status).toBe('CATALOG_IMPORT_RECORDED');
    expect(result.body.source_certification).toMatchObject({
      ready_for_refinery: 0,
      deferred: 0,
      rejected: 1,
      unaccounted: 0,
      balanced: true,
    });
  });

  test('20 prix USD sans taux FX deviennent 20 candidats différés, et non 20 rejets', async () => {
    jest.clearAllMocks();
    const products = Array.from({ length: 20 }, (_, index) => makeV2Product({
      supplier_product_id: `sku-fx-${index + 1}`,
      product_name: `Produit fournisseur ${index + 1}`,
      currency: 'USD',
      purchase_price: 12,
    }));
    const dispatch = jest.fn().mockResolvedValue({ products, invalid: [] });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-fx' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-fx', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized({
      purchase_price_kmf: null,
      fx_pending: { code: 'fx_rate_unavailable', currency: 'USD' },
    }));
    eligibility.checkEligibility.mockReturnValue({ layer: null, eligible: true });
    scanner.scanCandidate.mockResolvedValue(makeScan({
      sourcing_decision: 'WATCH',
      scan_result: { fx_gate: { status: 'AWAITING_APPROVED_RATE' } },
      reason: 'Taux EUR/USD en attente',
    }));
    shadow.recordCatalogImportObservationsShadow.mockResolvedValue({
      status: 'recorded', source_id: 'api:aliexpress', capture_id: 'capture-fx',
      resolution: { status: 'resolved', review_required: 0, deferred_parent: 0 },
    });

    const result = await importCatalog({
      supplier_name: 'AliExpress', source_type: 'api', supplier_id: 'aliexpress',
    }, 'user-1', dispatch);

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      created: 20, accepted: 20, rejected: 0, fx_pending: 20,
      pipeline_status: 'PARTIAL_BLOCKED',
      errors: [],
    });
    expect(result.body.source_certification).toMatchObject({
      input_total: 20, deferred: 20, fx_pending: 20,
      rejected: 0, unaccounted: 0, balanced: true,
    });
    expect(scanner.scanCandidate).toHaveBeenCalledTimes(20);
  });

  test('WATCH est une issue DEFERRED explicite, comptée mais non certifiée', async () => {
    jest.clearAllMocks();
    const product = makeV2Product({
      supplier_product_id: 'watch-1',
      product_name: 'Produit à surveiller',
    });
    const dispatch = jest.fn().mockResolvedValue({ products: [product], invalid: [] });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-watch' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-watch', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    eligibility.checkEligibility.mockReturnValue({ layer: null, eligible: true });
    scanner.scanCandidate.mockResolvedValue(makeScan({
      sourcing_decision: 'WATCH',
      recommended_action: 'Attendre',
    }));

    const result = await importCatalog(
      { supplier_name: 'Acme', source_type: 'manual' },
      'user-1',
      dispatch
    );

    expect(result.body.pipeline_status).toBe('CATALOG_IMPORT_RECORDED');
    expect(result.body.source_certification).toMatchObject({
      ready_for_refinery: 0,
      deferred: 1,
      certified: 0,
      other_terminal: 1,
      unaccounted: 0,
      balanced: true,
    });
  });

  test('sous le seuil (< 30% invalides) → import continue normalement', async () => {
    const product = { supplier_product_id: 'sku-1', product_name: 'Savon' };
    const dispatch = jest.fn().mockResolvedValue({
      products: [product],
      invalid: [],
      unmapped_columns: [],
    });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-1' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-1', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 1, dispatch);
    expect(result.status).toBe(200);
  });

  test('réponse finale enrichie : accepted/rejected/reject_reasons/unmapped_columns (ligne de synthèse fondateur)', async () => {
    const product = makeV2Product({ supplier_product_id: 'sku-1', product_name: 'Savon' });
    const dispatch = jest.fn().mockResolvedValue({
      products: [product],
      invalid: [{ errors: ['devise absente'] }],
      unmapped_columns: ['couleur_preferee'],
    });
    // Seuil forcé haut pour ne pas déclencher le refus en bloc et observer
    // la synthèse finale de la réponse 200.
    db.query.mockImplementation((sql) => {
      if (sql.includes('SELECT key, value FROM business_rules')) {
        return Promise.resolve({ rows: [{ key: 'CATALOG_IMPORT_MAX_INVALID_PCT', value: { value: 90 } }] });
      }
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-9' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-9', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'csv' }, 1, dispatch);

    expect(result.status).toBe(200);
    expect(result.body.accepted).toBe(1);
    expect(result.body.rejected).toBe(1);
    expect(result.body.reject_reasons).toEqual({ 'devise absente': 1 });
    expect(result.body.unmapped_columns).toEqual(['couleur_preferee']);
    expect(result.body.source_certification).toMatchObject({
      input_total: 2,
      certified: 1,
      rejected: 1,
      unaccounted: 0,
      balanced: true,
    });
  });

  // ── DSC-E1 : upsert idempotent ──────────────────────────────────────────

  test('crée un import puis un candidat (was_updated=false)', async () => {
    const product = { supplier_product_id: 'sku-1', product_name: 'Savon' };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-1' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-1', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(result.status).toBe(200);
    expect(result.body.import_id).toBe('import-1');
    expect(result.body.created).toBe(1);
    expect(result.body.updated).toBe(0);
    expect(result.body.errors).toEqual([]);
  });

  test('ré-import idempotent : was_updated=true incrémente updated, pas created', async () => {
    const product = { supplier_product_id: 'sku-1', product_name: 'Savon' };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-2' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-1', data_sources: {}, was_updated: true }] });
      }
      // INSERT INTO sourcing_candidate_events (journalisation DSC-E2)
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(result.body.created).toBe(0);
    expect(result.body.updated).toBe(1);
  });

  // ── ING-5 (verrou 4, doctrine ING-I3) : le brut ne se perd jamais ────────

  test('persiste product.raw_payload dans l\'INSERT sourcing_candidates', async () => {
    const product = {
      supplier_product_id: 'sku-1',
      product_name: 'Savon',
      raw_payload: { product_name: 'Savon', hazmat_class: 'none', prix: '5000' },
    };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    let insertParams;
    db.query.mockImplementation((sql, params) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-7' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        insertParams = params;
        return Promise.resolve({ rows: [{ id: 'cand-1', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(insertParams).toContain(JSON.stringify(product.raw_payload));
  });

  test('raw_payload absent du produit → NULL, pas d\'exception', async () => {
    const product = { supplier_product_id: 'sku-2', product_name: 'Sans brut' };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    let insertParams;
    db.query.mockImplementation((sql, params) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-8' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        insertParams = params;
        return Promise.resolve({ rows: [{ id: 'cand-2', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(result.status).toBe(200);
    expect(insertParams).toContain(null);
  });

  // ── DSC-E2 : verrou champs manuels ──────────────────────────────────────

  test('journalise les champs verrouillés "manual" lors d\'un ré-import', async () => {
    const product = { supplier_product_id: 'sku-1', product_name: 'Savon' };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    const eventInserts = [];
    db.query.mockImplementation((sql, params) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-3' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({
          rows: [{ id: 'cand-1', data_sources: { purchase_price: 'manual' }, was_updated: true }],
        });
      }
      if (sql.includes('INSERT INTO sourcing_candidate_events')) {
        eventInserts.push(params);
        return Promise.resolve({ rows: [] });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(eventInserts).toHaveLength(1);
    const [, changesJson, notes] = eventInserts[0];
    expect(JSON.parse(changesJson).locked_manual_fields).toEqual(['purchase_price']);
    expect(notes).toMatch(/purchase_price/);
  });

  // ── Résilience par-produit ───────────────────────────────────────────────

  test('une erreur sur un produit n\'interrompt pas le batch', async () => {
    const products = [
      makeV2Product({ supplier_product_id: 'sku-ok', product_name: 'OK' }),
      makeV2Product({ supplier_product_id: 'sku-bad', product_name: 'BAD' }),
    ];
    const dispatch = jest.fn().mockResolvedValue({ products });

    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-4' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-ok', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockImplementation((product) => {
      if (product.supplier_product_id === 'sku-bad') {
        return Promise.reject(new Error('normalisation impossible'));
      }
      return Promise.resolve(makeNormalized());
    });
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(result.body.created).toBe(1);
    expect(result.body.errors).toEqual([{ product_name: 'BAD', error: 'normalisation impossible' }]);
    expect(result.body.pipeline_status).toBe('CATALOG_IMPORT_RECORDED');
    expect(result.body.source_certification).toMatchObject({
      input_total: 2,
      certified: 1,
      unaccounted: 1,
      balanced: false,
    });
  });

  // ── DSC-E3 : archivage full-snapshot ─────────────────────────────────────

  test('is_full_snapshot=true archive les candidats absents du lot', async () => {
    const product = { supplier_product_id: 'sku-present', product_name: 'Présent' };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-5' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates') && sql.includes('ON CONFLICT')) {
        return Promise.resolve({ rows: [{ id: 'cand-present', data_sources: {}, was_updated: false }] });
      }
      if (sql.startsWith('\n      UPDATE sourcing_candidates') || sql.includes('UPDATE sourcing_candidates')) {
        return Promise.resolve({
          rows: [{ id: 'cand-absent', supplier_product_id: 'sku-absent', state: 'scanned' }],
        });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog(
      { supplier_name: 'Acme', source_type: 'manual', is_full_snapshot: true },
      'user-1',
      dispatch
    );

    expect(result.body.archived).toBe(1);
  });

  test('is_full_snapshot absent ou false : pas d\'archivage', async () => {
    const product = { supplier_product_id: 'sku-1', product_name: 'Savon' };
    const dispatch = jest.fn().mockResolvedValue({ products: [product] });

    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) {
        return Promise.resolve({ rows: [{ id: 'import-6' }] });
      }
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        return Promise.resolve({ rows: [{ id: 'cand-1', data_sources: {}, was_updated: false }] });
      }
      return Promise.resolve({ rows: [] });
    });

    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());

    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'user-1', dispatch);

    expect(result.body.archived).toBe(0);
    // Aucun UPDATE sourcing_candidates ne doit avoir été appelé
    const updateCalls = db.query.mock.calls.filter(([sql]) => sql.includes('UPDATE sourcing_candidates'));
    expect(updateCalls).toHaveLength(0);
  });
});

describe('importCatalog — événements par produit (télémétrie best-effort)', () => {
  const products = [
    { supplier_product_id: 'sku-1', product_name: 'Savon' },
    { supplier_product_id: 'sku-2', product_name: 'Crème' },
  ];

  function wire({ wasUpdated = false, upsertFails = false } = {}) {
    jest.spyOn(importRuns, 'startRun').mockResolvedValue({ id: 'run-1', run_ref: 'KIR-000001' });
    for (const fn of ['markStage', 'attachImport', 'failRun', 'completeRun', 'recordIntake', 'finishRun']) {
      if (typeof importRuns[fn] === 'function') jest.spyOn(importRuns, fn).mockResolvedValue(null);
    }
    const start = jest.spyOn(itemEvents, 'startItem').mockImplementation(async (_run, { seq }) => ({ id: `ev-${seq}` }));
    const finish = jest.spyOn(itemEvents, 'finishItem').mockResolvedValue({ id: 'x' });
    db.query.mockImplementation((sql) => {
      if (sql.includes('INSERT INTO supplier_catalog_imports')) return Promise.resolve({ rows: [{ id: 'import-ev' }] });
      if (sql.includes('INSERT INTO sourcing_candidates')) {
        if (upsertFails) return Promise.reject(new Error('upsert boom'));
        return Promise.resolve({ rows: [{ id: 'cand-ev', data_sources: {}, was_updated: wasUpdated }] });
      }
      return Promise.resolve({ rows: [] });
    });
    scanner.normalizeCandidate.mockResolvedValue(makeNormalized());
    scanner.scanCandidate.mockResolvedValue(makeScan());
    eligibility.checkEligibility.mockReturnValue(null);
    return { start, finish };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    pricingEngine.loadGlobalConfig.mockResolvedValue(CONFIG);
    centralHubSupplier.resolveCatalogSupplier.mockReset();
    centralHubSupplier.resolveCatalogSupplier.mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111', name: 'Acme', platform: 'local',
      owner_scope: null, system_key: null, auto_order: false,
      is_active: true, deleted_at: null,
    });
    require('../../utils/rules').invalidateCache();
  });
  afterEach(() => jest.restoreAllMocks());

  test('ouvre puis ferme un événement par produit avec le lien candidat et « created »', async () => {
    const { start, finish } = wire();
    const dispatch = jest.fn().mockResolvedValue({ products });
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'u1', dispatch);
    expect(result.status).toBe(200);
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls.map(([, arg]) => arg.seq)).toEqual([1, 2]);
    expect(finish).toHaveBeenCalledTimes(2);
    expect(finish.mock.calls[0][0]).toBe('ev-1');
    expect(finish.mock.calls[0][1]).toMatchObject({ candidateId: 'cand-ev', changeKind: 'created' });
  });

  test('un produit déjà connu est marqué « updated »', async () => {
    const { finish } = wire({ wasUpdated: true });
    const dispatch = jest.fn().mockResolvedValue({ products: [products[0]] });
    await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'u1', dispatch);
    expect(finish.mock.calls[0][1].changeKind).toBe('updated');
  });

  test('un produit en erreur ferme quand même son événement, sans candidat ni nature', async () => {
    const { finish } = wire({ upsertFails: true });
    const dispatch = jest.fn().mockResolvedValue({ products: [products[0]] });
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'u1', dispatch);
    expect(result.body.errors).toHaveLength(1);
    expect(finish.mock.calls[0][1]).toEqual({ outcome: 'error', candidateId: null, changeKind: null });
  });

  test('une exclusion absolue est tracée « auto_rejected »', async () => {
    const { finish } = wire();
    eligibility.checkEligibility.mockReturnValue({ layer: 'absolute', label: 'Interdit', match: { type: 'keyword', value: 'x' } });
    const dispatch = jest.fn().mockResolvedValue({ products: [products[0]] });
    await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'u1', dispatch);
    expect(finish.mock.calls[0][1].outcome).toBe('auto_rejected');
  });

  test('une panne de la télémétrie ne fait jamais échouer l’import', async () => {
    const { start } = wire();
    start.mockRejectedValue(new Error('table absente'));
    const dispatch = jest.fn().mockResolvedValue({ products });
    const result = await importCatalog({ supplier_name: 'Acme', source_type: 'manual' }, 'u1', dispatch);
    expect(result.status).toBe(200);
    expect(result.body.created).toBe(2);
  });
});


describe('Intake — agrégation et preuves d’exclusion', () => {
  const {
    aggregateReasons,
    eligibilityMatchLabel,
    eligibilityReason,
    automaticRejectedReason,
  } = require('../../services/suppliers/catalog-import-orchestrator');

  test('rejets invalides : couvre erreur unique, liste, objet sans motif et liste vide', () => {
    expect(aggregateReasons(null)).toEqual({});
    expect(aggregateReasons([
      { errors: ['media absent', 'price invalid'] },
      { error: 'media absent' },
      {},
    ])).toEqual({
      'media absent': 2,
      'price invalid': 1,
      'raison inconnue': 1,
    });
  });

  test('la décision douanière décrit la preuve, ou conserve un verdict sans match', () => {
    expect(eligibilityReason(null)).toBeNull();
    expect(eligibilityMatchLabel({})).toBeNull();
    expect(eligibilityMatchLabel({ match: { type: 'category', value: null } })).toBeNull();
    expect(eligibilityReason({ label: 'Restriction vérifiée', legal_note: 'Article local' }))
      .toBe('Restriction vérifiée — Article local');
    expect(eligibilityReason({
      label: 'Interdit', match: { type: 'keyword', value: 'battery' },
      legal_note: 'Référence douanière',
    })).toBe('Interdit — keyword="battery" — Référence douanière');
    expect(automaticRejectedReason({ label: 'Interdit', match: { type: 'keyword', value: 'battery' } }))
      .toBe('[auto-exclusion] Interdit [keyword="battery"]');
    expect(automaticRejectedReason({ label: 'Interdit' })).toBe('[auto-exclusion] Interdit');
    expect(automaticRejectedReason(null)).toBe('[auto-exclusion] Exclusion');
  });
});
