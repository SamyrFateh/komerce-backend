/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
// V35 : la réception relais dérive les quantités des étiquettes ARTICLE scannées (une étiquette = une unité), même transaction, même écrivain.
jest.mock('../../services/incident-write-service', () => ({ createScanIncident: jest.fn().mockResolvedValue({ id: 'inc1' }) }));
jest.mock('../../services/relay-parcel-item-reconciliation', () => ({
  projectRelayReceiptToClientParcels: jest.fn().mockResolvedValue({}),
  makeAttestedQuantitiesAvailable: jest.fn().mockResolvedValue([]),
}));
const { receiveShipment } = require('../../services/relay-shipment-receipt');

const RELAY = 'r1';
const actor = { id: 'u1', role: 'agent_relais', relais_id: RELAY };
const market = { id: 'm1', code: 'KM' };
const label = (n, over = {}) => ({ label_id: 'L' + n, qr_value: 'KQ1_' + n, short_alias: 'ALIAS00' + n, relais_id: RELAY, order_item_id: 'item1', box_unit_id: 'box1', in_shipment: true, ...over });
const expectedRow = { unit_id: 'box1', unit_ref: 'BOX', unit_state: 'PACKED', order_id: 'o1', order_ref: 'KM-1', relais_id: RELAY, order_item_id: 'item1', product_name: 'Chaise', ordered: 2, in_box: 2 };

function database(labelRows, expectedRows = [expectedRow], receiptUnits = []) {
  const inserts = [];
  const unitInserts = [];
  const client = {
    query: jest.fn(async (sql, params) => {
      if (/FROM international_shipments WHERE market_id/.test(sql)) return { rows: [{ id: 's1', reference: 'INT-1', stage: 'local_delivery' }] };
      if (/FROM hub_scan_labels l/.test(sql)) return { rows: labelRows };
      if (/FROM international_shipment_hub_units h\s+JOIN hub_physical_units/.test(sql)) return { rows: expectedRows };
      if (/INSERT INTO international_shipment_relay_receipts/.test(sql)) { inserts.push(params); return { rows: [{id:'receipt1'}] }; }
      if (/INSERT INTO order_reference_unit_receipts/.test(sql)) { unitInserts.push(params); return {rows:receiptUnits}; }
      if (/SELECT order_item_id, box_unit_id FROM international_shipment_relay_receipts/.test(sql)) return { rows: inserts.map((row) => ({ order_item_id: row[1], box_unit_id: row[2] })) };
      return { rows: [] };
    }),
  };
  return { inserts, unitInserts, db: { withTransaction: async (fn) => fn(client), query: jest.fn().mockResolvedValue({ rows: [] }) } };
}
const call = (db, scanned, extra = {}) => receiveShipment({ market, actor, reference: 'INT-1', body: { proof_ref: 'Bordereau 123', scanned_labels: scanned, ...extra } }, db);

describe('réception relais par étiquettes scannées', () => {
  test('quantités dérivées : 2 étiquettes de la même ligne = reçu 2', async () => {
    const { db, inserts } = database([label(1), label(2)]);
    const out = await call(db, ['KQ1_1', 'ALIAS002']);
    expect(inserts).toHaveLength(1);
    expect(inserts[0][4]).toBe(2); // expected_qty
    expect(inserts[0][5]).toBe(2); // received_qty dérivé des scans
    expect(out.complete).toBe(true);
  });
  test('scan incomplet sans clôture explicite : refusé, aucune écriture', async () => {
    const { db, inserts } = database([label(1)]);
    await expect(call(db, ['KQ1_1'])).rejects.toMatchObject({ code: 'RELAY_RECEIPT_BOX_INCOMPLETE' });
    expect(inserts).toHaveLength(0);
  });
  test('clôture explicite avec écart : reçu dérivé inférieur, incident ouvert par le writer existant', async () => {
    const { db, inserts } = database([label(1)]);
    await call(db, ['KQ1_1'], { close_with_gap: true });
    expect(inserts[0][5]).toBe(1);
    expect(inserts[0][8]).toBe('inc1');
  });
  test.each([
    ['étiquette inconnue', [label(1)], ['KQ1_9'], 'RELAY_RECEIPT_LABEL_UNKNOWN'],
    ['autre relais', [label(1, { relais_id: 'r2' })], ['KQ1_1'], 'RELAY_RECEIPT_LABEL_OTHER_RELAY'],
    ['absente de la box', [label(1, { box_unit_id: null, in_shipment: false })], ['KQ1_1'], 'RELAY_RECEIPT_LABEL_NOT_IN_BOX'],
    ['box d’une autre expédition', [label(1, { in_shipment: false })], ['KQ1_1'], 'RELAY_RECEIPT_LABEL_NOT_IN_BOX'],
    ['doublon (QR puis alias)', [label(1)], ['KQ1_1', 'ALIAS001'], 'RELAY_RECEIPT_LABEL_DUPLICATE'],
    ['doublon (même QR)', [label(1)], ['KQ1_1', 'KQ1_1'], 'RELAY_RECEIPT_LABEL_DUPLICATE'],
  ])('refus : %s', async (_name, rows, codes, code) => {
    const { db, inserts } = database(rows);
    await expect(call(db, codes)).rejects.toMatchObject({ code });
    expect(inserts).toHaveLength(0);
  });
  test('non-reçu : exige une KOMBOX désignée ou la confirmation explicite de toute l’expédition', async () => {
    const { db, inserts } = database([]);
    await expect(call(db, [], { declare_unreceived: true })).rejects.toMatchObject({ code: 'RELAY_RECEIPT_SCOPE_REQUIRED' });
    await call(db, [], { declare_unreceived: true, box_reference: 'BOX' });
    expect(inserts[0][5]).toBe(0);
    expect(inserts[0][8]).toBe('inc1');
    const other = database([]);
    await call(other.db, [], { declare_unreceived: true, confirm_whole_shipment: true });
    expect(other.inserts).toHaveLength(1);
  });
  test('non-reçu d’une KOMBOX inconnue de l’expédition : refusé', async () => {
    const { db, inserts } = database([]);
    await expect(call(db, [], { declare_unreceived: true, box_reference: 'AUTRE' })).rejects.toMatchObject({ code: 'RELAY_RECEIPT_BOX_NOT_IN_SHIPMENT' });
    expect(inserts).toHaveLength(0);
  });
  test('2 KOMBOX : recevoir la KOMBOX 1 laisse la KOMBOX 2 intacte (ni attestation, ni zéro)', async () => {
    const box2 = { ...expectedRow, unit_id: 'box2', unit_ref: 'BOX2', order_item_id: 'item2', product_name: 'Lampe', ordered: 3, in_box: 3 };
    const box1 = { ...expectedRow, in_box: 1 };
    const { db, inserts } = database([label(1)], [box1, box2]);
    const out = await call(db, ['KQ1_1']);
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toBe('item1');
    expect(inserts[0][2]).toBe('box1');
    expect(inserts[0][5]).toBe(1);
    expect(inserts.some((row) => row[1] === 'item2')).toBe(false);
    expect(out.receipts.map((r) => r.order_item_id)).toEqual(['item1']);
  });
  test('même ligne sur 2 KOMBOX : box 1 reçue seule (attestation additive par article et KOMBOX), box 2 plus tard', async () => {
    const box1 = { ...expectedRow, in_box: 2 };
    const box2 = { ...expectedRow, unit_id: 'box2', unit_ref: 'BOX2', in_box: 3 };
    const first = database([label(1), label(2)], [box1, box2]);
    await call(first.db, ['KQ1_1', 'ALIAS002']);
    expect(first.inserts).toHaveLength(1);
    expect(first.inserts[0].slice(1, 6)).toEqual(['item1', 'box1', RELAY, 2, 2]);
    const second = database([label(3, { box_unit_id: 'box2' }), label(4, { box_unit_id: 'box2' }), label(5, { box_unit_id: 'box2' })], [box1, box2]);
    await call(second.db, ['KQ1_3', 'KQ1_4', 'KQ1_5']);
    expect(second.inserts).toHaveLength(1);
    expect(second.inserts[0].slice(1, 6)).toEqual(['item1', 'box2', RELAY, 3, 3]);
  });
  test('une étiquette d’une autre KOMBOX de la même ligne n’est pas comptée dans la KOMBOX scannée seule', async () => {
    const box1 = { ...expectedRow, in_box: 2 };
    const box2 = { ...expectedRow, unit_id: 'box2', unit_ref: 'BOX2', in_box: 3 };
    const { db, inserts } = database([label(1)], [box1, box2]);
    await expect(call(db, ['KQ1_1'])).rejects.toMatchObject({ code: 'RELAY_RECEIPT_BOX_INCOMPLETE' });
    expect(inserts).toHaveLength(0);
  });
  test('mélange lines[] et scanned_labels, liste vide : refusé avant toute écriture', async () => {
    const { db } = database([]);
    await expect(receiveShipment({ market, actor, reference: 'INT-1', body: { proof_ref: 'abc123', scanned_labels: ['A'], lines: [] } }, db)).rejects.toMatchObject({ code: 'RELAY_RECEIPT_INVALID' });
    await expect(call(db, [])).rejects.toMatchObject({ code: 'RELAY_RECEIPT_INVALID' });
  });
});

test('V2 partial scan keeps the exact received ordinal, not the first expected unit', async () => {
  const {db,unitInserts}=database([label(2)],[{...expectedRow,order_ref:'KM-MO01-B7Q4X00'}],[{ordinal:2}]);
  const out=await call(db,['ALIAS002'],{close_with_gap:true});
  expect(unitInserts).toEqual([['o1','item1','receipt1',['L2']]]);
  expect(out.receipts[0].article_references).toEqual([{article_reference:'KM-MO01-B7Q4X02',article_short_reference:'B7Q4X02'}]);
});
test('V2 incomplete label mapping is refused before availability', async () => {
  const {db}=database([label(2)],[{...expectedRow,order_ref:'KM-MO01-B7Q4X00'}]);
  await expect(call(db,['ALIAS002'],{close_with_gap:true})).rejects.toMatchObject({code:'ORDER_REFERENCE_V2_RECEIPT_COVERAGE_INVALID'});
});
