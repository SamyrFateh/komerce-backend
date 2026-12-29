'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const catalog = require('../../services/market-delegation-catalog-service');

function executor() {
  return { query: jest.fn() };
}

function mockAuthz(db, { marketId = 'mkt-cm', marketCode = 'CM', assignmentId = 'a-cm', membershipId = 'm1', capabilities = ['catalog.expose'] } = {}) {
  db.query
    .mockResolvedValueOnce({ rows: [{ market_id: marketId, market_code: marketCode, market_name: 'Cameroun', currency: 'XAF', assignment_id: assignmentId, assignment_status: 'ACTIVE' }] })
    .mockResolvedValueOnce({ rows: [{ id: membershipId, assignment_id: assignmentId, user_id: 'u1', status: 'ACTIVE' }] })
    .mockResolvedValueOnce({ rows: capabilities.map(capability => ({ capability })) })
    .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
}

describe('market-delegation catalog service — capabilities et audit', () => {
  test('exposer un produit appelle la frontière catalog avec le marché résolu serveur et audite CATALOG_PRODUCT_EXPOSED', async () => {
    const db = executor();
    mockAuthz(db);
    db.query.mockResolvedValueOnce({ rows: [] }); // getExposure (before) -> DISABLED
    db.query.mockResolvedValueOnce({ rows: [{ id: 'p1' }] }); // productExists
    db.query.mockImplementationOnce(async (sql, params) => {
      expect(sql).toMatch(/INSERT INTO product_market_exposure/);
      expect(params[1]).toBe('mkt-cm'); // market_id résolu serveur
      return { rows: [{ id: 'e1', product_id: 'p1', market_id: 'mkt-cm', commercial_exposure: 'ENABLED' }] };
    });
    db.query.mockImplementationOnce(async (sql, params) => {
      expect(sql).toMatch(/INSERT INTO market_delegation_audit/);
      expect(params[4]).toBe('CATALOG_PRODUCT_EXPOSED');
      return { rows: [] };
    });

    const result = await catalog.setExposure(db, {
      marketCode: 'CM', actorUserId: 'u1', productId: 'p1', exposure: 'ENABLED',
    });
    expect(result.commercial_exposure).toBe('ENABLED');
  });

  test('masquer un produit audite CATALOG_PRODUCT_HIDDEN', async () => {
    const db = executor();
    mockAuthz(db);
    db.query.mockResolvedValueOnce({ rows: [{ commercial_exposure: 'ENABLED' }] });
    db.query.mockResolvedValueOnce({ rows: [{ id: 'p1' }] });
    db.query.mockResolvedValueOnce({ rows: [{ id: 'e1', product_id: 'p1', market_id: 'mkt-cm', commercial_exposure: 'DISABLED' }] });
    db.query.mockImplementationOnce(async (sql, params) => {
      expect(params[4]).toBe('CATALOG_PRODUCT_HIDDEN');
      return { rows: [] };
    });

    const result = await catalog.setExposure(db, {
      marketCode: 'CM', actorUserId: 'u1', productId: 'p1', exposure: 'DISABLED',
    });
    expect(result.commercial_exposure).toBe('DISABLED');
  });

  test('valider pour le marché publie via l’autorité catalog puis active uniquement l’exposition du marché', async () => {
    const catalogApproval = require('../../services/catalog-approval');
    const approveSpy = jest.spyOn(catalogApproval, 'approveProduct')
      .mockResolvedValue({ status: 200, body: { id: 'p1', is_active: true, lifecycle_status: 'active' } });

    const db = executor();
    mockAuthz(db);
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'p1', product_ref: 'KPR-1', lifecycle_status: 'candidate', is_active: false, content_source: 'manual', needs_review: false }],
    });
    db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }); // market ownership
    db.query.mockResolvedValueOnce({ rows: [{ sourced: false }] }); // manual candidate
    db.query.mockResolvedValueOnce({ rows: [] }); // advisory lock
    db.query.mockResolvedValueOnce({ rows: [] }); // getExposure before
    db.query.mockResolvedValueOnce({ rows: [{ id: 'p1' }] }); // productExists
    db.query.mockResolvedValueOnce({
      rows: [{
        id: 'e1',
        product_id: 'p1',
        market_id: 'mkt-cm',
        commercial_exposure: 'ENABLED',
      }],
    });
    db.query.mockImplementationOnce(async (sql, params) => {
      expect(sql).toMatch(/INSERT INTO market_delegation_audit/);
      expect(params[4]).toBe('CATALOG_PRODUCT_VALIDATED_FOR_MARKET');
      return { rows: [] };
    });

    const result = await catalog.validateForMarket(db, {
      marketCode: 'CM',
      actorUserId: 'u1',
      productId: 'p1',
    });

    expect(approveSpy).toHaveBeenCalledWith(db, 'p1', { id: 'u1', role: null }, { marketActor: { actorUserId: 'u1', actorRole: null, marketCode: 'CM' } });
    expect(result).toMatchObject({
      product_ref: 'KPR-1',
      commercial_exposure: 'ENABLED',
      global_publication_triggered: true,
    });
    approveSpy.mockRestore();
  });

  test('capability absente → 403, aucune écriture tentée', async () => {
    const db = executor();
    mockAuthz(db, { capabilities: [] });

    await expect(catalog.setExposure(db, {
      marketCode: 'CM', actorUserId: 'u1', productId: 'p1', exposure: 'ENABLED',
    })).rejects.toMatchObject({ code: 'MARKET_CAPABILITY_REQUIRED', status: 403 });

    expect(db.query).toHaveBeenCalledTimes(3);
  });

  test('produit introuvable renvoie 404 avec le code CATALOG_PRODUCT_NOT_FOUND', async () => {
    const db = executor();
    mockAuthz(db);
    db.query.mockResolvedValueOnce({ rows: [] }); // getExposure (before)
    db.query.mockResolvedValueOnce({ rows: [] }); // productExists -> false

    await expect(catalog.setExposure(db, {
      marketCode: 'CM', actorUserId: 'u1', productId: 'ghost', exposure: 'ENABLED',
    })).rejects.toMatchObject({ code: 'CATALOG_PRODUCT_NOT_FOUND', status: 404 });
  });

  test('exposition invalide renvoie 400 avec le code CATALOG_EXPOSURE_INVALID', async () => {
    const db = executor();
    mockAuthz(db);
    db.query.mockResolvedValueOnce({ rows: [] }); // getExposure (before)

    await expect(catalog.setExposure(db, {
      marketCode: 'CM', actorUserId: 'u1', productId: 'p1', exposure: 'MAYBE',
    })).rejects.toMatchObject({ code: 'CATALOG_EXPOSURE_INVALID', status: 400 });
  });

  test('le catalogue global (products) n’est jamais modifié par cette couche', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'market-delegation-catalog-service.js'), 'utf8');
    expect(source).not.toMatch(/UPDATE products/i);
    expect(source).not.toMatch(/users\.role/);
  });
});

describe('market-delegation catalog service — résumé pays', () => {
  test('résume exposition, décisions explicites et relectures sans inventer de seuil', () => {
    const rows = [
      { product_id: 'p1', commercial_exposure: 'ENABLED', decision_recorded: true, needs_review: false },
      { product_id: 'p2', commercial_exposure: 'ENABLED', decision_recorded: true, needs_review: true },
      { product_id: 'p3', commercial_exposure: 'DISABLED', decision_recorded: true, needs_review: false },
      { product_id: 'p4', commercial_exposure: 'DISABLED', decision_recorded: false, needs_review: false },
    ];

    expect(catalog.summarizeExposure(rows)).toEqual({
      catalog_products: 4,
      exposed_products: 2,
      hidden_products: 2,
      undecided_products: 1,
      decided_products: 3,
      explicit_hidden_products: 1,
      exposed_needs_review: 1,
      exposure_pct: 50,
    });
  });

  test('catalogue vide garde le taux inconnu au lieu de fabriquer 0 %', () => {
    expect(catalog.summarizeExposure([])).toEqual({
      catalog_products: 0,
      exposed_products: 0,
      hidden_products: 0,
      undecided_products: 0,
      decided_products: 0,
      explicit_hidden_products: 0,
      exposed_needs_review: 0,
      exposure_pct: null,
    });
  });
});


describe('Catalogue pays — Admin central (portée strictement catalog)', () => {
  const assignment = {market_id:'mkt-cm',market_code:'CM',market_name:'Cameroun',currency:'XAF',assignment_id:'a-cm',assignment_status:'ACTIVE'};
  test('Admin réellement présent en base lit le marché sans membership déléguée', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({rows:[{role:'admin'}]});
    db.query.mockResolvedValueOnce({rows:[assignment]});
    const auth = await catalog.resolveCatalogAuthorization(db, {
      userId:'u1',actorRole:'admin',marketCode:'CM',requiredCapability:'catalog.read',
    });
    expect(auth).toMatchObject({
      market_id:'mkt-cm',central_authority:true,membership_id:null,
      capabilities:expect.arrayContaining(['catalog.read','catalog.expose','pricing.decide','pricing.activate']),
    });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('FROM users'), ['u1']);
  });

  test('Un rôle prétendu Admin mais absent de la base reste soumis à la délégation', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({rows:[{role:'client'}]});
    db.query.mockResolvedValueOnce({rows:[assignment]});
    db.query.mockResolvedValueOnce({rows:[]});
    await expect(catalog.resolveCatalogAuthorization(db, {
      userId:'u1',actorRole:'admin',marketCode:'CM',requiredCapability:'catalog.expose',
    })).rejects.toMatchObject({code:'MARKET_MEMBERSHIP_REQUIRED'});
  });
});

test('le service délégué transmet la pagination au lecteur canonique des entrants', async () => {
 const db=executor();
 db.query.mockResolvedValueOnce({rows:[]});
 const result=await catalog.listReviewQueue(db,{marketId:'mkt-cm',limit:10,offset:20,search:'robe'});
 expect(result.pagination).toMatchObject({offset:20,limit:10,total:0});
 expect(db.query.mock.calls[0][1]).toEqual(['mkt-cm']);
});
