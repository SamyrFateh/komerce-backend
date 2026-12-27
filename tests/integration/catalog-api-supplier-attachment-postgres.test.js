'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @brief Un produit importé par API est certifiable dès qu'il est rattaché à un fournisseur actif de la même plateforme.
 */
const { randomUUID } = require('crypto');
const { Pool } = require('pg');
const { loadCatalogProductCertificationFacts } = require('../../services/catalog-certification');
const { evaluateQualifiedSupplierOffer } = require('../../services/catalog-qualified-supplier-offer');

const suite = process.env.DATABASE_URL ? describe : describe.skip;

suite('Validation Catalogue : fournisseur d’un import API (PostgreSQL)', () => {
  let pool; let c; let product; let cj;
  const reasons = async () => evaluateQualifiedSupplierOffer(await loadCatalogProductCertificationFacts(c, product));
  beforeAll(() => { pool = new Pool({ connectionString: process.env.DATABASE_URL }); });
  afterAll(() => pool.end());
  beforeEach(async () => {
    c = await pool.connect();
    await c.query('BEGIN');
    product = (await c.query("INSERT INTO products (name, price_kmf, is_active) VALUES ('Robe', 1000, FALSE) RETURNING id")).rows[0].id;
    const imp = (await c.query("INSERT INTO supplier_catalog_imports (supplier_name, source_type, total_items) VALUES ('CJdropshipping','api',1) RETURNING id")).rows[0].id;
    await c.query(`INSERT INTO sourcing_candidates (import_id, supplier_name, supplier_product_id, product_name, state, product_id, normalized_source_contract)
      VALUES ($1,'CJdropshipping',$2,'Robe','imported_to_catalog',$3,$4::jsonb)`,
    [imp, randomUUID(), product, JSON.stringify({ schema_version: 2, sellable_units: [{ supplier_order_identity: { provider: 'cj', version: 1, payload: {} } }] })]);
    cj = (await c.query("INSERT INTO suppliers (name, platform) VALUES ('CJ recette','cj') RETURNING id")).rows[0].id;
  });
  afterEach(async () => { await c.query('ROLLBACK'); c.release(); });
  const attach = (supplier, priority = 1) => c.query("INSERT INTO product_suppliers (product_id, supplier_id, supplier_sku, priority) VALUES ($1,$2,'SKU-1',$3)", [product, supplier, priority]);

  test('sans rattachement, le refus est maintenu', async () => {
    expect(await reasons()).toContain('qualified_supplier_required');
  });
  test('rattaché au fournisseur de la plateforme, il est accepté', async () => {
    await attach(cj);
    expect(await reasons()).toEqual([]);
  });
  test('rattaché à un fournisseur coupé ou d’une autre plateforme, il reste refusé', async () => {
    await attach(cj);
    await c.query('UPDATE suppliers SET is_active = FALSE WHERE id = $1', [cj]);
    const other = (await c.query("INSERT INTO suppliers (name, platform) VALUES ('Boutique du coin','local') RETURNING id")).rows[0].id;
    await attach(other, 2);
    expect(await reasons()).toContain('qualified_supplier_required');
  });
});
