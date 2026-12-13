'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration hub-v42-multi-po-kombox-postgres.test.js
 * @brief V42 : fixtures ART-0003 / KM-PO-0090 et ART-0006 / KM-PO-0091 placés par les services canoniques dans la même KOMBOX KM-AJ01-M-001 (même marché, même relais, même rail), sans attendre la PO complète ; une PO répartie sur deux KOMBOX ; refus d'un autre relais ; poids positif à la fermeture ; lecture PO vers KOMBOX et KOMBOX vers PO.
 */

jest.setTimeout(60000);

if (!process.env.DATABASE_URL) {
  describe.skip('V42 multi-PO KOMBOX (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const identity = require('../../services/hub-physical-identity');

  describe('V42 : deux PO dans la même KOMBOX, une PO sur deux KOMBOX', () => {
    const id = () => crypto.randomUUID();
    const q = (sql, params) => db.query(sql, params);
    const tag = `V42-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`.toUpperCase();
    const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const alias = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
    let km; let user; let relais1; let relais2;
    const boxes = {}; const alloc = {}; const po = {}; const inbound = {}; const codes = {};

    async function fixture(fn) {
      const client = await db.getClient();
      try { await client.query("SET session_replication_role='replica'"); await fn(client); }
      finally { await client.query("SET session_replication_role='origin'"); client.release(); }
    }
    const fill = (key, toUnitId, code) => db.withTransaction((c) => identity.moveAllocationQuantity(c, {
      fromUnitId: inbound[key], toUnitId, allocationId: alloc[key], quantity: 1, operationType: 'REPACK', evidenceMethod: 'SCAN', evidenceCode: code, actorId: user,
    }));
    const boxOfPo = async (poId) => (await q(
      `SELECT DISTINCT u.reference FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id
         JOIN hub_physical_units u ON u.id = p.physical_unit_id AND u.unit_type = 'MARKET_PARCEL'
        WHERE a.purchase_order_id = $1 AND p.removed_at IS NULL ORDER BY u.reference`, [poId])).rows.map((r) => r.reference);
    const posOfBox = async (boxId) => (await q(
      `SELECT DISTINCT a.purchase_order_id FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id
        WHERE p.physical_unit_id = $1 AND p.removed_at IS NULL`, [boxId])).rows.map((r) => r.purchase_order_id).sort();

    async function seedArticle(c, key, { relaisId, units, label }) {
      const orderId = id(); const itemId = id(); const productId = id(); const skuId = id(); const supplier = id();
      po[key] = id(); alloc[key] = id(); inbound[key] = id(); codes[key] = [];
      await c.query(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
                     VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',10000,20)`, [orderId, user, relaisId, km, `${tag}-${key}-O`]);
      await c.query("INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'SKU')", [productId, `${label} ${tag}`]);
      await c.query("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `S ${key} ${tag}`]);
      const ident = { provider: 'local', version: 1, payload: { supplier_sku: `${tag}-${key}` } };
      await c.query(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
                     VALUES($1,$2,$3,0,true,'SUPPLIER',$4,$5,$6::jsonb)`, [skuId, productId, `${tag}-${key}-SKU`, `${tag}-${key}`, `${tag}-${key}-U`, JSON.stringify(ident)]);
      await c.query("INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,sku_id,fulfillment_source) VALUES($1,$2,$3,$4,10000,$5,'IMPORT')", [itemId, orderId, productId, units, skuId]);
      await c.query(`INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku)
                     VALUES($1,NULL,$2,'hub_received','manual','DXB',$3,NULL,NULL)`, [po[key], supplier, km]);
      await c.query(`INSERT INTO hub_purchase_allocations(id,purchase_order_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref)
                     VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)`, [alloc[key], po[key], orderId, itemId, skuId, supplier, `${tag}-${key}-U`, JSON.stringify(ident), units, km, `relais:${relaisId}`]);
      await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'SUPPLIER_PACKAGE','RECEIVED',$3)", [inbound[key], `${tag}-IN-${key}`, km]);
      await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,$3,'RECEIVE')", [inbound[key], alloc[key], units]);
      for (let n = 1; n <= units; n += 1) {
        const qr = `KQ1_${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
        codes[key].push(qr);
        await c.query(`INSERT INTO hub_scan_labels(id,target_type,allocation_id,unit_number,market_id,relais_id,qr_value,short_alias)
                       VALUES($1,'ARTICLE',$2,$3,$4,$5,$6,$7)`, [id(), alloc[key], n, km, relaisId, qr, alias()]);
      }
    }

    beforeAll(async () => {
      const target=require('../helpers/e2eDbKit').assertTestDatabase();
      if(!['localhost','127.0.0.1','::1'].includes(target.host)||target.database==='komerce_m06_test')throw Error('G6_TEST_DATABASE_ISOLATED_REQUIRED');
      km = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id;
      user = id(); relais1 = id(); relais2 = id();
      await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'V42 Hub',$2,$3,'agent_hub')", [user, `${tag.toLowerCase()}@komerce.test`, `+2693${String(Date.now()).slice(-7)}`]);
      for (const [rid, name] of [[relais1, 'R1'], [relais2, 'R2']]) {
        await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000033','R',$3)", [rid, `${name}-${tag}`, km]);
      }
      await fixture(async (c) => {
        await seedArticle(c, 'ART0003', { relaisId: relais1, units: 3, label: 'ART-0003' }); // KM-PO-0090, répartie sur deux KOMBOX
        await seedArticle(c, 'ART0006', { relaisId: relais1, units: 1, label: 'ART-0006' }); // KM-PO-0091
        await seedArticle(c, 'OTHER', { relaisId: relais2, units: 1, label: 'AUTRE-RELAIS' });
        for (const [key, ref] of [['A', `${tag}-KM-AJ01-M-001`], ['B', `${tag}-KM-AJ01-M-002`]]) {
          boxes[key] = id();
          await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)", [boxes[key], ref, km]);
        }
      });
    });
    afterAll(async () => { await db.pool.end().catch(() => {}); });

    test('chaque PO se place dès sa réception dans la même KOMBOX ; lecture PO vers KOMBOX et KOMBOX vers PO', async () => {
      await fill('ART0003', boxes.A, codes.ART0003[0]); // KM-PO-0090 sans attendre KM-PO-0091
      expect(await posOfBox(boxes.A)).toEqual([po.ART0003]);
      await fill('ART0006', boxes.A, codes.ART0006[0]); // KM-PO-0091 arrive ensuite, même KOMBOX
      expect(await posOfBox(boxes.A)).toEqual([po.ART0003, po.ART0006].sort());
      expect(await boxOfPo(po.ART0003)).toEqual([`${tag}-KM-AJ01-M-001`]);
      expect(await boxOfPo(po.ART0006)).toEqual([`${tag}-KM-AJ01-M-001`]);
    });

    test('une PO répartie sur deux KOMBOX : chaque KOMBOX voit sa part, la PO voit les deux', async () => {
      await fill('ART0003', boxes.B, codes.ART0003[1]);
      expect(await boxOfPo(po.ART0003)).toEqual([`${tag}-KM-AJ01-M-001`, `${tag}-KM-AJ01-M-002`]);
      expect(await posOfBox(boxes.B)).toEqual([po.ART0003]);
    });

    test('un article d\'un autre relais est refusé dans une KOMBOX déjà destinée au relais 1', async () => {
      const box = id();
      await fixture(async (c) => {
        await seedArticle(c, 'RELAY1', { relaisId: relais1, units: 1, label: 'RELAIS-1' });
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)",
          [box, `${tag}-RELAY-GUARD`, km]);
      });
      await fill('RELAY1', box, codes.RELAY1[0]);
      const before = await posOfBox(box);
      expect(before).toEqual([po.RELAY1]);
      await expect(fill('OTHER', box, codes.OTHER[0])).rejects.toMatchObject({ code: 'HUB_BOX_RELAY_MISMATCH' });
      expect(await posOfBox(box)).toEqual(before);
    });

    async function boxSnapshot(box){
      return (await q(`SELECT to_jsonb(u) AS unit,
        ARRAY(SELECT to_jsonb(p) FROM hub_physical_unit_placements p WHERE p.physical_unit_id=u.id ORDER BY p.id) AS placements,
        ARRAY(SELECT to_jsonb(e) FROM hub_custody_events e WHERE e.physical_unit_id=u.id ORDER BY e.id) AS events,
        ARRAY(SELECT to_jsonb(l) FROM international_shipment_hub_units l WHERE l.physical_unit_id=u.id ORDER BY l.shipment_id) AS links
        FROM hub_physical_units u WHERE u.id=$1`,[box])).rows[0];
    }
    test('G6 N15 — fermeture HTTP refuse poids, référence et carton vide ; départ avant fermeture refusé',async()=>{
      const {makeApp,bearer}=require('../helpers/marketDelegationE2EKit');
      const request=require('supertest');
      const app=makeApp([{mount:'/api/admin/workspaces/operations',modulePath:'../../routes/admin-operations-workspace'}]);
      const box=id(),reference=tag+'-N15';
      await fixture(async c=>{
        await seedArticle(c,'N15',{relaisId:relais1,units:1,label:'N15'});
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)",[box,reference,km]);
      });
      const auth=bearer(user,'agent_hub');
      const close=body=>request(app).post('/api/admin/workspaces/operations/market/KM/boxes/'+box+'/close').set('Authorization',auth).send(body);
      const before=await boxSnapshot(box);
      for(const [body,status,code] of [
        [{box_reference_scan:reference},400,'HUB_BOX_WEIGHT_REQUIRED'],
        [{box_reference_scan:reference,weight_kg:0},400,'HUB_BOX_WEIGHT_REQUIRED'],
        [{box_reference_scan:reference,weight_kg:-1},400,'HUB_BOX_WEIGHT_REQUIRED'],
        [{box_reference_scan:'WRONG',weight_kg:2},409,'HUB_BOX_SCAN_MISMATCH'],
        [{box_reference_scan:reference,weight_kg:2},409,'HUB_BOX_EMPTY'],
      ]){
        const result=await close(body);
        expect(result.status).toBe(status);
        expect(result.body.code).toBe(code);
        expect(await boxSnapshot(box)).toEqual(before);
      }
      await fill('N15',box,codes.N15[0]);
      const filled=await boxSnapshot(box);
      const journey=require('../../services/international-shipment-journey');
      const shipmentRef=tag+'-N15-SHIP';
      await expect(journey.open({id:km,code:'KM'},{id:user,role:'agent_hub'},{reference:shipmentRef,hub_unit_ids:[box]})).rejects.toMatchObject({status:409,code:'HUB_BOX_NOT_PACKED'});
      expect(await boxSnapshot(box)).toEqual(filled);
      expect((await q('SELECT count(*)::int n FROM international_shipments WHERE reference=$1',[shipmentRef])).rows[0].n).toBe(0);
      const accepted=await close({box_reference_scan:reference,weight_kg:2});
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({id:box,state:'PACKED',already_closed:false});
      const packed=await boxSnapshot(box);
      expect(packed.unit.state).toBe('PACKED');
      expect(Number(packed.unit.gross_weight_kg)).toBe(2);
      expect((await close({box_reference_scan:reference,weight_kg:3})).body).toMatchObject({already_closed:true});
      expect(await boxSnapshot(box)).toEqual(packed);
    });

    test('G6 N36 — placement manuel et scan utilisent le même writer, preuve distincte conservée',async()=>{
      const box=id();
      await fixture(async c=>{
        await seedArticle(c,'N36',{relaisId:relais1,units:2,label:'N36'});
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)",[box,tag+'-N36',km]);
      });
      const {rows:[label]}=await q('SELECT short_alias FROM hub_scan_labels WHERE allocation_id=$1 AND unit_number=2',[alloc.N36]);
      const manual=evidenceRef=>db.withTransaction(c=>identity.moveAllocationQuantity(c,{fromUnitId:inbound.N36,toUnitId:box,allocationId:alloc.N36,quantity:1,operationType:'REPACK',evidenceMethod:'MANUAL',evidenceCode:label.short_alias,evidenceRef,actorId:user}));
      const before=await boxSnapshot(box);
      await expect(manual('court')).rejects.toMatchObject({code:'HUB_BOX_ARTICLE_QR_REQUIRED'});
      expect(await boxSnapshot(box)).toEqual(before);
      await fill('N36',box,codes.N36[0]);
      await manual('N36 saisie manuelle vérifiée');
      const {rows}=await q('SELECT quantity,evidence_method,evidence_code,evidence_ref FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND allocation_id=$2 AND removed_at IS NULL ORDER BY evidence_method',[box,alloc.N36]);
      expect(rows).toEqual([
        {quantity:1,evidence_method:'MANUAL',evidence_code:label.short_alias,evidence_ref:'N36 saisie manuelle vérifiée'},
        {quantity:1,evidence_method:'SCAN',evidence_code:codes.N36[0],evidence_ref:null}
      ]);
      const packed=await boxSnapshot(box);
      await expect(manual('N36 rejeu du même article')).rejects.toMatchObject({code:'HUB_BOX_ITEM_LABEL_ALREADY_USED'});
      expect(await boxSnapshot(box)).toEqual(packed);
    });

    test('poids positif obligatoire à la fermeture, posé une seule fois', async () => {
      await expect(identity.recordBoxGrossWeight(db, { unitId: boxes.A, weightKg: 0 })).rejects.toMatchObject({ code: 'HUB_BOX_WEIGHT_REQUIRED' });
      await identity.recordBoxGrossWeight(db, { unitId: boxes.A, weightKg: 4.25 });
      expect(Number((await q('SELECT gross_weight_kg FROM hub_physical_units WHERE id=$1', [boxes.A])).rows[0].gross_weight_kg)).toBe(4.25);
    });
  });
}
