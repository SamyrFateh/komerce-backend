'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration pickup-client-session-v35-ref-postgres.test.js
 * @brief V35-REF (#5239) : 2 KOMBOX décalées, retrait 1 + 2 puis 3 par session client x relais, ancien QR refusé,
 *        historique 2+3 conservé, K7C2D91 en attente 1/2. Vérifie le recorder canonique sur PostgreSQL réel.
 */

jest.setTimeout(90000);

if (!process.env.DATABASE_URL && process.env.CI === 'true') {
  // Jamais de saut silencieux en CI : sans base, la preuve V35-REF échoue.
  describe('V35-REF (DATABASE_URL requis en CI)', () => {
    test('DATABASE_URL absent en CI', () => { throw new Error('V35-REF: DATABASE_URL manquant alors que CI=true'); });
  });
} else if (!process.env.DATABASE_URL) {
  describe.skip('V35-REF (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const core = require('../../services/qr-collection-core');
  const relay_ = require('../../services/relay-shipment-receipt');

  const id = () => crypto.randomUUID();
  const q = (sql, params) => db.query(sql, params);
  const isolatedN38 = process.env.KOMERCE_N38_ISOLATED_TEST === '1';
  const marketCode = isolatedN38 ? process.env.KOMERCE_N38_TEST_MARKET : 'KM';
  if(isolatedN38){
    const target=new URL(process.env.DATABASE_URL);
    if(process.env.NODE_ENV!=='test'||process.env.KOMERCE_ENV!=='test'||target.hostname!=='127.0.0.1'||target.port!=='5433'||target.pathname!=='/komerce_n38_test'||target.search||target.hash||!['KM','CM','CG'].includes(marketCode))throw Error('N38_ISOLATED_TEST_TARGET_REQUIRED');
    require('../helpers/e2eDbKit').assertTestDatabase(process.env.DATABASE_URL);
  }
  const tag = `${isolatedN38?'N38':'V35'}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  let km; let relay; let agentUser; let client; let agent;
  const fx = {};

  async function fixture(fn) {
    const c = await db.getClient();
    try { await c.query("SET session_replication_role='replica'"); await fn(c); }
    finally { await c.query("SET session_replication_role='origin'"); c.release(); }
  }
  const tx = async (work) => {
    const c = await db.getClient();
    try { await c.query('BEGIN'); const out = await work(c); await c.query('COMMIT'); return out; }
    catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  };

  // Une commande payée, un article, une expédition dont chaque KOMBOX porte `splits[n]` unités et ses étiquettes article.
  // Aucune quantité reçue n'est écrite à la main : la réception passe par le service canonique `receiveShipment` (scan d'étiquettes),
  // et `parcel_items.qty_received` dérive de cette attestation.
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // CHECK hub_scan_labels_short_alias_check : ^[A-HJ-NP-Z2-9]{8}$
  const alias = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
  async function makeOrder(label, quantity, splits, buyer = client) {
    expect(splits.reduce((a, b) => a + b, 0)).toBe(quantity);
    const orderId = id(); const itemId = id(); const productId = id(); const skuId = id(); const parcelId = id();
    const supplier = id(); const poId = id(); const allocId = id(); const shipmentId = id(); const reference = `${tag}-SHIP-${label}`;
    const identity = { provider: 'local', version: 1, payload: { supplier_sku: `${tag}-S-${label}` } };
    await q(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
             VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',10000,20)`, [orderId, buyer, relay, km, `${tag}-${label}`]);
    await q(`INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'SKU')`, [productId, `P ${label} ${tag}`]);
    await q(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
             VALUES($1,$2,$3,0,true,'SUPPLIER',$4,$5,$6::jsonb)`, [skuId, productId, `${tag}-SKU-${label}`, `${tag}-S-${label}`, `${tag}-${label}-U`, JSON.stringify(identity)]);
    await q(`INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,sku_id,fulfillment_source) VALUES($1,$2,$3,$4,10000,$5,'IMPORT')`, [itemId, orderId, productId, quantity, skuId]);
    await q("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `S ${label} ${tag}`]);
    await q(`INSERT INTO international_shipments(id,market_id,reference,forwarder_name,transport_mode,stage,created_by)
             VALUES($1,$2,$3,'Transitaire','sea','local_delivery',$4)`, [shipmentId, km, reference, agentUser]);
    const aliases = []; const boxLabels = [];
    await fixture(async (c) => {
      await c.query(`INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku)
                     VALUES($1,NULL,$2,'hub_received','manual','DXB',$3,NULL,NULL)`, [poId, supplier, km]);
      await c.query(`INSERT INTO hub_purchase_allocations(id,purchase_order_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref)
                     VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)`, [allocId, poId, orderId, itemId, skuId, supplier, `${tag}-${label}-U`, JSON.stringify(identity), quantity, km,marketCode]);
      // Trigger 363 : la réception fournisseur (RECEIVE) distincte du REPACK doit exister.
      const inbound = id();
      await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'SUPPLIER_PACKAGE','RECEIVED',$3)", [inbound, `${tag}-IN-${label}`, km]);
      await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,$3,'RECEIVE')", [inbound, allocId, quantity]);
      let unit = 0;
      for (const [index, qty] of splits.entries()) {
        const box = id();
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','DISPATCHED',$3)", [box, `${tag}-BOX-${label}-${index + 1}`, km]);
        await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,$3,'REPACK')", [box, allocId, qty]);
        await c.query('INSERT INTO international_shipment_hub_units(shipment_id,physical_unit_id) VALUES($1,$2)', [shipmentId, box]);
        const qrs = [];
        for (let n = 0; n < qty; n += 1) {
          unit += 1;
          const labelId = id(); const qr = `KQ1_${crypto.randomBytes(16).toString('hex').toUpperCase()}`; const short = alias();
          await c.query(`INSERT INTO hub_scan_labels(id,target_type,allocation_id,unit_number,market_id,relais_id,qr_value,short_alias)
                         VALUES($1,'ARTICLE',$2,$3,$4,$5,$6,$7)`, [labelId, allocId, unit, km, relay, qr, short]);
          await c.query('INSERT INTO hub_scan_label_box_scans(label_id,allocation_id,from_unit_id,box_unit_id,actor_id) VALUES($1,$2,$3,$4,$5)', [labelId, allocId, inbound, box, agentUser]);
          aliases.push(short); qrs.push(qr);
        }
        boxLabels.push(qrs);
      }
    });
    await q("INSERT INTO parcels(id,order_id,reference,type,status,relais_id) VALUES($1,$2,$3,'standard','preparation',$4)", [parcelId, orderId, `${tag}-P-${label}`, relay]);
    await q('INSERT INTO parcel_items(id,parcel_id,order_item_id,product_id,quantity) VALUES($1,$2,$3,$4,$5)', [id(), parcelId, itemId, productId, quantity]);
    const order = { orderId, itemId, parcelId, aliases, reference, boxLabels };
    // Réception canonique : le relais scanne les articles de la KOMBOX (preuve de bord), une KOMBOX à la fois.
    order.receiveBox = (index) => relay_.receiveShipment({ market: { id: km, code: marketCode }, actor: agent, reference, body: { proof_ref: `BORD-${label}-${index + 1}`, scanned_labels: boxLabels[index] } });
    return order;
  }
  const collected = async (itemId) => Number((await q('SELECT COALESCE(SUM(qty_collected),0)::int AS n FROM parcel_items WHERE order_item_id=$1', [itemId])).rows[0].n);
  const session = async (cred) => tx(async c => core.openClientPickupSession({ client: c, credential: cred, agent }));
  const scan = (sessionId, code) => tx(c => core.recordClientSessionScan({ client: c, sessionId, agent, code }));

  beforeAll(async () => {
    if(isolatedN38){
      const target=(await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,EXISTS(SELECT 1 FROM orders WHERE reference NOT LIKE 'N38-%' OR reference IS NULL) foreign_orders")).rows[0];
      expect(target).toMatchObject({name:'komerce_n38_test',host:'127.0.0.1',port:5433,foreign_orders:false});
    }
    km = (await q("SELECT id FROM markets WHERE code=$1",[marketCode])).rows[0].id;
    client = id(); agentUser = id();
    await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'V35 Client',$2,$3,'client')", [client, `c-${tag.toLowerCase()}@komerce.test`, `+2693${String(Date.now()).slice(-7)}`]);
    await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'V35 Agent',$2,$3,'agent_relais')", [agentUser, `a-${tag.toLowerCase()}@komerce.test`, `+2694${String(Date.now()).slice(-7)}`]);
    relay = id();
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000021','R',$3)", [relay, `R-${tag}`, km]);
    agent = { id: agentUser, role: 'agent_relais', relais_id: relay };
    if(isolatedN38)return;
    // K7C2D91 : 2 commandées, 1 arrivée. K5A8D24 : 5 commandées, 2 arrivées (box 1) puis 3 (box 2).
    fx.k7 = await makeOrder('K7', 2, [1, 1]); // KOMBOX 1 arrivée, KOMBOX 2 pas encore
    await fx.k7.receiveBox(0);
    fx.k5 = await makeOrder('K5', 5, [2, 3]); // KOMBOX 1 (2 unités) arrivée ; KOMBOX 2 (3 unités) plus tard
    await fx.k5.receiveBox(0);
  });
  afterAll(async () => { await db.pool.end().catch(() => {}); });

  test('V35-REF : retrait 1+2, ancien QR refusé, puis 3 ; historique conservé ; K7C2D91 reste en attente 1/2', async () => {
    const first = await tx(c => core.issueClientPickupCredential({ client: c, userId: client, relaisId: relay }));
    const opened = await session(first.code);
    expect(opened.orders.map(o => o.available).sort()).toEqual([1, 2]); // K7: 1 ; K5: 2
    await scan(opened.sessionId, fx.k7.aliases[0]);
    await scan(opened.sessionId, fx.k5.aliases[0]);
    await scan(opened.sessionId, fx.k5.aliases[1]);
    const red = await scan(opened.sessionId, fx.k5.aliases[2]); // 3e unité : pas encore arrivée
    expect(red).toMatchObject({ refused: true, feedback: 'red' });
    const done = await tx(c => core.confirmClientPickupSession({ client: c, sessionId: opened.sessionId, agent }));
    expect(done.needs_new_credential).toBe(true);
    expect(await collected(fx.k7.itemId)).toBe(1);
    expect(await collected(fx.k5.itemId)).toBe(2);

    // Ancien justificatif refusé (anti-rejeu).
    await expect(session(first.code)).rejects.toMatchObject({ code: 'PICKUP_SESSION_ALREADY_USED' });

    // Box 2 arrive : 3 unités de K5A8D24 attestées de plus.
    await fx.k5.receiveBox(1);
    const second = await tx(c => core.issueClientPickupCredential({ client: c, userId: client, relaisId: relay }));
    const opened2 = await session(second.token);
    expect(opened2.orders.map(o => [o.reference.endsWith('K5'), o.available])).toEqual([[true, 3]]); // K7: rien de plus à remettre
    for (const alias of fx.k5.aliases.slice(2)) expect((await scan(opened2.sessionId, alias)).refused).toBe(false);
    const done2 = await tx(c => core.confirmClientPickupSession({ client: c, sessionId: opened2.sessionId, agent }));
    expect(done2.results[0]).toMatchObject({ units: 3, order_status: 'collected', partial: false });

    // Cumul 5/5 pour K5A8D24 ; historique 2 + 3 intact ; K7C2D91 en attente 1/2.
    expect(await collected(fx.k5.itemId)).toBe(5);
    const scans = (await q("SELECT count(*)::int AS n FROM scans WHERE order_id=$1 AND step='collected'", [fx.k5.orderId])).rows[0].n;
    expect(scans).toBeGreaterThanOrEqual(2);
    const k7 = (await q('SELECT quantity, qty_received, qty_collected FROM parcel_items WHERE order_item_id=$1', [fx.k7.itemId])).rows[0];
    expect([k7.qty_collected, k7.qty_received, k7.quantity]).toEqual([1, 1, 2]);
    expect((await q('SELECT status FROM orders WHERE id=$1', [fx.k7.orderId])).rows[0].status).not.toBe('collected');
  });

  test('commande non payée : aucune unité éligible, aucun justificatif', async () => {
    const unpaid = await makeOrder('UP', 1, [1]);
    await unpaid.receiveBox(0);
    await q("UPDATE orders SET payment_status='pending' WHERE id=$1", [unpaid.orderId]);
    await q("UPDATE orders SET payment_status='pending' WHERE id = ANY($1::uuid[])", [[fx.k7.orderId, fx.k5.orderId]]);
    await expect(tx(c => core.issueClientPickupCredential({ client: c, userId: client, relaisId: relay })))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_NO_ELIGIBLE_ORDER' });
  });

  test('N38 : panne PDF post-commit, preuve en erreur détectée puis reprise sur le même scan', async () => {
    const buyer = id();
    await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'N38 Client',$2,$3,'client')",
      [buyer, `n38-${tag.toLowerCase()}@komerce.test`, `+2695${String(Date.now()).slice(-7)}`]);
    const o = await makeOrder('N38', 1, [1], buyer);
    await o.receiveBox(0);
    const credential = await tx(c => core.issueClientPickupCredential({ client: c, userId: buyer, relaisId: relay }));
    const opened = await session(credential.code);
    expect(opened.orders).toHaveLength(1);
    expect(opened.orders[0].id).toBe(o.orderId);
    expect((await scan(opened.sessionId,o.aliases[0])).refused).toBe(false);
    const docs = require('../../services/documents/document-service');
    const {confirmClientSession} = require('../../services/verify-qr-collection');
    const {DETECTORS} = require('../../services/documents/document-reconciliation');
    const persist = docs.persistDocument;
    const fault = new Error('N38_TEST_PDF_WRITE_FAILURE');
    let injected=0, committedAtFailure=null, resolveFailure;
    const failure = new Promise(resolve=>{resolveFailure=resolve;});
    const spy = jest.spyOn(docs,'persistDocument').mockImplementation(async opts=>{
      if(opts.orderId!==o.orderId || opts.documentType!=='pickup_proof' || opts.subjectType!=='pickup_handoff')return persist(opts);
      const real=opts.dbClient||db;
      const scoped={query:async(sql,params)=>{
        if(/UPDATE transaction_documents\s+SET pdf_content/i.test(sql)){
          expect(injected).toBe(0);
          const rows=await q("SELECT o.status::text,o.payment_status::text,s.id FROM orders o JOIN scans s ON s.order_id=o.id AND s.step='collected' WHERE o.id=$1 AND s.id=$2",[o.orderId,opts.subjectId]);
          expect(rows.rows).toHaveLength(1);
          committedAtFailure=rows.rows[0];
          expect(committedAtFailure).toMatchObject({status:'collected',payment_status:'paid',id:opts.subjectId});
          injected++;
          throw fault;
        }
        return real.query(sql,params);
      }};
      try{return await persist({...opts,dbClient:scoped});}
      catch(err){resolveFailure(err);throw err;}
    });
    let outcome,err;
    try{
      outcome=await confirmClientSession({sessionId:opened.sessionId,agent});
      expect(outcome).toMatchObject({status:200,body:{success:true,orders:[{order_id:o.orderId,units:1,order_status:'collected',partial:false}]}});
      // The service schedules the document after COMMIT. Await the actual
      // rejection, not a fixed sleep; never delete an already issued document.
      let timer;try{err=await Promise.race([failure,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('N38_POSTCOMMIT_FAULT_NOT_OBSERVED')),15000);})]);}finally{clearTimeout(timer);}
      expect(err).toBe(fault);
      expect(injected).toBe(1);
    }finally{spy.mockRestore();}
    const scanId=committedAtFailure.id;
    const read=async()=> (await q("SELECT id,reference,status,subject_id,owner_user_id,pdf_sha256,pdf_content,metadata FROM transaction_documents WHERE order_id=$1 AND document_type='pickup_proof' AND subject_type='pickup_handoff' AND subject_id=$2",[o.orderId,scanId])).rows;
    const before=await read();expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({status:'error',subject_id:scanId,owner_user_id:buyer,pdf_content:null});
    expect(await collected(o.itemId)).toBe(1);
    // Inspect the canonical detector, narrowed to the exact handoff. No
    // global reconciliation or emission for other database records.
    const detect=async()=> (await q("SELECT * FROM ("+DETECTORS.pickup_proof.sql.replace('ORDER BY s.created_at, s.id','AND s.order_id=$2 AND s.id=$3 ORDER BY s.created_at, s.id')+") missing",[1,o.orderId,scanId])).rows;
    expect(await detect()).toEqual([{subject_id:scanId,order_id:o.orderId}]);
    const recovered=await DETECTORS.pickup_proof.issue({subject_id:scanId,order_id:o.orderId},{issuedBy:agentUser});
    const replay=await DETECTORS.pickup_proof.issue({subject_id:scanId,order_id:o.orderId},{issuedBy:agentUser});
    const after=await read();expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({id:before[0].id,reference:before[0].reference,status:'available',subject_id:scanId,owner_user_id:buyer,metadata:before[0].metadata});
    expect(after[0].pdf_content.subarray(0,4).toString()).toBe('%PDF');
    expect(after[0].pdf_sha256).toBe(crypto.createHash('sha256').update(after[0].pdf_content).digest('hex'));
    expect(recovered.id).toBe(before[0].id);expect(replay.id).toBe(before[0].id);
    expect(replay.pdf_sha256).toBe(recovered.pdf_sha256);
    expect(await detect()).toEqual([]);
    expect(await collected(o.itemId)).toBe(1);
    const business=(await q("SELECT o.status::text,o.payment_status::text,(SELECT count(*)::int FROM scans s WHERE s.order_id=o.id AND s.step='collected') handoffs,(SELECT count(*)::int FROM notification_log n WHERE n.order_ref=o.reference AND lower(n.status) IN ('sent','delivered','success','ok')) real_sends FROM orders o WHERE o.id=$1",[o.orderId])).rows[0];
    expect(business).toMatchObject({status:'collected',payment_status:'paid',handoffs:1,real_sends:0});
  });
}
