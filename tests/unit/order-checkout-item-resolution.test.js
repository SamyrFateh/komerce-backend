'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

jest.mock('../../services/product-sku-service', () => ({
  resolveActiveSku: jest.fn(),
  canonicalizeVariantCombo: jest.fn(v => v),
}));
jest.mock('../../services/product-sellable-service', () => ({
  computeSellablePricing: jest.fn(() => ({ effective_unit_price_kmf: 1000 })),
}));

const { resolveCheckoutItems } = require('../../services/order-checkout-item-resolution');

describe('order-checkout-item-resolution', () => {
  test('refuse une ligne sans product_id canonique', async () => {
    const client = { query: jest.fn().mockResolvedValueOnce({ rows: [] }) };
    const result = await resolveCheckoutItems({
      client,
      items: [{ quantity: 1 }],
      maxQty: 10,
      fretPerKg: 0,
      aedKmf: 0,
      customsPct: 0,
      pickupCodeRecipient: 'buyer',
      userId: 'u1',
    });
    expect(result).toEqual({ ok: false, status: 400, body: { error: 'product_id invalide' } });
  });

  test('panier ancien : gel qualité refuse la commande avec statut 409 sans aucune écriture', async () => {
    const client={query:jest.fn().mockResolvedValueOnce({rows:[{
      id:'p1',name:'Produit suspect',is_active:true,is_available:true,
      catalog_quality_frozen:true,inventory_model:'LEGACY_VARIANTS',stock:99,
    }]})};
    const result=await resolveCheckoutItems({
      client,items:[{product_id:'p1',quantity:1}],maxQty:10,
      fretPerKg:0,aedKmf:0,customsPct:0,
      pickupCodeRecipient:'buyer',userId:'u1'
    });
    expect(result).toMatchObject({
      ok:false,status:409,body:{code:'catalog_product_quality_frozen',product_id:'p1'}
    });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  test('refuse une quantité hors borne avant toute écriture', async () => {
    const client = {
      query: jest.fn().mockResolvedValueOnce({ rows: [{
        id: 'p1', name: 'Produit', inventory_model: 'LEGACY_VARIANTS', stock: 20,
        has_variants: false, price_kmf: 1000,
      }] }),
    };
    const result = await resolveCheckoutItems({
      client,
      items: [{ product_id: 'p1', quantity: 99 }],
      maxQty: 10,
      fretPerKg: 0,
      aedKmf: 0,
      customsPct: 0,
      pickupCodeRecipient: 'buyer',
      userId: 'u1',
    });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/Quantité invalide/);
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});

describe('order-checkout-item-resolution — total demandé par SKU exact', () => {
  const { resolveActiveSku } = require('../../services/product-sku-service');
  const product = {
    id: 'p1', name: 'Produit SKU', inventory_model: 'SKU',
    stock: 999, price_kmf: 1000, has_variants: false,
  };
  function args(items, stock) {
    resolveActiveSku.mockReset().mockResolvedValue({ id: 'sku-1', stock, price_kmf: 1000 });
    const client = { query: jest.fn().mockResolvedValue({ rows: [product] }) };
    return {
      client, items, maxQty: 10, fretPerKg: 0, aedKmf: 0, customsPct: 0,
      pickupCodeRecipient: 'buyer', userId: 'u1',
    };
  }

  test('deux lignes du même SKU 2+2 sont refusées si son stock vaut 3', async () => {
    const input = args([
      { product_id: 'p1', quantity: 2 },
      { product_id: 'p1', quantity: 2 },
    ], 3);
    const result = await resolveCheckoutItems(input);
    expect(result).toMatchObject({
      ok: false, status: 409, body: { available_stock: 3 },
    });
    // No order persistence or stock write: this resolver only reads.
    expect(input.client.query).toHaveBeenCalledTimes(1);
    expect(resolveActiveSku).toHaveBeenCalledTimes(2);
  });

  test('la demande agrégée 2+1 est seulement admissible par stock catalogue 3', async () => {
    const input = args([
      { product_id: 'p1', quantity: 2 },
      { product_id: 'p1', quantity: 1 },
    ], 3);
    const result = await resolveCheckoutItems(input);
    expect(result.ok).toBe(true);
    expect(input.items.map(i => i._resolved_sku_id)).toEqual(['sku-1', 'sku-1']);
    // This test does NOT assert any supplier availability or reservation.
  });

  test('deux SKU différents ne partagent jamais le même compteur', async () => {
    const input = args([
      { product_id: 'p1', quantity: 2 },
      { product_id: 'p1', quantity: 2, variant_combo: { size: 'M' } },
    ], 3);
    resolveActiveSku
      .mockResolvedValueOnce({ id: 'sku-A', stock: 3, price_kmf: 1000 })
      .mockResolvedValueOnce({ id: 'sku-B', stock: 3, price_kmf: 1000 });
    const result = await resolveCheckoutItems(input);
    expect(result.ok).toBe(true);
    expect(input.items.map(i => i._resolved_sku_id)).toEqual(['sku-A', 'sku-B']);
  });
});

describe('order-checkout-item-resolution — estimation de coût et taux AED (autorité FX)', () => {
  const { resolveActiveSku } = require('../../services/product-sku-service');
  const product = {
    id: 'p1', name: 'Produit AED', inventory_model: 'SKU', stock: 999, price_kmf: 1000,
    price_aed: 10, weight_kg: 1, has_variants: false,
  };
  function run(aedKmf) {
    resolveActiveSku.mockReset().mockResolvedValue({ id: 'sku-1', stock: 99, price_kmf: 1000 });
    const client = { query: jest.fn().mockResolvedValue({ rows: [product] }) };
    return resolveCheckoutItems({
      client, items: [{ product_id: 'p1', quantity: 2 }], maxQty: 10, fretPerKg: 65, aedKmf, customsPct: 20,
      pickupCodeRecipient: 'buyer', userId: 'u1',
    });
  }

  test('avec un taux AED approuvé : estimation = achat + fret + douane', async () => {
    const r = await run(134);
    // achat 10×134×2 = 2680 ; fret 1×2×65 = 130 ; douane 2680×20 % = 536
    expect(r.cost_estimated).toBe(3346);
  });

  test('sans taux AED approuvé : estimation inconnue (null), jamais valorisée avec un taux de repli', async () => {
    const r = await run(null);
    expect(r.ok).toBe(true);
    expect(r.cost_estimated).toBeNull();
  });

  test.each([[null], [0]])('sans prix fournisseur (price_aed=%p) : coût inconnu (null), jamais fret seul', async (priceAed) => {
    product.price_aed = priceAed;
    try {
      const r = await run(134);
      expect(r.ok).toBe(true);
      expect(r.cost_estimated).toBeNull();
    } finally { product.price_aed = 10; }
  });
});

describe('M03 — Central Hub manual unit sold on order, without fictitious stock', () => {
  const { resolveActiveSku } = require('../../services/product-sku-service');
  const product = {
    id:'p-hub', name:'Manual Hub item', inventory_model:'SKU', procurement_supplier_id:'s-hub',
    stock:0, price_kmf:15000, weight_kg:0.5, has_variants:false,
    is_active:true, is_available:true,
  };
  const args = (client, items) => ({
    client, items, maxQty:10, fretPerKg:0, aedKmf:0, customsPct:0,
    pickupCodeRecipient:'buyer', userId:'buyer',
  });

  test('eligible source is stamped as procure_on_order and never consumes SKU stock during checkout', async () => {
    resolveActiveSku.mockReset().mockResolvedValue({id:'sku-hub',stock:0,price_kmf:15000});
    const client = {query:jest.fn()
      .mockResolvedValueOnce({rows:[product]})
      .mockResolvedValueOnce({rows:[{eligible:true}]})};
    const items=[{product_id:'p-hub',quantity:2}];
    const result=await resolveCheckoutItems(args(client,items));
    expect(result.ok).toBe(true);
    expect(items[0]._procure_on_order).toBe(true);
    expect(items[0]._resolved_sku_id).toBe('sku-hub');
    expect(client.query).toHaveBeenCalledTimes(2);
  });

  test('stock-zero external or unverified manual SKU remains blocked', async () => {
    resolveActiveSku.mockReset().mockResolvedValue({id:'sku-supplier',stock:0,price_kmf:15000});
    const client = {query:jest.fn()
      .mockResolvedValueOnce({rows:[product]})
      .mockResolvedValueOnce({rows:[{eligible:false}]})};
    const items=[{product_id:'p-hub',quantity:1}];
    const result=await resolveCheckoutItems(args(client,items));
    expect(result).toMatchObject({ok:false,status:409,body:{available_stock:0}});
    expect(items[0]._procure_on_order).toBeUndefined();
  });
});

describe('G6 #5825 — provenance locale résolue côté serveur',()=>{
  const args=(sources,extra={})=>({
    client:{query:jest.fn().mockResolvedValue({rows:[{id:'p1',name:'Local',inventory_model:'LEGACY_VARIANTS',stock:0,price_kmf:1000,has_variants:false}]})},
    items:[{product_id:'p1',quantity:2,...extra}],maxQty:10,fretPerKg:0,aedKmf:0,customsPct:0,
    pickupCodeRecipient:'buyer',userId:'u1',
    resolveFulfillmentSources:async()=>sources
  });
  test('stock local suffisant : stock import nul ne bloque pas',async()=>{
    const input=args({p1:'LOCAL_STOCK'});
    expect(await resolveCheckoutItems(input)).toMatchObject({ok:true});
    expect(input.items[0]._fulfillment_source).toBe('LOCAL_STOCK');
  });
  test('provenance import serveur : un champ client LOCAL_STOCK ne contourne rien',async()=>{
    const input=args({p1:'IMPORT'},{_fulfillment_source:'LOCAL_STOCK'});
    expect(await resolveCheckoutItems(input)).toMatchObject({ok:false,status:409,body:{available_stock:0}});
  });
});
