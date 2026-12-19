/**
 * @komerce-arch
 * @role          staging-frozen-v44-delivery
 * @domain        infrastructure
 * @layer         bootstrap
 * @criticality   medium
 * @inputs        staging runtime flags, frozen V44 document
 * @outputs       byte-preserved HTML with external bridge
 * @depends       node:crypto, node:fs/promises, node:path
 * @used-by       bootstrap/html-routes.js, middleware/internal-static-guard.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      back_office_authority_from_session_capabilities
 * @impact-areas  dashboard, bootstrap
 * @version       2026-12
 */
'use strict';

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const FROZEN_SHA256 = 'ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc';
const BRIDGE = Buffer.from('<script src="/dashboards/v44/bridge/r0.js"></script>');
const CURTAIN = Buffer.from('<style id="v44-r0-curtain">body{visibility:hidden!important}</style>');
const START = Buffer.from('<meta charset="utf-8">');
const END = Buffer.from('</html>');
const DOMAINS = ['decision', 'operations', 'offer', 'records', 'management', 'administration'];
const DESTINATIONS = ['pilot', 'commerce', 'action', 'ops', 'hub', 'shipping', 'relay', 'sourcing', 'catalog',
  'stock', 'orders', 'clients', 'eco', 'cash', 'markets', 'users', 'settings', 'providers', 'docs', 'communications'];

function v44Enabled(env = process.env) {
  // KOMERCE_LOCAL_V44_ONLY: development workstation, never Railway.
  if (env.V44_FRONT === '1' && env.KOMERCE_ENV === 'test' &&
      env.KOMERCE_LOCAL_V44 === '1' && !env.RAILWAY_ENVIRONMENT_NAME &&
      ['http://127.0.0.1:3917','http://127.0.0.1:3918'].includes(env.FRONTEND_URL)) {
    try {
      const target = new URL(env.DATABASE_URL);
      if (target.protocol === 'postgresql:' && target.hostname === '127.0.0.1' &&
          target.port === '5433' && ((env.FRONTEND_URL === 'http://127.0.0.1:3917' && target.pathname === '/komerce_m06_test') || (env.FRONTEND_URL === 'http://127.0.0.1:3918' && target.pathname === '/komerce_p16_test'))) return true;
    } catch (_) { /* fail closed */ }
  }
  return env.V44_FRONT === '1' && env.KOMERCE_ENV === 'staging' &&
    (!env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT_NAME === 'staging');
}

function injectV44Bridge(frozen) {
  if (createHash('sha256').update(frozen).digest('hex') !== FROZEN_SHA256) {
    throw new Error('V44 frozen mockup hash mismatch');
  }

  const start = frozen.indexOf(START) + START.length;
  const end = frozen.lastIndexOf(END);
  if (start < START.length || end < start) throw new Error('V44 injection anchors missing');
  return Buffer.concat([frozen.subarray(0, start), CURTAIN, frozen.subarray(start, end), BRIDGE, frozen.subarray(end)]);
}

function v44Policy(frozen, previous = '') {
  const html = frozen.toString('utf8');
  const modules = [...html.matchAll(/const integrated(?:Hub|Eco)Html="([A-Za-z0-9+/=]+)"/g)]
    .map(match => Buffer.from(match[1], 'base64').toString('utf8'));
  if (modules.length !== 2) throw new Error('V44 embedded modules missing');
  const documents = [html, ...modules];
  const hash = value => "'sha256-" + createHash('sha256').update(value.replace(/\r\n?/g, '\n')).digest('base64') + "'";
  const scripts = documents.flatMap(document => [...document.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => hash(match[1])));
  const handlers = documents.flatMap(document => [...document.matchAll(/\son[a-z]+="([^"\n]{1,2048})"/gi)]
    .map(match => match[1]).filter(value => !value.includes('${') && !value.includes('<') && !value.includes('&')));
  // These are the concrete handler values emitted by the frozen navigation templates.
  handlers.push(...DOMAINS.map(id => "kmOpenDomain('" + id + "')"),
    ...DESTINATIONS.map(id => "changePage('" + id + "')"),
    ...['overview', 'sources', 'passages', 'candidates', 'portfolio'].map(id => "slTab('" + id + "')"),
    ...['En transit', 'En douane', 'Manifestes & preuves', 'Coûts documentés']
      .map(label => "chooseTab('" + label + "')"));
  const directives = String(previous || "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; frame-ancestors 'none'")
    .split(';').map(directive => directive.trim())
    .filter(directive => directive && !/^(?:script-src(?:-elem|-attr)?|frame-src)(?: |$)/.test(directive));
  directives.push("script-src 'self' " + [...new Set(scripts)].join(' '),
    "script-src-attr 'unsafe-hashes' " + [...new Set(handlers.map(hash))].join(' '), "frame-src 'self'");
  return directives.join('; ');
}

async function sendV44Admin(rootDir, res, next) {
  try {
    const frozen = await readFile(join(rootDir, 'docs/recette/v44/Komerce_V44_maquette.html'));
    const body = injectV44Bridge(frozen);
    res.setHeader('X-Admin-Generation', 'v44-r0');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', v44Policy(frozen, res.getHeader('Content-Security-Policy')));
    return res.send(body);
  } catch (error) {
    return next(error);
  }
}

module.exports = { v44Enabled, injectV44Bridge, v44Policy, sendV44Admin };
