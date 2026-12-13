/**
 * @komerce-arch
 * @role          order-delivery-wave
 * @domain        orders
 * @layer         service
 * @criticality   critical
 * @inputs        transactional_pg_client, verified_buyer_id, verified_recipient_id, market_id, relais_id, market_code, expected_units
 * @outputs       unique_structured_order_reference, invisible_wave_id
 * @depends       services/relais-mutation-service.js, services/order-reference-v2.js, crypto
 * @used-by       services/order-checkout-service.js, services/pickup-collection-recorder.js
 * @db-read       orders, order_delivery_waves, relais, recipients, e2e_test_accounts
 * @db-write      order_delivery_waves
 * @db-write-via:relais-mutation-service relais
 * @db-txn        participant (must use checkout / pickup transaction)
 * @doctrine      single_market_relay_client_wave_order_reference, no_bags, no_public_wave_endpoint
 * @impact-areas  orders, checkout, logistics, pickup, market, relay, G6
 * @version       2026-11
 */
'use strict';

const { randomInt, randomUUID } = require('crypto');
const referenceV2 = require('./order-reference-v2');
const { ensureRelaisShortCode } = require('./relais-mutation-service');

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_WAVE_AGE_DAYS = 90;
const MAX_RETRIES = 64;
const MAX_ORDERS_PER_WAVE = 99;

// Separate opt-in for the isolated local recipe. No production activation
// and no change to staging's existing gate. The launcher owns the firewall;
// the writer additionally verifies the actual PostgreSQL target.
function localWaveTarget(env = process.env) {
  if (env.KOMERCE_ORDER_WAVES_ENABLED !== '1' ||
      env.KOMERCE_LOCAL_ORDER_WAVES_ENABLED !== '1' ||
      env.NODE_ENV !== 'test' || env.KOMERCE_ENV !== 'test' ||
      env.KOMERCE_DISABLE_CRONS !== 'true' ||
      env.KOMERCE_SKIP_STARTUP_MIGRATIONS !== 'true' ||
      env.KOMERCE_SKIP_BOOT_ENSURE !== 'true' ||
      Object.keys(env).some(key => key.startsWith('RAILWAY_') && env[key])) return null;
  try {
    const database = new URL(env.DATABASE_URL);
    const frontend = new URL(env.FRONTEND_URL);
    const databaseName = database.pathname.slice(1);
    if (!['postgres:', 'postgresql:'].includes(database.protocol) ||
        database.hostname !== '127.0.0.1' || !database.port ||
        !/^komerce_[a-z0-9_]+_test$/.test(databaseName) ||
        database.search || database.hash ||
        frontend.protocol !== 'http:' || frontend.hostname !== '127.0.0.1' ||
        !frontend.port || frontend.username || frontend.password ||
        frontend.pathname !== '/' || frontend.search || frontend.hash) return null;
    return { databaseName, port: Number(database.port) };
  } catch {
    return null;
  }
}

function wavesEnabled(env = process.env) {
  if (env.KOMERCE_ORDER_WAVES_ENABLED !== '1') return false;
  if (env.KOMERCE_ENV === 'staging' || localWaveTarget(env)) return true;
  const error = new Error('ORDER_WAVES_STAGING_ONLY');
  error.code = 'ORDER_WAVES_STAGING_ONLY';
  throw error;
}

async function assertLocalWaveTarget(client, { userId = null } = {}) {
  const target = localWaveTarget();
  if (!target) throw new Error('ORDER_WAVES_LOCAL_TARGET_REQUIRED');
  const { rows: [row] } = await client.query(
    `SELECT COALESCE(current_database()=$1
       AND inet_server_addr()='127.0.0.1'::inet
       AND inet_server_port()=$2, FALSE) AS target_ok,
       CASE WHEN $3::uuid IS NULL THEN TRUE ELSE EXISTS (
         SELECT 1 FROM e2e_test_accounts e WHERE e.user_id=$3::uuid
       ) END AS marked_buyer`,
    [target.databaseName, target.port, userId]
  );
  if (row?.target_ok !== true) throw new Error('ORDER_WAVES_LOCAL_DB_MISMATCH');
  if (row.marked_buyer !== true) throw new Error('ORDER_WAVES_LOCAL_TEST_BUYER_REQUIRED');
}

function randomFrom(alphabet, length) {
  let code = '';
  for (let n = 0; n < length; n++) code += alphabet[randomInt(alphabet.length)];
  return code;
}

// The first character is NOT randomized. It is the relay-local load-balanced
// letter allocated transactionally; the remaining two are collision-resistant.
function randomClientCode(letter) {
  if (!LETTERS.includes(letter) || letter.length !== 1) throw new Error('ORDER_WAVE_LETTER_INVALID');
  return letter + randomFrom(SYMBOLS, 2);
}

function validateMarketCode(value) {
  if (!/^[A-Z]{2}$/.test(value || '')) throw new Error('ORDER_WAVE_MARKET_CODE_INVALID');
  return value;
}

function buildReference({ marketCode, relayCode, clientCode, orderNumber }) {
  validateMarketCode(marketCode);
  if (!/^[A-Z]{2}(0[1-9]|[1-9][0-9])$/.test(relayCode || '') ||
      !/^[A-Z][A-HJ-NP-Z2-9]{2}$/.test(clientCode || '') ||
      !Number.isSafeInteger(orderNumber) || orderNumber < 1 || orderNumber > MAX_ORDERS_PER_WAVE) {
    throw new Error('ORDER_WAVE_REFERENCE_PART_INVALID');
  }
  return marketCode + '-' + relayCode + '-' + clientCode + String(orderNumber).padStart(2, '0');
}

function chooseLetter(rows, excluded = new Set()) {
  const totals = new Map(LETTERS.split('').map(letter => [letter, 0]));
  for (const row of rows) {
    const letter = String(row.letter || '');
    if (totals.has(letter)) totals.set(letter, totals.get(letter) + Number(row.units || 0));
  }
  const available = [...totals].filter(([letter]) => !excluded.has(letter));
  if (!available.length) throw Object.assign(new Error('ORDER_WAVE_LETTER_UNAVAILABLE'), { code: 'ORDER_WAVE_LETTER_UNAVAILABLE', status: 409 });
  const min = Math.min(...available.map(([, units]) => units));
  // For ties, start at the relay-local rotation cursor and advance clockwise.
  const allocated = rows.reduce((sum, row) => sum + Number(row.allocations || 0), 0);
  for (let offset = 0; offset < LETTERS.length; offset++) {
    const letter = LETTERS[(allocated + offset) % LETTERS.length];
    if (!excluded.has(letter) && totals.get(letter) === min) return letter;
  }
  throw new Error('ORDER_WAVE_LETTER_UNAVAILABLE');
}

// V2 shares the same recipient/relay scope and advisory lock as V1.
// An open wave's letter remains stable; only a new wave may choose a new letter.
// Its internal token is deliberately not a commercial order root.
async function reserveV2Wave(client, { wave, recipientId, marketId, relaisId, marketCode, relayCode, expectedUnits }) {
  const excluded = await referenceV2.saturatedLetters(client, { marketId, relaisId });
  let letter;
  if (wave) {
    letter = wave.client_code[0];
    if (excluded.has(letter)) {
      throw Object.assign(new Error('ORDER_REFERENCE_V2_OPEN_WAVE_LETTER_EXHAUSTED'),
        { code: 'ORDER_REFERENCE_V2_OPEN_WAVE_LETTER_EXHAUSTED', status: 409 });
    }
  } else {
    const { rows: loads } = await client.query(
      `SELECT left(client_code,1) AS letter,
         sum(CASE WHEN closed_at IS NULL THEN planned_units ELSE 0 END)::bigint AS units,
         count(*)::int AS allocations
       FROM order_delivery_waves
       WHERE market_id=$1 AND relais_id=$2 GROUP BY left(client_code,1)`,
      [marketId, relaisId]);
    letter = chooseLetter(loads, excluded);
    const token = letter + ':' + randomUUID().replace(/-/g, '');
    const { rows: [created] } = await client.query(
      `INSERT INTO order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code,planned_units,next_order_number)
       VALUES($1,$2,$3,$4,0,1) RETURNING id,client_code`,
      [recipientId, marketId, relaisId, token]);
    if (!created) throw new Error('ORDER_REFERENCE_V2_WAVE_NOT_CREATED');
    wave = created;
  }
  const root = await referenceV2.reserveRoot(client, { marketId, relaisId, marketCode, relayCode, letter });
  const { rows: [allocated] } = await client.query(
    `UPDATE order_delivery_waves SET planned_units=planned_units+$2
      WHERE id=$1 AND closed_at IS NULL RETURNING id`, [wave.id, expectedUnits]);
  if (!allocated) throw new Error('ORDER_REFERENCE_V2_WAVE_NOT_OPEN');
  return { reference: root.reference, version: 2, waveId: wave.id, relayCode, letter };
}

/**
 * Under the checkout transaction, serializes allocations for the entire relay
 * so two different recipients cannot claim the same letter/candidate concurrently.
 * The order reference is the SINGLE commercial reference.
 */
async function reserveWaveReference(client, { userId, recipientId, marketId, relaisId, marketCode, expectedUnits = 1 }) {
  if (!client || !userId || !recipientId || !marketId || !relaisId) {
    throw new Error('ORDER_WAVE_VERIFIED_SCOPE_REQUIRED');
  }
  if (!Number.isSafeInteger(expectedUnits) || expectedUnits < 1) throw new Error('ORDER_WAVE_UNITS_INVALID');
  validateMarketCode(marketCode);
  const v2 = referenceV2.requested();
  if (v2) {
    if (!wavesEnabled()) throw Object.assign(new Error('ORDER_REFERENCE_V2_WAVES_REQUIRED'),
      { code: 'ORDER_REFERENCE_V2_WAVES_REQUIRED', status: 409 });
    if (expectedUnits > referenceV2.MAX_UNITS) throw Object.assign(new Error('ORDER_REFERENCE_V2_MAX_99_UNITS'),
      { code: 'ORDER_REFERENCE_V2_MAX_99_UNITS', status: 409 });
  }
  if (process.env.KOMERCE_ORDER_WAVES_ENABLED === '1' && process.env.KOMERCE_ENV !== 'staging') {
    wavesEnabled();
    await assertLocalWaveTarget(client, { userId });
  }
  const { rows: [relay] } = await client.query(
    'SELECT id FROM relais WHERE id = $1 AND market_id = $2 AND is_active = TRUE',
    [relaisId, marketId]
  );
  if (!relay) throw new Error('ORDER_WAVE_RELAIS_NOT_IN_MARKET');
  const { rows: [recipient] } = await client.query(
    'SELECT id FROM recipients WHERE id=$1 AND user_id=$2 AND relais_id=$3',
    [recipientId, userId, relaisId]
  );
  if (!recipient) throw new Error('ORDER_WAVE_RECIPIENT_NOT_VERIFIED');

  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
    ['delivery-wave-relay:' + marketId + ':' + relaisId]);
  const relayCode = await ensureRelaisShortCode(client, { marketId, relaisId });
  const { rows: open } = await client.query(
    `SELECT id, client_code, opened_at, next_order_number
       FROM order_delivery_waves
      WHERE subject_recipient_id=$1 AND market_id=$2 AND relais_id=$3 AND closed_at IS NULL
      FOR UPDATE`,
    [recipientId, marketId, relaisId]
  );
  let wave = open[0] || null;
  if (v2) return reserveV2Wave(client, {
    wave, recipientId, marketId, relaisId, marketCode, relayCode, expectedUnits,
  });
  // Rolling back a flag must never reinterpret an internal V2 wave as a V1
  // commercial group or silently open a second group for the same recipient.
  if (wave && !/^[A-Z][A-HJ-NP-Z2-9]{2}$/.test(wave.client_code)) {
    throw Object.assign(new Error('ORDER_WAVE_V2_OPEN_LEGACY_DISABLED'),
      { code: 'ORDER_WAVE_V2_OPEN_LEGACY_DISABLED', status: 409 });
  }
  if (wave && (new Date(wave.opened_at).getTime() <= Date.now() - MAX_WAVE_AGE_DAYS * 86400000 ||
      Number(wave.next_order_number) > MAX_ORDERS_PER_WAVE)) {
    await client.query(
      `UPDATE order_delivery_waves SET closed_at=now(), close_reason='EXPIRED'
        WHERE id=$1 AND closed_at IS NULL`, [wave.id]
    );
    wave = null;
  }
  if (!wave) {
    const { rows: loads } = await client.query(
      `SELECT left(client_code, 1) AS letter,
              sum(CASE WHEN closed_at IS NULL THEN planned_units ELSE 0 END)::bigint AS units,
              count(*)::int AS allocations
         FROM order_delivery_waves
        WHERE market_id=$1 AND relais_id=$2
        GROUP BY left(client_code, 1)`,
      [marketId, relaisId]
    );
    const letter = chooseLetter(loads);
    for (let i = 0; i < MAX_RETRIES; i++) {
      const candidate = randomClientCode(letter);
      const { rows } = await client.query(
        `INSERT INTO order_delivery_waves
           (subject_recipient_id, market_id, relais_id, client_code, planned_units, next_order_number)
         VALUES ($1,$2,$3,$4,0,1)
         ON CONFLICT DO NOTHING
         RETURNING id, client_code, next_order_number`,
        [recipientId, marketId, relaisId, candidate]
      );
      if (rows.length) { wave = rows[0]; break; }
    }
    if (!wave) throw new Error('ORDER_WAVE_CODE_EXHAUSTED');
  }
  // Row-locked counter is allocated with the same transaction as INSERT orders.
  // A rollback returns both the order number and planned quantity to the pool.
  const orderNumber = Number(wave.next_order_number);
  if (!Number.isSafeInteger(orderNumber) || orderNumber < 1 || orderNumber > MAX_ORDERS_PER_WAVE) {
    throw new Error('ORDER_WAVE_ORDER_NUMBER_EXHAUSTED');
  }
  const reference = buildReference({ marketCode, relayCode, clientCode: wave.client_code, orderNumber });
  const { rows: allocated } = await client.query(
    `UPDATE order_delivery_waves
        SET next_order_number=next_order_number+1, planned_units=planned_units+$2
      WHERE id=$1 AND next_order_number=$3
      RETURNING id`,
    [wave.id, expectedUnits, orderNumber]
  );
  if (!allocated.length) throw new Error('ORDER_WAVE_CONCURRENT_NUMBER_CONFLICT');
  return { reference, waveId: wave.id, relayCode, clientCode: wave.client_code, orderNumber };
}

// V35 D1 (arbitré) : la vague d'un client dans un relais reste ouverte tant qu'une commande
// de la même vague n'est pas terminée ; le repère reste donc identique d'une arrivée à l'autre,
// y compris après un retrait partiel. Fermeture seulement quand plus rien n'est à remettre.
async function closeWaveWhenFullyHandedOff(client, orderId) {
  if (!wavesEnabled()) return false;
  const local = process.env.KOMERCE_ENV === 'test';
  if (local) await assertLocalWaveTarget(client);
  const localBuyerGuard = local ? 'AND EXISTS (SELECT 1 FROM e2e_test_accounts e WHERE e.user_id=o.user_id)' : '';
  const { rows } = await client.query(
    `UPDATE order_delivery_waves w
        SET closed_at=now(), close_reason='ALL_HANDED_OFF'
      FROM orders o
      WHERE o.id=$1 AND o.delivery_wave_id=w.id AND w.closed_at IS NULL
        ${localBuyerGuard}
        AND NOT EXISTS (
          SELECT 1 FROM orders o2
           WHERE o2.delivery_wave_id=w.id
             AND o2.status NOT IN ('collected','cancelled','refunded'))
      RETURNING w.id`,
    [orderId]
  );
  return rows.length > 0;
}

module.exports = {
  LETTERS, SYMBOLS, wavesEnabled, localWaveTarget, randomClientCode, buildReference, chooseLetter,
  reserveWaveReference, closeWaveWhenFullyHandedOff,
};
