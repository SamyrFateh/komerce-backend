/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const v2 = require('../../services/order-reference-v2');

describe('V2 order and unit identity #5741', () => {
  const parent = 'KM-MO01-B7Q4X00';
  test('full and short reference are projections of the same identity', () => {
    expect(v2.parseReference(parent)).toMatchObject({
      marketCode:'KM', relayCode:'MO01', root:'B7Q4X', letter:'B',
      ordinal:0, reference:parent, shortReference:'B7Q4X00', orderReference:parent,
    });
    expect(v2.buildUnitReference(parent,1)).toBe('KM-MO01-B7Q4X01');
    expect(v2.buildUnitReference(parent,99)).toBe('KM-MO01-B7Q4X99');
    expect(v2.parseReference('KM-MO01-B7Q4X02')).toMatchObject({
      orderReference:parent, shortReference:'B7Q4X02', ordinal:2,
    });
    expect(v2.expandShortReference('B7Q4X01',{marketCode:'KM',relayCode:'MO01'}))
      .toBe('KM-MO01-B7Q4X01');
    expect(v2.expandShortReference('B7Q4X01',{marketCode:'CM',relayCode:'YA01'}))
      .toBe('CM-YA01-B7Q4X01');
    expect(()=>v2.expandShortReference('B7Q4X01')).toThrow('ORDER_REFERENCE_V2_SCOPE_REQUIRED');
  });
  test.each(['KLEGC6F','CM-YA01-B7Q01','CM-YA01-B7Q01-01','KM-MO00-B7Q4X00',
    'KM-MO01-B7I4X00','KM-MO01-B7O4X00','KM-MO01-B7Q4X000','B7Q4X00',null])
  ('rejects non-V2 or malformed full identity: %s', ref => {
    expect(v2.parseReference(ref)).toBeNull();
    expect(v2.isOrderReference(ref)).toBe(false);
  });
  test.each([0,100,-1,1.5,'1',NaN])('ordinal rejected: %s', value => {
    expect(()=>v2.buildUnitReference(parent,value)).toThrow('ORDER_REFERENCE_V2_UNIT_INVALID');
  });
  test('only order 00 can be a parent', () => {
    expect(v2.isOrderReference('KM-MO01-B7Q4X01')).toBe(false);
    expect(()=>v2.buildUnitReference('KM-MO01-B7Q4X01',2)).toThrow('ORDER_REFERENCE_V2_UNIT_INVALID');
  });
  test('checkout counts units across lines, 99 accepted, 100 refused', () => {
    expect(v2.checkoutUnitCount([{quantity:49},{quantity:50}])).toBe(99);
    expect(()=>v2.checkoutUnitCount([{quantity:50},{quantity:50}])).toThrow('ORDER_REFERENCE_V2_MAX_99_UNITS');
    for (const invalid of [[],[{quantity:0}],[{quantity:1.5}],[{quantity:null}],[{}]]) {
      expect(()=>v2.checkoutUnitCount(invalid)).toThrow('ORDER_REFERENCE_V2_UNITS_INVALID');
    }
  });
  test('entire per-letter namespace is a bijection, not bounded random retries', () => {
    expect(v2.CAPACITY_PER_LETTER).toBe(1048576);
    // Check full capacity without one million Jest assertion calls.
    const all = new Set();
    let mixed = 0;
    for(let i=0;i<v2.CAPACITY_PER_LETTER;i++) {
      const code=v2.encodeSlot(i,721);
      all.add(code);
      if(v2.isMixedCode(code)) mixed++;
    }
    expect(all.size).toBe(v2.CAPACITY_PER_LETTER);
    expect(mixed).toBe(221184);
    expect(v2.MIXED_CAPACITY_PER_LETTER).toBe(mixed);
    expect(v2.MIXED_CAPACITY_PER_LETTER*26).toBe(5750784);
    expect(()=>v2.encodeSlot(v2.CAPACITY_PER_LETTER,0)).toThrow('ORDER_REFERENCE_V2_CURSOR_INVALID');
  });
  test('separate V2 opt-in is off by default', () => {
    expect(v2.requested({KOMERCE_ORDER_WAVES_ENABLED:'1'})).toBe(false);
    expect(v2.requested({KOMERCE_ORDER_REFERENCE_V2_ENABLED:'1'})).toBe(true);
  });
  test('root reservation uses returned immutable offset and monotonic slot', async () => {
    const query=jest.fn().mockResolvedValueOnce({rows:[{slot:0,code_offset:0}]})
      .mockResolvedValueOnce({rows:[{slot:1,code_offset:0}]})
      .mockResolvedValueOnce({rows:[{slot:2,code_offset:0}]})
      .mockResolvedValueOnce({rows:[{slot:3,code_offset:0}]})
      .mockResolvedValueOnce({rows:[{slot:4,code_offset:0}]})
      .mockResolvedValueOnce({rows:[]});
    const scope={marketId:'m1',relaisId:'r1',marketCode:'KM',relayCode:'MO01',letter:'B'};
    const a=await v2.reserveRoot({query},scope);
    const b=await v2.reserveRoot({query},scope);
    expect(a.reference).toBe('KM-MO01-BA87X00');
    expect(b.reference).toBe('KM-MO01-BYV6600');
    expect(query).toHaveBeenCalledTimes(5);
    expect(b.reference).not.toBe(a.reference);
    expect(a.letter).toBe(b.letter);
    expect(query.mock.calls[0][0]).toContain('ON CONFLICT(market_id,relais_id,letter)');
    await expect(v2.reserveRoot({query},scope)).rejects.toThrow('ORDER_REFERENCE_V2_LETTER_EXHAUSTED');
  });
  test('historical roots remain readable; only new emissions are filtered', () => {
    expect(v2.isOrderReference('KM-IT01-ASNLQ00')).toBe(true);
    expect(v2.buildUnitReference('KM-IT01-ASNLQ00',1)).toBe('KM-IT01-ASNLQ01');
    for (const code of ['7N4Q','74NQ','N7Q4']) expect(v2.isMixedCode(code)).toBe(true);
    for (const code of ['SNLQ','2345','7NQX','7N41','7I4Q']) expect(v2.isMixedCode(code)).toBe(false);
  });
  test('saturation measures the remaining mixed slots, not the old numerical bound', async () => {
    const query=jest.fn().mockResolvedValue({rows:[
      {letter:'A',next_index:1048571,code_offset:721},
      {letter:'B',next_index:1048570,code_offset:721},
      {letter:'C',next_index:1048576,code_offset:721}
    ]});
    expect(await v2.saturatedLetters({query},{marketId:'m',relaisId:'r'})).toEqual(new Set(['A','C']));
  });
  test('unit reservations preserve exact sold line and global ordinal', async () => {
    const query=jest.fn().mockResolvedValue({rowCount:2});
    await v2.reserveOrderUnits({query},{orderId:'o1',orderItemId:'i1',firstOrdinal:3,quantity:2});
    expect(query.mock.calls[0][1]).toEqual(['o1','i1',3,2]);
    expect(query.mock.calls[0][0]).toContain('generate_series');
    await expect(v2.reserveOrderUnits({query},{orderId:'o1',orderItemId:'i1',firstOrdinal:99,quantity:2}))
      .rejects.toThrow('ORDER_REFERENCE_V2_UNIT_INVALID');
    query.mockResolvedValue({rowCount:0});
    await expect(v2.reserveOrderUnits({query},{orderId:'o1',orderItemId:'i1',firstOrdinal:1,quantity:1}))
      .rejects.toThrow('ORDER_REFERENCE_V2_UNIT_RESERVATION_INCOMPLETE');
  });
  test('label bind locks the sold line and selects first unbound ordinal, not allocation-local number', async () => {
    const query=jest.fn().mockResolvedValueOnce({rows:[{id:'i1'}]})
      .mockResolvedValueOnce({rows:[]})
      .mockResolvedValueOnce({rows:[{ordinal:3}]});
    await expect(v2.bindHubLabel({query},{orderId:'o1',orderItemId:'i1',labelId:'l1',parentReference:parent}))
      .resolves.toEqual({article_reference:'KM-MO01-B7Q4X03',article_short_reference:'B7Q4X03'});
    expect(query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(query.mock.calls[2][0]).toContain('l.label_id IS NULL');
  });
  test('label replay is stable, conflicting lineage and no available ordinal are refused', async () => {
    const args={orderId:'o1',orderItemId:'i1',labelId:'l1',parentReference:parent};
    const q=jest.fn().mockResolvedValueOnce({rows:[{id:'i1'}]})
      .mockResolvedValueOnce({rows:[{order_id:'o1',order_item_id:'i1',ordinal:2}]});
    await expect(v2.bindHubLabel({query:q},args)).resolves.toMatchObject({article_short_reference:'B7Q4X02'});
    expect(q).toHaveBeenCalledTimes(2);
    const wrong=jest.fn().mockResolvedValueOnce({rows:[{id:'i1'}]})
      .mockResolvedValueOnce({rows:[{order_id:'o1',order_item_id:'other',ordinal:2}]});
    await expect(v2.bindHubLabel({query:wrong},args)).rejects.toThrow('ORDER_REFERENCE_V2_LABEL_SCOPE_MISMATCH');
    const exhausted=jest.fn().mockResolvedValueOnce({rows:[{id:'i1'}]})
      .mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
    await expect(v2.bindHubLabel({query:exhausted},args)).rejects.toThrow('ORDER_REFERENCE_V2_NO_UNBOUND_UNIT');
    // une pièce non conforme retirée libère son ordinal pour la pièce qui la remplace, et elle seule
    const released=jest.fn().mockResolvedValueOnce({rows:[{id:'i1'}]})
      .mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{ordinal:3}]});
    await expect(v2.bindHubLabel({query:released},args)).resolves.toMatchObject({article_short_reference:'B7Q4X03'});
    expect(released.mock.calls[3][0]).toContain('l.retired_at IS NOT NULL');
  });
  test('legacy label resolution adds no V2 query, missing V2 binding fails closed',async()=>{
    const query=jest.fn().mockResolvedValue({rows:[]});
    await expect(v2.readHubLabelReference({query},{orderId:'o',labelId:'l',parentReference:'KLEGC6F'})).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
    await expect(v2.readHubLabelReference({query},{orderId:'o',labelId:'l',parentReference:parent}))
      .rejects.toThrow('ORDER_REFERENCE_V2_LABEL_BINDING_MISSING');
  });
});
