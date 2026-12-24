'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

jest.mock('../../db', () => ({
  query: jest.fn(),
  withTransaction: jest.fn(),
}));

// Idempotence : par défaut aucune réception antérieure pour la référence (lecture isolée, sans base).
jest.mock('../../services/hub-receive-idempotency', () => {
  const actual = jest.requireActual('../../services/hub-receive-idempotency');
  return { ...actual, findPriorReception: jest.fn().mockResolvedValue(null) };
});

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

const db = require('../../db');
const hubPhysical = require('../../services/hub-physical-identity');
const hubOps = require('../../services/hub-operations');
const idempotency = require('../../services/hub-receive-idempotency');

const U1 = '00000000-0000-0000-0000-000000000101';
const U2 = '00000000-0000-0000-0000-000000000102';
const A1 = '00000000-0000-0000-0000-000000000201';
const PO1 = '00000000-0000-0000-0000-000000000301';
const I1 = '00000000-0000-0000-0000-000000000401';

function clientWithUnit(unit) {
  return { query: jest.fn(async (sql, params) => {
    const text = String(sql);
    // Persisted PO scope and no active lease: exercise the real transaction guard.
    if (text.includes('SELECT id,market_id FROM purchase_orders WHERE id=ANY'))
      return { rows: params[0].map(id => ({ id, market_id: A1 })) };
    if (text.includes('pg_advisory_xact_lock') || text.includes('FROM hub_task_leases'))
      return { rows: [] };
    return { rows: unit ? [unit] : [] };
  }) };
}

beforeEach(() => {
  jest.clearAllMocks();
  db.withTransaction.mockImplementation(async (work) => work(clientWithUnit(null)));
});

test('legacy /hub/scan is fail-closed and performs no DB mutation', async () => {
  const result = await hubOps.receiveParcel('LEGACY', 'u1');
  expect(result.status).toBe(410);
  expect(result.body.code).toBe('HUB_LEGACY_PARCEL_SCAN_DISABLED');
  expect(db.withTransaction).not.toHaveBeenCalled();
});

test('legacy batch scan is fail-closed', async () => {
  const result = await hubOps.batchScan(['P1'], 'u1');
  expect(result.status).toBe(410);
  expect(result.body.code).toBe('HUB_LEGACY_BATCH_SCAN_DISABLED');
});

test('canonical supplier receiving forwards exact multi-PO manifest to HUB-001', async () => {
  hubPhysical.receiveSupplierPackage.mockResolvedValue({ quarantined: false, unit: { id: U1 } });
  const tx = clientWithUnit(null);
  db.withTransaction.mockImplementation(async (work) => work(tx));

  const result = await hubOps.receiveSupplierPackageCommand({
    reference: 'SUP-MIX-001',
    external_ref: 'TRACK-1',
    location_ref: 'HUB-DXB-A1',
    contents: [
      { purchase_order_id: PO1, quantity: 1 },
      { purchase_order_id: '00000000-0000-0000-0000-000000000302', quantity: 2 },
    ],
  }, 'user-1');

  expect(result.status).toBe(201);
  expect(hubPhysical.receiveSupplierPackage).toHaveBeenCalledWith(tx, expect.objectContaining({
    reference: 'SUP-MIX-001',
    actorId: 'user-1',
    contents: [
      { purchase_order_id: PO1, quantity: 1 },
      { purchase_order_id: '00000000-0000-0000-0000-000000000302', quantity: 2 },
    ],
  }));
});


test('canonical supplier receiving forwards product_sku_id for grouped purchase orders and rejects a malformed one', async () => {
  hubPhysical.receiveSupplierPackage.mockResolvedValue({ quarantined: false, unit: { id: U1 } });
  const tx = clientWithUnit(null);
  db.withTransaction.mockImplementation(async (work) => work(tx));
  const SKU = '00000000-0000-0000-0000-000000000501';

  const ok = await hubOps.receiveSupplierPackageCommand({
    reference: 'SUP-GROUP-001',
    contents: [{ purchase_order_id: PO1, product_sku_id: SKU, quantity: 3 }],
  }, 'user-1');
  expect(ok.status).toBe(201);
  expect(hubPhysical.receiveSupplierPackage).toHaveBeenCalledWith(tx, expect.objectContaining({
    contents: [{ purchase_order_id: PO1, product_sku_id: SKU, quantity: 3 }],
  }));

  const bad = await hubOps.receiveSupplierPackageCommand({
    reference: 'SUP-GROUP-002',
    contents: [{ purchase_order_id: PO1, product_sku_id: 'pas-un-uuid', quantity: 1 }],
  }, 'user-1');
  expect(bad.status).toBe(400);
});

test('reconciliation forwards product_sku_id when declared', async () => {
  hubPhysical.reconcileSupplierPackageContents.mockResolvedValue({ quarantined: false });
  const tx = clientWithUnit(null);
  db.withTransaction.mockImplementation(async (work) => work(tx));
  const SKU = '00000000-0000-0000-0000-000000000501';

  const result = await hubOps.reconcileSupplierPackageCommand({
    unit_id: U1,
    contents: [{ purchase_order_id: PO1, product_sku_id: SKU, quantity: 1 }],
  }, 'user-1');
  expect(result.status).toBe(200);
  expect(hubPhysical.reconcileSupplierPackageContents).toHaveBeenCalledWith(tx, expect.objectContaining({
    contents: [{ purchase_order_id: PO1, product_sku_id: SKU, quantity: 1 }],
  }));
});


test('light supplier arrival can be registered from KOM-IN without opening the parcel', async () => {
  hubPhysical.receiveSupplierPackageArrival.mockResolvedValue({
    unit: { id: U1, reference: 'KOM-RCV-001', state: 'RECEIVED' },
    reconciliation_pending: true,
  });
  const tx = clientWithUnit(null);
  db.withTransaction.mockImplementation(async (work) => work(tx));

  const result = await hubOps.receiveSupplierPackageCommand({
    komerce_inbound_tag: 'KOM-IN-00000000000000000000000000000301',
    tracking_ref: 'TRACK-1',
  }, 'user-1');

  expect(result.status).toBe(201);
  expect(result.body.reconciliation_mode).toBe('PRE_RECONCILED_TAG');
  expect(hubPhysical.receiveSupplierPackageArrival).toHaveBeenCalledWith(tx, expect.objectContaining({
    expectedPurchaseOrderId: PO1,
    inboundTag: 'KOM-IN-00000000000000000000000000000301',
    externalRef: 'TRACK-1',
  }));
  expect(hubPhysical.receiveSupplierPackage).not.toHaveBeenCalled();
});

test('arrival without supplier cooperation remains receivable and unreconciled', async () => {
  hubPhysical.receiveSupplierPackageArrival.mockResolvedValue({
    unit: { id: U1, reference: 'KOM-RCV-002', state: 'RECEIVED' },
    reconciliation_pending: true,
  });
  const result = await hubOps.receiveSupplierPackageCommand({ tracking_ref: 'UNKNOWN-TRACK' }, 'user-1');
  expect(result.status).toBe(201);
  expect(result.body.reconciliation_mode).toBe('UNRECONCILED');
});

test('opening reconciliation records actual content before quality check', async () => {
  hubPhysical.reconcileSupplierPackageContents.mockResolvedValue({
    quarantined: false,
    unit: { id: U1, state: 'IDENTIFIED' },
  });
  const result = await hubOps.reconcileSupplierPackageCommand({
    unit_id: U1,
    contents: [{ purchase_order_id: PO1, quantity: 1 }],
  }, 'user-1');

  expect(result.status).toBe(200);
  expect(hubPhysical.reconcileSupplierPackageContents).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    unitId: U1,
    contents: [{ purchase_order_id: PO1, quantity: 1 }],
  }));
});

test('retire la création numérique de sac client dans le writer HUB-001, sans transaction', async () => {
  const byOrder = await hubOps.createOperatorUnitCommand({ unit_type: 'HANDLING_UNIT', order_id: U1 }, 'user-1');
  const byPlan = await hubOps.createOperatorUnitCommand({ unit_type: 'HANDLING_UNIT', bag_plan: [{ order_item_id: I1, quantity: 1 }] }, 'user-1');
  for (const response of [byOrder, byPlan]) {
    expect(response.status).toBe(410);
    expect(response.body.code).toBe('HUB_CUSTOMER_BAG_RETIRED');
  }
  expect(db.withTransaction).not.toHaveBeenCalled();
  expect(hubPhysical.createPhysicalUnit).not.toHaveBeenCalled();
});

test('operator labels default to KOM-ITEM and KOM-BOX identities', async () => {
  hubPhysical.createPhysicalUnit
    .mockResolvedValueOnce({ id: U1, reference: 'KOM-ITEM-ABC', unit_type: 'HANDLING_UNIT', state: 'RECEIVED' })
    .mockResolvedValueOnce({ id: U2, reference: 'KOM-BOX-XYZ', unit_type: 'MARKET_PARCEL', state: 'RECEIVED' });

  const item = await hubOps.createOperatorUnitCommand({ unit_type: 'HANDLING_UNIT' }, 'user-1');
  const box = await hubOps.createOperatorUnitCommand({ unit_type: 'MARKET_PARCEL' }, 'user-1');

  expect(item.body.label.kind).toBe('KOM-ITEM');
  expect(box.body.label.kind).toBe('KOM-BOX');
  expect(hubPhysical.createPhysicalUnit).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({
    unitType: 'HANDLING_UNIT',
    reference: expect.stringMatching(/^KOM-ITEM-/),
  }));
  expect(hubPhysical.createPhysicalUnit).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({
    unitType: 'MARKET_PARCEL',
    reference: expect.stringMatching(/^KOM-BOX-/),
  }));
});

test('operator KOMBOX creation binds the selected workshop to its initial custody event', async () => {
  hubPhysical.createPhysicalUnit.mockResolvedValue({ id: U2, reference: 'KOM-BOX-WORKSHOP', unit_type: 'MARKET_PARCEL', state: 'RECEIVED' });
  const workshop = { market_id: A1, relay: 'AJ01', rail: 'SEA_STANDARD' };
  const result = await hubOps.createOperatorUnitCommand({ unit_type: 'MARKET_PARCEL' }, 'user-1', {
    idempotencyKey: 'workshop-create-1', idempotencyScope: A1, marketId: A1, workshop,
  });

  expect(result.status).toBe(201);
  expect(hubPhysical.createPhysicalUnit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    unitType: 'MARKET_PARCEL',
    marketId: A1,
    details: expect.objectContaining({ operator_created: true, workshop }),
  }));
});

test('scoped KOMBOX persists market even without workshop and ignores forged payload market', async () => {
  hubPhysical.createPhysicalUnit.mockResolvedValue({ id: U2, reference: 'BOX', market_id: A1 });
  const result = await hubOps.createOperatorUnitCommand(
    { unit_type: 'MARKET_PARCEL', market_id: U1 }, 'user-1', { marketId: A1 });
  expect(result.status).toBe(201);
  expect(hubPhysical.createPhysicalUnit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ marketId: A1 }));
});

test('scoped KOMBOX rejects contradictory workshop or idempotency scope before transaction', async () => {
  for (const options of [{ marketId: A1, workshop: { market_id: U1 } }, { marketId: A1, idempotencyScope: U1 }]) {
    const result = await hubOps.createOperatorUnitCommand({ unit_type: 'MARKET_PARCEL' }, 'user-1', options);
    expect(result.status).toBe(400);
    expect(result.body.code).toBe('HUB_BOX_MARKET_MISMATCH');
  }
  expect(db.withTransaction).not.toHaveBeenCalled();
  expect(hubPhysical.createPhysicalUnit).not.toHaveBeenCalled();
});

test.each([A1, null, U1])('scoped KOMBOX idempotent replay checks persisted market %s', async (storedMarket) => {
  const payload = { unit_type: 'MARKET_PARCEL', reference: 'BOX-REPLAY' };
  const fingerprint = require('crypto').createHash('sha256').update(JSON.stringify({
    unit_type: 'MARKET_PARCEL', reference: 'BOX-REPLAY', order_id: null, bag_plan: null,
    external_ref: null, location_ref: null,
  })).digest('hex');
  const tx = { query: jest.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
    rows: [{ id: U2, reference: 'BOX-REPLAY', market_id: storedMarket, request_fingerprint: fingerprint }],
  }) };
  db.withTransaction.mockImplementation(async (work) => work(tx));
  const result = await hubOps.createOperatorUnitCommand(payload, 'user-1', {
    marketId: A1, idempotencyScope: A1, idempotencyKey: 'same-key',
  });
  expect(hubPhysical.createPhysicalUnit).not.toHaveBeenCalled();
  if (storedMarket === A1) {
    expect(result.status).toBe(200);
    expect(result.body.replayed).toBe(true);
    expect(result.body.physical_unit.id).toBe(U2);
  } else {
    expect(result.status).toBe(409);
    expect(result.body.code).toBe('HUB_BOX_MARKET_UNRESOLVED');
  }
});

test('quarantined receiving returns 202 and preserves incident result', async () => {
  hubPhysical.receiveSupplierPackage.mockResolvedValue({ quarantined: true, unit: { id: U1 }, incident: { id: I1 } });
  const result = await hubOps.receiveSupplierPackageCommand({
    reference: 'SUP-BAD-001',
    contents: [{ purchase_order_id: PO1, quantity: 1 }],
  }, 'user-1');
  expect(result.status).toBe(202);
  expect(result.body.incident.id).toBe(I1);
});

test('receipt with an active foreign reservation refuses before physical writer', async () => {
  const tx = clientWithUnit(null);
  const original = tx.query.getMockImplementation();
  tx.query.mockImplementation(async (sql, params) => String(sql).includes('FROM hub_task_leases')
    ? { rows: [{ actor_id: 'other-actor', session_token: U2 }] } : original(sql, params));
  db.withTransaction.mockImplementation(async work => work(tx));
  const result = await hubOps.receiveSupplierPackageCommand({
    reference: 'SUP-LEASE-REFUSAL', contents: [{ purchase_order_id: PO1, quantity: 1 }],
  }, 'user-1');
  expect(result.status).toBe(409);
  expect(result.body.code).toBe('HUB_TASK_LEASE_REQUIRED');
  expect(hubPhysical.receiveSupplierPackage).not.toHaveBeenCalled();
});

test('invalid receipt quantity fails before HUB-001 call', async () => {
  const result = await hubOps.receiveSupplierPackageCommand({
    reference: 'SUP-BAD-QTY',
    contents: [{ purchase_order_id: PO1, quantity: 0 }],
  }, 'user-1');
  expect(result.status).toBe(400);
  expect(hubPhysical.receiveSupplierPackage).not.toHaveBeenCalled();
});

test('operator can create only HANDLING_UNIT or MARKET_PARCEL', async () => {
  hubPhysical.createPhysicalUnit.mockResolvedValue({ id: U1, unit_type: 'MARKET_PARCEL', state: 'RECEIVED' });
  const ok = await hubOps.createOperatorUnitCommand({ reference: 'MP-1', unit_type: 'MARKET_PARCEL' }, 'user-1');
  expect(ok.status).toBe(201);

  const denied = await hubOps.createOperatorUnitCommand({ reference: 'SUP-1', unit_type: 'SUPPLIER_PACKAGE' }, 'user-1');
  expect(denied.status).toBe(400);
});

test('operator transition cannot skip nominal custody sequence', async () => {
  const tx = clientWithUnit({ id: U1, unit_type: 'MARKET_PARCEL', state: 'RECEIVED' });
  db.withTransaction.mockImplementation(async (work) => work(tx));

  const denied = await hubOps.transitionOperatorUnitCommand({ unit_id: U1, to_state: 'PACKED' }, 'user-1');
  expect(denied.status).toBe(400);
  expect(denied.body.code).toBe('HUB_OPERATOR_TRANSITION_FORBIDDEN');
  expect(hubPhysical.transitionPhysicalUnit).not.toHaveBeenCalled();
});

test('operator transition advances exactly one state', async () => {
  const tx = clientWithUnit({ id: U1, unit_type: 'HANDLING_UNIT', state: 'RECEIVED' });
  db.withTransaction.mockImplementation(async (work) => work(tx));
  hubPhysical.transitionPhysicalUnit.mockResolvedValue({ noop: false, unit: { id: U1, state: 'IDENTIFIED' } });

  const result = await hubOps.transitionOperatorUnitCommand({ unit_id: U1, to_state: 'IDENTIFIED' }, 'user-1');
  expect(result.status).toBe(200);
  expect(hubPhysical.transitionPhysicalUnit).toHaveBeenCalledWith(tx, expect.objectContaining({
    unitId: U1, toState: 'IDENTIFIED', actorId: 'user-1',
  }));
});

test('PACKED requires a MARKET_PARCEL', async () => {
  const tx = clientWithUnit({ id: U1, unit_type: 'HANDLING_UNIT', state: 'PICKED' });
  db.withTransaction.mockImplementation(async (work) => work(tx));
  const result = await hubOps.packParcel(U1, 'user-1');
  expect(result.status).toBe(400);
  expect(result.body.code).toBe('HUB_OPERATOR_OUTBOUND_TYPE_REQUIRED');
});

test('pack is PICKED → PACKED on the exact physical unit', async () => {
  const tx = clientWithUnit({ id: U1, unit_type: 'MARKET_PARCEL', state: 'PICKED' });
  db.withTransaction.mockImplementation(async (work) => work(tx));
  hubPhysical.transitionPhysicalUnit.mockResolvedValue({ unit: { id: U1, unit_type: 'MARKET_PARCEL', state: 'PACKED' } });

  const result = await hubOps.packParcel(U1, 'user-1', 'BOX-1', 'ok');
  expect(result.status).toBe(200);
  expect(hubPhysical.transitionPhysicalUnit).toHaveBeenCalledWith(tx, expect.objectContaining({ unitId: U1, toState: 'PACKED' }));
});

test('seal is strictly PACKED → DISPATCHED and never order-scoped', async () => {
  const tx = clientWithUnit({ id: U1, unit_type: 'MARKET_PARCEL', state: 'PACKED' });
  db.withTransaction.mockImplementation(async (work) => work(tx));
  hubPhysical.transitionPhysicalUnit.mockResolvedValue({ unit: { id: U1, unit_type: 'MARKET_PARCEL', state: 'DISPATCHED' } });

  const result = await hubOps.sealParcel(U1, 'user-1', 'sealed');
  expect(result.status).toBe(200);
  expect(hubPhysical.transitionPhysicalUnit).toHaveBeenCalledWith(tx, expect.objectContaining({ unitId: U1, toState: 'DISPATCHED' }));
});

test('SPLIT/MERGE/REPACK command passes only physical placement identifiers', async () => {
  hubPhysical.moveAllocationQuantity.mockResolvedValue({ operation_id: 'op1', operation_type: 'SPLIT' });
  const tx = clientWithUnit(null);
  db.withTransaction.mockImplementation(async (work) => work(tx));

  const result = await hubOps.moveAllocationCommand({
    from_unit_id: U1,
    to_unit_id: U2,
    allocation_id: A1,
    quantity: 1,
    operation_type: 'SPLIT',
  }, 'user-1');
  expect(result.status).toBe(200);
  expect(hubPhysical.moveAllocationQuantity).toHaveBeenCalledWith(tx, expect.objectContaining({
    fromUnitId: U1,
    toUnitId: U2,
    allocationId: A1,
    quantity: 1,
    operationType: 'SPLIT',
  }));
});

test('V42 C9 : le retrait KOMBOX refuse des identifiants invalides avant toute écriture', async () => {
  expect((await hubOps.removeFromBoxCommand({ box_unit_id: 'x', allocation_id: A1 }, 'user-1')).status).toBe(400);
  expect((await hubOps.removeFromBoxCommand({ box_unit_id: U1, allocation_id: 'y' }, 'user-1')).status).toBe(400);
  expect(db.withTransaction).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ removed: true }));
});

test('quarantine revalidation delegates to F3-backed HUB-001 boundary', async () => {
  hubPhysical.revalidateQuarantinedInbound.mockResolvedValue({ resolved: true, unit: { id: U1, state: 'RECEIVED' } });
  const result = await hubOps.revalidateQuarantineCommand({ unit_id: U1, incident_id: I1 }, 'user-1');
  expect(result.status).toBe(200);
  expect(hubPhysical.revalidateQuarantinedInbound).toHaveBeenCalled();
});

test('physical outcome delegates atomically to HUB-001/F0 boundary', async () => {
  hubPhysical.recordPhysicalUnitOutcome.mockResolvedValue({ noop: false, unit: { id: U1 }, outbox_event_id: 'ev1' });
  const result = await hubOps.recordPhysicalOutcomeCommand({ unit_id: U1, outcome_type: 'LOST' }, 'user-1');
  expect(result.status).toBe(200);
  expect(hubPhysical.recordPhysicalUnitOutcome).toHaveBeenCalled();
});


describe('réception fournisseur — idempotence de la référence', () => {
  const content = [{ purchase_order_id: PO1, quantity: 2 }];

  beforeEach(() => { idempotency.findPriorReception.mockResolvedValue(null); });

  test('même référence + même contenu : déjà traité, aucune nouvelle réception', async () => {
    idempotency.findPriorReception.mockResolvedValueOnce({
      unit: { id: U1, reference: 'SUP-REPLAY', state: 'RECEIVED' },
      contents: [{ purchase_order_id: PO1, product_sku_id: null, quantity: 2 }],
    });
    hubPhysical.receiveSupplierPackage.mockClear();

    const result = await hubOps.receiveSupplierPackageCommand({ reference: 'SUP-REPLAY', contents: content }, 'user-1');

    expect(result.status).toBe(200);
    expect(result.body).toEqual(expect.objectContaining({ idempotent_replay: true, quarantined: false }));
    expect(hubPhysical.receiveSupplierPackage).not.toHaveBeenCalled();
  });

  test('même référence + contenu différent : conflit contrôlé 409, aucune mutation', async () => {
    idempotency.findPriorReception.mockResolvedValueOnce({
      unit: { id: U1, reference: 'SUP-REPLAY', state: 'RECEIVED' },
      contents: [{ purchase_order_id: PO1, product_sku_id: null, quantity: 1 }],
    });
    hubPhysical.receiveSupplierPackage.mockClear();

    const result = await hubOps.receiveSupplierPackageCommand({ reference: 'SUP-REPLAY', contents: content }, 'user-1');

    expect(result.status).toBe(409);
    expect(result.body.code).toBe('HUB_RECEPTION_REFERENCE_CONFLICT');
    expect(hubPhysical.receiveSupplierPackage).not.toHaveBeenCalled();
  });

  test('course concurrente (violation d’unicité) : relecture et réponse contrôlée, jamais un 500', async () => {
    const duplicate = Object.assign(new Error('duplicate key'), { code: '23505' });
    db.withTransaction.mockRejectedValueOnce(duplicate);
    idempotency.findPriorReception
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        unit: { id: U1, reference: 'SUP-RACE', state: 'RECEIVED' },
        contents: [{ purchase_order_id: PO1, product_sku_id: null, quantity: 2 }],
      });

    const result = await hubOps.receiveSupplierPackageCommand({ reference: 'SUP-RACE', contents: content }, 'user-1');

    expect(result.status).toBe(200);
    expect(result.body.idempotent_replay).toBe(true);
  });

  test('sans référence fournie : aucune recherche d’antériorité (référence générée)', async () => {
    hubPhysical.receiveSupplierPackage.mockResolvedValue({ quarantined: false, unit: { id: U1 } });
    db.withTransaction.mockImplementation(async (work) => work(clientWithUnit(null)));
    idempotency.findPriorReception.mockClear();

    await hubOps.receiveSupplierPackageCommand({ contents: content }, 'user-1');

    expect(idempotency.findPriorReception).not.toHaveBeenCalled();
  });
});
