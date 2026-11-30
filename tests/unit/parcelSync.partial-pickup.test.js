/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

jest.mock('../../utils/logger', () => ({
  child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

const mockTransitionOrderStatus = jest.fn();
jest.mock('../../services/order-status-machine', () => ({
  transitionOrderStatus: (...args) => mockTransitionOrderStatus(...args),
}));

jest.mock('../../db', () => ({ query: jest.fn() }));
const mockProjectCollectedPickupQuantities = jest.fn();
jest.mock('../../services/scan-engine', () => ({
  projectCollectedPickupQuantities: (...args) => mockProjectCollectedPickupQuantities(...args),
}));

const { syncScanToParcels } = require('../../utils/parcelSync');

describe('parcelSync — retrait partiel ciblé', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('target_one_available collecte exactement le premier parcel AVAILABLE puis recalcule le parent', async () => {
    const client = { query: jest.fn() };
    client.query.mockImplementation((sql, params) => {
      if (sql.includes("status = 'available'") && sql.includes('FOR UPDATE')) {
        return Promise.resolve({ rows: [{ id: 'p-local', status: 'available', reference: 'PAR-LOCAL' }] });
      }
      if (sql.includes('SELECT status, type FROM parcels')) {
        return Promise.resolve({ rows: [
          { status: 'collected', type: 'partial' },
          { status: 'in_transit', type: 'standard' },
        ] });
      }
      return Promise.resolve({ rows: [] });
    });
    mockTransitionOrderStatus.mockResolvedValue({ success: true, newStatus: 'available' });

    const result = await syncScanToParcels({
      order_id: 'o1',
      step: 'collected',
      scan_id: 's1',
      target_one_available: true,
      scanned_by: 'agent1',
      notes: 'retrait',
    }, client);

    expect(result).toEqual(expect.objectContaining({
      synced: true,
      parcelsUpdated: 1,
      orderStatus: 'available',
      parcelId: 'p-local',
      parcelReference: 'PAR-LOCAL',
    }));
    const updateParcel = client.query.mock.calls.find(([sql]) =>
      sql.includes('UPDATE parcels')
    );
    expect(updateParcel[1][1]).toBe('p-local');
    expect(mockProjectCollectedPickupQuantities).toHaveBeenCalledWith(client, 'p-local');
  });

  test('un refus de projection empêche toute transition de colis', async () => {
    const client = { query: jest.fn(async sql => {
      if (sql.includes("status = 'available'") && sql.includes('FOR UPDATE')) {
        return { rows: [{ id:'p-local', status:'available', reference:'P-LOCAL' }] };
      }
      return { rows: [] };
    }) };
    mockProjectCollectedPickupQuantities.mockRejectedValueOnce(new Error('PICKUP_PHYSICAL_QUANTITY_INVALID'));
    await expect(syncScanToParcels({
      order_id:'o1', step:'collected', scan_id:'s1', target_one_available:true
    },client)).rejects.toThrow('PICKUP_PHYSICAL_QUANTITY_INVALID');
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE parcels'))).toBe(false);
  });

  test('distingue aucun parcel prêt de la commande legacy sans parcel', async () => {
    const withRemaining = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'p-transit' }] }),
    };
    const noParcels = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] }),
    };

    await expect(syncScanToParcels({
      order_id: 'o1', step: 'collected', scan_id: 's1', target_one_available: true,
    }, withRemaining)).resolves.toEqual(expect.objectContaining({
      synced: false, reason: 'no_available_parcel',
    }));

    await expect(syncScanToParcels({
      order_id: 'o2', step: 'collected', scan_id: 's2', target_one_available: true,
    }, noParcels)).resolves.toEqual(expect.objectContaining({
      synced: false, reason: 'no_parcels',
    }));
  });
});

describe('parcelSync — V35 remise d\'un colis précis (session de retrait)', () => {
  test('target_parcel_id restreint la sélection du colis AVAILABLE à ce colis', async () => {
    const client = { query: jest.fn() };
    client.query.mockImplementation((sql) => {
      if (sql.includes("status = 'available'") && sql.includes('FOR UPDATE')) {
        return Promise.resolve({ rows: [{ id: 'p-target', status: 'available', reference: 'PAR-T' }] });
      }
      if (sql.includes('SELECT status, type FROM parcels')) return Promise.resolve({ rows: [{ status: 'collected', type: 'standard' }] });
      return Promise.resolve({ rows: [] });
    });
    mockTransitionOrderStatus.mockResolvedValue({ success: true, newStatus: 'collected' });
    await syncScanToParcels({ order_id: 'o1', step: 'collected', scan_id: 's1', target_one_available: true,
      target_parcel_id: 'p-target' }, client);
    const select = client.query.mock.calls.find(([sql]) => sql.includes("status = 'available'") && sql.includes('FOR UPDATE'));
    expect(select[0]).toContain('$2::uuid IS NULL OR p.id = $2::uuid');
    expect(select[1]).toEqual(['o1', 'p-target']);
  });
});
