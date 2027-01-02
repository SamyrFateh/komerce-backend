'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { runAudit } = require('../../scripts/recette/audit-sku-supplier-link');
test('audit uses dedicated read-only transaction and releases client', async () => {
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
  const report = await runAudit({ getClient: async () => client });
  expect(client.query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0])).toEqual(['BEGIN','SELECT','SELECT','SELECT','SELECT','WITH','ROLLBACK']);
  expect(client.query.mock.calls[0][0]).toBe('BEGIN READ ONLY');
  expect(Object.values(report.counts)).toEqual([0,0,0,0,0,0,0]);
  expect(client.release).toHaveBeenCalledTimes(1);
});
test('failed query rolls back and releases the client', async () => {
  const error = new Error('query failed');
  const client = { query: jest.fn().mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(error).mockResolvedValue({ rows: [] }), release: jest.fn() };
  await expect(runAudit({ getClient: async () => client })).rejects.toBe(error);
  expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
  expect(client.release).toHaveBeenCalledTimes(1);
});
