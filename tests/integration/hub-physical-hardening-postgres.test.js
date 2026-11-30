'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration hub-physical-hardening-postgres.test.js
 * @brief HUB-001 hardening — outbound mono-destination + quarantaine F2/F3 résoluble.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const {
  receiveSupplierPackage,
  revalidateQuarantinedInbound,
  createPhysicalUnit,
  transitionPhysicalUnit,
  moveAllocationQuantity,
  recordPhysicalUnitOutcome,
} = require('../../services/hub-physical-identity');

jest.setTimeout(30000);

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const schema = `hub001_hard_${process.pid}_${Date.now()}`.replace(/[^a-zA-Z0-9_]/g, '_');
const migration233 = fs.readFileSync(
  path.join(__dirname, '../../migrations/233_hub_physical_identity_allocation_custody.sql'),
  'utf8'
);
const migration234 = fs.readFileSync(
  path.join(__dirname, '../../migrations/234_hub_outbound_destination_and_quarantine_release.sql'),
  'utf8'
);

const migration309 = fs.readFileSync(
  path.join(__dirname, '../../migrations/309_hub_placement_guard_exclude_outcomes.sql'),
  'utf8'
);

function id() { return crypto.randomUUID(); }

async function clientInSchema() {
  const client = await pool.connect();
  await client.query(`SET search_path TO ${schema}, public`);
  return client;
}

async function query(sql, params = []) {
  const client = await clientInSchema();
  try { return await client.query(sql, params); }
  finally { client.release(); }
}

async function transact(fn) {
  const client = await clientInSchema();
  try {
    await client.query('BEGIN');
    const value = await fn(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }
}

async function seedPurchase({ marketId, relaisId, qty = 1, supplierUnitRef = 'UNIT-1', soi } = {}) {
  const market = marketId || id();
  const destination = relaisId || id();
  const supplier = id();
  const sku = id();
  const order = id();
  const item = id();
  const po = id();
  const identity = soi === undefined
    ? { provider: 'manual', version: 1, payload: { supplier_sku: supplierUnitRef } }
    : soi;

  await query('INSERT INTO markets(id) VALUES ($1) ON CONFLICT DO NOTHING', [market]);
  await query('INSERT INTO suppliers(id) VALUES ($1)', [supplier]);
  await query('INSERT INTO product_skus(id) VALUES ($1)', [sku]);
  await query(
    'INSERT INTO orders(id, market_id, relais_id, reference, status) VALUES ($1,$2,$3,$4,$5)',
    [order, market, destination, `ORD-${order.slice(0, 8)}`, 'ordered']
  );
  await query('INSERT INTO order_items(id, order_id, sku_id) VALUES ($1,$2,$3)', [item, order, sku]);
  await query(
    `INSERT INTO purchase_orders(
       id, order_id, order_item_id, product_sku_id, supplier_id,
       supplier_unit_ref, supplier_order_identity, qty, status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,'confirmed')`,
    [po, order, item, sku, supplier, supplierUnitRef, identity ? JSON.stringify(identity) : null, qty]
  );
  return { market, destination, supplier, sku, order, item, po };
}

async function advanceToPicked(unitId) {
  return transact(async (client) => {
    for (const state of ['IDENTIFIED', 'QUALITY_CHECKED', 'LOCATED', 'ALLOCATED', 'PICKED']) {
      await transitionPhysicalUnit(client, { unitId, toState: state, locationRef: 'HUB-A1' });
    }
  });
}

beforeAll(async () => {
  await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await pool.query(`CREATE SCHEMA ${schema}`);
  const client = await clientInSchema();
  try {
    await client.query(`
      CREATE TABLE markets (id uuid PRIMARY KEY);
      CREATE TABLE users (id uuid PRIMARY KEY);
      CREATE TABLE suppliers (id uuid PRIMARY KEY);
      CREATE TABLE product_skus (id uuid PRIMARY KEY);
      CREATE TABLE orders (
        id uuid PRIMARY KEY,
        market_id uuid,
        relais_id uuid,
        reference text,
        status text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE order_items (
        id uuid PRIMARY KEY,
        order_id uuid NOT NULL REFERENCES orders(id),
        sku_id uuid REFERENCES product_skus(id),
        quantity integer NOT NULL DEFAULT 1,
        -- migration 117 : lu par le garde de rail des KOMBOX (checkBoxRail)
        requested_transport_rail text CONSTRAINT order_items_requested_transport_rail_check CHECK (requested_transport_rail IN ('SEA_STANDARD', 'AIR_EXPRESS'))
      );
      CREATE TABLE product_suppliers (id uuid PRIMARY KEY);
      CREATE TABLE purchase_orders (
        id uuid PRIMARY KEY,
        order_id uuid REFERENCES orders(id),
        order_item_id uuid REFERENCES order_items(id),
        product_sku_id uuid REFERENCES product_skus(id),
        product_supplier_id uuid REFERENCES product_suppliers(id),
        supplier_id uuid NOT NULL REFERENCES suppliers(id),
        supplier_sku text NOT NULL DEFAULT 'SKU',
        supplier_unit_ref text,
        supplier_order_identity jsonb,
        qty integer,
        received_qty integer NOT NULL DEFAULT 0,
        supplier_unit_price numeric(18,4),
        supplier_currency text,
        status text NOT NULL,
        confirmed_at timestamptz,
        hub_received_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE incidents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        parcel_id uuid,
        order_id uuid,
        order_item_id uuid,
        scan_event_id uuid,
        incident_type text NOT NULL,
        severity text NOT NULL DEFAULT 'medium',
        status text NOT NULL DEFAULT 'open',
        title text,
        description text,
        details jsonb NOT NULL DEFAULT '{}'::jsonb,
        client_impact text NOT NULL DEFAULT 'none',
        client_notified boolean NOT NULL DEFAULT false,
        detected_by uuid,
        detected_source text,
        origin_domain text,
        resolver_domain text,
        resolution_class text,
        due_at timestamptz,
        escalation_level integer NOT NULL DEFAULT 0,
        resolution_type text,
        resolution jsonb,
        resolved_at timestamptz,
        resolved_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE outbox_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        aggregate_type text NOT NULL,
        aggregate_id text NOT NULL,
        aggregate_sequence bigint NOT NULL,
        event_type text NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz,
        attempts integer NOT NULL DEFAULT 0,
        last_error text,
        UNIQUE (aggregate_type, aggregate_id, aggregate_sequence)
      );
    `);
    await client.query(migration233);
    // HUB-001 utilise un schéma isolé au format migration 233.
    // Reproduire les nouvelles colonnes passives du writer 392/393 sans modifier les invariants historiques.
    await client.query('ALTER TABLE hub_physical_units ADD COLUMN order_id uuid, ADD COLUMN bag_plan jsonb');
    await client.query('ALTER TABLE hub_physical_unit_placements ADD COLUMN evidence_method text, ADD COLUMN evidence_code text, ADD COLUMN evidence_ref text');
    await client.query(migration234);
    await client.query(migration309);
    for (const name of ['263_purchase_lines_foundation.sql', '264_purchase_line_progress_view.sql', '265_hub_allocations_purchase_line.sql', '266_purchase_orders_grouped_form.sql']) {
      await client.query(fs.readFileSync(path.join(__dirname, '../../migrations', name), 'utf8').replace(/public\./g, `${schema}.`));
    }
  } finally {
    client.release();
  }
});

afterEach(async () => {
  await query(`TRUNCATE
    hub_custody_events,
    hub_physical_unit_placements,
    hub_physical_units,
    hub_purchase_allocations,
    incidents,
    outbox_events,
    purchase_orders,
    order_items,
    orders,
    product_skus,
    suppliers,
    users,
    markets
    CASCADE`);
});

afterAll(async () => {
  try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
  finally { await pool.end(); }
});

describe('HUB-001 hardening — destination commerciale', () => {
  test('multiple orders same relay accepted; foreign relay refused at placement with zero mutation, then separate boxes close', async () => {
    const market = id();
    const relayA = id();
    const a = await seedPurchase({ marketId: market, relaisId: relayA, supplierUnitRef: 'A' });
    const b = await seedPurchase({ marketId: market, relaisId: id(), supplierUnitRef: 'B' });
    const c = await seedPurchase({ marketId: market, relaisId: relayA, supplierUnitRef: 'C' });
    const inbound = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-SAME-MARKET-DIFF-DEST',
      contents: [a,b,c].map(p => ({ purchase_order_id: p.po, quantity: 1 })),
    }));
    expect(inbound.quarantined).toBe(false);
    expect(inbound.allocations).toHaveLength(3);
    await advanceToPicked(inbound.unit.id);
    // The independent PG closing invariant is retained for mixed inbound.
    await expect(transact(client => transitionPhysicalUnit(client, {
      unitId: inbound.unit.id, toState: 'PACKED',
    }))).rejects.toThrow(/hub_outbound_destination_not_homogeneous/);

    const makeBox = reference => transact(client => createPhysicalUnit(client, {
      reference, unitType: 'MARKET_PARCEL', initialState: 'RECEIVED',
    }));
    const first = await makeBox('OUT-RELAY-A');
    const second = await makeBox('OUT-RELAY-B');
    await advanceToPicked(first.id);
    await advanceToPicked(second.id);
    const allocationFor = p => inbound.allocations.find(x => String(x.allocation.order_id) === String(p.order)).allocation.id;
    const move = (p, target) => transact(client => moveAllocationQuantity(client, {
      fromUnitId: inbound.unit.id, toUnitId: target.id,
      allocationId: allocationFor(p), quantity: 1, operationType: 'SPLIT',
    }));
    const snapshot = async () => ({
      placements: (await query('SELECT id, physical_unit_id, allocation_id, quantity, removed_at FROM hub_physical_unit_placements ORDER BY id')).rows,
      custody: (await query('SELECT COUNT(*)::integer AS n FROM hub_custody_events')).rows[0].n,
      units: (await query('SELECT id,state,market_id FROM hub_physical_units ORDER BY id')).rows,
    });
    await move(a, first);
    const before = await snapshot();
    await expect(move(b, first)).rejects.toMatchObject({code:'HUB_BOX_RELAY_MISMATCH'});
    expect(await snapshot()).toEqual(before);
    await move(c, first);
    await move(b, second);
    for (const box of [first,second]) {
      await transact(client => transitionPhysicalUnit(client, {unitId:box.id,toState:'PACKED'}));
    }
    const contents = async box => (await query(`
      SELECT a.order_id,a.destination_ref,p.quantity
      FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id
      WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL ORDER BY a.order_id`,[box.id])).rows;
    expect((await contents(first)).map(x=>x.order_id).sort()).toEqual([a.order,c.order].sort());
    expect(await contents(first)).toEqual(expect.arrayContaining([
      expect.objectContaining({order_id:a.order,destination_ref:'relais:'+relayA,quantity:1}),
      expect.objectContaining({order_id:c.order,destination_ref:'relais:'+relayA,quantity:1}),
    ]));
    expect(await contents(second)).toEqual([{order_id:b.order,destination_ref:'relais:'+b.destination,quantity:1}]);
    const {rows:states}=await query('SELECT state,market_id FROM hub_physical_units WHERE id=ANY($1::uuid[])',[ [first.id,second.id] ]);
    expect(states).toHaveLength(2);
    expect(states.every(x=>x.state==='PACKED'&&x.market_id===market)).toBe(true);
  });
});

describe('HUB-001 hardening — quarantaine gouvernée F2/F3', () => {
  test('orphan non-destructive quarantine is rejected at commit', async () => {
    await expect(transact((client) => createPhysicalUnit(client, {
      reference: 'ORPHAN-QUARANTINE',
      unitType: 'SUPPLIER_PACKAGE',
      initialState: 'QUARANTINED',
    }))).rejects.toThrow(/hub_quarantine_incident_required/);

    expect((await query("SELECT COUNT(*)::integer AS n FROM hub_physical_units WHERE reference='ORPHAN-QUARANTINE'")).rows[0].n)
      .toBe(0);
  });

  test('missing SOI creates durable Purchasing incident and cannot release while OPEN', async () => {
    const purchase = await seedPurchase({ soi: null });
    const result = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-MISSING-SOI',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));

    expect(result.quarantined).toBe(true);
    expect(result.reason_code).toBe('HUB_SUPPLIER_IDENTITY_UNRESOLVABLE');
    expect(result.incident).toMatchObject({
      incident_type: 'reconciliation_error',
      status: 'open',
      origin_domain: 'PURCHASING',
      resolver_domain: 'PURCHASING',
      resolution_class: 'UPSTREAM_TRUTH',
    });
    expect(result.incident.due_at).toBeTruthy();
    expect(result.incident.details).toMatchObject({
      type: 'hub_purchase_identity_conflict',
      physical_unit_id: String(result.unit.id),
      purchase_order_id: String(purchase.po),
    });

    await expect(query(
      "UPDATE hub_physical_units SET state='RECEIVED' WHERE id=$1",
      [result.unit.id]
    )).rejects.toThrow(/hub_quarantine_incident_active/);
  });

  test('authoritative SOI correction + F3 revalidation resolves incident and materializes the same physical unit', async () => {
    const purchase = await seedPurchase({ soi: null });
    const quarantined = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-REVALIDATE-SOI',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));

    await query(
      `UPDATE purchase_orders
          SET supplier_order_identity=$2::jsonb
        WHERE id=$1`,
      [purchase.po, JSON.stringify({ provider: 'manual', version: 1, payload: { supplier_sku: 'UNIT-1' } })]
    );

    const result = await transact((client) => revalidateQuarantinedInbound(client, {
      unitId: quarantined.unit.id,
      incidentId: quarantined.incident.id,
      notes: 'SOI corrected by Purchasing',
    }));

    expect(result.resolved).toBe(true);
    expect(result.unit.state).toBe('RECEIVED');
    expect(result.allocations).toHaveLength(1);

    const { rows: [incident] } = await query(
      'SELECT status, resolution_type, resolver_domain FROM incidents WHERE id=$1',
      [quarantined.incident.id]
    );
    expect(incident).toEqual({
      status: 'resolved',
      resolution_type: 'auto_resolved',
      resolver_domain: 'PURCHASING',
    });

    const { rows: [placement] } = await query(
      `SELECT p.quantity, a.purchase_order_id
         FROM hub_physical_unit_placements p
         JOIN hub_purchase_allocations a ON a.id=p.allocation_id
        WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL`,
      [quarantined.unit.id]
    );
    expect(Number(placement.quantity)).toBe(1);
    expect(String(placement.purchase_order_id)).toBe(String(purchase.po));
  });

  test('destructive outcome may quarantine without repair incident and remains terminal', async () => {
    const purchase = await seedPurchase();
    const inbound = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-DESTRUCTIVE',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));

    const outcome = await transact((client) => recordPhysicalUnitOutcome(client, {
      unitId: inbound.unit.id,
      outcomeType: 'DESTROYED',
    }));
    expect(outcome.unit).toMatchObject({ state: 'QUARANTINED', outcome_type: 'DESTROYED' });
    expect((await query('SELECT COUNT(*)::integer AS n FROM incidents')).rows[0].n).toBe(0);

    await expect(query(
      "UPDATE hub_physical_units SET state='RECEIVED' WHERE id=$1",
      [inbound.unit.id]
    )).rejects.toThrow(/hub_destructive_outcome_quarantine_terminal/);
  });

  test('lot 6 (C2) : un remplacement arrivé avant la déclaration de perte sort de quarantaine après la perte', async () => {
    const purchase = await seedPurchase();
    const original = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-REVAL-ORIGINAL',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));
    const early = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-REVAL-EARLY',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));
    expect(early).toMatchObject({ quarantined: true, reason_code: 'HUB_ALLOCATION_OVERRECEIVED' });

    await transact((client) => recordPhysicalUnitOutcome(client, { unitId: original.unit.id, outcomeType: 'LOST' }));

    const result = await transact((client) => revalidateQuarantinedInbound(client, {
      unitId: early.unit.id,
      incidentId: early.incident.id,
      notes: 'Perte de l\u2019unité d\u2019origine déclarée',
    }));
    expect(result.resolved).toBe(true);
    expect(result.unit.state).toBe('RECEIVED');
  });

  test('lot 6 (C2) : une unité perdue ne compte plus comme reçue, son remplacement n\u2019est pas mis en quarantaine', async () => {
    const purchase = await seedPurchase();
    const first = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-LOST-ORIGINAL',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));
    expect(first.quarantined).toBeFalsy();

    // Sans perte déclarée, une seconde réception de la même quantité reste un sur-reçu (garde inchangée).
    const over = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-LOST-OVER',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));
    expect(over).toMatchObject({ quarantined: true, reason_code: 'HUB_ALLOCATION_OVERRECEIVED' });

    await transact((client) => recordPhysicalUnitOutcome(client, { unitId: first.unit.id, outcomeType: 'LOST' }));

    const replacement = await transact((client) => receiveSupplierPackage(client, {
      reference: 'IN-LOST-REPLACEMENT',
      contents: [{ purchase_order_id: purchase.po, quantity: 1 }],
    }));
    expect(replacement.quarantined).toBeFalsy();
    expect(replacement.unit.state).not.toBe('QUARANTINED');

    // Seule la matière utilisable est comptée (même définition que v_purchase_line_progress, migration 306).
    const { rows: [usable] } = await query(
      `SELECT COALESCE(SUM(p.quantity), 0)::integer AS usable
         FROM hub_physical_unit_placements p
         JOIN hub_physical_units u ON u.id = p.physical_unit_id
        WHERE p.removed_at IS NULL AND u.outcome_type IS NULL AND u.state NOT IN ('QUARANTINED', 'SUPERSEDED')`
    );
    expect(usable.usable).toBe(1);
  });
});
