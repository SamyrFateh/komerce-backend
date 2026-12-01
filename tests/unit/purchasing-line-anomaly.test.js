/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs = require('fs');
const path = require('path');

const mockClient = { query: jest.fn(), release: jest.fn() };
jest.mock('../../db', () => ({ getClient: jest.fn(async () => mockClient), query: jest.fn() }));
jest.mock('../../services/client-notification-service', () => ({ emitExceptional: jest.fn(async () => ({ id: 'n1' })) }));

const notif = require('../../services/client-notification-service');
const anomaly = require('../../services/purchasing-line-anomaly');
const { resolveGovernance } = require('../../services/incident-governance');

const PO = '11111111-1111-1111-1111-111111111111';
const LINE = '22222222-2222-2222-2222-222222222222';
const ITEM = '33333333-3333-3333-3333-333333333333';
const ORDER = '44444444-4444-4444-4444-444444444444';
const actor = { id: '55555555-5555-5555-5555-555555555555', role: 'agent_hub' };

function script({ scope = null, cancelled = null, existing = [] } = {}) {
  mockClient.query.mockReset();
  mockClient.query.mockImplementation(async (sql) => {
    if (/FROM purchase_orders WHERE id = \$1 FOR UPDATE/.test(sql)) return { rows: [{ id: PO, order_id: null, status: 'confirmed' }] };
    if (/FROM purchase_lines pl/.test(sql)) return { rows: [{ id: LINE, order_item_id: ITEM, cancelled_at: cancelled, order_id: ORDER, order_reference: 'KM-AJ01-M-001', user_id: 'u1', simulation_scope: scope }] };
    if (/SELECT \* FROM incidents/.test(sql)) return { rows: existing };
    if (/INSERT INTO incidents/.test(sql)) return { rows: [{ id: 'inc-1', status: 'open' }] };
    return { rows: [] };
  });
}
const writes = () => mockClient.query.mock.calls.map((c) => c[0]).filter((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s));

describe('V42 C3 : anomalie fournisseur = incident canonique', () => {
  const OLD_ENV = process.env.KOMERCE_ENV;
  afterEach(() => { process.env.KOMERCE_ENV = OLD_ENV; });

  test('gouvernance : sous-type distinct, origine et résolveur PURCHASING, vérité amont', () => {
    expect(resolveGovernance('reconciliation_error', { subtype: 'supplier_line_anomaly' }))
      .toMatchObject({ origin_domain: 'PURCHASING', resolver_domain: 'PURCHASING', resolution_class: 'UPSTREAM_TRUTH' });
  });

  test('positif : crée un incident ouvert, sans toucher aux quantités, à l\'annulation ni au remboursement, sans notification', async () => {
    script();
    const out = await anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: 'Article abîmé à la confirmation' } });
    expect(out).toMatchObject({ created: true, notification_simulated: false });
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/INSERT INTO incidents/);
    expect(w.join(' ')).not.toMatch(/purchase_lines|refund|cancel/i);
    expect(notif.emitExceptional).not.toHaveBeenCalled();
  });

  test('idempotent tant que l\'incident de la ligne et de l\'article est ouvert', async () => {
    script({ existing: [{ id: 'inc-0', status: 'open' }] });
    const out = await anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: 'Même constat' } });
    expect(out).toMatchObject({ created: false });
    expect(writes()).toHaveLength(0);
  });

  test('négatifs : motif absent, identifiants invalides, ligne annulée, ligne hors PO', async () => {
    script();
    await expect(anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: ' ' } })).rejects.toMatchObject({ status: 400, code: 'ANOMALY_REASON_REQUIRED' });
    await expect(anomaly.reportLineAnomaly({ poId: 'x', lineId: LINE, actor, body: { reason: 'Motif valide' } })).rejects.toMatchObject({ status: 400 });
    script({ cancelled: new Date() });
    await expect(anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: 'Motif valide' } })).rejects.toMatchObject({ status: 409, code: 'PURCHASE_LINE_CANCELLED' });
    expect(writes()).toHaveLength(0);
  });

  test('notify_clients hors recette : refusé explicitement, aucune écriture ni notification', async () => {
    process.env.KOMERCE_ENV = 'production';
    script({ scope: null });
    await expect(anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: 'Motif valide', notify_clients: true } }))
      .rejects.toMatchObject({ status: 403, code: 'ANOMALY_NOTIFICATION_RECETTE_ONLY' });
    process.env.KOMERCE_ENV = 'staging';
    script({ scope: null });
    await expect(anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: 'Motif valide', notify_clients: true } }))
      .rejects.toMatchObject({ status: 403 });
    expect(writes()).toHaveLength(0);
    expect(notif.emitExceptional).not.toHaveBeenCalled();
  });

  test('notify_clients en recette simulée (staging + commande G6-BUYER) : notification marquée simulée', async () => {
    process.env.KOMERCE_ENV = 'staging';
    script({ scope: 'G6-BUYER' });
    const out = await anomaly.reportLineAnomaly({ poId: PO, lineId: LINE, actor, body: { reason: 'Motif valide', notify_clients: true } });
    expect(out.notification_simulated).toBe(true);
    expect(notif.emitExceptional).toHaveBeenCalledWith(expect.objectContaining({ eventKey: 'order.exception.supplier_line_anomaly', message: expect.stringContaining('RECETTE SIMULÉE') }));
  });

  test('le sous-type n\'est lu par aucun service de remboursement (distinct de supplier_shortage)', () => {
    for (const f of ['item-refund-reservation-service', 'local-item-refund-reservation', 'order-physical-coverage-service']) {
      const src = fs.readFileSync(path.join(__dirname, '../../services', `${f}.js`), 'utf8');
      expect(src).not.toMatch(/supplier_line_anomaly/);
    }
  });
});

test('régularisation manuelle : preuve requise et écriture bornée à l’incident de la PO', async () => {
  const db = require('../../db');
  db.query.mockReset();
  await expect(anomaly.resolvePoAnomaly({ poId: PO, incidentId: ITEM, actorId: actor.id, reference: '  ' }))
    .rejects.toMatchObject({ status: 400, code: 'ANOMALY_REFERENCE_REQUIRED' });
  expect(db.query).not.toHaveBeenCalled();
  db.query.mockResolvedValueOnce({ rows: [{ id: ITEM, status: 'resolved' }] });
  await expect(anomaly.resolvePoAnomaly({ poId: PO, incidentId: ITEM, actorId: actor.id, reference: ' REG-42 ' }))
    .resolves.toMatchObject({ status: 'resolved' });
  expect(db.query).toHaveBeenCalledWith(
    expect.stringContaining("details->>'purchase_order_id' = $2"),
    [ITEM, PO, actor.id, 'REG-42']);
  db.query.mockResolvedValueOnce({ rows: [] });
  await expect(anomaly.resolvePoAnomaly({ poId: PO, incidentId: ITEM, actorId: actor.id, reference: 'REG-42' }))
    .rejects.toMatchObject({ status: 409, code: 'ANOMALY_NOT_ACTIVE' });
});

test('une action hors parcours est refusée avant toute écriture', async () => {
  const db = require('../../db');
  db.query.mockReset();
  await expect(anomaly.resolvePoAnomaly({
    poId: PO, incidentId: ITEM, actorId: actor.id, reference: 'REG-42', action: 'unknown',
  })).rejects.toMatchObject({ status: 400, code: 'INVALID_ANOMALY_ACTION' });
  expect(db.query).not.toHaveBeenCalled();
});

test.each([true, false])('clôture après réintégration avec preuve exacte disponible : %s', async verified => {
  const confirmedAt = '2026-12-01T10:00:00Z';
  mockClient.query.mockReset().mockImplementation(async (sql) => {
    if (sql.includes('SELECT id FROM incidents')) return { rows: [{ id: ITEM }] };
    if (sql.includes('SELECT *') && sql.includes('FROM incidents')) return { rows: [{
      id: ITEM, status: 'investigating', resolution_class: 'UPSTREAM_TRUTH', resolver_domain: 'PURCHASING',
      order_item_id: ITEM, details: { purchase_line_id: LINE, supplier_workflow_history: [{ stage: 'reintegrate', at: confirmedAt }] },
    }] };
    if (sql.includes('FROM hub_supplier_receipt_checks')) return { rows: verified ? [{ id: 'scan' }] : [] };
    if (sql.includes('UPDATE incidents')) return { rows: [{ id: ITEM, status: 'resolved' }] };
    return { rows: [] };
  });
  const result = anomaly.resolvePoAnomaly({
    poId: PO, incidentId: ITEM, actorId: actor.id, reference: 'RECEPTION-42', action: 'close_replacement',
  });
  if (verified) await expect(result).resolves.toMatchObject({ status: 'resolved' });
  else await expect(result).rejects.toMatchObject({ code: 'ANOMALY_REPLACEMENT_PROOF_REQUIRED' });
  expect(mockClient.query).toHaveBeenCalledWith(
    expect.stringContaining('scan.removed_at IS NULL'),
    ['RECEPTION-42', PO, LINE, ITEM, confirmedAt]);
  expect(writes()).toHaveLength(verified ? 1 : 0);
});
