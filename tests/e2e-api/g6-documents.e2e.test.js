'use strict';
/** @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * G6: fixtures multi-marché de multi-market.certification; aucun paiement réel.
 */
const request = require('../helpers/supertest-order-key');
const express = require('express');
const { signAuthToken } = require('../../utils/auth-session');
const {
  describeE2E, createCleanup, activateLocalPrice, authorizeCentralCollectionForTest,
  tag, uuid,
} = require('../helpers/e2eDbKit');

jest.setTimeout(120000);

// Tarif de vente transport par marché (par kg) dans la devise commerciale ; KM utilise le tarif global KMF.
const MARKETS = [{ label: 'KM', currency: 'KMF', price: 25000, tariff: null }];
const CODES = ['GA', 'SN', 'BJ', 'TG', 'GH', 'KE', 'TZ', 'UG', 'RW', 'ML', 'NE', 'BF'];

describeE2E('G6 documents — avoir, isolation et reprise', ({ db }) => {
  let cleanup; let app; let token; let foreignToken; const buyerId = uuid(), foreignId=uuid(), adminId=uuid(); const ctx = {};

  const body = (c, extra = {}) => ({
    items: [{ product_id: c.productId, quantity: 1 }], relais_id: c.relaisId,
    payment_mode: 'stripe_eur', tracking_phone: '+269000999', ...extra,
  });
  const post = (c, extra) => request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(body(c, extra));
  const trackOrder = (orderId) => {
    cleanup.trackSql(`SET session_replication_role = replica;
      DELETE FROM refunds WHERE order_id='${orderId}';
      DELETE FROM invoices WHERE order_id='${orderId}';
      DELETE FROM order_item_cost_imputations WHERE order_id='${orderId}';
      DELETE FROM order_item_real_cost_allocations WHERE order_id='${orderId}';
      DELETE FROM order_cost_entry_events WHERE order_id='${orderId}';
      DELETE FROM pickup_reveal_codes WHERE order_id='${orderId}';
      DELETE FROM pickup_print_tokens WHERE order_id='${orderId}';
      DELETE FROM transaction_documents WHERE order_id='${orderId}';
      DELETE FROM sms_log WHERE order_id='${orderId}';
      DELETE FROM scans WHERE order_id='${orderId}';
      DELETE FROM parcels WHERE order_id='${orderId}';
      DELETE FROM mobile_money_transactions WHERE order_id='${orderId}';
      DELETE FROM cash_collections WHERE order_id='${orderId}';
      DELETE FROM order_items WHERE order_id='${orderId}';
      DELETE FROM order_status_history WHERE order_id='${orderId}';
      DELETE FROM orders WHERE id='${orderId}';
      SET session_replication_role = origin;`);
  };

  beforeAll(async () => {
    const target=require('../helpers/e2eDbKit').assertTestDatabase();
    if(!['127.0.0.1','localhost','::1','[::1]'].includes(target.host)) throw new Error('G6 loopback PostgreSQL uniquement');
    cleanup = createCleanup(db);
    const { rows: used } = await db.query('SELECT code FROM markets');
    const occupied = new Set(used.map((r) => r.code));
    const free = CODES.filter((c) => !occupied.has(c));
    if (free.length < MARKETS.length) throw new Error('Pas assez de codes marché E2E libres');

    await db.query(`INSERT INTO users (id, full_name, email, phone, role) VALUES ($1,'E2E Certif Buyer',$2,$3,'client')`,
      [buyerId, `${tag('certif')}@komerce.test`, `+2693${Math.floor(Math.random() * 9e6 + 1e6)}`]);
    cleanup.trackSql(`DELETE FROM users WHERE id='${buyerId}'`);
    token = signAuthToken({ id: buyerId, role: 'client' }, { method: 'e2e' });
    for(const [id,role] of [[foreignId,'client'],[adminId,'admin']]){
      await db.query('INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,$5)',[id,tag('g6-doc-'+role),tag('doc-'+role)+'@komerce.test','+2694'+String(Math.floor(1000000+Math.random()*9000000)),role]);
      cleanup.track('users','id',id);
    }
    foreignToken=signAuthToken({id:foreignId,role:'client'},{method:'e2e'});

    for (const [i, m] of MARKETS.entries()) {
      const c = { ...m, marketId: uuid(), relaisId: uuid(), code: free[i] };
      await db.query(`INSERT INTO markets (id,code,name,currency,minor_unit,is_active,lifecycle_status)
                      VALUES ($1,$2,$3,$4,0,true,'ACTIVE')`, [c.marketId, c.code, `E2E Certif ${m.label}`, m.currency]);
      cleanup.trackSql(`SET session_replication_role = replica;
        DELETE FROM market_transport_sale_rates WHERE market_id='${c.marketId}';
        DELETE FROM market_central_collection_modes WHERE market_id='${c.marketId}';
        DELETE FROM market_delivery_attestations WHERE market_id='${c.marketId}';
        DELETE FROM product_market_exposure WHERE market_id='${c.marketId}';
        DELETE FROM product_market_price_drafts WHERE market_id='${c.marketId}';
        DELETE FROM recipients WHERE relais_id='${c.relaisId}';
        DELETE FROM relais WHERE id='${c.relaisId}';
        DELETE FROM markets WHERE id='${c.marketId}';
        SET session_replication_role = origin;`);
      await db.query(`INSERT INTO relais (id,name,agent_name,phone,address,island,market_id)
                      VALUES ($1,$2,'E2E Agent','+269000555','E2E Certif','Ngazidja',$3)`,
      [c.relaisId, `E2E Relais ${m.label} ${tag('r')}`, c.marketId]);
      await authorizeCentralCollectionForTest(db,cleanup,c.marketId,'stripe_eur');
      ctx[m.label] = c;
    }

    app = express();
    app.use(require('cookie-parser')());
    app.use('/api/auth/me/documents', require('../../routes/documents')); // montage déplacé après JSON ci-dessous
    app.use(express.json());
    // Injection uniquement sur la frontière de réponse HTTP, après le commit métier.
    app.use((req,res,next)=>{
      if(req.method==='POST' && req.path==='/api/orders' && req.get('X-G6-Lose-Response')==='1'){
        const send=res.json.bind(res);
        res.json=value=>{
          if(res.statusCode===201 && value?.order?.id) { res.status(500); return send({error:'G6 simulated response failure after commit',code:'G6_RESPONSE_LOST'}); }
          return send(value);
        };
      }
      next();
    });
    app.use('/api/orders', require('../../routes/orders'));
    app.use('/api/auth/me/notifications', require('../../routes/client-notifications'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));
  });

  afterAll(async () => { if (cleanup) await cleanup.run(); });


  async function seed(label,{stock=50,sku=false,activePrice=true,exposed=true}={}){
    const c={...ctx[label],productId:uuid()};
    await db.query("INSERT INTO products(id,name,price_kmf,stock,inventory_model) VALUES($1,$2,25000,$3,$4)",[c.productId,tag('g6-product'),stock,sku?'SKU':'LEGACY_VARIANTS']);
    await require('../helpers/e2eDbKit').attachTestSupplier(db, c.productId);
    cleanup.track('products','id',c.productId);
    await activateLocalPrice(db,cleanup,{marketId:c.marketId,productId:c.productId,amount:c.price,currency:c.currency});
    if(!activePrice)await db.query('DELETE FROM product_market_price_drafts WHERE product_id=$1 AND market_id=$2',[c.productId,c.marketId]);
    if(!exposed)await db.query("UPDATE product_market_exposure SET commercial_exposure='DISABLED' WHERE product_id=$1 AND market_id=$2",[c.productId,c.marketId]);
    return c;
  }

  const receipts=require('../../services/documents/refund-receipt');
  const invoices=require('../../services/invoice-service');
  const {reserveVerifiedShortage}=require('../../services/item-refund-reservation-service');
  const {claimRefundIntent}=require('../../services/refund-intent-ledger');
  const {reconcileRefundIntent}=require('../../services/refund-intent-reconciliation');
  const {finalizeVerifiedRefund}=require('../../services/item-refund-psp-orchestrator');
  const {reconcileDocuments,DETECTORS}=require('../../services/documents/document-reconciliation');
  const {createSupplierShortageIncident}=require('../../services/incident-write-service');
  const q=(sql,args)=>db.query(sql,args);
  const auth=(req,t=token)=>req.set('Authorization','Bearer '+t);
  const docPath='/api/auth/me/documents', notifPath='/api/auth/me/notifications';

  async function fixture(){
    const a=await seed('KM'), b=await seed('KM');
    const out=await post(a,{items:[{product_id:a.productId,quantity:3},{product_id:b.productId,quantity:1}]});
    if(out.body?.order?.id)trackOrder(out.body.order.id);
    expect(out.status).toBe(201);
    const orderId=out.body.order.id;
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
      DELETE FROM transaction_documents WHERE order_id='${orderId}';
      DELETE FROM client_notifications WHERE entity_type='order' AND entity_id='${orderId}';
      DELETE FROM order_item_refund_reservations WHERE order_id='${orderId}';
      DELETE FROM refund_execution_intents WHERE order_id='${orderId}';
      DELETE FROM incidents WHERE order_id='${orderId}';
      COMMIT;`);
    const capture='pi_'+tag('doc-capture');
    // Précondition payée et constat de rupture, pas un paiement ni un geste fournisseur sous test.
    await q("UPDATE orders SET status='ordered',payment_status='paid',stripe_payment_id=$2 WHERE id=$1",[orderId,capture]);
    const invoice=await invoices.getOrCreateInvoice(orderId);
    const {rows:[item]}=await q('SELECT id,quantity FROM order_items WHERE order_id=$1 AND product_id=$2',[orderId,a.productId]);
    const {incident}=await createSupplierShortageIncident(db,{purchaseLineId:uuid(),orderId,orderItemId:item.id,missingQuantity:1,receivedQuantity:2,reason:'Fixture rupture attestée avant retrait'});
    const input={orderId,orderItemId:item.id,incidentId:incident.id,quantity:1,operationKey:uuid(),reason:'Rupture vérifiée avant tout retrait',actor:{id:adminId,role:'admin'}};
    const reserved=await reserveVerifiedShortage(input);
    expect(reserved).toMatchObject({status:'reserved',paid:false,quantity:1});
    expect((await q('SELECT id FROM refunds WHERE order_id=$1',[orderId])).rows).toEqual([]);
    const invoiceBefore=(await q('SELECT to_jsonb(i) AS data FROM invoices i WHERE id=$1',[invoice.id])).rows[0].data;
    const providerRef='re_'+tag('doc-refund');
    await claimRefundIntent({intentId:reserved.intentId});
    // Simulation de la seule frontière réseau GET. Le vérificateur de preuve,
    // les transitions du ledger et la finalisation SQL restent réels.
    const retrieve=jest.fn().mockResolvedValue({id:providerRef,payment_intent:capture,currency:'eur',amount:Math.round(Number(reserved.amountEur)*100),status:'succeeded'});
    const verified=await reconcileRefundIntent({intentId:reserved.intentId,providerRefundId:providerRef,stripe:{refunds:{retrieve}}});
    expect(verified).toMatchObject({status:'confirmed',complete:true});
    expect(retrieve).toHaveBeenCalledTimes(1);
    return {orderId,item,invoiceBefore,invoiceId:invoice.id,reference:out.body.order.reference,reserved,providerRef,capture};
  }
  const finalize=f=>finalizeVerifiedRefund({reservationId:f.reserved.reservationId,providerRef:f.providerRef});
  async function financial(f){
    return (await q(`SELECT o.status,o.payment_status,o.total_kmf,o.total_eur,o.fx_snapshot,
      ARRAY(SELECT to_jsonb(i) FROM order_items i WHERE i.order_id=o.id ORDER BY i.id) AS items,
      ARRAY(SELECT to_jsonb(r) FROM refunds r WHERE r.order_id=o.id ORDER BY r.id) AS refunds,
      ARRAY(SELECT to_jsonb(w) FROM wallet_transactions w WHERE w.reference_id=o.id ORDER BY w.id) AS wallet,
      ARRAY(SELECT to_jsonb(c) FROM cash_collections c WHERE c.order_id=o.id ORDER BY c.id) AS cash
      FROM orders o WHERE o.id=$1`,[f.orderId])).rows[0];
  }
  async function document(f){
    return (await q("SELECT * FROM transaction_documents WHERE order_id=$1 AND document_type='refund_receipt'",[f.orderId])).rows;
  }
  function scopedDetector(f){
    // Exécute les détecteurs canoniques avec la restriction de fixture
    // AVANT LIMIT ; aucun document d'un autre dossier n'est réconcilié.
    return {query:(sql,args)=>{
      if(sql===DETECTORS.invoice.sql)return q(sql.replace('ORDER BY o.created_at','AND o.id=$2 ORDER BY o.created_at'),[...args,f.orderId]);
      if(sql===DETECTORS.pickup_proof.sql)return q(sql.replace('ORDER BY s.created_at','AND s.order_id=$2 ORDER BY s.created_at'),[...args,f.orderId]);
      if(sql===DETECTORS.refund_receipt.sql)return q(sql.replace('ORDER BY r.completed_at','AND r.order_id=$2 ORDER BY r.completed_at'),[...args,f.orderId]);
      throw new Error('Unscoped detector forbidden');
    }};
  }

  it('G6 N26a/N37 — avoir partiel réel, facture immuable et téléchargement privé',async()=>{
    const f=await fixture(), before=await financial(f);
    expect(before.items.every(i=>i.qty_collected===0&&i.qty_refunded===0)).toBe(true);
    expect(await document(f)).toEqual([]);
    expect(await finalize(f)).toMatchObject({status:'confirmed',paid:true,replayed:false});
    const after=await financial(f);
    expect(after.refunds).toHaveLength(1);
    expect(after.refunds[0]).toMatchObject({status:'completed',refund_type:'item:'+f.reserved.reservationId,stripe_refund_id:f.providerRef});
    expect(Number(after.refunds[0].amount_kmf)).toBe(Number(f.reserved.amountKmf));
    expect(Number(after.refunds[0].amount_eur)).toBe(Number(f.reserved.amountEur));
    expect(after.items.find(i=>i.id===f.item.id)).toMatchObject({qty_collected:0,qty_refunded:1});
    expect(after.items.filter(i=>i.id!==f.item.id)).toEqual(before.items.filter(i=>i.id!==f.item.id));
    expect(after.wallet).toEqual(before.wallet);expect(after.cash).toEqual(before.cash);
    expect(after.total_kmf).toBe(before.total_kmf);
    const docs=await document(f);expect(docs).toHaveLength(1);
    const d=docs[0];
    expect(d.owner_user_id).toBe(buyerId);
    expect(d.metadata).toMatchObject({partial:true,invoice_id:f.invoiceId,refund_id:after.refunds[0].id,refund_currency:'EUR',market_currency:'KMF',line:{order_item_id:f.item.id,quantity:1,line_quantity:3},payer:{user_id:buyerId,capture_ref:f.capture,provider_ref:f.providerRef},original_invoice_immutable:true});
    expect((await q('SELECT to_jsonb(i) AS data FROM invoices i WHERE id=$1',[f.invoiceId])).rows[0].data).toEqual(f.invoiceBefore);
    const listing=await auth(request(app).get(docPath).query({order_reference:f.reference}));
    expect(listing.status).toBe(200);
    expect(listing.body.documents.map(x=>x.id)).toEqual(expect.arrayContaining([d.id,f.invoiceId]));
    const other=await auth(request(app).get(docPath).query({order_reference:f.reference}),foreignToken);
    expect(other.status).toBe(200);expect(other.body.documents).toEqual([]);
    for(const id of [d.id,f.invoiceId]){
      const denied=await auth(request(app).get(docPath+'/'+id+'/download'),foreignToken);
      expect(denied.status).toBe(404);
    }
    const pdf=await auth(request(app).get(docPath+'/'+d.id+'/download'));
    expect(pdf.status).toBe(200);expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    const materialized=(await document(f))[0];
    expect(materialized.status).toBe('available');
    expect(Buffer.isBuffer(materialized.pdf_content)).toBe(true);
    expect(materialized.pdf_content.subarray(0,4).toString()).toBe('%PDF');
    expect(await finalize(f)).toMatchObject({replayed:true,paid:true});
    expect((await document(f)).map(x=>x.id)).toEqual([d.id]);
    expect(await financial(f)).toEqual(after);
  });

  it('G6 N38/N37 — panne documentaire après commit, reprise réelle et notification récupérée sans doublon',async()=>{
    const f=await fixture();
    // L'émetteur réel est temporairement indisponible une seule fois.
    const failure=jest.spyOn(receipts,'issue').mockRejectedValueOnce(new Error('G6_DOCUMENT_FAILURE'));
    try{expect(await finalize(f)).toMatchObject({status:'confirmed',paid:true});expect(failure).toHaveBeenCalledTimes(1);}
    finally{failure.mockRestore();}
    const committed=await financial(f);
    expect(committed.refunds).toHaveLength(1);
    expect(committed.items.find(i=>i.id===f.item.id).qty_refunded).toBe(1);
    expect(await document(f)).toEqual([]);
    const dbScoped=scopedDetector(f);
    const detection=await reconcileDocuments({db:dbScoped,dryRun:true});
    expect(detection.families.refund_receipt.missing).toBe(1);
    expect(await document(f)).toEqual([]);
    const recovered=await reconcileDocuments({db:dbScoped,issuedBy:adminId});
    expect(recovered.families.refund_receipt).toMatchObject({missing:1,issued:1,failed:[]});
    const docs=await document(f);expect(docs).toHaveLength(1);
    expect((await reconcileDocuments({db:dbScoped})).families.refund_receipt).toMatchObject({missing:0,issued:0,failed:[]});
    expect(await financial(f)).toEqual(committed);
    // État métier déjà committé mais notification in-app absente (panne de projection).
    await q("UPDATE orders SET status='preparation' WHERE id=$1",[f.orderId]);
    // Le checkout peut avoir déjà émis order.received : conserver cet historique.
    // Faire établir le jalon courant par le projecteur canonique, puis simuler
    // exactement sa perte, sans supprimer ni confondre les jalons précédents.
    await require('../../services/client-notification-service').reconcileOrderForId(f.orderId);
    const n=()=>q("SELECT id,event_key,user_id,order_reference FROM client_notifications WHERE entity_id=$1 AND entity_type='order' AND event_key='order.preparation'",[f.orderId]);
    const history=()=>q("SELECT id,event_key,status,user_id,order_reference FROM client_notifications WHERE entity_id=$1 AND entity_type='order' AND event_key<>'order.preparation' ORDER BY id",[f.orderId]);
    const historical=(await history()).rows;
    expect((await n()).rows).toEqual([expect.objectContaining({event_key:'order.preparation',user_id:buyerId})]);
    await q("DELETE FROM client_notifications WHERE entity_id=$1 AND entity_type='order' AND event_key='order.preparation'",[f.orderId]);
    expect((await n()).rows).toEqual([]);
    const sms=()=>q('SELECT count(*)::int AS n FROM sms_log WHERE order_id=$1',[f.orderId]);
    const smsBefore=await sms();
    for(let i=0;i<2;i++){
      const own=await auth(request(app).get(notifPath));
      expect(own.status).toBe(200);
      expect(own.body.notifications.filter(x=>x.order_reference===f.reference)).toEqual([expect.objectContaining({event_key:'order.preparation'})]);
    }
    const ns=(await n()).rows;expect(ns).toHaveLength(1);
    expect(ns[0]).toMatchObject({user_id:buyerId,event_key:'order.preparation',order_reference:f.reference});
    const foreign=await auth(request(app).get(notifPath),foreignToken);
    expect(foreign.body.notifications.some(x=>x.order_reference===f.reference)).toBe(false);
    expect((await auth(request(app).post(notifPath+'/'+ns[0].id+'/ack'),foreignToken)).status).toBe(404);
    expect((await n()).rows).toEqual(ns);
    expect((await history()).rows).toEqual(historical);
    expect((await sms()).rows).toEqual(smsBefore.rows);
  });
});
