'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db', () => ({ query: jest.fn() }));
const db = require('../../db');
const { resolveProduct, marketFilter } = require('../../services/product-360');
test('invalid business reference never reaches database', async () => {
  expect(await resolveProduct('internal-id')).toEqual({ invalid: true, product: null });
  expect(db.query).not.toHaveBeenCalled();
});
test('empty market scope denies all and explicit scope binds parameters', () => {
  expect(marketFilter('o', [], 2)).toEqual({ sql: ' AND FALSE', params: [] });
  expect(marketFilter('o', ['market'], 2)).toEqual({ sql: ' AND o.market_id = ANY($2::uuid[])', params: [['market']] });
});
