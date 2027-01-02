'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockWarn = jest.fn();
jest.mock('../../utils/logger', () => ({ child: () => ({ warn: mockWarn }) }));
const { record, readyProof, proofOf } = require('../../services/notifications/receipts');
const q = { query: jest.fn() };
beforeEach(() => { jest.clearAllMocks(); q.query.mockResolvedValue({ rowCount: 1, rows: [] }); });

test.each([['Delivered', 'delivered'], ['DELIVRD', 'delivered'], ['read', 'read'], [' Failed ', 'failed'], ['REJECTED', 'failed']])('%s est un accusé %s', async (status, receipt) => {
  await expect(record(q, { messageId: 'm1', status })).resolves.toBe('recorded');
  expect(q.query.mock.calls[0][1]).toEqual(['m1', receipt]);
});
test('un envoi n’est pas une réception, et sans identifiant rien n’est écrit', async () => {
  for (const input of [{ messageId: 'm1', status: 'sent' }, { messageId: null, status: 'read' }, { messageId: 'm1' }]) await expect(record(q, input)).resolves.toBe('ignored');
  expect(q.query).not.toHaveBeenCalled();
});
test('un mot inconnu est gardé sans devenir une preuve ; un message inconnu se dit', async () => {
  await expect(record(q, { messageId: 'm1', status: 'constructor' })).resolves.toBe('unknown_status');
  expect(q.query.mock.calls[0][0]).toContain('receipt_raw'); expect(q.query.mock.calls[0][0]).not.toContain('receipt_status'); expect(mockWarn).toHaveBeenCalled();
  q.query.mockResolvedValue({ rowCount: 0 }); await expect(record(q, { messageId: 'x', status: 'read' })).resolves.toBe('unknown_message');
});
test('preuve la plus forte d’abord ; aucune trace reste « rien »', async () => {
  const wa = x => proofOf({ wa_at: 'w', ...x })?.state;
  expect(proofOf({ acknowledged_at: 'a', receipt_status: 'failed' })).toEqual({ state: 'seen', channel: 'app', at: 'a' });
  expect([wa({ receipt_status: 'read' }), wa({ receipt_status: 'delivered' }), wa({ receipt_status: 'failed', wa_status: 'sent', app_at: 'x' }), wa({ wa_status: 'failed' }), wa({ wa_status: 'sent', app_at: 'x' })]).toEqual(['seen', 'received', 'failed', 'failed', 'sent']);
  expect(proofOf({ app_at: 'x' })).toEqual({ state: 'waiting', channel: 'app', at: 'x' }); expect(proofOf({ wa_status: 'skipped' })).toBeNull();
  await expect(readyProof(q, [])).resolves.toEqual(new Map()); expect(q.query).not.toHaveBeenCalled();
  q.query.mockResolvedValue({ rows: [{ order_id: 'o', app_at: 'x' }] }); expect((await readyProof(q, ['o', 'o'])).get('o').state).toBe('waiting');
});
test('branchement : le webhook AuthKey enregistre, le relais lit', () => {
  const read = file => require('node:fs').readFileSync(require('node:path').join(__dirname, '../..', file), 'utf8');
  expect(read('server.js')).toMatch(/verifyAuthkeyWebhook, async[\s\S]*receipts'\)\.record\(require\('\.\/db'\), \{ messageId: logId, status \}\)/);
  expect(read('public/dashboards/v44/bridge/relay.js')).toContain('V44OrderReports.readyText(order.ready_message)');
});
