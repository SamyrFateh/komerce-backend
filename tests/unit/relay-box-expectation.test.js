'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V35 R2: KOMBOX scan at the relay is a read (expected content + repere), no bag join, no write.
 */
jest.mock('../../db', () => ({ query: jest.fn() }));
const receipt = require('../../services/relay-shipment-receipt');

const label = { target_type: 'COMBOX', physical_unit_id: 'u1' };

function fakeQ() {
  return { query: jest.fn(async (sql) => {
    if (sql.includes('FROM international_shipment_hub_units h JOIN international_shipments s')) {
      return { rows: [{ shipment_id: 's1', shipment_reference: 'EXP-1', stage: 'local_delivery' }] };
    }
    if (sql.includes('FROM international_shipment_hub_units h') && sql.includes('hub_box_effective_placements')) {
      return { rows: [
        { unit_id: 'u1', unit_ref: 'KB1', order_id: 'o1', order_item_id: 'i1', product_name: 'A', ordered: 3, in_box: 2 },
        { unit_id: 'u2', unit_ref: 'KB2', order_id: 'o1', order_item_id: 'i1', product_name: 'A', ordered: 3, in_box: 1 },
      ] };
    }
    if (sql.includes('international_shipment_relay_receipts')) return { rows: [{ order_item_id: 'i1', received_qty: 2 }] };
    if (sql.includes('order_delivery_waves')) return { rows: [{ order_id: 'o1', client_code: 'K7C' }] };
    throw new Error('SQL inattendu: ' + sql);
  }) };
}

describe('V35 R2 — lecture KOMBOX au relais', () => {
  test('contenu attendu de CETTE box seulement, repère du moteur, aucune écriture ni jointure sac', async () => {
    const q = fakeQ();
    const out = await receipt.readBoxExpectation({ marketId: 'm1', relaisId: 'r1', label }, q);
    expect(out.box_reference).toBe('KB1');
    expect(out.items).toEqual([{ order_item_id: 'i1', product: 'A', expected_in_box: 2, repere: 'K7C', attested: true, received: 2 }]);
    for (const [sql] of q.query.mock.calls) {
      expect(sql).not.toMatch(/INSERT|UPDATE|DELETE|hub_box_bags/i);
    }
  });
  test('étiquette article ou absente : refusée', async () => {
    await expect(receipt.readBoxExpectation({ marketId: 'm1', relaisId: 'r1', label: { target_type: 'ARTICLE' } }, fakeQ()))
      .rejects.toMatchObject({ code: 'RELAY_BOX_NOT_FOUND' });
  });
});

test('association physique de lecture : portée exacte et uniquement active',async()=>{
  const article={target_type:'ARTICLE',label_id:'label-1',allocation_id:'alloc-1'};
  const q={query:jest.fn().mockResolvedValue({rows:[{box_unit_id:'u2'}]})};
  await expect(receipt.readArticleBoxAssociation({marketId:'m1',relaisId:'r1',label:article},q)).resolves.toBe('u2');
  const [sql,args]=q.query.mock.calls[0];
  expect(args).toEqual(['label-1','alloc-1','m1','r1']);
  for(const clause of ['bs.removed_at IS NULL','bs.allocation_id=$2','a.market_id=$3','o.market_id=$3','b.market_id=$3','o.relais_id=$4'])expect(sql).toContain(clause);
  expect(sql).not.toMatch(/INSERT|UPDATE|DELETE/);
  q.query.mockResolvedValueOnce({rows:[]});
  await expect(receipt.readArticleBoxAssociation({marketId:'m1',relaisId:'r1',label:article},q)).resolves.toBeNull();
  q.query.mockResolvedValueOnce({rows:[{box_unit_id:'u1'},{box_unit_id:'u2'}]});
  await expect(receipt.readArticleBoxAssociation({marketId:'m1',relaisId:'r1',label:article},q)).resolves.toBeNull();
  q.query.mockClear();
  await expect(receipt.readArticleBoxAssociation({marketId:'m1',relaisId:'r1',label},q)).resolves.toBeNull();
  expect(q.query).not.toHaveBeenCalled();
});


describe('V2 — commercial unit projection scoped to the scanned KOMBOX',()=>{
  const parent='KM-MO01-B7Q4X00';
  const baseArgs={marketId:'m1',relaisId:'r1',label};
  function v2Q(unitRows) {
    return {query:jest.fn(async(sql)=>{
      if(sql.includes('FROM international_shipment_hub_units h JOIN international_shipments s'))
        return {rows:[{shipment_id:'s1',shipment_reference:'EXP-1',stage:'local_delivery'}]};
      if(sql.includes('FROM international_shipment_hub_units h')&&sql.includes('hub_box_effective_placements'))
        return {rows:[
          {unit_id:'u1',unit_ref:'KB1',order_id:'o1',order_ref:parent,order_item_id:'i1',product_name:'A',ordered:3,in_box:2},
          {unit_id:'u2',unit_ref:'KB2',order_id:'o1',order_ref:parent,order_item_id:'i1',product_name:'A',ordered:3,in_box:1},
        ]};
      if(sql.includes('international_shipment_relay_receipts'))return {rows:[]};
      if(sql.includes('order_delivery_waves'))return {rows:[{order_id:'o1',client_code:'B:0123456789abcdef0123456789abcdef'}]};
      if(sql.includes('order_reference_unit_labels'))return {rows:unitRows};
      throw Error('SQL inattendu '+sql);
    })};
  }
  test('projects only persisted physical unit bindings for the scanned box',async()=>{
    const q=v2Q([{order_id:'o1',order_item_id:'i1',ordinal:1,order_ref:parent},{order_id:'o1',order_item_id:'i1',ordinal:3,order_ref:parent}]);
    const out=await receipt.readBoxExpectation(baseArgs,q);
    expect(out.items[0]).toMatchObject({
      repere:'B',order_reference:parent,order_short_reference:'B7Q4X00',article_references_complete:true,
      article_references:[{article_reference:'KM-MO01-B7Q4X01',article_short_reference:'B7Q4X01'},
        {article_reference:'KM-MO01-B7Q4X03',article_short_reference:'B7Q4X03'}]
    });
    const [sql,args]=q.query.mock.calls.find(([query])=>query.includes('order_reference_unit_labels'));
    expect(args).toEqual(['u1','m1','r1',['i1']]);
    for(const condition of ['s.removed_at IS NULL','s.box_unit_id=$1','l.relais_id=$3','o.relais_id=$3','l.market_id=$2','b.label_id=l.id'])expect(sql).toContain(condition);
    expect(JSON.stringify(out)).not.toContain('0123456789abcdef');
  });
  test('incomplete physical lineage is shown explicitly and never reconstructed from quantities',async()=>{
    const out=await receipt.readBoxExpectation(baseArgs,v2Q([{order_id:'o1',order_item_id:'i1',ordinal:3,order_ref:parent}]));
    expect(out.items[0].article_references_complete).toBe(false);
    expect(out.items[0].article_references).toEqual([{article_reference:'KM-MO01-B7Q4X03',article_short_reference:'B7Q4X03'}]);
  });
});
