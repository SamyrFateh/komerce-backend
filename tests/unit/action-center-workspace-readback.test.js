/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));
jest.mock('../../services/signal-service', () => ({ generateSignals: jest.fn() }));

const workspace = require('../../services/action-center-workspace');
const adapter = require('../../scripts/v43-front/action-adapter');
const market = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', code: 'KM' };
const session = { role: 'market_operator', destinations: ['action'], markets: [
  { market_code: 'KM', capabilities: ['dashboard.market.read'] },
] };
const ref = 'KSG-000003';
const actor = 'acteur-1';
const version = new Date().toISOString();
const deadline = new Date(Date.now()+3600000).toISOString();

beforeEach(() => mockQuery.mockReset());

test.each(['resolved', 'snoozed', 'acknowledged'])('relit %s via le workspace et le vrai lecteur SQL', async expected => {
  mockQuery.mockImplementation(async (sql, params) => {
    if (!sql.includes('s.status')) return { rows: [] };
    if (sql.includes('SELECT s.*') || sql.includes('COUNT(*)') && params?.length === 6) {
      expect(params[0]).toBe(expected);
      expect(params[5]).toBe(market.id);
      if (!sql.includes('SELECT s.*')) return { rows: [{ count: '2' }] };
      expect(sql).toContain('s.market_id IS NOT DISTINCT FROM $6::uuid');
      const offset = params[7];
      return { rows: [{ signal_ref: offset ? ref : 'KSG-000001', status: expected, snooze_elapsed: false, updated_at: version,
        snoozed_until: expected === 'snoozed' ? deadline : null }] };
    }
    return { rows: [] };
  });
  const read = async url => {
    if (url === '/api/auth/me') return {id:actor,role:session.role};
    if (url.includes('/session/')) return session;
    const filters = Object.fromEntries(new URL(url, 'https://komerce.test').searchParams);
    return workspace.buildMarketWorkspace(market, filters);
  };
  await expect(adapter.verifySignal(read, { market: market.code, role: session.role, actor, receiptVersion:version, ref, expected,
    snoozedUntil: expected === 'snoozed' ? deadline : undefined })).resolves.toBe('confirmed');
  expect(mockQuery.mock.calls.filter(([sql]) => sql.includes('SELECT s.*')).map(([, args]) => args[7])).toEqual([0, 1]);
  expect(mockQuery.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
});

test('refuse un filtre tableau avant toute requête', async () => {
  await expect(workspace.buildMarketWorkspace(market, { status: ['resolved'] })).rejects.toMatchObject({
    status: 400, code: 'action_center_invalid_status',
  });
  expect(mockQuery).not.toHaveBeenCalled();
});
