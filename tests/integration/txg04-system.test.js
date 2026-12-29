'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 */
/**
 * TXG-04 — preuve de régression SAVEPOINT (REAL_DB_INTEGRATION)
 * Cible: routes/admin/system.js — POST /api/admin/reset mode=factory (~l.155)
 *
 * Mécanisme: le DELETE FROM partners best-effort échoue (table absente,
 * simulée par rename) => sans SAVEPOINT le client devient "aborted" =>
 * le COMMIT suivant ne lève PAS d'erreur côté pg mais exécute un ROLLBACK
 * silencieux (même mécanisme que TXG-01) => le DELETE products/relais
 * pourtant déjà exécutés dans la même transaction sont annulés, MAIS la
 * route renvoie quand même 200/success:true avec un report mensonger.
 *
 * GREEN : la requête réussit (200 success:true, honnête cette fois),
 *         products/relais sont bien vidés, seul le DELETE partners
 *         est sauté (loggué best-effort).
 *
 * 2026-07 : le volet RED-avant (comparaison contre un BASELINE pré-fix)
 * a été retiré. Il dépendait de fichiers sandbox /home/claude/baseline/
 * et /home/claude/fixed/ jamais commités dans le repo — non reproductible
 * hors de la session d'origine, et le mécanisme réécrivait le fichier
 * route réel sur disque pendant les tests. Le fix SAVEPOINT est permanent
 * dans routes/admin/system.js (sp_factory_reset_partners) ; ce test
 * vérifie désormais uniquement le comportement GREEN contre le fichier
 * tel que commité, sans jamais l'écrire.
 */
const hasIntegrationEnv = Boolean(process.env.DATABASE_URL);

if (!hasIntegrationEnv) {
  describe.skip('TXG-04 system (needs DATABASE_URL)', () => {
    test('skipped — DATABASE_URL not configured', () => {});
  });
} else {

const path = require('path');
const request = require('supertest');
const express = require('express');
const { Pool } = require('pg');

const TARGET = path.join(__dirname, '../../routes/admin/system.js');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ADMIN_ID = '00000000-0000-0000-0000-000000000001';

jest.setTimeout(30000);

function loadRouter() {
  jest.resetModules();
  jest.doMock('../../middleware/auth', () => ({
    authenticate: (req, _res, next) => { req.user = { id: ADMIN_ID, role: 'admin', email: 'admin-test@komerce.test' }; next(); },
    requireRole: () => (_req, _res, next) => next(),
  }));
  return require(TARGET);
}

function buildApp() {
  const router = loadRouter();
  const app = express();
  app.use(express.json());
  app.use('/api/admin', router);
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  return app;
}

async function hidePartners() {
  await pool.query('ALTER TABLE partners RENAME TO partners_hidden');
}
async function restorePartners() {
  await pool.query('ALTER TABLE partners_hidden RENAME TO partners');
}

async function resolveKmMarketId() {
  const { rows } = await pool.query(
    `SELECT id FROM markets WHERE code = 'KM' AND is_active = TRUE LIMIT 1`
  );
  if (!rows[0]) {
    throw new Error('TXG-04 requires canonical active market KM');
  }
  return rows[0].id;
}

async function seedFactoryFixtures() {
  const marketId = await resolveKmMarketId();
  await pool.query(`
    INSERT INTO users (id, full_name, email, role)
    VALUES ('${ADMIN_ID}', 'Admin Test', 'admin-test@komerce.test', 'admin')
    ON CONFLICT (id) DO NOTHING;
  `);
  await pool.query(`
    INSERT INTO products (id, name, price_kmf)
    VALUES ('00000000-0000-0000-0000-0000000000b1', 'Produit Test TXG', 10000)
    ON CONFLICT (id) DO NOTHING;
  `);
  await pool.query(`
    INSERT INTO relais (id, name, agent_name, phone, address, market_id)
    VALUES ('00000000-0000-0000-0000-0000000000a1', 'Relais Test Moroni', 'Agent Relais Test', '+269000000', 'Adresse Test Moroni', $1)
    ON CONFLICT (id) DO UPDATE SET market_id = EXCLUDED.market_id;
  `, [marketId]);
}

// Fixture autonome : rend la régression FK reproductible même en exécutant TXG-04 seul.
async function seedContinuityApproval() {
  const { randomUUID } = require('node:crypto');
  const id = randomUUID(), supplier = randomUUID(), sku = randomUUID();
  const source = 'txg04:' + id;
  const product = '00000000-0000-0000-0000-0000000000b1';
  const unitRef = 'txg04-unit-' + id;
  const identity = { provider: 'whatsapp', version: 1, payload: { supplier_id: supplier, supplier_sku: unitRef } };
  await pool.query("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'whatsapp',true)", [supplier, source]);
  await pool.query("INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity) VALUES($1,$2,$3,0,true,'SUPPLIER',$3,$3,$4::jsonb)", [sku, product, unitRef, JSON.stringify(identity)]);
  await pool.query("INSERT INTO sourcing_sources(source_id,adapter_type,acquisition,continuity,status) VALUES($1,'whatsapp','pull','recurring','active')", [source]);
  const {rows:[capture]} = await pool.query("INSERT INTO sourcing_captures(source_id,status,completed_at) VALUES($1,'complete',now()) RETURNING capture_id", [source]);
  const observe = async (grain, parent, facts) => (await pool.query(
    "INSERT INTO sourcing_observations(capture_id,grain,source_ref,principal_ref,parent_observation_id,observed_at,normalized,raw_fragment) VALUES($1,$2,$3,$4,$5,now(),$6::jsonb,'{}'::jsonb) RETURNING observation_id",
    [capture.capture_id, grain, source+'-'+grain, source, parent, JSON.stringify(facts)]
  )).rows[0].observation_id;
  const po = await observe('product', null, {title:source});
  const oo = await observe('offer', po, {purchase_price:10,currency:'EUR'});
  const observation = await observe('unit', oo, {supplier_unit_ref:unitRef,supplier_sku:unitRef,supplier_order_identity:identity,purchase_price:10,currency:'EUR',stock_available:1,is_active:true});
  const entity = async (grain, parent) => (await pool.query("INSERT INTO sourcing_canonical_entities(grain,parent_entity_id) VALUES($1,$2) RETURNING canonical_entity_id", [grain,parent])).rows[0].canonical_entity_id;
  const cp = await entity('product', null), co = await entity('offer', cp), cu = await entity('unit', co);
  await pool.query("INSERT INTO supplier_offer_continuity_policies(supplier_id,max_age_ms,renew_before_ms,configured_by) VALUES($1,86400000,3600000,$2)", [supplier, ADMIN_ID]);
  await pool.query("INSERT INTO supplier_offer_continuity_approvals(id,product_sku_id,supplier_id,canonical_unit_id,observation_id,approved_by) VALUES($1,$2,$3,$4,$5,$6)", [id,sku,supplier,cu,observation,ADMIN_ID]);
  return {id,supplier,observation,sku};
}

async function restoreSharedSeed() {
  // Réhydrate TOUTES les fixtures partagées avec les autres TXG. Le mode
  // 'factory' ne se contente pas de vider products/relais : la route exécute
  // TRUNCATE orders CASCADE de façon inconditionnelle en tête de handler
  // (hors du bloc if(mode==='factory')), ce qui purge aussi orders/
  // order_items utilisés par TXG-03 (order c1) — sans reseed complet ici,
  // TXG-03 échoue en 404 si jest exécute les suites dans un ordre différent
  // de celui du fichier (constaté : TXG-04 avant TXG-03 dans un run groupé).
  //
  // De plus, mode 'factory' exécute aussi `DELETE FROM users WHERE role !=
  // 'admin'` (l.148) — ce qui supprime le user agent_hub (HUB_USER_ID) dont
  // dépend la FK order_comments.author_id utilisée par TXG-03. Sans reseed
  // ici, TXG-03/GREEN échoue en 500 (violation FK) quand TXG-04 s'exécute
  // avant lui dans un run groupé (constaté : jest peut ordonner txg03 avant
  // OU après txg04 selon son séquenceur interne — ce n'est jamais garanti).
  const marketId = await resolveKmMarketId();
  await pool.query(`
    INSERT INTO users (id, full_name, email, role)
    VALUES
      ('00000000-0000-0000-0000-000000000001', 'Admin Test', 'admin-test@komerce.test', 'admin'),
      ('00000000-0000-0000-0000-000000000002', 'Hub Agent Test', 'hub-test@komerce.test', 'agent_hub')
    ON CONFLICT (id) DO NOTHING;
  `);
  await pool.query(`
    INSERT INTO products (id, name, price_kmf)
    VALUES ('00000000-0000-0000-0000-0000000000b1', 'Produit Test TXG', 10000)
    ON CONFLICT (id) DO NOTHING;
  `);
  await pool.query(`
    INSERT INTO relais (id, name, agent_name, phone, address, market_id)
    VALUES ('00000000-0000-0000-0000-0000000000a1', 'Relais Test Moroni', 'Agent Relais Test', '+269000000', 'Adresse Test Moroni', $1)
    ON CONFLICT (id) DO UPDATE SET market_id = EXCLUDED.market_id;
  `, [marketId]);
  await pool.query(`
    INSERT INTO pricing_category_dims (category, label_fr, length_cm, width_cm, height_cm)
    VALUES ('electronique', 'Électronique', 30, 20, 10)
    ON CONFLICT (category) DO UPDATE SET length_cm=30, width_cm=20, height_cm=10;
  `);
  await pool.query(`
    INSERT INTO pricing_category_taxes (category, label_fr, douane_pct, tva_pct, taxe_add_pct)
    VALUES ('electronique', 'Électronique', 0.10, 0.20, 0)
    ON CONFLICT (category) DO UPDATE SET douane_pct=0.10, tva_pct=0.20, taxe_add_pct=0;
  `);
  await pool.query(`
    INSERT INTO orders (id, reference, relais_id, market_id, total_kmf, payment_mode, status)
    VALUES ('00000000-0000-0000-0000-0000000000c1', 'KOM-TEST-TXG03', '00000000-0000-0000-0000-0000000000a1', $1, 10000, 'cash_relais', 'preparation')
    ON CONFLICT (id) DO UPDATE SET
      status = 'preparation',
      relais_id = EXCLUDED.relais_id,
      market_id = EXCLUDED.market_id;
  `, [marketId]);
  await pool.query(`
    INSERT INTO order_items (id, order_id, product_id, price_kmf, quantity)
    VALUES ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1', 10000, 1)
    ON CONFLICT (id) DO UPDATE SET quantity=1;
  `);

  const { rows: [authority] } = await pool.query(`
    SELECT o.market_id AS order_market_id, r.market_id AS relais_market_id
      FROM orders o
      JOIN relais r ON r.id = o.relais_id
     WHERE o.id = '00000000-0000-0000-0000-0000000000c1'
  `);
  if (!authority || String(authority.order_market_id) !== String(authority.relais_market_id)) {
    throw new Error('TXG-04 shared fixture violates order/relais market authority');
  }
}

beforeAll(async () => {
  await seedFactoryFixtures();
});

afterAll(async () => {
  await restoreSharedSeed();
  await pool.end();
});

describe('TXG-04 — factory reset partners SAVEPOINT', () => {
  test('GREEN: products/relais vidés malgré partners indisponible', async () => {
    await seedFactoryFixtures();
    const proof = await seedContinuityApproval();
    const { rows: [revision] } = await pool.query(
      "INSERT INTO catalog_sheet_revisions(product_id,version,base_token,before_snapshot,payload,saved_by) VALUES($1,1,$2,'{}','{}',$3) RETURNING id",
      ['00000000-0000-0000-0000-0000000000b1','a'.repeat(64),ADMIN_ID]);
    const photoId = require('node:crypto').randomUUID();
    await pool.query("INSERT INTO catalog_sheet_revision_media(id,revision_id,sku_id,mime_type,file_name,sha256,content,uploaded_by) VALUES($1,$2,$3,'image/png','test.png',$4,$5,$6)",
      [photoId,revision.id,proof.sku,'b'.repeat(64),Buffer.from('fixture'),ADMIN_ID]);
    const app = buildApp();
    await hidePartners();
    try {
      const res = await request(app)
        .post('/api/admin/reset')
        .send({ mode: 'factory', confirm: true });

      if (res.status !== 200) {
        // eslint-disable-next-line no-console
        console.error('[TXG-04] unexpected response:', res.status, JSON.stringify(res.body));
      }

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.deleted.catalog_sheet_revision_media).toBeGreaterThanOrEqual(1);
      expect(res.body.deleted.catalog_sheet_revisions).toBeGreaterThanOrEqual(1);
      expect((await pool.query('SELECT id FROM catalog_sheet_revision_media WHERE id=$1',[photoId])).rowCount).toBe(0);
      expect((await pool.query('SELECT id FROM catalog_sheet_revisions WHERE id=$1',[revision.id])).rowCount).toBe(0);
      expect(res.body.deleted.supplier_offer_continuity_approvals).toBeGreaterThanOrEqual(1);
      expect((await pool.query('SELECT id FROM supplier_offer_continuity_approvals WHERE id=$1',[proof.id])).rowCount).toBe(0);
      expect((await pool.query('SELECT id FROM product_skus WHERE id=$1',[proof.sku])).rowCount).toBe(0);
      expect((await pool.query('SELECT supplier_id FROM supplier_offer_continuity_policies WHERE supplier_id=$1',[proof.supplier])).rowCount).toBe(1);
      expect((await pool.query('SELECT observation_id FROM sourcing_observations WHERE observation_id=$1',[proof.observation])).rowCount).toBe(1);

      const { rows: prodRows } = await pool.query(
        "SELECT id FROM products WHERE id = '00000000-0000-0000-0000-0000000000b1'"
      );
      expect(prodRows.length).toBe(0); // <- products bien vidés malgré partners KO

      const { rows: relaisRows } = await pool.query(
        "SELECT id FROM relais WHERE id = '00000000-0000-0000-0000-0000000000a1'"
      );
      expect(relaisRows.length).toBe(0); // <- relais bien vidés
    } finally {
      await restorePartners();
    }
  });
});

} // end hasIntegrationEnv guard
