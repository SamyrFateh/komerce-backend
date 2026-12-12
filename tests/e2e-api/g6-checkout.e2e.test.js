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
const MARKETS = [
  { label: 'KM', currency: 'KMF', price: 25000, tariff: null },
  { label: 'CM', currency: 'XAF', price: 38000, tariff: 90 },
  { label: 'CG', currency: 'XAF', price: 41000, tariff: 95 },
];
const CODES = ['GA', 'SN', 'BJ', 'TG', 'GH', 'KE', 'TZ', 'UG', 'RW', 'ML', 'NE', 'BF'];

describeE2E('G6 checkout — refus et acceptation explicite', ({ db }) => {
  let cleanup; let app; let token; const buyerId = uuid(); const ctx = {};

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
    app.use('/api/payments', require('../../routes/payments'));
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
    app.use('/api/pickup', require('../../routes/pickup-secret'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));
  });

  afterAll(async () => { if (cleanup) await cleanup.run(); });


  async function seed(label,{stock=50,sku=false,activePrice=true,exposed=true}={}){
    const c={...ctx[label],productId:uuid()};
    await db.query("INSERT INTO products(id,name,price_kmf,stock,inventory_model) VALUES($1,$2,25000,$3,$4)",[c.productId,tag('g6-product'),stock,sku?'SKU':'LEGACY_VARIANTS']);
    cleanup.track('products','id',c.productId);
    await activateLocalPrice(db,cleanup,{marketId:c.marketId,productId:c.productId,amount:c.price,currency:c.currency});
    if(!activePrice)await db.query('DELETE FROM product_market_price_drafts WHERE product_id=$1 AND market_id=$2',[c.productId,c.marketId]);
    if(!exposed)await db.query("UPDATE product_market_exposure SET commercial_exposure='DISABLED' WHERE product_id=$1 AND market_id=$2",[c.productId,c.marketId]);
    return c;
  }
  async function effects(c){
    const {rows:[s]}=await db.query(`SELECT p.stock,
      (SELECT count(*)::int FROM orders WHERE user_id=$2) AS orders,
      (SELECT count(*)::int FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.user_id=$2) AS items,
      (SELECT count(*)::int FROM local_stock_allocations a JOIN orders o ON o.id=a.order_id WHERE o.user_id=$2) AS allocations,
      (SELECT count(*)::int FROM cash_collections a JOIN orders o ON o.id=a.order_id WHERE o.user_id=$2) AS cash,
      (SELECT count(*)::int FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id JOIN orders o ON o.id=i.order_id WHERE o.user_id=$2) AS purchases
      FROM products p WHERE p.id=$1`,[c.productId,buyerId]);
    return s;
  }
  async function refuse(c,extra,code,status=409){
    const before=await effects(c);
    const res=await post(c,{expected_total_kmf:25000,...extra});
    if(res.body?.order?.id)trackOrder(res.body.order.id);
    expect(res.status).toBe(status);
    if(code)expect(res.body.code).toBe(code);
    expect(res.body.order).toBeUndefined();
    expect(await effects(c)).toEqual(before);
    return res;
  }
  describe.each(['KM','CM','CG'])('%s — prix/exposition en devise marché',(label)=>{
    it('G6 N01 — prix local absent : aucun achat ni réserve',async()=>{
      await refuse(await seed(label,{activePrice:false}),{},'market_price_not_purchasable');
    });
    it('G6 N02 — exposition OFF malgré prix actif : aucun achat',async()=>{
      await refuse(await seed(label,{exposed:false}),{},'market_product_not_exposed');
    });
    it('G6 N06 — montant devenu obsolète : refus puis acceptation explicite du nouveau montant',async()=>{
      const c=await seed(label);
      const preview=await request(app).post('/api/orders/preview').set('Authorization','Bearer '+token).send(body(c));
      expect(preview.status).toBe(200);
      const old=preview.body.total_kmf;
      expect(Number.isSafeInteger(old)).toBe(true);
      // Nouvelle décision de prix comme précondition de checkout, sur produit de test uniquement.
      await db.query('UPDATE product_market_price_drafts SET amount=$3 WHERE product_id=$1 AND market_id=$2',[c.productId,c.marketId,c.price+1000]);
      const rejected=await refuse(c,{expected_total_kmf:old},'price_changed');
      const current=rejected.body.current_total_kmf;
      expect(current).toBeGreaterThan(old);
      const ok=await post(c,{expected_total_kmf:current});
      if(ok.body?.order?.id)trackOrder(ok.body.order.id);
      expect(ok.status).toBe(201);
      const {rows:[o]}=await db.query('SELECT total_kmf,payment_status,market_id FROM orders WHERE id=$1',[ok.body.order.id]);
      expect(Number(o.total_kmf)).toBe(current);
      expect(o.payment_status).toBe('pending');
      expect(o.market_id).toBe(c.marketId);
    });
  });
  it('G6 N03 — marché suspendu et route relais absente : aucun achat',async()=>{
    const c=await seed('KM');
    const missing=await refuse(c,{relais_id:undefined},null,400);
    expect(missing.body).toMatchObject({error:'Données invalides',details:expect.arrayContaining([expect.objectContaining({source:'body',field:'relais_id',type:'any.required'})])});
    await db.query("UPDATE markets SET lifecycle_status='SUSPENDED' WHERE id=$1",[c.marketId]);
    try{await refuse(c,{},'MARKET_SUSPENDED');}
    finally{await db.query("UPDATE markets SET lifecycle_status='ACTIVE' WHERE id=$1",[c.marketId]);}
  });
  it('G6 N04 — stock zéro ou quantité excessive : aucun achat ni stock négatif',async()=>{
    const zero=await seed('KM',{stock:0}), one=await seed('KM',{stock:1});
    for(const [c,qty,available] of [[zero,1,0],[one,2,1]]){
      const res=await refuse(c,{items:[{product_id:c.productId,quantity:qty}]});
      expect(res.body.available_stock).toBe(available);
    }
  });
  it('G6 N05 — modèle SKU sans variante active : aucun achat',async()=>{
    const c=await seed('KM',{sku:true});
    const res=await refuse(c,{});
    expect(res.body.error).toMatch(/combinaison indisponible/i);
  });

  it.each(['KM','CM','CG'])('G6 N31 %s — snapshot checkout conservé et remboursement sur encaissement figé',async label=>{
    const c=await seed(label);
    const ok=await post(c);
    if(ok.body?.order?.id)trackOrder(ok.body.order.id);
    expect(ok.status).toBe(201);
    const orderId=ok.body.order.id;
    const tx=await db.getClient();
    try{
      await tx.query('BEGIN');
      // État initial payé cash sur fixture uniquement; aucun PSP ni envoi externe.
      await tx.query("UPDATE orders SET payment_status='paid',payment_mode='cash_relais',stripe_payment_id=NULL WHERE id=$1",[orderId]);
      const {rows:[order]}=await tx.query('SELECT * FROM orders WHERE id=$1',[orderId]);
      const frozen=order.fx_snapshot;
      expect(frozen.market.currency).toBe(c.currency);
      await tx.query("INSERT INTO cash_collections(order_id,amount_kmf,collected_by,relais_id) VALUES($1,$2,$3,$4)",[orderId,order.total_kmf,buyerId,c.relaisId]);
      await tx.query('UPDATE product_market_price_drafts SET amount=amount+2000 WHERE market_id=$1 AND product_id=$2',[c.marketId,c.productId]);
      const {processRefund}=require('../../services/refund-service');
      const {computeClosingRefund}=require('../../services/order-fx-snapshot');
      const amount=await computeClosingRefund(tx,order,100);
      expect(amount.kmf).toBe(Number(order.total_kmf));
      expect(amount.eur).toBe(Number(order.total_eur));
      const out=await processRefund(tx,order,amount.kmf,amount.eur,amount.type,'N31 test encaissement figé',buyerId);
      expect(out.method).toBe('wallet_credit');
      const {rows:[credit]}=await tx.query('SELECT w.user_id,w.currency,t.amount_kmf FROM wallet_transactions t JOIN wallets w ON w.id=t.wallet_id WHERE t.id=$1',[out.walletTxId]);
      expect(credit).toMatchObject({user_id:buyerId,currency:c.currency});
      expect(Number(credit.amount_kmf)).toBe(c.currency==='KMF'?Number(order.total_kmf):Number(frozen.market.amount));
      const {rows:[after]}=await tx.query('SELECT fx_snapshot,total_kmf,total_eur FROM orders WHERE id=$1',[orderId]);
      expect(after).toEqual({fx_snapshot:frozen,total_kmf:order.total_kmf,total_eur:order.total_eur});
      const {rows:[refund]}=await tx.query('SELECT amount_kmf,amount_eur,status FROM refunds WHERE order_id=$1',[orderId]);
      expect(refund.status).toBe('completed');
      expect(Number(refund.amount_kmf)).toBe(amount.kmf);
      expect(Number(refund.amount_eur)).toBe(amount.eur);
    }finally{await tx.query('ROLLBACK');tx.release();}
  });

  it('G6 N28 — HTTP 500 après COMMIT, réessai même clé sans double commande',async()=>{
    const c=await seed('KM'), key=uuid();
    const before=await effects(c);
    const preview=await request(app).post('/api/orders/preview').set('Authorization','Bearer '+token).send(body(c));
    expect(preview.status).toBe(200);
    const payload=body(c,{expected_total_kmf:preview.body.total_kmf});
    const send=(lose=false)=>{
      const req=request(app).post('/api/orders').set('Authorization','Bearer '+token).set('Idempotency-Key',key);
      if(lose)req.set('X-G6-Lose-Response','1');
      return req.send(payload);
    };
    const first=await send(true);
    const {rows:claimed}=await db.query('SELECT o.id,o.payment_status FROM orders o JOIN order_checkout_idempotency k ON k.order_id=o.id WHERE k.user_id=$1 AND k.idempotency_key=$2',[buyerId,key]);
    for(const o of claimed)trackOrder(o.id);
    expect(first.status).toBe(500);
    expect(first.body).toMatchObject({code:'G6_RESPONSE_LOST'});
    expect(first.body.order).toBeUndefined();
    expect(claimed).toHaveLength(1);
    expect(claimed[0].payment_status).toBe('pending');
    const committed=await effects(c);
    expect(committed.orders-before.orders).toBe(1);
    expect(committed.items-before.items).toBe(1);
    expect(committed.cash).toBe(before.cash);
    expect(committed.purchases).toBe(before.purchases);
    const retry=await send();
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({replayed:true,order:{id:claimed[0].id}});
    expect(await effects(c)).toEqual(committed);
  });

  it('G6 N10 — webhook non signé et remboursement avant encaissement : aucune mutation',async()=>{
    const c=await seed('KM'), created=await post(c);
    if(created.body?.order?.id)trackOrder(created.body.order.id);
    expect(created.status).toBe(201);
    const orderId=created.body.order.id,eventId='evt_'+tag('unsigned');
    const read=async()=> (await db.query(`SELECT to_jsonb(o) AS order_state,
      (SELECT count(*)::int FROM refunds WHERE order_id=o.id) AS refunds,
      (SELECT count(*)::int FROM refund_execution_intents WHERE order_id=o.id) AS intents,
      (SELECT count(*)::int FROM wallet_transactions WHERE reference_id=o.id) AS wallet,
      (SELECT count(*)::int FROM stripe_events_processed WHERE stripe_event_id=$2) AS events,
      (SELECT count(*)::int FROM cash_collections WHERE order_id=o.id) AS cash,
      (SELECT stock FROM products WHERE id=$3) AS stock
      FROM orders o WHERE id=$1`,[orderId,eventId,c.productId])).rows[0];
    const before=await read();
    expect(before.order_state.payment_status).toBe('pending');
    const unsigned=await request(app).post('/api/payments/stripe/webhook')
      .set('Content-Type','application/json')
      .send(JSON.stringify({id:eventId,type:'payment_intent.succeeded',data:{object:{id:'pi_'+tag('unsigned'),metadata:{order_id:orderId},currency:'eur',amount:Math.round(Number(created.body.order.total_eur)*100)}}}));
    expect(unsigned.status).toBe(400);
    expect(await read()).toEqual(before);
    const cancel=await request(app).post('/api/orders/'+orderId+'/cancel').set('Authorization','Bearer '+token).send({reason:'Annulation avant paiement G6'});
    expect(cancel.status).toBe(200);
    const cancelled=await read();
    expect(cancelled.order_state.status).toBe('cancelled');
    expect(cancelled.order_state.payment_status).toBe('pending');
    expect(cancelled).toMatchObject({refunds:0,intents:0,wallet:0,cash:0,events:0});
    const {refundCancelledOrder}=require('../../services/admin-order-refund');
    // Le service reçoit une identité admin authentifiée par sa route en production.
    // Aucune écriture d'identité ni appel PSP sur le chemin de refus.
    for(const dryRun of [true,false]){
      const res=await refundCancelledOrder({orderId,user:{id:buyerId,role:'admin'},dryRun,cashMode:'wallet_credit',reason:'G6 avant encaissement'});
      expect(res).toMatchObject({status:409,body:{code:'ORDER_NOT_PAID_NO_REFUND'}});
      expect(await read()).toEqual(cancelled);
    }
  });

  it('G6 N33 — deux tailles du même produit : identités, quantités, total et stock indépendants',async()=>{
    const c=await seed('KM',{sku:true,stock:50});
    const small=uuid(),large=uuid();
    for(const [id,size,stock] of [[small,'M',7],[large,'L',11]]){
      await db.query("INSERT INTO product_skus(id,product_id,sku,variant_combo,stock,is_active) VALUES($1,$2,$3,$4::jsonb,$5,true)",[id,c.productId,tag('SKU-'+size),JSON.stringify({size}),stock]);
      cleanup.track('product_skus','id',id);
    }
    const res=await post(c,{items:[{product_id:c.productId,quantity:2,variant_combo:{size:'M'}},{product_id:c.productId,quantity:3,variant_combo:{size:'L'}}]});
    if(res.body?.order?.id)trackOrder(res.body.order.id);
    expect(res.status).toBe(201);
    const orderId=res.body.order.id;
    expect(Number(res.body.order.total_kmf)).toBe(c.price*5);
    const {rows:items}=await db.query('SELECT sku_id,quantity,price_kmf,variant_combo FROM order_items WHERE order_id=$1',[orderId]);
    expect(items).toHaveLength(2);
    expect(items).toEqual(expect.arrayContaining([
      expect.objectContaining({sku_id:small,quantity:2,variant_combo:{size:'M'}}),
      expect.objectContaining({sku_id:large,quantity:3,variant_combo:{size:'L'}})
    ]));
    expect(items.reduce((sum,i)=>sum+Number(i.price_kmf)*i.quantity,0)).toBe(c.price*5);
    const tx=await db.getClient();
    try{
      await tx.query('BEGIN');
      const read=async()=> (await tx.query('SELECT id,stock FROM product_skus WHERE id=ANY($1::uuid[]) ORDER BY id',[[small,large]])).rows;
      expect(await read()).toEqual(expect.arrayContaining([{id:small,stock:7},{id:large,stock:11}]));
      const {confirmPaymentCycle}=require('../../services/order-payment-confirmation');
      const payment=await confirmPaymentCycle({orderId,actor:{id:null,role:'system'},source:'stripe_webhook',dbClient:tx,note:'G6 paiement simulé sans PSP'});
      expect(payment).toMatchObject({success:true,stockBlocked:false});
      expect(await read()).toEqual(expect.arrayContaining([{id:small,stock:5},{id:large,stock:8}]));
      expect((await tx.query('SELECT stock FROM products WHERE id=$1',[c.productId])).rows[0].stock).toBe(50);
      expect((await tx.query('SELECT payment_status FROM orders WHERE id=$1',[orderId])).rows[0].payment_status).toBe('paid');
    }finally{await tx.query('ROLLBACK');tx.release();}
  });

  it('G6 M02 — disponibilité réservée exactement une fois et libérée à l’annulation avant paiement',async()=>{
    const c=await seed('KM',{stock:0}),stockId=uuid();
    await db.query("INSERT INTO local_stock(id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES($1,$2,$3,'KM_MAIN',5,'ENABLED')",[stockId,c.productId,c.marketId]);
    cleanup.track('local_stock','id',stockId);
    const stock=async()=> (await db.query(`SELECT s.qty_physical,
      (s.qty_physical-COALESCE((SELECT SUM(a.quantity) FROM local_stock_allocations a
        WHERE a.local_stock_id=s.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0))::int available
      FROM local_stock s WHERE s.id=$1`,[stockId])).rows[0];
    expect(await stock()).toEqual({qty_physical:5,available:5});
    const created=await post(c,{payment_mode:'cash_relais',items:[{product_id:c.productId,quantity:2}]});
    if(created.body?.order?.id)trackOrder(created.body.order.id);
    expect(created.status).toBe(201);
    const orderId=created.body.order.id;
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
      DELETE FROM local_stock_allocations WHERE order_id='${orderId}';
      DELETE FROM client_notifications WHERE entity_type='order' AND entity_id='${orderId}'; COMMIT;`);
    const allocations=async()=> (await db.query('SELECT quantity,consumed_at,released_at FROM local_stock_allocations WHERE order_id=$1 AND local_stock_id=$2',[orderId,stockId])).rows;
    expect(await stock()).toEqual({qty_physical:5,available:3});
    expect(await allocations()).toEqual([{quantity:2,consumed_at:null,released_at:null}]);
    const cancel=()=>request(app).post('/api/orders/'+orderId+'/cancel').set('Authorization','Bearer '+token).send({reason:'Annulation G6 avant paiement'});
    const response=await cancel();
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('cancelled');
    expect(await stock()).toEqual({qty_physical:5,available:5});
    const released=await allocations();
    expect(released).toEqual([{quantity:2,consumed_at:null,released_at:expect.any(Date)}]);
    expect((await cancel()).status).toBe(422);
    expect(await allocations()).toEqual(released);
    expect(await stock()).toEqual({qty_physical:5,available:5});
    expect((await db.query('SELECT stock FROM products WHERE id=$1',[c.productId])).rows[0].stock).toBe(0);
  });

  it('G6 M02 — annulation payée avant réception physique : restitue le stock local une seule fois',async()=>{
    const c=await seed('KM',{stock:0}),stockId=uuid(),agentId=uuid();
    await db.query("INSERT INTO local_stock(id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES($1,$2,$3,'KM_MAIN',5,'ENABLED')",[stockId,c.productId,c.marketId]);
    cleanup.track('local_stock','id',stockId);
    await db.query("INSERT INTO users(id,full_name,email,phone,role,relais_id) VALUES($1,'Agent G6',$2,$3,'agent_relais',$4)",[agentId,tag('cancel-paid-agent')+'@komerce.test','+2694'+String(Math.floor(1000000+Math.random()*9000000)),c.relaisId]);
    cleanup.track('users','id',agentId);
    const agent=signAuthToken({id:agentId,role:'agent_relais'},{method:'e2e'});
    const created=await post(c,{payment_mode:'cash_relais',items:[{product_id:c.productId,quantity:2}]});
    if(created.body?.order?.id)trackOrder(created.body.order.id);
    expect(created.status).toBe(201);
    const orderId=created.body.order.id;
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
      DELETE FROM cash_confirmation_controls WHERE order_id='${orderId}';
      DELETE FROM local_stock_allocations WHERE order_id='${orderId}';
      DELETE FROM client_notifications WHERE entity_type='order' AND entity_id='${orderId}';
      DELETE FROM wallet_credit_lots WHERE source_order_id='${orderId}';
      DELETE FROM refunds WHERE order_id='${orderId}';
      DELETE FROM wallet_transactions WHERE reference_id='${orderId}';
      DELETE FROM refund_execution_intents WHERE order_id='${orderId}';
      COMMIT;`);
    const stock=async()=> (await db.query(`SELECT s.qty_physical,
      (s.qty_physical-COALESCE((SELECT SUM(a.quantity) FROM local_stock_allocations a
        WHERE a.local_stock_id=s.id AND a.consumed_at IS NULL AND a.released_at IS NULL),0))::int available
      FROM local_stock s WHERE s.id=$1`,[stockId])).rows[0];
    expect(await stock()).toEqual({qty_physical:5,available:3});
    const payment=await request(app).post('/api/pickup/pay-cash/'+orderId).set('Authorization','Bearer '+agent).send({payer_name:'Client G6',tracking_phone_primary:'+2693333333'});
    expect(payment.status).toBe(200);
    expect(await stock()).toEqual({qty_physical:3,available:3});
    expect((await db.query('SELECT count(*)::int AS n FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE p.order_id=$1',[orderId])).rows[0].n).toBe(0);
    const cancel=()=>request(app).post('/api/orders/'+orderId+'/cancel').set('Authorization','Bearer '+token).send({reason:'Annulation G6 avant remise physique'});
    const res=await cancel();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    // Le reçu est émis après COMMIT, en asynchrone. Ne pas supprimer
    // le remboursement pendant que son document est encore en cours d'émission.
    let receipt;
    for(let i=0;i<80;i++){
      receipt=(await db.query("SELECT d.status FROM transaction_documents d JOIN refunds r ON r.id=d.refund_id WHERE r.order_id=$1 AND d.document_type='refund_receipt'",[orderId])).rows[0];
      if(receipt&&['available','error'].includes(receipt.status))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    expect(receipt).toMatchObject({status:'available'});
    expect(await stock()).toEqual({qty_physical:5,available:5});
    const allocation=async()=> (await db.query('SELECT consumed_at,released_at,restored_at FROM local_stock_allocations WHERE order_id=$1',[orderId])).rows;
    const restored=await allocation();
    expect(restored).toEqual([{consumed_at:expect.any(Date),released_at:null,restored_at:expect.any(Date)}]);
    expect((await cancel()).status).toBe(422);
    expect(await allocation()).toEqual(restored);
    expect(await stock()).toEqual({qty_physical:5,available:5});
    expect((await db.query('SELECT stock FROM products WHERE id=$1',[c.productId])).rows[0].stock).toBe(0);
    expect((await db.query("SELECT count(*)::int AS n FROM refunds WHERE order_id=$1 AND status='completed'",[orderId])).rows[0].n).toBe(1);
  });

  // Actual canonical markets, not the disposable market aliases used by
  // the existing price tests. New products, agents and relays per case.
  async function seedActualLocal(code){
    const {rows:[market]}=await db.query('SELECT id,currency FROM markets WHERE code=$1',[code]);
    if(!market)throw Error('G6_FIXTURE_MARKET_MISSING_'+code);
    const c={marketId:market.id,currency:market.currency,relaisId:uuid(),productId:uuid(),stockId:uuid(),agentId:uuid()};
    cleanup.track('relais','id',c.relaisId);
    cleanup.trackSql('DELETE FROM recipients WHERE relais_id=$1',[c.relaisId]);
    await db.query("INSERT INTO relais(id,name,agent_name,phone,address,island,market_id) VALUES($1,$2,'Agent G6','+269000555','Test G6','Ngazidja',$3)",[c.relaisId,tag('delta-relay'),market.id]);
    cleanup.track('products','id',c.productId);
    await db.query("INSERT INTO products(id,name,price_kmf,stock,inventory_model) VALUES($1,$2,25000,0,'LEGACY_VARIANTS')",[c.productId,tag('delta-product')]);
    await activateLocalPrice(db,cleanup,{marketId:c.marketId,productId:c.productId,amount:code==='KM'?25000:38000,currency:c.currency});
    cleanup.track('local_stock','id',c.stockId);
    await db.query("INSERT INTO local_stock(id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES($1,$2,$3,'KM_MAIN',5,'ENABLED')",[c.stockId,c.productId,c.marketId]);
    cleanup.track('users','id',c.agentId);
    await db.query("INSERT INTO users(id,full_name,email,phone,role,relais_id) VALUES($1,'Agent G6',$2,$3,'agent_relais',$4)",[c.agentId,tag('delta-agent')+'@komerce.test','+2694'+String(Math.floor(1000000+Math.random()*9000000)),c.relaisId]);
    c.auth='Bearer '+signAuthToken({id:c.agentId,role:'agent_relais'},{method:'e2e'});
    const created=await post(c,{payment_mode:'cash_relais',items:[{product_id:c.productId,quantity:2}]});
    if(created.body?.order?.id){
      c.orderId=created.body.order.id;
      trackOrder(c.orderId);
      cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
        DELETE FROM cash_confirmation_controls WHERE order_id='${c.orderId}';
        DELETE FROM local_stock_allocations WHERE order_id='${c.orderId}';
        DELETE FROM client_notifications WHERE entity_type='order' AND entity_id='${c.orderId}';
        DELETE FROM parcel_events WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id='${c.orderId}');
        DELETE FROM parcel_items WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id='${c.orderId}');
        DELETE FROM purchase_lines WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id='${c.orderId}');
        DELETE FROM purchase_orders WHERE order_id='${c.orderId}';
        COMMIT;`);
    }
    expect({status:created.status,body:created.body}).toMatchObject({status:201});
    return c;
  }
  async function actualSnapshot(c){
    return (await db.query(`SELECT o.market_id,o.status,o.payment_status,o.total_kmf,o.display_currency,o.display_total_amount,
      (SELECT qty_physical FROM local_stock WHERE id=$2) AS physical,
      ARRAY(SELECT to_jsonb(a) FROM local_stock_allocations a WHERE a.order_id=o.id ORDER BY a.id) AS allocations,
      ARRAY(SELECT to_jsonb(p) FROM parcels p WHERE p.order_id=o.id ORDER BY p.id) AS parcels,
      ARRAY(SELECT to_jsonb(x) FROM cash_collections x WHERE x.order_id=o.id ORDER BY x.id) AS cash,
      ARRAY(SELECT to_jsonb(i) FROM order_items i WHERE i.order_id=o.id ORDER BY i.id) AS items
      FROM orders o WHERE o.id=$1`,[c.orderId,c.stockId])).rows[0];
  }
  const receiveActual=c=>request(app).post('/api/orders/'+c.orderId+'/local-relay-receipt').set('Authorization',c.auth).send({physical_received:true,note:'Présence physique contrôlée au relais'});
  it.each(['KM','CM','CG'])('G6 DELTA N09 %s — cash impayé, aucune réception ni remise ni consommation',async(code)=>{
    const c=await seedActualLocal(code), before=await actualSnapshot(c);
    expect(before).toMatchObject({market_id:c.marketId,payment_status:'pending',physical:5,cash:[],parcels:[]});
    const refused=await receiveActual(c);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('LOCAL_RECEIPT_ORDER_NOT_READY');
    const pickup=await request(app).post('/api/pickup/collect/'+c.orderId).set('Authorization',c.auth).send({collected_by_name:'Client G6'});
    expect(pickup.status).toBe(409);
    expect(await actualSnapshot(c)).toEqual(before);
  });
  it.each(['KM','CM','CG'])('G6 DELTA M02 %s — cash, stock local et remise réelle, devise du marché',async(code)=>{
    const c=await seedActualLocal(code),before=await actualSnapshot(c);
    expect(before).toMatchObject({market_id:c.marketId,payment_status:'pending',display_currency:c.currency,physical:5,cash:[],parcels:[]});
    expect(Number(before.display_total_amount)).toBeGreaterThan(0);
    expect(before.allocations).toHaveLength(1);
    expect(before.items).toMatchObject([{quantity:2,fulfillment_source:'LOCAL_STOCK',qty_collected:0}]);
    const payment=await request(app).post('/api/pickup/pay-cash/'+c.orderId).set('Authorization',c.auth).send({payer_name:'Client G6',tracking_phone_primary:'+2693333333'});
    expect(payment.status).toBe(200);
    expect(payment.body.code).toBeTruthy();
    const paid=await actualSnapshot(c);
    expect(paid).toMatchObject({payment_status:'paid',physical:3,cash:[{relais_id:c.relaisId,collected_by:c.agentId}]});
    expect(Number(paid.cash[0].amount_kmf)).toBe(Number(before.total_kmf));
    expect(paid.allocations).toHaveLength(1);
    expect(paid.allocations[0].consumed_at).toBeTruthy();
    expect((await receiveActual(c)).status).toBe(200);
    expect((await request(app).post('/api/pickup/collect/'+c.orderId).set('Authorization',c.auth).send({collected_by_name:'Client G6',pickup_code:payment.body.code})).status).toBe(200);
    const after=await actualSnapshot(c);
    expect(after).toMatchObject({market_id:c.marketId,status:'collected',payment_status:'paid',physical:3,display_currency:c.currency});
    expect(after.items).toMatchObject([{quantity:2,qty_collected:2,fulfillment_source:'LOCAL_STOCK'}]);
    expect(after.cash).toEqual(paid.cash);
    expect(after.allocations).toEqual(paid.allocations);
    expect((await db.query('SELECT count(*)::int AS n FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id WHERE i.order_id=$1',[c.orderId])).rows[0].n).toBe(0);
    expect((await db.query('SELECT count(*)::int AS n FROM purchase_orders WHERE order_id=$1',[c.orderId])).rows[0].n).toBe(0);
  });

  it.each([false,true])('G6 M02/M03 — checkout cash, réserve locale, remise au clavier ; mixte=%s',async mixed=>{
    const c=await seed('KM',{stock:0}), stockId=uuid(), agentId=uuid();
    await db.query("INSERT INTO local_stock(id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES($1,$2,$3,'KM_MAIN',5,'ENABLED')",[stockId,c.productId,c.marketId]);
    cleanup.track('local_stock','id',stockId);
    await db.query("INSERT INTO users(id,full_name,email,phone,role,relais_id) VALUES($1,'Agent G6',$2,$3,'agent_relais',$4)",[agentId,tag('m02-agent')+'@komerce.test','+2694'+String(Math.floor(1000000+Math.random()*9000000)),c.relaisId]);
    cleanup.track('users','id',agentId);
    const agent=signAuthToken({id:agentId,role:'agent_relais'},{method:'e2e'});
    const items=[{product_id:c.productId,quantity:2}];
    let imported=null;
    if(mixed){imported=await seed('KM',{stock:10});items.push({product_id:imported.productId,quantity:1});}
    const created=await post(c,{payment_mode:'cash_relais',items});
    if(created.body?.order?.id)trackOrder(created.body.order.id);
    expect({status:created.status,body:created.body}).toMatchObject({status:201});
    const orderId=created.body.order.id;
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
      DELETE FROM cash_confirmation_controls WHERE order_id='${orderId}';
      DELETE FROM local_stock_allocations WHERE order_id='${orderId}';
      DELETE FROM client_notifications WHERE entity_type='order' AND entity_id='${orderId}';
      DELETE FROM parcel_events WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id='${orderId}');
      DELETE FROM parcel_items WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id='${orderId}');
      DELETE FROM purchase_lines WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id='${orderId}');
      DELETE FROM purchase_orders WHERE order_id='${orderId}';
      COMMIT;`);
    const lines=async()=> (await db.query('SELECT id,product_id,quantity,fulfillment_source,qty_collected FROM order_items WHERE order_id=$1 ORDER BY product_id',[orderId])).rows;
    const allocations=async()=> (await db.query('SELECT quantity,consumed_at,released_at FROM local_stock_allocations WHERE order_id=$1 AND local_stock_id=$2',[orderId,stockId])).rows;
    const physical=async()=>Number((await db.query('SELECT qty_physical FROM local_stock WHERE id=$1',[stockId])).rows[0].qty_physical);
    const initial=await lines();
    expect(initial).toHaveLength(mixed?2:1);
    expect(initial.find(x=>x.product_id===c.productId)).toMatchObject({quantity:2,fulfillment_source:'LOCAL_STOCK',qty_collected:0});
    if(mixed)expect(initial.find(x=>x.product_id===imported.productId)).toMatchObject({quantity:1,fulfillment_source:'IMPORT',qty_collected:0});
    expect(await physical()).toBe(5);
    expect(await allocations()).toEqual([expect.objectContaining({quantity:2,consumed_at:null,released_at:null})]);
    const payment=await request(app).post('/api/pickup/pay-cash/'+orderId).set('Authorization','Bearer '+agent).send({payer_name:'Client G6',tracking_phone_primary:'+2693333333'});
    expect(payment.status).toBe(200);
    expect(payment.body.code).toBeTruthy();
    expect(await physical()).toBe(3);
    expect((await db.query('SELECT stock FROM products WHERE id=$1',[c.productId])).rows[0].stock).toBe(0);
    if(mixed)expect((await db.query('SELECT stock FROM products WHERE id=$1',[imported.productId])).rows[0].stock).toBe(9);
    expect(await allocations()).toEqual([expect.objectContaining({quantity:2,consumed_at:expect.any(Date),released_at:null})]);
    const cash=await db.query('SELECT amount_kmf,relais_id,collected_by FROM cash_collections WHERE order_id=$1',[orderId]);
    expect(cash.rows).toHaveLength(1);
    expect(cash.rows[0]).toMatchObject({relais_id:c.relaisId,collected_by:agentId});
    expect(Number(cash.rows[0].amount_kmf)).toBe(Number(created.body.order.total_kmf));
    const received=await request(app).post('/api/orders/'+orderId+'/local-relay-receipt').set('Authorization','Bearer '+agent).send({physical_received:true,note:'Présence physique contrôlée au relais'});
    expect(received.status).toBe(200);
    const parcel=received.body.parcel_id;
    const proof=await db.query('SELECT status,shipment_id,shipped_at,in_transit_at FROM parcels WHERE id=$1',[parcel]);
    expect(proof.rows).toEqual([{status:'available',shipment_id:null,shipped_at:null,in_transit_at:null}]);
    const localLine=initial.find(x=>x.product_id===c.productId);
    // Negative oracle: even if an administrative cancellation has already
    // changed the header, a real physical receipt must forbid restocking.
    // The artificial header is only a rollback-only starting condition;
    // the receipt and restoration writer are real, and the order is unchanged.
    const tx=await db.getClient();
    try{
      await tx.query('BEGIN');
      await tx.query("SELECT id FROM orders WHERE id=$1 FOR UPDATE",[orderId]);
      await tx.query("SET LOCAL session_replication_role='replica'");
      await tx.query("UPDATE orders SET status='cancelled' WHERE id=$1",[orderId]);
      await tx.query("SET LOCAL session_replication_role='origin'");
      const service=require('../../services/local-stock-service');
      expect(await service.releaseAllocationsForOrder(tx,orderId,{restoreConsumed:true})).toBe(0);
      expect((await tx.query('SELECT qty_physical FROM local_stock WHERE id=$1',[stockId])).rows[0].qty_physical).toBe(3);
      expect((await tx.query('SELECT restored_at FROM local_stock_allocations WHERE order_id=$1',[orderId])).rows).toEqual([{restored_at:null}]);
    }finally{await tx.query('ROLLBACK');tx.release();}
    const qty=await db.query('SELECT order_item_id,qty_received,qty_shipped FROM parcel_items WHERE parcel_id=$1',[parcel]);
    expect(qty.rows).toEqual([{order_item_id:localLine.id,qty_received:2,qty_shipped:0}]);
    const pickup=await request(app).post('/api/pickup/collect/'+orderId).set('Authorization','Bearer '+agent).send({collected_by_name:'Client G6',pickup_code:payment.body.code});
    expect(pickup.status).toBe(200);
    const after=await lines();
    expect(after.find(x=>x.id===localLine.id).qty_collected).toBe(2);
    const {rows:[order]}=await db.query('SELECT status,payment_status FROM orders WHERE id=$1',[orderId]);
    expect(order).toEqual({status:mixed?'available':'collected',payment_status:'paid'});
    if(mixed)expect(after.find(x=>x.product_id===imported.productId).qty_collected).toBe(0);
    const po=await db.query('SELECT count(*)::int AS n FROM purchase_orders WHERE order_item_id=$1',[localLine.id]);
    expect(po.rows[0].n).toBe(0);
    expect(await physical()).toBe(3);
    expect((await db.query('SELECT count(*)::int AS n FROM cash_collections WHERE order_id=$1',[orderId])).rows[0].n).toBe(1);
  });
});
