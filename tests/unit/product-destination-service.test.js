/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

jest.mock('../../db', () => ({ query: jest.fn() }));
const service = require('../../services/product-destination-service');

const SKU = '11111111-1111-4111-8111-111111111111';

function executor({ product = { id: 'p1' }, row = null, count = 1 } = {}) {
  return {
    query: jest.fn(async (sql, params) => {
      if (/FROM products/.test(sql)) return { rows: product ? [product] : [] };
      if (/COUNT.*FROM product_skus/s.test(sql)) return { rows: [{ n: count }] };
      if (/FROM product_skus/.test(sql)) return { rows: [{ id: SKU, sku: 'S1', variant_combo: { couleur: 'Noir' } }] };
      if (/INSERT INTO product_destination_eligibility/.test(sql)) {
        return { rows: [{ enabled: params[2], excluded_sku_ids: params[3] }] };
      }
      return { rows: row ? [row] : [] };
    }),
  };
}

describe('product-destination-service — Livraison France', () => {
  test('absence de décision = non autorisé', async () => {
    await expect(service.read('KPR-1', executor())).resolves.toEqual(
      { product_ref: 'KPR-1', destination: 'FR', enabled: false, excluded_sku_ids: [], skus: [{ id: SKU, label: 'Noir' }] });
  });

  test('relit la décision enregistrée', async () => {
    const db = executor({ row: { enabled: true, excluded_sku_ids: [SKU] } });
    await expect(service.read('KPR-1', db)).resolves.toMatchObject({ enabled: true, excluded_sku_ids: [SKU] });
  });

  test('autorise, dédoublonne les exclusions et trace l’auteur', async () => {
    const db = executor();
    await expect(service.decide('KPR-1', { enabled: true, excluded_sku_ids: [SKU, SKU] }, 'admin-1', db))
      .resolves.toMatchObject({ enabled: true, excluded_sku_ids: [SKU] });
    expect(db.query.mock.calls.find(([sql]) => /INSERT/.test(sql))[1]).toEqual(['p1', 'FR', true, [SKU], 'admin-1']);
  });

  test('retire sans variante exclue', async () => {
    await expect(service.decide('KPR-1', { enabled: false }, 'admin-1', executor()))
      .resolves.toMatchObject({ enabled: false, excluded_sku_ids: [] });
  });

  test.each([
    [undefined, 'destination_enabled_required'],
    [{ enabled: 'oui' }, 'destination_enabled_required'],
    [{ enabled: true, excluded_sku_ids: 'x' }, 'destination_excluded_skus_invalid'],
    [{ enabled: true, excluded_sku_ids: ['x'] }, 'destination_excluded_skus_invalid'],
  ])('refuse %p', async (body, code) => {
    const db = executor();
    await expect(service.decide('KPR-1', body, 'admin-1', db)).rejects.toMatchObject({ status: 400, code });
    expect(db.query).not.toHaveBeenCalled();
  });

  test('refuse la variante d’un autre produit', async () => {
    const db = executor({ count: 0 });
    await expect(service.decide('KPR-1', { enabled: true, excluded_sku_ids: [SKU] }, 'admin-1', db))
      .rejects.toMatchObject({ code: 'destination_excluded_skus_invalid' });
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  test('produit inconnu = 404', async () => {
    await expect(service.read(undefined, executor({ product: null }))).rejects.toMatchObject({ status: 404 });
  });
});
