'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const mockDbQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockDbQuery(...args) }));

const mockAdmin = {
  reactivateExpiredSnoozes: jest.fn(),
  listSignals: jest.fn(),
  getStats: jest.fn(),
  familyForType: jest.fn(type => type === 'stock_rupture' || type === 'best_seller_local_unavailable' ? 'sourcing' : 'ops'),
  acknowledgeByRef: jest.fn(),
  snoozeByRef: jest.fn(),
  resolveByRef: jest.fn(),
  isAutoResolved: jest.fn(type => type === 'parcel_blocked'),
  normalizeResolutionNote: jest.fn(note => (typeof note === 'string' && note.trim().length >= 3 ? note.trim() : null)),
};
jest.mock('../../services/signal-admin-service', () => mockAdmin);

const mockGenerateSignals = jest.fn();
jest.mock('../../services/signal-service', () => ({ generateSignals: (...args) => mockGenerateSignals(...args) }));

const mockCurrency = {
  getMarketCurrency: jest.fn(), projectAmount: jest.fn(), roundToMinorUnit: jest.fn(), formatAmount: jest.fn(),
};
jest.mock('../../utils/currency', () => mockCurrency);
const workspace = require('../../services/action-center-workspace');

beforeEach(() => {
  jest.clearAllMocks();
  mockAdmin.reactivateExpiredSnoozes.mockResolvedValue(0);
  mockAdmin.getStats.mockResolvedValue({
    total: 1,
    bySeverity: [{ severity: 'warning', count: '1' }],
    byFamily: [{ family: 'sourcing', count: '1' }],
    byType: [],
  });
});

test('global projection is explicitly global-only and never exposes internal UUIDs', async () => {
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{
      id: '11111111-1111-1111-1111-111111111111',
      signal_ref: 'KSG-000001',
      signal_type: 'stock_rupture',
      severity: 'warning',
      title: 'Produit sans vente',
      summary: '0 vente',
      recommendation: 'Réviser',
      confidence: 'medium',
      owner_role: 'sourcing',
      status: 'open',
      entity_type: 'product',
      entity_id: '22222222-2222-2222-2222-222222222222',
      resolved_by: '33333333-3333-3333-3333-333333333333',
      target_filters: { product_id: '22222222-2222-2222-2222-222222222222' },
      market_id: null,
      created_at: '2026-08-27T08:00:00Z',
      updated_at: '2026-08-27T08:00:00Z',
    }],
    total: 1, limit: 100, offset: 0,
  });
  mockDbQuery.mockResolvedValueOnce({ rows: [{
    internal_id: '22222222-2222-2222-2222-222222222222',
    product_ref: 'KPR-000123',
    name: 'Produit test',
  }] });

  const result = await workspace.buildWorkspace();

  expect(mockAdmin.reactivateExpiredSnoozes).not.toHaveBeenCalled();
  expect(mockAdmin.listSignals).toHaveBeenCalledWith(expect.objectContaining({ market_id: null }));
  expect(mockAdmin.getStats).toHaveBeenCalledWith({ market_id: null });
  expect(result.scope).toMatchObject({ mode: 'global_decision_signals', market_dimension: 'canonical', market: null });
  expect(result.work_queues).toEqual([{ owner_role: 'sourcing', count: 1 }]);
  expect(result.work_queues_basis).toBe('visible_page');
  expect(result.signals[0].exception_evidence).toMatchObject({closure:'manual_control',proof_status:'not_established'});
  expect(result.signals[0]).toMatchObject({
    signal_ref: 'KSG-000001',
    family: 'sourcing',
    entity: { type: 'product', ref: 'KPR-000123', href: '/admin/products/KPR-000123' },
  });
  const serialized = JSON.stringify(result);
  expect(serialized).not.toContain('11111111-1111-1111-1111-111111111111');
  expect(serialized).not.toContain('22222222-2222-2222-2222-222222222222');
  expect(serialized).not.toContain('33333333-3333-3333-3333-333333333333');
  expect(serialized).not.toContain('target_filters');
});

test('market projection passes exact server market id but publishes only market business context', async () => {
  const market = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', code: 'CM', name: 'Cameroun', currency: 'XAF' };
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{
      signal_ref: 'KSG-000010', signal_type: 'best_seller_local_unavailable', severity: 'warning',
      title: 'Best-seller sans disponibilité immédiate', status: 'open', entity_type: null, entity_id: null,
      market_id: market.id,
    }],
    total: 1, limit: 100, offset: 0,
  });

  const result = await workspace.buildMarketWorkspace(market);

  expect(mockAdmin.reactivateExpiredSnoozes).not.toHaveBeenCalled();
  expect(mockAdmin.listSignals).toHaveBeenCalledWith(expect.objectContaining({ market_id: market.id }));
  expect(mockAdmin.getStats).toHaveBeenCalledWith({ market_id: market.id });
  expect(result.scope).toMatchObject({
    mode: 'market_decision_signals', market_dimension: 'canonical',
    market: { code: 'CM', name: 'Cameroun', currency: 'XAF' },
  });
  expect(JSON.stringify(result)).not.toContain(market.id);
});

test('without manage rights the market signals are listed with no action offered', async () => {
  const market = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', code: 'CM', name: 'Cameroun', currency: 'XAF' };
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{ signal_ref: 'KSG-000011', signal_type: 'best_seller_local_unavailable', severity: 'warning', title: 'Best-seller', status: 'open', entity_type: null, entity_id: null, market_id: market.id }],
    total: 1, limit: 100, offset: 0,
  });

  const readOnly = await workspace.buildMarketWorkspace(market, {}, { canManage: false });
  const manager = await workspace.buildMarketWorkspace(market, {}, { canManage: true });

  expect(readOnly.signals).toHaveLength(1);
  expect(readOnly.signals[0].actions).toEqual([]);
  expect(readOnly.summary).toEqual(manager.summary);
  expect(manager.signals[0].actions).toEqual(['acknowledge', 'snooze', 'resolve']);
});

test('Order signal drill-down is resolved by business order reference inside scope', async () => {
  mockAdmin.familyForType.mockReturnValue('ops');
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{ signal_ref: 'KSG-000002', signal_type: 'margin_drift', severity: 'warning', title: 'Marge', status: 'acknowledged', entity_type: 'order', entity_id: 'order-uuid' }],
    total: 1, limit: 100, offset: 0,
  });
  mockDbQuery.mockResolvedValueOnce({ rows: [{ internal_id: 'order-uuid', reference: 'KOM-2026-42' }] });

  const result = await workspace.buildWorkspace();
  expect(result.signals[0].entity.href).toBe('/admin/orders/KOM-2026-42');
  expect(result.signals[0].actions).toEqual(['snooze', 'resolve']);
  expect(mockDbQuery.mock.calls[0][1]).toEqual([['order-uuid'], null]);
});

test('public signal exposes a separate human work item without conflating signal lifecycle', async () => {
  mockAdmin.familyForType.mockReturnValue('ops');
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{
      signal_ref: 'KSG-000099',
      signal_type: 'supplier_order_ambiguous',
      severity: 'critical',
      title: 'Commande fournisseur ambiguë',
      recommendation: 'Vérifier la commande fournisseur puis réconcilier la PO',
      owner_role: 'purchasing',
      status: 'open',
      entity_type: 'order',
      entity_id: 'order-uuid',
      market_id: null,
    }],
    total: 1, limit: 100, offset: 0,
  });
  mockDbQuery.mockResolvedValueOnce({ rows: [{
    internal_id: 'order-uuid',
    reference: 'KOM-AMB-1',
  }] });

  const result = await workspace.buildWorkspace();
  const signal = result.signals[0];

  expect(signal.work_item).toEqual({
    owner_role: 'purchasing',
    instruction: 'Vérifier la commande fournisseur puis réconcilier la PO',
    href: '/admin/orders/KOM-AMB-1',
    actionable: true,
  });
  expect(signal.actions).toEqual(['acknowledge', 'snooze', 'resolve']);
});

test('work item stays non-actionable when no safe business destination exists', () => {
  const signal = workspace.publicSignal({
    signal_ref: 'KSG-000100',
    signal_type: 'supplier_payment_review',
    severity: 'warning',
    title: 'Paiement à revoir',
    recommendation: 'Vérifier le paiement',
    owner_role: 'finance',
    status: 'open',
    entity_type: 'supplier_payment',
    entity_id: 'missing-payment',
  }, { supplier_payment: new Map() });

  expect(signal.work_item).toEqual({
    owner_role: 'finance',
    instruction: 'Vérifier le paiement',
    href: null,
    actionable: false,
  });
});

test('Supplier payment signal resolves to Purchasing PO without exposing internal payment UUID', async () => {
  mockAdmin.familyForType.mockReturnValue('eco');
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{
      signal_ref: 'KSG-000020',
      signal_type: 'supplier_payment_review',
      severity: 'critical',
      title: 'Paiement fournisseur à revoir — cj',
      status: 'open',
      entity_type: 'supplier_payment',
      entity_id: 'payment-internal-uuid',
      market_id: null,
    }],
    total: 1, limit: 100, offset: 0,
  });
  mockDbQuery.mockResolvedValueOnce({ rows: [{
    internal_id: 'payment-internal-uuid',
    provider: 'cj',
    payment_ref: 'PAY-42',
    purchase_order_id: '22222222-2222-4222-8222-222222222222',
  }] });

  const result = await workspace.buildWorkspace();

  expect(result.signals[0]).toMatchObject({
    family: 'eco',
    entity: {
      type: 'supplier_payment',
      ref: 'PAY-42',
      label: 'cj · PAY-42',
      href: '/admin/workspaces/purchasing?po=22222222-2222-4222-8222-222222222222',
    },
  });
  expect(JSON.stringify(result)).not.toContain('payment-internal-uuid');
  const [sql, params] = mockDbQuery.mock.calls[0];
  expect(String(sql)).toContain('FROM supplier_execution_payments');
  expect(params).toEqual([['payment-internal-uuid']]);
});

test('un signal supplier_payment market-scoped ne résout jamais une PO fournisseur', async () => {
  const market = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', code: 'CM', name: 'Cameroun', currency: 'XAF' };
  mockAdmin.familyForType.mockReturnValue('eco');
  mockAdmin.listSignals.mockResolvedValue({
    signals: [{
      signal_ref: 'KSG-000021',
      signal_type: 'supplier_payment_review',
      severity: 'warning',
      title: 'Paiement fournisseur à revoir',
      status: 'open',
      entity_type: 'supplier_payment',
      entity_id: 'payment-internal-uuid',
      market_id: market.id,
    }],
    total: 1, limit: 100, offset: 0,
  });

  const result = await workspace.buildMarketWorkspace(market);

  expect(result.signals[0].entity).toEqual({
    type: 'supplier_payment',
    ref: null,
    label: 'supplier_payment',
    href: null,
  });
  expect(mockDbQuery).not.toHaveBeenCalled();
});

test('owner queues are derived only from active signal ownership', () => {
  expect(workspace.workQueues([
    { owner_role: 'purchasing' },
    { owner_role: 'finance' },
    { owner_role: 'purchasing' },
    { owner_role: null },
  ])).toEqual([
    { owner_role: 'purchasing', count: 2 },
    { owner_role: 'finance', count: 1 },
    { owner_role: 'unassigned', count: 1 },
  ]);
});

test('Canonical lifecycle delegates by signal_ref and exact market scope', async () => {
  mockAdmin.acknowledgeByRef.mockResolvedValue({ signal_ref: 'KSG-000003', status: 'acknowledged' });
  mockAdmin.snoozeByRef.mockResolvedValue({ signal_ref: 'KSG-000003', status: 'snoozed', snoozed_until: 'later' });
  mockAdmin.resolveByRef.mockResolvedValue({ signal_ref: 'KSG-000003', status: 'resolved', resolved_at: 'now' });

  await workspace.acknowledge('KSG-000003', 'market-cm');
  await workspace.snooze('KSG-000003', 24, 'market-cm');
  await workspace.resolve('KSG-000003', { id: 'admin-1' }, 'market-cm', 'Fournisseur relancé');

  expect(mockAdmin.acknowledgeByRef).toHaveBeenCalledWith('KSG-000003', 'market-cm');
  expect(mockAdmin.snoozeByRef).toHaveBeenCalledWith('KSG-000003', 24, 'market-cm');
  expect(mockAdmin.resolveByRef).toHaveBeenCalledWith('KSG-000003', 'admin-1', 'market-cm', undefined, 'Fournisseur relancé');
});

test('invalid browser signal reference is rejected before DB mutation', async () => {
  await expect(workspace.acknowledge('uuid-raw', 'market-cm')).rejects.toMatchObject({ status: 400, code: 'action_center_signal_ref_invalid' });
  expect(mockAdmin.acknowledgeByRef).not.toHaveBeenCalled();
});

test('generate delegates only to the existing global signal generator authority', async () => {
  mockGenerateSignals.mockResolvedValue({ expired: 0, generators: {} });
  await workspace.generateSignals(['parcel_blocked']);
  expect(mockGenerateSignals).toHaveBeenCalledWith(['parcel_blocked']);
});

test('D3 — resolution requires a note and auto-resolved types expose no manual resolve', async () => {
  mockAdmin.resolveByRef.mockClear();
  await expect(workspace.resolve('KSG-000003', { id: 'admin-1' }, null, '  ')).rejects.toMatchObject({ status: 400, code: 'action_center_resolution_note_required' });
  expect(mockAdmin.resolveByRef).not.toHaveBeenCalled();
  expect(workspace.actionSet('open', 'parcel_blocked')).toEqual(['acknowledge', 'snooze']);
  expect(workspace.actionSet('snoozed', 'parcel_blocked')).toEqual([]);
  expect(workspace.actionSet('open', 'margin_drift')).toEqual(['acknowledge', 'snooze', 'resolve']);
});

test('litige du marché : référence commande, pas de UUID exposé et aucune lecture centrale',async()=>{
 const market={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',code:'KM'};
 const id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
 mockAdmin.listSignals.mockResolvedValue({signals:[{signal_ref:'KSG-000321',signal_type:'client_dispute_open',entity_type:'dispute',entity_id:id,status:'open',owner_role:'market_operator',recommendation:'Examiner',market_id:market.id}],total:1,limit:100,offset:0});
 mockDbQuery.mockResolvedValueOnce({rows:[{internal_id:id,order_reference:'CMD-1'}]});
 const result=await workspace.buildMarketWorkspace(market);
 expect(mockDbQuery.mock.calls[0][1]).toEqual([[id],market.id]);
 expect(mockDbQuery.mock.calls[0][0]).toContain('o.simulation_scope IS NULL');
 expect(result.signals[0].entity).toMatchObject({type:'dispute',ref:'CMD-1',href:'/admin/orders/CMD-1'});
 expect(JSON.stringify(result)).not.toContain(id);
 mockDbQuery.mockClear();
 const global=await workspace.buildWorkspace();
 expect(mockDbQuery).not.toHaveBeenCalled();
 expect(global.signals[0].work_item.actionable).toBe(false);
});


test('cash alert projects the uncovered base to the scoped market, not the legacy title',async()=>{
 const market={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',code:'CG',name:'Congo',currency:'XAF'};
 mockAdmin.listSignals.mockResolvedValue({signals:[{signal_ref:'KSG-000099',signal_type:'cash_expiring',title:'Cash non couvert — 4 991 KMF',status:'open',meta:{amount_kmf:4991,collected_by:'private-id'}}],total:1,limit:100,offset:0});
 mockCurrency.getMarketCurrency.mockResolvedValue({currency:'XAF',minor_unit:0});
 mockCurrency.projectAmount.mockResolvedValue(6654.6667);
 mockCurrency.roundToMinorUnit.mockReturnValue(6655);
 mockCurrency.formatAmount.mockReturnValue('6 655 XAF');
 const result=await workspace.buildMarketWorkspace(market);
 expect(mockCurrency.projectAmount).toHaveBeenCalledWith(4991,'KMF','XAF');
 expect(result.signals[0]).toMatchObject({title:'Cash non couvert',amount:{value:4991,unit:'KMF'},amount_display:{value:6655,unit:'XAF',label:'6 655 XAF'}});
 expect(JSON.stringify(result)).not.toContain('private-id');
 mockCurrency.projectAmount.mockRejectedValue(new Error('FX unavailable'));
 const unavailable=await workspace.buildMarketWorkspace(market);
 expect(unavailable.signals[0].amount_display).toEqual({value:null,unit:'XAF',label:null});
 mockAdmin.listSignals.mockResolvedValue({signals:[{signal_ref:'KSG-000100',signal_type:'cash_expiring',title:'Cash non couvert — 9 KMF',status:'open',meta:{amount_kmf:''}}],total:1,limit:100,offset:0});
 const invalid=await workspace.buildMarketWorkspace(market);
 expect(invalid.signals[0].amount.value).toBeNull();
 expect(invalid.signals[0].amount_display.value).toBeNull();
});

describe('délai de traitement', () => {
  const now = Date.parse('2026-12-31T12:00:00Z'), hoursAgo = h => new Date(now - h * 3600000).toISOString();
  test.each([['critical', 3, false], ['critical', 5, true], ['urgent', 23, false], ['urgent', 25, true], ['warning', 71, false], ['warning', 73, true]])('%s après %i h : retard %s', (severity, age, overdue) => {
    expect(workspace.deadlineOf({ severity, status: 'acknowledged', created_at: hoursAgo(age) }, now).overdue).toBe(overdue);
  });
  test('une information, un signal clos ou un report en cours ne sont jamais en retard', () => {
    expect(workspace.deadlineOf({ severity: 'info', status: 'open', created_at: hoursAgo(900) }, now)).toEqual({ due_at: null, overdue: false });
    expect(workspace.deadlineOf({ severity: 'critical', status: 'resolved', created_at: hoursAgo(900) }, now).overdue).toBe(false);
    expect(workspace.deadlineOf({ severity: 'critical', status: 'snoozed', created_at: hoursAgo(50), snoozed_until: hoursAgo(-2) }, now)).toEqual({ due_at: hoursAgo(-2), overdue: false });
  });
});
