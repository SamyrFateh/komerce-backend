'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { GATE, check, settle, safeQuery } = require('../../services/golden-gate-kit');
test('missing evidence cannot prove a gate; anomaly takes precedence', () => {
  const checks = [check('receipt', false)];
  expect(settle({ checks }).status).toBe(GATE.NON_PROUVE);
  expect(settle({ checks, anomalies: ['conflict'] }).status).toBe(GATE.ANOMALIE);
  expect(settle({ checks: [check('receipt', true)] }).status).toBe(GATE.PROVED);
});
test('failed query returns no evidence and retains error code', async () => {
  const db = { query: jest.fn().mockRejectedValue(Object.assign(new Error('failed'), { code: 'XX000' })) };
  expect(await safeQuery(db, 'SELECT 1', [])).toEqual({ rows: [], error: 'XX000' });
});
