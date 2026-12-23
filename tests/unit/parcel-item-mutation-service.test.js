'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const {
  assignParcelItem,
  addParcelItem,
  removeParcelItem,
  assertSameMarket,
  findParcelMarketViolations,
  addParcelItemTraced,
} = require('../../services/parcel-item-mutation-service');

describe('parcel-item-mutation-service', () => {
  test('assignParcelItem conserve les valeurs résolues par l’appelant', async () => {
    const executor = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }) };

    await assignParcelItem(executor, {
      parcelId: 'parcel-1',
      orderItemId: 'item-1',
      productId: 'product-1',
      quantity: 3,
    });

    expect(executor.query.mock.calls[0][0]).toContain('VALUES ($1, $2, $3, $4)');
    expect(executor.query.mock.calls[0][0]).not.toContain('RETURNING');
    expect(executor.query.mock.calls[0][1]).toEqual(['parcel-1', 'item-1', 'product-1', 3]);
  });

  test('addParcelItem retourne la ligne créée', async () => {
    const executor = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 'pi-1' }], rowCount: 1 }),
    };

    const row = await addParcelItem(executor, {
      parcelId: 'parcel-1',
      orderItemId: 'item-1',
      productId: 'product-1',
      quantity: 2,
    });

    expect(row).toEqual({ id: 'pi-1' });
    expect(executor.query.mock.calls[0][0]).toContain('RETURNING *');
  });

  test('removeParcelItem retourne la ligne supprimée', async () => {
    const executor = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 'pi-1' }], rowCount: 1 }),
    };

    const row = await removeParcelItem(executor, {
      parcelId: 'parcel-1',
      orderItemId: 'item-1',
    });

    expect(row).toEqual({ id: 'pi-1' });
    expect(executor.query).toHaveBeenCalledWith(
      'DELETE FROM parcel_items WHERE parcel_id = $1 AND order_item_id = $2 RETURNING *',
      ['parcel-1', 'item-1']
    );
  });

  test('refuse un executor sans query', async () => {
    await expect(
      assignParcelItem({}, {
        parcelId: 'parcel-1',
        orderItemId: 'item-1',
        productId: 'product-1',
        quantity: 1,
      })
    ).rejects.toThrow(/requires an executor/);
  });

  describe('garde même marché par colis', () => {
    const mk = (rows) => ({ query: jest.fn().mockResolvedValue({ rows }) });
    const parcel = { order_id: 'o1', relais_id: null };

    test('même commande : autorisé sans requête', async () => {
      const ex = mk([]);
      await assertSameMarket(ex, parcel, 'o1');
      expect(ex.query).not.toHaveBeenCalled();
    });
    test('même marché : autorisé', async () => {
      await expect(assertSameMarket(mk([{ id: 'o1', market_id: 'm1' }, { id: 'o2', market_id: 'm1' }]), parcel, 'o2')).resolves.toBeUndefined();
    });
    test('marchés différents : refusé, y compris relais NULL', async () => {
      await expect(assertSameMarket(mk([{ id: 'o1', market_id: 'm1' }, { id: 'o2', market_id: 'm2' }]), parcel, 'o2'))
        .rejects.toMatchObject({ code: 'MARKET_MISMATCH', status: 409 });
    });
    test('marché inconnu : refusé (jamais assimilé à « même marché »)', async () => {
      await expect(assertSameMarket(mk([{ id: 'o1', market_id: 'm1' }, { id: 'o2', market_id: null }]), parcel, 'o2'))
        .rejects.toMatchObject({ code: 'MARKET_UNKNOWN' });
    });
    test('addParcelItemTraced applique la garde avant toute écriture', async () => {
      const calls = [];
      const ex = { query: jest.fn(async (sql) => {
        calls.push(sql);
        if (/FROM parcels WHERE id/.test(sql)) return { rows: [{ id: 'p1', order_id: 'o1', reference: 'P', status: 'draft', relais_id: null }] };
        if (/FROM order_items oi JOIN orders/.test(sql)) return { rows: [{ id: 'i2', quantity: 1, product_id: 'x', order_id: 'o2', relais_id: 'r' }] };
        if (/FROM orders WHERE id = ANY/.test(sql)) return { rows: [{ id: 'o1', market_id: 'm1' }, { id: 'o2', market_id: 'm2' }] };
        return { rows: [] };
      }) };
      await expect(addParcelItemTraced(ex, { parcelId: 'p1', orderItemId: 'i2', actorId: 'u' })).rejects.toMatchObject({ code: 'MARKET_MISMATCH' });
      expect(calls.some((q) => /INSERT INTO parcel_items/.test(q))).toBe(false);
    });
    test('findParcelMarketViolations est en lecture seule', async () => {
      const ex = mk([{ parcel_id: 'p1' }]);
      expect(await findParcelMarketViolations(ex)).toEqual([{ parcel_id: 'p1' }]);
      expect(ex.query.mock.calls[0][0]).toMatch(/^\s*SELECT/);
      expect(ex.query.mock.calls[0][0]).not.toMatch(/UPDATE|DELETE|INSERT/);
    });
  });
});

describe('assertSameMarket (garde canonique exportée, lecture seule)', () => {
  const { assertSameMarket } = require('../../services/parcel-item-mutation-service');
  const exec = rows => ({ query: jest.fn(async () => ({ rows })) });
  test('même commande : aucune requête, accepté', async () => {
    const e = exec([]);
    await expect(assertSameMarket(e, { order_id: 'o1' }, 'o1')).resolves.toBeUndefined();
    expect(e.query).not.toHaveBeenCalled();
  });
  test('marchés différents : 409 MARKET_MISMATCH', async () => {
    const e = exec([{ id: 'o1', market_id: 'm1' }, { id: 'o2', market_id: 'm2' }]);
    await expect(assertSameMarket(e, { order_id: 'o1' }, 'o2')).rejects.toMatchObject({ code: 'MARKET_MISMATCH', status: 409 });
  });
  test('marché inconnu : 409 MARKET_UNKNOWN', async () => {
    const e = exec([{ id: 'o1', market_id: 'm1' }, { id: 'o2', market_id: null }]);
    await expect(assertSameMarket(e, { order_id: 'o1' }, 'o2')).rejects.toMatchObject({ code: 'MARKET_UNKNOWN', status: 409 });
  });
});

describe('releaseCancelledMemberships — refus avant toute écriture', () => {
  const { releaseCancelledMemberships } = require('../../services/parcel-item-mutation-service');
  const line = { id: 'pi-1', order_item_id: 'oi-1', product_id: 'p-1', parcel_id: 'old', quantity: 1, qty_shipped: 0, qty_received: 0, qty_collected: 0, parcel_type: 'standard', parcel_reference: 'KOM-1' };
  const executor = (rows, deleted = rows.length) => ({ query: jest.fn(async sql => (/^\s*SELECT/.test(sql) ? { rows } : { rows: [], rowCount: deleted })) });
  const args = { orderItemIds: ['oi-1'], toParcelId: 'new', actorId: 'u-1' };

  test.each([
    ['reliquat remboursé', { parcel_type: 'backorder' }, 'PARCEL_LINE_REFUNDED_NOT_REASSIGNABLE'],
    ['article expédié', { qty_shipped: 1 }, 'PARCEL_LINE_ALREADY_SHIPPED'],
    ['article remis', { qty_collected: 1 }, 'PARCEL_LINE_ALREADY_SHIPPED'],
  ])('%s', async (_name, change, code) => {
    const db = executor([line, { ...line, id: 'pi-2', ...change }]);
    await expect(releaseCancelledMemberships(db, args)).rejects.toMatchObject({ code, status: 409 });
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('suppression partielle : erreur, aucune trace mensongère', async () => {
    const db = executor([line], 0);
    await expect(releaseCancelledMemberships(db, args)).rejects.toMatchObject({ code: 'PARCEL_ITEM_NOT_RELEASED' });
    expect(db.query.mock.calls.some(([sql]) => /parcel_events/.test(sql))).toBe(false);
  });

  test('aucune ligne annulée : aucun effet', async () => {
    const db = executor([]);
    await expect(releaseCancelledMemberships(db, args)).resolves.toEqual([]);
    expect(db.query).toHaveBeenCalledTimes(1);
  });
});
