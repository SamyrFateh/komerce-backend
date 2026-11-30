'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V35: collectPickupUnits is the only writer of qty_collected for a partial handover (atomic, bounded by received).
 */
jest.mock('../../db', () => ({ query: jest.fn() }));
const { collectPickupUnits } = require('../../services/scan-engine');

function client(lines, done) {
  const updates = [];
  return { updates, query: jest.fn(async (sql, a) => {
    if (sql.includes('FROM parcel_items pi JOIN parcels p')) return { rows: lines.map(l => ({ ...l })) };
    if (sql.includes('UPDATE parcel_items SET qty_collected = qty_collected + $2')) { updates.push([a[0], a[1]]); return { rows: [] }; }
    if (sql.includes('bool_and')) return { rows: done };
    return { rows: [] };
  }) };
}

describe('collectPickupUnits', () => {
  test('répartit sur les lignes disponibles sans dépasser la quantité reçue', async () => {
    const c = client([
      { id: 'pi1', parcel_id: 'p1', order_item_id: 'it', qty_received: 3, qty_collected: 2 },
      { id: 'pi2', parcel_id: 'p2', order_item_id: 'it', qty_received: 2, qty_collected: 0 },
    ], [{ parcel_id: 'p1', complete: false }, { parcel_id: 'p2', complete: false }]);
    const out = await collectPickupUnits(c, [{ order_item_id: 'it', quantity: 2 }]);
    expect(c.updates).toEqual([['pi1', 1], ['pi2', 1]]);
    expect(out).toEqual({ touchedParcelIds: ['p1', 'p2'], completedParcelIds: [] });
  });
  test('un colis dont tous les articles sont remis en totalité est signalé complet', async () => {
    const c = client([{ id: 'pi1', parcel_id: 'p1', order_item_id: 'it', qty_received: 3, qty_collected: 0 }], [{ parcel_id: 'p1', complete: true }]);
    expect((await collectPickupUnits(c, [{ order_item_id: 'it', quantity: 3 }])).completedParcelIds).toEqual(['p1']);
  });
  test('au-delà des unités disponibles : refus PICKUP_UNITS_NOT_AVAILABLE', async () => {
    const c = client([{ id: 'pi1', parcel_id: 'p1', order_item_id: 'it', qty_received: 1, qty_collected: 1 }], []);
    await expect(collectPickupUnits(c, [{ order_item_id: 'it', quantity: 1 }])).rejects.toMatchObject({ code: 'PICKUP_UNITS_NOT_AVAILABLE' });
  });
  test('liste invalide refusée', async () => {
    await expect(collectPickupUnits(client([], []), [{ order_item_id: 'it', quantity: 0 }])).rejects.toThrow('PICKUP_UNITS_INVALID');
  });
});
