'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const service = require('../../services/market-settlement-service');

function executor() {
  return { query: jest.fn() };
}

const baseRow = {
  id: '00000000-0000-4000-8000-000000000010',
  market_id: '00000000-0000-4000-8000-000000000001',
  assignment_id: '00000000-0000-4000-8000-000000000002',
  amount: '125000.000000',
  currency: 'XAF',
  source: 'CENTRAL_ATTESTATION',
  status: 'READY',
  created_at: '2026-09-10T12:00:00Z',
  updated_at: '2026-09-10T12:00:00Z',
};

describe('market-settlement lifecycle owner', () => {
  test('normalise uniquement un montant positif décimal explicite', () => {
    expect(service.normalizeAmount('125000')).toBe('125000');
    expect(service.normalizeAmount('125000.50')).toBe('125000.50');
    for (const value of [null, '', '0', '-1', '1e6', 'abc']) {
      let caught = null;
      try {
        service.normalizeAmount(value);
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ code: 'SETTLEMENT_AMOUNT_INVALID', status: 400 });
    }
  });

  test('READY dérive la devise du marché serveur et journalise CENTRAL_ATTESTATION', async () => {
    const db = executor();
    db.query
      .mockResolvedValueOnce({ rows: [{ market_id: baseRow.market_id, market_code: 'CM', currency: 'XAF', assignment_id: baseRow.assignment_id, assignment_status: 'ACTIVE' }] })
      .mockResolvedValueOnce({ rows: [baseRow] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await service.createReadySettlement(db, {
      marketId: baseRow.market_id,
      assignmentId: baseRow.assignment_id,
      amount: '125000',
      actorUserId: '00000000-0000-4000-8000-000000000003',
      sourceReference: 'STATEMENT-2026-09',
    });

    expect(result.currency).toBe('XAF');
    expect(result.status).toBe('READY');
    const insertParams = db.query.mock.calls[1][1];
    expect(insertParams[3]).toBe('XAF');
    expect(db.query.mock.calls[2][0]).toMatch(/INSERT INTO market_settlement_events/);
    expect(db.query.mock.calls[2][1][2]).toBe('READY_ATTESTED');
  });

  test('finance.act owner transition ne fait que READY -> REQUESTED', async () => {
    const db = executor();
    const requested = { ...baseRow, status: 'REQUESTED', requested_by: 'u1', requested_at: '2026-09-10T13:00:00Z' };
    db.query
      .mockResolvedValueOnce({ rows: [baseRow] })
      .mockResolvedValueOnce({ rows: [requested] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await service.requestSettlement(db, {
      settlementId: baseRow.id,
      marketId: baseRow.market_id,
      assignmentId: baseRow.assignment_id,
      actorUserId: '00000000-0000-4000-8000-000000000004',
    });
    expect(result.before.status).toBe('READY');
    expect(result.after.status).toBe('REQUESTED');
    expect(db.query.mock.calls[1][0]).not.toMatch(/amount\s*=|currency\s*=/i);
  });

  test('PAID est impossible une fois payé ou reçu : jamais deux paiements pour la même somme', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [{ ...baseRow, status: 'PAID' }] });
    await expect(service.markPaid(db, {
      settlementId: baseRow.id,
      actorUserId: '00000000-0000-4000-8000-000000000003',
      paymentReference: 'BANK-001',
    })).rejects.toMatchObject({ code: 'SETTLEMENT_TRANSITION_INVALID', status: 409 });
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('un settlement hors assignment/marché retourne 404 sans fuite', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [] });
    await expect(service.confirmReceived(db, {
      settlementId: baseRow.id,
      marketId: '00000000-0000-4000-8000-000000000099',
      assignmentId: baseRow.assignment_id,
      actorUserId: '00000000-0000-4000-8000-000000000004',
    })).rejects.toMatchObject({ code: 'SETTLEMENT_NOT_FOUND', status: 404 });
  });

  test('le lifecycle owner ne contient aucune formule commission/revenue share', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'market-settlement-service.js'), 'utf8');
    expect(source).not.toMatch(/commission_rate|margin_share|revenue_share|amount_due\s*[=*]/i);
  });
});

describe('READY : preuve idempotente dans le journal', () => {
  const actor = '00000000-0000-4000-8000-000000000003';
  const key = 'ready-00000000-0000-4000-8000-000000000010';
  const input = {
    marketId: baseRow.market_id, assignmentId: baseRow.assignment_id,
    amount: '125000', actorUserId: actor, sourceReference: 'STATEMENT-2026-09',
    idempotencyKey: key,
  };
  const snapshot = { market_id: baseRow.market_id, assignment_id: baseRow.assignment_id, currency: 'XAF' };
  const mockDb = (prior = []) => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [snapshot] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: prior });
    return db;
  };

  test('nouvelle clé : verrou, recherche, une seule écriture, preuve exacte dans le journal', async () => {
    const db = mockDb();
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [baseRow] }).mockResolvedValueOnce({ rows: [] });
    expect((await service.createReadySettlement(db, input)).id).toBe(baseRow.id);
    expect(db.query.mock.calls[1][0]).toMatch(/pg_advisory_xact_lock/);
    expect(db.query.mock.calls[2][0]).toMatch(/ready_idempotency_key/);
    expect(db.query.mock.calls[3][0]).toMatch(/finance_operation_closures/);
    expect(db.query.mock.calls[4][0]).toMatch(/INSERT INTO market_settlements/);
    const evidence = JSON.parse(db.query.mock.calls[5][1][3]);
    expect(evidence.ready_idempotency_key).toBe(key);
    expect(evidence.ready_request).toEqual(JSON.parse(db.query.mock.calls[2][1][1]));
    expect(evidence.ready_request).toMatchObject({ actor, market: baseRow.market_id, assignment: baseRow.assignment_id, amount: '125000', currency: 'XAF' });
  });

  test('rejeu même contenu : état actuel, aucune nouvelle écriture', async () => {
    const db = mockDb([{ ...baseRow, status: 'REQUESTED', same_request: true }]);
    expect(await service.createReadySettlement(db, input)).toMatchObject({ id: baseRow.id, status: 'REQUESTED' });
    expect(db.query).toHaveBeenCalledTimes(3);
  });

  test('clé réutilisée avec contenu, acteur ou affectation différent : conflit sans écriture', async () => {
    const db = mockDb([{ ...baseRow, same_request: false }]);
    await expect(service.createReadySettlement(db, { ...input, amount: '42' })).rejects.toMatchObject({ code: 'SETTLEMENT_IDEMPOTENCY_CONFLICT', status: 409 });
    expect(db.query).toHaveBeenCalledTimes(3);
  });

  test('preuve ambiguë ou clé invalide : aucun INSERT', async () => {
    const db = mockDb([{ ...baseRow, same_request: true }, { ...baseRow, same_request: true }]);
    await expect(service.createReadySettlement(db, input)).rejects.toMatchObject({ code: 'SETTLEMENT_IDEMPOTENCY_CONFLICT' });
    expect(db.query).toHaveBeenCalledTimes(3);
    const bad = executor();
    bad.query.mockResolvedValueOnce({ rows: [snapshot] });
    await expect(service.createReadySettlement(bad, { ...input, idempotencyKey: '' })).rejects.toMatchObject({ code: 'SETTLEMENT_IDEMPOTENCY_KEY_INVALID' });
    expect(bad.query).toHaveBeenCalledTimes(1);
  });
});

describe('Transitions : reprise exacte par événement', () => {
  const input = {
    settlementId: baseRow.id, marketId: baseRow.market_id, assignmentId: baseRow.assignment_id,
    actorUserId: '00000000-0000-4000-8000-000000000003', idempotencyKey: 'transition-000000000000001',
    paymentReference: 'BANK-001', receiptNote: 'Reçu',
  };
  const actions = [
    ['requestSettlement', 'READY', 'REQUESTED', {}],
    ['markPaid', 'REQUESTED', 'PAID', { payment_reference: 'BANK-001' }],
    ['confirmReceived', 'PAID', 'RECEIVED', { receipt_note: 'Reçu' }],
  ];
  for (const [method, from, to, content] of actions) {
    test(to + ' : écrit une preuve exacte avec la mutation', async () => {
      const db = executor();
      db.query.mockResolvedValueOnce({ rows: [{ ...baseRow, status: from }] })
        .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ ...baseRow, status: to }] }).mockResolvedValueOnce({ rows: [] });
      expect((await service[method](db, input)).after.status).toBe(to);
      const event = JSON.parse(db.query.mock.calls[5][1][3]);
      expect(event.transition_idempotency_key).toBe(input.idempotencyKey);
      expect(event.transition_request).toMatchObject({ action: to, actor: input.actorUserId, settlement: input.settlementId, market: input.marketId, assignment: input.assignmentId, content });
      expect(db.query.mock.calls[3][0]).toMatch(/finance_operation_closures/);
      expect(db.query.mock.calls[4][0]).toMatch(/UPDATE market_settlements/);
    });
    test(to + ' : rejeu exact après RECEIVED sans nouvelle mutation', async () => {
      const db = executor();
      db.query.mockResolvedValueOnce({ rows: [{ ...baseRow, status: 'RECEIVED' }] })
        .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ same_request: true }] });
      expect(await service[method](db, input)).toMatchObject({ replayed: true, after: { id: baseRow.id, status: 'RECEIVED' } });
      expect(db.query).toHaveBeenCalledTimes(3);
    });
    test(to + ' : preuve différente refusée', async () => {
      const db = executor();
      db.query.mockResolvedValueOnce({ rows: [{ ...baseRow, status: 'RECEIVED' }] })
        .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ same_request: false }] });
      await expect(service[method](db, input)).rejects.toMatchObject({ code: 'SETTLEMENT_IDEMPOTENCY_CONFLICT', status: 409 });
      expect(db.query).toHaveBeenCalledTimes(3);
    });
    test(to + ' : état avancé sans preuve reste refusé', async () => {
      const db = executor();
      db.query.mockResolvedValueOnce({ rows: [{ ...baseRow, status: 'RECEIVED' }] })
        .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
      await expect(service[method](db, input)).rejects.toMatchObject({ code: 'SETTLEMENT_TRANSITION_INVALID', status: 409 });
      expect(db.query).toHaveBeenCalledTimes(4);
    });
  }
});

test('précondition du geste : changement d’acteur/affectation refusé avant mutation, y compris première tentative', async () => {
  const actor = '00000000-0000-4000-8000-000000000003';
  const input = { actorUserId: actor, marketId: baseRow.market_id, assignmentId: baseRow.assignment_id, settlementId: baseRow.id, amount: '125000', paymentReference: 'BANK', idempotencyKey: 'transition-000000000000001', expectedContext: 'other:' + baseRow.assignment_id };
  for (const method of ['createReadySettlement','requestSettlement','markPaid','confirmReceived']) {
    const db = executor();
    db.query.mockResolvedValueOnce({rows:[baseRow]});
    await expect(service[method](db,input)).rejects.toMatchObject({code:'SETTLEMENT_CONTEXT_CHANGED',status:409});
    expect(db.query.mock.calls.some(([sql])=>/INSERT|UPDATE market_settlements/.test(sql))).toBe(false);
  }
});
