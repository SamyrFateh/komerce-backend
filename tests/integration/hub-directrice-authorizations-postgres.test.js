'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration hub-directrice-authorizations-postgres.test.js
 * @brief P04 — deux autorisations distinctes de la directrice (engagement d'achat, paiement fournisseur) : grants attribués/révoqués par l'Admin central, décisions tracées append-only, gardes d'écriture sur la soumission de PO et le paiement fournisseur.
 */

jest.setTimeout(60000);

if (!process.env.DATABASE_URL) {
  describe.skip('hub-directrice-authorizations (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const auth = require('../../services/hub-authorization-service');
  const engagement = require('../../services/purchasing-engagement-service');

  const id = () => crypto.randomUUID();
  const q = (sql, params) => db.query(sql, params);
  const tag = `DIR-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  let admin; let directrice; let agent; let km; let supplier; let po; let po2; let relais;

  async function user(role, label) {
    const uid = id();
    await q('INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,$5)',
      [uid, `${label} ${tag}`, `${label}-${tag}@komerce.test`.toLowerCase(), `+2693${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, role]);
    return { id: uid, role };
  }

  async function draftPo(unitPrice) {
    const orderId = id(); const itemId = id(); const productId = id(); const poId = id();
    await q(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
             VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',10000,20)`, [orderId, admin.id, relais, km, `${tag}-${poId.slice(0, 4)}`]);
    await q(`INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'SKU')`, [productId, `Prod ${poId}`]);
    await q('INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,fulfillment_source) VALUES($1,$2,$3,3,10000,\'IMPORT\')', [itemId, orderId, productId]);
    await q(`INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku)
             VALUES($1,NULL,$2,'draft','manual','DXB',$3,NULL,NULL)`, [poId, supplier, km]);
    const { rows: [line] } = await q(`INSERT INTO purchase_lines(order_item_id,supplier_id,supplier_sku,quantity,supplier_unit_price,supplier_currency,procurement_hub_ref)
             VALUES($1,$2,$3,3,$4,$5,'DXB') RETURNING id`, [itemId, supplier, `${tag}-S`, unitPrice, unitPrice == null ? null : 'AED']);
    await q('UPDATE purchase_lines SET purchase_order_id=$2 WHERE id=$1', [line.id, poId]);
    return poId;
  }

  beforeAll(async () => {
    const target=require('../helpers/e2eDbKit').assertTestDatabase();
    if(!['localhost','127.0.0.1','::1'].includes(target.host)||target.database==='komerce_m06_test')throw Error('G6_TEST_DATABASE_ISOLATED_REQUIRED');
    // Modèle d'achat unique (369) : le garde de rattachement n'exige l'identité fournisseur exacte qu'aux PO en mode API.
    // Idempotent ; garantit le garde attendu même si la baseline CI (snapshot Railway) porte encore celui de 266.
    await q(require('fs').readFileSync(require('path').join(__dirname, '../../migrations/369_single_purchase_model.sql'), 'utf8'));
    km = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id;
    admin = await user('admin', 'admin');
    directrice = await user('agent_hub', 'directrice');
    agent = await user('agent_hub', 'agent');
    relais = id();
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000021','R',$3)", [relais, `R-${tag}`, km]);
    supplier = id();
    await q("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `S ${tag}`]);
    po = await draftPo(10);
    po2 = await draftPo(null);
  });
  afterAll(async () => { await db.pool.end().catch(() => {}); });

  test('seul l\'Admin central attribue et révoque ; la cible doit être un compte Hub', async () => {
    await expect(auth.grant({ userId: directrice.id, authorizationType: 'purchase_commitment', actor: agent })).rejects.toMatchObject({ status: 403, code: 'AUTHORIZATION_ADMIN_REQUIRED' });
    await expect(auth.grant({ userId: admin.id, authorizationType: 'purchase_commitment', actor: admin })).rejects.toMatchObject({ status: 409, code: 'AUTHORIZATION_TARGET_NOT_HUB' });
    await expect(auth.grant({ userId: directrice.id, authorizationType: 'autre', actor: admin })).rejects.toMatchObject({ status: 400 });
  });

  test('sans grant (agent ou admin), aucune décision : les agents n\'acquièrent aucun pouvoir implicite', async () => {
    await expect(auth.decide({ purchaseOrderId: po, authorizationType: 'purchase_commitment', actor: agent, body: { proof_ref: 'P' } })).rejects.toMatchObject({ status: 403, code: 'AUTHORIZATION_GRANT_REQUIRED' });
    await expect(auth.decide({ purchaseOrderId: po, authorizationType: 'purchase_commitment', actor: admin, body: { proof_ref: 'P' } })).rejects.toMatchObject({ status: 403, code: 'AUTHORIZATION_GRANT_REQUIRED' });
  });

  function postPurchase(candidate, action, actor, body = {}) {
    const app = require('express')();
    app.use(require('cookie-parser')());
    app.use(require('express').json());
    app.use('/api/purchasing', require('../../routes/purchasing'));
    const token = require('../../utils/auth-session').signAuthToken(actor, { method: 'e2e' });
    return require('supertest')(app).post(`/api/purchasing/po/${candidate}/${action}`)
      .set('Authorization', `Bearer ${token}`).send(body);
  }

  test('G6 N11 — sans engagement, soumission, envoi et confirmation refusés sans effet', async () => {
    const candidate = await draftPo(10);
    const before = await purchaseSnapshot(candidate);
    expect(before.header.status).toBe('draft');
    expect(before.decisions).toEqual([]);
    expect(before.effects).toEqual({ executions: 0, payments: 0, allocations: 0 });
    for (const [action, code, body] of [
      ['submit', 'PURCHASE_COMMITMENT_NOT_AUTHORIZED', {}],
      ['sent', 'PURCHASE_ORDER_NOT_SUBMITTED', { channel: 'other' }],
      ['confirm', 'PURCHASE_ORDER_NOT_NOTIFIED', { purchase_proof_ref: 'TEST-N11', seller_label: 'Vendeur test' }],
    ]) {
      const result = await postPurchase(candidate, action, admin, body);
      expect(result.status).toBe(409);
      expect(result.body.code).toBe(code);
      expect(await purchaseSnapshot(candidate)).toEqual(before);
    }
  });

  test('G6 N12 — le droit engagement seul ne peut pas autoriser le paiement fournisseur', async () => {
    const candidate = await draftPo(10);
    const buyer = await user('agent_hub', 'n12-achats');
    const approver = await user('agent_hub', 'n12-paiements');
    await auth.grant({ userId: buyer.id, authorizationType: 'purchase_commitment', actor: admin });
    await auth.grant({ userId: approver.id, authorizationType: 'supplier_payment', actor: admin });
    await auth.decide({ purchaseOrderId: candidate, authorizationType: 'purchase_commitment', actor: buyer,
      body: { proof_ref: 'TEST-N12-ENGAGEMENT' } });
    await q("UPDATE purchase_orders SET status='confirmed' WHERE id=$1", [candidate]);
    const before = await purchaseSnapshot(candidate);
    expect(before.decisions.map(row => row.authorization_type)).toEqual(['purchase_commitment']);
    expect(before.effects).toEqual({ executions: 0, payments: 0, allocations: 0 });
    const body = { proof_ref: 'TEST-N12-PAIEMENT', amount: 30, currency: 'AED' };
    const denied = await postPurchase(candidate, 'authorize-payment', buyer, body);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('AUTHORIZATION_GRANT_REQUIRED');
    expect(await purchaseSnapshot(candidate)).toEqual(before);

    const allowed = await postPurchase(candidate, 'authorize-payment', approver, body);
    expect(allowed.status).toBe(201);
    expect(allowed.body).toMatchObject({ authorization_type: 'supplier_payment', decided_by: approver.id });
    expect((await purchaseSnapshot(candidate)).effects).toEqual(before.effects);
  });

  // Réutiliser la construction de PO, et partir directement d'une commande payée.
  // Seule la sortie notification réseau est neutralisée ; route, DB, droits,
  // remboursement et annulation de ligne restent réels.
  async function paidCancellationFixture(code,currency,engaged){
    const {rows:[market]}=await q('SELECT id,currency FROM markets WHERE code=$1',[code]);
    expect(market.currency).toBe(currency);
    const buyer=await user('client','n39-'+code+'-'+(engaged?'f2':'f1'));
    const relay=id(),orderId=id(),itemId=id(),productId=id(),poId=id();
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000021','R',$3)",[relay,tag+'-'+relay,market.id]);
    await q("INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'LEGACY_VARIANTS')",[productId,tag+'-'+productId]);
    const fx=await require('../../services/order-fx-snapshot').buildOrderFxSnapshot({totalKmf:30000,marketId:market.id,marketCurrency:currency,client:db,exactMarketAmount:30000});
    await q(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur,fx_snapshot,display_total_amount,display_currency,ordered_at)
      VALUES($1,$2,$3,$4,$5,'ordered','paid','cash_relais',30000,$6,$7::jsonb,$8,$9,NOW())`,
      [orderId,buyer.id,relay,market.id,tag+'-'+orderId,fx.totalEur,JSON.stringify(fx.snapshot),fx.marketAmount,currency]);
    await q("INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,fulfillment_source) VALUES($1,$2,$3,3,10000,'IMPORT')",[itemId,orderId,productId]);
    await q("INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku) VALUES($1,NULL,$2,'draft','manual','DXB',$3,NULL,NULL)",[poId,supplier,market.id]);
    const {rows:[line]}=await q("INSERT INTO purchase_lines(order_item_id,supplier_id,supplier_sku,quantity,supplier_unit_price,supplier_currency,procurement_hub_ref) VALUES($1,$2,$3,3,10,'AED','DXB') RETURNING id",[itemId,supplier,tag+'-'+itemId]);
    await q('UPDATE purchase_lines SET purchase_order_id=$2 WHERE id=$1',[line.id,poId]);
    if(engaged){
      const approver=await user('agent_hub','n39-engagement-'+code);
      await auth.grant({userId:approver.id,authorizationType:'purchase_commitment',actor:admin});
      await auth.decide({purchaseOrderId:poId,authorizationType:'purchase_commitment',actor:approver,body:{proof_ref:'TEST-N39-ENGAGEMENT'}});
    }
    const notify=require('../../services/notification-service');
    // Le module route capture notifyCancellation au require. Le mock de sortie
    // est gardé pour la durée de cette suite, sans masquer les écritures métier.
    if(!jest.isMockFunction(notify.notifyCancellation))jest.spyOn(notify,'notifyCancellation').mockResolvedValue(undefined);
    const app=require('express')();
    app.use(require('cookie-parser')());app.use(require('express').json());
    app.use('/api/orders',require('../../routes/orders/cancel'));
    app.use((err,_req,res,_next)=>res.status(err.statusCode||err.status||500).json({code:err.code,error:err.message}));
    const token=require('../../utils/auth-session').signAuthToken(buyer,{method:'e2e'});
    const cancel=()=>require('supertest')(app).post('/api/orders/'+orderId+'/cancel').set('Authorization','Bearer '+token).send({reason:'Annulation G6'});
    return {orderId,poId,buyer,market,cancel,marketAmount:fx.marketAmount};
  }
  afterAll(()=>jest.restoreAllMocks());

  test.each([['KM','KMF'],['CM','XAF'],['CG','XAF']])('G6 N39F1-%s — payé avant engagement, annulation et remboursement intégral unique',async(code,currency)=>{
    const f=await paidCancellationFixture(code,currency,false);
    const {cancelEffects,oracleN39F1}=require('../../scripts/recette/canonical/negative-scenarios');
    expect(await cancelEffects(db,f.orderId)).toMatchObject({status:'ordered',active_lines:1,commitments:0,refunds:0,credits:0});
    const result=await f.cancel();
    const out=await oracleN39F1(db,{orderId:f.orderId,cancel:{http:result.status}});
    expect(out).toMatchObject({currency,wallet_amount:f.marketAmount,wallet_credits:1,psp_intents:0});
    const beforeRetry=await cancelEffects(db,f.orderId);
    expect((await f.cancel()).status).toBe(422);
    expect(await cancelEffects(db,f.orderId)).toEqual(beforeRetry);
  });

  test.each([['KM','KMF'],['CM','XAF'],['CG','XAF']])('G6 N39F2-%s — achat engagé, aucune annulation ou compensation silencieuse',async(code,currency)=>{
    const f=await paidCancellationFixture(code,currency,true);
    const {cancelEffects,oracleN39F2}=require('../../scripts/recette/canonical/negative-scenarios');
    const before=await cancelEffects(db,f.orderId);
    expect(before).toMatchObject({status:'ordered',active_lines:1,commitments:1,refunds:0,credits:0,psp_intents:0});
    const result=await f.cancel();
    // Laisser rouge tout remboursement ou annulation directe après engagement.
    // Ne jamais réécrire l'oracle pour épouser une implémentation défaillante.
    await oracleN39F2(db,{orderId:f.orderId,cancel:{http:result.status}});
    expect(await cancelEffects(db,f.orderId)).toEqual(before);
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(result.status).toBeLessThan(500);
  });

  test('les deux autorisations sont distinctes : le grant engagement ne vaut pas autorisation de paiement', async () => {
    const g = await auth.grant({ userId: directrice.id, authorizationType: 'purchase_commitment', actor: admin });
    expect((await auth.grant({ userId: directrice.id, authorizationType: 'purchase_commitment', actor: admin })).idempotent_replay).toBe(true);
    expect(g.revoked_at).toBeNull();
    await expect(auth.decide({ purchaseOrderId: po, authorizationType: 'supplier_payment', actor: directrice, body: { proof_ref: 'P', amount: 30, currency: 'AED' } })).rejects.toMatchObject({ status: 403, code: 'AUTHORIZATION_GRANT_REQUIRED' });
    await expect(auth.decide({ purchaseOrderId: po, authorizationType: 'purchase_commitment', actor: directrice, body: {} })).rejects.toMatchObject({ status: 400, code: 'AUTHORIZATION_PROOF_REQUIRED' });
  });

  test('décision d\'engagement tracée (décideur, horodatage, montant dérivé des lignes, pièce) puis soumission possible ; rejeu idempotent ; append-only', async () => {
    await expect(auth.getCommitmentPdf(po)).rejects.toMatchObject({ status: 404 });
    const d = await auth.decide({ purchaseOrderId: po, authorizationType: 'purchase_commitment', actor: directrice, body: { proof_ref: 'BC-1' } });
    expect(d).not.toHaveProperty('commitment_pdf');
    const pdf = await auth.getCommitmentPdf(po);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(d).toMatchObject({ decided_by: directrice.id, currency: 'AED', proof_ref: 'BC-1' });
    expect(Number(d.amount)).toBe(30);
    expect(d.decided_at).toBeTruthy();
    expect((await auth.decide({ purchaseOrderId: po, authorizationType: 'purchase_commitment', actor: directrice, body: { proof_ref: 'BC-2' } })).idempotent_replay).toBe(true);
    expect(await auth.getCommitmentPdf(po)).toEqual(pdf);
    await expect(q('UPDATE purchase_order_authorizations SET amount = 1 WHERE id=$1', [d.id])).rejects.toThrow(/purchase_order_authorization_immutable/);
    await expect(q('DELETE FROM purchase_order_authorizations WHERE id=$1', [d.id])).rejects.toThrow(/purchase_order_authorization_immutable/);
    await expect(auth.assertCommitmentAuthorized(db, po)).resolves.toBeUndefined();
  });

  test('PO sans prix fournisseur : montant et devise obligatoires dans la décision', async () => {
    await expect(auth.decide({ purchaseOrderId: po2, authorizationType: 'purchase_commitment', actor: directrice, body: { proof_ref: 'P' } })).rejects.toMatchObject({ status: 400, code: 'AUTHORIZATION_AMOUNT_REQUIRED' });
    const d = await auth.decide({ purchaseOrderId: po2, authorizationType: 'purchase_commitment', actor: directrice, body: { proof_ref: 'P', amount: 45, currency: 'aed' } });
    expect(d).toMatchObject({ currency: 'AED' });
  });

  test('paiement fournisseur : refusé sans autorisation, ne découle jamais de la soumission, borné en montant et devise', async () => {
    await expect(auth.assertPaymentAuthorized(db, po, 30, 'AED')).rejects.toMatchObject({ status: 409, code: 'SUPPLIER_PAYMENT_NOT_AUTHORIZED' });
    // PO encore en brouillon : le paiement ne s'autorise pas (et la soumission n'autorise rien).
    await auth.grant({ userId: directrice.id, authorizationType: 'supplier_payment', actor: admin });
    await expect(auth.decide({ purchaseOrderId: po, authorizationType: 'supplier_payment', actor: directrice, body: { proof_ref: 'P', amount: 30, currency: 'AED' } })).rejects.toMatchObject({ status: 409, code: 'PURCHASE_ORDER_NOT_SUBMITTED' });
    await q("UPDATE purchase_orders SET status='notified' WHERE id=$1", [po]);
    await expect(auth.assertPaymentAuthorized(db, po, 30, 'AED')).rejects.toMatchObject({ code: 'SUPPLIER_PAYMENT_NOT_AUTHORIZED' });
    const p = await auth.decide({ purchaseOrderId: po, authorizationType: 'supplier_payment', actor: directrice, body: { proof_ref: 'VIR-1', amount: 30, currency: 'AED' } });
    expect(p).toMatchObject({ authorization_type: 'supplier_payment', decided_by: directrice.id });
    await expect(auth.assertPaymentAuthorized(db, po, 30, 'AED')).resolves.toBeUndefined();
    await expect(auth.assertPaymentAuthorized(db, po, 31, 'AED')).rejects.toMatchObject({ code: 'SUPPLIER_PAYMENT_EXCEEDS_AUTHORIZATION' });
    await expect(auth.assertPaymentAuthorized(db, po, 30, 'USD')).rejects.toMatchObject({ code: 'SUPPLIER_PAYMENT_EXCEEDS_AUTHORIZATION' });
  });

  test('paiement non autorisable sans engagement validé', async () => {
    const po3 = await draftPo(5);
    await q("UPDATE purchase_orders SET status='notified' WHERE id=$1", [po3]);
    await expect(auth.decide({ purchaseOrderId: po3, authorizationType: 'supplier_payment', actor: directrice, body: { proof_ref: 'P', amount: 15, currency: 'AED' } })).rejects.toMatchObject({ status: 409, code: 'PURCHASE_COMMITMENT_REQUIRED' });
  });


  // P0 #5281: isolated PG negative proofs. The direct UPDATE deliberately
  // models a persisted change after a purchase line existed, without invoking
  // any upstream automatic cleanup. The canonical writer must fail closed.
  const commercialCases=[
    ['paiement en attente','pending','pending'],
    ['paiement remboursé','refunded','refunded'],
    ['commande annulée','cancelled','paid'],
  ];
  async function changeCommercialState(poId,status,paymentStatus){
    const {rows:[row]}=await q(`SELECT DISTINCT oi.order_id FROM purchase_lines pl
      JOIN order_items oi ON oi.id=pl.order_item_id WHERE pl.purchase_order_id=$1`,[poId]);
    expect(row).toBeDefined();
    await q('UPDATE orders SET status=$2,payment_status=$3 WHERE id=$1',[row.order_id,status,paymentStatus]);
    const persisted=(await q('SELECT status::text,payment_status::text FROM orders WHERE id=$1',[row.order_id])).rows[0];
    expect(persisted).toEqual({status,payment_status:paymentStatus});
  }
  async function purchaseSnapshot(poId){
    const {rows:[header]}=await q('SELECT status::text,updated_at,notes,ordered_at,sent_at,supplier_order_id FROM purchase_orders WHERE id=$1',[poId]);
    const {rows:lines}=await q('SELECT id,purchase_order_id,quantity,confirmed_quantity,cancelled_at,updated_at FROM purchase_lines WHERE purchase_order_id=$1 ORDER BY id',[poId]);
    const {rows:decisions}=await q('SELECT id,authorization_type,amount,currency,proof_ref FROM purchase_order_authorizations WHERE purchase_order_id=$1 ORDER BY id',[poId]);
    const {rows:[effects]}=await q(`
      SELECT (SELECT count(*)::int FROM manual_purchase_executions WHERE purchase_order_id=$1) AS executions,
             (SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS payments,
             (SELECT count(*)::int FROM hub_purchase_allocations WHERE purchase_order_id=$1) AS allocations`,[poId]);
    return {header,lines,decisions,effects};
  }
  test.each(commercialCases)('P0 engagement refusé : %s, aucune mutation',async(label,status,paymentStatus)=>{
    const candidate=await draftPo(10);
    await changeCommercialState(candidate,status,paymentStatus);
    const before=await purchaseSnapshot(candidate);
    await expect(auth.decide({purchaseOrderId:candidate,authorizationType:'purchase_commitment',actor:directrice,body:{proof_ref:'P0-'+label}})).rejects.toMatchObject({status:409,code:status==='pending'?'ORDER_PAYMENT_NOT_CONFIRMED':'ORDER_CANCELLED'});
    expect(await purchaseSnapshot(candidate)).toEqual(before);
  });
  test.each(commercialCases)('P0 soumission refusée après engagement valide : %s, preuve conservée',async(label,status,paymentStatus)=>{
    const candidate=await draftPo(10);
    const approval=await auth.decide({purchaseOrderId:candidate,authorizationType:'purchase_commitment',actor:directrice,body:{proof_ref:'P0-VALID'}});
    await changeCommercialState(candidate,status,paymentStatus);
    const before=await purchaseSnapshot(candidate);
    expect(before.decisions.map(x=>x.id)).toEqual([approval.id]);
    await expect(engagement.submitPurchaseOrder(candidate,{actor:agent})).rejects.toMatchObject({status:409,code:status==='pending'?'ORDER_PAYMENT_NOT_CONFIRMED':'ORDER_CANCELLED'});
    expect(await purchaseSnapshot(candidate)).toEqual(before);
  });

  test('P0 : aucun geste de modification sur une PO draft déjà autorisée',async()=>{
    const candidate=await draftPo(10);
    const approval=await auth.decide({purchaseOrderId:candidate,authorizationType:'purchase_commitment',actor:directrice,body:{proof_ref:'P0-FROZEN'}});
    const before=await purchaseSnapshot(candidate);
    const line=before.lines[0].id;
    const grouped=require('../../services/purchasing-grouped-service');
    const deny={status:409,code:'PURCHASE_ORDER_COMMITMENT_FROZEN'};
    await expect(grouped.detachLines(candidate,[line])).rejects.toMatchObject(deny);
    await expect(grouped.discardPurchaseOrder(candidate)).rejects.toMatchObject(deny);
    await expect(grouped.cancelLine(line,'Modification après engagement')).rejects.toMatchObject(deny);
    await expect(engagement.changeLineSupplier(line,{product_supplier_id:id(),reason:'Modification après engagement'})).rejects.toMatchObject(deny);
    expect(await purchaseSnapshot(candidate)).toEqual(before);
    expect(before.decisions.map(x=>x.id)).toEqual([approval.id]);
  });

  test('P0 : modification concurrente du paiement => refus rapide, aucun engagement',async()=>{
    const candidate=await draftPo(10);
    const {rows:[row]}=await q('SELECT oi.order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE pl.purchase_order_id=$1',[candidate]);
    const before=await purchaseSnapshot(candidate);
    const writer=await db.getClient();
    try{
      await writer.query('BEGIN');
      await writer.query("UPDATE orders SET payment_status='pending' WHERE id=$1",[row.order_id]);
      await expect(auth.decide({purchaseOrderId:candidate,authorizationType:'purchase_commitment',actor:directrice,body:{proof_ref:'P0-CONCURRENT'}})).rejects.toMatchObject({status:409,code:'PURCHASE_COMMERCIAL_STATE_BUSY'});
      expect(await purchaseSnapshot(candidate)).toEqual(before);
    }finally{await writer.query('ROLLBACK');writer.release();}
  });

  test('révocation : motif obligatoire, le détenteur perd immédiatement le pouvoir, les décisions passées restent', async () => {
    const [g] = (await auth.listGrants({ userId: directrice.id })).filter((x) => x.authorization_type === 'purchase_commitment');
    await expect(auth.revoke({ grantId: g.id, reason: '', actor: admin })).rejects.toMatchObject({ status: 400 });
    await expect(auth.revoke({ grantId: g.id, reason: 'x', actor: agent })).rejects.toMatchObject({ status: 403 });
    await auth.revoke({ grantId: g.id, reason: 'Départ', actor: admin });
    const po4 = await draftPo(2);
    await expect(auth.decide({ purchaseOrderId: po4, authorizationType: 'purchase_commitment', actor: directrice, body: { proof_ref: 'P' } })).rejects.toMatchObject({ status: 403, code: 'AUTHORIZATION_GRANT_REQUIRED' });
    expect((await q("SELECT count(*)::int AS n FROM purchase_order_authorizations WHERE decided_by=$1", [directrice.id])).rows[0].n).toBeGreaterThanOrEqual(2);
    await expect(auth.revoke({ grantId: g.id, reason: 'x', actor: admin })).rejects.toMatchObject({ status: 404 });
  });
}
