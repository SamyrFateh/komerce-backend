'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration refund-desk-postgres.test.js
 * @brief Poste de remboursement sur une vraie base : article manquant seulement, somme rendue dans la monnaie du client,
 * une seule sortie de caisse, deux personnes « En équipe », Mobile Money jamais envoyé deux fois. Tout est annulé à la fin.
 */
jest.mock('../../services/documents/refund-receipt', () => ({ issue: jest.fn(async () => ({ reference: 'REM-TEST' })) }));
const crypto = require('node:crypto');
const db = require('../../db');
const desk = require('../../services/refund-desk-service');
const team = require('../../services/market-team-mode-service');
const describePg = process.env.DATABASE_URL ? describe : describe.skip;
const env = { KOMERCE_ENV: 'staging', FABLE_LOCAL_REFUND_RESERVATIONS_ENABLED: '1', FABLE_LOCAL_CASH_REFUND_HANDOFF_ENABLED: '1', FABLE_LOCAL_MOBILE_REFUND_HANDOFF_ENABLED: '1' };

describePg('Poste de remboursement (PostgreSQL réel)', () => {
  const uid = () => crypto.randomUUID(), tag = crypto.randomBytes(4).toString('hex');
  let c, market, relais, product; const people = {};
  const q = (sql, params) => c.query(sql, params);
  const nested = { query: async (sql, params) => c.query({ BEGIN: 'SAVEPOINT svc', COMMIT: 'RELEASE SAVEPOINT svc', ROLLBACK: 'ROLLBACK TO SAVEPOINT svc' }[sql] || sql, params), release() {} };
  const sdb = { getClient: async () => nested, query: nested.query, withTransaction: async fn => { await nested.query('BEGIN'); try { const out = await fn(nested); await nested.query('COMMIT'); return out; } catch (e) { await nested.query('ROLLBACK'); throw e; } } };
  const seed = async (sql, params) => { await q("SET LOCAL session_replication_role = 'replica'"); await q(sql, params); await q("SET LOCAL session_replication_role = 'origin'"); };
  const refused = async (work, pattern) => { await q('SAVEPOINT r'); let error = null; try { await work(); } catch (e) { error = e; } await q('ROLLBACK TO SAVEPOINT r'); expect(String(error?.code) + ' ' + String(error?.message)).toMatch(pattern); };
  const as = name => ({ id: people[name], role: name === 'agent' || name === 'voisin' ? 'agent_relais' : 'admin' });
  const run = (fn, name, args) => desk[fn]({ actor: as(name), db: sdb, env, ...args });
  /** 2 pièces à 3 750 KMF, payées 10 000 XAF ; le relais en a reçu une. */
  async function order(mode, missing = 1) {
    const o = uid(), item = uid(), incident = uid(), reference = 'RD-' + tag + '-' + o.slice(0, 4).toUpperCase();
    await seed(`INSERT INTO orders(id,reference,relais_id,total_kmf,payment_mode,payment_status,market_id,status,fx_snapshot) VALUES ($1,$2,$3,7500,$4,'paid',$5,'available',$6)`, [o, reference, relais, mode, market.id, JSON.stringify({ market: { market_id: market.id, currency: 'XAF', minor_unit: 0, amount: 10000, amount_text: '10000' } })]);
    await seed('INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf) VALUES ($1,$2,$3,2,3750)', [item, o, product]);
    if (missing) await seed(`INSERT INTO incidents(id,order_id,order_item_id,incident_type,title,origin_domain,resolver_domain,resolution_class) VALUES ($1,$2,$3,'missing_item','Pièce manquante au relais','LOGISTICS','LOGISTICS','PHYSICAL_PROOF')`, [incident, o, item]);
    if (missing) await seed(`INSERT INTO international_shipment_relay_receipts SELECT (jsonb_populate_record(NULL::international_shipment_relay_receipts, $1::jsonb)).*`, [JSON.stringify({ id: uid(), shipment_id: uid(), order_item_id: item, incident_id: incident, relais_id: relais, expected_qty: 2, received_qty: 2 - missing, received_by: people.agent, received_at: new Date(), created_at: new Date(), proof_ref: 'RECEPTION' })]);
    if (mode === 'cash_relais') await seed('INSERT INTO cash_collections(id,order_id,amount_kmf,collected_by,relais_id,confirmed_at) VALUES ($1,$2,7500,$3,$4,now())', [uid(), o, people.agent, relais]);
    else await seed(`INSERT INTO mobile_money_transactions SELECT (jsonb_populate_record(NULL::mobile_money_transactions, $1::jsonb)).*`, [JSON.stringify({ id: uid(), order_id: o, market_id: market.id, provider: 'orange_money', provider_payload: {}, status: 'succeeded', currency: 'XAF', minor_unit: 0, amount_minor: 10000, external_transaction_id: 'CAPTURE-' + o.slice(0, 8), created_at: new Date(), updated_at: new Date() })]);
    return { o, item, incident, reference };
  }
  const begin = (x, quantity = 1, key = uid()) => run('start', 'un', { orderId: x.o, orderItemId: x.item, incidentId: x.incident, quantity, operationKey: key });

  beforeAll(async () => {
    c = await db.getClient(); await q('BEGIN'); market = { id: uid(), code: 'Y' + String.fromCharCode(65 + parseInt(tag[0], 16)) }; [relais, product] = [uid(), uid()]; for (const n of ['un', 'deux', 'trois', 'agent', 'voisin']) people[n] = uid();
    await seed(`INSERT INTO markets(id,code,name,currency,minor_unit,lifecycle_status,is_active) VALUES ($1,$2,'Marché test','XAF',0,'ACTIVE',true)`, [market.id, market.code]);
    await seed(`INSERT INTO relais(id,name,phone,address,market_id) VALUES ($1,'Relais test','+2370000000','Adresse',$2)`, [relais, market.id]);
    await seed(`INSERT INTO products(id,name,price_kmf,category) VALUES ($1,'Parapluie',3750,'test')`, [product]);
    for (const [name, id] of Object.entries(people)) await seed(`INSERT INTO users(id,full_name,email,phone,role,relais_id) VALUES ($1,$2,$3,$4,$5,$6)`, [id, '0 Personne ' + name, name + '.' + tag + '@rd.test', '+23799' + name.length + id.replace(/\D/g, '').slice(0, 7), as(name).role, as(name).role === 'admin' ? null : relais]);
  });
  afterAll(async () => { if (c) { await q('ROLLBACK'); c.release(); } await db.pool?.end?.(); });

  test('une référence suffit ; seul un article constaté manquant est remboursable, dans la monnaie payée', async () => {
    const x = await order('cash_relais'), view = await run('lookup', 'un', { reference: x.reference.toLowerCase() });
    expect(view.order).toMatchObject({ reference: x.reference, payment_mode: 'cash_relais', total: { amount: 10000, currency: 'XAF' } });
    expect(view.items).toMatchObject([{ name: 'Parapluie', max: 1, amounts: [{ amount: 5000, currency: 'XAF' }], why: '1 sur 2 · déclaré manquant par le relais' }]);
    const none = await order('cash_relais', 0), empty = await run('lookup', 'un', { reference: none.reference }); expect(empty.items[0]).toMatchObject({ max: 0, why: 'Personne ne l’a déclaré manquant' });
    await refused(() => begin(x, 2), /SHORTAGE_EXCEEDED/); await refused(() => begin(none), /SHORTAGE_EXCEEDED|REQUEST_INVALID/); await refused(() => run('lookup', 'un', { reference: 'INCONNUE-1' }), /NOT_FOUND/);
    await refused(() => desk.start({ actor: as('un'), db: sdb, env: { KOMERCE_ENV: 'production' }, orderId: x.o, orderItemId: x.item, incidentId: x.incident, quantity: 1, operationKey: uid() }), /RAIL_CLOSED/);
  });
  test('espèces, « En équipe » : la direction désigne, l’agent rend, la caisse sort une seule fois', async () => {
    const x = await order('cash_relais'), key = uid(), { id } = await begin(x, 1, key); expect((await begin(x, 1, key)).id).toBe(id);
    const choose = await run('detail', 'un', { id }); expect(choose.state).toBe('cash_choose'); expect(choose.holders.some(h => h.me)).toBe(false); expect(choose.holders[0]).toMatchObject({ name: '0 Personne agent', enough: true }); expect(choose.holders.find(h => h.name === '0 Personne voisin').enough).toBe(false);
    await refused(() => run('assign', 'un', { id, holderId: people.voisin }), /CASH_SHORT/); await refused(() => run('assign', 'un', { id, holderId: people.un }), /CASH_SHORT|DUAL_ACTOR/);
    expect(await run('assign', 'un', { id, holderId: people.agent })).toMatchObject({ state: 'wait', who: '0 Personne agent' });
    await refused(() => run('give', 'voisin', { id, piece: 'id_card', receipt: '118' }), /NOT_FOUND/); await refused(() => run('give', 'un', { id, piece: 'id_card', receipt: '118' }), /NOT_HOLDER/); await refused(() => run('give', 'agent', { id, receipt: '118' }), /PIECE_REQUIRED/); await refused(() => run('give', 'agent', { id, piece: 'id_card', receipt: '' }), /FIELD_REQUIRED/);
    const kmf = async () => Number((await q('SELECT COALESCE(SUM(delta_kmf),0)::float AS k FROM cash_custody_movements WHERE holder_id=$1', [people.agent])).rows[0].k), before = await kmf();
    expect(await run('detail', 'agent', { id })).toMatchObject({ state: 'cash_give', amount: 5000, currency: 'XAF', client_name: null });
    expect(await run('give', 'agent', { id, piece: 'id_card', receipt: '118' })).toMatchObject({ state: 'done', receipt_issued: true }); expect(await run('give', 'agent', { id, piece: 'id_card', receipt: '119' })).toMatchObject({ state: 'done' });
    expect(before - await kmf()).toBe(3750); expect((await q('SELECT qty_refunded FROM order_items WHERE id=$1', [x.item])).rows[0].qty_refunded).toBe(1);
    expect((await q("SELECT amount_kmf::float AS k, refund_method FROM refunds WHERE order_id=$1", [x.o])).rows).toEqual([{ k: 3750, refund_method: 'cash' }]);
    expect((await run('lookup', 'un', { reference: x.reference })).items[0].max).toBe(0);
  });
  test('espèces, « Seul » : la direction rend elle-même si elle a la somme ; c’est listé à relire', async () => {
    await team.setMode(c, { marketCode: market.code, mode: 'SOLO', actor: as('un') }); const x = await order('cash_relais'), { id } = await begin(x);
    expect((await run('detail', 'un', { id })).holders[0]).toMatchObject({ name: '0 Personne agent' }); await seed('UPDATE cash_collections SET collected_by=$2 WHERE order_id=$1', [x.o, people.un]);
    expect((await run('detail', 'un', { id })).holders.find(h => h.me)).toMatchObject({ enough: true, cash: 10000 }); expect(await run('assign', 'un', { id, holderId: people.un })).toMatchObject({ state: 'cash_give' });
    await run('give', 'un', { id, piece: 'passport', receipt: '120' }); const mine = (await run('list', 'un', {})).refunds.find(r => r.id === id); expect(mine).toMatchObject({ state: 'done', alone: true, amount: 5000, currency: 'XAF' });
    expect((await team.overview(c)).operations.find(o => o.label === x.reference)).toMatchObject({ kind: 'CASH_REFUND', currency: 'XAF' });
  });
  test('Mobile Money, « Seul » : l’envoi est réservé avant de partir, puis confirmé au même numéro', async () => {
    const x = await order('mobile_money'), { id } = await begin(x), number = '+237 6 99 00 11 22'; await refused(() => run('prepareSend', 'un', { id, number: '12' }), /NUMBER_REQUIRED/);
    expect(await run('prepareSend', 'un', { id, number })).toMatchObject({ state: 'mobile_confirm' });
    await refused(() => run('confirmSend', 'un', { id, number: '+237 6 99 00 11 23', transfer: 'OM-TX-' + tag }), /MISMATCH/); await refused(() => run('confirmSend', 'un', { id, number, transfer: 'X1' }), /FIELD_REQUIRED/);
    expect(await run('confirmSend', 'un', { id, number: '237699001122', transfer: 'OM-TX-' + tag })).toMatchObject({ state: 'done' });
  });
  test('Mobile Money, « En équipe » : une personne désigne, une autre envoie, une troisième confirme', async () => {
    await team.setMode(c, { marketCode: market.code, mode: 'TEAM', actor: as('un') }); const x = await order('mobile_money'), { id } = await begin(x), number = '237699001122';
    expect((await run('detail', 'un', { id })).senders.map(s => s.id)).toEqual(expect.arrayContaining([people.deux, people.trois])); await refused(() => run('prepareSend', 'un', { id, number }), /SENDER_REQUIRED/);
    expect(await run('prepareSend', 'un', { id, number, senderId: people.deux })).toMatchObject({ state: 'wait' }); await refused(() => run('prepareSend', 'un', { id, number }), /OPERATOR_REQUIRED/);
    expect(await run('detail', 'deux', { id })).toMatchObject({ state: 'mobile_start' }); expect(await run('prepareSend', 'deux', { id })).toMatchObject({ state: 'wait' });
    await refused(() => run('confirmSend', 'deux', { id, number, transfer: 'OM-T2-' + tag }), /INDEPENDENT/); expect(await run('confirmSend', 'trois', { id, number, transfer: 'OM-T2-' + tag })).toMatchObject({ state: 'done' });
  });
});
