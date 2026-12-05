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
const HEADER_END = Buffer.from('</header>');

function v44Enabled(env = process.env) {
  return env.V44_FRONT === '1' && env.KOMERCE_ENV === 'staging' &&
    (!env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT_NAME === 'staging');
}

function injectV44Bridge(frozen) {
  if (createHash('sha256').update(frozen).digest('hex') !== FROZEN_SHA256) {
    throw new Error('V44 frozen mockup hash mismatch');
  }

  const index = frozen.indexOf(HEADER_END);
  if (index === -1) throw new Error('V44 header missing');
  const end = index + HEADER_END.length;
  return Buffer.concat([frozen.subarray(0, end), BRIDGE, frozen.subarray(end)]);
}

async function sendV44Admin(rootDir, res, next) {
  try {
    const frozen = await readFile(join(rootDir, 'docs/recette/v44/Komerce_V44_maquette.html'));
    const body = injectV44Bridge(frozen);
    res.setHeader('X-Admin-Generation', 'v44-r0');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    // Keep the existing Helmet policy and independently disable inline fixtures and embedded documents.
    res.append('Content-Security-Policy', "script-src 'self'; script-src-attr 'none'; frame-src 'none'; object-src 'none'");
    return res.send(body);
  } catch (error) {
    return next(error);
  }
}

module.exports = { v44Enabled, injectV44Bridge, sendV44Admin };
