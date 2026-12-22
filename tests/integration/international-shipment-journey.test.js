'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 */

/** G6-E : une expédition internationale dont le dossier douane est retenu ne change pas d'étape (mainlevée requise). */
if (!process.env.DATABASE_URL) {
  describe.skip('JOURNEY CUSTOMS HOLD — REAL_DB — SKIPPED: no DATABASE_URL', () => { it('requires DATABASE_URL', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const journey = require('../../services/international-shipment-journey');
  const ws = require('../../services/shipping-customs-workspace');

  jest.setTimeout(20000);
  const TAG = `e2e_test_jhold_${Date.now().toString(36)}`;
  let market; let userId; let csId; let isRef; let customsRef;

  beforeAll(async () => {
    require('../helpers/e2eDbKit').assertTestDatabase();
    ({ rows: [market] } = await db.query(`SELECT id, code, name, currency, lifecycle_status FROM markets WHERE code='KM'`));
    ({ rows: [{ id: userId }] } = await db.query(`INSERT INTO users (full_name) VALUES ($1) RETURNING id`, [TAG]));
  });
  beforeEach(async () => {
    csId = crypto.randomUUID();
    customsRef = `${TAG}-C-${csId}`;
    await db.query(`INSERT INTO customs_shipments (id, reference, shipment_date, transport_mode, cif_value_kmf, allocation_method, status, market_id)
                    VALUES ($1,$2,CURRENT_DATE,'sea',1000,'by_cif_value','pending',$3)`, [csId, customsRef, market.id]);
    isRef = `${TAG}-I-${csId}`;
    await db.query(`INSERT INTO international_shipments (market_id, reference, created_by, customs_shipment_id, stage, forwarder_name, transport_mode) VALUES ($1,$2,$3,$4,'handed_over','Transitaire test','sea')`, [market.id, isRef, userId, csId]);
  });
  afterEach(async () => {
    const { host } = require('../helpers/e2eDbKit').assertTestDatabase();
    if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
      throw new Error('Nettoyage des preuves immuables réservé à PostgreSQL local');
    }
    await db.withTransaction(async client => {
      await client.query('SET LOCAL session_replication_role = replica');
      await client.query('DELETE FROM international_shipment_events WHERE shipment_id IN (SELECT id FROM international_shipments WHERE reference=$1)', [isRef]);
      await client.query('DELETE FROM international_shipments WHERE reference=$1', [isRef]);
      await client.query('DELETE FROM customs_shipment_holds WHERE shipment_id=$1', [csId]);
      await client.query('DELETE FROM customs_shipments WHERE id=$1', [csId]);
    });
  });
  afterAll(async () => {
    await db.query('DELETE FROM users WHERE id=$1', [userId]).catch(() => {});
    await db.pool.end();
  });

  async function snapshot() {
    const { rows: [state] } = await db.query(`
      SELECT s.stage,s.updated_at,s.departed_at,
        (SELECT count(*)::int FROM international_shipment_events WHERE shipment_id=s.id) AS events
      FROM international_shipments s WHERE s.reference=$1`, [isRef]);
    return state;
  }

  it('G6 N17 — rôle non habilité ou marché étranger : aucune transition ni événement', async () => {
    const { rows: [otherMarket] } = await db.query("SELECT id,code FROM markets WHERE code='CM'");
    const body = { to_stage: 'forwarder_received', proof_ref: 'preuve-n17' };
    const before = await snapshot();
    await expect(journey.transition(market, { id: userId, role: 'agent_hub' }, isRef, body))
      .rejects.toMatchObject({ code: 'JOURNEY_ROLE_FORBIDDEN', status: 403 });
    await expect(journey.transition(otherMarket, { id: userId, role: 'agent_transitaire' }, isRef, body))
      .rejects.toMatchObject({ code: 'JOURNEY_NOT_FOUND', status: 404 });
    expect(await snapshot()).toEqual(before);
  });

  it('G6 N18 — retenue : aucune transition ; mainlevée : la réception transitaire est attestée', async () => {
    await ws.holdCustomsShipment(customsRef, { reason: 'Contrôle douanier' }, market, { id: userId, role: 'admin' });
    const body = { to_stage: 'forwarder_received', proof_ref: 'preuve-n18' };
    const actor = { id: userId, role: 'agent_transitaire' };
    const before = await snapshot();
    expect(before).toMatchObject({ stage: 'handed_over', departed_at: null, events: 0 });
    await expect(journey.transition(market, actor, isRef, body)).rejects.toMatchObject({ code: 'JOURNEY_CUSTOMS_HELD', status: 409 });
    expect(await snapshot()).toEqual(before);

    await ws.releaseCustomsShipment(customsRef, {}, market, { id: userId, role: 'market_operator' });
    await expect(journey.transition(market, actor, isRef, body)).resolves.toMatchObject({
      from_stage: 'handed_over', stage: 'forwarder_received',
    });
    expect(await snapshot()).toMatchObject({ stage: 'forwarder_received', departed_at: null, events: 1 });
  });
}
