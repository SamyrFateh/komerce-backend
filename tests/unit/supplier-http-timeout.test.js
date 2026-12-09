'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { withTimeout, classifySupplierError, isUncertainCreate, DEFAULT_TIMEOUT_MS } = require('../../services/suppliers/http-timeout');

test('un fournisseur muet est coupé au délai, même si la doublure ignore signal', async () => {
  const silent = jest.fn(() => new Promise(() => {}));
  const t0 = Date.now();
  await expect(withTimeout(silent, 30)('https://developers.cjdropshipping.com/x')).rejects.toMatchObject({ code: 'SUPPLIER_TIMEOUT', timeout_ms: 30, url_host: 'developers.cjdropshipping.com' });
  expect(Date.now() - t0).toBeLessThan(1000);
  expect(silent.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  expect(silent.mock.calls[0][1].signal.aborted).toBe(true);
});

test('réponse dans le délai : transmise telle quelle, signal appelant combiné, enveloppe idempotente', async () => {
  const ok = jest.fn(async () => ({ ok: true }));
  const once = withTimeout(ok, 1000);
  expect(withTimeout(once)).toBe(once);
  const caller = new AbortController();
  await expect(once('https://x.test', { method: 'GET', signal: caller.signal })).resolves.toEqual({ ok: true });
  expect(ok.mock.calls[0][1]).toMatchObject({ method: 'GET' });
  expect(DEFAULT_TIMEOUT_MS).toBe(15000);
  expect(() => withTimeout(null)).toThrow(TypeError);
  await expect(withTimeout(ok, -5)('https://x.test')).resolves.toEqual({ ok: true });
});

test('classement : réessayer pour silence, 429, 5xx, réseau ; définitif sinon', () => {
  expect(classifySupplierError({ code: 'SUPPLIER_TIMEOUT' })).toBe('retry');
  expect(classifySupplierError({ name: 'AbortError' })).toBe('retry');
  expect(classifySupplierError({ status: 429 })).toBe('retry');
  expect(classifySupplierError({ status: 503 })).toBe('retry');
  expect(classifySupplierError({ cause: { code: 'ECONNRESET' } })).toBe('retry');
  expect(classifySupplierError(new TypeError('fetch failed'))).toBe('retry');
  expect(classifySupplierError(new Error('CJ_NON_JSON_RESPONSE:502'))).toBe('retry');
  expect(classifySupplierError({ status: 400 })).toBe('definitive');
  expect(classifySupplierError(new Error('CJ_NON_JSON_RESPONSE:200'))).toBe('definitive');
  expect(classifySupplierError(null)).toBe('definitive');
});

test('création incertaine : silence ou 5xx oui ; 429 (requête refusée) et 4xx non', () => {
  expect(isUncertainCreate({ code: 'SUPPLIER_TIMEOUT' })).toBe(true);
  expect(isUncertainCreate({ status: 500 })).toBe(true);
  expect(isUncertainCreate({ status: 429 })).toBe(false);
  expect(isUncertainCreate({ status: 400 })).toBe(false);
});

describe('mesure passive (provider/operation optionnels)', () => {
  const record = jest.fn();
  beforeEach(() => { record.mockReset(); jest.resetModules(); jest.doMock('../../services/provider-health-service', () => ({ recordCall: record })); });
  afterEach(() => jest.dontMock('../../services/provider-health-service'));
  const load = () => require('../../services/suppliers/http-timeout').withTimeout;

  test('sans meta : aucune mesure', async () => {
    await load()(async () => ({ status: 200 }), 1000)('https://x.test');
    expect(record).not.toHaveBeenCalled();
  });
  test('2xx succes, 503 retry, 429 retry, 4xx refus metier, jamais l\'URL ni les en-tetes', async () => {
    const w = (status) => load()(async () => ({ status }), 1000, { provider: 'cj', operation: 'auth' })('https://x.test/secret?k=1', { headers: { Authorization: 'Bearer abc' } });
    for (const s of [200, 503, 429, 404]) await w(s);
    expect(record.mock.calls.map((c) => [c[0].outcome, c[0].refused === true])).toEqual([['success', false], ['retry', false], ['retry', false], ['definitive', true]]);
    expect(JSON.stringify(record.mock.calls)).not.toMatch(/secret|Bearer|x\.test/);
    expect(record.mock.calls[0][0]).toMatchObject({ provider: 'cj', operation: 'auth' });
    expect(typeof record.mock.calls[0][0].latencyMs).toBe('number');
  });
  test('timeout et erreur reseau classes via classifySupplierError, erreur propagee', async () => {
    const withT = load();
    await expect(withT(() => new Promise(() => {}), 20, { provider: 'cj', operation: 'auth' })('https://x.test')).rejects.toMatchObject({ code: 'SUPPLIER_TIMEOUT' });
    await expect(withT(async () => { throw Object.assign(new Error('x'), { code: 'ECONNRESET' }); }, 1000, { provider: 'cj', operation: 'auth' })('https://x.test')).rejects.toThrow('x');
    expect(record.mock.calls.map((c) => [c[0].outcome, c[0].errorKind])).toEqual([['retry', 'timeout'], ['retry', 'network']]);
  });
});
