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
    ({ rows: [{ id: userId }] } = await db.query(`INSERT INTO users (full_name) VALUES ($1) RETURNING id`, [TAG]));
  });
  // Test fixtures start at the actual transport boundary. No checkout or prior journey is replayed.
  async function prepare(marketCode) {
    ({ rows: [market] } = await db.query('SELECT id, code, name, currency, lifecycle_status FROM markets WHERE code=$1',[marketCode]));
    expect(market?.code).toBe(marketCode);
    csId = crypto.randomUUID();
    customsRef = `${TAG}-C-${csId}`;
    await db.query(`INSERT INTO customs_shipments (id, reference, shipment_date, transport_mode, cif_value_kmf, allocation_method, status, market_id)
                    VALUES ($1,$2,CURRENT_DATE,'sea',1000,'by_cif_value','pending',$3)`, [csId, customsRef, market.id]);
    isRef = `${TAG}-I-${csId}`;
    await db.query(`INSERT INTO international_shipments (market_id, reference, created_by, customs_shipment_id, stage, forwarder_name, transport_mode) VALUES ($1,$2,$3,$4,'handed_over','Transitaire test','sea')`, [market.id, isRef, userId, csId]);
  }
  afterEach(async () => {
    if (!csId) return;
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
    csId=null; isRef=null;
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

  const MARKETS=['KM','CM','CG'];
  it.each(MARKETS)('G6 N17 — %s : rôle non habilité ou marché étranger, état inchangé', async marketCode => {
    await prepare(marketCode);
    const { rows: otherMarkets } = await db.query("SELECT id,code FROM markets WHERE code=ANY($1::text[]) AND code<>$2 ORDER BY code",[MARKETS,marketCode]);
    expect(otherMarkets).toHaveLength(2);
    const body = { to_stage: 'forwarder_received', proof_ref: 'preuve-n17' };
    const before = await snapshot();
    const refused=[
      ...['agent_hub','agent_relais','client','market_operator'].map(role=>({scope:market,role,status:403,code:'JOURNEY_ROLE_FORBIDDEN'})),
      ...otherMarkets.map(scope=>({scope,role:'agent_transitaire',status:404,code:'JOURNEY_NOT_FOUND'})),
    ];
    for(const {scope,role,status,code} of refused){
      await expect(journey.transition(scope,{id:userId,role},isRef,body)).rejects.toMatchObject({status,code});
      expect(await snapshot()).toEqual(before);
    }
    await expect(journey.transition(market,{id:userId,role:'agent_transitaire'},isRef,body)).resolves.toMatchObject({stage:'forwarder_received'});
    expect(await snapshot()).toMatchObject({stage:'forwarder_received',events:1});
    const {rows:events}=await db.query("SELECT e.event_type,e.actor_id,e.proof_ref,e.from_stage,e.to_stage FROM international_shipment_events e JOIN international_shipments s ON s.id=e.shipment_id WHERE s.reference=$1",[isRef]);
    expect(events).toEqual([{event_type:'stage_changed',actor_id:userId,proof_ref:body.proof_ref,from_stage:'handed_over',to_stage:'forwarder_received'}]);
  });

  it.each(MARKETS)('G6 N18 — %s : retenue, mainlevée et départ avec suivi', async marketCode => {
    await prepare(marketCode);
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
    const departure={to_stage:'in_transit',proof_ref:'preuve-n18-depart'};
    const received=await snapshot();
    await expect(journey.transition(market,actor,isRef,departure)).rejects.toMatchObject({status:409,code:'JOURNEY_TRACKING_REQUIRED'});
    expect(await snapshot()).toEqual(received);
    await journey.updateTracking(market,actor,isRef,{tracking_reference:'TRACK-'+csId,proof_ref:'preuve-n18-suivi'});
    await ws.holdCustomsShipment(customsRef,{reason:'Contrôle avant départ'},market,{id:userId,role:'admin'});
    const held=await snapshot();
    await expect(journey.transition(market,actor,isRef,departure)).rejects.toMatchObject({status:409,code:'JOURNEY_CUSTOMS_HELD'});
    expect(await snapshot()).toEqual(held);
    await ws.releaseCustomsShipment(customsRef,{},market,{id:userId,role:'market_operator'});
    await expect(journey.transition(market,actor,isRef,departure)).resolves.toMatchObject({from_stage:'forwarder_received',stage:'in_transit'});
    const after=await snapshot();
    expect(after).toMatchObject({stage:'in_transit',events:3});
    expect(after.departed_at).toBeTruthy();
    await expect(journey.transition(market,actor,isRef,departure)).rejects.toMatchObject({status:409,code:'JOURNEY_STAGE_ORDER'});
    expect(await snapshot()).toEqual(after);
  });
}
