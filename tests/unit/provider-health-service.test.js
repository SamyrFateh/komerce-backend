/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const { recordCall, evaluateStatus, listProviders, getProviderDetail, isProviderRed } = require('../../services/provider-health-service');

const T0 = new Date('2026-12-09T10:00:00Z').getTime();
const log = { warn: jest.fn() };
const thresholds = { redConsecutive: 5, orangeRatePct: 20, windowMin: 15, minSamples: 5 };
const rules = async (key, def) => def;

// Base en memoire : interprete les 3 requetes de recordCall (compteur horaire, etat) sans reseau.
function memDb() {
  const state = { hourly: {}, rows: {}, queries: [] };
  const client = { query: jest.fn(async (sql, p) => {
    const q = String(sql).replace(/\s+/g, ' ');
    state.queries.push({ q, p });
    if (/INSERT INTO provider_health_hourly/.test(q)) {
      const k = `${p[0]}|${p[1]}|${p[2].toISOString()}`;
      const h = state.hourly[k] || { s: 0, r: 0, d: 0, x: 0, lat: 0, n: 0 };
      h.s += p[3]; h.r += p[4]; h.d += p[5]; h.x += p[6]; h.lat += p[7]; h.n += 1;
      state.hourly[k] = h; return { rows: [] };
    }
    if (/INSERT INTO provider_health_state/.test(q)) {
      state.rows[p[0]] = state.rows[p[0]] || { status: 'green', since: p[1], recent: [], red_alerted_at: null, last_success_at: null, last_error_kind: null };
      return { rows: [] };
    }
    if (/FROM provider_health_state WHERE provider = \$1 FOR UPDATE/.test(q)) return { rows: [{ ...state.rows[p[0]] }] };
    if (/UPDATE provider_health_state/.test(q)) {
      const r = state.rows[p[0]];
      Object.assign(r, { status: p[1], since: p[2], recent: JSON.parse(p[3]), red_alerted_at: p[7] });
      if (p[4]) r.last_success_at = p[5]; else r.last_error_kind = p[6];
      return { rows: [] };
    }
    throw new Error(`requete inattendue: ${q}`);
  }) };
  return { state, db: { withTransaction: async (fn) => fn(client), query: jest.fn(async () => ({ rows: [] })) } };
}

function setup() {
  const m = memDb(); const createAlert = jest.fn(async () => ({}));
  const clock = { t: T0 };
  const deps = { db: m.db, createAlert, getRuleNumber: rules, now: () => new Date(clock.t), log };
  const call = (outcome, extra = {}) => recordCall({ provider: 'cj', operation: 'stock_read', outcome, latencyMs: 100, ...extra }, deps);
  return { m, createAlert, clock, call };
}

describe('comptage horaire', () => {
  test('agrege succes, retry, definitif, refus et latence dans la meme heure ; refus hors etat', async () => {
    const { m, call } = setup();
    await call('success', { latencyMs: 100 }); await call('retry', { latencyMs: 300 });
    await call('definitive', { latencyMs: 50 }); await call('definitive', { refused: true, latencyMs: 50 });
    const [h] = Object.values(m.state.hourly);
    expect(h).toEqual({ s: 1, r: 1, d: 1, x: 1, lat: 500, n: 4 });
    expect(m.state.rows.cj.recent).toHaveLength(3);
  });
  test('rejette noms invalides et issues inconnues, sans ecrire', async () => {
    const { m, call } = setup();
    expect((await recordCall({ provider: 'https://x.test/a?k=1', operation: 'op', outcome: 'success' }, { db: m.db, getRuleNumber: rules, now: () => new Date(T0), log })).recorded).toBe(false);
    expect((await call('bizarre')).recorded).toBe(false);
    expect(m.state.queries).toHaveLength(0);
  });
});

describe('echec d\'enregistrement non bloquant', () => {
  test('en test, sans base injectee : aucun acces base reelle', async () => {
    await expect(recordCall({ provider: 'cj', operation: 'auth', outcome: 'success', latencyMs: 1 })).resolves.toEqual({ recorded: false });
  });
  test('une base en panne ne jette jamais', async () => {
    const db = { withTransaction: async () => { throw new Error('db down'); }, query: jest.fn() };
    await expect(recordCall({ provider: 'cj', operation: 'auth', outcome: 'success', latencyMs: 1 }, { db, getRuleNumber: rules, now: () => new Date(T0), log })).resolves.toEqual({ recorded: false });
  });
  test('withTimeout rend la reponse meme si l\'enregistrement echoue', async () => {
    jest.resetModules();
    jest.doMock('../../services/provider-health-service', () => ({ recordCall: () => { throw new Error('boom'); } }));
    const { withTimeout } = require('../../services/suppliers/http-timeout');
    const res = { status: 200 };
    await expect(withTimeout(async () => res, 1000, { provider: 'cj', operation: 'auth' })('https://x.test')).resolves.toBe(res);
    jest.dontMock('../../services/provider-health-service');
  });
});

describe('transitions d\'etat', () => {
  test('vert -> orange -> rouge -> vert, « depuis » inchange tant que l\'etat est stable', async () => {
    const { m, call, clock } = setup();
    for (let i = 0; i < 5; i++) { clock.t += 1000; await call('success'); }
    const since0 = m.state.rows.cj.since;
    expect(m.state.rows.cj.status).toBe('green');
    clock.t += 1000; await call('retry'); // 1/6 = 16 % : vert
    expect(m.state.rows.cj.status).toBe('green');
    expect(m.state.rows.cj.since).toBe(since0);
    clock.t += 1000; await call('retry'); // 2/7 = 28 % : orange
    expect(m.state.rows.cj.status).toBe('orange');
    const sinceOrange = m.state.rows.cj.since;
    expect(sinceOrange.getTime()).toBe(clock.t);
    clock.t += 1000; await call('definitive'); expect(m.state.rows.cj.status).toBe('orange');
    expect(m.state.rows.cj.since).toBe(sinceOrange);
    clock.t += 1000; await call('retry'); clock.t += 1000; await call('retry');
    expect(m.state.rows.cj.status).toBe('red');
    const sinceRed = m.state.rows.cj.since;
    clock.t += 1000; await call('retry'); expect(m.state.rows.cj.since).toBe(sinceRed);
    for (let i = 0; i < 60; i++) { clock.t += 1000; await call('success'); }
    expect(m.state.rows.cj.status).toBe('green');
    expect(m.state.rows.cj.since.getTime()).toBeGreaterThan(sinceRed.getTime());
    expect(m.state.rows.cj.last_error_kind).toBe('retry');
  });
  test('evaluateStatus : sous le minimum d\'appels ou hors fenetre, jamais orange', () => {
    const t = { ...thresholds };
    expect(evaluateStatus([[T0, 'r'], [T0, 's'], [T0, 'r']], T0, t)).toBe('green');
    expect(evaluateStatus([[T0 - 3600000, 'r'], [T0 - 3600000, 'r'], [T0 - 3600000, 'r'], [T0 - 3600000, 's'], [T0, 's']], T0, t)).toBe('green');
  });
  test('4 echecs puis 1 succes : pas rouge', () => {
    expect(evaluateStatus([[T0, 'r'], [T0, 'r'], [T0, 'r'], [T0, 'r'], [T0, 's']], T0, thresholds)).not.toBe('red');
  });
});

describe('alerte', () => {
  test('une seule alerte par episode rouge, nouvelle alerte apres retour au vert', async () => {
    const { m, call, clock, createAlert } = setup();
    for (let i = 0; i < 8; i++) { clock.t += 1000; await call('retry'); }
    expect(createAlert).toHaveBeenCalledTimes(1);
    expect(createAlert.mock.calls[0][1]).toMatchObject({ type: 'provider_unavailable', severity: 'high' });
    expect(JSON.stringify(createAlert.mock.calls[0][1])).not.toMatch(/https?:|token|secret/i);
    for (let i = 0; i < 60; i++) { clock.t += 1000; await call('success'); }
    expect(m.state.rows.cj.status).toBe('green');
    for (let i = 0; i < 5; i++) { clock.t += 1000; await call('definitive'); }
    expect(createAlert).toHaveBeenCalledTimes(2);
  });
  test('un echec de creation d\'alerte ne casse pas l\'enregistrement', async () => {
    const { call, createAlert, clock } = setup();
    createAlert.mockRejectedValue(new Error('alerts down'));
    let r; for (let i = 0; i < 5; i++) { clock.t += 1000; r = await call('retry'); }
    expect(r).toMatchObject({ recorded: true, status: 'red' });
  });
});

describe('lecture', () => {
  test('liste : agregats aujourd\'hui / 7 jours, taux et latence moyenne', async () => {
    const db = { query: jest.fn()
      .mockResolvedValueOnce({ rows: [{ provider: 'cj', status: 'orange', since: 'S', last_success_at: 'L', last_error_kind: 'timeout' }] })
      .mockResolvedValueOnce({ rows: [{ provider: 'cj', success_count: '8', retry_count: '1', definitive_count: '1', refused_count: '2', latency_ms_sum: '1200', call_count: '12',
        t_success: '4', t_retry: '1', t_def: '0', t_ref: '0', t_lat: '500', t_calls: '5' }] }) };
    const [p] = await listProviders({ db, now: () => new Date(T0) });
    expect(p).toMatchObject({ provider: 'cj', status: 'orange', since: 'S', last_error_kind: 'timeout' });
    expect(p.today).toEqual({ success: 4, retry: 1, failed: 0, refused: 0, calls: 5, success_rate: 80, avg_latency_ms: 100 });
    expect(p.last_7_days).toMatchObject({ success: 8, retry: 1, failed: 1, refused: 2, success_rate: 80, avg_latency_ms: 100 });
  });
  test('detail : nom invalide => null ; inconnu => null ; sinon operations', async () => {
    expect(await getProviderDetail('../x', { db: {}, now: () => new Date(T0) })).toBeNull();
    const none = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    expect(await getProviderDetail('cj', { db: none, now: () => new Date(T0) })).toBeNull();
    const db = { query: jest.fn()
      .mockResolvedValueOnce({ rows: [{ operation: 'auth', success_count: '3', retry_count: '0', definitive_count: '0', refused_count: '0', latency_ms_sum: '30', call_count: '3', t_success: '3', t_retry: '0', t_def: '0', t_ref: '0', t_lat: '30', t_calls: '3' }] })
      .mockResolvedValueOnce({ rows: [{ status: 'green', since: 'S' }] }) };
    const d = await getProviderDetail('cj', { db, now: () => new Date(T0) });
    expect(d.operations[0]).toMatchObject({ operation: 'auth', today: { success: 3, avg_latency_ms: 10, success_rate: 100 } });
  });
  test('isProviderRed : faux en cas d\'erreur', async () => {
    expect(await isProviderRed('cj', { db: { query: async () => { throw new Error('x'); } } })).toBe(false);
    expect(await isProviderRed('cj', { db: { query: async () => ({ rows: [{}] }) } })).toBe(true);
  });
});
