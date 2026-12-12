'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 */

/** G6-E : une expédition internationale dont le dossier douane est retenu ne change pas d'étape (mainlevée requise). */
if (!process.env.DATABASE_URL) {
  describe.skip('G6 transport — REAL_DB — SKIPPED: no DATABASE_URL', () => { it('requires DATABASE_URL', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const journey = require('../../services/international-shipment-journey');
  const ws = require('../../services/shipping-customs-workspace');

  jest.setTimeout(20000);
  const TAG = `e2e_test_jhold_${Date.now().toString(36)}`;
  let market; let userId; let csId; let isRef; let customsRef;
  let hubId, transitId, app;
  const request = require('supertest');
  const { makeApp, bearer } = require('../helpers/marketDelegationE2EKit');

  beforeAll(async () => {
    require('../helpers/e2eDbKit').assertTestDatabase();
    ({ rows: [{ id: userId }] } = await db.query(`INSERT INTO users (full_name) VALUES ($1) RETURNING id`, [TAG]));
    for (const role of ['agent_hub','agent_transitaire']) {
      const id=crypto.randomUUID();
      await db.query('INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,$5)',[id,TAG+'-'+role,id+'@komerce.test','+2693'+String(crypto.randomInt(1000000,9999999)),role]);
      if(role==='agent_hub')hubId=id;else transitId=id;
    }
    app=makeApp([{mount:'/api/admin/workspaces/shipping-customs',modulePath:'../../routes/admin-shipping-customs-workspace'}]);
  });
  async function seed(marketCode) {
    csId=null; isRef=null;
    ({ rows: [market] } = await db.query('SELECT id, code, name, currency, lifecycle_status FROM markets WHERE code=$1',[marketCode]));
    if(!market)throw Error('G6_FIXTURE_MARKET_MISSING_'+marketCode);
    csId = crypto.randomUUID();
    customsRef = `${TAG}-C-${csId}`;
    await db.query(`INSERT INTO customs_shipments (id, reference, shipment_date, transport_mode, cif_value_kmf, allocation_method, status, market_id)
                    VALUES ($1,$2,CURRENT_DATE,'sea',1000,'by_cif_value','pending',$3)`, [csId, customsRef, market.id]);
    isRef = `${TAG}-I-${csId}`;
    await db.query(`INSERT INTO international_shipments (market_id, reference, created_by, customs_shipment_id, stage, forwarder_name, transport_mode) VALUES ($1,$2,$3,$4,'handed_over','Transitaire test','sea')`, [market.id, isRef, userId, csId]);
  }
  afterEach(async () => {
    if(!csId)return;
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
    await db.query('DELETE FROM market_delegation_audit WHERE actor_user_id=ANY($1::uuid[])',[[hubId,transitId]]);
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [[userId,hubId,transitId]]);
    await db.pool.end();
  });

  async function snapshot() {
    const { rows: [state] } = await db.query(`
      SELECT s.stage,s.updated_at,s.departed_at,
        (SELECT count(*)::int FROM international_shipment_events WHERE shipment_id=s.id) AS events
      FROM international_shipments s WHERE s.reference=$1`, [isRef]);
    return state;
  }


  const endpoint=(marketCode,tail='transition')=>'/api/admin/workspaces/shipping-customs/market/'+marketCode+'/international/'+isRef+'/'+tail;
  const post=(marketCode,actor,body,tail)=>request(app).post(endpoint(marketCode,tail)).set('Authorization',bearer(actor.id,actor.role)).send(body);
  const transitaire=()=>({id:transitId,role:'agent_transitaire'});
  it.each(['KM','CM','CG'])('G6 N17 %s — HTTP : Hub refuse réception transitaire et autre marché ne révèle pas le dossier',async(code)=>{
    await seed(code);
    const before=await snapshot(), body={to_stage:'forwarder_received',proof_ref:'N17-HTTP'};
    const roleDenied=await post(code,{id:hubId,role:'agent_hub'},body);
    expect(roleDenied.status).toBe(403);
    expect(roleDenied.body.code).toBe('JOURNEY_ROLE_FORBIDDEN');
    expect(await snapshot()).toEqual(before);
    const foreign=await post(['KM','CM','CG'].find(x=>x!==code),transitaire(),body);
    expect([403,404]).toContain(foreign.status);
    expect(await snapshot()).toEqual(before);
    const accepted=await post(code,transitaire(),body);
    expect(accepted.status).toBe(200);
    expect(await snapshot()).toMatchObject({stage:'forwarder_received',departed_at:null,events:1});
  });

  it.each(['KM','CM','CG'])('G6 N18 %s — retenue avant transit : pas de départ, puis départ traçable après mainlevée et suivi',async(code)=>{
    await seed(code);
    const actor=transitaire();
    const receive=await post(code,actor,{to_stage:'forwarder_received',proof_ref:'N18-RECEPTION'});
    expect(receive.status).toBe(200);
    const tracking=await post(code,actor,{tracking_reference:'TRACK-'+csId,proof_ref:'N18-SUIVI'},'tracking');
    expect(tracking.status).toBe(200);
    await ws.holdCustomsShipment(customsRef,{reason:'Contrôle douanier N18'},market,{id:userId,role:'admin'});
    const before=await snapshot();
    expect(before).toMatchObject({stage:'forwarder_received',departed_at:null});
    const body={to_stage:'in_transit',proof_ref:'N18-DEPART',container_sealed:true};
    const denied=await post(code,actor,body);
    expect(denied.status).toBe(409);
    expect(denied.body.code).toBe('JOURNEY_CUSTOMS_HELD');
    expect(await snapshot()).toEqual(before);
    await ws.releaseCustomsShipment(customsRef,{},market,{id:userId,role:'market_operator'});
    const accepted=await post(code,actor,body);
    expect(accepted.status).toBe(200);
    const after=await snapshot();
    expect(after.stage).toBe('in_transit');
    expect(after.departed_at).toBeInstanceOf(Date);
    expect(after.events).toBe(before.events+1);
    const {rows}=await db.query("SELECT e.proof_ref,e.actor_id FROM international_shipment_events e JOIN international_shipments s ON s.id=e.shipment_id WHERE s.reference=$1 AND e.to_stage='in_transit'",[isRef]);
    expect(rows).toEqual([{proof_ref:'N18-DEPART',actor_id:transitId}]);
  });
}
