'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const mockQuery = jest.fn();
const mockGetOrderControlSnapshot = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));
jest.mock('../../services/logistics-control-chain-projection', () => ({
  getOrderControlSnapshot: (...args) => mockGetOrderControlSnapshot(...args),
}));

const mockGetOrderCosting = jest.fn();
jest.mock('../../services/dashboard-finance-canonical', () => ({
  getOrderCosting: (...args) => mockGetOrderCosting(...args),
}));

const service = require('../../services/order-360');

beforeEach(() => {
  jest.clearAllMocks();
  mockGetOrderControlSnapshot.mockResolvedValue(null);
});

test('normalizeReference accepte une référence lisible et refuse les caractères hors contrat', () => {
  expect(service.normalizeReference('CMD-CM-001')).toBe('CMD-CM-001');
  expect(service.normalizeReference('  CMD.CM_001  ')).toBe('CMD.CM_001');
  expect(service.normalizeReference('$$bad')).toBeNull();
  expect(service.normalizeReference('a'.repeat(81))).toBeNull();
});

test('resolveOrder résout la référence et conserve les IDs uniquement dans le contexte serveur', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'order-id', reference: 'CMD-CM-001', market_id: 'market-cm-id', user_id: 'user-id',
    status: 'confirmed', payment_status: 'paid', payment_mode: 'stripe_eur', total_kmf: '12000',
    destination_island: 'Grande Comore', routing_mode: 'relay', transit_hub: 'DXB',
    created_at: '2026-08-20T00:00:00.000Z', updated_at: '2026-08-21T00:00:00.000Z',
    customer_name: 'Client Test', customer_email: 'client@example.test', customer_phone: '+2690000000',
    relais_name: 'Relais A', relais_address: 'Adresse A', relais_phone: '+2691111111', relais_island: 'Grande Comore',
    market_code: 'CM', market_name: 'Cameroun', market_currency: 'XAF',
  }] });

  const resolved = await service.resolveOrder('CMD-CM-001');
  expect(resolved.invalid).toBe(false);
  expect(resolved.order).toEqual(expect.objectContaining({ id: 'order-id', market_id: 'market-cm-id' }));
  expect(String(mockQuery.mock.calls[0][0])).toContain('UPPER(o.reference) = UPPER($1)');
});

test('publicOrder ne publie aucun identifiant interne', () => {
  const projected = service.publicOrder({
    id: 'order-id', market_id: 'market-id', user_id: 'user-id', reference: 'CMD-CM-001',
    status: 'confirmed', payment_status: 'paid', payment_mode: 'stripe_eur', total_kmf: '12000',
    destination_island: 'Grande Comore', routing_mode: 'relay', transit_hub: 'DXB',
    customer_name: 'Client Test', customer_email: 'client@example.test', customer_phone: '+2690000000',
    relais_name: 'Relais A', relais_address: 'Adresse A', relais_phone: '+2691111111', relais_island: 'Grande Comore',
    market_code: 'CM', market_name: 'Cameroun', market_currency: 'XAF',
    created_at: '2026-08-20T00:00:00.000Z', updated_at: '2026-08-21T00:00:00.000Z',
  });

  const serialized = JSON.stringify(projected);
  expect(serialized).not.toContain('order-id');
  expect(serialized).not.toContain('market-id');
  expect(serialized).not.toContain('user-id');
  expect(projected.payment.total_kmf).toBe(12000);
  expect(projected.market).toEqual({ code: 'CM', name: 'Cameroun', currency: 'XAF' });
});

test('Order 360 respecte le snapshot XAF d une commande CG sans renommer le pivot KMF', () => {
  const order = {
    id: 'internal-id', reference: 'KCG123', status: 'paid', market_code: 'CG',
    market_currency: 'XAF', payment_status: 'paid', payment_mode: 'cash_relais',
    total_kmf: '4991', display_total_amount: '12500', display_currency: 'XAF',
  };
  const projected = service.publicOrder(order);
  expect(projected.payment).toMatchObject({
    total_kmf: 4991,
    market_total: 12500,
    market_currency: 'XAF',
    market_total_available: true,
  });
  expect(JSON.stringify(projected)).not.toContain('internal-id');

  const missing = service.publicOrder({ ...order, display_total_amount: null });
  expect(missing.payment.market_total_available).toBe(false);
  expect(missing.payment.market_total).toBeNull();

  const mismatched = service.publicOrder({ ...order, display_currency: 'KMF' });
  expect(mismatched.payment.market_total_available).toBe(false);
  expect(mismatched.payment.market_total).toBeNull();
});

test('Order 360 conserve le montant pivot KMF sur KM', () => {
  const projected = service.publicOrder({
    id: 'internal-id', reference: 'KKM123', market_code: 'KM',
    market_currency: 'KMF', total_kmf: '7990',
    payment_status: 'paid', payment_mode: 'cash_relais',
  });
  expect(projected.payment.market_total).toBe(7990);
  expect(projected.payment.market_currency).toBe('KMF');
  expect(projected.payment.market_total_available).toBe(true);
});

test('loadOrder360 agrège les facettes sans exposer leurs UUID', async () => {
  mockGetOrderControlSnapshot.mockResolvedValue({
    order_reference: 'CMD-CM-001',
    stage: 'HUB_CONTROL',
    health: 'RED',
    exception: { code: 'hub_quarantine', summary: 'Unité HUB en quarantaine', owner_role: 'hub' },
    envelope: { type: 'HUB_UNIT', refs: ['KOM-RCV-001'] },
    split: false,
  });
  mockQuery.mockImplementation(async sql => {
    const text = String(sql);
    if (text.includes('FROM order_items oi') && !text.includes('parcel_items')) {
      return { rows: [{ id: 'item-id', product_id: 'product-id', quantity: 2, price_kmf: 3000, product_name: 'Produit A', category: 'Maison', image_url: null }] };
    }
    if (text.includes('FROM parcels p')) {
      return { rows: [{ id: 'parcel-id', reference: 'COL-001', tracking_number: 'TRK001', status: 'shipped', type: 'standard', weight_kg: '1.5', created_at: '2026-08-20T00:00:00Z', prepared_at: null, shipped_at: '2026-08-21T00:00:00Z', updated_at: '2026-08-21T00:00:00Z' }] };
    }
    if (text.includes('FROM parcel_items pi')) {
      return { rows: [{ parcel_id: 'parcel-id', order_item_id: 'item-id', quantity: 2, product_name: 'Produit A' }] };
    }
    if (text.includes('FROM order_status_history h')) return { rows: [{ status: 'shipped', note: null, created_at: '2026-08-21T00:00:00Z', changed_by_name: 'Ops' }] };
    if (text.includes('FROM scans s')) return { rows: [] };
    if (text.includes('FROM order_incidents i')) return { rows: [{ type: 'retard', description: 'Test', priority: 'high', status: 'open', created_at: '2026-08-22T00:00:00Z', resolved_at: null, resolution_note: null, reporter_name: 'Hub' }] };
    if (text.includes('FROM order_comments c')) return { rows: [] };
    if (text.includes('FROM client_notifications')) return { rows: [{ event_key: 'order.shipped', severity: 'info', title: 'Expédiée', message: 'En route', status: 'open', created_at: '2026-08-21T00:00:00Z', acknowledged_at: null, resolved_at: null }] };
    if (text.includes('FROM invoices')) return { rows: [{ invoice_number: 'INV-001', payment_status: 'paid', delivered_via: 'account', delivered_at: null, created_at: '2026-08-20T00:00:00Z' }] };
    if (text.includes('FROM transaction_documents')) return { rows: [{ document_type: 'invoice', reference: 'DOC-001', status: 'issued', file_url: '/files/doc.pdf', issued_at: '2026-08-20T00:00:00Z' }] };
    if (text.includes('FROM purchase_orders po')) return { rows: [{
      id: 'po-grouped-id', status: 'confirmed', procurement_hub_ref: 'DXB',
      supplier_order_id: 'CJ-42', supplier_name: 'CJdropshipping', supplier_platform: 'cj',
      created_at: '2026-08-20T00:00:00Z', updated_at: '2026-08-21T00:00:00Z',
    }] };
    return { rows: [] };
  });

  const payload = await service.loadOrder360({
    id: 'order-id', market_id: 'market-id', user_id: 'user-id', reference: 'CMD-CM-001',
    status: 'shipped', payment_status: 'paid', payment_mode: 'stripe_eur', total_kmf: '6000',
    market_code: 'CM', market_name: 'Cameroun', market_currency: 'XAF',
  }, { includePurchasing: true });

  expect(payload.control_position).toEqual({
    stage: 'HUB_CONTROL',
    health: 'RED',
    exception: { code: 'hub_quarantine', summary: 'Unité HUB en quarantaine', owner_role: 'hub' },
    envelope: { type: 'HUB_UNIT', refs: ['KOM-RCV-001'] },
    split: false,
  });
  expect(mockGetOrderControlSnapshot).toHaveBeenCalledWith(expect.objectContaining({
    id: 'order-id',
    reference: 'CMD-CM-001',
  }));
  expect(payload.summary).toEqual(expect.objectContaining({ items: 1, quantity: 2, parcels: 1, items_assigned: 1, open_incidents: 1, notifications: 1, documents: 1 }));
  expect(payload.parcels[0]).toEqual(expect.objectContaining({ reference: 'COL-001', tracking_number: 'TRK001' }));
  expect(payload.incidents[0].priority).toBe('high');
  expect(payload.purchasing.purchase_orders).toEqual([
    expect.objectContaining({
      id: 'po-grouped-id',
      status: 'confirmed',
      supplier_name: 'CJdropshipping',
      procurement_hub_ref: 'DXB',
      supplier_order_id: 'CJ-42',
    }),
  ]);
  expect(payload.data_quality.source_tables).toEqual(expect.arrayContaining(['purchase_orders', 'purchase_lines', 'suppliers']));
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toContain('order-id');
  expect(serialized).not.toContain('parcel-id');
  expect(serialized).not.toContain('item-id');
  expect(serialized).not.toContain('market-id');
  expect(serialized).not.toContain('user-id');
});


test('market_operator : achats uniquement de son marché, données fournisseur internes expurgées', async () => {
  mockGetOrderControlSnapshot.mockResolvedValue({
    stage: 'PURCHASING', health: 'GREEN',
    envelope: { type: 'PURCHASE_ORDER', refs: ['private-po-ref'] },
  });
  mockQuery.mockImplementation(async sql => String(sql).includes('FROM purchase_orders po')
    ? { rows: [{ id:'po-cm', status:'confirmed', supplier_name:'A', supplier_platform:'cj',
        supplier_order_id:'PRIVATE-ID', procurement_hub_ref:'PRIVATE-HUB' }] }
    : { rows: [] });
  const result = await service.loadOrder360(
    {id:'order-id', reference:'CMD-CM-003', market_id:'market-cm-id', market_code:'CM'},
    {includePurchasing:'market'}
  );
  expect(result.purchasing.read_only).toBe(true);
  expect(result.purchasing.purchase_orders[0]).toMatchObject({id:'po-cm',status:'confirmed',supplier_name:'A'});
  const poCall=mockQuery.mock.calls.find(([sql])=>String(sql).includes('FROM purchase_orders po'));
  expect(poCall[0]).toContain('AND po.market_id = $2::uuid');
  expect(poCall[1]).toEqual(['order-id','market-cm-id']);
  expect(result.control_position.envelope.refs).toEqual([]);
  expect(JSON.stringify(result)).not.toContain('PRIVATE-ID');
  expect(JSON.stringify(result)).not.toContain('PRIVATE-HUB');
  expect(JSON.stringify(result)).not.toContain('private-po-ref');
});

test('loadOrder360 n’expose pas la projection Purchasing quand le caller n’a pas le guard Achats', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  mockGetOrderControlSnapshot.mockResolvedValue({
    order_reference: 'CMD-CM-002',
    stage: 'PURCHASING',
    health: 'ORANGE',
    exception: { code: 'supplier_payment_blocked', summary: 'Paiement fournisseur bloqué', owner_role: 'finance' },
    envelope: { type: 'PURCHASE_ORDER', refs: ['33333333-3333-4333-8333-333333333333'] },
    split: false,
  });

  const payload = await service.loadOrder360({
    id: 'order-id', reference: 'CMD-CM-002', status: 'ordered',
    payment_status: 'paid', payment_mode: 'stripe_eur', total_kmf: '1000',
  }, { includePurchasing: false });

  expect(payload).not.toHaveProperty('purchasing');
  expect(payload.control_position).toEqual(expect.objectContaining({
    stage: 'PURCHASING',
    health: 'ORANGE',
    envelope: { type: 'PURCHASE_ORDER', refs: [] },
  }));
  expect(JSON.stringify(payload.control_position)).not.toContain('33333333-3333-4333-8333-333333333333');
  expect(payload.data_quality.source_tables).not.toContain('purchase_orders');
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('FROM purchase_orders po'))).toBe(false);
});

describe('loadOrder360 — section Coûts & écarts (lecture seule, finance.read décidé par la route)', () => {
  const order = { id: 'order-id', reference: 'RCT1-E1', status: 'collected', payment_status: 'paid', payment_mode: 'stripe_eur', total_kmf: '15065' };
  const costing = {
    order_id: 'order-id', reference: 'RCT1-E1', market_code: 'KM', status: 'collected', payment_status: 'paid',
    sale_total_kmf: 15065, estimated_cost_kmf: 10000, real_cost_kmf: 10300, consolidated_margin_kmf: 4765,
    cost_status: 'actual', missing_cost_types: [], variance: { class: 'overrun', cost_variance_kmf: 300 },
  };

  beforeEach(() => { mockQuery.mockResolvedValue({ rows: [] }); });

  test('sans includeCosts : aucune clé costs et aucune lecture de coûts', async () => {
    const payload = await service.loadOrder360(order, {});
    expect(payload).not.toHaveProperty('costs');
    expect(mockGetOrderCosting).not.toHaveBeenCalled();
  });

  test('avec includeCosts : projection Finance de cette commande, sans identifiant interne ; marge réelle inchangée', async () => {
    mockGetOrderCosting.mockResolvedValue(costing);
    const payload = await service.loadOrder360(order, { includeCosts: true });
    expect(mockGetOrderCosting).toHaveBeenCalledWith('order-id');
    expect(payload.costs.consolidated_margin_kmf).toBe(4765);
    expect(payload.costs.real_cost_kmf).toBe(10300);
    expect(JSON.stringify(payload.costs)).not.toContain('order-id');
  });

  test('commande annulée / remboursée : costs = null (non applicable), jamais 0', async () => {
    mockGetOrderCosting.mockResolvedValue(null);
    const payload = await service.loadOrder360(order, { includeCosts: true });
    expect(payload).toHaveProperty('costs', null);
  });
});

test('Order 360 V2 projects persisted global ordinals per sold line, without exposing internal IDs', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (String(sql).includes('FROM order_reference_units')) return { rows: [
      { order_item_id: 'private-line-a', ordinal: 1 },
      { order_item_id: 'private-line-a', ordinal: 2 },
      { order_item_id: 'private-line-b', ordinal: 3 },
    ] };
    if (String(sql).includes('FROM order_items oi')) return { rows: [
      { id: 'private-line-b', quantity: 1 },
      { id: 'private-line-a', quantity: 2 },
    ] };
    return { rows: [] };
  });
  const result = await service.loadOrder360({ id: 'private-order', reference: 'KM-MO01-B7Q4X00', market_code: 'KM' });
  expect(result.order).toMatchObject({ reference: 'KM-MO01-B7Q4X00', short_reference: 'B7Q4X00', reference_version: 2 });
  expect(result.items.map(item => item.article_references.map(unit => unit.article_short_reference))).toEqual([['B7Q4X03'], ['B7Q4X01', 'B7Q4X02']]);
  expect(result.items[1].article_references[0].article_reference).toBe('KM-MO01-B7Q4X01');
  expect(JSON.stringify(result)).not.toContain('private-');
  expect(result.data_quality.source_tables).toContain('order_reference_units');
  expect(mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM order_reference_units'))[1]).toEqual(['private-order']);
});

test('Order 360 legacy projection does not read V2 reservations or invent short references', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  const result = await service.loadOrder360({ id: 'legacy-order', reference: 'KLEGC6F', market_code: 'KM' });
  expect(result.order).not.toHaveProperty('short_reference');
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('FROM order_reference_units'))).toBe(false);
});
