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

    async function seedArticle(c, key, { relaisId, units, label, sharedOrderId=null }) {
      const orderId = sharedOrderId || id(); const itemId = id(); const productId = id(); const skuId = id(); const supplier = id();
      po[key] = id(); alloc[key] = id(); inbound[key] = id(); codes[key] = [];
      if(!sharedOrderId) await c.query(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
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
        await seedArticle(c, 'MANUAL', { relaisId: relais1, units: 2, label: 'MANUAL' });
        for (const [key, ref] of [['A', `${tag}-KM-AJ01-M-001`], ['B', `${tag}-KM-AJ01-M-002`], ['M', `${tag}-KM-AJ01-M-003`]]) {
          boxes[key] = id();
          await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)", [boxes[key], ref, km]);
        }
      });
    });
    afterAll(async () => { await db.pool.end().catch(() => {}); });


    test('G6 N15 — fermeture COMBOX : vide, poids absent et scan erroné refusés; contrôle positif',async()=>{
      const request=require('supertest');
      const {makeApp,bearer}=require('../helpers/marketDelegationE2EKit');
      const app=makeApp([{mount:'/api/admin/workspaces/operations',modulePath:'../../routes/admin-operations-workspace'}]);
      const url='/api/admin/workspaces/operations/market/KM/boxes/'+boxes.A+'/close';
      const close=body=>request(app).post(url).set('Authorization',bearer(user,'agent_hub')).send(body);
      const read=async()=>(await q(`SELECT to_jsonb(u) AS box,
        ARRAY(SELECT to_jsonb(p) FROM hub_physical_unit_placements p WHERE p.physical_unit_id=u.id ORDER BY p.id) AS placements,
        (SELECT count(*)::int FROM hub_custody_events WHERE physical_unit_id=u.id) AS events
        FROM hub_physical_units u WHERE id=$1`,[boxes.A])).rows[0];
      const empty=await read(), scan=empty.box.reference;
      const denied=await close({weight_kg:4.25,box_reference_scan:scan});
      expect(denied.status).toBe(409);
      expect(denied.body.code).toBe('HUB_BOX_EMPTY');
      expect(await read()).toEqual(empty);
      await fill('ART0003',boxes.A,codes.ART0003[0]);
      const partial=await read();
      expect(partial.placements).toHaveLength(1);
      expect(partial.placements[0].quantity).toBe(1);
      // Poids absent : refusé en aérien, facultatif en maritime (décision du 25/12/2026 ; maritime prouvé dans hub-station-postgres). Un poids fourni reste strictement positif.
      const rail=value=>q('UPDATE order_items SET requested_transport_rail=$2 WHERE id=(SELECT order_item_id FROM hub_purchase_allocations WHERE id=$1) RETURNING requested_transport_rail',[alloc.ART0003,value]);
      await rail('AIR_EXPRESS');
      const airless=await close({box_reference_scan:scan});
      expect(airless.status).toBe(409);expect(airless.body.code).toBe('HUB_BOX_WEIGHT_REQUIRED');
      expect(await read()).toEqual(partial);
      await rail(null);
      for(const weight of [0,-1]){
        const bad=await close({weight_kg:weight,box_reference_scan:scan});
        expect(bad.status).toBe(400);expect(bad.body.code).toBe('HUB_BOX_WEIGHT_REQUIRED');
        expect(await read()).toEqual(partial);
      }
      const wrong=await close({weight_kg:4.25,box_reference_scan:'WRONG-BOX'});
      expect(wrong.status).toBe(409);expect(wrong.body.code).toBe('HUB_BOX_SCAN_MISMATCH');
      expect(await read()).toEqual(partial);
      await expect(fill('OTHER',boxes.A,codes.OTHER[0])).rejects.toMatchObject({code:'HUB_BOX_RELAY_MISMATCH'});
      expect(await read()).toEqual(partial);
      const ok=await close({weight_kg:4.25,box_reference_scan:scan});
      expect(ok.status).toBe(200);expect(ok.body.state).toBe('PACKED');
      const done=await read();
      expect(done.box.state).toBe('PACKED');
      expect(Number(done.box.gross_weight_kg)).toBe(4.25);
      expect(done.placements).toEqual(partial.placements);
      expect(done.events).toBeGreaterThan(partial.events);
    });

    test('G6 N36 — KOMBOX clavier : même writer, provenance et unicité de l’étiquette en PG',async()=>{
      const {rows:labels}=await q('SELECT id,short_alias FROM hub_scan_labels WHERE allocation_id=$1 ORDER BY unit_number',[alloc.MANUAL]);
      const first=labels[0], second=labels[1];
      const read=async()=> (await q(`SELECT
        ARRAY(SELECT to_jsonb(p) FROM hub_physical_unit_placements p WHERE p.allocation_id=$1 ORDER BY p.id) AS placements,
        ARRAY(SELECT to_jsonb(s) FROM hub_scan_label_box_scans s JOIN hub_scan_labels l ON l.id=s.label_id WHERE l.allocation_id=$1 ORDER BY s.label_id) AS labels,
        ARRAY(SELECT to_jsonb(e) FROM hub_custody_events e WHERE e.physical_unit_id=$2 ORDER BY e.id) AS custody`,[alloc.MANUAL,boxes.M])).rows[0];
      const move=(label,method,ref)=>db.withTransaction(c=>identity.moveAllocationQuantity(c,{
        fromUnitId:inbound.MANUAL,toUnitId:boxes.M,allocationId:alloc.MANUAL,quantity:1,operationType:'REPACK',
        evidenceMethod:method,evidenceCode:label.short_alias,evidenceRef:ref,actorId:user
      }));
      const before=await read();
      await expect(move(first,'MANUAL','court')).rejects.toMatchObject({code:'HUB_BOX_ARTICLE_QR_REQUIRED'});
      expect(await read()).toEqual(before);
      await move(first,'MANUAL','Saisie clavier volontaire G6');
      const manual=await read();
      const active=state=>state.placements.filter(p=>p.physical_unit_id===boxes.M&&p.removed_at===null);
      expect(active(manual)).toEqual([expect.objectContaining({quantity:1,evidence_method:'MANUAL',evidence_code:first.short_alias,evidence_ref:'Saisie clavier volontaire G6'})]);
      expect(manual.labels).toHaveLength(1);
      expect(manual.labels[0].label_id).toBe(first.id);
      expect(manual.custody.length).toBeGreaterThan(before.custody.length);
      await expect(move(first,'MANUAL','Saisie clavier volontaire G6')).rejects.toMatchObject({code:'HUB_BOX_ITEM_LABEL_ALREADY_USED'});
      expect(await read()).toEqual(manual);
      await move(second,'SCAN');
      const both=await read();
      expect(active(both)).toEqual(expect.arrayContaining([
        expect.objectContaining({quantity:1,evidence_method:'MANUAL',evidence_code:first.short_alias}),
        expect.objectContaining({quantity:1,evidence_method:'SCAN',evidence_code:second.short_alias})
      ]));
      expect(active(both)).toHaveLength(2);
      expect(both.labels).toHaveLength(2);
    });

    test('G6 M06 — consolidation physique de trois PO mono-vendeur d’une même commande',async()=>{
      const target=require('../helpers/e2eDbKit').assertTestDatabase();
      if(!['127.0.0.1','localhost','::1'].includes(target.host))throw Error('M06_LOCAL_TEST_ONLY');
      const c=await db.getClient(), orderId=id(), boxId=id(), keys=['C04-A','C04-B','C04-C'];
      try{
        await c.query('BEGIN');
        // Précondition de réception des trois PO, identique au helper V42.
        // Le contrat d'achat/autorisation est exercé séparément par M06 C04.
        await c.query("SET LOCAL session_replication_role='replica'");
        await c.query(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
          VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',30000,60)`,[orderId,user,relais1,km,tag+'-C04']);
        for(const key of keys)await seedArticle(c,key,{relaisId:relais1,units:1,label:key,sharedOrderId:orderId});
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)",[boxId,tag+'-C04-BOX',km]);
        await c.query("SET LOCAL session_replication_role='origin'");
        const read=async()=> (await c.query(`SELECT a.purchase_order_id,a.order_id,a.order_item_id,a.supplier_id,a.product_sku_id,
          p.physical_unit_id,p.quantity,p.evidence_method,p.evidence_code,p.evidence_ref
          FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id
          WHERE a.order_id=$1 AND p.removed_at IS NULL ORDER BY a.purchase_order_id`,[orderId])).rows;
        const before=await read();
        expect(before).toHaveLength(3);
        expect(new Set(before.map(x=>x.purchase_order_id)).size).toBe(3);
        expect(new Set(before.map(x=>x.supplier_id)).size).toBe(3);
        expect(new Set(before.map(x=>x.order_item_id)).size).toBe(3);
        expect(before.every(x=>x.quantity===1&&x.order_id===orderId)).toBe(true);
        for(const key of keys){
          const {rows:[label]}=await c.query('SELECT short_alias FROM hub_scan_labels WHERE allocation_id=$1',[alloc[key]]);
          await identity.moveAllocationQuantity(c,{fromUnitId:inbound[key],toUnitId:boxId,allocationId:alloc[key],quantity:1,operationType:'REPACK',
            evidenceMethod:'MANUAL',evidenceCode:label.short_alias,evidenceRef:'G6 C04 contrôle physique clavier',actorId:user});
        }
        const packed=await read();
        expect(packed).toHaveLength(3);
        expect(packed.every(x=>x.physical_unit_id===boxId&&x.evidence_method==='MANUAL'&&x.quantity===1)).toBe(true);
        const lineage=rows=>rows.map(({purchase_order_id,order_id,order_item_id,supplier_id,product_sku_id,quantity})=>({purchase_order_id,order_id,order_item_id,supplier_id,product_sku_id,quantity}));
        expect(lineage(packed)).toEqual(lineage(before));
        expect(new Set(packed.map(x=>x.evidence_code)).size).toBe(3);
        const {rows:[labels]}=await c.query(`SELECT count(DISTINCT s.label_id)::int AS n FROM hub_scan_label_box_scans s JOIN hub_scan_labels l ON l.id=s.label_id
          JOIN hub_purchase_allocations a ON a.id=l.allocation_id WHERE a.order_id=$1 AND s.removed_at IS NULL`,[orderId]);
        expect(labels.n).toBe(3);
        await identity.recordBoxGrossWeight(c,{unitId:boxId,weightKg:3.25});
        for(const toState of ['IDENTIFIED','QUALITY_CHECKED','LOCATED','ALLOCATED','PICKED','PACKED'])
          await identity.transitionPhysicalUnit(c,{unitId:boxId,toState,actorId:user});
        const {rows:[closed]}=await c.query('SELECT state,gross_weight_kg,market_id FROM hub_physical_units WHERE id=$1',[boxId]);
        expect(closed).toMatchObject({state:'PACKED',market_id:km});
        expect(Number(closed.gross_weight_kg)).toBe(3.25);
        expect(await read()).toEqual(packed);
      }finally{await c.query('ROLLBACK');c.release();}
    });
  });
}
