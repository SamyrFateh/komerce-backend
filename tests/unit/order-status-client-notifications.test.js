'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const mockQuery = jest.fn();
const mockReconcile = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));
jest.mock('../../utils/logger', () => ({ child: () => ({ info: jest.fn(), error: jest.fn() }) }));
jest.mock('../../services/product-admin-service', () => ({ adjustStock: jest.fn() }));
jest.mock('../../services/customs-shipment-service', () => ({
  isCustomsDeclaredForOrder: jest.fn().mockResolvedValue({ allowed: true }),
  confirmCustomsShipmentsForOrder: jest.fn().mockResolvedValue({ confirmed: 0, shipments: [] }),
}));
jest.mock('../../services/client-notification-service', () => ({
  reconcileOrderMilestonesForUser: (...args) => mockReconcile(...args),
}));
const { transitionOrderStatus } = require('../../services/order-status-machine');

beforeEach(() => {
  jest.clearAllMocks();
  mockReconcile.mockResolvedValue(null);
});

test('projette une seule notification essentielle après passage disponible', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'order-1', status: 'in_transit', payment_mode: 'wallet', relais_id: 'relay-1',
      pickup_secret_hash: 'already-generated', user_id: 'user-1', reference: 'K7A78R6', relais_name: 'Moroni',
    }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  const result = await transitionOrderStatus({
    orderId: 'order-1', newStatus: 'available', actor: { id: 'admin-1', role: 'admin' }, source: 'patch',
  });
  expect(result.success).toBe(true);
  expect(mockReconcile).toHaveBeenCalledWith('user-1', expect.objectContaining({orderId:'order-1'}));
});

test('projette le statut final quand le colis est retiré', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'order-1', status: 'available', payment_mode: 'wallet', relais_id: 'relay-1',
      pickup_secret_hash: 'hash', user_id: 'user-1', reference: 'K7A78R6', relais_name: 'Moroni',
    }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  await transitionOrderStatus({
    orderId: 'order-1', newStatus: 'collected', actor: { id: 'relay-1', role: 'agent_relais' }, source: 'patch',
  });
  expect(mockReconcile).toHaveBeenCalledWith('user-1', expect.objectContaining({orderId:'order-1'}));
});

test.each([
  ['ordered', 'preparation'],
  ['preparation', 'shipped'],
])('projette aussi le passage %s vers %s', async (previousStatus, newStatus) => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'order-1', status: previousStatus, payment_mode: 'wallet', relais_id: 'relay-1',
      pickup_secret_hash: 'hash', user_id: 'user-1', reference: 'K7A78R6', relais_name: 'Moroni',
    }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  await transitionOrderStatus({
    orderId: 'order-1', newStatus, actor: { id: 'admin-1', role: 'admin' }, source: 'patch',
  });
  expect(mockReconcile).toHaveBeenCalledWith('user-1', expect.objectContaining({orderId:'order-1'}));
});
