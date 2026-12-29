/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @test-covers scripts/lab/external-mocks/core.js scripts/lab/external-mocks/guard.js scripts/lab/external-mocks/hosts.js scripts/lab/external-mocks/fixtures.js scripts/lab/external-mocks/handlers.js scripts/lab/external-mocks/index.js features/infrastructure.feature.js .gitignore
 * Faux services externes du laboratoire : refus par défaut, scénarios, garde, journal.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const https = require('https');
const core = require('../../scripts/lab/external-mocks/core');
const handlers = require('../../scripts/lab/external-mocks/handlers');
const { withTimeout } = require('../../services/suppliers/http-timeout');

const LOCAL_ENV = { DATABASE_URL: 'postgres://u:secret-pw@localhost:5432/komerce_lab', NODE_ENV: 'test' };
const CJ = 'https://developers.cjdropshipping.com/api2.0/v1';
let tmp;
let logFile;

const readLog = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const installWith = (extra = {}) => core.install({ env: { ...LOCAL_ENV, ...extra }, logFile });

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-mocks-'));
  logFile = path.join(tmp, 'sub', 'external-calls.jsonl');
  handlers.reset();
});
afterEach(() => { core.uninstall(); jest.useRealTimers(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('refus par défaut', () => {
  test('hôte non couvert : LAB_EXTERNAL_CALL_BLOCKED en fetch et en https.request, journalisé', async () => {
    installWith();
    await expect(fetch('https://evil.example.com/x?token=abc')).rejects.toMatchObject({ code: 'LAB_EXTERNAL_CALL_BLOCKED' });
    const err = await new Promise((resolve) => {
      const req = https.request({ host: 'evil.example.com', path: '/y?k=1', method: 'POST' });
      req.on('error', resolve);
      req.end('payload');
    });
    expect(err.code).toBe('LAB_EXTERNAL_CALL_BLOCKED');
    const log = readLog();
    expect(log.map((l) => [l.host, l.blocked])).toEqual([['evil.example.com', true], ['evil.example.com', true]]);
  });

  test('scénario inconnu : refus, jamais d’appel réel', async () => {
    installWith({ LAB_SCENARIO_CJ: 'inexistant' });
    await expect(fetch(`${CJ}/product/query?pid=1`)).rejects.toMatchObject({ code: 'LAB_EXTERNAL_CALL_BLOCKED' });
  });

  test('localhost passe sans interception ni journal', async () => {
    const http = require('http');
    const server = http.createServer((req, res) => res.end('ok'));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    installWith();
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/ping`);
      expect(await res.text()).toBe('ok');
    } finally { server.close(); }
    expect(fs.existsSync(logFile)).toBe(false);
  });
});

describe('scénarios CJ', () => {
  test('nominal : token, détail, stock, création puis relecture, doublon 1603003', async () => {
    installWith();
    const tokenRes = await fetch(`${CJ}/authentication/getAccessToken`, { method: 'POST', body: JSON.stringify({ apiKey: 'SECRET-KEY' }) });
    expect((await tokenRes.json()).data.accessToken).toBeTruthy();
    const detail = await (await fetch(`${CJ}/product/query?pid=P1`)).json();
    expect(detail.data.variants[0].vid).toBe('P1-VID-1');
    const body = JSON.stringify({ orderNumber: 'KOM-PO-1', products: [{ vid: 'P1-VID-1', quantity: 2 }] });
    const created = await (await fetch(`${CJ}/shopping/order/createOrderV2`, { method: 'POST', body })).json();
    expect(created.data.orderNumber).toBe('KOM-PO-1');
    const read = await (await fetch(`${CJ}/shopping/order/getOrderDetail?orderId=KOM-PO-1`)).json();
    expect(read.data.productList).toEqual([{ vid: 'P1-VID-1', quantity: 2 }]);
    const dup = await (await fetch(`${CJ}/shopping/order/createOrderV2`, { method: 'POST', body })).json();
    expect(dup.code).toBe(1603003);
  });

  test('rate_limited_429', async () => {
    installWith({ LAB_SCENARIO_CJ: 'rate_limited_429' });
    const res = await fetch(`${CJ}/product/query?pid=P1`);
    expect(res.status).toBe(429);
    expect((await res.json()).result).toBe(false);
    expect(readLog()[0]).toMatchObject({ provider: 'cj', scenario: 'rate_limited_429', status: 429 });
  });

  test('hang : le délai de 15 s du code produit coupe l’appel (timers faux)', async () => {
    jest.useFakeTimers();
    installWith({ LAB_SCENARIO_CJ: 'hang' });
    const guarded = withTimeout(fetch, 15000);
    const pending = guarded(`${CJ}/product/query?pid=P1`);
    const assertion = expect(pending).rejects.toMatchObject({ code: 'SUPPLIER_TIMEOUT' });
    await jest.advanceTimersByTimeAsync(15000);
    await assertion;
    expect(readLog()[0]).toMatchObject({ scenario: 'hang', status: null, hang: true });
  });
});

describe('http.request et autres prestataires', () => {
  test('Stripe via https.request : intention relue à l’identique, refus net en declined', async () => {
    installWith();
    const call = (method, p, body) => new Promise((resolve, reject) => {
      const req = https.request({ host: 'api.stripe.com', path: p, method }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString()) }));
      });
      req.on('error', reject);
      req.end(body);
    });
    const created = await call('POST', '/v1/payment_intents', 'amount=1500&currency=eur&metadata[order_id]=7');
    expect(created.json).toMatchObject({ amount: 1500, currency: 'eur', metadata: { order_id: '7' } });
    expect((await call('GET', `/v1/payment_intents/${created.json.id}`)).json.id).toBe(created.json.id);
    core.uninstall();
    installWith({ LAB_SCENARIO_STRIPE: 'declined' });
    const declined = await call('POST', '/v1/payment_intents', 'amount=1');
    expect(declined.status).toBe(402);
    expect(declined.json.error.code).toBe('card_declined');
  });

  test('notifications et imagekit nominal, 503 sur demande', async () => {
    installWith();
    expect((await (await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', body: '{}' })).json()).messageId).toBeTruthy();
    expect((await (await fetch('https://upload.imagekit.io/api/v1/files/upload', { method: 'POST', body: 'x' })).json()).fileId).toBeTruthy();
    core.uninstall();
    installWith({ LAB_SCENARIO_NOTIFICATIONS: 'unavailable_503' });
    expect((await fetch('https://authkey.io/restapi/requestjson.php', { method: 'POST', body: '{}' })).status).toBe(503);
  });

  test('mobile money : hôtes pris dans les variables d’URL', async () => {
    installWith({ MTN_MOMO_CG_BASE_URL: 'https://momo.lab-host.test', ORANGE_MONEY_CM_PAYMENT_URL: 'https://orange.lab-host.test/pay' });
    expect((await fetch('https://momo.lab-host.test/collection/v1_0/requesttopay', { method: 'POST', body: '{}' })).status).toBe(202);
    const init = await (await fetch('https://orange.lab-host.test/pay', { method: 'POST', body: '{"order_id":"A"}' })).json();
    expect(init.payment_url).toBeTruthy();
  });
});

describe('garde anti-staging/prod', () => {
  test.each([
    [{ DATABASE_URL: 'postgres://u:p@db.railway.internal:5432/x' }],
    [{ DATABASE_URL: 'postgres://u:p@localhost/x?host=db.prod.example.com' }],
    [{ DATABASE_URL: '' }],
    [{ DATABASE_URL: 'postgres://u:p@localhost/x', NODE_ENV: 'production' }],
  ])('checkGuard refuse %j et install lève', (env) => {
    expect(core.checkGuard(env)).toEqual(expect.any(String));
    expect(() => core.install({ env, logFile })).toThrow(/LAB_EXTERNAL_MOCKS_REFUSED/);
  });

  test('le préchargement quitte en code 1 sur base non locale, quelles que soient les variables LAB_*', () => {
    const entry = path.resolve(__dirname, '../../scripts/lab/external-mocks');
    const run = (env) => cp.spawnSync(process.execPath, ['-r', entry, '-e', 'process.exit(0)'], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
    const refused = run({ DATABASE_URL: 'postgres://u:p@db.example.com/x', LAB_SCENARIO_CJ: 'nominal', LAB_ALLOW_REMOTE: '1', KOMERCE_ENV: 'lab' });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/Refus de démarrer/);
    expect(run({ DATABASE_URL: 'postgres://u:p@127.0.0.1/x' }).status).toBe(0);
  });
});

describe('journal', () => {
  test('une ligne JSON par appel, sans corps, en-têtes, query ni secret', async () => {
    installWith();
    await fetch(`${CJ}/authentication/getAccessToken?apiKey=QUERY-SECRET`, { method: 'POST', headers: { 'CJ-Access-Token': 'HDR-SECRET' }, body: JSON.stringify({ apiKey: 'BODY-SECRET' }) });
    const raw = fs.readFileSync(logFile, 'utf8');
    expect(raw.trim().split('\n')).toHaveLength(1);
    for (const secret of ['QUERY-SECRET', 'HDR-SECRET', 'BODY-SECRET', 'secret-pw']) expect(raw).not.toContain(secret);
    expect(Object.keys(readLog()[0]).sort()).toEqual(['blocked', 'hang', 'host', 'method', 'path', 'provider', 'scenario', 'status', 'ts']);
  });
});

describe('capture OTP opt-in (recette locale)', () => {
  const body = JSON.stringify({ text: 'Code Komerce : 482913' });
  const send = () => fetch('https://authkey.io/restapi/requestjson.php', { method: 'POST', body });

  test('désactivée par défaut : aucun fichier de capture', async () => {
    const capture = path.join(tmp, 'otp');
    installWith();
    await send();
    expect(fs.existsSync(capture)).toBe(false);
  });

  test('activée : fichier 0600, code absent du journal et de la sortie', async () => {
    const capture = path.join(tmp, 'cap', 'otp');
    const out = jest.spyOn(process.stdout, 'write');
    const err = jest.spyOn(process.stderr, 'write');
    installWith({ LAB_CAPTURE_OTP_FILE: capture });
    await send();
    expect(fs.readFileSync(capture, 'utf8')).toBe('482913');
    if (process.platform !== 'win32') expect(fs.statSync(capture).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(logFile, 'utf8')).not.toContain('482913');
    expect([...out.mock.calls, ...err.mock.calls].flat().join('')).not.toContain('482913');
    out.mockRestore(); err.mockRestore();
  });

  test('seul le fournisseur notifications est capturé', async () => {
    const capture = path.join(tmp, 'otp');
    installWith({ LAB_CAPTURE_OTP_FILE: capture });
    await fetch('https://api.stripe.com/v1/payment_intents', { method: 'POST', body });
    expect(fs.existsSync(capture)).toBe(false);
  });

  test('garde anti-staging : installation refusée, rien capturé', () => {
    const capture = path.join(tmp, 'otp');
    expect(() => core.install({ env: { DATABASE_URL: 'postgres://u:p@db.example.com:5432/x', NODE_ENV: 'test', LAB_CAPTURE_OTP_FILE: capture }, logFile })).toThrow(/REFUSED/);
    expect(fs.existsSync(capture)).toBe(false);
  });

  test('le dossier de capture lab-artifacts/ n’est pas versionné', () => {
    const ignore = fs.readFileSync(path.join(__dirname, '..', '..', '.gitignore'), 'utf8').split('\n');
    expect(ignore).toContain('lab-artifacts/');
  });
});
