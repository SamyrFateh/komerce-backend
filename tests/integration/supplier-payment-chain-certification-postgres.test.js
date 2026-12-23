'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration supplier-payment-chain-certification-postgres.test.js
 * @brief D9 : chaîne commande → PO → autorisation → débit SIMULÉ → preuve → règlement → journal → remboursement,
 *        avec arrêt brutal du processus. Aucun réseau : le fournisseur est un registre local sur disque.
 */

jest.setTimeout(120000);

if (!process.env.DATABASE_URL) {
  describe.skip('chaîne de paiement fournisseur (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { spawnSync } = require('child_process');
  const db = require('../../db');
  const contract = require('../../services/suppliers/cj-purchasing-contract');
  const connector = require('../../services/suppliers/connectors/cj-connector');
  const runtime = require('../../services/suppliers/cj-supplier-payment-runtime');
  const { prepareSupplierPayment, loadByKey } = require('../../services/supplier-payment-state');
  const { recordSettlement } = require('../../services/supplier-payment-settlement-service');
  const projectors = require('../../services/financial-journal-projectors');
  const reporting = require('../../services/financial-journal-reporting');

  const id = () => crypto.randomUUID();
  const q = (sql, params) => db.query(sql, params);
  const tag = `D9-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const pos = []; const orders = []; const relais = []; const products = [];
  let market; let supplier; let director; let finance; let ledger;

  const phone = () => `+2693${String(crypto.randomInt(1e7)).padStart(7, '0')}`;
  const debits = () => (fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);

  /** Fournisseur simulé : chaque appel de paiement ajoute un débit, sans aucune protection anti-doublon. */
  const supplierApi = (orderId, billed) => async (endpoint) => {
    if (endpoint === contract.ENDPOINTS.get_order_detail) {
      return { result: true, data: { orderId, orderStatus: 'UNPAID', shipmentOrderId: `SHIP-${orderId}`, isSandbox: 0 } };
    }
    if (endpoint === contract.ENDPOINTS.pay_balance_v2) {
      fs.appendFileSync(ledger, `${JSON.stringify({ orderId, amount: billed })}\n`);
      return { result: true, data: true };
    }
    if (endpoint === contract.ENDPOINTS.billing_history) {
      return { result: true, data: { list: debits().filter(d => d.orderId === orderId).map((d, i) => ({
        id: `BILL-${orderId}-${i}`, cjOrderId: orderId, typeDesc: 'Order Payment', paymentTypeDesc: 'Balance',
        status: '1', copeMoney: d.amount, amount: `-$${d.amount}`,
      })) } };
    }
    throw new Error(`appel fournisseur inattendu : ${endpoint}`);
  };
  const context = (orderId, billed) => ({
    env: { KOMERCE_ALLOW_CJ_REAL_PAYMENT: '1', KOMERCE_CJ_REAL_MAX_USD: '20', KOMERCE_PROVIDER_EXECUTION_ENV: 'LIVE' },
    operator_authorized: true,
    // Certification fabriquée POUR CE TEST : le registre réel, lui, refuse toujours le débit réel (dernier test).
    certification_registry: { providers: { cj: [{ capability: 'purchasing.real_debit', classification: 'CONFIRMED',
      availability: 'PROVEN', highest_proof: 'P4', environment: 'LIVE', evidence: ['simulation'], limitations: [] }] } },
    invoke: supplierApi(orderId, billed),
  });

  async function seedChain({ expected = 7, authorized = expected, withAuth = true } = {}) {
    const orderId = id(); const relayId = id(); const productId = id(); const itemId = id();
    const poId = id(); const execId = id(); const cjOrder = `CJ-${tag}-${pos.length}`; const key = `${tag}-${pos.length}`;
    orders.push(orderId); relais.push(relayId); products.push(productId); pos.push(poId);
    await q("INSERT INTO relais(id,name,agent_name,phone,address,island,market_id) VALUES($1,$2,'A','+269000111','R','Ngazidja',$3)", [relayId, `R ${key}`, market]);
    await q(`INSERT INTO orders(id,reference,relais_id,market_id,total_kmf,total_eur,payment_mode,payment_status,status)
             VALUES($1,$2,$3,$4,10000,20.33,'cash_relais','paid','confirmed')`, [orderId, `${key}-O`, relayId, market]);
    await q('INSERT INTO products(id,name,price_kmf,stock,weight_kg,cost_kmf) VALUES($1,$2,10000,10,1,4000)', [productId, `P ${key}`]);
    await q('INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf) VALUES($1,$2,$3,1,10000)', [itemId, orderId, productId]);
    await db.withTransaction(async (c) => {
      await c.query('SET LOCAL session_replication_role = replica');
      await c.query("INSERT INTO purchase_orders(id,supplier_id,status,qty,market_id) VALUES($1,$2,'notified',NULL,$3)", [poId, supplier, market]);
      await c.query(`INSERT INTO purchase_lines(id,purchase_order_id,order_item_id,supplier_id,supplier_sku,quantity,procurement_hub_ref,
                       supplier_unit_price,supplier_currency,confirmed_quantity,confirmed_unit_price,confirmed_at)
                     VALUES($1,$2,$3,$4,'SKU-D9',1,'DXB',$5,'USD',1,$5,NOW())`, [id(), poId, itemId, supplier, expected]);
      for (const [i, type] of ['purchase_commitment', ...(withAuth ? ['supplier_payment'] : [])].entries()) {
        await c.query(`INSERT INTO purchase_order_authorizations(purchase_order_id,authorization_type,decided_by,amount,currency,proof_ref,decided_at)
                       VALUES($1,$2,$3,$4,'USD',$5,now()+make_interval(secs => $6::int/1000.0))`, [poId, type, director, authorized, `${type}-${key}`, i]);
      }
      await c.query('INSERT INTO supplier_execution_orders(id,purchase_order_id,provider,supplier_order_id) VALUES($1,$2,$3,$4)',
        [execId, poId, 'cj', cjOrder]);
    });
    const payment = await db.withTransaction(c => prepareSupplierPayment(c, {
      purchaseOrderId: poId, provider: 'cj', paymentExecutionKey: key, supplierExecutionOrderId: execId, expectedAmount: expected, currency: 'USD',
    }));
    return { orderId, poId, execId, cjOrder, key, paymentId: payment.id };
  }

  const close = (chain, billed = 7) => runtime.closeCjSupplierPayment(db, { supplierPaymentId: chain.paymentId, context: context(chain.cjOrder, billed) });
  const debitsOf = chain => debits().filter(d => d.orderId === chain.cjOrder).length;
  const posting = (chain, extra = {}) => ({
    kind: 'payment', currency: 'USD', amount_currency: '7', debit_currency: 'EUR', debit_amount: '6.45', fee_currency: 'EUR', fee_amount: '0.30',
    debit_at: new Date(Date.now() - 1000).toISOString(), proof_ref: `RELEVE-${chain.key}`, idempotency_key: `d9-${chain.key}`, ...extra,
  });
  const settle = (chain, payload, actor = finance) => recordSettlement(db, chain.paymentId, payload, actor, { requireB4: true });
  const code = p => p.then(() => null, e => e.code || e.message);

  beforeEach(() => { jest.spyOn(connector, 'getAccessToken').mockResolvedValue('jeton-simule'); });

  beforeAll(async () => {
    ledger = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd9-')), 'debits.jsonl');
    market = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id;
    supplier = id(); director = id(); finance = id();
    await q("INSERT INTO suppliers(id,name,platform) VALUES($1,$2,'cj')", [supplier, `S ${tag}`]);
    for (const [user, role] of [[director, 'agent_hub'], [finance, 'finance']]) {
      await q('INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,$5)', [user, `${role} ${tag}`, `${role}-${tag}@komerce.test`.toLowerCase(), phone(), role]);
    }
  });

  afterAll(async () => {
    const c = await db.getClient();
    try {
      await c.query("SET session_replication_role='replica'");
      const del = (sql, list) => c.query(sql, [list]);
      const pays = (await c.query('SELECT id FROM supplier_execution_payments WHERE purchase_order_id=ANY($1::uuid[])', [pos])).rows.map(r => r.id);
      const mov = "SELECT id FROM financial_movements WHERE purchase_order_id=ANY($1::uuid[])";
      await del(`DELETE FROM financial_movement_documents WHERE movement_id IN (${mov})`, pos);
      await del('DELETE FROM financial_movements WHERE purchase_order_id=ANY($1::uuid[])', pos);
      await del('DELETE FROM supplier_payment_settlements WHERE supplier_execution_payment_id=ANY($1::uuid[])', pays);
      await del('DELETE FROM supplier_execution_payment_proofs WHERE supplier_payment_id=ANY($1::uuid[])', pays);
      for (const t of ['supplier_execution_events', 'supplier_execution_payments', 'supplier_execution_orders', 'purchase_order_authorizations', 'purchase_lines']) {
        await del(`DELETE FROM ${t} WHERE purchase_order_id=ANY($1::uuid[])`, pos);
      }
      await del('DELETE FROM purchase_orders WHERE id=ANY($1::uuid[])', pos);
      await del('DELETE FROM order_items WHERE order_id=ANY($1::uuid[])', orders);
      await del('DELETE FROM orders WHERE id=ANY($1::uuid[])', orders);
      await del('DELETE FROM products WHERE id=ANY($1::uuid[])', products);
      await del('DELETE FROM relais WHERE id=ANY($1::uuid[])', relais);
      await del('DELETE FROM users WHERE id=ANY($1::uuid[])', [director, finance]);
      await del('DELETE FROM suppliers WHERE id=ANY($1::uuid[])', [supplier]);
    } finally { await c.query("SET session_replication_role='origin'"); c.release(); await db.pool.end(); }
  });

  test('payment_replay_without_double_debit : rejeux séquentiels et concurrents, un seul débit', async () => {
    const chain = await seedChain();
    const race = await Promise.allSettled([close(chain), close(chain), close(chain)]);
    expect(debitsOf(chain)).toBe(1);
    expect(race.some(r => r.status === 'fulfilled')).toBe(true);
    await close(chain);
    await close(chain);
    expect(debitsOf(chain)).toBe(1);
    expect(await loadByKey(db, 'cj', chain.key)).toMatchObject({ status: 'succeeded', real_debit_verified: true });
  });

  test('payment_replay_without_double_debit : processus tué juste après le débit → rejeu refusé, zéro second débit', async () => {
    const chain = await seedChain();
    const child = spawnSync(process.execPath, ['-e', `
      const db = require('./db'); const fs = require('fs');
      const { executeSupplierPayment } = require('./services/supplier-payment-orchestrator');
      executeSupplierPayment(db, {
        payment: ${JSON.stringify({ purchaseOrderId: chain.poId, provider: 'cj', paymentExecutionKey: chain.key, supplierExecutionOrderId: chain.execId, expectedAmount: 7, currency: 'USD' })},
        invokeProviderPayment: async () => {
          fs.appendFileSync(${JSON.stringify(ledger)}, JSON.stringify({ orderId: ${JSON.stringify(chain.cjOrder)}, amount: 7 }) + '\\n');
          process.kill(process.pid, 'SIGKILL'); await new Promise(() => {});
        },
      }).catch(e => { console.error(e.message); process.exit(3); });`],
    { cwd: path.join(__dirname, '../..'), encoding: 'utf8', env: process.env });
    expect({ signal: child.signal, status: child.status, err: child.signal ? '' : child.stderr }).toEqual({ signal: 'SIGKILL', status: null, err: '' });
    expect(debitsOf(chain)).toBe(1);
    // L'intention a survécu à l'arrêt : c'est elle qui interdit le second débit.
    expect((await loadByKey(db, 'cj', chain.key)).status).toBe('requested');
    expect(await close(chain)).toMatchObject({ invoked: false, closed: false, reason: 'CJ_PAYMENT_REQUIRES_REVIEW' });
    expect(debitsOf(chain)).toBe(1);
  });

  test('supplier_payment_reconciliation : preuve fournisseur unique, promue une seule fois', async () => {
    const chain = await seedChain();
    expect(await close(chain)).toMatchObject({ closed: true });
    const { rows } = await q('SELECT proof_source, observed_amount::float8 AS amount, currency, debit_confirmed FROM supplier_execution_payment_proofs WHERE supplier_payment_id=$1', [chain.paymentId]);
    expect(rows).toEqual([{ proof_source: 'cj_wallet_billing_history', amount: 7, currency: 'USD', debit_confirmed: true }]);
  });

  test('expected_vs_debited_amount_reconciliation : débit différent de l’attendu → jamais vérifié, règlement refusé', async () => {
    const chain = await seedChain();
    const out = await close(chain, 7.5);
    expect(out).toMatchObject({ closed: false, reconciliation: { verified: false, reason: 'CJ_BILLING_DEBIT_NOT_FOUND' } });
    expect((await loadByKey(db, 'cj', chain.key)).real_debit_verified).toBe(false);
    expect(await code(settle(chain, posting(chain)))).toBe('SUPPLIER_PAYMENT_NOT_VERIFIED');
    expect(debitsOf(chain)).toBe(1);
  });

  test('autorisation absente ou dépassée : aucun appel de paiement', async () => {
    const none = await seedChain({ withAuth: false });
    expect(await code(close(none))).toBe('SUPPLIER_PAYMENT_NOT_AUTHORIZED');
    const low = await seedChain({ expected: 7, authorized: 5 });
    expect(await code(close(low))).toBe('SUPPLIER_PAYMENT_EXCEEDS_AUTHORIZATION');
    expect(debitsOf(none) + debitsOf(low)).toBe(0);
  });

  test('b2b_accounting_reconciliation : règlement converti, frais, remboursement et journal rapprochés au fait près', async () => {
    const chain = await seedChain();
    await close(chain);
    expect(await code(settle(chain, posting(chain), director))).toBe('FINANCE_B4_SEPARATION_REQUIRED');
    const body = posting(chain);
    const first = await settle(chain, body);
    expect(first.idempotent_replay).toBe(false);
    expect((await settle(chain, body)).idempotent_replay).toBe(true);
    expect(await code(settle(chain, { ...body, debit_amount: '6.46' }))).toBe('SETTLEMENT_IDEMPOTENCY_CONFLICT');
    // Parité fixe 1 EUR = 491,96775 KMF : contre-valeur calculée par l'autorité FX, jamais saisie.
    const { rows: [row] } = await q('SELECT amount_kmf::float8 AS kmf, fees_kmf::float8 AS fees FROM supplier_payment_settlements WHERE supplier_execution_payment_id=$1', [chain.paymentId]);
    expect(row).toEqual({ kmf: 3173.19, fees: 147.59 });
    // Annulation fournisseur : remboursement plafonné au réglé.
    const refund = { kind: 'goods_refund', fee_amount: '0', proof_ref: `REMB-${chain.key}`, idempotency_key: `d9-r-${chain.key}` };
    expect(await code(settle(chain, posting(chain, { ...refund, amount_currency: '8' })))).toBe('SETTLEMENT_REFUND_EXCEEDS_SETTLED');
    await settle(chain, posting(chain, { ...refund, amount_currency: '7' }));

    const check = async () => (await reporting.reconcileWithSources(db, { marketId: market })).checks.find(c => c.name === 'supplier_settlements_native');
    expect((await check()).ok).toBe(false);
    for (let i = 0; i < 2; i += 1) {
      await db.withTransaction(c => projectors.projectSupplierCommitments(c, { marketId: market }));
      await db.withTransaction(c => projectors.projectSupplierSettlements(c, { marketId: market }));
    }
    const { rows } = await q(`SELECT facet, direction, category, currency, amount_native::float8 AS amount FROM financial_movements
                               WHERE purchase_order_id=$1 AND source_kind='supplier_settlement' ORDER BY direction DESC, facet DESC`, [chain.poId]);
    expect(rows).toEqual([
      { facet: 'main', direction: 'outflow', category: 'supplier_purchase', currency: 'EUR', amount: 6.45 },
      { facet: 'fees', direction: 'outflow', category: 'payment_fee', currency: 'EUR', amount: 0.3 },
      { facet: 'main', direction: 'inflow', category: 'supplier_refund', currency: 'EUR', amount: 6.45 },
    ]);
    expect(await check()).toMatchObject({ ok: true, journal: 0 });
  });

  test('supplier_payment_production : le registre réel refuse toujours le débit réel', async () => {
    const chain = await seedChain();
    const { certification_registry: _simulated, ...real } = context(chain.cjOrder, 7);
    expect(await code(runtime.closeCjSupplierPayment(db, { supplierPaymentId: chain.paymentId, context: real }))).toMatch(/^CERTIFICATION_/);
    expect(debitsOf(chain)).toBe(0);
  });
}
