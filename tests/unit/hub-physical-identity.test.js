/** @test-kind unit @test-runner jest @test-requires none
 * H3 (#3998) — réception d'une PO regroupée : reçu unique (HB-06), verrou des lignes (HB-07), erreur lisible (HB-07).
 */
'use strict';
const fs = require('fs');
const path = require('path');

jest.mock('../../services/hub-combox-destination-guard', () => ({}));
jest.mock('../../services/hub-physical-proof', () => ({}));
jest.mock('../../services/outbox-producer', () => ({}));
jest.mock('../../services/incident-write-service', () => ({}));

const { createPhysicalUnit } = require('../../services/hub-physical-identity');

test('KOMBOX market is bound after authorized creation custody and before packing', async () => {
  const marketId = '00000000-0000-0000-0000-000000000201';
  const actorId = '00000000-0000-0000-0000-000000000301';
  const unit = { id: '00000000-0000-0000-0000-000000000101', market_id: null };
  const bound = {...unit, market_id:marketId};
  const details = {operator_created:true,authorized_market_id:marketId};
  const db = {query:jest.fn().mockResolvedValueOnce({rows:[unit]}).mockResolvedValueOnce({rows:[{}]}).mockResolvedValueOnce({rows:[bound]})};
  expect(await createPhysicalUnit(db,{reference:'BOX-TEST',unitType:'MARKET_PARCEL',marketId,actorId,details})).toEqual(bound);
  expect(db.query).toHaveBeenNthCalledWith(1,expect.stringMatching(/INSERT INTO hub_physical_units[\s\S]*market_id[\s\S]*\$9/),['BOX-TEST','MARKET_PARCEL','RECEIVED',null,null,actorId,null,null,null]);
  expect(db.query).toHaveBeenNthCalledWith(2,expect.stringContaining('INSERT INTO hub_custody_events'),expect.arrayContaining([actorId,JSON.stringify({creation:true,...details})]));
  expect(db.query).toHaveBeenNthCalledWith(3,expect.stringContaining('UPDATE hub_physical_units SET market_id = $2 WHERE id = $1 AND market_id IS NULL'),[unit.id,marketId]);
  expect(db.query).toHaveBeenCalledTimes(3);
  const refused = {query:jest.fn().mockResolvedValueOnce({rows:[unit]}).mockResolvedValueOnce({rows:[{}]}).mockResolvedValueOnce({rows:[]})};
  await expect(createPhysicalUnit(refused,{reference:'BOX-TEST',unitType:'MARKET_PARCEL',marketId,actorId,details})).rejects.toMatchObject({code:'HUB_BOX_MARKET_UNRESOLVED'});
});

test('a supplier package cannot receive a market via the optional KOMBOX creation argument', async () => {
  const db = { query: jest.fn() };
  await expect(createPhysicalUnit(db, { reference: 'SUP-TEST', unitType: 'SUPPLIER_PACKAGE', marketId: '00000000-0000-0000-0000-000000000201' }))
    .rejects.toMatchObject({ code: 'HUB_BOX_MARKET_TYPE_INVALID' });
  expect(db.query).not.toHaveBeenCalled();
});

const src = fs.readFileSync(path.join(__dirname, '../../services/hub-physical-identity.js'), 'utf8');

describe('hub-physical-identity — réception regroupée', () => {
  test('HB-06 : le reçu des lignes vient de l\'unique fonction SQL, plus d\'un SUM local sur les placements RECEIVE', () => {
    expect(src).toMatch(/purchase_line_received_quantity\(pl\.id\) AS received/);
    expect(src).toMatch(/SELECT purchase_line_received_quantity\(\$1\) AS received/);
    expect(src).not.toMatch(/p\.operation_type = 'RECEIVE'\s*\n\s*\), 0\) AS received/);
  });

  test('HB-07 : verrouiller la PO avant les lignes et lire le reçu après les verrous', () => {
    const method = src.slice(
      src.indexOf('async function resolveGroupedLineEntries('),
      src.indexOf('// Un contenu déclaré', src.indexOf('async function resolveGroupedLineEntries('))
    );
    const poLock = method.indexOf('SELECT id, status FROM purchase_orders WHERE id=$1 FOR SHARE');
    const linesLock = method.lastIndexOf('FOR UPDATE OF pl');
    const receivedRead = method.indexOf('SELECT purchase_line_received_quantity($1) AS received');
    expect(poLock).toBeGreaterThanOrEqual(0);
    expect(linesLock).toBeGreaterThan(poLock);
    expect(receivedRead).toBeGreaterThan(linesLock);
    // Aucun JOIN simultané pouvant prendre la ligne avant la PO et créer 40P01.
    expect(method).not.toMatch(/FOR UPDATE OF pl FOR SHARE OF po/);
  });

  test('HB-07 : la garde base hub_allocation_overplaced devient HUB_ALLOCATION_OVERRECEIVED avec un message exploitable', () => {
    expect(src).toMatch(/hub_allocation_overplaced/);
    expect(src).toMatch(/fail\('HUB_ALLOCATION_OVERRECEIVED', 'Réception simultanée/);
  });
});

test('Le contrat SQL déclare les lectures et écritures des preuves QR existantes',()=>{
  const header=src.split('*/')[0];
  expect(header.match(/@db-read[^\n]*/)[0]).toContain('hub_scan_labels');
  expect(header.match(/@db-read[^\n]*/)[0]).toContain('hub_scan_label_box_scans');
  expect(header.match(/@db-write[^\n]*/)[0]).toContain('hub_scan_label_box_scans');
});

test('Hub Scan First : la ligne d’achat visée vient du serveur, jamais du manifeste envoyé par un client', () => {
  const { receiveSupplierPackage } = require('../../services/hub-physical-identity');
  const po = '00000000-0000-4000-8000-000000000001'; const sku = '00000000-0000-4000-8000-000000000002'; const line = '00000000-0000-4000-8000-000000000003';
  const lineFilter = async (extra) => {
    const db = { query: jest.fn(async (sql) => ({ rows: /SELECT id, (order_id, )?status FROM purchase_orders/.test(sql) ? [{ id: po, order_id: null, status: 'notified' }] : [] })) };
    await receiveSupplierPackage(db, { reference: 'R', ...extra }).catch(() => {});
    return db.query.mock.calls.find(([sql]) => /FOR UPDATE OF pl/.test(sql))[1][2];
  };
  return Promise.all([
    expect(lineFilter({ contents: [{ purchase_order_id: po, product_sku_id: sku, quantity: 1, purchase_line_id: line }] })).resolves.toBeNull(),
    expect(lineFilter({ contents: [{ purchase_order_id: po, product_sku_id: sku, quantity: 1 }], unitReceipt: { purchaseLineId: line } })).resolves.toBe(line),
  ]);
});
