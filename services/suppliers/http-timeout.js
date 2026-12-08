/**
 * @komerce-arch
 * @role          supplier-http-timeout-policy
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        fetch implementation, timeout ms, supplier call error
 * @outputs       bounded fetch, retry|definitive classification, uncertain-create flag
 * @depends       none
 * @used-by       services/suppliers/connectors/cj-connector.js, services/suppliers/cj-fulfillment-adapter.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_silent_hang, retry_only_transient, uncertain_create_reads_back_before_retry
 */
'use strict';

const DEFAULT_TIMEOUT_MS = 15000;
const WRAPPED = Symbol.for('komerce.supplier.timeout');

function timeoutError(ms, url) {
  const error = new Error(`SUPPLIER_TIMEOUT:${ms}ms`);
  error.code = 'SUPPLIER_TIMEOUT';
  error.timeout_ms = ms;
  error.url_host = (() => { try { return new URL(String(url)).host; } catch (_) { return null; } })();
  return error;
}

/**
 * Enveloppe un fetch : abort au délai, et course contre une minuterie même si l'implémentation
 * ignore `signal` (doublure de test ou client tiers). Idempotent : un fetch déjà enveloppé est rendu tel quel.
 */
function withTimeout(fetchImpl, ms = DEFAULT_TIMEOUT_MS) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl requis');
  if (fetchImpl[WRAPPED]) return fetchImpl;
  const limit = Number.isSafeInteger(ms) && ms > 0 ? ms : DEFAULT_TIMEOUT_MS;
  const wrapped = (url, init = {}) => {
    const controller = new AbortController();
    let timer;
    const expiry = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(timeoutError(limit, url)); }, limit);
      timer.unref?.();
    });
    const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
    return Promise.race([fetchImpl(url, { ...init, signal }), expiry]).finally(() => clearTimeout(timer));
  };
  wrapped[WRAPPED] = true;
  return wrapped;
}

const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT']);

/** 'retry' | 'definitive' pour une erreur d'appel fournisseur. */
function classifySupplierError(error) {
  if (!error) return 'definitive';
  if (error.code === 'SUPPLIER_TIMEOUT' || error.name === 'AbortError') return 'retry';
  const status = Number(error.status);
  if (status === 429 || (status >= 500 && status <= 599)) return 'retry';
  const code = error.code || error.cause?.code;
  if (NETWORK_CODES.has(code)) return 'retry';
  if (error instanceof TypeError && /fetch failed/i.test(error.message)) return 'retry';
  if (/^CJ_NON_JSON_RESPONSE:(429|5\d\d)$/.test(String(error.message))) return 'retry';
  return 'definitive';
}

/** Une création est incertaine si la requête a pu atteindre le fournisseur sans réponse exploitable. */
function isUncertainCreate(error) {
  return classifySupplierError(error) === 'retry' && Number(error?.status) !== 429;
}

module.exports = { DEFAULT_TIMEOUT_MS, withTimeout, classifySupplierError, isUncertainCreate };
