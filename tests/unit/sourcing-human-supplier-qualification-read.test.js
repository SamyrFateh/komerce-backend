'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db', () => ({ query: jest.fn() }));
const { readQualificationOptions } = require('../../services/sourcing-human-supplier-qualification-read');
test('unknown supplier cannot trigger unit lookup', async () => {
  const q = { query: jest.fn().mockResolvedValue({ rows: [] }) };
  const result = await readQualificationOptions({ supplier_id: '11111111-1111-4111-8111-111111111111' }, q);
  expect(result.supplier_error).toBe('supplier_not_human');
  expect(result.units).toEqual([]);
  expect(q.query).toHaveBeenCalledTimes(1);
});
