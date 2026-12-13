/**
 * @komerce-arch
 * @role          unit-order-delivery-wave
 * @domain        orders
 * @layer         test
 * @criticality   critical
 * @inputs        mock transactional pg executor
 * @outputs       deterministic assertions on reference/wave invariants
 * @depends       services/order-delivery-wave-service.js
 * @db-read       none
 * @db-write      none
 * @db-txn        mock
 * @impact-areas  orders, checkout, pickup, logistics
 * @version       2026-11
 */
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

jest.mock('../../services/relais-mutation-service', () => ({
  ensureRelaisShortCode: jest.fn().mockResolvedValue('YA01'),
}));
const waves = require('../../services/order-delivery-wave-service');
const { ensureRelaisShortCode } = require('../../services/relais-mutation-service');

describe('order delivery waves — référence commerciale unique', () => {
  beforeEach(() => jest.clearAllMocks());

  test('nomenclature exacte, groupe B7Q + ordre 01, sans deuxième référence', () => {
    for (let n = 0; n < 100; n++) {
      const c = waves.randomClientCode('B');
      expect(c).toMatch(/^B[A-HJ-NP-Z2-9]{2}$/);
      expect(waves.buildReference({
        marketCode: 'CM', relayCode: 'YA01', clientCode: c, orderNumber: 1,
      })).toMatch(/^CM-YA01-B[A-HJ-NP-Z2-9]{2}01$/);
    }
    expect(waves.buildReference({ marketCode: 'CM', relayCode: 'YA01',
      clientCode: 'B7Q', orderNumber: 1 })).toBe('CM-YA01-B7Q01');
    expect(waves.buildReference({ marketCode: 'CM', relayCode: 'YA01',
      clientCode: 'B7Q', orderNumber: 99 })).toBe('CM-YA01-B7Q99');
    expect(() => waves.buildReference({ marketCode: 'CM', relayCode: 'YA01',
      clientCode: 'B7Q', orderNumber: 100 })).toThrow('ORDER_WAVE_REFERENCE_PART_INVALID');
  });

  test('rotation A-Z, puis A, mais répartition par quantités actives', () => {
    expect(waves.chooseLetter([])).toBe('A');
    expect(waves.chooseLetter([{ letter: 'A', units: 3, allocations: 1 }])).toBe('B');
    expect(waves.chooseLetter([
      { letter: 'A', units: 3, allocations: 1 },
      { letter: 'B', units: 9, allocations: 1 },
    ])).toBe('C');
    expect(waves.chooseLetter('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter, i) => ({
      letter, units: i === 2 ? 0 : 20, allocations: 1,
    })))).toBe('C');
    expect(waves.chooseLetter('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => ({
      letter, units: 0, allocations: 1,
    })))).toBe('A');
  });

  test('staging flag explicite ; activation production refusée', () => {
    expect(waves.wavesEnabled({ KOMERCE_ENV: 'staging' })).toBe(false);
    expect(waves.wavesEnabled({ KOMERCE_ENV: 'staging', KOMERCE_ORDER_WAVES_ENABLED: '1' })).toBe(true);
    expect(() => waves.wavesEnabled({ KOMERCE_ENV: 'production', KOMERCE_ORDER_WAVES_ENABLED: '1' }))
      .toThrow('ORDER_WAVES_STAGING_ONLY');
  });

  function fakeClient() {
    const activeByRecipient = new Map();
    const counters = new Map();
    const allocations = [];
    const query = jest.fn(async (sql, params = []) => {
      if (sql.includes('SELECT id FROM relais WHERE')) return { rows: [{ id: 'r1' }] };
      if (sql.includes('SELECT id FROM recipients WHERE')) return { rows: [{ id: params[0] }] };
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('FROM order_delivery_waves') && sql.includes('FOR UPDATE')) {
        return { rows: activeByRecipient.has(params[0]) ? [activeByRecipient.get(params[0])] : [] };
      }
      if (sql.includes('sum(CASE WHEN closed_at')) {
        return { rows: allocations.length ? [{ letter: 'A', units: 5, allocations: 1 }] : [] };
      }
      if (sql.includes('INSERT INTO order_delivery_waves')) {
        const rec = { id: 'wave-' + params[0], client_code: params[3],
          opened_at: new Date().toISOString(), next_order_number: 1 };
        activeByRecipient.set(params[0], rec);
        allocations.push(rec);
        counters.set(rec.id, 1);
        return { rows: [rec] };
      }
      if (sql.includes('UPDATE order_delivery_waves') && sql.includes('next_order_number=')) {
        const n = counters.get(params[0]);
        if (n !== params[2]) return { rows: [] };
        counters.set(params[0], n + 1);
        const wave = [...activeByRecipient.values()].find(r => r.id === params[0]);
        wave.next_order_number = n + 1;
        return { rows: [{ id: params[0] }] };
      }
      throw new Error('Unexpected query: ' + sql);
    });
    return { client: { query }, activeByRecipient, counters };
  }

  test('une vague regroupe les commandes 01 puis 02 et compte les articles attendus', async () => {
    const { client, counters } = fakeClient();
    const p = { userId: 'u1', recipientId: 'r1', marketId: 'm1', relaisId: 'r1', marketCode: 'CM' };
    const a = await waves.reserveWaveReference(client, { ...p, expectedUnits: 3 });
    const b = await waves.reserveWaveReference(client, { ...p, expectedUnits: 2 });
    expect(a.waveId).toBe(b.waveId);
    expect(a.clientCode).toBe(b.clientCode);
    expect(a.reference).toMatch(/^CM-YA01-A[A-HJ-NP-Z2-9]{2}01$/);
    expect(b.reference).toBe(a.reference.slice(0, -2) + '02');
    expect(counters.get(a.waveId)).toBe(3);
    expect(client.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO order_delivery_waves'))).toHaveLength(1);
    expect(client.query.mock.calls.filter(([sql]) => sql.includes('planned_units=planned_units+$2'))
      .map(([, params]) => params[1])).toEqual([3, 2]);
    expect(ensureRelaisShortCode).toHaveBeenCalledTimes(2);
  });

  test('destinataires distincts au même relais : groupe distinct, même acheteur possible', async () => {
    const { client } = fakeClient();
    const base = { userId: 'buyer1', marketId: 'm1', relaisId: 'r1', marketCode: 'CM' };
    const a = await waves.reserveWaveReference(client, { ...base, recipientId: 'recipient1' });
    const b = await waves.reserveWaveReference(client, { ...base, recipientId: 'recipient2' });
    expect(a.waveId).not.toBe(b.waveId);
    expect(a.clientCode[0]).toBe('A');
    expect(b.clientCode[0]).toBe('B');
  });

  test('refus destinataire étranger avant réservation', async () => {
    const client = { query: jest.fn(async sql => {
      if (sql.includes('SELECT id FROM relais WHERE')) return { rows: [{ id: 'r1' }] };
      if (sql.includes('SELECT id FROM recipients WHERE')) return { rows: [] };
      throw new Error('unexpected SQL: ' + sql);
    }) };
    await expect(waves.reserveWaveReference(client, {
      userId: 'u1', recipientId: 'foreign', marketId: 'm1', relaisId: 'r1', marketCode: 'CM',
    })).rejects.toThrow('ORDER_WAVE_RECIPIENT_NOT_VERIFIED');
  });

  test('vague fermée seulement quand plus rien n’est à remettre (D1), même transaction', async () => {
    const before = process.env.KOMERCE_ENV;
    const flag = process.env.KOMERCE_ORDER_WAVES_ENABLED;
    try {
      process.env.KOMERCE_ENV = 'staging';
      process.env.KOMERCE_ORDER_WAVES_ENABLED = '1';
      const query = jest.fn().mockResolvedValue({ rows: [{ id: 'wave1' }] });
      await expect(waves.closeWaveWhenFullyHandedOff({ query }, 'order1')).resolves.toBe(true);
      expect(query.mock.calls[0][0]).toContain("close_reason='ALL_HANDED_OFF'");
      expect(query.mock.calls[0][0]).toContain("o2.status NOT IN ('collected','cancelled','refunded')");
    } finally {
      if (before == null) delete process.env.KOMERCE_ENV; else process.env.KOMERCE_ENV = before;
      if (flag == null) delete process.env.KOMERCE_ORDER_WAVES_ENABLED; else process.env.KOMERCE_ORDER_WAVES_ENABLED = flag;
    }
  });
});


describe('isolated local structured reference opt-in', () => {
  const local = {
    NODE_ENV: 'test', KOMERCE_ENV: 'test',
    KOMERCE_ORDER_WAVES_ENABLED: '1', KOMERCE_LOCAL_ORDER_WAVES_ENABLED: '1',
    KOMERCE_DISABLE_CRONS: 'true', KOMERCE_SKIP_STARTUP_MIGRATIONS: 'true',
    KOMERCE_SKIP_BOOT_ENSURE: 'true',
    DATABASE_URL: 'postgresql://test@127.0.0.1:5433/komerce_example_test',
    FRONTEND_URL: 'http://127.0.0.1:3917',
  };
  const buyerId = '00000000-0000-4000-8000-000000000001';
  const params = {
    userId: buyerId, recipientId: 'recipient1', marketId: 'market1', relaisId: 'relay1',
    marketCode: 'KM',
  };
  let saved;
  beforeEach(() => { saved = process.env; process.env = { ...local }; });
  afterEach(() => { process.env = saved; });
  test('local opt-in requires both switches and the dedicated target', () => {
    expect(waves.wavesEnabled(local)).toBe(true);
    expect(waves.localWaveTarget(local)).toEqual({ databaseName: 'komerce_example_test', port: 5433 });
    expect(waves.wavesEnabled({ ...local, KOMERCE_ORDER_WAVES_ENABLED: '0' })).toBe(false);
    expect(waves.wavesEnabled({ ...local, KOMERCE_ENV: 'staging' })).toBe(true);
  });
  test.each([
    { KOMERCE_LOCAL_ORDER_WAVES_ENABLED: '0' },
    { NODE_ENV: 'production' },
    { KOMERCE_ENV: 'production' },
    { KOMERCE_ENV: '' },
    { KOMERCE_DISABLE_CRONS: 'false' },
    { KOMERCE_SKIP_STARTUP_MIGRATIONS: 'false' },
    { KOMERCE_SKIP_BOOT_ENSURE: 'false' },
    { RAILWAY_PROJECT_ID: 'cloud' },
    { RAILWAY_ENVIRONMENT_NAME: 'production' },
    { DATABASE_URL: 'postgresql://test@db.example.org:5433/komerce_example_test' },
    { DATABASE_URL: 'postgresql://test@127.0.0.1:5433/komerce_production' },
    { DATABASE_URL: 'postgresql://test@127.0.0.1/komerce_example_test' },
    { DATABASE_URL: 'postgresql://test@127.0.0.1:5433/komerce_example_test?host=remote' },
    { FRONTEND_URL: 'https://store.example.org' },
    { FRONTEND_URL: 'http://0.0.0.0:3917' },
    { FRONTEND_URL: 'http://127.0.0.1' },
    { FRONTEND_URL: 'http://127.0.0.1:3917/other' },
  ])('refuses local replay when isolation differs: %j', change => {
    const env = { ...local, ...change };
    expect(waves.localWaveTarget(env)).toBeNull();
    expect(() => waves.wavesEnabled(env)).toThrow('ORDER_WAVES_STAGING_ONLY');
  });
  test.each([
    [{ target_ok: false, marked_buyer: true }, 'ORDER_WAVES_LOCAL_DB_MISMATCH'],
    [{ target_ok: true, marked_buyer: false }, 'ORDER_WAVES_LOCAL_TEST_BUYER_REQUIRED'],
    [undefined, 'ORDER_WAVES_LOCAL_DB_MISMATCH'],
  ])('actual DB and test buyer must be proven before any reservation', async (row, error) => {
    const client = { query: jest.fn().mockResolvedValue({ rows: row ? [row] : [] }) };
    await expect(waves.reserveWaveReference(client, params)).rejects.toThrow(error);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls[0][0]).toContain("inet_server_addr()='127.0.0.1'::inet");
    expect(client.query.mock.calls[0][0]).toContain('e2e_test_accounts');
    expect(client.query.mock.calls[0][1]).toEqual(['komerce_example_test', 5433, buyerId]);
  });
  test('verified local test buyer uses the canonical reference allocator, not a second generator', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({ rows: [{ target_ok: true, marked_buyer: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'relay1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'recipient1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'wave1', client_code: 'B7Q', next_order_number: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'wave1' }] });
    await expect(waves.reserveWaveReference({ query }, params)).resolves.toMatchObject({
      reference: 'KM-YA01-B7Q01', waveId: 'wave1', orderNumber: 1,
    });
    expect(query.mock.calls[0][0]).toContain('current_database()');
    expect(query.mock.calls[6][0]).toContain('INSERT INTO order_delivery_waves');
    expect(query.mock.calls[7][0]).toContain('planned_units=planned_units+$2');
  });
  test('pickup closes only a wave belonging to a marked local buyer', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({ rows: [{ target_ok: true, marked_buyer: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'wave1' }] });
    await expect(waves.closeWaveWhenFullyHandedOff({ query }, 'order1')).resolves.toBe(true);
    expect(query.mock.calls[0][1]).toEqual(['komerce_example_test', 5433, null]);
    expect(query.mock.calls[1][0]).toContain('e.user_id=o.user_id');
    expect(query.mock.calls[1][0]).toContain("o2.status NOT IN ('collected','cancelled','refunded')");
    const invalid = jest.fn().mockResolvedValue({ rows: [{ target_ok: false, marked_buyer: true }] });
    await expect(waves.closeWaveWhenFullyHandedOff({ query: invalid }, 'order1')).rejects.toThrow('ORDER_WAVES_LOCAL_DB_MISMATCH');
    expect(invalid).toHaveBeenCalledTimes(1);
  });
});

test('V2 uses an existing verified recipient wave but reserves an independent commercial root',async()=>{
  const saved=process.env;process.env={...saved,KOMERCE_ENV:'staging',KOMERCE_ORDER_WAVES_ENABLED:'1',KOMERCE_ORDER_REFERENCE_V2_ENABLED:'1'};
  try{
    const query=jest.fn(async sql=>{
      if(sql.includes('SELECT id FROM relais')||sql.includes('SELECT id FROM recipients'))return {rows:[{id:'ok'}]};
      if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};
      if(sql.includes('FROM order_delivery_waves')&&sql.includes('FOR UPDATE'))return {rows:[{id:'wave',client_code:'B:'+'a'.repeat(32)}]};
      if(sql.includes('SELECT letter, next_index, code_offset FROM order_reference_v2_cursors'))return {rows:[]};
      if(sql.includes('INSERT INTO order_reference_v2_cursors'))return {rows:[{slot:3,code_offset:0}]};
      if(sql.includes('UPDATE order_delivery_waves'))return {rows:[{id:'wave'}]};
      throw Error(sql);
    });
    const p={userId:'u',recipientId:'r',marketId:'m',relaisId:'r',marketCode:'CM',expectedUnits:2};
    await expect(waves.reserveWaveReference({query},p)).resolves.toMatchObject({reference:'CM-YA01-BA87X00',version:2,waveId:'wave',letter:'B'});
    expect(query.mock.calls.some(([sql])=>sql.includes('INSERT INTO order_delivery_waves'))).toBe(false);
    query.mockClear();
    await expect(waves.reserveWaveReference({query},{...p,expectedUnits:100})).rejects.toThrow('ORDER_REFERENCE_V2_MAX_99_UNITS');
    expect(query).not.toHaveBeenCalled();
  }finally{process.env=saved;}
});
