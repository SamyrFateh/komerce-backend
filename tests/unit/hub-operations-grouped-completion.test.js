'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

jest.mock('../../db', () => ({ query: jest.fn(), withTransaction: jest.fn() }));
jest.mock('../../services/hub-physical-identity', () => {
  class HubPhysicalError extends Error {
    constructor(code, message) { super(message || code); this.code = code; }
  }
  return {
    HubPhysicalError,
    createPhysicalUnit: jest.fn(),
    receiveSupplierPackage: jest.fn(),
    receiveSupplierPackageArrival: jest.fn(),
    reconcileSupplierPackageContents: jest.fn(),
    revalidateQuarantinedInbound: jest.fn(),
    transitionPhysicalUnit: jest.fn(),
    moveAllocationQuantity: jest.fn(),
    recordPhysicalUnitOutcome: jest.fn(),
  };
});
const mockComplete = jest.fn().mockResolvedValue([]);
const mockCompleteUnit = jest.fn().mockResolvedValue([]);
jest.mock('../../services/purchasing-completion-service', () => ({
  completeOrdersAfterHubReceipt: (...a) => mockComplete(...a),
  completeOrdersForPhysicalUnit: (...a) => mockCompleteUnit(...a),
}));

const db = require('../../db');
const hubPhysical = require('../../services/hub-physical-identity');
const hubOps = require('../../services/hub-operations');

const PO1 = '00000000-0000-0000-0000-000000000301';
const MARKET = '00000000-0000-0000-0000-000000000201';
const U1 = '00000000-0000-0000-0000-000000000101';
const I1 = '00000000-0000-0000-0000-000000000401';
const allocations = [{ allocation: { order_id: 'o1', purchase_line_id: 'l1' }, quantity: 2 }];

beforeEach(() => {
  jest.clearAllMocks();
  db.withTransaction.mockImplementation(async (work) => work({
    query: jest.fn(async (sql, params) => {
      if (sql === 'SELECT id,market_id FROM purchase_orders WHERE id=ANY($1::uuid[]) ORDER BY id') {
        expect(params).toEqual([[PO1]]);
        return { rows: [{ id: PO1, market_id: MARKET }] };
      }
      if (sql === 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))') {
        expect(params).toEqual([JSON.stringify([MARKET, 'receipt', PO1])]);
        return { rows: [] };
      }
      if (sql.startsWith('SELECT actor_id,session_token FROM hub_task_leases') && sql.endsWith('FOR UPDATE')) {
        expect(params).toEqual([MARKET, 'receipt', PO1]);
        return { rows: [] };
      }
      throw new Error('Unexpected SQL: ' + sql);
    }),
  }));
});

describe('PR 7 — complétude d\'achat après COMMIT des réceptions Hub', () => {
  test('réception avec contenu : complétude déclenchée avec les allocations et l\'acteur', async () => {
    hubPhysical.receiveSupplierPackage.mockResolvedValue({ quarantined: false, allocations });
    const result = await hubOps.receiveSupplierPackageCommand({ contents: [{ purchase_order_id: PO1, quantity: 2 }] }, 'agent-1');
    expect(result.status).toBe(201);
    expect(mockComplete).toHaveBeenCalledWith(allocations, { actor: { id: 'agent-1' } });
  });

  test('réception mise en quarantaine : aucune complétude', async () => {
    hubPhysical.receiveSupplierPackage.mockResolvedValue({ quarantined: true, allocations: [] });
    const result = await hubOps.receiveSupplierPackageCommand({ contents: [{ purchase_order_id: PO1, quantity: 2 }] }, null);
    expect(result.status).toBe(202);
    expect(mockComplete).not.toHaveBeenCalled();
  });

  test('réconciliation à l\'ouverture : complétude déclenchée, sauf quarantaine', async () => {
    hubPhysical.reconcileSupplierPackageContents.mockResolvedValue({ quarantined: false, allocations });
    await hubOps.reconcileSupplierPackageCommand({ unit_id: U1, contents: [{ purchase_order_id: PO1, quantity: 2 }] }, 'agent-2');
    expect(mockComplete).toHaveBeenCalledWith(allocations, { actor: { id: 'agent-2' } });

    mockComplete.mockClear();
    hubPhysical.reconcileSupplierPackageContents.mockResolvedValue({ quarantined: true, allocations: [] });
    await hubOps.reconcileSupplierPackageCommand({ unit_id: U1, contents: [{ purchase_order_id: PO1, quantity: 2 }] }, null);
    expect(mockComplete).not.toHaveBeenCalled();
  });

  test('revalidation : complétude uniquement si l\'incident est résolu', async () => {
    hubPhysical.revalidateQuarantinedInbound.mockResolvedValue({ resolved: true, allocations });
    const ok = await hubOps.revalidateQuarantineCommand({ unit_id: U1, incident_id: I1 }, 'agent-3');
    expect(ok.status).toBe(200);
    expect(mockComplete).toHaveBeenCalledWith(allocations, { actor: { id: 'agent-3' } });

    mockComplete.mockClear();
    hubPhysical.revalidateQuarantinedInbound.mockResolvedValue({ resolved: false, reason: 'still wrong' });
    const ko = await hubOps.revalidateQuarantineCommand({ unit_id: U1, incident_id: I1 }, null);
    expect(ko.status).toBe(409);
    expect(mockComplete).not.toHaveBeenCalled();
  });
});

describe('H1 / HB-01 — rejeu d\'une réception', () => {
  test('même référence rejouée : la complétude des commandes de l\'unité est recalculée, sans nouvelle réception', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: U1, reference: 'SUP-REPLAY', unit_type: 'SUPPLIER_PACKAGE', state: 'RECEIVED' }] })
      .mockResolvedValueOnce({ rows: [{ purchase_order_id: PO1, product_sku_id: null, quantity: 2 }] });
    hubPhysical.receiveSupplierPackage.mockClear();
    const result = await hubOps.receiveSupplierPackageCommand({ reference: 'SUP-REPLAY', contents: [{ purchase_order_id: PO1, quantity: 2 }] }, 'agent-9');
    expect(result.status).toBe(200);
    expect(hubPhysical.receiveSupplierPackage).not.toHaveBeenCalled();
    expect(mockCompleteUnit).toHaveBeenCalledWith(U1, { actor: { id: 'agent-9' } });
  });
});
