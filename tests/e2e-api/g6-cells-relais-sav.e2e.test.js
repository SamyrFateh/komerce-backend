'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * @feature relais-sav
 * @brief G6 famille relais/retrait/SAV (N21-N25, N26, N29, N32) : cellules pilotées par table,
 *        état initial direct RELAY_AVAILABLE (createGoldenJourney + advanceGolden*), négatif =
 *        snapshot PG avant / code exact / snapshot PG identique + contrôle positif.
 *        Statuts de preuve : docs/recette/g6-cells-relais-sav.status.json.
 */
const request = require('supertest');
const express = require('express');
const { signAuthToken } = require('../../utils/auth-session');
const { generateAndStoreSecret } = require('../../services/pickup-secret-service');
const db = require('../../db');
const { describeE2E, createCleanup, tag, uuid } = require('../helpers/e2eDbKit');
const { createGoldenJourney } = require('../helpers/goldenJourneySetup');
const { inspectGoldenJourney, advanceGoldenHubInbound, advanceGoldenCustoms, advanceGoldenRelayAvailable } = require('../helpers/goldenJourney');
jest.setTimeout(120000);

// Une ligne = une cellule. actor : agent | foreign | foreign_other_market | client | none | agent2
// action : read (GET statut retrait) | collect (POST /api/scans/collect) ; code : real | last4 | wrong | none
const CELLS = [
  { id: 'N21-read-foreign', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'foreign', action: 'read', expect: { status: 403, pgUnchanged: true } },
  { id: 'N21-collect-foreign', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'foreign', action: 'collect', code: 'real', expect: { status: 403, pgUnchanged: true } },
  { id: 'N21-collect-foreign-CM', market: 'CM', state: 'RELAY_AVAILABLE', actor: 'foreign_other_market', action: 'collect', code: 'real', expect: { status: 403, pgUnchanged: true } },
  { id: 'N21-collect-foreign-CG', market: 'CG', state: 'RELAY_AVAILABLE', actor: 'foreign_other_market', action: 'collect', code: 'real', expect: { status: 403, pgUnchanged: true } },
  { id: 'N29-collect-no-session', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'none', action: 'collect', code: 'real', expect: { status: 401, pgUnchanged: true } },
  { id: 'N29-collect-client-role', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'client', action: 'collect', code: 'real', expect: { status: 403, pgUnchanged: true } },
  { id: 'N32-read-client', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'client', action: 'read', expect: { status: 403, pgUnchanged: true } },
  { id: 'N23-collect-no-code', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'agent', action: 'collect', code: 'none', expect: { status: 400, pgUnchanged: true } },
  { id: 'N23-collect-last4', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'agent', action: 'collect', code: 'last4', expect: { status: 400, pgUnchanged: true } },
  { id: 'N23-collect-wrong-code', market: 'KM', state: 'RELAY_AVAILABLE', actor: 'agent', action: 'collect', code: 'wrong', expect: { status: 404, pgUnchanged: true } },
];

const SNAPSHOT_SQL = `SELECT o.status::text AS status,(o.pickup_secret_hash IS NOT NULL) AS code_alive,
 (SELECT count(*)::int FROM scans WHERE order_id=o.id AND step='collected') AS collected_scans,
 (SELECT COALESCE(SUM(pi.qty_collected),0)::int FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE p.order_id=o.id) AS qty_collected,
 (SELECT count(*)::int FROM disputes d WHERE d.order_id=o.id) AS disputes,
 (SELECT count(*)::int FROM refunds f WHERE f.order_id=o.id) AS refunds,
 (SELECT count(*)::int FROM wallet_transactions t WHERE t.reference_id=o.id) AS wallet_tx
 FROM orders o WHERE o.id=$1`;

describeE2E('G6 cellules relais / retrait / SAV', () => {
  const cleanup = createCleanup(db);
  const app = express();
  app.use(express.json());
  app.use('/api/scans', require('../../routes/scans'));
  app.use('/api/pickup', require('../../routes/pickup-secret'));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  afterAll(async () => cleanup.run());

  const tokenOf = (id, role) => signAuthToken({ id, role }, { method: 'e2e' });
  const snap = async orderId => (await db.query(SNAPSHOT_SQL, [orderId])).rows[0];

  // Fabrique d'état : commande dorée avancée directement à RELAY_AVAILABLE.
  async function relayAvailable(marketCode) {
    const g = await createGoldenJourney(db, { marketCode });
    cleanup.trackSql("UPDATE orders SET status='cancelled', updated_at=NOW() WHERE id=$1", [g.orderId]);
    await advanceGoldenHubInbound(db, g.reference);
    await advanceGoldenCustoms(db, g.reference);
    const st = await advanceGoldenRelayAvailable(db, g.reference);
    expect(st.next).toMatchObject({ key: 'CUSTOMER_HANDOFF' });
    const { rows: [o] } = await db.query('SELECT id,user_id,relais_id,market_id FROM orders WHERE id=$1', [g.orderId]);
    const mkAgent = async (relaisId, label) => {
      const id = uuid();
      await db.query("INSERT INTO users (id,full_name,email,phone,role,relais_id) VALUES ($1,'Agent',$2,$3,'agent_relais',$4)",
        [id, tag(label) + '@komerce.test', '+2699' + String(Date.now()).slice(-6) + Math.floor(Math.random() * 90 + 10), relaisId]);
      cleanup.trackSql('DELETE FROM users WHERE id=$1', [id]);
      return id;
    };
    const foreignMarket = (await db.query("SELECT id FROM markets WHERE code=$1", [marketCode === 'KM' ? 'CM' : 'KM'])).rows[0];
    const mkRelay = async (marketId, label) => {
      const id = uuid();
      await db.query("INSERT INTO relais (id,name,agent_name,phone,address,market_id) VALUES ($1,$2,'Agent','+269000777','Test',$3)", [id, tag(label), marketId]);
      cleanup.trackSql('DELETE FROM relais WHERE id=$1', [id]);
      return id;
    };
    const sameMarketRelay = await mkRelay(o.market_id, 'other-relay');
    const otherMarketRelay = await mkRelay(foreignMarket.id, 'other-market-relay');
    const gen = await generateAndStoreSecret({ orderId: o.id, relaisId: o.relais_id, channel: 'cash_relais' });
    const real = gen.code;
    return {
      order: o, real,
      tokens: {
        agent: tokenOf(await mkAgent(o.relais_id, 'agent'), 'agent_relais'),
        foreign: tokenOf(await mkAgent(sameMarketRelay, 'foreign'), 'agent_relais'),
        foreign_other_market: tokenOf(await mkAgent(otherMarketRelay, 'foreign-market'), 'agent_relais'),
        client: tokenOf(o.user_id, 'client'),
        none: null,
      },
    };
  }

  const codeFor = (kind, real) => ({
    real: { pickup_code: real },
    last4: { pickup_code: real.slice(-4) },
    wrong: { pickup_code: (real[0] === 'A' ? 'B' : 'A') + real.slice(1) },
    none: {},
  })[kind];

  function fire(ctx, cell) {
    const auth = ctx.tokens[cell.actor];
    let req = cell.action === 'read'
      ? request(app).get('/api/pickup/status/' + ctx.order.id)
      : request(app).post('/api/scans/collect').send(codeFor(cell.code, ctx.real));
    if (auth) req = req.set('Authorization', 'Bearer ' + auth);
    return req;
  }

  test.each(CELLS)('$id [$market/$state/$actor/$action] -> $expect.status', async cell => {
    const ctx = await relayAvailable(cell.market);
    const before = await snap(ctx.order.id);
    expect(before).toMatchObject({ status: 'available', collected_scans: 0 });
    const res = await fire(ctx, cell);
    expect(res.status).toBe(cell.expect.status);
    if (cell.expect.code) expect(res.body.code).toBe(cell.expect.code);
    if (cell.expect.pgUnchanged) expect(await snap(ctx.order.id)).toEqual(before);
    // Contrôle positif : l'agent légitime du relais peut lire (200) ; le geste interdit n'a pas consommé le code.
    const ok = await request(app).get('/api/pickup/status/' + ctx.order.id).set('Authorization', 'Bearer ' + ctx.tokens.agent);
    expect(ok.status).toBe(200);
  });
});
