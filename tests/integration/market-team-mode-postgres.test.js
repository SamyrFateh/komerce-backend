'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration market-team-mode-postgres.test.js
 * @brief « En équipe » exige deux personnes sur les gestes sensibles, « Seul » laisse la même aller au bout ;
 * montants et soldes restent tenus, et chaque geste mené seul est listé à relire. Tout est annulé à la fin.
 */
jest.mock('../../services/documents/refund-receipt', () => ({ issue: jest.fn(async () => ({ reference: 'REM-TEST' })) }));
const crypto = require('node:crypto');
const db = require('../../db');
const team = require('../../services/market-team-mode-service');
const cash = require('../../services/local-cash-refund-handoff');
const { recordManualMobileRefund } = require('../../services/local-mobile-refund-handoff');
const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg('Seul ou En équipe (PostgreSQL réel)', () => {
  const uid = () => crypto.randomUUID(), tag = crypto.randomBytes(4).toString('hex');
  let c, market, relais, admin, other, product, ids;
  const q = (sql, params) => c.query(sql, params);
  /** Transactions du service rejouées en points de reprise : rien n'est jamais validé. */
  const nested = { query: async (sql, params) => {
    if (sql === 'BEGIN') return c.query('SAVEPOINT svc');
    if (sql === 'COMMIT') return c.query('RELEASE SAVEPOINT svc');
    if (sql === 'ROLLBACK') return c.query('ROLLBACK TO SAVEPOINT svc');
    return c.query(sql, params);
  }, release() {} };
  const sdb = { getClient: async () => nested, query: nested.query, withTransaction: async fn => { await nested.query('BEGIN'); try { const out = await fn(nested); await nested.query('COMMIT'); return out; } catch (e) { await nested.query('ROLLBACK'); throw e; } } };
  const refused = async (work, pattern) => { await q('SAVEPOINT r'); let error = null; try { await work(); } catch (e) { error = e; } await q('ROLLBACK TO SAVEPOINT r'); expect(String(error?.code) + ' ' + String(error?.message)).toMatch(pattern); };
  const actor = id => ({ id, role: 'admin' });
  const set = mode => team.setMode(c, { marketCode: market.code, mode, actor: actor(admin) });
  const seen = async kind => (await q('SELECT ref_id, actor_id, amount::float AS amount, currency FROM v_solo_operations WHERE market_id=$1 AND kind=$2', [market.id, kind])).rows;
  const seed = async (sql, params) => { await q("SET LOCAL session_replication_role = 'replica'"); await q(sql, params); await q("SET LOCAL session_replication_role = 'origin'"); };
  async function order(mode) {
    const o = uid(), item = uid(), res = uid();
    await seed('INSERT INTO orders(id,reference,relais_id,total_kmf,payment_mode,payment_status,market_id,status) VALUES ($1,$2,$3,5000,$4,$5,$6,$7)', [o, 'SOLO-' + tag + '-' + o.slice(0, 4), relais, mode, 'paid', market.id, 'confirmed']);
    await seed('INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf) VALUES ($1,$2,$3,1,5000)', [item, o, product]);
    return { o, item, res };
  }
  const reserve = (x, mode, capture) => seed(
    `INSERT INTO local_item_refund_reservations(id,order_id,order_item_id,source_incident_id,market_id,operation_key,payment_mode,capture_ref,currency,minor_unit,amount_minor,amount_kmf,quantity,reason,initiated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'KMF',0,5000,5000,1,'Article manquant attesté',$9)`, [x.res, x.o, x.item, uid(), market.id, uid(), mode, capture, admin]);

  beforeAll(async () => {
    c = await db.getClient(); await q('BEGIN');
    market = { id: uid(), code: 'Z' + tag.slice(0, 1).toUpperCase().replace(/\d/, 'Q') };
    [relais, admin, other, product] = [uid(), uid(), uid(), uid()];
    await seed(`INSERT INTO products(id,name,price_kmf,category) VALUES ($1,'Article test',5000,'test')`, [product]);
    await seed(`INSERT INTO markets(id,code,name,currency,minor_unit,lifecycle_status,is_active) VALUES ($1,$2,'Marché test','KMF',0,'ACTIVE',true)`, [market.id, market.code]);
    await seed(`INSERT INTO relais(id,name,phone,address,market_id) VALUES ($1,'Relais test','+2690000000','Adresse',$2)`, [relais, market.id]);
    for (const [id, n] of [[admin, 'un'], [other, 'deux']]) await seed(`INSERT INTO users(id,full_name,email,phone,role) VALUES ($1,$2,$3,$4,'admin')`, [id, 'Direction ' + n, n + '.' + tag + '@solo.test', '+26900' + n + tag]);
  });
  afterAll(async () => { if (c) { await q('ROLLBACK'); c.release(); } await db.pool?.end?.(); });

  test('sans réglage, le marché est « En équipe » ; le réglage est réservé à la direction et conservé', async () => {
    expect(await team.isSolo(c, market.id)).toBe(false);
    await expect(team.setMode(c, { marketCode: market.code, mode: 'SOLO', actor: { id: admin, role: 'market_operator' } })).rejects.toMatchObject({ status: 403 });
    await expect(set('AUTRE')).rejects.toMatchObject({ status: 400 });
    expect(await set('SOLO')).toMatchObject({ team_mode: 'SOLO' }); expect(await set('SOLO')).toMatchObject({ unchanged: true });
    expect(await team.isSolo(c, market.id)).toBe(true);
    await refused(() => q("UPDATE market_team_modes SET mode='TEAM' WHERE market_id=$1", [market.id]), /IMMUTABLE/);
    await set('TEAM'); expect(await team.isSolo(c, market.id)).toBe(false);
  });

  test('compte de dépôt : proposer puis activer', async () => {
    const id = uid();
    await q(`INSERT INTO market_cash_destinations(id,market_id,kind,label,currency,account_ref,proposed_by) VALUES ($1,$2,'BANK','Banque test','KMF','BIC 1234',$3)`, [id, market.id, admin]);
    const activate = () => q("UPDATE market_cash_destinations SET status='ACTIVE', activated_by=$2, activated_at=now() WHERE id=$1", [id, admin]);
    await refused(activate, /pas lui-même/); await set('SOLO'); await activate(); ids = { destination: id };
    expect(await seen('CASH_DESTINATION')).toMatchObject([{ ref_id: id, actor_id: admin }]); await set('TEAM');
  });

  test('espèces : rembourser seul exige de détenir vraiment la somme', async () => {
    const x = await order('cash_relais'), cc = uid();
    await reserve(x, 'cash_relais', cc);
    const approve = () => cash.authorizeCashRefund({ orderId: x.o, orderItemId: x.item, reservationId: x.res, holderId: admin, originalPayerProofRef: 'RECU-ORIGINE-1', identityCheckProofRef: 'IDENTITE-VUE-1', actor: actor(admin), db: sdb });
    await seed('INSERT INTO cash_collections(id,order_id,amount_kmf,collected_by,relais_id,confirmed_at) VALUES ($1,$2,5000,$3,$4,now())', [cc, x.o, other, relais]);
    await refused(approve, /DUAL_ACTOR/); await set('SOLO');
    const a = (await approve()).authorizationId, begin = () => cash.beginCashHandoff({ orderId: x.o, orderItemId: x.item, authorizationId: a, actor: actor(admin), db: sdb });
    await refused(begin, /DB_GUARD/);
    await seed('UPDATE cash_collections SET collected_by=$2 WHERE id=$1', [cc, admin]);
    await begin();
    const confirm = () => cash.confirmCashHandoff({ orderId: x.o, orderItemId: x.item, authorizationId: a, signedReceiptRef: 'QUITTANCE-1', payerSignatureProofRef: 'SIGNATURE-1', witnessProofRef: 'TEMOIN-001', actor: actor(admin), db: sdb });
    await set('TEAM'); await refused(confirm, /DB_GUARD/); await set('SOLO');
    expect(await confirm()).toMatchObject({ paid: true });
    expect(await seen('CASH_REFUND')).toMatchObject([{ ref_id: a, amount: 5000, currency: 'KMF' }]); await set('TEAM');
  });

  test('Mobile Money : autoriser, envoyer et vérifier', async () => {
    const x = await order('mobile_money'), t = uid(), print = 'a'.repeat(64);
    await seed(`INSERT INTO mobile_money_transactions SELECT (jsonb_populate_record(NULL::mobile_money_transactions, $1::jsonb)).*`, [JSON.stringify({ id: t, order_id: x.o, market_id: market.id, provider: 'orange_money', provider_payload: {}, status: 'succeeded', currency: 'KMF', minor_unit: 0, amount_minor: 5000, external_transaction_id: 'CAPTURE-' + tag, created_at: new Date(), updated_at: new Date() })]);
    await reserve(x, 'mobile_money', t);
    const act = (action, body = {}) => recordManualMobileRefund({ action, orderId: x.o, orderItemId: x.item, reservationId: x.res, actor: actor(admin), body, db: sdb });
    const approval = { operator_id: admin, payer_fingerprint: print, original_payer_proof_ref: 'PREUVE-PAYEUR-1' };
    await refused(() => act('approve', approval), /APPROVAL_INVALID/); await set('SOLO');
    await act('approve', approval); await act('start');
    const proof = { capture_external_transaction_id: 'CAPTURE-' + tag, operator_verification_ref: 'CONTROLE-PORTAIL-1', transfer_ref: 'VIREMENT-' + tag, transfer_proof_ref: 'RECU-VIREMENT-1', amount_minor: '5000', currency: 'KMF', payee_fingerprint: print };
    await refused(() => act('confirm', { ...proof, amount_minor: '6000' }), /MISMATCH/);
    await set('TEAM'); await refused(() => act('confirm', proof), /INDEPENDENT/); await set('SOLO');
    await act('confirm', proof);
    expect(await seen('MOBILE_REFUND')).toMatchObject([{ ref_id: x.res, amount: 5000 }]); await set('TEAM');
  });

  test('espèces déposées : recevoir et contrôler', async () => {
    const d = uid();
    await seed(`INSERT INTO cash_deposits SELECT (jsonb_populate_record(NULL::cash_deposits, $1::jsonb)).*`, [JSON.stringify({ id: d, deposit_ref: 'DEP-' + tag, agent_id: admin, market_id: market.id, movement_kind: 'FINAL', destination_id: ids.destination, status: 'pending', amount_kmf: 3000, declared_amount: 3000, declared_currency: 'KMF', fx_rate_to_kmf: 1, fx_source: 'test', deposit_method: 'bank', deposited_at: new Date(), created_at: new Date(), period_start: '2027-01-01', period_end: '2027-01-01' })]);
    await seed('INSERT INTO cash_collections(id,order_id,amount_kmf,collected_by,relais_id,confirmed_at) VALUES ($1,$2,5000,$3,$4,now())', [uid(), uid(), admin, relais]);
    const receipt = (kind, extra) => q(`INSERT INTO cash_custody_receipts(deposit_id,market_id,kind,actor_id,amount_kmf,received_amount,proof_ref) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [d, market.id, kind, admin, ...extra]);
    await refused(() => receipt('RECEIVED', [0, 3000, 'BORDEREAU-1']), /distinct du remettant/); await set('SOLO');
    await receipt('RECEIVED', [0, 3000, 'BORDEREAU-1']);
    await set('TEAM'); await refused(() => receipt('CONTROL', [3000, null, null]), /acteur distinct/); await set('SOLO');
    await refused(() => receipt('CONTROL', [4000, null, null]), /reçu net/); await receipt('CONTROL', [3000, null, null]);
    expect(await seen('CASH_CONTROL')).toMatchObject([{ actor_id: admin, amount: 3000 }]);
  });

  test('ce qui est fait seul se relit une fois et reste inscrit', async () => {
    const mine = async () => (await team.overview(c)).operations.filter(x => x.market_code === market.code);
    expect((await mine()).map(x => x.kind).sort()).toEqual(['CASH_CONTROL', 'CASH_DESTINATION', 'CASH_REFUND', 'MOBILE_REFUND']);
    const one = { kind: 'CASH_DESTINATION', refId: ids.destination, actor: actor(admin) };
    await team.review(c, one); expect(await team.review(c, one)).toMatchObject({ replayed: true });
    expect((await mine()).find(x => x.kind === 'CASH_DESTINATION').reviewed_by_name).toBe('Direction un');
    await expect(team.review(c, { ...one, refId: uid() })).rejects.toMatchObject({ status: 404 });
    await refused(() => q('DELETE FROM solo_operation_reviews'), /IMMUTABLE/);
  });
});
