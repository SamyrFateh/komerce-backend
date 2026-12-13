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

test('V2 Hub dossier projects order reference and hides internal wave token',async()=>{
  const q={query:jest.fn(async(sql)=>({rows:sql.includes('SELECT o.id AS order_id, o.reference AS order_ref, o.status AS order_status,')?[{
    order_id:'o1',order_ref:'KM-MO01-B7Q4X00',order_status:'ordered',order_item_id:'i1',ordered:2,product_name:'Article',fulfillment_source:'IMPORT',purchase_received:0,purchase_covered:0,delivery_wave_code:'B:'+'a'.repeat(32),
  }]:[]}))};
  const out=await getDossier({marketId:'00000000-0000-4000-8000-000000000001'},q);
  expect(out.orders[0]).toMatchObject({reference:'KM-MO01-B7Q4X00',reference_version:2,short_reference:'B7Q4X00',delivery_wave:{code:'B'}});
  expect(JSON.stringify(out)).not.toContain('B:'+'a'.repeat(32));
});
