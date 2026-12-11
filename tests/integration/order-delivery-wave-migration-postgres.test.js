'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration order-delivery-wave-migration-postgres.test.js
 * @brief Executes migration 426 against a disposable PostgreSQL 16 database, never shared staging.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { randomUUID } = require('crypto');
const referenceV2 = require('../../services/order-reference-v2');

jest.setTimeout(30000);
const isolated = process.env.KOMERCE_ORDER_WAVE_PG_ISOLATED === '1' && !!process.env.DATABASE_URL;
const describeDb = isolated ? describe : describe.skip;

describeDb('migration 426 — real PostgreSQL transactional smoke', () => {
  let pg;
  const mkt = '11111111-1111-4111-8111-111111111111';
  const relay1 = '22222222-2222-4222-8222-222222222221';
  const relay2 = '22222222-2222-4222-8222-222222222222';
  const rec1 = '33333333-3333-4333-8333-333333333331';
  const rec2 = '33333333-3333-4333-8333-333333333332';
  const buyer = '44444444-4444-4444-8444-444444444444';

  beforeAll(async () => {
    pg = new Client({ connectionString: process.env.DATABASE_URL });
    await pg.connect();
    await pg.query('BEGIN');
    // This CI-only database starts EMPTY. We intentionally create only the
    // prerequisite identities so no dependency on a shared staging dump exists.
    await pg.query('CREATE TABLE public.users (id uuid PRIMARY KEY)');
    await pg.query('CREATE TABLE public.markets (id uuid PRIMARY KEY, code text NOT NULL UNIQUE)');
    await pg.query('CREATE TABLE public.relais (id uuid PRIMARY KEY, market_id uuid NOT NULL, name text NOT NULL, is_active boolean NOT NULL DEFAULT TRUE)');
    await pg.query('CREATE TABLE public.recipients (id uuid PRIMARY KEY, user_id uuid NOT NULL, relais_id uuid NOT NULL)');
    await pg.query('CREATE TABLE public.orders (id uuid PRIMARY KEY, reference text UNIQUE NOT NULL, user_id uuid, recipient_id uuid, market_id uuid, relais_id uuid, status text NOT NULL DEFAULT \'ordered\')');
    const sql = fs.readFileSync(path.join(__dirname, '../../migrations/426_order_delivery_waves.sql'),'utf8');
    await pg.query(sql);
    await pg.query(sql); // idempotence of schema migration
    await pg.query('CREATE TABLE public.order_items (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), quantity integer NOT NULL CHECK(quantity>0), fulfillment_source text NOT NULL DEFAULT \'IMPORT\')');
    await pg.query('CREATE TABLE public.hub_purchase_allocations (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), order_item_id uuid NOT NULL REFERENCES order_items(id), market_id uuid NOT NULL)');
    await pg.query('CREATE TABLE public.hub_scan_labels (id uuid PRIMARY KEY, allocation_id uuid REFERENCES hub_purchase_allocations(id), target_type text NOT NULL, market_id uuid NOT NULL, relais_id uuid NOT NULL)');
    const v2sql = fs.readFileSync(path.join(__dirname, '../../migrations/472_order_article_reference_v2.sql'),'utf8');
    await pg.query(v2sql);
    await pg.query(v2sql); // additive and repeatable before any V2 emission
    await pg.query('CREATE TABLE public.parcels (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), relais_id uuid, cancelled_at timestamptz)');
    await pg.query('CREATE TABLE public.parcel_items (id uuid PRIMARY KEY, parcel_id uuid NOT NULL REFERENCES parcels(id), order_item_id uuid NOT NULL REFERENCES order_items(id), quantity integer NOT NULL, qty_received integer NOT NULL DEFAULT 0, qty_shipped integer NOT NULL DEFAULT 0, qty_collected integer NOT NULL DEFAULT 0)');
    await pg.query('CREATE TABLE public.scans (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), parcel_id uuid REFERENCES parcels(id), step text NOT NULL, scanned_by uuid, pickup_relais_id uuid)');
    await pg.query('CREATE TABLE public.hub_scan_label_box_scans (label_id uuid NOT NULL REFERENCES hub_scan_labels(id), allocation_id uuid NOT NULL REFERENCES hub_purchase_allocations(id), box_unit_id uuid NOT NULL, removed_at timestamptz)');
    await pg.query('CREATE TABLE public.international_shipment_hub_units (shipment_id uuid NOT NULL, physical_unit_id uuid NOT NULL)');
    await pg.query('CREATE TABLE public.international_shipment_relay_receipts (id uuid PRIMARY KEY, shipment_id uuid NOT NULL, order_item_id uuid NOT NULL REFERENCES order_items(id), box_unit_id uuid, relais_id uuid NOT NULL, expected_qty integer NOT NULL, received_qty integer NOT NULL)');
    for (const migration of ['460_pickup_client_sessions.sql','473_order_reference_v2_relay_receipts.sql','474_order_reference_v2_pickup.sql']) {
      const sql=fs.readFileSync(path.join(__dirname,'../../migrations',migration),'utf8');
      await pg.query(sql);
      await pg.query(sql);
    }
    await pg.query('INSERT INTO public.users (id) VALUES ($1)', [buyer]);
    await pg.query('INSERT INTO public.markets (id,code) VALUES ($1,$2)', [mkt,'CM']);
    await pg.query('INSERT INTO public.relais (id,market_id,name,short_code) VALUES ($1,$3,\'Yaounde Centre\',\'YA01\'),($2,$3,\'Yaounde Est\',\'YA02\')', [relay1, relay2, mkt]);
    await pg.query('INSERT INTO public.recipients (id,user_id,relais_id) VALUES ($1,$3,$4),($2,$3,$4)',[rec1,rec2,buyer,relay1]);
  });
  afterAll(async () => {
    if (pg) {
      await pg.query('ROLLBACK').catch(() => {});
      await pg.end().catch(() => {});
    }
  });
  async function expectConflict(sql, params, errorCode) {
    await pg.query('SAVEPOINT migration_expected_failure');
    let thrown;
    try { await pg.query(sql,params); } catch (error) { thrown = error; }
    await pg.query('ROLLBACK TO SAVEPOINT migration_expected_failure');
    if (!thrown) throw new Error('A PostgreSQL constraint was bypassed');
    expect(thrown.code).toBe(errorCode);
  }
  test('stable name-derived relay codes are unique per market and support YA10', async () => {
    await expectConflict('UPDATE public.relais SET short_code=\'YA01\' WHERE id=$1',[relay2],'23505');
    await pg.query('UPDATE public.relais SET short_code=\'YA10\' WHERE id=$1',[relay2]);
    await expectConflict('UPDATE public.relais SET short_code=\'YA00\' WHERE id=$1',[relay2],'23514');
  });
  test('a recipient has one open wave and 3-character codes do not collide in one relay', async () => {
    const x = await pg.query('INSERT INTO public.order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES ($1,$2,$3,$4) RETURNING id',[rec1,mkt,relay1,'B7Q']);
    const waveId=x.rows[0].id;
    await expectConflict('INSERT INTO public.order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES ($1,$2,$3,$4)',[rec1,mkt,relay1,'F6T'],'23505');
    await expectConflict('INSERT INTO public.order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES ($1,$2,$3,$4)',[rec2,mkt,relay1,'B7Q'],'23505');
    await pg.query('INSERT INTO public.order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES ($1,$2,$3,$4)',[rec2,mkt,relay1,'F6T']);
    await pg.query('INSERT INTO public.orders (id,reference,delivery_wave_id) VALUES ($1,$2,$3)', ['55555555-5555-4555-8555-555555555555','CM-YA01-B7Q01',waveId]);
    await pg.query('UPDATE public.order_delivery_waves SET closed_at=now(),close_reason=\'FIRST_HANDOFF\' WHERE id=$1',[waveId]);
    await pg.query('INSERT INTO public.order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES ($1,$2,$3,$4)',[rec1,mkt,relay1,'H5T']);
    const allocated=await pg.query('UPDATE public.order_delivery_waves SET next_order_number=next_order_number+1, planned_units=planned_units+3 WHERE id=$1 RETURNING next_order_number,planned_units',[waveId]);
    expect(allocated.rows[0]).toMatchObject({next_order_number:2,planned_units:3});
    const result=await pg.query('SELECT count(*)::int AS count FROM public.order_delivery_waves WHERE subject_recipient_id=$1',[rec1]);
    expect(result.rows[0].count).toBe(2);
  });
  test('V2: transactional roots and global ordinal across multiple lines and receipt allocations', async()=>{
    const rec3=randomUUID();
    await pg.query('INSERT INTO recipients(id,user_id,relais_id) VALUES($1,$2,$3)',[rec3,buyer,relay1]);
    const wave=(await pg.query('INSERT INTO order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES($1,$2,$3,$4) RETURNING id',
      [rec3,mkt,relay1,'B:'+randomUUID().replace(/-/g,'')])).rows[0].id;
    const scope={marketId:mkt,relaisId:relay1,marketCode:'CM',relayCode:'YA01',letter:'B'};
    const root1=await referenceV2.reserveRoot(pg,scope);
    const root2=await referenceV2.reserveRoot(pg,scope);
    expect(root1.reference).not.toBe(root2.reference);
    expect(root1.letter).toBe(root2.letter);
    expect(referenceV2.isMixedCode(root1.root.slice(1))).toBe(true);
    expect(referenceV2.isMixedCode(root2.root.slice(1))).toBe(true);
    // An uncommitted reservation must roll back with the checkout transaction.
    const cursorBefore=(await pg.query('SELECT next_index,code_offset FROM order_reference_v2_cursors WHERE market_id=$1 AND relais_id=$2 AND letter=$3',[mkt,relay1,'B'])).rows[0];
    await pg.query('SAVEPOINT v2_root_rollback');
    const abandoned=await referenceV2.reserveRoot(pg,scope);
    await pg.query('ROLLBACK TO SAVEPOINT v2_root_rollback');
    const cursorAfter=(await pg.query('SELECT next_index,code_offset FROM order_reference_v2_cursors WHERE market_id=$1 AND relais_id=$2 AND letter=$3',[mkt,relay1,'B'])).rows[0];
    expect(cursorAfter).toEqual(cursorBefore);
    // No commercial reference was emitted: reallocation of this rolled-back slot is safe.
    expect((await referenceV2.reserveRoot(pg,scope)).reference).toBe(abandoned.reference);
    await expectConflict('UPDATE order_reference_v2_cursors SET next_index=next_index+2 WHERE market_id=$1 AND relais_id=$2 AND letter=$3',[mkt,relay1,'B'],'23514');
    const orderId=randomUUID(), item1=randomUUID(), item2=randomUUID();
    await pg.query('INSERT INTO orders(id,reference,user_id,recipient_id,market_id,relais_id,delivery_wave_id,reference_v2_unit_count) VALUES($1,$2,$3,$4,$5,$6,$7,3)',
      [orderId,root1.reference,buyer,rec3,mkt,relay1,wave]);
    await pg.query('INSERT INTO order_items(id,order_id,quantity) VALUES($1,$3,2),($2,$3,1)',[item1,item2,orderId]);
    await referenceV2.reserveOrderUnits(pg,{orderId,orderItemId:item1,firstOrdinal:1,quantity:2});
    await referenceV2.reserveOrderUnits(pg,{orderId,orderItemId:item2,firstOrdinal:3,quantity:1});
    await pg.query('SET CONSTRAINTS order_reference_v2_checkout_guard, order_reference_v2_line_coverage_guard IMMEDIATE');
    await pg.query('SET CONSTRAINTS order_reference_v2_checkout_guard, order_reference_v2_line_coverage_guard DEFERRED');
    const allocated=(await pg.query('SELECT ordinal,item_ordinal,order_item_id FROM order_reference_units WHERE order_id=$1 ORDER BY ordinal',[orderId])).rows;
    expect(allocated.map(row=>Number(row.ordinal))).toEqual([1,2,3]);
    expect(allocated.map(row=>row.order_item_id)).toEqual([item1,item1,item2]);
    // Two physical allocations for one sold line: both allocation-local
    // labels may have ordinal 1; V2 must assign different order ordinals.
    const labels=[];
    for(const line of [item1,item1,item2]){
      const allocationId=randomUUID(), labelId=randomUUID();
      await pg.query('INSERT INTO hub_purchase_allocations(id,order_id,order_item_id,market_id) VALUES($1,$2,$3,$4)',[allocationId,orderId,line,mkt]);
      await pg.query("INSERT INTO hub_scan_labels(id,allocation_id,target_type,market_id,relais_id) VALUES($1,$2,'ARTICLE',$3,$4)",[labelId,allocationId,mkt,relay1]);
      labels.push({line,labelId});
    }
    await expectConflict('INSERT INTO order_reference_unit_labels(order_id,order_item_id,ordinal,label_id) VALUES($1,$2,3,$3)',[orderId,item2,labels[0].labelId],'23514');
    const bound=[];
    for(const {line,labelId} of labels) bound.push(await referenceV2.bindHubLabel(pg,{orderId,orderItemId:line,labelId,parentReference:root1.reference}));
    expect(bound.map(x=>x.article_reference)).toEqual([1,2,3].map(n=>referenceV2.buildUnitReference(root1.reference,n)));
    expect(await referenceV2.bindHubLabel(pg,{orderId,orderItemId:item1,labelId:labels[0].labelId,parentReference:root1.reference})).toEqual(bound[0]);
    await expectConflict('UPDATE orders SET reference=$2 WHERE id=$1',[orderId,root2.reference],'23514');
    await expectConflict('UPDATE orders SET reference_v2_unit_count=4 WHERE id=$1',[orderId],'23514');
    await expectConflict('UPDATE order_items SET quantity=3 WHERE id=$1',[item1],'23514');
    await expectConflict('DELETE FROM order_reference_units WHERE order_id=$1 AND ordinal=1',[orderId],'23514');
    await expectConflict('DELETE FROM order_reference_unit_labels WHERE order_id=$1 AND ordinal=1',[orderId],'23514');
    await expectConflict('DELETE FROM order_reference_v2_cursors WHERE market_id=$1 AND relais_id=$2 AND letter=$3',[mkt,relay1,'B'],'23514');
    // Later order line insertion may not expand the frozen sold quantity.
    await pg.query('SAVEPOINT v2_late_line');
    await pg.query('INSERT INTO order_items(id,order_id,quantity) VALUES($1,$2,1)',[randomUUID(),orderId]);
    let failure;
    try{await pg.query('SET CONSTRAINTS order_reference_v2_line_coverage_guard IMMEDIATE');}catch(e){failure=e;}
    await pg.query('ROLLBACK TO SAVEPOINT v2_late_line');
    expect(failure?.code).toBe('23514');
    // Explicit partial checkout failure is rolled back, not counted as emitted.
    await pg.query('SAVEPOINT v2_incomplete');
    const invalidId=randomUUID();
    await pg.query('INSERT INTO orders(id,reference,user_id,recipient_id,market_id,relais_id,delivery_wave_id,reference_v2_unit_count) VALUES($1,$2,$3,$4,$5,$6,$7,1)',
      [invalidId,root2.reference,buyer,rec3,mkt,relay1,wave]);
    let incomplete;
    try{await pg.query('SET CONSTRAINTS order_reference_v2_checkout_guard IMMEDIATE');}catch(e){incomplete=e;}
    await pg.query('ROLLBACK TO SAVEPOINT v2_incomplete');
    expect(incomplete?.code).toBe('23514');
    expect((await pg.query('SELECT id FROM orders WHERE id=$1',[invalidId])).rows).toHaveLength(0);
    // Historical reference remains readable and has no V2 count.
    expect((await pg.query("SELECT reference,reference_v2_unit_count FROM orders WHERE reference='CM-YA01-B7Q01'")).rows[0])
      .toEqual({reference:'CM-YA01-B7Q01',reference_v2_unit_count:null});
  });

  test('V2: exact partial receipt and handoff, imported and local, with transactional SQL guards', async()=>{
    const rec=randomUUID(),order=randomUUID(),item=randomUUID(),local=randomUUID(),shipment=randomUUID(),box=randomUUID();
    await pg.query('INSERT INTO recipients(id,user_id,relais_id) VALUES($1,$2,$3)',[rec,buyer,relay1]);
    const wave=(await pg.query('INSERT INTO order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES($1,$2,$3,$4) RETURNING id',[rec,mkt,relay1,'C:'+randomUUID().replace(/-/g,'')])).rows[0].id;
    const root=await referenceV2.reserveRoot(pg,{marketId:mkt,relaisId:relay1,marketCode:'CM',relayCode:'YA01',letter:'C'});
    await pg.query('INSERT INTO orders(id,reference,user_id,recipient_id,market_id,relais_id,delivery_wave_id,reference_v2_unit_count) VALUES($1,$2,$3,$4,$5,$6,$7,3)',[order,root.reference,buyer,rec,mkt,relay1,wave]);
    await pg.query("INSERT INTO order_items(id,order_id,quantity,fulfillment_source) VALUES($1,$3,2,'IMPORT'),($2,$3,1,'LOCAL_STOCK')",[item,local,order]);
    await referenceV2.reserveOrderUnits(pg,{orderId:order,orderItemId:item,firstOrdinal:1,quantity:2});
    await referenceV2.reserveOrderUnits(pg,{orderId:order,orderItemId:local,firstOrdinal:3,quantity:1});
    await pg.query('SET CONSTRAINTS order_reference_v2_checkout_guard, order_reference_v2_line_coverage_guard IMMEDIATE');
    await pg.query('SET CONSTRAINTS order_reference_v2_checkout_guard, order_reference_v2_line_coverage_guard DEFERRED');
    const allocation=randomUUID(),labels=[randomUUID(),randomUUID()];
    await pg.query('INSERT INTO hub_purchase_allocations(id,order_id,order_item_id,market_id) VALUES($1,$2,$3,$4)',[allocation,order,item,mkt]);
    await pg.query('INSERT INTO international_shipment_hub_units VALUES($1,$2)',[shipment,box]);
    for (const label of labels) {
      await pg.query("INSERT INTO hub_scan_labels(id,allocation_id,target_type,market_id,relais_id) VALUES($1,$2,'ARTICLE',$3,$4)",[label,allocation,mkt,relay1]);
      await referenceV2.bindHubLabel(pg,{orderId:order,orderItemId:item,labelId:label,parentReference:root.reference});
      await pg.query('INSERT INTO hub_scan_label_box_scans(label_id,allocation_id,box_unit_id) VALUES($1,$2,$3)',[label,allocation,box]);
    }
    const receipt=randomUUID();
    await pg.query('INSERT INTO international_shipment_relay_receipts VALUES($1,$2,$3,$4,$5,2,1)',[receipt,shipment,item,box,relay1]);
    const received=await referenceV2.bindImportReceiptUnits(pg,{orderId:order,orderItemId:item,parentReference:root.reference,receiptId:receipt,quantity:1,labelIds:[labels[1]]});
    expect(received).toEqual([referenceV2.projectUnit(root.reference,2)]);
    await pg.query('SET CONSTRAINTS order_reference_v2_receipt_coverage_guard, order_reference_v2_unit_receipt_coverage_guard IMMEDIATE');
    await expectConflict('INSERT INTO order_reference_unit_receipts(order_id,order_item_id,ordinal,shipment_receipt_id) VALUES($1,$2,1,$3)',[order,item,receipt],'23514');
    await pg.query('SET CONSTRAINTS order_reference_v2_receipt_coverage_guard, order_reference_v2_unit_receipt_coverage_guard DEFERRED');
    const parcel=randomUUID(),line=randomUUID(),localParcel=randomUUID(),localLine=randomUUID(),localScan=randomUUID();
    await pg.query('INSERT INTO parcels(id,order_id,relais_id) VALUES($1,$3,$4),($2,$3,$4)',[parcel,localParcel,order,relay1]);
    await pg.query('INSERT INTO parcel_items(id,parcel_id,order_item_id,quantity,qty_received,qty_shipped) VALUES($1,$2,$3,2,1,2),($4,$5,$6,1,1,0)',[line,parcel,item,localLine,localParcel,local]);
    await pg.query("INSERT INTO scans(id,order_id,parcel_id,step,scanned_by) VALUES($1,$2,$3,'relais_received',$4)",[localScan,order,localParcel,buyer]);
    expect(await referenceV2.bindLocalReceiptUnits(pg,{orderId:order,orderItemId:local,parentReference:root.reference,scanId:localScan,quantity:1})).toEqual([referenceV2.projectUnit(root.reference,3)]);
    await expectConflict('UPDATE parcel_items SET qty_collected=1 WHERE id=$1',[line],'23514');
    const session=(await pg.query("INSERT INTO pickup_client_sessions(user_id,relais_id,token_hash,code_hash,status,expires_at,opened_by) VALUES($1,$2,$3,$4,'OPEN',now()+interval '1 hour',$1) RETURNING id",[buyer,relay1,'a'.repeat(64),'b'.repeat(64)])).rows[0].id;
    const insert='INSERT INTO pickup_client_session_items(session_id,order_id,order_item_id,label_id,scanned_by,reference_ordinal) VALUES($1,$2,$3,$4,$5,$6)';
    await expectConflict(insert,[session,order,item,labels[0],buyer,1],'23514');
    await expectConflict(insert,[session,order,item,labels[0],buyer,2],'23514');
    await pg.query(insert,[session,order,item,labels[1],buyer,2]);
    await expectConflict(insert,[session,order,item,labels[1],buyer,2],'23505');
    await pg.query(insert,[session,order,local,null,buyer,3]);
    await pg.query("UPDATE pickup_client_sessions SET status='CONSUMED' WHERE id=$1",[session]);
    const scan=randomUUID();
    await pg.query("INSERT INTO scans(id,order_id,step,scanned_by,pickup_relais_id) VALUES($1,$2,'collected',$3,$4)",[scan,order,buyer,relay1]);
    const handed=await referenceV2.bindPickupCollectionProof(pg,{order:{id:order,reference:root.reference,user_id:buyer,relais_id:relay1},sessionId:session,scanId:scan,units:[{order_item_id:item,quantity:1},{order_item_id:local,quantity:1}]});
    expect(handed).toEqual([2,3].map(n=>referenceV2.projectUnit(root.reference,n)));
    await pg.query('UPDATE parcel_items SET qty_collected=1 WHERE id=ANY($1::uuid[])',[[line,localLine]]);
    await expectConflict('UPDATE parcel_items SET qty_collected=2 WHERE id=$1',[line],'23514');
    await expectConflict("UPDATE orders SET status='collected' WHERE id=$1",[order],'23514');
    await expectConflict('DELETE FROM pickup_client_session_items WHERE session_id=$1',[session],'23514');
    await pg.query('SET CONSTRAINTS pickup_v2_consumed_session_guard IMMEDIATE');
    await pg.query('SET CONSTRAINTS pickup_v2_consumed_session_guard DEFERRED');
    expect((await pg.query('SELECT reference_ordinal,collection_scan_id FROM pickup_client_session_items WHERE session_id=$1 ORDER BY reference_ordinal',[session])).rows).toEqual([{reference_ordinal:2,collection_scan_id:scan},{reference_ordinal:3,collection_scan_id:scan}]);
  });
});

// Separate committed fixture only in the existing isolated technical PG job.
// No connection to staging and no parallel business recipe.
describeDb('V2 cursor concurrency across real PostgreSQL sessions',()=>{
  test('four concurrent allocators reserve 32 distinct roots in one market/relay/letter',async()=>{
    const schema='v2_cursor_'+randomUUID().replace(/-/g,'');
    const clients=Array.from({length:4},()=>new Client({connectionString:process.env.DATABASE_URL}));
    const m=randomUUID(),relay=randomUUID(),scope={marketId:m,relaisId:relay,marketCode:'KM',relayCode:'MO01',letter:'B'};
    try{
      await Promise.all(clients.map(c=>c.connect()));
      await clients[0].query('CREATE SCHEMA '+schema);
      await clients[0].query('CREATE TABLE '+schema+'.order_reference_v2_cursors(market_id uuid,relais_id uuid,letter text,next_index integer,code_offset integer,PRIMARY KEY(market_id,relais_id,letter))');
      for(const c of clients)await c.query('SET search_path TO '+schema+',public');
      const roots=(await Promise.all(clients.map(async c=>{
        const out=[];
        for(let i=0;i<8;i++){
          await c.query('BEGIN');
          try{out.push((await referenceV2.reserveRoot(c,scope)).reference);await c.query('COMMIT');}
          catch(e){await c.query('ROLLBACK');throw e;}
        }
        return out;
      }))).flat();
      expect(new Set(roots).size).toBe(32);
      const cursor=(await clients[0].query('SELECT next_index,code_offset FROM order_reference_v2_cursors')).rows[0];
      expect(cursor.next_index).toBeGreaterThanOrEqual(32);
      const expected=[];
      for(let i=0;i<cursor.next_index;i++){
        const code=referenceV2.encodeSlot(i,cursor.code_offset);
        if(referenceV2.isMixedCode(code)) expected.push('KM-MO01-B'+code+'00');
      }
      expect(new Set(roots)).toEqual(new Set(expected));
    }finally{
      for(const c of clients)await c.query('ROLLBACK').catch(()=>{});
      await clients[0].query('DROP SCHEMA IF EXISTS '+schema+' CASCADE').catch(()=>{});
      await Promise.all(clients.map(c=>c.end().catch(()=>{})));
    }
  });
});
