/**
 * @komerce-arch
 * @role          lab-external-mocks-transport-interceptor
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        appels sortants globalThis.fetch et http/https.request, fixtures de scripts/lab/fixtures
 * @outputs       réponses simulées ou erreur LAB_EXTERNAL_CALL_BLOCKED ; journal lab-artifacts/external-calls.jsonl (sans corps, en-têtes ni secrets)
 * @depends       scripts/lab/external-mocks/guard.js, scripts/lab/external-mocks/hosts.js, scripts/lab/external-mocks/fixtures.js
 * @used-by       scripts/lab/external-mocks/index.js, tests/unit/lab-external-mocks.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_real_external_traffic_in_lab, default_deny
 * @impact-areas  developer-workflow, testing
 * @version       2026-12-v1
 */
'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { Readable, Writable } = require('stream');
const { EventEmitter } = require('events');
const { checkGuard, isLocalHost } = require('./guard');
const { providerForHost } = require('./hosts');
const fixtures = require('./fixtures');

const DEFAULT_LOG = path.resolve(__dirname, '..', '..', '..', 'lab-artifacts', 'external-calls.jsonl');
let active = null;

function blockedError(host, method, p, reason) {
  const err = new Error(`LAB_EXTERNAL_CALL_BLOCKED: ${method} ${host}${p} (${reason})`);
  err.code = 'LAB_EXTERNAL_CALL_BLOCKED';
  return err;
}

function stripHost(h) {
  const s = String(h || '');
  const bare = s.startsWith('[') ? s.replace(/^\[|\](:\d+)?$/g, '') : (s.split(':').length === 2 ? s.split(':')[0] : s);
  return bare.toLowerCase();
}

function bodyToString(body) {
  if (body == null) return null;
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  return null;
}

function install({ env = process.env, logFile = DEFAULT_LOG, fixturesDir = fixtures.FIXTURES_DIR } = {}) {
  const refusal = checkGuard(env);
  if (refusal) throw new Error(`LAB_EXTERNAL_MOCKS_REFUSED: ${refusal}`);
  if (active) return active;

  const originals = { fetch: globalThis.fetch, hReq: http.request, hGet: http.get, sReq: https.request, sGet: https.get };

  function journal(entry) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);
    } catch (_) { /* le journal ne doit jamais casser l'appel */ }
  }

  // Décision pour un appel non local. Retourne { blocked, error } ou { response, provider, scenario }.
  function decide({ host, method, p, search, rawBody }) {
    const provider = providerForHost(host, env);
    if (!provider) return { blocked: 'host_not_mocked', provider: null, scenario: null };
    // Recette locale : le faux service de messages peut déposer le DERNIER code à 6 chiffres reçu dans un fichier privé (0600), sans le journaliser ni l'afficher.
    if (env.LAB_CAPTURE_OTP_FILE && provider === 'notifications' && rawBody) {
      const m = /(?:Code Komerce\s*:\s*|"(?:otp|code)"\s*:\s*"?)(\d{6})(?!\d)/.exec(rawBody);
      if (m) { try { fs.mkdirSync(path.dirname(env.LAB_CAPTURE_OTP_FILE), { recursive: true }); fs.writeFileSync(env.LAB_CAPTURE_OTP_FILE, m[1], { mode: 0o600 }); } catch (_) { /* facultatif */ } }
    }
    const ctx = fixtures.buildContext({ method, host, path: p, search, rawBody });
    const found = fixtures.resolve(provider, ctx, env, fixturesDir);
    if (!found.route) return { blocked: found.reason, provider, scenario: found.scenario };
    return { provider, scenario: found.scenario, response: fixtures.respond(found.route, ctx) };
  }

  function record(host, method, p, d) {
    const clean = String(p).slice(0, 200);
    if (d.blocked) {
      journal({ provider: d.provider, host, method, path: clean, scenario: d.scenario, status: null, blocked: true, reason: d.blocked });
    } else {
      journal({ provider: d.provider, host, method, path: clean, scenario: d.scenario, status: d.response.hang ? null : d.response.status, hang: d.response.hang, blocked: false });
    }
  }

  const payload = (response) => (response.body === undefined || response.body === null ? '' : JSON.stringify(response.body));

  // ── fetch ──────────────────────────────────────────────────────────────
  async function labFetch(input, init) {
    let url;
    const isReq = typeof Request !== 'undefined' && input instanceof Request;
    try { url = new URL(isReq ? input.url : String(input)); } catch (_) { return originals.fetch(input, init); }
    if (!/^https?:$/.test(url.protocol) || isLocalHost(stripHost(url.hostname)) || isLocalHost(url.hostname)) return originals.fetch(input, init);
    const method = String((init && init.method) || (isReq && input.method) || 'GET').toUpperCase();
    const signal = (init && init.signal) || (isReq ? input.signal : undefined);
    let rawBody = bodyToString(init && init.body);
    if (rawBody === null && isReq && !['GET', 'HEAD'].includes(method)) rawBody = await input.clone().text().catch(() => null);
    const host = url.hostname.toLowerCase();
    const d = decide({ host, method, p: url.pathname, search: url.search, rawBody });
    record(host, method, url.pathname, d);
    if (d.blocked) throw blockedError(host, method, url.pathname, d.blocked);
    if (d.response.hang) {
      return new Promise((_, reject) => {
        const abort = () => reject(signal.reason || Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }));
        if (signal) { if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true }); }
      });
    }
    if (d.response.delayMs) await new Promise((r) => setTimeout(r, d.response.delayMs));
    const text = payload(d.response);
    const nullBody = [101, 204, 205, 304].includes(d.response.status);
    return new Response(nullBody ? null : text, { status: d.response.status, headers: { 'content-type': 'application/json', 'request-id': 'req_lab' } });
  }

  // ── http / https ───────────────────────────────────────────────────────
  class MockRequest extends Writable {
    constructor(info, cb) {
      super({ autoDestroy: false });
      this.info = info;
      this.chunks = [];
      this.headers = {};
      this.socket = Object.assign(new EventEmitter(), { connecting: false, setTimeout() {}, setKeepAlive() {}, setNoDelay() {}, destroy() {}, unref() {}, ref() {} });
      if (cb) this.once('response', cb);
      process.nextTick(() => { if (!this.destroyed) this.emit('socket', this.socket); });
      this.on('finish', () => this.respond());
    }
    _write(chunk, enc, done) { this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc)); done(); }
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; return this; }
    getHeader(k) { return this.headers[String(k).toLowerCase()]; }
    removeHeader(k) { delete this.headers[String(k).toLowerCase()]; }
    flushHeaders() {}
    setNoDelay() {}
    setSocketKeepAlive() {}
    setTimeout(ms, cb) {
      if (cb) this.once('timeout', cb);
      clearTimeout(this.tmo);
      if (ms > 0) this.tmo = setTimeout(() => this.emit('timeout'), ms);
      return this;
    }
    abort() { this.destroy(); }
    _destroy(err, cb) { clearTimeout(this.tmo); clearTimeout(this.delay); cb(err); }
    respond() {
      const { host, method, p, search } = this.info;
      const d = decide({ host, method, p, search, rawBody: Buffer.concat(this.chunks).toString('utf8') });
      record(host, method, p, d);
      if (d.blocked) { this.destroy(blockedError(host, method, p, d.blocked)); return; }
      if (d.response.hang) return;
      this.delay = setTimeout(() => {
        clearTimeout(this.tmo);
        const buf = Buffer.from(payload(d.response));
        const res = new Readable({ read() {} });
        Object.assign(res, {
          statusCode: d.response.status, statusMessage: 'LAB', httpVersion: '1.1', req: this, rawHeaders: [], complete: true,
          headers: { 'content-type': 'application/json', 'content-length': String(buf.length), 'request-id': 'req_lab' },
          setTimeout() { return res; },
        });
        res.push(buf);
        res.push(null);
        this.emit('response', res);
      }, d.response.delayMs);
    }
  }

  function wrap(orig, autoEnd) {
    return function labRequest(...args) {
      let url = null;
      let options = {};
      let cb;
      if (typeof args[0] === 'string' || args[0] instanceof URL) {
        url = new URL(String(args[0]));
        if (typeof args[1] === 'function') cb = args[1]; else { options = args[1] || {}; cb = args[2]; }
      } else { options = args[0] || {}; cb = args[1]; }
      if (options.socketPath) return orig.apply(this, args);
      const host = stripHost(options.hostname || options.host || (url && url.hostname) || 'localhost');
      if (isLocalHost(host)) return orig.apply(this, args);
      const rawPath = options.path || (url ? url.pathname + url.search : '/');
      const [p, search = ''] = String(rawPath).split('?');
      const req = new MockRequest({ host, method: String(options.method || 'GET').toUpperCase(), p, search: search ? `?${search}` : '' }, cb);
      if (autoEnd) req.end();
      return req;
    };
  }

  globalThis.fetch = labFetch;
  http.request = wrap(originals.hReq, false);
  http.get = wrap(originals.hGet, true);
  https.request = wrap(originals.sReq, false);
  https.get = wrap(originals.sGet, true);

  active = {
    uninstall() {
      globalThis.fetch = originals.fetch;
      http.request = originals.hReq; http.get = originals.hGet;
      https.request = originals.sReq; https.get = originals.sGet;
      active = null;
    },
  };
  return active;
}

function uninstall() { if (active) active.uninstall(); }

module.exports = { install, uninstall, checkGuard };
