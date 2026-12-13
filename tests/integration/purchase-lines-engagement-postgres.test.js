'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration purchase-lines-engagement-postgres.test.js
 * @brief PURCHASE-LINES PR 5 — preuve PostgreSQL réelle : soumission, confirmation par PO avec reliquat (ordre I1), clôture de ligne, rejet fournisseur sans écriture, marché conservé par ligne.
 */

const fs = require('fs');

const { submitAuthorized } = require('../helpers/submit-authorized');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

jest.setTimeout(30000);

jest.mock('../../db', () => ({ getClient: jest.fn(), query: jest.fn() }));
jest.mock('../../utils/logger', () => {
  const f = jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
  return { child: f, forModule: f, info: jest.fn(), warn: jest.fn(), error: jest.fn() };
});
const mockNotifyText = jest.fn().mockResolvedValue(true);
jest.mock('../../services/notification-service', () => ({ notifyText: (...args) => mockNotifyText(...args) }));
const mockReadiness = jest.fn();
jest.mock('../../services/suppliers/canonical-unit-purchasing-gate', () => ({
  evaluateCanonicalProcurementReadiness: (...args) => mockReadiness(...args),
}));

const db = require('../../db');
const grouped = require('../../services/purchasing-grouped-service');
const engagement = require('../../services/purchasing-engagement-service');

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;
const id = () => crypto.randomUUID();
const MIGRATIONS = ['263_purchase_lines_foundation.sql', '264_purchase_line_progress_view.sql', '265_hub_allocations_purchase_line.sql', '266_purchase_orders_grouped_form.sql', '357_purchase_orders_market_scope.sql', '369_single_purchase_model.sql', '380_hub_directrice_authorizations.sql', '404_manual_purchase_executions.sql', '414_purchase_line_received_quantity.sql', '425_purchase_line_confirmed_currency.sql'];
const identityOf = (provider, payload = { supplier_sku: 'U1' }) => JSON.stringify({ provider, version: 1, payload });
const NOON = identityOf('noon');
const ALLEGRO = (offer) => identityOf('allegro', { environment: 'sandbox', offer_id: offer });

describeDb('engagement d\'une PO regroupée — soumission, confirmation, reliquats, clôture (REAL_DB)', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const schemas = [];
  let current;
  const markets = {};

  function migrationSql(name) {
    return fs.readFileSync(path.join(__dirname, '../../migrations', name), 'utf8').replace(/public\./g, `${current}.`);
  }

  async function newSchema() {
    current = `plg267_${process.pid}_${Date.now()}_${schemas.length}`.replace(/[^a-zA-Z0-9_]/g, '_');
    schemas.push(current);
    await pool.query(`CREATE SCHEMA ${current}`);
    const c = await pool.connect();
    try {
      await c.query(`SET search_path TO ${current}`);
      await c.query(`
        CREATE TABLE users (id uuid PRIMARY KEY);
        CREATE TABLE suppliers (id uuid PRIMARY KEY, name text, platform text, system_key text, contact_phone text, deleted_at timestamptz);
        CREATE TABLE product_suppliers (id uuid PRIMARY KEY);
        CREATE TABLE product_skus (id uuid PRIMARY KEY);
        CREATE TABLE products (id uuid PRIMARY KEY, name text);
        -- H1 : le writer de rupture est appelé dans la même transaction que settleLine.
        -- Reproduire les tables canoniques minimales plutôt que masquer l'incident dans ce test PostgreSQL.
        CREATE TABLE incidents (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parcel_id uuid, order_id uuid, order_item_id uuid,
          incident_type text NOT NULL, severity text, title text, description text, details jsonb NOT NULL DEFAULT '{}'::jsonb,
          client_impact text, detected_by uuid, detected_source text, origin_domain text,
          resolver_domain text, resolution_class text, due_at timestamptz,
          status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE alerts (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text NOT NULL, entity_type text NOT NULL,
          entity_id uuid, severity text, title text, description text, resolved_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE markets (id uuid PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL);
        CREATE TABLE orders (id uuid PRIMARY KEY, reference text, market_id uuid REFERENCES markets(id), created_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'ordered', payment_status text NOT NULL DEFAULT 'paid');
        CREATE TABLE order_items (
          id uuid PRIMARY KEY,
          order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          product_id uuid,
          quantity integer NOT NULL DEFAULT 1,
          fulfillment_source text NOT NULL DEFAULT 'IMPORT'
        );
        CREATE TABLE purchase_orders (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          order_item_id uuid REFERENCES order_items(id) ON DELETE SET NULL,
          supplier_id uuid NOT NULL REFERENCES suppliers(id),
          product_supplier_id uuid REFERENCES product_suppliers(id),
          product_sku_id uuid REFERENCES product_skus(id),
          supplier_sku text NOT NULL DEFAULT 'SKU',
          supplier_unit_ref text,
          supplier_order_identity jsonb,
          qty integer NOT NULL DEFAULT 1,
          supplier_unit_price numeric(18,4),
          supplier_currency text,
          status text NOT NULL DEFAULT 'pending',
          supplier_order_id text,
          tracking_url text,
          tracking_number text,
          trigger_mode text NOT NULL DEFAULT 'manual',
          notes text,
          ordered_at timestamptz,
          confirmed_at timestamptz,
          received_qty integer NOT NULL DEFAULT 0,
          hub_received_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT chk_purchase_orders_qty CHECK (qty > 0),
          CONSTRAINT purchase_orders_status_check CHECK (status = ANY (ARRAY['pending'::text, 'notified'::text, 'confirmed'::text, 'shipped'::text, 'hub_received'::text, 'cancelled'::text]))
        );
        -- Tables Hub minimales : la vue de progression lit le reçu d'une ligne regroupée dans les placements RECEIVE.
        CREATE TABLE hub_purchase_allocations (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          purchase_order_id uuid NOT NULL,
          order_item_id uuid,
          product_sku_id uuid,
          supplier_id uuid
        );
        -- HB-06 : migration 414 lit le même état d'unité physique que la production.
        CREATE TABLE hub_physical_units (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          state text NOT NULL DEFAULT 'RECEIVED', outcome_type text
        );
        CREATE TABLE hub_physical_unit_placements (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          allocation_id uuid NOT NULL REFERENCES hub_purchase_allocations(id),
          physical_unit_id uuid REFERENCES hub_physical_units(id),
          operation_type text NOT NULL,
          quantity integer NOT NULL,
          removed_at timestamptz
        );
      `);
      for (const name of MIGRATIONS) await c.query(migrationSql(name));
    } finally {
      c.release();
    }
    return current;
  }

  async function q(sql, params = []) {
    const c = await pool.connect();
    try {
      await c.query(`SET search_path TO ${current}`);
      return await c.query(sql, params);
    } finally {
      c.release();
    }
  }

  beforeAll(() => {
    if(process.env.KOMERCE_M06_ISOLATED_TEST==='1'){
      const target=new URL(process.env.DATABASE_URL);
      if(target.hostname!=='127.0.0.1'||target.port!=='5433'||target.pathname!=='/komerce_n38_test'||process.env.NODE_ENV!=='test'||process.env.KOMERCE_ENV!=='test'||process.env.KOMERCE_M06_TEST_MARKET!=='KM')throw Error('M06_DEDICATED_TEST_TARGET_REQUIRED');
      require('../helpers/e2eDbKit').assertTestDatabase(process.env.DATABASE_URL);
    }
    db.getClient.mockImplementation(async () => {
      const c = await pool.connect();
      await c.query(`SET search_path TO ${current}`);
      return c;
    });
    db.query.mockImplementation(async (sql, params) => q(sql, params));
  });

  afterAll(async () => {
    for (const s of schemas) await pool.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`).catch(() => {});
    await pool.end();
  });

  beforeEach(async () => {
    mockNotifyText.mockClear();
    mockReadiness.mockReset();
    mockReadiness.mockResolvedValue({ ready: true, status: 'FULFILLMENT_READY', preflight: { ready: true, evidence: { manual_procurement_ready: true } } });
    await newSchema();
  });
  afterEach(() => { delete process.env.ADMIN_PHONE; });

  // ─── fixtures ─────────────────────────────────────────────────────────────────────────────────
  async function seedSupplier({ platform = 'manual', name = 'Fournisseur', phone = null, systemKey = null } = {}) {
    const supplier = id();
    await q('INSERT INTO suppliers(id, name, platform, contact_phone, system_key) VALUES ($1,$2,$3,$4,$5)', [supplier, name, platform, phone, systemKey]);
    return supplier;
  }

  async function seedMarket(code) {
    if (!markets[`${current}:${code}`]) {
      const market = id();
      await q('INSERT INTO markets(id, code, name) VALUES ($1,$2,$3)', [market, code, `Marché ${code}`]);
      markets[`${current}:${code}`] = market;
    }
    return markets[`${current}:${code}`];
  }

  async function seedItem({ quantity = 1, market = 'KM' } = {}) {
    const order = id(); const item = id(); const product = id();
    const marketId = await seedMarket(market);
    await q('INSERT INTO orders(id, reference, market_id) VALUES ($1,$2,$3)', [order, `CMD-${order.slice(0, 6)}`, marketId]);
    await q('INSERT INTO products(id, name) VALUES ($1,$2)', [product, 'Produit']);
    await q('INSERT INTO order_items(id, order_id, product_id, quantity) VALUES ($1,$2,$3,$4)', [item, order, product, quantity]);
    return { order, item, market: marketId };
  }

  async function seedLine({ supplier, quantity = 1, market = 'KM', identity = NOON, unitRef = 'U1', price = 10, item = null } = {}) {
    const lineItem = item || (await seedItem({ quantity, market })).item;
    const sku = id();
    await q('INSERT INTO product_skus(id) VALUES ($1)', [sku]);
    const { rows: [line] } = await q(`
      INSERT INTO purchase_lines(order_item_id, supplier_id, product_sku_id, supplier_sku, supplier_unit_ref,
                                 supplier_order_identity, quantity, supplier_unit_price, supplier_currency, procurement_hub_ref)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,CASE WHEN $8::numeric IS NULL THEN NULL ELSE 'USD' END,'DXB') RETURNING id
    `, [lineItem, supplier, sku, `SKU-${unitRef}`, unitRef, identity, quantity, price]);
    return { line: line.id, item: lineItem };
  }

  async function preparedPo(supplier, lineIds, executionMode) {
    // Les fournisseurs Allegro de ces tests exécutent en mode API (préparation distante + réconciliation) ; le reste en manuel.
    const platform = (await row('SELECT platform FROM suppliers WHERE id=$1', [supplier])).platform;
    const mode = executionMode || (platform === 'allegro' ? 'api' : 'manual');
    return (await grouped.preparePurchaseOrder({ supplier_id: supplier, procurement_hub_ref: 'DXB', line_ids: lineIds, execution_mode: mode })).purchase_order;
  }

  async function submittedPo(supplier, lineIds) {
    const po = await preparedPo(supplier, lineIds);
    await q(`UPDATE purchase_orders SET status = 'notified', ordered_at = now() WHERE id = $1`, [po.id]);
    return po;
  }

  const row = async (sql, params) => (await q(sql, params)).rows[0];
  const need = async (item) => (await row(`
    SELECT COALESCE(SUM(public_eff), 0)::int AS n FROM (
      SELECT purchase_line_effective_quantity(cancelled_at, settled_quantity, confirmed_quantity, quantity) AS public_eff
        FROM purchase_lines WHERE order_item_id = $1) x`, [item])).n;

  /** Réception Hub simulée : une allocation par ligne et un placement RECEIVE (ce que lit v_purchase_line_progress). */
  async function receive(lineId, quantity) {
    const { rows: [line] } = await q('SELECT purchase_order_id, order_item_id, product_sku_id, supplier_id FROM purchase_lines WHERE id = $1', [lineId]);
    const { rows: [alloc] } = await q(`
      INSERT INTO hub_purchase_allocations(purchase_order_id, order_item_id, product_sku_id, supplier_id, purchase_line_id)
      VALUES ($1,$2,$3,$4,$5) RETURNING id`, [line.purchase_order_id, line.order_item_id, line.product_sku_id, line.supplier_id, lineId]);
    const { rows: [unit] } = await q('INSERT INTO hub_physical_units(state) VALUES ($1) RETURNING id', ['RECEIVED']);
    await q('INSERT INTO hub_physical_unit_placements(allocation_id, physical_unit_id, operation_type, quantity) VALUES ($1,$2,$3,$4)',
      [alloc.id, unit.id, 'RECEIVE', quantity]);
  }

  // C04 amended: this is a service contract on a synthetic test schema,
  // not a G6-LOCAL purchase or a certification of a supplier transaction.
  it('M06 : trois vendeurs qualifiés trois PO six autorisations et preuves exactes', async () => {
    const target=new URL(process.env.DATABASE_URL);
    if(!['127.0.0.1','localhost','::1'].includes(target.hostname))throw Error('M06_LOCAL_TEST_ONLY');
    require('../helpers/e2eDbKit').assertTestDatabase(process.env.DATABASE_URL);
    if(process.env.KOMERCE_M06_ISOLATED_TEST==='1'&&(target.hostname!=='127.0.0.1'||target.port!=='5433'||target.pathname!=='/komerce_n38_test'||process.env.NODE_ENV!=='test'||process.env.KOMERCE_ENV!=='test'||process.env.KOMERCE_M06_TEST_MARKET!=='KM'))throw Error('M06_DEDICATED_TEST_TARGET_REQUIRED');
    // Synthetic role and observation tables for the real continuity reader.
    await q('ALTER TABLE users ADD COLUMN role text');
    await q('ALTER TABLE suppliers ADD COLUMN is_active boolean NOT NULL DEFAULT true');
    await q(migrationSql('411_hub_purchase_commitment_pdf.sql'));
    for(const sql of [
      'CREATE TABLE supplier_offer_continuity_policies(supplier_id uuid,max_age_ms bigint,renew_before_ms bigint)',
      'CREATE TABLE supplier_offer_continuity_approvals(id uuid,product_sku_id uuid,supplier_id uuid,canonical_unit_id uuid,observation_id uuid,approved_at timestamptz)',
      'CREATE TABLE sourcing_captures(capture_id uuid,source_id text,status text)',
      'CREATE TABLE sourcing_observations(observation_id uuid,capture_id uuid,normalized jsonb,grain text,observed_at timestamptz,principal_ref text)',
      'CREATE TABLE sourcing_resolution_bindings(observation_id uuid,canonical_entity_id uuid,ended_at timestamptz)'
    ])await q(sql);
    const auth=require('../../services/hub-authorization-service');
    const database={query:q,withTransaction:async fn=>{
      const c=await pool.connect();try{
        await c.query('SET search_path TO '+current);await c.query('BEGIN');
        const result=await fn(c);await c.query('COMMIT');return result;
      }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
    }};
    const admin={id:id(),role:'admin'},director={id:id(),role:'agent_hub'},agent={id:id(),role:'agent_hub'};
    await q('INSERT INTO users(id,role) VALUES($1,$2),($3,$4),($5,$6)',[admin.id,admin.role,director.id,director.role,agent.id,agent.role]);
    await auth.grant({userId:director.id,authorizationType:'purchase_commitment',actor:admin},database);
    await auth.grant({userId:director.id,authorizationType:'supplier_payment',actor:admin},database);
    const first=await seedItem({quantity:1,market:'KM'}),order=first.order;
    const plans=[],units=new Map();
    for(let n=0;n<3;n++){
      const supplier=await seedSupplier({platform:'local',name:'SYNTHETIC-C04-'+n});
      let item=first.item;
      if(n){
        item=id();const product=id();await q('INSERT INTO products(id,name) VALUES($1,$2)',[product,'C04 product '+n]);
        await q('INSERT INTO order_items(id,order_id,product_id,quantity) VALUES($1,$2,$3,1)',[item,order,product]);
      }
      const unitRef='C04-'+n,price=10+n,identity={provider:'local',version:1,payload:{supplier_id:supplier,supplier_sku:'SKU-'+unitRef}};
      const a=await seedLine({supplier,item,quantity:1,identity:JSON.stringify(identity),unitRef,price});
      const {product_sku_id:sku}=await row('SELECT product_sku_id FROM purchase_lines WHERE id=$1',[a.line]);
      const canonical=id(),observation=id(),capture=id(),source='SYNTHETIC-C04-SOURCE-'+n,principal='SYNTHETIC-C04-SELLER-'+n;
      const normalized={supplier_unit_ref:unitRef,supplier_order_identity:identity,stock_available:3,purchase_price:price,currency:'USD'};
      await q('INSERT INTO supplier_offer_continuity_policies VALUES($1,3600000,60000)',[supplier]);
      await q("INSERT INTO sourcing_captures VALUES($1,$2,'complete')",[capture,source]);
      await q("INSERT INTO sourcing_observations VALUES($1,$2,$3,'unit',now()-interval '10 seconds',$4)",[observation,capture,JSON.stringify(normalized),principal]);
      await q('INSERT INTO sourcing_resolution_bindings VALUES($1,$2,NULL)',[observation,canonical]);
      await q('INSERT INTO supplier_offer_continuity_approvals VALUES($1,$2,$3,$4,$5,now())',[id(),sku,supplier,canonical,observation]);
      units.set(sku,{canonical_unit_id:canonical,supplier_unit_ref:unitRef,identity,money:{unit_price:price,currency:'USD'}});
      plans.push({supplier,item,line:a.line,price,unitRef});
    }
    // Existing suite mocks the canonical remote/readiness boundary.
    // Continuity SQL, qualification guard, PO writers and authorization
    // decisions remain real. No provider or notification traffic.
    mockReadiness.mockImplementation(async x=>{
      const u=units.get(x.productSkuId);
      return u?{ready:true,status:'FULFILLMENT_READY',...u,preflight:null,place_order_invoked:false}:{ready:false,status:'BLOCKED'};
    });
    const pos=[];
    for(const x of plans){
      const po=await preparedPo(x.supplier,[x.line],'manual');pos.push(po.id);
      const decide=(authorizationType,body,actor=director)=>auth.decide({purchaseOrderId:po.id,authorizationType,actor,body},database);
      await expect(engagement.submitPurchaseOrder(po.id,{actor:director})).rejects.toMatchObject({code:'PURCHASE_COMMITMENT_NOT_AUTHORIZED'});
      const commitment='C04-COMMIT-'+po.id,purchase='C04-PURCHASE-'+po.id,payment='C04-PAY-'+po.id;
      await expect(decide('purchase_commitment',{proof_ref:commitment},agent)).rejects.toMatchObject({code:'AUTHORIZATION_GRANT_REQUIRED'});
      const decision=await decide('purchase_commitment',{proof_ref:commitment});expect(Number(decision.amount)).toBe(x.price);expect(decision.currency).toBe('USD');
      const pdf=await auth.getCommitmentPdf(po.id,database);expect(pdf.subarray(0,4).toString()).toBe('%PDF');
      expect((await decide('purchase_commitment',{proof_ref:commitment})).idempotent_replay).toBe(true);
      const submitted=await engagement.submitPurchaseOrder(po.id,{actor:director});expect(submitted.purchase_order.status).toBe('notified');expect(submitted.place_order_invoked).toBe(false);
      const body={seller_supplier_id:x.supplier,channel:'in_person',purchase_proof_ref:purchase,lines:[{purchase_line_id:x.line,confirmed_quantity:1,confirmed_unit_price:x.price}]};
      const wrong=plans.find(z=>z.supplier!==x.supplier).supplier;
      await expect(engagement.confirmGroupedPurchaseOrder(po.id,{...body,seller_supplier_id:wrong},{actor:director})).rejects.toMatchObject({code:'MANUAL_CONFIRM_SELLER_MISMATCH'});
      await expect(engagement.confirmGroupedPurchaseOrder(po.id,{...body,purchase_proof_ref:''},{actor:director})).rejects.toMatchObject({code:'MANUAL_PURCHASE_PROOF_REQUIRED'});
      await expect(engagement.confirmGroupedPurchaseOrder(po.id,{...body,lines:[{...body.lines[0],confirmed_unit_price:x.price+1}]},{actor:director})).rejects.toMatchObject({code:'MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED'});
      expect((await row('SELECT COUNT(*)::int n FROM manual_purchase_executions WHERE purchase_order_id=$1',[po.id])).n).toBe(0);
      const confirmed=await engagement.confirmGroupedPurchaseOrder(po.id,body,{actor:director});
      expect(confirmed.purchase_order.status).toBe('confirmed');expect(confirmed.remnants).toEqual([]);
      const exec=await row('SELECT seller_supplier_id,purchase_line_id,quantity,amount,currency,proof_ref,recorded_by FROM manual_purchase_executions WHERE purchase_order_id=$1',[po.id]);
      expect(exec).toMatchObject({seller_supplier_id:x.supplier,purchase_line_id:x.line,quantity:1,currency:'USD',proof_ref:purchase,recorded_by:director.id});expect(Number(exec.amount)).toBe(x.price);
      await expect(decide('supplier_payment',{proof_ref:payment,amount:x.price+1,currency:'USD'})).rejects.toMatchObject({code:'SUPPLIER_PAYMENT_AUTHORIZATION_EXCEEDS_COMMITMENT'});
      await expect(decide('supplier_payment',{proof_ref:payment,amount:x.price,currency:'EUR'})).rejects.toMatchObject({code:'SUPPLIER_PAYMENT_AUTHORIZATION_EXCEEDS_COMMITMENT'});
      const pay=await decide('supplier_payment',{proof_ref:payment,amount:x.price,currency:'USD'});expect(Number(pay.amount)).toBe(x.price);expect(pay.currency).toBe('USD');
      expect((await decide('supplier_payment',{proof_ref:payment,amount:x.price,currency:'USD'})).idempotent_replay).toBe(true);
    }
    const result=await row(`SELECT count(DISTINCT po.id)::int pos,count(DISTINCT po.supplier_id)::int sellers,
      count(DISTINCT oi.order_id)::int customer_orders,count(DISTINCT a.id)::int authorizations
      FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id
      JOIN order_items oi ON oi.id=pl.order_item_id JOIN purchase_order_authorizations a ON a.purchase_order_id=po.id
      WHERE po.id=ANY($1::uuid[]) AND po.status='confirmed'`,[pos]);
    expect(result).toEqual({pos:3,sellers:3,customer_orders:1,authorizations:6});
    const totals=await row('SELECT count(*)::int n,sum(amount)::numeric total FROM manual_purchase_executions WHERE purchase_order_id=ANY($1::uuid[])',[pos]);
    expect(totals.n).toBe(3);expect(Number(totals.total)).toBe(33);
    expect((await row("SELECT sum(amount)::numeric total FROM purchase_order_authorizations WHERE purchase_order_id=ANY($1::uuid[]) AND authorization_type='supplier_payment'",[pos])).total).toBe(totals.total);
  });

  // ─── submit ───────────────────────────────────────────────────────────────────────────────────
  describe('submit', () => {
    it('PO draft mono-marché → notified, groupes par supplier_unit_ref (quantité sommée), message admin après commit', async () => {
      process.env.ADMIN_PHONE = '+2250000';
      const supplier = await seedSupplier({ name: 'Noon Trading' });
      const a = await seedLine({ supplier, quantity: 2, market: 'KM', unitRef: 'U1' });
      const b = await seedLine({ supplier, quantity: 3, market: 'KM', unitRef: 'U1' });
      const c = await seedLine({ supplier, quantity: 1, market: 'KM', unitRef: 'U2' });
      const po = await preparedPo(supplier, [a.line, b.line, c.line]);

      const out = await submitAuthorized(engagement, po.id);

      expect(out.purchase_order.status).toBe('notified');
      expect(out.purchase_order.ordered_at).not.toBeNull();
      expect(out.place_order_invoked).toBe(false);
      const byRef = Object.fromEntries(out.groups.map((g) => [g.supplier_unit_ref, g.quantity]));
      expect(byRef).toEqual({ U1: 5, U2: 1 });
      expect(out.multi_market).toBe(false);
      expect(out.markets.map((m) => m.market_code)).toEqual(['KM']);
      expect(out.preflights.every((p) => p.ready && p.status === 'MANUAL')).toBe(true);
      expect(out.notification.channel).toBe('admin_manual');
      expect(mockNotifyText).toHaveBeenCalledTimes(1);
      expect(mockNotifyText.mock.calls[0][1]).toContain('x5');
      expect(mockReadiness).not.toHaveBeenCalled();
    });

    it('fournisseur WhatsApp : lien wa.me écrit APRÈS la persistance de la PO, aucun message admin', async () => {
      const supplier = await seedSupplier({ platform: 'whatsapp', phone: '+971500000' });
      const a = await seedLine({ supplier, quantity: 2 });
      const po = await preparedPo(supplier, [a.line]);
      expect((await row('SELECT trigger_mode FROM purchase_orders WHERE id=$1', [po.id])).trigger_mode).toBe('whatsapp');

      const out = await submitAuthorized(engagement, po.id);

      expect(out.notification.channel).toBe('whatsapp');
      expect(out.purchase_order.notes).toMatch(/^wa_url:https:\/\/wa\.me\/\+971500000\?text=/);
      expect(decodeURIComponent(out.notification.wa_url)).toContain('(x2)');
      expect(mockNotifyText).not.toHaveBeenCalled();
    });

    it('préparation distante refusée → 409 avec les verdicts, la PO reste draft et les lignes rattachées', async () => {
      const supplier = await seedSupplier({ platform: 'allegro' });
      const a = await seedLine({ supplier, quantity: 2, identity: ALLEGRO('111'), unitRef: '111' });
      const po = await preparedPo(supplier, [a.line]);
      mockReadiness.mockResolvedValue({ ready: false, status: 'OUT_OF_STOCK', reason: 'ALLEGRO_INSUFFICIENT_STOCK' });

      await expect(submitAuthorized(engagement, po.id)).rejects.toMatchObject({
        status: 409, code: 'PURCHASE_ORDER_SUBMIT_REFUSED',
        verdicts: [expect.objectContaining({ supplier_unit_ref: '111', ready: false, status: 'OUT_OF_STOCK' })],
      });
      expect(mockReadiness).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2, productSkuId: expect.any(String) }));
      const after = await row('SELECT status, ordered_at FROM purchase_orders WHERE id=$1', [po.id]);
      expect(after).toEqual({ status: 'draft', ordered_at: null });
      expect((await row('SELECT count(*)::int AS n FROM purchase_lines WHERE purchase_order_id=$1', [po.id])).n).toBe(1);
      expect(mockNotifyText).not.toHaveBeenCalled();
    });

    it('Allegro ne prend qu\'une ligne : deux supplier_unit_ref → ALLEGRO_MULTI_ITEM_UNSUPPORTED, PO reste draft', async () => {
      const supplier = await seedSupplier({ platform: 'allegro' });
      const a = await seedLine({ supplier, identity: ALLEGRO('111'), unitRef: '111' });
      const b = await seedLine({ supplier, identity: ALLEGRO('222'), unitRef: '222' });
      const po = await preparedPo(supplier, [a.line, b.line]);

      await expect(submitAuthorized(engagement, po.id)).rejects.toMatchObject({
        status: 409, code: 'PURCHASE_ORDER_SUBMIT_REFUSED',
        verdicts: expect.arrayContaining([expect.objectContaining({ status: 'BUILD_ORDER_PAYLOAD_REFUSED', reason: 'ALLEGRO_MULTI_ITEM_UNSUPPORTED' })]),
      });
      expect((await row('SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status).toBe('draft');
    });

    it('PO déjà soumise, historique ou introuvable : 409 / 404', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier });
      const po = await preparedPo(supplier, [a.line]);
      await submitAuthorized(engagement, po.id);
      await expect(submitAuthorized(engagement, po.id)).rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_NOT_DRAFT' });
      await expect(engagement.submitPurchaseOrder(id())).rejects.toMatchObject({ status: 404 });
      await expect(engagement.submitPurchaseOrder('pas-un-uuid')).rejects.toMatchObject({ status: 400 });
    });

    it('une PO draft sans ligne active ne se soumet pas', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier });
      const po = await preparedPo(supplier, [a.line]);
      await grouped.cancelLine(a.line, 'test');
      await expect(submitAuthorized(engagement, po.id)).rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_EMPTY' });
    });
  });

  // ─── confirm ──────────────────────────────────────────────────────────────────────────────────
  describe('confirm', () => {
    it('M03 historique : refus applicatif sans vendeur qualifié et conservation de l’immutabilité de la devise historique', async () => {
      const supplier = await seedSupplier({ systemKey: 'central_hub' });
      const a = await seedLine({ supplier, quantity: 1, market: 'KM', price: null });
      const po = await submittedPo(supplier, [a.line]);
      const before = await row('SELECT supplier_unit_price, supplier_currency, confirmed_currency FROM purchase_lines WHERE id=$1', [a.line]);
      expect(before).toEqual({ supplier_unit_price: null, supplier_currency: null, confirmed_currency: null });

      await expect(engagement.confirmGroupedPurchaseOrder(po.id, {
        purchase_proof_ref: 'SIM-STAGING-MANUAL-PROOF', seller_label: 'SIMULATED-STAGING-SELLER',
        lines: [{ purchase_line_id: a.line, confirmed_quantity: 1, confirmed_unit_price: 10, confirmed_currency: 'EUR' }],
      })).rejects.toMatchObject({ status: 409, code: 'MANUAL_CONFIRM_CENTRAL_HUB_FORBIDDEN' });
      expect((await row('SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status).toBe('notified');
      expect(await row('SELECT supplier_unit_price, supplier_currency, confirmed_currency FROM purchase_lines WHERE id=$1', [a.line])).toEqual(before);
      expect((await row('SELECT COUNT(*)::int AS n FROM manual_purchase_executions WHERE purchase_line_id=$1', [a.line])).n).toBe(0);

      // Fixture de migration historique, dans le schéma isolé du test uniquement.
      // Prouve que le fait déjà enregistré sous l’ancienne doctrine reste append-only.
      await q(`UPDATE purchase_lines SET confirmed_quantity=1, confirmed_unit_price=10,
        confirmed_currency='EUR', confirmed_at=now() WHERE id=$1`, [a.line]);
      const after = await row(`SELECT supplier_unit_price, supplier_currency, confirmed_unit_price,
          confirmed_currency, confirmed_quantity FROM purchase_lines WHERE id=$1`, [a.line]);
      expect(after).toMatchObject({
        supplier_unit_price: null, supplier_currency: null, confirmed_unit_price: '10.0000',
        confirmed_currency: 'EUR', confirmed_quantity: 1,
      });

      await expect(q('UPDATE purchase_lines SET confirmed_currency=$2 WHERE id=$1', [a.line, 'USD']))
        .rejects.toThrow(/confirmed_currency frozen/);
      await expect(q('UPDATE purchase_lines SET confirmed_currency=NULL WHERE id=$1', [a.line]))
        .rejects.toThrow(/confirmed_currency frozen/);
      await expect(q('UPDATE purchase_lines SET supplier_currency=$2 WHERE id=$1', [a.line, 'EUR']))
        .rejects.toThrow(/purchase_line_frozen/);
      await expect(q('UPDATE purchase_lines SET supplier_unit_price=10 WHERE id=$1', [a.line]))
        .rejects.toThrow(/purchase_line_frozen/);
    });

    it('M03 : devise de confirmation non injectable avant notification ou après confirmation', async () => {
      const supplier = await seedSupplier({ systemKey: 'central_hub' });
      const a = await seedLine({ supplier, quantity: 1, market: 'KM', price: null });
      const draft = await preparedPo(supplier, [a.line]);
      await expect(q(`UPDATE purchase_lines SET confirmed_quantity=1, confirmed_unit_price=10,
        confirmed_currency='EUR', confirmed_at=now() WHERE id=$1`, [a.line]))
        .rejects.toThrow(/confirmed_currency frozen/);
      const r = await row('SELECT confirmed_currency, confirmed_unit_price FROM purchase_lines WHERE id=$1', [a.line]);
      expect(r).toEqual({ confirmed_currency: null, confirmed_unit_price: null });
      await q('UPDATE purchase_orders SET status=$2 WHERE id=$1', [draft.id, 'notified']);
      await expect(engagement.confirmGroupedPurchaseOrder(draft.id, {
        purchase_proof_ref: 'SIM-STAGING-MANUAL-PROOF', seller_label: 'SIMULATED-STAGING-SELLER',
        lines: [{ purchase_line_id: a.line, confirmed_quantity: 1, confirmed_unit_price: 10 }],
      })).rejects.toMatchObject({ status: 400, code: 'CONFIRMED_CURRENCY_REQUIRED' });
      expect((await row('SELECT confirmed_currency FROM purchase_lines WHERE id=$1', [a.line])).confirmed_currency).toBeNull();
    });

    it.each(['KM', 'CM', 'CG'])('G6 N13-%s — confirmation partielle : reliquat ouvert sur le même marché, sans réception fictive', async (market) => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 5, market });
      const b = await seedLine({ supplier, quantity: 2, market, unitRef: 'U2' });
      const po = await submittedPo(supplier, [a.line, b.line]);

      const out = await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test',
        supplier_order_id: 'SUP-1', tracking_number: 'TRK',
        lines: [
          { purchase_line_id: a.line, confirmed_quantity: 3, confirmed_unit_price: 12.5, confirmed_currency: 'USD' },
          { purchase_line_id: b.line, confirmed_quantity: 2 },
        ],
      });

      expect(out.purchase_order).toMatchObject({ status: 'confirmed', supplier_order_id: 'SUP-1', tracking_number: 'TRK' });
      expect(out.purchase_order.confirmed_at).not.toBeNull();
      expect(out.remnants).toHaveLength(1);
      expect(out.remnants[0]).toMatchObject({
        parent_line_id: a.line, quantity: 2, purchase_order_id: null, market_code: market, confirmed_quantity: null,
      });
      const lineA = out.lines.find((l) => l.line_id === a.line);
      expect(lineA).toMatchObject({ confirmed_quantity: 3, confirmed_unit_price: 12.5, effective_quantity: 3, market_code: market });
      expect(out.lines.find((l) => l.line_id === b.line)).toMatchObject({ confirmed_quantity: 2, confirmed_unit_price: 10 });
      // I1 : la somme des effectifs de l'article reste égale au besoin (3 confirmés + 2 en reliquat).
      expect(await need(a.item)).toBe(5);
      // Tous les articles, y compris les reliquats, restent du même marché.
      expect(out.multi_market).toBe(false);
      expect(out.markets).toHaveLength(1);
      expect(out.markets[0]).toMatchObject({
        market_code: market, confirmed_quantity: 5, remnant_quantity: 2,
        confirmed_amounts: [{ currency: 'USD', amount: 57.5 }],
      });
      expect(out.purchase_order.market_id).toBe(await seedMarket(market));
      // Even an explicit matching currency must never populate the independent
      // confirmed_currency on a PO already carrying the frozen supplier quote.
      const quote = await row('SELECT supplier_unit_price, supplier_currency, confirmed_currency FROM purchase_lines WHERE id=$1', [a.line]);
      expect(quote.supplier_currency).toBe('USD');
      expect(quote.confirmed_currency).toBeNull();
      expect(Number(quote.supplier_unit_price)).toBe(10);
      const persisted = await row(`
        SELECT pl.quantity,pl.confirmed_quantity,purchase_line_received_quantity(pl.id)::int AS received,
          (SELECT count(*)::int FROM hub_purchase_allocations WHERE purchase_order_id=$2) AS allocations,
          (SELECT count(*)::int FROM purchase_order_authorizations
             WHERE purchase_order_id=$2 AND authorization_type='supplier_payment') AS payment_authorizations
        FROM purchase_lines pl WHERE pl.id=$1`, [a.line, po.id]);
      expect(persisted).toEqual({ quantity: 5, confirmed_quantity: 3, received: 0, allocations: 0, payment_authorizations: 0 });
      const { rows: remnants } = await q(`
        SELECT parent_line_id,quantity,purchase_order_id,cancelled_at
        FROM purchase_lines WHERE parent_line_id=$1`, [a.line]);
      expect(remnants).toEqual([{ parent_line_id: a.line, quantity: 2, purchase_order_id: null, cancelled_at: null }]);
    });

    it.each(['KM','CM','CG'])('G6 N40 — %s : écart du justificatif vendeur, motif obligatoire et aucun paiement implicite', async marketCode => {
      const supplier = await seedSupplier();
      const item = await seedLine({ supplier, quantity: 1, market: marketCode, price: 10 });
      const po = await submittedPo(supplier, [item.line]);
      const payload = {
        purchase_proof_ref: 'TEST-N40-RECEIPT',
        lines: [{ purchase_line_id: item.line, confirmed_quantity: 1, confirmed_unit_price: 12 }],
        executions: [{ purchase_line_id: item.line, quantity: 1, amount: 10, currency: 'USD', seller_label: 'Vendeur test' }],
      };
      const state = () => row(`
        SELECT po.status,po.market_id,pl.supplier_id,pl.supplier_unit_price,pl.confirmed_unit_price,
          (SELECT count(*)::int FROM manual_purchase_executions WHERE purchase_order_id=po.id) AS executions,
          (SELECT count(*)::int FROM purchase_order_authorizations
             WHERE purchase_order_id=po.id AND authorization_type='supplier_payment') AS payment_authorizations
        FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id
        WHERE po.id=$1 AND pl.id=$2`, [po.id, item.line]);
      const before = await state();
      expect(before).toMatchObject({ status: 'notified', market_id: await seedMarket(marketCode), supplier_id:supplier, confirmed_unit_price: null, executions: 0, payment_authorizations: 0 });
      await expect(engagement.confirmGroupedPurchaseOrder(po.id, payload))
        .rejects.toMatchObject({ status: 409, code: 'MANUAL_PURCHASE_VARIANCE_REASON_REQUIRED' });
      expect(await state()).toEqual(before);

      const reason = 'Écart documenté sur justificatif vendeur';
      await engagement.confirmGroupedPurchaseOrder(po.id, { ...payload, variance_reason: reason });
      expect(await state()).toMatchObject({
        status: 'confirmed', market_id:before.market_id,supplier_id:supplier,supplier_unit_price: before.supplier_unit_price, executions: 1, payment_authorizations: 0,
      });
      const proof = await row('SELECT variance_reason FROM manual_purchase_executions WHERE purchase_order_id=$1', [po.id]);
      expect(proof.variance_reason).toBe(reason);
      const confirmed=await state();
      await expect(engagement.confirmGroupedPurchaseOrder(po.id,{...payload,variance_reason:reason})).rejects.toMatchObject({status:409});
      expect(await state()).toEqual(confirmed);
    });

    it.each([['cancelled','paid','ORDER_CANCELLED'],['ordered','refunded','ORDER_PAYMENT_NOT_CONFIRMED']])(
      'P0 : confirmation physique conservée, aucun nouveau besoin sur commande %s/%s',
      async (status,payment,code) => {
        const supplier = await seedSupplier();
        const a = await seedLine({ supplier, quantity: 5 });
        const po = await submittedPo(supplier, [a.line]);
        await q('UPDATE orders SET status=$2,payment_status=$3 WHERE id=(SELECT order_id FROM order_items WHERE id=$1)',[a.item,status,payment]);
        const out = await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test',
          lines: [{ purchase_line_id: a.line, confirmed_quantity: 3 }],
        });
        expect(out.purchase_order.status).toBe('confirmed');
        expect(out.purchase_order.notes).toContain(code);
        expect(out.remnants).toEqual([]);
        expect((await row('SELECT confirmed_quantity FROM purchase_lines WHERE id=$1',[a.line])).confirmed_quantity).toBe(3);
        expect((await row('SELECT count(*)::int AS n FROM purchase_lines WHERE parent_line_id=$1',[a.line])).n).toBe(0);
        expect((await row('SELECT count(*)::int AS n FROM manual_purchase_executions WHERE purchase_order_id=$1',[po.id])).n).toBe(1);
      });

    it('un reliquat ouvert est regroupable dans une nouvelle PO (même fournisseur ou autre)', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 4 });
      const po = await submittedPo(supplier, [a.line]);
      const out = await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 1 }] });
      const open = await grouped.listOpenLines();
      expect(open.groups[0].lines.map((l) => l.line_id)).toEqual([out.remnants[0].line_id]);
      const second = await grouped.preparePurchaseOrder({ supplier_id: supplier, procurement_hub_ref: 'DXB', line_ids: [out.remnants[0].line_id] });
      expect(second.purchase_order.status).toBe('draft');
    });

    it('lines doit couvrir exactement les lignes non annulées : manquante ou en trop → 409, rien n\'est écrit', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 2 });
      const b = await seedLine({ supplier, quantity: 2, unitRef: 'U2' });
      const stranger = await seedLine({ supplier, quantity: 2, unitRef: 'U3' });
      const po = await submittedPo(supplier, [a.line, b.line]);

      await expect(engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 2 }] }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINES_MISMATCH', missing: [b.line], extra: [] });
      await expect(engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test',
        lines: [
          { purchase_line_id: a.line, confirmed_quantity: 2 }, { purchase_line_id: b.line, confirmed_quantity: 2 },
          { purchase_line_id: stranger.line, confirmed_quantity: 2 },
        ],
      })).rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINES_MISMATCH', extra: [stranger.line] });

      expect((await row('SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status).toBe('notified');
      expect((await row('SELECT count(*)::int AS n FROM purchase_lines WHERE confirmed_quantity IS NOT NULL')).n).toBe(0);
      expect((await row('SELECT count(*)::int AS n FROM purchase_lines WHERE parent_line_id IS NOT NULL')).n).toBe(0);
    });

    it('validation : quantité > ligne, négative, doublon, prix ≤ 0, corps vide → 400', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 2 });
      const po = await submittedPo(supplier, [a.line]);
      const bad = [
        { lines: [{ purchase_line_id: a.line, confirmed_quantity: 3 }] },
        { lines: [{ purchase_line_id: a.line, confirmed_quantity: -1 }] },
        { lines: [{ purchase_line_id: a.line, confirmed_quantity: 1.5 }] },
        { lines: [{ purchase_line_id: a.line, confirmed_quantity: 1 }, { purchase_line_id: a.line, confirmed_quantity: 1 }] },
        { lines: [{ purchase_line_id: a.line, confirmed_quantity: 1, confirmed_unit_price: 0 }] },
        { lines: [] },
        {},
      ];
      for (const body of bad) {
        await expect(engagement.confirmGroupedPurchaseOrder(po.id, body)).rejects.toMatchObject({ status: 400 });
      }
      expect((await row('SELECT status FROM purchase_orders WHERE id=$1', [po.id])).status).toBe('notified');
    });

    it('tout à zéro → PO cancelled, lignes annulées, reliquats ouverts pour le besoin entier', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 3 });
      const po = await submittedPo(supplier, [a.line]);

      const out = await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 0 }] });

      expect(out.purchase_order.status).toBe('cancelled');
      expect(out.remnants).toHaveLength(1);
      expect(out.remnants[0]).toMatchObject({ quantity: 3, parent_line_id: a.line, purchase_order_id: null });
      expect((await row('SELECT cancelled_at IS NOT NULL AS c FROM purchase_lines WHERE id=$1', [a.line])).c).toBe(true);
      expect(await need(a.item)).toBe(3);
    });

    it('confirmation intégrale : aucun reliquat ; seule une PO notified se confirme (draft, déjà confirmée → 409)', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 2 });
      const draft = await preparedPo(supplier, [a.line]);
      await expect(engagement.confirmGroupedPurchaseOrder(draft.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 2 }] }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_NOT_NOTIFIED', current_status: 'draft' });
      await q(`UPDATE purchase_orders SET status = 'notified' WHERE id = $1`, [draft.id]);
      const out = await engagement.confirmGroupedPurchaseOrder(draft.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 2 }] });
      expect(out.remnants).toEqual([]);
      expect(out.markets[0].remnant_quantity).toBe(0);
      await expect(engagement.confirmGroupedPurchaseOrder(draft.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 2 }] }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_NOT_NOTIFIED', current_status: 'confirmed' });
    });

    it('rejet de la réconciliation fournisseur (Allegro) → 409 et RIEN n\'est écrit (ni lignes, ni reliquat, ni PO)', async () => {
      const supplier = await seedSupplier({ platform: 'allegro' });
      const a = await seedLine({ supplier, quantity: 2, identity: ALLEGRO('111'), unitRef: '111' });
      const po = await submittedPo(supplier, [a.line]);
      const client = { getSellerOrder: jest.fn(async () => { throw new Error('ALLEGRO_DOWN'); }) };

      await expect(engagement.confirmGroupedPurchaseOrder(
        po.id,
        { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', supplier_order_id: 'CHECKOUT-1', lines: [{ purchase_line_id: a.line, confirmed_quantity: 1 }] },
        { context: { allegroSandboxClient: client } }
      )).rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_CONFIRMATION_REJECTED', provider: 'allegro' });

      expect((await row('SELECT status, supplier_order_id FROM purchase_orders WHERE id=$1', [po.id]))).toEqual({ status: 'notified', supplier_order_id: null });
      expect((await row('SELECT confirmed_quantity FROM purchase_lines WHERE id=$1', [a.line])).confirmed_quantity).toBeNull();
      expect((await row('SELECT count(*)::int AS n FROM purchase_lines')).n).toBe(1);
    });

    it('Allegro sans référence externe → rejeté (EXTERNAL_REF_REQUIRED), pas de confirmation silencieuse', async () => {
      const supplier = await seedSupplier({ platform: 'allegro' });
      const a = await seedLine({ supplier, quantity: 2, identity: ALLEGRO('111'), unitRef: '111' });
      const po = await submittedPo(supplier, [a.line]);
      await expect(engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 2 }] }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_CONFIRMATION_REJECTED' });
    });

    it('la confirmation est à usage unique : I5 refuse de réécrire une ligne déjà confirmée', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 2 });
      const po = await submittedPo(supplier, [a.line]);
      await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 2 }] });
      await q(`UPDATE purchase_orders SET status = 'notified' WHERE id = $1`, [po.id]);
      await expect(engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 1 }] }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINE_FROZEN' });
    });
  });

  // ─── settle ───────────────────────────────────────────────────────────────────────────────────
  describe('settle', () => {
    async function confirmedLine({ quantity = 6, market = 'KM', extra = [] } = {}) {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity, market });
      const others = [];
      for (const [i, q2] of extra.entries()) others.push(await seedLine({ supplier, quantity: q2, market, unitRef: `X${i}` }));
      const po = await submittedPo(supplier, [a.line, ...others.map((o) => o.line)]);
      await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test',
        lines: [{ purchase_line_id: a.line, confirmed_quantity: quantity }, ...others.map((o, i) => ({ purchase_line_id: o.line, confirmed_quantity: extra[i] }))],
      });
      return { supplier, ...a, po, others };
    }

    it('écart à la réception : 4 reçus sur 6 → soldée à 4 ; le reliquat de 2 naît ouvert (même marché) seulement avec reopen_remainder', async () => {
      const { line, item, others } = await confirmedLine({ quantity: 6, market: 'CG', extra: [3] });
      await receive(line, 4);

      const out = await engagement.settleLine(line, { settled_quantity: 4, reason: '2 unités endommagées', reopen_remainder: true });

      expect(out.line).toMatchObject({ settled_quantity: 4, effective_quantity: 4, settle_reason: '2 unités endommagées', market_code: 'CG' });
      expect(out.remnant).toMatchObject({ parent_line_id: line, quantity: 2, purchase_order_id: null, market_code: 'CG' });
      expect(out.unsettled_quantity).toBe(2);
      expect(out.markets[0]).toMatchObject({ market_code: 'CG', confirmed_quantity: 4, remnant_quantity: 2 });
      expect(await need(item)).toBe(6);
      // L'autre ligne n'est pas encore reçue : la PO n'est pas clôturée.
      expect(out.purchase_order.status).toBe('confirmed');
      expect(others).toHaveLength(1);
    });

    it('P0 : constat reçu conservé après annulation, sans nouveau reliquat ni incident de remboursement automatique', async () => {
      const { line,item,po } = await confirmedLine({ quantity: 6 });
      await receive(line,4);
      await q("UPDATE orders SET status='cancelled' WHERE id=(SELECT order_id FROM order_items WHERE id=$1)",[item]);
      const out = await engagement.settleLine(line, { settled_quantity:4,reason:'écart constaté',reopen_remainder:true });
      expect(out.line).toMatchObject({ settled_quantity:4,effective_quantity:4 });
      expect(out.remnant).toBeNull();
      expect((await row('SELECT notes FROM purchase_orders WHERE id=$1',[po.id])).notes).toContain('ORDER_CANCELLED');
      expect((await row('SELECT count(*)::int AS n FROM purchase_lines WHERE parent_line_id=$1',[line])).n).toBe(0);
      expect((await row('SELECT count(*)::int AS n FROM incidents')).n).toBe(0);
    });

    it('reopen_remainder:false explicite : aucune ligne créée', async () => {
      const { line } = await confirmedLine({ quantity: 6, extra: [2] });
      await receive(line, 5);
      const out = await engagement.settleLine(line, { settled_quantity: 5, reason: 'écart accepté', reopen_remainder: false });
      expect(out.remnant).toBeNull();
      expect((await row('SELECT count(*)::int AS n FROM purchase_lines WHERE parent_line_id IS NOT NULL')).n).toBe(0);
      // HB-02 : constat automatique atomique, aucune écriture de remboursement.
      const incident = await row(`SELECT id, order_item_id, details FROM incidents WHERE details->>'type' = 'supplier_shortage'`);
      expect(incident.order_item_id).toBeTruthy();
      expect(incident.details).toMatchObject({ type: 'supplier_shortage', purchase_line_id: line, missing_quantity: 1 });
      const alert = await row('SELECT type, entity_id FROM alerts WHERE entity_id = $1', [incident.id]);
      expect(alert).toEqual({ type: 'supplier_shortage_refund_required', entity_id: incident.id });
    });

    it('toutes les lignes soldées (reçu ≥ effectif) → la PO regroupée passe en hub_received', async () => {
      const { line, others, po } = await confirmedLine({ quantity: 6, extra: [3] });
      await receive(others[0].line, 3);
      await receive(line, 4);
      const out = await engagement.settleLine(line, { settled_quantity: 4, reason: 'casse' });
      expect(out.purchase_order).toMatchObject({ id: po.id, status: 'hub_received' });
      expect(out.purchase_order.hub_received_at).not.toBeNull();
    });

    it('settled_quantity ≤ reçu : au-delà du reçu → 409 ; ≥ effectif → 400 ; rien n\'est écrit', async () => {
      const { line } = await confirmedLine({ quantity: 6 });
      await receive(line, 3);
      await expect(engagement.settleLine(line, { settled_quantity: 4, reason: 'x' }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINE_SETTLE_ABOVE_RECEIVED', received_quantity: 3 });
      await expect(engagement.settleLine(line, { settled_quantity: 6, reason: 'x' })).rejects.toMatchObject({ status: 400 });
      await expect(engagement.settleLine(line, { settled_quantity: 7, reason: 'x' })).rejects.toMatchObject({ status: 400 });
      expect((await row('SELECT settled_at FROM purchase_lines WHERE id=$1', [line])).settled_at).toBeNull();
    });

    it('rien reçu : une ligne se solde à 0 ; refus sans motif, quantité négative, déjà soldée, ligne ouverte, PO non confirmée, introuvable', async () => {
      const { line, supplier } = await confirmedLine({ quantity: 4, extra: [2] });
      await expect(engagement.settleLine(line, { settled_quantity: 2 })).rejects.toMatchObject({ status: 400 });
      await expect(engagement.settleLine(line, { settled_quantity: -1, reason: 'x' })).rejects.toMatchObject({ status: 400 });
      const out = await engagement.settleLine(line, { settled_quantity: 0, reason: 'jamais livrée', reopen_remainder: true });
      expect(out.remnant).toMatchObject({ quantity: 4 });
      await expect(engagement.settleLine(line, { settled_quantity: 0, reason: 'x' }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINE_ALREADY_SETTLED' });

      const open = await seedLine({ supplier, quantity: 2 });
      await expect(engagement.settleLine(open.line, { settled_quantity: 0, reason: 'x' }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINE_NOT_SETTLEABLE' });

      const drafted = await seedLine({ supplier, quantity: 2 });
      await preparedPo(supplier, [drafted.line]);
      await expect(engagement.settleLine(drafted.line, { settled_quantity: 0, reason: 'x' }))
        .rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINE_NOT_SETTLEABLE', current_status: 'draft' });

      await expect(engagement.settleLine(id(), { settled_quantity: 0, reason: 'x' })).rejects.toMatchObject({ status: 404 });
    });
  });

  // ─── reliquat acheté ailleurs ─────────────────────────────────────────────────────────────────
  describe('reliquat acheté ailleurs', () => {
    it('annuler le reliquat ouvert libère le besoin ; I1 refuse une ligne qui le dépasse', async () => {
      const supplier = await seedSupplier();
      const a = await seedLine({ supplier, quantity: 4 });
      const po = await submittedPo(supplier, [a.line]);
      const out = await engagement.confirmGroupedPurchaseOrder(po.id, { purchase_proof_ref: 'TEST-RECEIPT', seller_label: 'Vendeur test', lines: [{ purchase_line_id: a.line, confirmed_quantity: 1 }] });
      const remnant = out.remnants[0].line_id;

      // Tant que le reliquat est ouvert, le besoin est couvert : une ligne manuelle de 3 serait un sur-engagement.
      await expect(q(`
        INSERT INTO purchase_lines(order_item_id, supplier_id, product_sku_id, supplier_sku, supplier_unit_ref, supplier_order_identity,
                                   quantity, supplier_unit_price, supplier_currency, procurement_hub_ref)
        SELECT order_item_id, supplier_id, product_sku_id, supplier_sku, supplier_unit_ref, supplier_order_identity, 3, 9, 'USD', 'DXB'
          FROM purchase_lines WHERE id = $1`, [a.line])).rejects.toThrow(/purchase_line_overcommitted/);

      await grouped.cancelLine(remnant, 'racheté chez un autre fournisseur');
      expect(await need(a.item)).toBe(1);
      await q(`
        INSERT INTO purchase_lines(order_item_id, supplier_id, product_sku_id, supplier_sku, supplier_unit_ref, supplier_order_identity,
                                   quantity, supplier_unit_price, supplier_currency, procurement_hub_ref)
        SELECT order_item_id, supplier_id, product_sku_id, supplier_sku, supplier_unit_ref, supplier_order_identity, 3, 9, 'USD', 'DXB'
          FROM purchase_lines WHERE id = $1`, [a.line]);
      expect(await need(a.item)).toBe(4);
    });
  });
});
