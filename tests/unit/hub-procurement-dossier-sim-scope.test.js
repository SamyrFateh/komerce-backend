/**
 * G6 - simulation fournisseur : le dossier Hub ordonne les lignes de PO en FIFO
 * (commande la plus ancienne, puis ligne) et ne marque une PO simulee que si
 * toutes ses commandes sont G6-BUYER. Meme ordre que g6SupplierSimulation.
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const { getDossier, listEmptyBoxes } = require('../../services/hub-procurement-dossier');

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const poRow = (line, ref, scope, created) => ({
  po_id: id(50), status: 'notified', supplier_id: id(60), supplier_name: 'F', created_at: new Date('2026-11-01'),
  line_id: id(line), order_item_id: id(line + 100), order_id: id(line + 200), order_ref: ref,
  simulation_scope: scope, product_name: 'P', product_sku_id: id(9), ordered: 1, effective: 1, received: 0,
  trigger_mode: 'manual', supplier_unit_price: null, supplier_currency: null, order_created_at: new Date(created),
});

async function dossierFor(rows) {
  const queries = [];
  const q = { query: jest.fn(async (sql) => {
    queries.push(sql);
    if (sql.includes('FROM purchase_orders po') && sql.includes('JOIN suppliers s')) return { rows };
    return { rows: [] };
  }) };
  const d = await getDossier({ marketId: id(1) }, q);
  return { d, queries };
}

describe('dossier Hub - portee de simulation et ordre FIFO des lignes de PO', () => {
  it('requete PO ordonnee par commande la plus ancienne puis ligne', async () => {
    const { queries } = await dossierFor([]);
    expect(queries.some(s => /ORDER BY po\.created_at DESC, po\.id, o\.created_at, pl\.id/.test(s))).toBe(true);
  });
  it('PO manuelle confirmée : devise réelle visible sans remplacer la devise devis figée', async () => {
    const row = { ...poRow(1, 'KM03', 'G6-BUYER', '2026-11-22'),
      status: 'confirmed', supplier_unit_price: null, supplier_currency: null,
      confirmed_unit_price: '10.0000', confirmed_currency: 'EUR' };
    const { d, queries } = await dossierFor([row]);
    expect(queries.some(sql => sql.includes('pl.confirmed_unit_price, pl.confirmed_currency'))).toBe(true);
    expect(d.purchase_orders[0].lines[0]).toMatchObject({
      unit_price: null, currency: null, confirmed_unit_price: 10, confirmed_currency: 'EUR',
    });
  });

  it('PO simulee seulement si toutes les lignes sont G6-BUYER', async () => {
    const all = await dossierFor([poRow(1, 'KA', 'G6-BUYER', '2026-11-01'), poRow(2, 'KB', 'G6-BUYER', '2026-11-02')]);
    expect(all.d.purchase_orders[0].simulation_reference).toBe(id(50));
    expect(all.d.purchase_orders[0].simulation_scope).toBe('G6-BUYER');
    const mixed = await dossierFor([poRow(1, 'KA', 'G6-BUYER', '2026-11-01'), poRow(2, 'KB', null, '2026-11-02')]);
    expect(mixed.d.purchase_orders[0].simulation_reference).toBeNull();
    expect(mixed.d.purchase_orders[0].simulation_scope).toBeNull();
  });
});

describe('dossier Hub - V42 pagination explicite des quantités à mettre en KOMBOX et des KOMBOX vides', () => {
  const fillRow = (n, total) => ({ allocation_id: id(n), from_unit_id: id(n + 300), from_unit_ref: 'R' + n, purchase_order_id: id(50), order_id: id(n + 200),
    order_ref: 'O' + n, quantity: 1, total_count: total });
  async function paged(page, fillableRows, emptyRows) {
    const calls = [];
    const q = { query: jest.fn(async (sql, params) => {
      if (/FROM hub_physical_unit_placements p\s+JOIN hub_physical_units u ON u\.id = p\.physical_unit_id AND u\.unit_type <> 'MARKET_PARCEL'/.test(sql)) { calls.push(['fillable', params]); return { rows: fillableRows }; }
      if (/NOT EXISTS \(SELECT 1 FROM hub_box_effective_placements p WHERE p\.box_unit_id = u\.id\)/.test(sql)) { calls.push(['boxes', params]); return { rows: emptyRows }; }
      return { rows: [] };
    }) };
    return { d: await getDossier({ marketId: id(1), page }, q), calls };
  }
  it('plus aucun plafond silencieux : fenêtre explicite, total et suite annoncés', async () => {
    const { d, calls } = await paged({ fillable: { limit: 2, offset: 4 }, empty_boxes: { limit: 1, offset: 0 } },
      [fillRow(1, 9), fillRow(2, 9)], [{ unit_id: id(7), reference: 'B7', state: 'RECEIVED', created_at: new Date(), total_count: 3 }]);
    expect(calls.find((c) => c[0] === 'fillable')[1]).toEqual([id(1), 2, 4]);
    expect(calls.find((c) => c[0] === 'boxes')[1]).toEqual([id(1), 1, 0]);
    expect(d.pagination.fillable).toEqual({ total: 9, offset: 4, limit: 2, has_more: true });
    expect(d.pagination.empty_boxes).toEqual({ total: 3, offset: 0, limit: 1, has_more: true });
  });
  it('valeurs par défaut conservées (200 et 20), bornées, dernière page sans suite', async () => {
    const { d, calls } = await paged({ fillable: { limit: 99999, offset: -5 } }, [fillRow(1, 1)], []);
    expect(calls.find((c) => c[0] === 'fillable')[1]).toEqual([id(1), 500, 0]);
    expect(calls.find((c) => c[0] === 'boxes')[1]).toEqual([id(1), 20, 0]);
    expect(d.pagination.fillable.has_more).toBe(false);
  });
});

test('KOMBOX vide : lecteur joint l’atelier de création et filtre la boîte par marché exact', async () => {
  const q = { query: jest.fn(async () => ({ rows: [{ unit_id: id(90), reference: 'BOX-90', state: 'RECEIVED',
    workshop: { market_id: id(1), relay: 'AJ01', rail: 'SEA_STANDARD' }, total_count: 1 }] })) };
  const rows = await listEmptyBoxes({ marketId: id(1), limit: 20, offset: 0 }, q);

  expect(rows).toHaveLength(1);
  expect(rows[0].workshop).toEqual({ market_id: id(1), relay: 'AJ01', rail: 'SEA_STANDARD' });
  const [sql, params] = q.query.mock.calls[0];
  expect(params).toEqual([id(1), 20, 0]);
  expect(sql).toContain("creation.workshop->>'market_id' = $1::text");
  expect(sql).toContain("COALESCE(u.market_id::text, creation.workshop->>'market_id', label.market_id::text, $1::text) = $1::text");
});

test('V42 — dossier Hub : poids physique unique par KOMBOX, absence conservée', async () => {
  const boxRow={unit_id:id(7),reference:'B7',state:'PACKED',gross_weight_kg:'1.375',quantity:1,allocation_id:id(11)};
  const q={query:jest.fn(async(sql)=>{
    if(sql.includes('sh.reference AS shipment_ref, sh.stage AS shipment_stage'))return {rows:[boxRow,{...boxRow,allocation_id:id(12)},{...boxRow,unit_id:id(8),reference:'B8',gross_weight_kg:null}]};
    if(sql.includes('NOT EXISTS (SELECT 1 FROM hub_box_effective_placements p WHERE p.box_unit_id = u.id)'))return {rows:[{unit_id:id(9),reference:'B9',state:'RECEIVED',total_count:1,gross_weight_kg:null}]};
    return {rows:[]};
  })};
  const d=await getDossier({marketId:id(1)},q);
  expect(d.boxes.find(b=>b.reference==='B7')).toMatchObject({gross_weight_kg:1.375,contents:[expect.any(Object),expect.any(Object)]});
  expect(d.boxes.find(b=>b.reference==='B8').gross_weight_kg).toBeNull();
  expect(d.boxes.find(b=>b.reference==='B9').gross_weight_kg).toBeNull();
  expect(q.query.mock.calls.filter(([sql])=>sql.includes('u.gross_weight_kg')).length).toBe(2);
});

test('dossier Hub projects the effective packing rail separately from the nullable customer request', async () => {
  const { d } = await dossierFor([
    { ...poRow(1, 'KA', 'G6-BUYER', '2026-11-01'), requested_transport_rail: null },
    { ...poRow(2, 'KB', 'G6-BUYER', '2026-11-02'), requested_transport_rail: 'AIR_EXPRESS' },
  ]);
  expect(d.purchase_orders[0].lines.map(l => [l.requested_transport_rail, l.effective_transport_rail])).toEqual([
    [null, 'SEA_STANDARD'], ['AIR_EXPRESS', 'AIR_EXPRESS'],
  ]);
});
