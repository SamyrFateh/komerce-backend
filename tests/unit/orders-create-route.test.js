'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/orders-create-route.test.js
 *
 * Tests du router routes/orders/create.js (POST /api/orders).
 *
 * Couverture :
 *   ✓ Validations synchrones : items[] obligatoire, payment_mode valide,
 *     module_type valide → rollback + 400
 *   ✓ Résolution relais : relais_id fourni introuvable → 404 ; relais_id
 *     absent → relais par défaut ; RoutingError → status/code propagés
 *   ✓ Recipient : réutilisation si existant, création sinon
 *   ✓ Produits : product_id invalide, produit introuvable, quantité
 *     invalide, stock insuffisant
 *   ✓ Variant combo : ignoré silencieusement si has_variants=false,
 *     type/valeur invalide, variante inconnue, stock variante insuffisant
 *   ✓ Loyalty discount appliqué sur total_kmf
 *   ✓ Wallet : crédit appliqué, debit appelé, wallet_applied_kmf mis à jour
 *   ✓ confirmPaymentCycle : appelé seulement si wallet couvre 100% ;
 *     stockBlocked → rollback 409 ; succès → order rafraîchi
 *   ✓ Cost snapshot : échec non-bloquant (try/catch local)
 *   ✓ share_token : update fire-and-forget sur db (pas client)
 *   ✓ Commit + réponse 201 avec structure attendue
 *   ✓ Erreur DB → rollback + next(err)
 */

const { makeClient: baseMakeClient, expectTransactionRolledBack } = require('../integration/test-harness/mock-db');

// Les fixtures positionnelles portent sur recipient/produit/commande.
// La lecture lifecycle serveur reste simulée explicitement et ne décale pas
// les réponses SQL ; les refus marché sont couverts par les tests dédiés.
function makeClient(responses, { supplierPlatform = 'cj' } = {}) {
  const client = baseMakeClient(responses);
  const baseQuery = client.query;
  client.query = jest.fn((sql, ...args) => {
    if (/SELECT lifecycle_status, code, currency, minor_unit FROM markets/i.test(String(sql))) {
      return Promise.resolve({ rows: [{ lifecycle_status: 'ACTIVE', code: 'KM', currency: 'KMF', minor_unit: 0 }] });
    }
    // La garde reste réelle ; ces fixtures historiques représentent des imports API.
    if (/SELECT ps\.\*, s\.name AS supplier_name/i.test(String(sql))) {
      return Promise.resolve({ rows: [{ supplier_id: 'supplier-real' }] });
    }
    if (/SELECT p\.id AS product_id,p\.procurement_supplier_id/i.test(String(sql))) {
      const [productId, skuId] = args[0];
      return Promise.resolve({ rows: [{ product_id: productId, sku_id: skuId, assigned_platform: supplierPlatform }] });
    }
    return baseQuery(sql, ...args);
  });
  return client;
}

jest.mock('../../db', () => ({ getClient: jest.fn(), query: jest.fn() }));
// FA-22 : la clé est désormais obligatoire ; l'arbitrage PG de la clé est prouvé
// par tests/integration/checkout-idempotency-postgres.test.js (pas de requête
// supplémentaire dans les séquences de mock de ce fichier).
jest.mock('../../services/order-checkout-idempotency', () => ({
  ...jest.requireActual('../../services/order-checkout-idempotency'),
  claimCheckout: jest.fn(async (_c, { key }) => (global.__FA22_CLAIM ? { key, claimed: true, replayed: false } : null)), // pas de claim : les séquences de mock historiques restent valides
  completeCheckout: jest.fn(async () => {}),
}));
// Livrabilité du marché : couverte par order-checkout-delivery-proof.test.js ; neutre ici (mocks de requêtes positionnels).
jest.mock('../../services/market-delivery-proof-service', () => ({ assertMarketDeliverable: jest.fn(() => Promise.resolve({ proven: true })) }));

jest.mock('../../middleware/auth-guest', () => ({
  authenticateOrCreateGuest: (req, _res, next) => {
    req.user = req.user || { id: 'user-1', role: 'client', full_name: 'Ali', phone: '+269111' };
    next();
  },
}));

jest.mock('../../middleware/validate', () => ({
  validate: () => (req, _res, next) => next(),
}));

// O7.3 (provider loyalty) : fusion des deux mocks loyalty-service (getLoyaltyDiscount
// venait auparavant de routes/loyalty.js, désormais du même module que
// handleOrderConfirmed). Voir docs/O7_3_BOUNDARY_ANALYSIS.md.
jest.mock('../../services/loyalty-service', () => ({
  getLoyaltyDiscount: jest.fn(),
  handleOrderConfirmed: jest.fn().mockResolvedValue({ skipped: true }),
}));

jest.mock('../../utils/rules', () => ({
  getRule: jest.fn(),
}));

jest.mock('../../services/order-fx-snapshot', () => ({
  // Autorité unique mockée : total_eur dérivé du même taux fixe que les fixtures (492), snapshot opaque.
  buildOrderFxSnapshot: jest.fn(async ({ totalKmf }) => ({
    snapshot: { version: 1 }, totalEur: Number((totalKmf / 492).toFixed(2)), marketAmount: totalKmf,
  })),
}));
jest.mock('../../utils/rates', () => {
  // getAuthoritativeRates (lot 7) : même source mockée que getRates ; aucun taux de repli côté checkout.
  const getRates = jest.fn();
  return {
    getRates,
    getAuthoritativeRates: (...a) => getRates(...a),
    AuthoritativeRateUnavailableError: class AuthoritativeRateUnavailableError extends Error {},
  };
});

jest.mock('../../services/order-service', () => ({
  getUniqueRef: jest.fn(),
  generateCashCode: jest.fn(),
  generatePickupCode: jest.fn(),
}));

jest.mock('../../services/wallet-service', () => ({
  getBalanceInTx: jest.fn(),
  debit: jest.fn(),
}));

jest.mock('../../services/routing', () => {
  const actual = jest.requireActual('../../services/routing');
  return {
    resolveRoutingFromRelais: jest.fn(),
    RoutingError: actual.RoutingError,
  };
});

jest.mock('../../services/notification-service', () => ({
  notifyOrderCreated: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/customs-classification', () => ({
  resolveFrozenClassification: jest.fn(),
}));

jest.mock('../../services/order-payment-confirmation', () => ({
  confirmPaymentCycle: jest.fn(),
}));

jest.mock('../../services/order-cost-snapshot', () => ({
  lockEstimatedCostsForOrder: jest.fn(),
}));

// handleOrderConfirmed mocké dans le jest.mock('../../services/loyalty-service', ...) plus haut

jest.mock('../../utils/logger', () => ({
  child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

const db = require('../../db');
const { getLoyaltyDiscount } = require('../../services/loyalty-service');
const { getRule } = require('../../utils/rules');
const { getRates } = require('../../utils/rates');
const { getUniqueRef, generateCashCode, generatePickupCode } = require('../../services/order-service');
const walletService = require('../../services/wallet-service');
const { resolveRoutingFromRelais } = require('../../services/routing');
const { notifyOrderCreated } = require('../../services/notification-service');
const { resolveFrozenClassification } = require('../../services/customs-classification');
const { confirmPaymentCycle } = require('../../services/order-payment-confirmation');
const { lockEstimatedCostsForOrder } = require('../../services/order-cost-snapshot');
const { handleOrderConfirmed } = require('../../services/loyalty-service');

const express = require('express');
const request = require('../helpers/supertest-order-key').keyOnly;

let app;

const RELAIS = { id: 'relais-1', name: 'Relais Moroni', address: 'Centre-ville', island_code: 'MORONI', is_active: true };
const PRODUCT = {
  id: 'prod-1', name: 'Robe', price_kmf: 10000, stock: 50, is_active: true,
  weight_kg: 1, price_aed: 0, customs_risk_coeff: 1, category: 'vetements', has_variants: false,
};

function defaultMocks() {
  getRates.mockResolvedValue({ eur_kmf: 492 });
  getRule.mockImplementation((key, fallback) => Promise.resolve(fallback));
  getLoyaltyDiscount.mockResolvedValue({ discountPct: 0, discountLabel: null });
  walletService.getBalanceInTx.mockResolvedValue(0);
  walletService.debit.mockResolvedValue(undefined);
  getUniqueRef.mockResolvedValue('CMD-2026-001');
  generateCashCode.mockReturnValue(null);
  generatePickupCode.mockReturnValue('PICKUP123');
  resolveRoutingFromRelais.mockReturnValue({ destination_island: 'MORONI', routing_mode: 'direct', transit_hub: null });
  resolveFrozenClassification.mockResolvedValue({
    customs_category_key: 'vetements', sh_code: '6101', douane_pct: 20, tva_pct: 0, taxe_add_pct: 0, classification_defaulted: false,
  });
  confirmPaymentCycle.mockResolvedValue({ success: true, noop: false, stockBlocked: false });
  lockEstimatedCostsForOrder.mockResolvedValue(undefined);
  db.query.mockResolvedValue({ rows: [] });
}

function validBody(overrides = {}) {
  return {
    items: [{ product_id: 'prod-1', quantity: 2 }],
    payment_mode: 'cash_relais',
    relais_id: RELAIS.id,
    recipient_name: 'Fatima',
    recipient_phone: '+269222',
    ...overrides,
  };
}

function orderRow(overrides = {}) {
  return {
    id: 'order-1', reference: 'CMD-2026-001', status: 'pending', total_kmf: 20000, total_eur: 40.65,
    payment_mode: 'cash_relais', payment_status: 'pending', cash_ref_code: null, confection_type: 'aucun',
    module_type: null, destination_island: 'MORONI', routing_mode: 'direct', transit_hub: null,
    created_at: '2026-06-01T00:00:00Z', discount_pct: 0, discount_kmf: 0, loyalty_label: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  defaultMocks();

  app = express();
  app.use(express.json());
  jest.isolateModules(() => {
    const router = require('../../routes/orders/create');
    app.use('/api/orders', router);
  });
  app.use((err, req, res, _next) => {
    res.status(500).json({ error: err.message });
  });
});

describe('orders/create — validations synchrones', () => {
  it('400 si items[] manquant ou vide', async () => {
    const client = makeClient([]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody({ items: [] }));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/items/);
    expectTransactionRolledBack(client);
  });

  it('400 si payment_mode invalide', async () => {
    const client = makeClient([]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody({ payment_mode: 'bitcoin' }));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/payment_mode/);
    expectTransactionRolledBack(client);
  });

  it('400 si module_type invalide', async () => {
    const client = makeClient([]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody({ module_type: 'invalide' }));

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/module_type/);
    expectTransactionRolledBack(client);
  });
});

describe('orders/create — résolution relais', () => {
  it('404 si relais_id fourni introuvable', async () => {
    const client = makeClient([{ rows: [] }]); // SELECT relais WHERE id = $1
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody({ relais_id: 'unknown' }));

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Relais introuvable/);
    expectTransactionRolledBack(client);
  });

  it('relais_id absent → 400 relay_required (aucun fallback implicite)', async () => {
    // Lot 3 : le checkout exige un relais explicite, voir
    // services/order-checkout-service.js et
    // tests/unit/order-checkout-service-relay-boundary.test.js. Le service
    // ne sélectionne plus jamais un relais actif par défaut.
    const client = makeClient([]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody({ relais_id: undefined }));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'relais_id obligatoire — le checkout exige un relais explicite',
      code: 'relay_required',
    });
    expectTransactionRolledBack(client);
  });

  it('RoutingError → status/code propagés, rollback', async () => {
    const client = makeClient([{ rows: [RELAIS] }]);
    db.getClient.mockResolvedValue(client);
    const { RoutingError } = require('../../services/routing');
    resolveRoutingFromRelais.mockImplementation(() => {
      throw new RoutingError('île manquante', 'ISLAND_CODE_MISSING');
    });

    const res = await request(app).post('/api/orders').send(validBody({ relais_id: 'relais-1' }));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'île manquante', code: 'ISLAND_CODE_MISSING' });
    expectTransactionRolledBack(client);
  });

  it('erreur non-RoutingError pendant le routing → next(err)', async () => {
    const client = makeClient([{ rows: [RELAIS] }]);
    db.getClient.mockResolvedValue(client);
    resolveRoutingFromRelais.mockImplementation(() => { throw new Error('panne inattendue'); });

    const res = await request(app).post('/api/orders').send(validBody({ relais_id: 'relais-1' }));

    expect(res.status).toBe(500);
    expectTransactionRolledBack(client);
  });
});

describe('orders/create — recipient', () => {
  it('réutilise un recipient existant (pas d\'INSERT)', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-existing' }] }, // recipient trouvé
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(201);
    const insertRecipientCall = client.calls.find(c => /INSERT INTO recipients/.test(c.sql));
    expect(insertRecipientCall).toBeUndefined();
  });
});

describe('orders/create — qualification fournisseur', () => {
  it('refuse une offre manuelle sans identité exacte avant écriture', async () => {
    const client = makeClient([{ rows: [RELAIS] }, { rows: [{ id: 'recip-existing' }] }, { rows: [PRODUCT] }], { supplierPlatform: 'local' });
    db.getClient.mockResolvedValue(client);
    const res = await request(app).post('/api/orders').send(validBody());
    expect(res.status).toBe(409);
    expect(res.body.reason).toBe('MANUAL_SUPPLIER_IDENTITY_REQUIRED');
    expect(client.calls.some(c => /INSERT INTO orders/.test(c.sql))).toBe(false);
    expectTransactionRolledBack(client);
  });
});

describe('orders/create — produits', () => {
  it('400 si product_id invalide (non string)', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 42, quantity: 1 }] })
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/product_id invalide/);
    expectTransactionRolledBack(client);
  });

  it('404 si produit introuvable', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [] }, // aucun produit retourné
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Produit introuvable/);
    expectTransactionRolledBack(client);
  });

  it('400 si quantité hors bornes (max)', async () => {
    getRule.mockImplementation((key, fallback) => Promise.resolve(key === 'MAX_QUANTITY_PER_ITEM' ? 5 : fallback));
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 99 }] })
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Quantité invalide/);
    expectTransactionRolledBack(client);
  });

  it('409 si stock produit insuffisant', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [{ ...PRODUCT, stock: 1 }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 2 }] })
    );

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Stock insuffisant/);
    expect(res.body.available_stock).toBe(1);
    expectTransactionRolledBack(client);
  });
});

describe('orders/create — variant_combo', () => {
  it('ignore silencieusement la combo si le produit n\'a pas de variantes', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] }, // has_variants: false
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { taille: 'M' } }] })
    );

    expect(res.status).toBe(201);
    const variantLookup = client.calls.find(c => /product_variants/.test(c.sql));
    expect(variantLookup).toBeUndefined();
  });

  it('400 si variant_combo a un type/valeur non-string', async () => {
    const productWithVariants = { ...PRODUCT, has_variants: true };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [productWithVariants] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { taille: 42 } }] })
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/variant_combo invalide/);
    expectTransactionRolledBack(client);
  });

  it('400 si la variante est inconnue en DB', async () => {
    const productWithVariants = { ...PRODUCT, has_variants: true };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [productWithVariants] },
      { rows: [] }, // SELECT stock FROM product_variants → rien
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { taille: 'XL' } }] })
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Variante inconnue/);
    expectTransactionRolledBack(client);
  });

  it('409 si stock de la variante insuffisant', async () => {
    const productWithVariants = { ...PRODUCT, has_variants: true };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [productWithVariants] },
      { rows: [{ stock: 0 }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { taille: 'XL' } }] })
    );

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Stock insuffisant/);
    expectTransactionRolledBack(client);
  });
});

describe('orders/create — SKU (Lot 3, inventory_model="SKU")', () => {
  const PRODUCT_SKU = { ...PRODUCT, has_variants: true, inventory_model: 'SKU' };

  it('nominal : résout le SKU actif, l\'insère dans order_items, ne touche jamais product_variants', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 5, price_kmf: 10000 }] }, // resolveActiveSku
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' } }] })
    );

    expect(res.status).toBe(201);
    const skuLookup = client.calls.find(c => /product_skus/.test(c.sql));
    expect(skuLookup).toBeDefined();
    expect(skuLookup.params).toEqual(['prod-1', JSON.stringify({ couleur: 'Noir' })]);

    const variantLookup = client.calls.find(c => /product_variants/.test(c.sql));
    expect(variantLookup).toBeUndefined();

    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain('sku-1');
  });

  // GAP-07 (lot préalable Lot 3) — défaut critique corrigé : le SKU résolu
  // porte un prix spécifique (15000) distinct du prix générique du produit
  // (10000, PRODUCT.price_kmf). Avant correction, total_kmf et
  // order_items.price_kmf utilisaient encore product.price_kmf — ce test
  // aurait échoué sur l'ancien code (total/price = 10000 au lieu de 15000).
  it('GAP-07 : le total de commande et order_items.price_kmf utilisent le prix du SKU, jamais le prix générique produit', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] }, // PRODUCT_SKU.price_kmf === 10000 (prix générique)
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 5, price_kmf: 15000 }] }, // prix SKU spécifique
      { rows: [orderRow({ total_kmf: 15000 })] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' } }] })
    );

    expect(res.status).toBe(201);

    // total_kmf envoyé à l'INSERT INTO orders (7ᵉ paramètre positionnel, $7)
    // = prix SKU (15000) + devis transport inclus (ancien tarif 65, SEA
    // par défaut pour poids 1kg — cf. defaultMocks/getRule ci-dessus).
    const orderInsert = client.calls.find(c => /INSERT INTO orders/.test(c.sql));
    expect(orderInsert.params[6]).toBe(15000); // total_kmf

    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain(15000); // order_items.price_kmf
    expect(itemInsert.params).not.toContain(10000); // jamais le prix générique produit
  });

  // GAP-07 — fallback explicite : SKU sans price_kmf propre (nullable) →
  // le prix générique du produit s'applique, comme documenté §5.
  it('GAP-07 : fallback vers le prix produit quand product_skus.price_kmf est null', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] }, // price_kmf: 10000
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 5, price_kmf: null }] },
      { rows: [orderRow({ total_kmf: 10000 })] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' } }] })
    );

    expect(res.status).toBe(201);
    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain(10000);
  });

  // GAP-07 — politique promo canonique appliquée une seule fois, y compris
  // sur le chemin SKU (promo portée par products, pas par product_skus).
  it('GAP-07 : la promo produit s\'applique une seule fois sur le prix effectif SKU', async () => {
    const promoProductSku = {
      ...PRODUCT_SKU,
      is_promo: true, promo_pct: 10, promo_until: null,
    };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [promoProductSku] },
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 5, price_kmf: 10000 }] },
      { rows: [orderRow({ total_kmf: 9000 })] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' } }] })
    );

    expect(res.status).toBe(201);
    const orderInsert = client.calls.find(c => /INSERT INTO orders/.test(c.sql));
    expect(orderInsert.params[6]).toBe(9000); // 10000*(1-10/100) (transport inclus)
    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain(9000);
  });

  it('409 si aucune combinaison active ne correspond', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
      { rows: [] }, // resolveActiveSku → rien trouvé
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Rose' } }] })
    );

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Combinaison indisponible/);
    expectTransactionRolledBack(client);
  });

  it('409 si le stock du SKU résolu est insuffisant', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 0, price_kmf: 10000 }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' } }] })
    );

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Stock insuffisant/);
    expect(res.body.available_stock).toBe(0);
    expectTransactionRolledBack(client);
  });

  it('400 si variant_combo malformé (avant toute requête product_skus)', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 42 } }] })
    );

    expect(res.status).toBe(400);
    expectTransactionRolledBack(client);
  });

  it('SKU par défaut (sans variant_combo) : lookup avec variant_combo IS NULL', async () => {
    const productSkuNoVariant = { ...PRODUCT, has_variants: false, inventory_model: 'SKU' };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [productSkuNoVariant] },
      { rows: [{ id: 'sku-default', sku: null, stock: 10, price_kmf: 10000 }] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1 }] })
    );

    expect(res.status).toBe(201);
    const skuLookup = client.calls.find(c => /product_skus/.test(c.sql));
    expect(skuLookup.sql).toMatch(/variant_combo IS NULL/);
    expect(skuLookup.params).toEqual(['prod-1']);
  });
});

describe('orders/create — loyalty discount', () => {
  it('applique le discountPct sur total_kmf', async () => {
    getLoyaltyDiscount.mockResolvedValue({ discountPct: 10, discountLabel: 'Fidèle' });
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(201);
    const insertOrderCall = client.calls.find(c => /INSERT INTO orders/.test(c.sql));
    // total brut produits = 10000*2 = 20000 ; + transport §8 (1kg*2*65) = 130
    // => 20130 ; discount 10% = 2013 ; total_kmf final = 18000
    expect(insertOrderCall.params).toContain(18000);
  });
});

describe('orders/create — wallet', () => {
  it('applique le crédit wallet, débite et marque wallet_applied_kmf', async () => {
    walletService.getBalanceInTx.mockResolvedValue(5000);
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] }, // INSERT orders
      { rows: [] }, // INSERT order_status_history
      { rows: [] }, // UPDATE orders SET wallet_applied_kmf
      { rows: [] }, // INSERT order_items
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody({ use_wallet: true }));

    expect(res.status).toBe(201);
    expect(walletService.debit).toHaveBeenCalledWith(client, expect.objectContaining({
      userId: 'user-1',
      amountKmf: 5000,
      reason: 'checkout',
    }));
    expect(res.body.credit_applied_kmf).toBe(5000);
    const updateWalletCall = client.calls.find(c => /wallet_applied_kmf/.test(c.sql));
    expect(updateWalletCall).toBeDefined();
  });

  it('wallet couvre 100% → confirmPaymentCycle appelé et order rafraîchi', async () => {
    // couvre tout le total ; total brut 10000*2 = 20000 + transport (§8)
    // 1kg*2*65 = 130 => 20130
    walletService.getBalanceInTx.mockResolvedValue(20130);
    const refreshedOrder = { ...orderRow(), status: 'ordered', payment_status: 'paid', confirmed_at: '2026-06-01T01:00:00Z' };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] }, // INSERT orders
      { rows: [] }, // INSERT order_status_history
      { rows: [] }, // UPDATE wallet_applied_kmf
      { rows: [] }, // INSERT order_items (PRODUCT.has_variants=false, pas LOCAL_STOCK → pas d'allocateForOrderItem)
      { rows: [] },              // ensureSecretGenerated: SELECT hash/last4 existant
      { rows: [] },              // generateAndStoreSecret: anti-collision SELECT
      { rows: [], rowCount: 1 }, // generateAndStoreSecret: UPDATE orders (secret)
      { rows: [refreshedOrder] }, // SELECT orders refresh post confirmPaymentCycle
    ]);
    db.getClient.mockResolvedValue(client);
    confirmPaymentCycle.mockResolvedValue({ success: true, noop: false, stockBlocked: false });

    const res = await request(app).post('/api/orders').send(validBody({ use_wallet: true }));

    expect(res.status).toBe(201);
    expect(confirmPaymentCycle).toHaveBeenCalledWith(expect.objectContaining({
      orderId: 'order-1',
      source: 'wallet_full_payment',
    }));
    expect(res.body.order.status).toBe('ordered');
    expect(res.body.order.payment_status).toBe('paid');
  });

  it('confirmPaymentCycle stockBlocked → rollback 409', async () => {
    walletService.getBalanceInTx.mockResolvedValue(20130); // couvre tout le total (§8)
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
      { rows: [] },
    ]);
    db.getClient.mockResolvedValue(client);
    confirmPaymentCycle.mockResolvedValue({ success: true, noop: false, stockBlocked: true, insufficientItems: [{ product_id: 'prod-1' }] });

    const res = await request(app).post('/api/orders').send(validBody({ use_wallet: true }));

    expect(res.status).toBe(409);
    expect(res.body.items).toEqual([{ product_id: 'prod-1' }]);
    expectTransactionRolledBack(client);
  });
});

describe('orders/create — cost snapshot non-bloquant', () => {
  it('continue et committe même si lockEstimatedCostsForOrder échoue', async () => {
    lockEstimatedCostsForOrder.mockRejectedValue(new Error('snapshot indisponible'));
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(201);
    expect(client.calls.map(c => c.sql.trim())).toContain('COMMIT');
  });
});

describe('orders/create — share_token (fire-and-forget)', () => {
  it('met à jour cart_shares via db.query (pas via client de transaction)', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);
    db.query.mockResolvedValue({ rows: [] });

    const res = await request(app).post('/api/orders').send(validBody({ share_token: 'share-abc' }));

    expect(res.status).toBe(201);
    await new Promise(process.nextTick);
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE cart_shares'),
      ['order-1', 'share-abc']
    );
  });
});

describe('orders/create — réponse nominale', () => {
  it('201 avec structure attendue et notification envoyée', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({
      id: 'order-1',
      reference: 'CMD-2026-001',
      status: 'pending',
      relais: { id: 'relais-1', name: 'Relais Moroni', address: 'Centre-ville' },
      routing: { destination_island: 'MORONI', routing_mode: 'direct', transit_hub: null },
    });
    await new Promise(process.nextTick);
    expect(notifyOrderCreated).toHaveBeenCalled();
  });
});

describe('orders/create — erreurs DB', () => {
  it('erreur pendant la lecture des produits → rollback + next(err) → 500', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { error: new Error('connexion DB perdue') },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'connexion DB perdue' });
    expectTransactionRolledBack(client);
  });
});

// Mandat §6 — intégrité du claim en commande. La contrainte unique
// order_items_shared_cart_item_id_unique n'arbitre que la concurrence
// (deux acheteurs sur la même ligne) ; ces tests couvrent la validation
// autoritaire ajoutée en amont (produit/SKU/combo/statut/quantité/déjà
// réclamé), qu'elle seule empêche — interdiction explicite §19 "acheter
// le produit B tout en claimant la ligne partagée du produit A".
describe('orders/create — §6 intégrité du claim shared_cart_item_id', () => {
  const SCI_ROW_BASE = {
    id: 'sci-1', shared_cart_id: 'cart-1', organizer_user_id: 'organizer-1',
    product_id: 'prod-1', sku_id: null, variant_combo_snapshot: null,
    quantity: 1, cart_status: 'open', already_claimed: false,
  };

  it('409 shared_cart_item_mismatch si le shared_cart_item_id est introuvable', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [] }, // SELECT sci JOIN sc ... FOR UPDATE OF sci → introuvable
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-ghost' }] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_mismatch' });
    expectTransactionRolledBack(client);
  });

  it('409 shared_cart_closed si la liste n\'est plus open', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [{ ...SCI_ROW_BASE, cart_status: 'closed' }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' }] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_closed' });
    expectTransactionRolledBack(client);
  });

  it('409 shared_cart_item_already_claimed si la ligne est déjà rattachée à une commande', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [{ ...SCI_ROW_BASE, already_claimed: true }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' }] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_already_claimed' });
    expectTransactionRolledBack(client);
  });

  it('409 shared_cart_item_mismatch si product_id commandé ≠ product_id de la ligne de liste', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [{ ...SCI_ROW_BASE, product_id: 'prod-AUTRE' }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' }] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_mismatch' });
    expectTransactionRolledBack(client);
  });

  it('409 shared_cart_item_mismatch si le sku_id commandé ≠ sku_id snapshoté sur la ligne (produit SKU)', async () => {
    const PRODUCT_SKU = { ...PRODUCT, has_variants: true, inventory_model: 'SKU' };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
      { rows: [{ id: 'sku-COMMANDE', sku: 'ROBE-N', stock: 5, price_kmf: 10000 }] }, // resolveActiveSku
      { rows: [{ ...SCI_ROW_BASE, sku_id: 'sku-LISTE', variant_combo_snapshot: { couleur: 'Noir' } }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [
        { product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' }, shared_cart_item_id: 'sci-1' },
      ] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_mismatch' });
    expectTransactionRolledBack(client);
  });

  it('409 shared_cart_item_mismatch si la combinaison commandée ≠ combinaison snapshotée sur la ligne', async () => {
    const PRODUCT_SKU = { ...PRODUCT, has_variants: true, inventory_model: 'SKU' };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 5, price_kmf: 10000 }] },
      { rows: [{ ...SCI_ROW_BASE, sku_id: 'sku-1', variant_combo_snapshot: { couleur: 'Blanc' } }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [
        { product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' }, shared_cart_item_id: 'sci-1' },
      ] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_mismatch' });
    expectTransactionRolledBack(client);
  });

  it('409 shared_cart_item_mismatch si la quantité commandée diffère de la quantité figée', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [{ ...SCI_ROW_BASE, quantity: 1 }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 3, shared_cart_item_id: 'sci-1' }] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_mismatch' });
    expectTransactionRolledBack(client);
  });

  it('409 mixed_checkout_origins_forbidden si une commande mélange panier personnel et liste', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT, { ...PRODUCT, id: 'prod-2' }] },
      { rows: [SCI_ROW_BASE] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [
        { product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' },
        { product_id: 'prod-2', quantity: 1 },
      ] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'mixed_checkout_origins_forbidden' });
    expectTransactionRolledBack(client);
  });

  it('409 mixed_shared_lists_forbidden si les lignes appartiennent à plusieurs listes', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT, { ...PRODUCT, id: 'prod-2' }] },
      { rows: [SCI_ROW_BASE] },
      { rows: [{ ...SCI_ROW_BASE, id: 'sci-2', shared_cart_id: 'cart-2', product_id: 'prod-2' }] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [
        { product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' },
        { product_id: 'prod-2', quantity: 1, shared_cart_item_id: 'sci-2' },
      ] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'mixed_shared_lists_forbidden' });
    expectTransactionRolledBack(client);
  });

  it('400 pickup_code_recipient_invalid si organizer est demandé hors liste', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ pickup_code_recipient: 'organizer' })
    );

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'pickup_code_recipient_invalid' });
    expectTransactionRolledBack(client);
  });

  it('nominal : produit legacy cohérent → order_items.shared_cart_item_id posé, verrou FOR UPDATE OF sci utilisé', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [SCI_ROW_BASE] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' }] })
    );

    expect(res.status).toBe(201);
    const sciLookup = client.calls.find(c => /FROM shared_cart_items/.test(c.sql));
    expect(sciLookup).toBeDefined();
    expect(sciLookup.sql).toMatch(/FOR UPDATE OF sci/);
    expect(sciLookup.params).toEqual(['sci-1']);

    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain('sci-1');
  });

  it('organizer persiste le destinataire vérifié résolu depuis la liste', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [SCI_ROW_BASE] },
      { rows: [orderRow({ pickup_code_recipient: 'organizer' })] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({
        pickup_code_recipient: 'organizer',
        items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' }],
      })
    );

    expect(res.status).toBe(201);
    const orderInsert = client.calls.find(call => /INSERT INTO orders/.test(call.sql));
    expect(orderInsert.sql).toMatch(/pickup_code_recipient_user_id/);
    // Dette préexistante corrigée (confirmée via git stash indépendante de
    // Vague 2 D2) : le commentaire P3 (22-08-2026) documentait .slice(-5,-3)
    // pour [pickup_code_recipient, pickupCodeRecipientUserId], mais market_id
    // a été ajouté APRÈS comme tout dernier paramètre (routes/orders/create.js)
    // sans que ce test soit mis à jour — 6 paramètres finaux réels
    // (pickup_code_recipient, pickupCodeRecipientUserId, display_total_amount,
    // display_currency, display_parity_snapshot, market_id), pas 5.
    // La colonne additionnelle delivery_wave_id ajoute un paramètre terminal : -9/-7.
    expect(orderInsert.params.slice(-9, -7)).toEqual(['organizer', 'organizer-1']);
    expect(res.body.order.pickup_code_recipient).toBe('organizer');
  });

  it('nominal : produit SKU cohérent (sku_id + combo canonique identiques) → commande créée', async () => {
    const PRODUCT_SKU = { ...PRODUCT, has_variants: true, inventory_model: 'SKU' };
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT_SKU] },
      { rows: [{ id: 'sku-1', sku: 'ROBE-N', stock: 5, price_kmf: 10000 }] },
      { rows: [{ ...SCI_ROW_BASE, sku_id: 'sku-1', variant_combo_snapshot: { couleur: 'Noir' } }] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [
        { product_id: 'prod-1', quantity: 1, variant_combo: { couleur: 'Noir' }, shared_cart_item_id: 'sci-1' },
      ] })
    );

    expect(res.status).toBe(201);
    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain('sci-1');
  });

  it('achat hors contexte liste (shared_cart_item_id absent) : aucune requête shared_cart_items, comportement inchangé', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [orderRow()] },
      { rows: [] },
      { rows: [] },
      { rows: [] }, // Vague 2 D2 : allocateForOrderItem (no-op, pas de local_stock)
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(201);
    expect(client.calls.some(c => /FROM shared_cart_items/.test(c.sql))).toBe(false);
    const itemInsert = client.calls.find(c => /INSERT INTO order_items/.test(c.sql));
    expect(itemInsert.params).toContain(null); // shared_cart_item_id NULL
  });

  // Gap identifié à l'audit CLAIM (2026-08) : le check FOR UPDATE (déjà
  // testé ci-dessus, ligne 876) et la contrainte unique en base sont deux
  // filets DISTINCTS ("ceinture et bretelles", cf. commentaire §6 en tête
  // de routes/orders/create.js) — mais seul le premier avait un test.
  // Ce test couvre le second filet isolément : le SELECT ... FOR UPDATE
  // OF sci voit encore la ligne comme libre (already_claimed: false), mais
  // l'INSERT order_items échoue quand même sur la contrainte unique
  // order_items_shared_cart_item_id_unique — le scénario que cette
  // contrainte existe précisément pour couvrir (ex. deux transactions
  // concurrentes ayant chacune passé leur propre verrou FOR UPDATE avant
  // que l'autre ne commite). Sans ce test, une régression qui remplacerait
  // le catch ciblé (err.code === '23505' && err.constraint === '...')
  // par un rollback générique 500 passerait inaperçue.
  it('23505 sur order_items_shared_cart_item_id_unique pendant l\'INSERT → 409 shared_cart_item_already_claimed (filet contrainte unique, indépendant du verrou FOR UPDATE)', async () => {
    const raceError = new Error(
      'duplicate key value violates unique constraint "order_items_shared_cart_item_id_unique"'
    );
    raceError.code = '23505';
    raceError.constraint = 'order_items_shared_cart_item_id_unique';

    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { rows: [SCI_ROW_BASE] }, // FOR UPDATE OF sci voit encore la ligne comme libre
      { rows: [orderRow()] }, // INSERT orders réussit
      { error: raceError }, // INSERT order_items échoue sur la contrainte unique
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(
      validBody({ items: [{ product_id: 'prod-1', quantity: 1, shared_cart_item_id: 'sci-1' }] })
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'shared_cart_item_already_claimed' });
    expectTransactionRolledBack(client);
  });

  it('un code 23505 sur une AUTRE contrainte n\'est pas confondu avec le conflit de claim (propagé en 500)', async () => {
    // Garde-fou de non-régression : le catch vérifie explicitement
    // err.constraint, pas seulement err.code === '23505'. Une violation
    // unique sur une contrainte non liée au claim ne doit jamais être
    // mal-étiquetée "shared_cart_item_already_claimed".
    const otherError = new Error('duplicate key value violates unique constraint "orders_reference_unique"');
    otherError.code = '23505';
    otherError.constraint = 'orders_reference_unique';

    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
      { error: otherError },
    ]);
    db.getClient.mockResolvedValue(client);

    const res = await request(app).post('/api/orders').send(validBody());

    expect(res.status).toBe(500);
    expect(res.body).not.toMatchObject({ code: 'shared_cart_item_already_claimed' });
    expectTransactionRolledBack(client);
  });
});

describe('orders/preview — le total présenté au client est exactement le total enregistré', () => {
  it('POST /preview renvoie items + livraison + total, égal au total_kmf inséré par POST /', async () => {
    const prelude = () => [{ rows: [RELAIS] }, { rows: [{ id: 'recip-1' }] }, { rows: [PRODUCT] }];

    const previewClient = makeClient(prelude());
    db.getClient.mockResolvedValue(previewClient);
    const prev = await request(app).post('/api/orders/preview').send(validBody());
    expect(prev.status).toBe(200);
    expect(prev.body).toMatchObject({ items_total_kmf: 20000, transport_price_kmf: 0, discount_kmf: 0, total_kmf: 20000 });
    expect(previewClient.calls.some(c => /INSERT INTO orders/.test(c.sql))).toBe(false);
    expect(previewClient.calls.some(c => /COMMIT/.test(c.sql))).toBe(false);
    expectTransactionRolledBack(previewClient);

    const createClient = makeClient([...prelude(), { rows: [orderRow()] }, { rows: [] }, { rows: [] }, { rows: [] }]);
    db.getClient.mockResolvedValue(createClient);
    const created = await request(app).post('/api/orders').send(validBody());
    expect(created.status).toBe(201);
    const insert = createClient.calls.find(c => /INSERT INTO orders/.test(c.sql));
    expect(insert.params[6]).toBe(prev.body.total_kmf);
  });
});

describe('L3 — confirmation du prix avant écriture de commande', () => {
  it('409 price_changed si le total serveur diffère du devis accepté, sans INSERT ni COMMIT', async () => {
    const client = makeClient([
      { rows: [RELAIS] },
      { rows: [{ id: 'recip-1' }] },
      { rows: [PRODUCT] },
    ]);
    db.getClient.mockResolvedValue(client);
    const res = await request(app).post('/api/orders')
      .send(validBody({ expected_total_kmf: 19000 }));

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'price_changed', expected_total_kmf: 19000, current_total_kmf: 20000,
    });
    expect(client.calls.some(c => /INSERT INTO orders/.test(c.sql))).toBe(false);
    expect(client.calls.some(c => /^COMMIT/.test(c.sql))).toBe(false);
    expectTransactionRolledBack(client);
  });
});

describe('N02 — article annoncé disponible maintenant', () => {
  it('409 availability_changed s’il part en import, sans INSERT ni COMMIT', async () => {
    const client = makeClient([{ rows: [RELAIS] }, { rows: [{ id: 'recip-1' }] }, { rows: [PRODUCT] }]);
    db.getClient.mockResolvedValue(client);
    const body = validBody();
    const res = await request(app).post('/api/orders')
      .send({ ...body, expected_local_products: [body.items[0].product_id] });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'availability_changed' });
    expect(client.calls.some(c => /INSERT INTO orders/.test(c.sql))).toBe(false);
    expectTransactionRolledBack(client);
  });
});

describe('FA-22 — Idempotency-Key obligatoire à la création', () => {
  it('400 idempotency_key_required sans en-tête, avant toute écriture', async () => {
    db.getClient.mockClear();
    const res = await require('supertest')(app).post('/api/orders').send(validBody());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('idempotency_key_required');
    expect(db.getClient).not.toHaveBeenCalled();
  });

  it('428 price_confirmation_required : clé fournie mais total accepté absent (jamais de création au nouveau prix)', async () => {
    global.__FA22_CLAIM = true;
    const client = makeClient([{ rows: [RELAIS] }, { rows: [{ id: 'recip-1' }] }, { rows: [PRODUCT] }]);
    db.getClient.mockResolvedValue(client);
    const res = await request(app).post('/api/orders').send(validBody());
    delete global.__FA22_CLAIM;
    expect(res.status).toBe(428);
    expect(res.body.code).toBe('price_confirmation_required');
    expect(client.calls.some(c => /INSERT INTO orders/.test(c.sql))).toBe(false);
  });

  it('le service refuse aussi un appel direct sans clé', async () => {
    const { runOrderCheckout } = require('../../services/order-checkout-service');
    await expect(runOrderCheckout({ user: { id: 'u1' }, body: validBody() }))
      .rejects.toMatchObject({ code: 'idempotency_key_required', status: 400 });
  });
});

// M01 consolidation: when the snapshot flag is active, incomplete coverage is fatal.
describe('checkout snapshot opt-in atomic guard — M01',()=>{
  const withFlag=async(value,fn)=>{
    const before=process.env.ORDER_COST_SNAPSHOT_ACTIVE;
    try{process.env.ORDER_COST_SNAPSHOT_ACTIVE=value;return await fn();}
    finally{if(before===undefined)delete process.env.ORDER_COST_SNAPSHOT_ACTIVE;else process.env.ORDER_COST_SNAPSHOT_ACTIVE=before;}
  };
  test('active flag rejects incomplete immutable snapshot',async()=>withFlag('true',async()=>{
    const {lockCostSnapshot}=require('../../services/order-checkout-persistence');
    const client={query:jest.fn().mockResolvedValue({rows:[{item_count:1,complete_count:0}]})};
    await expect(lockCostSnapshot(client,{id:'order-1',reference:'UNIT-M01'})).rejects.toMatchObject({code:'ORDER_COST_SNAPSHOT_INCOMPLETE'});
  }));
  test('active flag accepts complete snapshot',async()=>withFlag('true',async()=>{
    const {lockCostSnapshot}=require('../../services/order-checkout-persistence');
    const client={query:jest.fn().mockResolvedValue({rows:[{item_count:1,complete_count:1}]})};
    await expect(lockCostSnapshot(client,{id:'order-1',reference:'UNIT-M01'})).resolves.toBeUndefined();
  }));
  test('disabled flag preserves existing opt-out behavior',async()=>withFlag('false',async()=>{
    const {lockCostSnapshot}=require('../../services/order-checkout-persistence');
    const client={query:jest.fn()};
    await expect(lockCostSnapshot(client,{id:'order-1',reference:'UNIT-M01'})).resolves.toBeUndefined();
    expect(client.query).not.toHaveBeenCalled();
  }));
});

test.each(['KM-MO01-B7Q4X00','KLEGC6F'])('creation API projects V2 reference only when emitted by checkout: %s',async reference=>{
  const isolated=express();isolated.use(express.json());
  const runOrderCheckout=jest.fn().mockResolvedValue({ok:true,replayed:true,order:orderRow({reference}),creditApplied:0,relais:RELAIS});
  try {
    jest.isolateModules(()=>{
      jest.doMock('../../services/order-checkout-service',()=>({runOrderCheckout}));
      isolated.use('/api/orders',require('../../routes/orders/create'));
    });
    const res=await request(isolated).post('/api/orders').send(validBody());
    expect(res.status).toBe(200);
    expect(res.body.order.reference).toBe(reference);
    if(reference.length===15)expect(res.body.order).toMatchObject({reference_version:2,short_reference:'B7Q4X00'});
    else expect(res.body.order.short_reference).toBeUndefined();
  }finally{jest.dontMock('../../services/order-checkout-service');}
});
