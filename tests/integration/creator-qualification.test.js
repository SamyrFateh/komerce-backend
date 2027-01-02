/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @brief Visa Créateur sur PostgreSQL : contraintes, preuve fournisseur, révocations, rejeu et concurrence.
 */
'use strict';
const { randomUUID } = require('node:crypto');
const suite = process.env.DATABASE_URL ? describe : describe.skip;

jest.mock('../../services/market-supplier-service', () => ({ authorize: async () => ({ market_id: global.__visaMarket }) }));

suite('visa Créateur — base réelle', () => {
  let db, service, market, creator, lead, supplier, product, draft, ref, actor;
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];

  beforeAll(async () => {
    db = require('../../db'); service = require('../../services/creator-qualification-service');
    process.env.CREATOR_PROFILE_ENABLED = 'true';
    const tag = randomUUID().slice(0, 8); ref = `VISA-${tag}`; draft = randomUUID();
    market = (await one("INSERT INTO markets (code, name, currency, lifecycle_status, is_active) VALUES ($1, 'Visa', 'KMF', 'ACTIVE', TRUE) RETURNING id", [`Z${tag}`])).id;
    global.__visaMarket = market;
    const user = async name => (await one('INSERT INTO users (full_name) VALUES ($1) RETURNING id', [name])).id;
    creator = await user('Créatrice visa'); lead = await user('Responsable visa'); actor = { actorUserId: lead, marketCode: 'ZZ' };
    await db.query('INSERT INTO creator_profiles (user_id, market_id, granted_by) VALUES ($1,$2,$3)', [creator, market, lead]);
    supplier = (await one("INSERT INTO suppliers (name, platform, created_by, owner_scope, owner_market_id) VALUES ($1,'local',$2,'market',$3) RETURNING id", [`Atelier ${tag}`, creator, market])).id;
    product = (await one('INSERT INTO products (product_ref, name, price_kmf) VALUES ($1,$1,100) RETURNING id', [ref])).id;
    await db.query("INSERT INTO product_sheet_drafts (id, destination_market_id, payload, created_by, updated_by) VALUES ($1,$2,$3::jsonb,$4,$4)",
      [draft, market, JSON.stringify({ fields: { supplier_id: supplier } }), creator]);
  });

  afterAll(async () => {
    delete process.env.CREATOR_PROFILE_ENABLED;
    for (const [table, column, id] of [['creator_supplier_qualifications', 'market_id', market], ['product_suppliers', 'product_id', product],
      ['product_sheet_drafts', 'id', draft], ['creator_profiles', 'user_id', creator]]) await db.query(`DELETE FROM ${table} WHERE ${column} = $1`, [id]);
  });

  const resume = () => service.resume(actor, { draftId: draft, supplierId: supplier, productRef: ref });
  const approve = () => db.query("UPDATE products SET lifecycle_status = 'active', is_active = TRUE, quality_validated = TRUE WHERE id = $1", [product]);

  test('reprise sans lien fournisseur refusée ; avec lien, une seule demande même rejouée', async () => {
    await expect(resume()).rejects.toMatchObject({ code: 'creator_product_mismatch' });
    await db.query("INSERT INTO product_suppliers (product_id, supplier_id, supplier_sku) VALUES ($1,$2,'A')", [product, supplier]);
    const [a, b] = await Promise.all([resume(), resume()]);
    expect([a.status, b.status, a.id]).toEqual(['PENDING', 'PENDING', b.id]);
  });

  test('fournisseur ou profil retiré : pas d’activation ; puis une seule activation concurrente', async () => {
    await approve();
    await db.query('UPDATE suppliers SET is_active = FALSE WHERE id = $1', [supplier]);
    expect(await service.activate(actor, ref)).toBeNull();
    await db.query('UPDATE suppliers SET is_active = TRUE WHERE id = $1', [supplier]);
    await db.query('UPDATE creator_profiles SET revoked_at = now() WHERE user_id = $1', [creator]);
    expect(await service.activate(actor, ref)).toBeNull();
    await db.query('UPDATE creator_profiles SET revoked_at = NULL WHERE user_id = $1', [creator]);
    const results = await Promise.all([service.activate(actor, ref), service.activate(actor, ref)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test('retrait tracé, historique non effaçable, état sans preuve refusé', async () => {
    const { id } = await one('SELECT id FROM creator_supplier_qualifications WHERE market_id = $1', [market]);
    await expect(db.query('DELETE FROM products WHERE id = $1', [product])).rejects.toThrow();
    await expect(db.query("UPDATE creator_supplier_qualifications SET status = 'REVOKED' WHERE id = $1", [id])).rejects.toThrow(/proof/);
    expect((await service.revoke(actor, id, 'faux atelier')).status).toBe('REVOKED');
    expect(await service.activate(actor, ref)).toBeNull();
  });
});
