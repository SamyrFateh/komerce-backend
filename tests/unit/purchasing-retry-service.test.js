/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../utils/logger', () => {
  const mk = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() });
  return { child: mk };
});

const { hasRetryState, recordFailure, recordSuccess, runDueRetries, nextRetryDelayMs, computeDeadline, MAX_RETRY_WINDOW_MS, BLOCKED_AFTER_MS } = require('../../services/purchasing-retry-service');

const H = 3600000;
const T0 = new Date('2026-12-10T08:00:00Z');
const NOW = new Date('2026-12-10T08:00:00Z');
const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
const rules = async (key, def) => def;

function sqlOf(call) { return String(call[0]).replace(/\s+/g, ' ').trim(); }

describe('recordFailure', () => {
  function clientFor({ prev, ctx }) {
    return { query: jest.fn(async (sql) => {
      if (/FROM purchasing_retry_state WHERE/.test(sql)) return { rows: prev ? [prev] : [] };
      if (/FROM orders o/.test(sql)) return { rows: ctx ? [ctx] : [] };
      return { rows: [] };
    }) };
  }
  const base = { orderId: 'o1', itemId: 'i1', productId: 'p1' };
  const upsertArgs = (c) => c.query.mock.calls.find((x) => /INSERT INTO purchasing_retry_state/.test(x[0]))[1];

  test('premier echec transitoire : relance a +1 min, echeance 72 h sans expedition', async () => {
    const c = clientFor({});
    const r = await recordFailure(c, { ...base, error: Object.assign(new Error('x'), { status: 503 }) }, { now: () => NOW, getRuleNumber: rules });
    expect(r.outcome).toBe('retry');
    expect(r.nextRetryAt.getTime()).toBe(NOW.getTime() + 60000);
    expect(r.deadline.getTime()).toBe(NOW.getTime() + 72 * H);
    expect(upsertArgs(c)[3]).toBe(1);
  });

  test('echeance d\'expedition plus proche que 72 h', async () => {
    const c = clientFor({ ctx: { planned_departure_at: new Date(NOW.getTime() + 200 * H), hub_transit_hours: 100 } });
    const r = await recordFailure(c, { ...base, error: Object.assign(new Error('x'), { status: 502 }) }, { now: () => NOW, getRuleNumber: rules });
    expect(r.deadline.getTime()).toBe(NOW.getTime() + 52 * H);
  });

  test('3e echec : palier 15 min, premier echec conserve', async () => {
    const first = new Date(NOW.getTime() - 10 * 60000);
    const c = clientFor({ prev: { first_failed_at: first, attempts: 2, stopped_at: null } });
    const r = await recordFailure(c, { ...base, error: Object.assign(new Error('x'), { code: 'SUPPLIER_TIMEOUT' }) }, { now: () => NOW, getRuleNumber: rules });
    expect(r.attempts).toBe(3);
    expect(r.nextRetryAt.getTime()).toBe(NOW.getTime() + 15 * 60000);
    expect(upsertArgs(c)[2]).toBe(first);
  });

  test('erreur definitive : pas de prochaine relance', async () => {
    const c = clientFor({});
    const r = await recordFailure(c, { ...base, error: new Error('SKU invalide') }, { now: () => NOW, getRuleNumber: rules });
    expect(r.outcome).toBe('definitive');
    expect(r.nextRetryAt).toBeNull();
  });

  test('ligne deja arretee : aucune ecriture', async () => {
    const c = clientFor({ prev: { first_failed_at: NOW, attempts: 4, stopped_at: NOW } });
    const r = await recordFailure(c, { ...base, error: new Error('x') }, { now: () => NOW, getRuleNumber: rules });
    expect(r).toEqual({ stopped: true });
    expect(c.query.mock.calls.some((x) => /INSERT/.test(x[0]))).toBe(false);
  });

  test('recordSuccess supprime l\'etat', async () => {
    const c = { query: jest.fn(async () => ({ rows: [] })) };
    await recordSuccess(c, 'i1');
    expect(sqlOf(c.query.mock.calls[0])).toMatch(/^DELETE FROM purchasing_retry_state/);
  });
});

describe('hasRetryState', () => {
  test('vrai si une ligne existe, faux sinon', async () => {
    expect(await hasRetryState({ query: jest.fn(async () => ({ rows: [{ '?column?': 1 }] })) }, 'i1')).toBe(true);
    expect(await hasRetryState({ query: jest.fn(async () => ({ rows: [] })) }, 'i1')).toBe(false);
  });
});

describe('recalcul des echeances (date de depart modifiee)', () => {
  const deps = (db) => ({ db, now: () => NOW, log, getRuleNumber: rules, createAlert: jest.fn(), triggerPurchasing: jest.fn() });
  test('echeance recalculee au passage du job, seulement si elle change', async () => {
    const first = NOW;
    const db = { query: jest.fn(async (sql) => {
      if (/FROM purchasing_retry_state r/.test(sql)) return { rows: [
        { order_item_id: 'i1', first_failed_at: first, deadline_at: new Date(NOW.getTime() + 72 * H), planned_departure_at: new Date(NOW.getTime() + 200 * H), hub_transit_hours: null },
        { order_item_id: 'i2', first_failed_at: first, deadline_at: new Date(NOW.getTime() + 72 * H), planned_departure_at: null, hub_transit_hours: null },
      ] };
      return { rows: [] };
    }) };
    await runDueRetries(deps(db));
    const updates = db.query.mock.calls.filter((c) => /SET deadline_at/.test(c[0]));
    expect(updates).toHaveLength(1);
    expect(updates[0][1][0]).toBe('i1');
    expect(updates[0][1][1].getTime()).toBe(NOW.getTime() + 32 * H);
  });
  test('la requete de depart cible l\'expedition hub_ready du marche de la commande, la plus proche', async () => {
    const db = { query: jest.fn(async () => ({ rows: [] })) };
    await runDueRetries(deps(db));
    const q = db.query.mock.calls.map(sqlOf).find((s) => /FROM purchasing_retry_state r/.test(s));
    expect(q).toMatch(/MIN\(s\.planned_departure_at\)/);
    expect(q).toMatch(/s\.market_id = o\.market_id AND s\.stage = 'hub_ready'/);
  });
});

describe('runDueRetries', () => {
  // Simule la table : chaque UPDATE ... RETURNING ne rend les lignes qu'une fois (claim atomique).
  function makeDb({ stops = [], blocked = [], due = [] }) {
    const queues = { stop: [...stops], blocked: [...blocked], due: [...due] };
    return { query: jest.fn(async (sql) => {
      if (/SET stopped_at/.test(sql)) return { rows: queues.stop.splice(0) };
      if (/SET blocked_alerted_at/.test(sql)) return { rows: queues.blocked.splice(0) };
      if (/SET next_retry_at/.test(sql)) return { rows: queues.due.splice(0) };
      return { rows: [] };
    }) };
  }
  const mk = (over) => {
    const createAlert = jest.fn(async () => ({}));
    const triggerPurchasing = jest.fn(async () => ({}));
    return { createAlert, triggerPurchasing, deps: { now: () => NOW, log, getRuleNumber: rules, createAlert, triggerPurchasing, ...over } };
  };

  test('relance les articles dus via le declencheur existant, une fois par commande', async () => {
    const db = makeDb({ due: [{ order_id: 'o1', order_item_id: 'i1' }, { order_id: 'o1', order_item_id: 'i2' }, { order_id: 'o2', order_item_id: 'i3' }] });
    const { deps, triggerPurchasing, createAlert } = mk({ db });
    const out = await runDueRetries(deps);
    expect(triggerPurchasing.mock.calls.map((c) => c[0])).toEqual(['o1', 'o2']);
    expect(out.retried).toBe(2);
    expect(createAlert).not.toHaveBeenCalled();
  });

  test('la requete de relance exclut definitive, echeance atteinte et lignes arretees', async () => {
    const db = makeDb({});
    await runDueRetries(mk({ db }).deps);
    const q = db.query.mock.calls.map(sqlOf).find((s) => /SET next_retry_at/.test(s));
    expect(q).toMatch(/stopped_at IS NULL AND last_outcome = 'retry' AND next_retry_at <= \$1 AND deadline_at > \$1/);
  });

  test('definitive ou echeance : arret + alerte purchasing_fallback_required', async () => {
    const db = makeDb({ stops: [{ order_item_id: 'i1', order_id: 'o1', last_outcome: 'definitive', last_error_class: null, attempts: 1 }] });
    const { deps, createAlert, triggerPurchasing } = mk({ db });
    const out = await runDueRetries(deps);
    expect(out.stopped).toBe(1);
    expect(createAlert).toHaveBeenCalledTimes(1);
    expect(createAlert.mock.calls[0][1]).toMatchObject({ type: 'purchasing_fallback_required', entityId: 'o1' });
    expect(triggerPurchasing).not.toHaveBeenCalled();
    const stopSql = db.query.mock.calls.map(sqlOf).find((s) => /SET stopped_at/.test(s));
    expect(stopSql).toMatch(/last_outcome = 'definitive' OR deadline_at <= \$1/);
  });

  test('96 h : une seule alerte purchasing_order_blocked, pas de doublon au 2e passage', async () => {
    const db = makeDb({ blocked: [{ order_item_id: 'i1', order_id: 'o1' }] });
    const { deps, createAlert } = mk({ db });
    await runDueRetries(deps);
    await runDueRetries(deps);
    const blocked = createAlert.mock.calls.filter((c) => c[1].type === 'purchasing_order_blocked');
    expect(blocked).toHaveLength(1);
    const cutoffArg = db.query.mock.calls.find((c) => /SET blocked_alerted_at/.test(c[0]))[1][1];
    expect(cutoffArg.getTime()).toBe(NOW.getTime() - 96 * H);
  });

  test('deux passages : pas de relance en double (bail)', async () => {
    const db = makeDb({ due: [{ order_id: 'o1', order_item_id: 'i1' }] });
    const { deps, triggerPurchasing } = mk({ db });
    await runDueRetries(deps);
    await runDueRetries(deps);
    expect(triggerPurchasing).toHaveBeenCalledTimes(1);
    const lease = db.query.mock.calls.find((c) => /SET next_retry_at/.test(c[0]))[1][1];
    expect(lease.getTime()).toBeGreaterThan(NOW.getTime());
  });

  test('echec global du declencheur : compte l\'erreur et enregistre un echec', async () => {
    const db = makeDb({ due: [{ order_id: 'o1', order_item_id: 'i1' }] });
    db.query.mockImplementation(async (sql) => {
      if (/SET next_retry_at/.test(sql)) return { rows: [{ order_id: 'o1', order_item_id: 'i1' }] };
      return { rows: [] };
    });
    const { deps } = mk({ db, triggerPurchasing: jest.fn(async () => { throw Object.assign(new Error('down'), { status: 503 }); }) });
    const out = await runDueRetries(deps);
    expect(out.errors).toBe(1);
    expect(db.query.mock.calls.some((c) => /INSERT INTO purchasing_retry_state/.test(c[0]))).toBe(true);
  });
});

describe('politique de relance', () => {
  test('paliers 1, 5, 15 min puis horaire', () => {
    expect([1, 2, 3, 4, 10].map(nextRetryDelayMs)).toEqual([60000, 300000, 900000, 3600000, 3600000]);
  });

  test('plafond 72 h seul quand le depart prevu est absent', () => {
    expect(computeDeadline({ firstFailedAt: T0, plannedDepartureAt: null, supplierToHubHours: 120, hubMarginHours: 48 }).getTime())
      .toBe(T0.getTime() + MAX_RETRY_WINDOW_MS);
  });

  test.each([
    ['delai fournisseur absent', { supplierToHubHours: null, hubMarginHours: 48 }],
    ['marge absente', { supplierToHubHours: 120, hubMarginHours: undefined }],
  ])('donnee manquante (%s) => 72 h', (_n, extra) => {
    const d = computeDeadline({ firstFailedAt: T0, plannedDepartureAt: new Date(T0.getTime() + 10 * H), ...extra });
    expect(d.getTime()).toBe(T0.getTime() + 72 * H);
  });

  test('echeance d\'expedition plus proche que 72 h', () => {
    const departure = new Date(T0.getTime() + 200 * H);
    const d = computeDeadline({ firstFailedAt: T0, plannedDepartureAt: departure, supplierToHubHours: 120, hubMarginHours: 48 });
    expect(d.getTime()).toBe(T0.getTime() + 32 * H);
  });

  test('echeance d\'expedition plus lointaine que 72 h => 72 h', () => {
    const departure = new Date(T0.getTime() + 500 * H);
    const d = computeDeadline({ firstFailedAt: T0, plannedDepartureAt: departure, supplierToHubHours: 120, hubMarginHours: 48 });
    expect(d.getTime()).toBe(T0.getTime() + 72 * H);
  });

  test('constantes : blocage a 96 h, premier echec requis', () => {
    expect(BLOCKED_AFTER_MS).toBe(96 * H);
    expect(() => computeDeadline({})).toThrow(TypeError);
  });
});

describe('pause des relances (prestataire rouge)', () => {
  test('la requete de relance exclut les articles dont le fournisseur est rouge ; l\'arret a l\'echeance n\'en depend pas', async () => {
    const queries = [];
    const db = { query: jest.fn(async (sql) => { queries.push(String(sql).replace(/\s+/g, ' ')); return { rows: [] }; }) };
    await runDueRetries({ db, now: () => NOW, log: { error: jest.fn() }, getRuleNumber: async (k, d) => d, createAlert: jest.fn(), triggerPurchasing: jest.fn() });
    const lease = queries.find((q) => /SET next_retry_at/.test(q));
    expect(lease).toMatch(/NOT EXISTS \(SELECT 1 FROM order_items oi JOIN products p .* JOIN provider_health_state h ON h\.provider = sup\.platform AND h\.status = 'red'/);
    expect(lease).toMatch(/deadline_at > \$1/);
    const stop = queries.find((q) => /SET stopped_at/.test(q));
    expect(stop).not.toMatch(/provider_health_state/);
    expect(stop).toMatch(/deadline_at <= \$1/);
  });
  test('aucune ligne rendue (fournisseur rouge) : pas de relance, pas d\'erreur', async () => {
    const triggerPurchasing = jest.fn();
    const db = { query: jest.fn(async () => ({ rows: [] })) };
    const out = await runDueRetries({ db, now: () => NOW, log: { error: jest.fn() }, getRuleNumber: async (k, d) => d, createAlert: jest.fn(), triggerPurchasing });
    expect(triggerPurchasing).not.toHaveBeenCalled();
    expect(out).toMatchObject({ retried: 0, errors: 0 });
  });
});
