'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));

const service = require('../../services/signal-admin-service');

beforeEach(() => jest.clearAllMocks());

test('family mapping is server-owned', () => {
  expect(service.familyForType('parcel_blocked')).toBe('ops');
  expect(service.familyForType('margin_drift')).toBe('eco');
  expect(service.familyForType('supplier_payment_review')).toBe('eco');
  expect(service.familyForType('stock_rupture')).toBe('sourcing');
  expect(service.familyForType('best_seller_local_unavailable')).toBe('sourcing');
  expect(service.familyForType('dispute_sensitive')).toBe('disputes');
  expect(service.familyForType('client_dispute_open')).toBe('disputes');
  expect(service.isAutoResolved('client_dispute_open')).toBe(true);
  expect(service.familyForType('future_signal')).toBe('other');
});

test('listSignals defaults to global NULL scope and parameterizes family/pagination', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 'uuid-1', signal_ref: 'KSG-000001' }] })
    .mockResolvedValueOnce({ rows: [{ count: '1' }] });

  const result = await service.listSignals({ family: 'ops', limit: 9999, offset: 4 });

  expect(result.limit).toBe(200);
  expect(result.offset).toBe(4);
  expect(result.total).toBe(1);
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain("s.status IN ('open','acknowledged')");
  expect(sql).toContain('s.signal_type = ANY($5::text[])');
  expect(sql).toContain('s.market_id IS NOT DISTINCT FROM $6::uuid');
  expect(sql).toContain('LIMIT $7 OFFSET $8');
  expect(params).toEqual([null, null, null, null, service.FAMILY_TYPES.ops, null, 200, 4]);

  const [countSql, countParams] = mockQuery.mock.calls[1];
  expect(countSql).toContain('s.market_id IS NOT DISTINCT FROM $6::uuid');
  expect(countParams).toEqual([null, null, null, null, service.FAMILY_TYPES.ops, null]);
});

test('family other excludes every known type in both scoped list and count',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{count:'0'}]});
  await service.listSignals({family:'other',market_id:'market-cm',offset:100});
  for(const [sql,params] of mockQuery.mock.calls){
    expect(sql).toContain('s.signal_type <> ALL($5::text[])');
    expect(sql).toContain('s.market_id IS NOT DISTINCT FROM $6::uuid');
    expect(params[4]).toEqual(Object.values(service.FAMILY_TYPES).flat());
    expect(params[5]).toBe('market-cm');
  }
});

test('listSignals accepts only a server supplied exact market parameter', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: '0' }] });
  await service.listSignals({ market_id: 'market-cm', severity: 'warning' });
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain('s.market_id IS NOT DISTINCT FROM $6::uuid');
  expect(params[5]).toBe('market-cm');
});

test('listSignals passes arbitrary filter values only as SQL parameters', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: '0' }] });
  const attack = "warning' OR 1=1 --";
  await service.listSignals({ status: 'open', severity: attack, signal_type: 'parcel_blocked', owner_role: 'admin' });
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).not.toContain(attack);
  // severity est désormais une liste (support de plusieurs valeurs, ex.
  // ?severity=critical,urgent) — toujours liée en paramètre PostgreSQL via
  // ANY($2::text[]), jamais concaténée dans le texte SQL. La valeur malveillante
  // finit dans un tableau à un seul élément, jamais interprétée comme SQL.
  expect(params).toEqual(['open', [attack], 'parcel_blocked', 'admin', null, null, 50, 0]);
});

test('acknowledgeByRef is global-only by default', async () => {
  mockQuery.mockResolvedValue({ rows: [{ id: 'uuid-1', signal_ref: 'KSG-000001', status: 'acknowledged' }] });
  const result = await service.acknowledgeByRef('KSG-000001');
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain('WHERE signal_ref = $1');
  expect(sql).toContain('market_id IS NOT DISTINCT FROM $2::uuid');
  expect(sql).toContain("status = 'open'");
  expect(params).toEqual(['KSG-000001', null]);
  expect(sql).toContain('RETURNING id, signal_ref, status, updated_at');
  expect(result.signal_ref).toBe('KSG-000001');
});

test('acknowledgeByRef market scope cannot mutate a global or another market signal', async () => {
  mockQuery.mockResolvedValue({ rows: [{ signal_ref: 'KSG-000010', status: 'acknowledged' }] });
  await service.acknowledgeByRef('KSG-000010', 'market-cm');
  const [, params] = mockQuery.mock.calls[0];
  expect(params).toEqual(['KSG-000010', 'market-cm']);
});

test('snooze defaults to 24h and keeps exact scope', async () => {
  mockQuery.mockResolvedValue({ rows: [{ signal_ref: 'KSG-000002', status: 'snoozed' }] });
  await service.snoozeByRef('KSG-000002', 'invalid', 'market-cg');
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain("status IN ('open','acknowledged')");
  expect(sql).toContain('market_id IS NOT DISTINCT FROM $3::uuid');
  expect(params).toEqual(['KSG-000002', '24', 'market-cg']);
});

test('resolve clears snooze and resolves only the exact market lifecycle', async () => {
  mockQuery.mockResolvedValue({ rows: [{ signal_ref: 'KSG-000003', status: 'resolved' }] });
  await service.resolveByRef('KSG-000003', 'admin-1', 'market-km', undefined, ' Fait ');
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain("status IN ('open','acknowledged','snoozed')");
  expect(sql).toContain('snoozed_until = NULL');
  expect(sql).toContain('market_id IS NOT DISTINCT FROM $3::uuid');
  expect(sql).toContain('signal_type <> ALL($5::text[])');
  expect(sql).toContain("'resolution_note'");
  expect(params).toEqual(['KSG-000003', 'admin-1', 'market-km', 'Fait', service.AUTO_RESOLVED_TYPES]);
});

test('auto-resolved types are never manually resolvable and note is bounded', () => {
  expect(service.isAutoResolved('parcel_blocked')).toBe(true);
  expect(service.isAutoResolved('margin_drift')).toBe(false);
  expect(service.normalizeResolutionNote('ab')).toBeNull();
  expect(service.normalizeResolutionNote('x'.repeat(501))).toBeNull();
  expect(service.normalizeResolutionNote(null)).toBeNull();
});

test('reactivateExpiredSnoozes is scoped too', async () => {
  mockQuery.mockResolvedValue({ rowCount: 2 });
  await expect(service.reactivateExpiredSnoozes('market-cm')).resolves.toBe(2);
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain("status = 'snoozed'");
  expect(sql).toContain('snoozed_until <= NOW()');
  expect(sql).toContain("SET status = 'open'");
  expect(sql).toContain('market_id IS NOT DISTINCT FROM $1::uuid');
  expect(params).toEqual(['market-cm']);
});

test('findActiveByEntity includes market in active fact identity', async () => {
  mockQuery.mockResolvedValue({ rows: [{ id: 'uuid-1', status: 'snoozed' }] });
  await service.findActiveByEntity('parcel_blocked', 'parcel', 'parcel-uuid', 'market-cm');
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain("status IN ('open','acknowledged','snoozed')");
  expect(sql).toContain('market_id IS NOT DISTINCT FROM $4::uuid');
  expect(params).toEqual(['parcel_blocked', 'parcel', 'parcel-uuid', 'market-cm']);
});

test('financial_close_economic_facts_pending est classé dans la famille eco', () => {
  expect(require('../../services/signal-admin-service').familyForType('financial_close_economic_facts_pending')).toBe('eco');
});

describe('signaux de commandes de simulation (RCT1) exclus des lectures Action Center', () => {
  beforeEach(() => { mockQuery.mockReset(); mockQuery.mockResolvedValue({ rows: [{ count: '0' }] }); });

  test('listSignals : liste et total appliquent le prédicat réel/RCT1', async () => {
    await service.listSignals({});
    const sqls = mockQuery.mock.calls.map(c => String(c[0]));
    expect(sqls).toHaveLength(2);
    for (const sql of sqls) expect(sql).toMatch(/simulation_scope IS NOT NULL/);
  });

  test('getStats : sévérité, type et famille appliquent le prédicat réel/RCT1', async () => {
    await service.getStats({});
    const sqls = mockQuery.mock.calls.map(c => String(c[0]));
    expect(sqls).toHaveLength(3);
    for (const sql of sqls) expect(sql).toMatch(/simulation_scope IS NOT NULL/);
  });
});


describe('elapsed snooze: effective lifecycle without read-side writes', () => {
  const market = 'market-cm';
  test.each([undefined, 'open', 'snoozed'])('list and count use the same effective status for filter %s', async status => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: '0' }] });
    await service.listSignals({ status, market_id: market });
    expect(mockQuery.mock.calls).toHaveLength(2);
    for (const [sql, params] of mockQuery.mock.calls) {
      expect(sql.trim()).toMatch(/^SELECT/i);
      expect(sql).toContain("s.snoozed_until <= NOW()");
      expect(sql).toContain("THEN 'open' ELSE s.status END");
      expect(sql).toContain('s.market_id IS NOT DISTINCT FROM $6::uuid');
      expect(params[0]).toBe(status || null);
      expect(params[5]).toBe(market);
    }
  });

  test('elapsed snooze is exposed as open; future snooze remains snoozed', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [
      { signal_ref: 'KSG-000001', status: 'snoozed', snoozed_until: 'past', snooze_elapsed: true },
      { signal_ref: 'KSG-000002', status: 'snoozed', snoozed_until: 'future', snooze_elapsed: false },
    ] }).mockResolvedValueOnce({ rows: [{ count: '2' }] });
    const result = await service.listSignals({ market_id: market });
    expect(result.signals).toEqual([
      { signal_ref: 'KSG-000001', status: 'open', snoozed_until: null },
      { signal_ref: 'KSG-000002', status: 'snoozed', snoozed_until: 'future' },
    ]);
  });

  test('all three stats use effective active state and only SELECT', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await service.getStats({ market_id: market });
    expect(mockQuery.mock.calls).toHaveLength(3);
    for (const [sql, params] of mockQuery.mock.calls) {
      expect(sql.trim()).toMatch(/^SELECT/i);
      expect(sql).toContain("s.snoozed_until <= NOW()");
      expect(sql).toContain("s.status IN ('open','acknowledged')");
      expect(params[params.length - 1]).toBe(market);
    }
  });

  test.each(['acknowledgeById','acknowledgeByRef','snoozeById','snoozeByRef'])('%s can transition an elapsed snooze only within its exact market', async method => {
    mockQuery.mockResolvedValue({ rows: [] });
    const args = method.startsWith('snooze') ? ['ref', 24, market] : ['ref', market];
    await service[method](...args);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("status = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= NOW()");
    expect(sql).toContain('market_id IS NOT DISTINCT FROM');
    expect(params[params.length - 1]).toBe(market);
    if (method.startsWith('acknowledge')) expect(sql).toContain('snoozed_until = NULL');
  });
});
