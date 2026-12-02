/**
 * Dossier Hub - bilan physique par PO en agrégation SQL (indépendant de la page fillable).
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const { getDossier } = require('../../services/hub-procurement-dossier');

test('physical_settlement : agrégation SQL en lecture seule, nombres normalisés', async () => {
  const sqls = [];
  const q = { query: jest.fn(async (sql) => {
    sqls.push(sql);
    if (sql.includes('WITH unplaced AS')) return { rows: [{ purchase_order_id: 'p1', unplaced_qty: '1', boxed_qty: '2', unlabelled_allocations: '0' }] };
    return { rows: [] };
  }) };
  const d = await getDossier({ marketId: '00000000-0000-4000-8000-000000000001' }, q);
  expect(d.physical_settlement).toEqual([{ purchase_order_id: 'p1', unplaced_qty: 1, boxed_qty: 2, unlabelled_allocations: 0 }]);
  expect(sqls.filter(s => s.includes('WITH unplaced AS')).every(s => !/\b(INSERT|UPDATE|DELETE)\b/i.test(s))).toBe(true);
});
