'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * @feature orders
 * @brief Local relay physical receipt -> available -> one-shot pickup,
 *        with paid, cross-relay and mixed-order guards on real PostgreSQL.
 */
const {createHash}=require('node:crypto');
const request=require('supertest');
const express=require('express');
const {signAuthToken}=require('../../utils/auth-session');
const {generateAndStoreSecret}=require('../../services/pickup-secret-service');
const {describeE2E,createCleanup,assertTestDatabase,tag,uuid}=require('../helpers/e2eDbKit');
jest.setTimeout(90000);

describeE2E('Orders - local relay receipt without hub',({db})=>{
 for(const marketCode of ['KM','CM','CG']) describe('marché '+marketCode,()=>{
  const user=uuid(),agent=uuid(),foreignAgent=uuid(),relay=uuid(),foreignRelay=uuid();
  const raceAgents=[uuid(),uuid()];
  const product=uuid(),importProduct=uuid(),stock=uuid();
  const orders={local:uuid(),mixed:uuid(),unpaid:uuid(),relayA:uuid(),relayB:uuid(),restricted:uuid(),lockout:uuid(),race:uuid(),fault:uuid(),document:uuid()};
  const items={local:uuid(),mixedLocal:uuid(),mixedImport:uuid(),unpaid:uuid(),relayA:uuid(),relayB:uuid(),restricted:uuid(),lockout:uuid(),race:uuid(),fault:uuid(),document:uuid()};
  let app,token,foreignToken,clientToken,cleanup,cleanupClient,market,lostResponseSession=null,lostResponses=0;
  const refs=Object.fromEntries(Object.keys(orders).map(which=>[which,'E2E-LR-'+tag(which)]));
  const q=(sql,params=[])=>db.query(sql,params);
  const actorToken=id=>signAuthToken({id,role:'agent_relais'},{method:'e2e'});
  const pickup=(path,auth,body)=>request(app).post('/api/pickup/client-session'+path)
    .set('Authorization','Bearer '+auth).send(body);

  const send=(which,auth=token)=>request(app)
    .post('/api/orders/'+orders[which]+'/local-relay-receipt')
    .set('Authorization','Bearer '+auth)
    .send({physical_received:true,note:'Unités présentes et contrôlées au relais'});

  async function receiptState(which) {
    const {rows:[state]}=await q(`
      SELECT to_jsonb(o) AS order_state,
        ARRAY(SELECT to_jsonb(s) FROM scans s WHERE s.order_id=o.id ORDER BY s.id) AS scans,
        ARRAY(SELECT to_jsonb(h) FROM order_status_history h WHERE h.order_id=o.id ORDER BY h.id) AS history,
        ARRAY(SELECT to_jsonb(p) FROM parcels p WHERE p.order_id=o.id ORDER BY p.id) AS parcels,
        ARRAY(SELECT to_jsonb(pi) FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id
              WHERE p.order_id=o.id ORDER BY pi.id) AS parcel_items
      FROM orders o WHERE o.id=$1`,[orders[which]]);
    expect(state).toBeDefined();
    return state;
  }

  beforeAll(async()=>{
    if(!['localhost','127.0.0.1','::1'].includes(assertTestDatabase().host))throw Error('Fixtures de retrait réservées à PostgreSQL test local');
    // Teardown executes under one scoped transaction on the disposable PG test DB.
    // Do not bypass immutable physical facts in application routes.
    cleanup=createCleanup({ query:(sql,args)=> {
      if(!cleanupClient)throw new Error('Local test cleanup client unavailable');
      return cleanupClient.query(sql,args);
    } });
    market=(await q('SELECT id,code FROM markets WHERE code=$1 LIMIT 1',[marketCode])).rows[0];
    if(!market)throw new Error('Marché '+marketCode+' requis pour la recette');
    const ids=Object.values(orders);
    // E2E database only: teardown all children first; no production writes.
    // createCleanup is LIFO; register parents first and children last.
    cleanup.trackSql('DELETE FROM relais WHERE id=ANY($1::uuid[])',[[relay,foreignRelay]]);
    cleanup.trackSql('DELETE FROM users WHERE id=ANY($1::uuid[])',[[user,agent,foreignAgent,...raceAgents]]);
    cleanup.trackSql('DELETE FROM pickup_collect_failures WHERE agent_id=$1',[agent]);
    cleanup.trackSql('DELETE FROM pickup_client_sessions WHERE user_id=$1',[user]);
    cleanup.trackSql('DELETE FROM pickup_client_session_items WHERE order_id=ANY($1::uuid[])',[ids]);
    cleanup.trackSql('DELETE FROM products WHERE id=ANY($1::uuid[])',[[product,importProduct]]);
    cleanup.trackSql('DELETE FROM local_stock WHERE id=$1',[stock]);
    const childCleanup=[
      'DELETE FROM transaction_documents WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM scans WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM parcel_events WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id=ANY($1::uuid[]))',
      'DELETE FROM parcel_items WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id=ANY($1::uuid[]))',
      'DELETE FROM parcels WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM order_status_history WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM pickup_reveal_codes WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM pickup_print_tokens WHERE order_id=ANY($1::uuid[])',
      "DELETE FROM client_notifications WHERE entity_type='order' AND entity_id=ANY($1::uuid[])",
      'DELETE FROM local_stock_allocations WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM order_items WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM orders WHERE id=ANY($1::uuid[])',
    ];
    for(const sql of childCleanup.reverse())cleanup.trackSql(sql,[ids]);

    await q("INSERT INTO relais (id,name,agent_name,phone,address,market_id) VALUES ($1,$2,'Agent','+269000221','Test',$3),($4,$5,'Agent','+269000222','Test',$3)",
      [relay,tag('relay'),market.id,foreignRelay,tag('other'),]);
    await q("INSERT INTO users (id,full_name,email,phone,role) VALUES ($1,'Client',$2,$3,'client')",
      [user,tag('buyer')+'@komerce.test','+2693'+String(Date.now()).slice(-7)]);
    await q("INSERT INTO users (id,full_name,email,phone,role,relais_id) VALUES ($1,'Relay Agent',$2,$3,'agent_relais',$4),($5,'Foreign Agent',$6,$7,'agent_relais',$8)",
      [agent,tag('agent')+'@komerce.test','+2694'+String(Date.now()).slice(-7),relay,
       foreignAgent,tag('foreign')+'@komerce.test','+2695'+String(Date.now()).slice(-7),foreignRelay]);
    await q("INSERT INTO products (id,name,price_kmf,stock) VALUES ($1,$2,10000,0),($3,$4,10000,0)",
      [product,tag('local-product'),importProduct,tag('import-product')]);
    await q("INSERT INTO local_stock (id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES ($1,$2,$3,'KM_MAIN',0,'ENABLED')",
      [stock,product,market.id]);
    for(const [index,id] of raceAgents.entries()){
      await q("INSERT INTO users (id,full_name,email,phone,role,relais_id) VALUES ($1,'Relay Agent',$2,$3,'agent_relais',$4)",
        [id,tag('race-agent')+'@komerce.test','+269'+(6+index)+String(Date.now()).slice(-7),relay]);
    }
    for(const which of Object.keys(orders)) {
      await q("INSERT INTO orders (id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur) VALUES ($1,$2,$3,$4,$5,'confirmed',$6,'cash_relais',20000,40)",
        [orders[which],user,which==='relayB'?foreignRelay:relay,market.id,refs[which],which==='unpaid'?'pending':'paid']);
    }
    const lines=[
      [items.local,orders.local,product,2,'LOCAL_STOCK'],
      [items.mixedLocal,orders.mixed,product,1,'LOCAL_STOCK'],
      [items.mixedImport,orders.mixed,importProduct,1,'IMPORT'],
      [items.unpaid,orders.unpaid,product,1,'LOCAL_STOCK'],
      ...['relayA','relayB','restricted','lockout','race','fault','document'].map(which=>[items[which],orders[which],product,1,'LOCAL_STOCK']),
    ];
    for(const row of lines)await q(
      'INSERT INTO order_items (id,order_id,product_id,quantity,price_kmf,fulfillment_source) VALUES ($1,$2,$3,$4,10000,$5)',row);
    for(const which of ['local','mixed','relayA','relayB','restricted','lockout','race','fault','document']) await q(
      'INSERT INTO local_stock_allocations (local_stock_id,order_id,quantity,consumed_at) VALUES ($1,$2,$3,NOW())',
      [stock,orders[which],which==='local'?2:1]);
    token=actorToken(agent);
    foreignToken=actorToken(foreignAgent);
    clientToken=signAuthToken({id:user,role:'client'},{method:'e2e'});
    app=express();app.use(require('cookie-parser')());app.use(express.json());
    // Fault injected only in the response transport, after the real route has committed.
    app.use((req,res,next)=>{
      if(lostResponseSession&&req.method==='POST'&&req.path==='/api/pickup/client-session/'+lostResponseSession+'/confirm'){
        const sendJson=res.json.bind(res);
        res.json=body=>{if(res.statusCode===200){lostResponseSession=null;lostResponses++;res.status(500);return sendJson({code:'TEST_RESPONSE_LOST_AFTER_COMMIT'});}return sendJson(body);};
      }
      next();
    });
    app.use('/api/orders',require('../../routes/orders/status'));
    app.use('/api/pickup',require('../../routes/pickup-secret'));
    app.use('/api/auth/me/documents',require('../../routes/documents'));
    app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
  });
  afterAll(async()=>{
    if(!cleanup)return;
    // Physical parcel/history deletion is intentionally forbidden in runtime.
    // This cleanup is permitted ONLY on an isolated loopback *test* database.
    const target=assertTestDatabase();
    if(!['localhost','127.0.0.1','::1'].includes(target.host)) {
      throw new Error('Refus du teardown avec triggers désactivés hors PostgreSQL test local');
    }
    const client=await db.getClient();
    let inTx=false;
    try {
      await client.query('BEGIN');inTx=true;
      // SET LOCAL never outlives this transaction and cannot weaken runtime guards.
      await client.query('SET LOCAL session_replication_role = replica');
      cleanupClient=client;
      await cleanup.run();
      await client.query('COMMIT');inTx=false;
    }catch(error){
      if(inTx)await client.query('ROLLBACK').catch(()=>{});
      throw error;
    }finally{
      cleanupClient=null;
      client.release();
    }
  });

  if(marketCode==='KM'){
  test('paid local -> receipt proof -> available -> secure parcel pickup once',async()=>{
    // Une tentative préalable de répartition Hub ne crée JAMAIS un colis
    // local : seule l'attestation relais peut le faire après preuve physique.
    const preHub = await require('../../services/auto-parcel').distributeOrder(orders.local);
    expect(preHub).toMatchObject({ success: true, nothing_eligible: true, local_direct_items: 1 });
    expect((await q('SELECT count(*)::int AS n FROM parcel_items WHERE order_item_id=$1',
      [items.local])).rows[0].n).toBe(0);
    const secret=await generateAndStoreSecret({orderId:orders.local,relaisId:relay,channel:'cash_relais'});
    const response=await send('local');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({success:true,status:'available'});
    const {rows:[state]}=await q('SELECT status FROM orders WHERE id=$1',[orders.local]);
    expect(state.status).toBe('available');
    const {rows:[parcel]}=await q('SELECT status,shipment_id,shipped_at,in_transit_at,relais_id FROM parcels WHERE id=$1',
      [response.body.parcel_id]);
    expect(parcel).toMatchObject({status:'available',shipment_id:null,shipped_at:null,in_transit_at:null,relais_id:relay});
    const {rows:qty}=await q('SELECT qty_received,qty_shipped FROM parcel_items WHERE parcel_id=$1',[response.body.parcel_id]);
    expect(qty).toMatchObject([{qty_received:2,qty_shipped:0}]);
    const {rows:[count]}=await q("SELECT count(*)::int AS n FROM order_status_history WHERE order_id=$1 AND status='available'",[orders.local]);
    expect(count.n).toBe(1);
    const {rows:[physical]}=await q('SELECT count(*)::int AS n FROM scans WHERE order_id=$1 AND step=\'relais_received\'',[orders.local]);
    expect(physical.n).toBe(1);
    const {rows:[po]}=await q('SELECT count(*)::int AS n FROM purchase_orders WHERE order_id=$1',[orders.local]);
    expect(po.n).toBe(0);
    const again=await send('local');
    expect(again.status).toBe(409);
    const collected=await request(app).post('/api/pickup/collect/'+orders.local)
      .set('Authorization','Bearer '+token)
      .send({collected_by_name:'Client',pickup_code:secret.code});
    expect(collected.status).toBe(200);
    const {rows:[after]}=await q('SELECT status FROM orders WHERE id=$1',[orders.local]);
    expect(after.status).toBe('collected');
  });
  test('mixed: local pickup now, import remains outstanding, then second one-shot pickup',async()=>{
    const secret=await generateAndStoreSecret({orderId:orders.mixed,relaisId:relay,channel:'cash_relais'});
    const local=await send('mixed');
    expect(local.status).toBe(200);
    const {rows:localLines}=await q(
      'SELECT pi.order_item_id, pi.qty_received, pi.qty_shipped FROM parcel_items pi WHERE pi.parcel_id=$1',
      [local.body.parcel_id]);
    expect(localLines).toMatchObject([{order_item_id:items.mixedLocal,qty_received:1,qty_shipped:0}]);
    const first=await request(app).post('/api/pickup/collect/'+orders.mixed)
      .set('Authorization','Bearer '+token)
      .send({collected_by_name:'Client',pickup_code:secret.code});
    expect(first.status).toBe(200);
    const {rows:[partial]}=await q('SELECT status FROM orders WHERE id=$1',[orders.mixed]);
    expect(partial.status).toBe('available');
    const {rows:[localParcel]}=await q('SELECT status FROM parcels WHERE id=$1',[local.body.parcel_id]);
    expect(localParcel.status).toBe('collected');
    // The new one-shot secret is issued atomically after partial pickup.
    const {rows:[next]}=await q('SELECT code FROM pickup_reveal_codes WHERE order_id=$1',[orders.mixed]);
    expect(next?.code).toBeTruthy();
    expect(next.code).not.toBe(secret.code);
    // The import parcel is initially empty: the physical-proof guard MUST
    // reject quantities unsupported by an actual Hub receipt and KOM-BOX
    // placement. This spec tests pickup reconciliation, NOT a full customs /
    // transitaire E2E journey; those are certified separately.
    const importParcel=uuid();
    await q("INSERT INTO parcels (id,order_id,reference,type,status,relais_id) VALUES ($1,$2,$3,'standard','preparation',$4)",
      [importParcel,orders.mixed,'E2E-LR-'+tag('import-parcel'),relay]);
    await q("INSERT INTO parcel_items (parcel_id,order_item_id,product_id,quantity) VALUES ($1,$2,$3,1)",
      [importParcel,items.mixedImport,importProduct]);
    await expect(q('UPDATE parcel_items SET qty_allocated=1 WHERE parcel_id=$1 AND order_item_id=$2',
      [importParcel,items.mixedImport])).rejects.toThrow(/parcel_item_no_physical_proof/);

    // Minimal real-Postgres fixture for the *separate* import leg:
    // PO -> purchase allocation -> supplier receipt -> physical KOM-BOX.
    // No bypass of the runtime trigger, no fictitious qty_shipped for LOCAL.
    const supplier=uuid(),sku=uuid(),po=uuid(),allocation=uuid(),unit=uuid(),box=uuid();
    const hubRef=tag('mixed-import-hub');
    const supplierIdentity={provider:'manual',version:1,payload:{supplier_sku:hubRef}};
    // The teardown already uses a transaction-scoped disabled-trigger role
    // on the disposable localhost PostgreSQL. Register physical children in
    // LIFO order, ahead of existing order/parcel fixture cleanup.
    cleanup.trackSql('DELETE FROM suppliers WHERE id=$1',[supplier]);
    cleanup.trackSql('DELETE FROM product_skus WHERE id=$1',[sku]);
    cleanup.trackSql('DELETE FROM purchase_orders WHERE id=$1',[po]);
    cleanup.trackSql('DELETE FROM hub_physical_units WHERE id=ANY($1::uuid[])',[[unit,box]]);
    cleanup.trackSql('DELETE FROM international_shipments WHERE reference LIKE $1',[hubRef+'-SHIP%']);
    cleanup.trackSql('DELETE FROM international_shipment_hub_units WHERE physical_unit_id=ANY($1::uuid[])',[[unit,box]]);
    cleanup.trackSql('DELETE FROM hub_purchase_allocations WHERE id=$1',[allocation]);
    cleanup.trackSql('DELETE FROM hub_physical_unit_placements WHERE allocation_id=$1',[allocation]);

    await q("INSERT INTO suppliers (id,name,platform) VALUES ($1,$2,'cj')",[supplier,hubRef]);
    await q(`INSERT INTO product_skus
      (id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
      VALUES ($1,$2,$3,0,TRUE,'SUPPLIER',$4,$4,$5::jsonb)`,
      [sku,importProduct,'K-'+hubRef,hubRef,JSON.stringify(supplierIdentity)]);
    await q(`INSERT INTO purchase_orders
      (id,order_id,order_item_id,product_sku_id,supplier_id,supplier_sku,supplier_unit_ref,supplier_order_identity,qty,status)
      VALUES ($1,$2,$3,$4,$5,$6,$6,$7::jsonb,1,'confirmed')`,
      [po,orders.mixed,items.mixedImport,sku,supplier,hubRef,JSON.stringify(supplierIdentity)]);
    await q(`INSERT INTO hub_purchase_allocations
      (id,purchase_order_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,1,$9,$10)`,
      [allocation,po,orders.mixed,items.mixedImport,sku,supplier,hubRef,JSON.stringify(supplierIdentity),market.id,'relais:'+relay]);
    await q(`INSERT INTO hub_physical_units
      (id,reference,unit_type,state,external_ref,current_location_ref)
      VALUES ($1,$2,'SUPPLIER_PACKAGE','RECEIVED',$2,'DXB-HUB')`,[unit,hubRef]);
    // Le Hub exige RECEIVED comme état initial. Le marché de KOM-BOX est
    // ensuite dérivé des allocations au passage PACKED, jamais à l'INSERT.
    await q(`INSERT INTO hub_physical_units
      (id,reference,unit_type,state,current_location_ref)
      VALUES ($1,$2,'MARKET_PARCEL','RECEIVED','DXB-HUB')`,[box,hubRef+'-BOX']);
    await q("INSERT INTO hub_physical_unit_placements (physical_unit_id,allocation_id,quantity,operation_type) VALUES ($1,$2,1,'RECEIVE')",[unit,allocation]);
    // Une allocation ne peut pas être simultanément active dans le colis
    // fournisseur ET la KOM-BOX. Clôturer la source avant REPACK.
    await q(`UPDATE hub_physical_unit_placements
      SET removed_at=GREATEST(clock_timestamp(),placed_at+INTERVAL '1 microsecond')
      WHERE physical_unit_id=$1 AND allocation_id=$2 AND removed_at IS NULL`,[unit,allocation]);
    await q("INSERT INTO hub_physical_unit_placements (physical_unit_id,allocation_id,quantity,operation_type) VALUES ($1,$2,1,'REPACK')",[box,allocation]);
    // Transitions canoniques, dans l'ordre strict imposé par PostgreSQL.
    for(const state of ['IDENTIFIED','QUALITY_CHECKED','LOCATED','ALLOCATED','PICKED','PACKED'])
      await q('UPDATE hub_physical_units SET state=$1 WHERE id=$2',[state,box]);
    const {rows:[boxIdentity]}=await q('SELECT state,market_id FROM hub_physical_units WHERE id=$1',[box]);
    expect(boxIdentity).toMatchObject({state:'PACKED',market_id:market.id});
    const {rows:[proof]}=await q('SELECT received,boxed FROM hub_item_physical_proof($1)',[items.mixedImport]);
    expect(proof).toMatchObject({received:1,boxed:1});
    const {rows:[beforeShipment]}=await q(
      'SELECT qty_allocated,qty_packed,qty_shipped,qty_received FROM parcel_items WHERE parcel_id=$1 AND order_item_id=$2',
      [importParcel,items.mixedImport]);
    expect(beforeShipment).toMatchObject({qty_allocated:1,qty_packed:1,qty_shipped:0,qty_received:0});
    // Carrier/relay evidence is outside this scoped spec; transition here
    // represents arrival after the separately certified physical leg.
    // « Expédié » = remis au transitaire (migration 370) : le carton rejoint une expédition puis la remise est constatée.
    const {rows:[shipment]}=await q(
      "INSERT INTO international_shipments(market_id,reference,created_by,hub_draft) VALUES ($1,$2,$3,TRUE) RETURNING id",
      [market.id,hubRef+'-SHIP',String(agent)]);
    await q('INSERT INTO international_shipment_hub_units(shipment_id,physical_unit_id) VALUES ($1,$2)',[shipment.id,box]);
    await q("UPDATE hub_physical_units SET state='DISPATCHED' WHERE id=$1",[box]);
    await q("UPDATE international_shipments SET stage='handed_over',forwarder_name='Transitaire',transport_mode='sea' WHERE id=$1",[shipment.id]);
    // La réception import n'est constatée que par l'attestation immuable du relais (migration 371).
    await q("UPDATE international_shipments SET stage='local_delivery' WHERE id=$1",[shipment.id]);
    await q(`INSERT INTO international_shipment_relay_receipts (shipment_id,order_item_id,relais_id,expected_qty,received_qty,received_by,proof_ref)
      SELECT $1,$2,o.relais_id,1,1,$3,'E2E-ATT' FROM orders o WHERE o.id=$4`,[shipment.id,items.mixedImport,String(agent),orders.mixed]);
    await q(`UPDATE parcel_items SET qty_received=1,verified=TRUE
      WHERE parcel_id=$1 AND order_item_id=$2`,[importParcel,items.mixedImport]);
    await q("UPDATE parcels SET status='available',available_at=NOW() WHERE id=$1",[importParcel]);
    const second=await request(app).post('/api/pickup/collect/'+orders.mixed)
      .set('Authorization','Bearer '+token)
      .send({collected_by_name:'Client',pickup_code:next.code});
    expect(second.status).toBe(200);
    const {rows:[complete]}=await q('SELECT status FROM orders WHERE id=$1',[orders.mixed]);
    expect(complete.status).toBe('collected');
    const {rows:[history]}=await q("SELECT COUNT(*)::int AS n FROM order_status_history WHERE order_id=$1 AND status='collected'",[orders.mixed]);
    expect(history.n).toBe(1);
  });
  }
  test(marketCode==='KM'?'G6 N09 — une commande impayée ne peut être réceptionnée ni remise':'G6 N09-'+marketCode+' — une commande impayée ne peut être réceptionnée ni remise',async()=>{
    const financial=async()=>(await q(`SELECT (SELECT count(*)::int FROM cash_collections WHERE order_id=$1) AS cash,(SELECT count(*)::int FROM refunds WHERE order_id=$1) AS refunds,(SELECT count(*)::int FROM wallet_transactions WHERE reference_id=$1) AS wallet`,[orders.unpaid])).rows[0];
    const money=await financial();
    expect(money).toEqual({cash:0,refunds:0,wallet:0});
    const before=await receiptState('unpaid');
    expect(before.order_state.payment_status).toBe('pending');
    const response=await send('unpaid');
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('LOCAL_RECEIPT_ORDER_NOT_READY');
    expect(await receiptState('unpaid')).toEqual(before);
    const pickupRefused=await request(app).post('/api/pickup/collect/'+orders.unpaid)
      .set('Authorization','Bearer '+token).send({collected_by_name:'Client'});
    expect(pickupRefused.status).toBe(409);
    expect(await receiptState('unpaid')).toEqual(before);
    expect(await financial()).toEqual(money);
  });

  test.each(['relayA','relayB'])('G6 N21/N22-'+marketCode+' — %s : lecture et réception limitées au relais affecté',async which=>{
    const [legitimate,foreign]=which==='relayA'?[token,foreignToken]:[foreignToken,token];
    const before=await receiptState(which);
    const statusPath='/api/pickup/status/'+orders[which];

    const deniedRead=await request(app).get(statusPath).set('Authorization','Bearer '+foreign);
    expect(deniedRead.status).toBe(403);
    expect(deniedRead.body).toEqual({error:"Cette commande n'appartient pas à votre relais"});

    const deniedReceipt=await send(which,foreign);
    expect(deniedReceipt.status).toBe(403);
    expect(deniedReceipt.body.code).toBe('LOCAL_RECEIPT_RELAY_FORBIDDEN');
    expect(await receiptState(which)).toEqual(before);

    const allowedRead=await request(app).get(statusPath).set('Authorization','Bearer '+legitimate);
    expect(allowedRead.status).toBe(200);
    expect(allowedRead.body.order_ref).toBe(refs[which]);
    expect((await send(which,legitimate)).status).toBe(200);
    const after=await receiptState(which);
    expect(after.order_state.status).toBe('available');
    expect(after.scans.filter(scan=>scan.step==='relais_received')).toHaveLength(1);

    const relayId=which==='relayA'?relay:foreignRelay;
    const issued=await pickup('/credential',clientToken,{relais_id:relayId});
    expect(issued.status).toBe(201);
    const opened=await pickup('/open',legitimate,{credential:issued.body.code});
    expect(opened.status).toBe(200);
    const sessionId=opened.body.sessionId;
    expect(opened.body.orders.map(x=>x.id)).toContain(orders[which]);
    expect(opened.body.orders.map(x=>x.id)).not.toContain(orders[which==='relayA'?'relayB':'relayA']);
    const sessionSnapshot=async()=>(await q('SELECT to_jsonb(s) AS session, ARRAY(SELECT to_jsonb(i) FROM pickup_client_session_items i WHERE i.session_id=s.id ORDER BY i.id) AS items FROM pickup_client_sessions s WHERE s.id=$1',[sessionId])).rows[0];
    const original=await sessionSnapshot(),orderBefore=await receiptState(which);
    const read=await request(app).get('/api/pickup/client-session/'+sessionId).set('Authorization','Bearer '+foreign);
    expect(read.status).toBe(404);
    expect(read.body).toEqual({code:'PICKUP_SESSION_UNKNOWN'});
    const denied=await pickup('/'+sessionId+'/confirm',foreign,{});
    expect(denied.status).toBe(404);
    expect(denied.body).toEqual({code:'PICKUP_SESSION_UNKNOWN'});
    expect(await sessionSnapshot()).toEqual(original);
    expect(await receiptState(which)).toEqual(orderBefore);
    const allowed=await request(app).get('/api/pickup/client-session/'+sessionId).set('Authorization','Bearer '+legitimate);
    expect(allowed.status).toBe(200);
    expect(await sessionSnapshot()).toEqual(original);
    expect((await pickup('/'+sessionId+'/cancel',legitimate,{})).status).toBe(200);
  });

  if(marketCode==='KM') test('G6 N29 — session absente et client connecté ne peuvent pas ouvrir le retrait',async()=>{
    expect((await send('restricted')).status).toBe(200);
    const issued=await pickup('/credential',clientToken,{relais_id:relay});
    expect(issued.status).toBe(201);
    const body={credential:issued.body.code};
    const before=await receiptState('restricted');
    const codeHash=createHash('sha256').update(body.credential).digest('hex');
    const readSession=async()=>{
      const {rows:[session]}=await q(
        'SELECT status,opened_by,attempts FROM pickup_client_sessions WHERE code_hash=$1',[codeHash]);
      return session;
    };
    const initial=await readSession();
    expect(initial).toEqual({status:'ISSUED',opened_by:null,attempts:0});

    expect((await request(app).post('/api/pickup/client-session/open').send(body)).status).toBe(401);
    expect(await readSession()).toEqual(initial);
    expect(await receiptState('restricted')).toEqual(before);
    expect((await pickup('/open',clientToken,body)).status).toBe(403);
    expect(await readSession()).toEqual(initial);
    expect(await receiptState('restricted')).toEqual(before);

    const opened=await pickup('/open',token,body);
    expect(opened.status).toBe(200);
    expect(opened.body.orders).toEqual(expect.arrayContaining([expect.objectContaining({id:orders.restricted})]));
    expect(await readSession()).toEqual({status:'OPEN',opened_by:agent,attempts:0});
  });

  test('G6 N23-'+marketCode+' — justificatifs invalides, compteur PostgreSQL et blocage du justificatif valide',async()=>{
    expect((await send('lockout')).status).toBe(200);
    const issued=await pickup('/credential',clientToken,{relais_id:relay});
    expect(issued.status).toBe(201);
    const credential=issued.body.code;
    expect(credential).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const codeHash=createHash('sha256').update(credential).digest('hex');
    const before=await receiptState('lockout');
    const open=body=>pickup('/open',token,body);
    const countFailures=async()=>{
      const {rows:[result]}=await q(
        'SELECT count(*)::int AS n FROM pickup_collect_failures WHERE agent_id=$1 AND relais_id=$2',
        [agent,relay]);
      return result.n;
    };

    expect(await countFailures()).toBe(0);
    const wrongCode=(credential[0]==='A'?'B':'A')+credential.slice(1);
    const invalid=[
      [{},400,'PICKUP_SESSION_CREDENTIAL_INVALID'],
      [{credential:credential.slice(-4)},400,'PICKUP_SESSION_CREDENTIAL_INVALID'],
      ...Array.from({length:3},()=>[{credential:wrongCode},404,'PICKUP_SESSION_UNKNOWN']),
    ];

    for(const [index,[body,status,code]] of invalid.entries()){
      const response=await open(body);
      expect(response.status).toBe(status);
      expect(response.body).toEqual({code});
      expect(await countFailures()).toBe(index+1);
    }

    const locked=await open({credential});
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('PICKUP_SESSION_AGENT_LOCKED');
    expect(await countFailures()).toBe(5);
    const {rows:[session]}=await q(
      'SELECT status,opened_by FROM pickup_client_sessions WHERE code_hash=$1',[codeHash]);
    expect(session).toEqual({status:'ISSUED',opened_by:null});
    expect(await receiptState('lockout')).toEqual(before);
  });

  test('G6 N24-'+marketCode+' — deux agents confirment la même unité en parallèle, une seule remise persiste',async()=>{
    const [first,second]=raceAgents.map(actorToken);
    const received=await send('race',first);
    expect(received.status).toBe(200);
    const issued=await pickup('/credential',clientToken,{relais_id:relay});
    expect(issued.status).toBe(201);
    const opened=await pickup('/open',first,{credential:issued.body.code});
    expect(opened.status).toBe(200);
    const sessionId=opened.body.sessionId;
    expect((await pickup('/'+sessionId+'/scan',first,{code:received.body.parcel_reference})).status).toBe(200);

    const results=await Promise.all([first,second].map(auth=>pickup('/'+sessionId+'/confirm',auth,{})));
    expect(results.map(response=>response.status).sort()).toEqual([200,409]);
    const winner=results.findIndex(response=>response.status===200);
    expect(results[1-winner].body.code).toBe('PICKUP_SESSION_NOT_OPEN');
    expect(results[winner].body.orders).toMatchObject([{
      order_id:orders.race,units:1,order_status:'collected',
    }]);

    const after=await receiptState('race');
    expect(after.order_state.status).toBe('collected');
    expect(after.parcel_items).toMatchObject([{qty_collected:1}]);
    expect(after.scans.filter(scan=>scan.step==='collected')).toMatchObject([{scanned_by:raceAgents[winner]}]);
    const {rows:[session]}=await q(
      `SELECT s.status,count(i.id)::int AS selected
       FROM pickup_client_sessions s LEFT JOIN pickup_client_session_items i ON i.session_id=s.id
       WHERE s.id=$1 AND i.order_id=$2 GROUP BY s.id`,[sessionId,orders.race]);
    expect(session).toEqual({status:'CONSUMED',selected:1});
  });

  test('G6 N28-'+marketCode+' — réponse HTTP 500 après commit : reprise sans double remise',async()=>{
    const auth=actorToken(raceAgents[1]);
    const received=await send('fault',auth);
    expect(received.status).toBe(200);
    const issued=await pickup('/credential',clientToken,{relais_id:relay});
    expect(issued.status).toBe(201);
    const opened=await pickup('/open',auth,{credential:issued.body.code});
    expect(opened.status).toBe(200);
    const sid=opened.body.sessionId;
    expect((await pickup('/'+sid+'/scan',auth,{code:received.body.parcel_reference})).status).toBe(200);
    lostResponseSession=sid;
    try{
      const failed=await pickup('/'+sid+'/confirm',auth,{});
      expect(failed.status).toBe(500);
      expect(failed.body).toEqual({code:'TEST_RESPONSE_LOST_AFTER_COMMIT'});
      expect(lostResponses).toBe(1);
    }finally{lostResponseSession=null;}
    const committed=await receiptState('fault');
    expect(committed.order_state.status).toBe('collected');
    expect(committed.parcel_items).toMatchObject([{qty_collected:1}]);
    expect(committed.scans.filter(s=>s.step==='collected')).toHaveLength(1);
    const replay=await pickup('/'+sid+'/confirm',auth,{});
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({code:'PICKUP_SESSION_NOT_OPEN'});
    expect(await receiptState('fault')).toEqual(committed);
  });

  test('G6 N37-'+marketCode+' — preuve de remise, registre des communications et accès privé sur le même dossier',async()=>{
    const auth=actorToken(raceAgents[0]);
    const received=await send('document',auth);
    expect(received.status).toBe(200);
    const issued=await pickup('/credential',clientToken,{relais_id:relay});
    expect(issued.status).toBe(201);
    const opened=await pickup('/open',auth,{credential:issued.body.code});
    expect(opened.status).toBe(200);
    const sid=opened.body.sessionId;
    expect((await pickup('/'+sid+'/scan',auth,{code:received.body.parcel_reference})).status).toBe(200);
    const done=await pickup('/'+sid+'/confirm',auth,{});
    expect(done.status).toBe(200);
    const id=orders.document;
    const committed=await receiptState('document');
    const scans=committed.scans.filter(s=>s.step==='collected');
    expect(scans).toHaveLength(1);
    expect(committed.order_state.status).toBe('collected');
    const proof=require('../../services/documents/pickup-proof');
    const doc=await proof.issueForHandoff(scans[0].id,{issuedBy:raceAgents[0]});
    const replay=await proof.issueForHandoff(scans[0].id,{issuedBy:raceAgents[0]});
    expect(doc).toMatchObject({order_id:id,subject_id:scans[0].id,owner_user_id:user,status:'available',document_type:'pickup_proof',subject_type:'pickup_handoff'});
    expect(replay.id).toBe(doc.id);
    expect(doc.metadata.order_reference).toBe(refs.document);
    expect(doc.pdf_content.subarray(0,4).toString()).toBe('%PDF');
    expect(createHash('sha256').update(doc.pdf_content).digest('hex')).toBe(doc.pdf_sha256);
    expect((await q("SELECT count(*)::int n FROM transaction_documents WHERE order_id=$1 AND document_type='pickup_proof' AND subject_id=$2",[id,scans[0].id])).rows[0].n).toBe(1);

    const list=await request(app).get('/api/auth/me/documents').query({order_reference:refs.document}).set('Authorization','Bearer '+clientToken);
    expect(list.status).toBe(200);
    expect(list.body.documents).toEqual(expect.arrayContaining([expect.objectContaining({id:doc.id,reference:doc.reference,status:'available'})]));
    const url='/api/auth/me/documents/'+doc.id+'/download';
    const own=await request(app).get(url).set('Authorization','Bearer '+clientToken);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toContain('application/pdf');
    expect(own.headers['cache-control']).toBe('private, no-store');
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set('Authorization','Bearer '+foreignToken)).status).toBe(404);

    const registry=require('../../services/documents/communications-registry');
    const opts={marketIds:[market.id],marketCode:market.code,orderReference:refs.document,canDownload:true};
    const view=await registry.list(db,opts);
    const key='transaction:'+doc.id;
    expect(view.records).toEqual(expect.arrayContaining([expect.objectContaining({id:key,order_reference:refs.document,client_id:user,market_code:market.code,state:'generated',pdf_ready:true})]));
    expect(await registry.readPdf(db,{marketIds:[market.id],marketCode:market.code,id:key})).toEqual(doc.pdf_content);
    const {rows:[other]}=await q("SELECT id,code FROM markets WHERE code IN ('KM','CM','CG') AND code<>$1 ORDER BY code LIMIT 1",[market.code]);
    expect(await registry.readPdf(db,{marketIds:[other.id],marketCode:other.code,id:key})).toBeNull();
    expect((await registry.list(db,{...opts,marketIds:[other.id],marketCode:other.code})).records).toEqual([]);
    const notifications=(await q("SELECT id FROM client_notifications WHERE entity_type='order' AND entity_id=$1 AND user_id=$2",[id,user])).rows;
    expect(view.records.filter(x=>x.source==='inapp').map(x=>x.id).sort()).toEqual(notifications.map(x=>'inapp:'+x.id).sort());
    expect((await q("SELECT count(*)::int n FROM notification_log WHERE order_ref IN ($1,$2) AND lower(status) IN ('sent','delivered','success','ok')",[refs.document,id])).rows[0].n).toBe(0);
    expect(await receiptState('document')).toEqual(committed);
  });
 });
});
