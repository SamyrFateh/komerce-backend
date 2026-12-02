/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { planScans, sameBody } = require('../../scripts/recette/canonical/relay-receipt-scan');
const rows = [{ order_item_id: 'a', code: 'KQ1_a1' }, { order_item_id: 'a', code: 'KQ1_a2' }, { order_item_id: 'b', code: 'KQ1_b1' }];
describe('plan de scan réception relais (V35)', () => {
  test('tout scanner : une ligne par article, quantités = nombre d\'étiquettes', () => {
    const p = planScans(rows);
    expect(p.codes).toEqual(['KQ1_a1', 'KQ1_a2', 'KQ1_b1']);
    expect(p.lines.map((l) => [l.order_item_id, l.expected, l.received_qty])).toEqual([['a', 2, 2], ['b', 1, 1]]);
  });
  test('omitLast retire un seul article de toute l\'expédition (écart N20)', () => {
    const p = planScans(rows, { omitLast: 1 });
    expect(p.codes).toEqual(['KQ1_a1', 'KQ1_a2']);
    expect(p.lines.find((l) => l.order_item_id === 'b').received_qty).toBe(0);
  });
  test('fail closed : aucune étiquette, trop d\'omissions', () => {
    expect(() => planScans([])).toThrow('G6_RELAY_RECEIPT_SCAN_NO_LABELS');
    expect(() => planScans(rows, { omitPerItem: 2 })).toThrow('G6_RELAY_RECEIPT_SCAN_OMIT_TOO_MANY');
  });
  test('sameBody exige exactement les codes scannés, sans lines[]', () => {
    expect(sameBody({ proof_ref: 'P', scanned_labels: ['b', 'a'] }, 'P', ['a', 'b'])).toBe(true);
    expect(sameBody({ proof_ref: 'P', scanned_labels: ['a'], lines: [] }, 'P', ['a'])).toBe(false);
    expect(sameBody({ proof_ref: 'X', scanned_labels: ['a'] }, 'P', ['a'])).toBe(false);
  });
});

test('V42 : recette sur une KOMBOX identifiée, refuse la portée multiple ou inconnue',()=>{
 const box={box_unit_id:'b1',box_reference:'BOX-A',box_code:'TEST-BOX'};
 expect(planScans(rows.map(r=>({...r,...box}))).box).toEqual({reference:'BOX-A',code:'TEST-BOX'});
 expect(planScans(rows).box).toBeNull();
 expect(planScans(rows.map((r,i)=>({...r,...box,box_unit_id:i===0?'b2':'b1'}))).box).toBeNull();
});
