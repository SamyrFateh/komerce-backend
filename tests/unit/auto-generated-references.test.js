'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * Références générées par le serveur : dossier international Hub et dossier de douane.
 * Absente -> générée (format + réponse) ; fournie -> inchangée ; collision -> nouvelle tentative bornée.
 */
jest.mock('../../db', () => ({ query: jest.fn(), withTransaction: jest.fn() }));
jest.mock('../../services/market-operation-guard', () => ({ assertMarketOperationAllowed: jest.fn().mockResolvedValue() }));
jest.mock('../../services/cost-allocation', () => ({ allocateShipmentRealCosts: jest.fn() }));
jest.mock('../../services/documents/customs-invoice', () => ({ issue: jest.fn(), issueForShipment: jest.fn() }));
const { generateCustomsRef } = require('../../utils/reference');
const journey = require('../../services/international-shipment-journey');
const { createShipment } = require('../../services/customs-shipment-service');

const market = { id: '11111111-1111-1111-1111-111111111111', code: 'KM' };
const hub = { id: 'actor-hub', role: 'agent_hub' };
const dup = () => Object.assign(new Error('duplicate key'), { code: '23505' });

describe('generateCustomsRef', () => {
  test('format CUS-YYYYMMDD-XXXXXX, valeurs distinctes', () => {
    const refs = new Set(Array.from({ length: 50 }, generateCustomsRef));
    expect(refs.size).toBe(50);
    for (const r of refs) expect(r).toMatch(/^CUS-\d{8}-[A-HJ-NP-Z2-9]{6}$/);
  });
});

function journeyDb({ collisions = 0 } = {}) {
  const log = [];
  let left = collisions, seq = 0;
  const client = { query: jest.fn(async (sql, params) => {
    const q = String(sql); log.push({ q, params });
    if (q.includes("nextval('shipment_ref_seq')")) return { rows: [{ seq: ++seq }] };
    if (q.startsWith('INSERT INTO international_shipments')) {
      if (left-- > 0) throw dup();
      return { rows: [{ reference: params[1] }] };
    }
    return { rows: [] };
  }) };
  return { db: { withTransaction: fn => fn(client) }, client, log };
}
const inserted = log => log.filter(l => l.q.startsWith('INSERT INTO international_shipments'));

describe('journey.open', () => {
  test('sans référence : EXP-AAAA-NNNN généré et renvoyé', async () => {
    const x = journeyDb();
    const res = await journey.open(market, hub, { hub_unit_ids: [] }, x.db);
    expect(res.reference).toMatch(/^EXP-\d{4}-0001$/);
    expect(inserted(x.log)[0].params[1]).toBe(res.reference);
  });
  test('référence vide traitée comme absente', async () => {
    const x = journeyDb();
    const res = await journey.open(market, hub, { reference: '  ', hub_unit_ids: [] }, x.db);
    expect(res.reference).toMatch(/^EXP-/);
  });
  test('référence fournie : inchangée, aucune génération', async () => {
    const x = journeyDb();
    const res = await journey.open(market, hub, { reference: 'KM-DRAFT-9', hub_unit_ids: [] }, x.db);
    expect(res.reference).toBe('KM-DRAFT-9');
    expect(x.log.some(l => l.q.includes('shipment_ref_seq'))).toBe(false);
  });
  test('référence fournie invalide : toujours refusée', async () => {
    await expect(journey.open(market, hub, { reference: 'a b' }, journeyDb().db)).rejects.toMatchObject({ code: 'JOURNEY_INVALID_reference' });
  });
  test('collision : nouvelle référence, savepoint, puis succès', async () => {
    const x = journeyDb({ collisions: 2 });
    const res = await journey.open(market, hub, { hub_unit_ids: [] }, x.db);
    expect(res.reference).toMatch(/^EXP-\d{4}-0003$/);
    expect(inserted(x.log)).toHaveLength(3);
    expect(x.log.filter(l => l.q === 'ROLLBACK TO SAVEPOINT journey_ref')).toHaveLength(2);
  });
  test('collisions persistantes : abandon borné', async () => {
    const x = journeyDb({ collisions: 99 });
    await expect(journey.open(market, hub, { hub_unit_ids: [] }, x.db)).rejects.toMatchObject({ code: '23505' });
    expect(inserted(x.log)).toHaveLength(5);
  });
});

function customsDb({ collisions = 0 } = {}) {
  const log = [];
  let left = collisions;
  const client = { query: jest.fn(async (sql, params) => {
    const q = String(sql).trim(); log.push({ q, params });
    if (q.startsWith('INSERT INTO customs_shipments')) {
      if (left-- > 0) throw dup();
      return { rows: [{ id: 's1', reference: params[0], status: 'pending' }] };
    }
    if (q.startsWith('SELECT * FROM customs_shipments')) return { rows: [{ id: 's1', reference: log.filter(l => l.q.startsWith('INSERT'))[0].params[0], status: 'pending' }] };
    return { rows: [] };
  }), release: jest.fn() };
  return { db: { pool: { connect: jest.fn().mockResolvedValue(client) } }, log };
}
const body = { shipment_date: '2026-12-09', cif_value_kmf: 1000 };
const customsInserts = log => log.filter(l => l.q.startsWith('INSERT INTO customs_shipments'));

describe('customs createShipment', () => {
  test('sans référence : CUS-… généré et renvoyé', async () => {
    const x = customsDb();
    const out = await createShipment(x.db, body, 'u1');
    expect(out.shipment.reference).toMatch(/^CUS-\d{8}-[A-Z2-9]{6}$/);
  });
  test('référence fournie : inchangée', async () => {
    const x = customsDb();
    const out = await createShipment(x.db, { ...body, reference: 'ENV-001' }, 'u1');
    expect(out.shipment.reference).toBe('ENV-001');
    expect(customsInserts(x.log)).toHaveLength(1);
  });
  test('collision : nouvelle tentative isolée par savepoint', async () => {
    const x = customsDb({ collisions: 2 });
    await createShipment(x.db, body, 'u1');
    expect(customsInserts(x.log)).toHaveLength(3);
    expect(new Set(customsInserts(x.log).map(l => l.params[0])).size).toBe(3);
    expect(x.log.some(l => l.q === 'ROLLBACK')).toBe(false);
  });
  test('collisions persistantes : abandon borné + ROLLBACK', async () => {
    const x = customsDb({ collisions: 99 });
    await expect(createShipment(x.db, body, 'u1')).rejects.toMatchObject({ code: '23505' });
    expect(customsInserts(x.log)).toHaveLength(5);
    expect(x.log.some(l => l.q === 'ROLLBACK')).toBe(true);
  });
});
