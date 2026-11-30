/**
 * @komerce-arch
 * @role          qr-collection-core
 * @domain        orders
 * @layer         service
 * @criticality   critical
 * @inputs        client, token, orderId, user
 * @outputs       { ok:true, order, scanRow } | { ok:false, response:{status,body} }
 *                { ok:true, order, token, expiresAt, rotated } | { ok:false, response:{status,body} }
 * @depends       db.js (via client fourni par l'appelant), services/order-status-machine.js, services/scan-write-service.js, utils/parcelSync.js
 * @used-by       services/verify-qr-collection.js, services/scan-operations.js, routes/orders/qr.js
 * @db-read       orders, recipients, relais, users, hub_purchase_allocations, hub_scan_labels, parcel_items, parcels, pickup_client_sessions, pickup_client_session_items
 * @db-write      orders, pickup_client_sessions, pickup_client_session_items
 * @db-write-via:scan-write-service scans
 * @db-txn        caller_transaction_required
 * @doctrine      qr_pickup_single_validation (P5-L5)
 * @impact-areas  orders
 * @version       2026-07
 */

'use strict';

const crypto = require('crypto');
const { recordQrCollectionScan } = require('./scan-write-service');
const log = require('../utils/logger').child({ module: 'qr-collection-core' });

/**
 * KOMERCE — Cœur de vérification/collecte QR retrait (services/qr-collection-core.js)
 *
 * Avant (P5-L5, 2026-07) : cette logique — SELECT verrouillé, 4 gardes
 * (commande trouvée / statut 'available' / token présent / token correspond
 * / non expiré), transition vers 'collected', invalidation qr_token/
 * qr_expires_at, insertion du scan, sync colis — était dupliquée à
 * l'identique dans services/verify-qr-collection.js ET services/scan-
 * operations.js (verifyQr). Deux chemins d'entrée (QR public / scan
 * terrain), une seule vérité désormais.
 *
 * NE GÈRE PAS le BEGIN/COMMIT ni les effets post-commit (notification,
 * preuve de retrait, fidélité) : ceux-ci restent spécifiques à chaque
 * appelant (ex. seul verify-qr-collection.js émet une preuve de retrait —
 * asymétrie constatée, non tranchée ici, signalée séparément). L'appelant
 * fournit un client déjà en transaction (BEGIN déjà posé) et fait lui-même
 * le COMMIT après un `ok:true` ; sur `ok:false`, le ROLLBACK a déjà été fait
 * ici.
 *
 * Durcissement au passage : `FOR UPDATE OF o` est désormais posé dans les
 * DEUX chemins (verify-qr-collection.js l'avait déjà, scan-operations.js ne
 * l'avait pas — un SELECT non verrouillé sur ce chemin pouvait laisser deux
 * collectes concurrentes passer les gardes avant que l'une des deux
 * n'écrive).
 *
 * @param {object} opts
 * @param {object} opts.client   client transactionnel (BEGIN déjà exécuté par l'appelant)
 * @param {string} opts.token
 * @param {string} [opts.orderId]
 * @param {{id, role}} opts.user
 * @returns {Promise<{ok:true, order:object, scanRow:object}|{ok:false, response:{status:number, body:object}}>}
 */
async function resolveQrCollection({ client, token, orderId, user }) {
  const queryText = orderId
    ? `SELECT o.*,
              rc.full_name  AS recipient_name,
              rc.phone      AS recipient_phone,
              r.name        AS relais_name,
              u.phone       AS user_phone
       FROM orders o
       LEFT JOIN recipients rc ON rc.id = o.recipient_id
       LEFT JOIN relais     r  ON r.id  = o.relais_id
       LEFT JOIN users      u  ON u.id  = o.user_id
       WHERE o.id = $1 AND o.qr_token = $2
       FOR UPDATE OF o`
    : `SELECT o.*,
              rc.full_name  AS recipient_name,
              rc.phone      AS recipient_phone,
              r.name        AS relais_name,
              u.phone       AS user_phone
       FROM orders o
       LEFT JOIN recipients rc ON rc.id = o.recipient_id
       LEFT JOIN relais     r  ON r.id  = o.relais_id
       LEFT JOIN users      u  ON u.id  = o.user_id
       WHERE o.qr_token = $1
       FOR UPDATE OF o`;
  const queryParams = orderId ? [orderId, token] : [token];

  const { rows: [order] } = await client.query(queryText, queryParams);

  if (!order) {
    await client.query('ROLLBACK');
    return { ok: false, response: { status: 404, body: { error: 'Commande introuvable' } } };
  }

  if (order.status !== 'available') {
    await client.query('ROLLBACK');
    return {
      ok: false,
      response: {
        status: 422,
        body: {
          error: order.status === 'collected'
            ? 'Ce colis a déjà été remis au client'
            : `Statut incompatible : ${order.status}`,
          current_status: order.status,
        },
      },
    };
  }

  if (!order.qr_token) {
    await client.query('ROLLBACK');
    return { ok: false, response: { status: 400, body: { error: 'Aucun QR code généré pour cette commande' } } };
  }

  if (order.qr_token !== token) {
    await client.query('ROLLBACK');
    log.warn(`[VERIFY-QR] Token invalide pour ${order.reference}`);
    return { ok: false, response: { status: 400, body: { error: 'QR code invalide' } } };
  }

  if (order.qr_expires_at && new Date(order.qr_expires_at) < new Date()) {
    await client.query('ROLLBACK');
    return {
      ok: false,
      response: {
        status: 400,
        body: { error: 'QR code expiré — veuillez en générer un nouveau', expired_at: order.qr_expires_at },
      },
    };
  }

  // require() différé : évite un cycle statique avec order-status-machine.js
  // au chargement du module (même précaution que dans les deux fichiers
  // d'origine avant extraction).
  const { transitionOrderStatus } = require('./order-status-machine');

  const machineResult = await transitionOrderStatus({
    orderId: order.id,
    newStatus: 'collected',
    actor: { id: user.id, role: user.role },
    source: 'patch',
    note: 'Remise client via QR Code',
    dbClient: client,
  });

  if (!machineResult.success) {
    await client.query('ROLLBACK');
    return { ok: false, response: { status: 422, body: { error: machineResult.error } } };
  }

  await client.query(
    `UPDATE orders SET qr_token = NULL, qr_expires_at = NULL WHERE id = $1`,
    [order.id]
  );

  const scanRow = await recordQrCollectionScan(client, {
    orderId: order.id,
    scannedBy: user.id,
    location: order.relais_name || '',
    scanCode: `QR-${String(token).slice(0, 8)}`,
  });

  const { safeSyncScanToParcels } = require('../utils/parcelSync');
  await safeSyncScanToParcels({
    order_id: order.id,
    step: 'collected',
    scan_id: scanRow?.id,
    scanned_by: user.id,
    notes: 'Retrait client via QR Code — token validé',
  }, client);

  return { ok: true, order, scanRow };
}

/**
 * KOMERCE — Émission / rotation centralisée du QR de retrait (P5 §4.6/§6)
 *
 * Avant : `routes/orders/qr.js` générait et écrivait `qr_token` /
 * `qr_expires_at` directement en SQL, sans verrou de ligne, et écrasait un
 * token existant sans distinguer une première émission d'une rotation.
 * `routes/tracking.js::generateTrackingToken()` restait un second écrivain
 * mort de `qr_token`, sans expiration, jamais appelé en dehors de son propre
 * fichier.
 *
 * Après : ce noyau est le seul point d'écriture de `qr_token` /
 * `qr_expires_at` à l'émission. La route devient une façade HTTP : elle
 * ouvre la transaction (`db.withTransaction`), applique ses propres règles
 * d'autorisation (IDOR agent_relais ↔ relais) via `preWriteCheck`, puis
 * délègue la génération.
 *
 * Le verrou (`FOR UPDATE OF o`) est posé dès le SELECT et tenu jusqu'à
 * l'UPDATE : deux émissions concurrentes sur la même commande ne peuvent pas
 * toutes les deux lire "pas encore de token" avant que l'une des deux
 * n'écrive — la seconde voit forcément le token déjà posé par la première.
 *
 * `rotated` distingue explicitement les deux cas pour l'appelant (log,
 * audit, réponse HTTP) : `false` si `qr_token` était NULL avant l'écriture
 * (première émission), `true` s'il y avait déjà un token (rotation —
 * l'ancien token est immédiatement invalidé par le simple fait d'être
 * remplacé : plus aucune requête ne peut matcher dessus après ce COMMIT).
 *
 * @param {object} opts
 * @param {object} opts.client          client transactionnel (BEGIN déjà exécuté par l'appelant)
 * @param {string} opts.orderId
 * @param {number} [opts.expirationHours=48]
 * @param {(order:object) => {ok:true}|{ok:false, response:{status:number, body:object}}} [opts.preWriteCheck]
 *        Hook d'autorisation exécuté sur la ligne verrouillée, avant le
 *        contrôle de statut et avant l'écriture. Permet à l'appelant
 *        d'appliquer ses propres règles (ex. IDOR cross-relais) sans que le
 *        noyau ait à connaître `req.user`.
 * @returns {Promise<{ok:true, order:object, token:string, expiresAt:Date, rotated:boolean}|{ok:false, response:{status:number, body:object}}>}
 */
async function issueOrRotateQrToken({ client, orderId, expirationHours = 48, preWriteCheck }) {
  const { rows: [order] } = await client.query(
    `SELECT o.*,
            rc.full_name AS recipient_name,
            r.name       AS relais_name
     FROM orders o
     LEFT JOIN recipients rc ON rc.id = o.recipient_id
     LEFT JOIN relais     r  ON r.id  = o.relais_id
     WHERE o.id = $1
     FOR UPDATE OF o`,
    [orderId]
  );

  if (!order) {
    await client.query('ROLLBACK');
    return { ok: false, response: { status: 404, body: { error: 'Commande introuvable' } } };
  }

  if (typeof preWriteCheck === 'function') {
    const authz = preWriteCheck(order);
    if (!authz.ok) {
      await client.query('ROLLBACK');
      return authz;
    }
  }

  if (order.status !== 'available') {
    await client.query('ROLLBACK');
    return {
      ok: false,
      response: {
        status: 422,
        body: {
          error: `Impossible de générer un QR — statut actuel : ${order.status} (attendu : available)`,
          current_status: order.status,
        },
      },
    };
  }

  const rotated = Boolean(order.qr_token);

  // [TOK-01] Token QR = CSPRNG pur (crypto.randomBytes), non dérivé des
  // inputs (id/relaisId/timestamp/QR_SECRET) — inchangé par rapport à
  // l'ancien comportement de routes/orders/qr.js.
  const token = crypto.randomBytes(24).toString('hex'); // 48 car. hex
  const expiresAt = new Date(Date.now() + expirationHours * 60 * 60 * 1000);

  await client.query(
    `UPDATE orders SET qr_token = $1, qr_expires_at = $2, updated_at = NOW() WHERE id = $3`,
    [token, expiresAt, orderId]
  );

  log.info(
    `[QR-TOKEN] ${rotated ? 'Rotation' : 'Émission'} pour ${order.reference} — token: ${token.slice(0, 8)}... expires: ${expiresAt.toISOString()}`
  );

  return { ok: true, order, token, expiresAt, rotated };
}

/* ───────────────────────────────────────────────────────────────────────────
 * V35 R3 — Session de retrait client x relais (même autorité que le QR par commande).
 * Un justificatif opaque (QR ou code) ouvre UNE session qui couvre toutes les
 * commandes éligibles du client dans CE relais. Seuls des hashes sont stockés.
 * Le geste de remise reste le moteur canonique (pickup-collection-recorder).
 * Toutes les fonctions exigent un client transactionnel (BEGIN posé par l'appelant)
 * et lèvent SessionError : l'appelant fait ROLLBACK.
 * ─────────────────────────────────────────────────────────────────────────── */
const SESSION_TTL_MINUTES = 30;
const SESSION_MAX_ATTEMPTS = 5;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
class SessionError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
function newCode() { return [...crypto.randomBytes(8)].map(n => CODE_ALPHABET[n % CODE_ALPHABET.length]).join(''); }
function normalizeCredential(raw) {
  const v = String(raw || '').trim().toUpperCase();
  if (!/^KPS1_[A-F0-9]{32}$/.test(v) && !/^[A-HJ-NP-Z2-9]{8}$/.test(v)) throw new SessionError(400, 'PICKUP_SESSION_CREDENTIAL_INVALID');
  return v;
}
// Eligible = same client, same relay, available and PAID (fail-closed: unknown payment state is refused).
const ELIGIBLE_ORDER_SQL = `o.user_id=$1 AND o.relais_id=$2 AND o.status='available' AND o.payment_status::text='paid'`;

async function issueClientPickupCredential({ client, userId, relaisId, ttlMinutes = SESSION_TTL_MINUTES }) {
  const { rows: [eligible] } = await client.query(
    `SELECT COUNT(*)::int AS n FROM orders o WHERE ${ELIGIBLE_ORDER_SQL}`, [userId, relaisId]);
  if (!eligible || eligible.n < 1) throw new SessionError(409, 'PICKUP_SESSION_NO_ELIGIBLE_ORDER');
  // New credential => previous QR/code is revoked immediately (also after a partial pickup).
  await client.query(
    `UPDATE pickup_client_sessions SET status='REVOKED', closed_at=now()
      WHERE user_id=$1 AND relais_id=$2 AND status IN ('ISSUED','OPEN')`, [userId, relaisId]);
  const token = 'KPS1_' + crypto.randomBytes(16).toString('hex').toUpperCase();
  const code = newCode();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
  const { rows: [row] } = await client.query(
    `INSERT INTO pickup_client_sessions(user_id,relais_id,token_hash,code_hash,expires_at)
     VALUES($1,$2,$3,$4,$5) RETURNING id`, [userId, relaisId, sha(token), sha(code), expiresAt]);
  return { sessionId: row.id, token, code, expiresAt };
}

async function listSessionOrders(client, session) {
  const { rows } = await client.query(
    `SELECT o.id, o.reference,
            (SELECT COUNT(*)::int FROM pickup_client_session_items i WHERE i.session_id=$3 AND i.order_id=o.id) AS scanned
       FROM orders o WHERE ${ELIGIBLE_ORDER_SQL} ORDER BY o.created_at`,
    [session.user_id, session.relais_id, session.id]);
  return rows;
}

async function openClientPickupSession({ client, credential, agent }) {
  if (!agent || !agent.relais_id) throw new SessionError(403, 'PICKUP_SESSION_RELAY_SCOPE_REQUIRED');
  const value = normalizeCredential(credential);
  // Scope by the agent's own relay: a credential of another relay is simply unknown.
  const { rows: [session] } = await client.query(
    `SELECT * FROM pickup_client_sessions WHERE (token_hash=$1 OR code_hash=$1) AND relais_id=$2 FOR UPDATE`,
    [sha(value), agent.relais_id]);
  if (!session) throw new SessionError(404, 'PICKUP_SESSION_UNKNOWN');
  if (session.status === 'OPEN' || session.status === 'CONSUMED') throw new SessionError(409, 'PICKUP_SESSION_ALREADY_USED');
  if (session.status !== 'ISSUED') throw new SessionError(409, 'PICKUP_SESSION_NOT_ACTIVE');
  if (new Date(session.expires_at) <= new Date()) {
    await client.query(`UPDATE pickup_client_sessions SET status='EXPIRED', closed_at=now() WHERE id=$1`, [session.id]);
    throw new SessionError(410, 'PICKUP_SESSION_EXPIRED');
  }
  const { rows: [opened] } = await client.query(
    `UPDATE pickup_client_sessions SET status='OPEN', opened_by=$2, opened_at=now()
      WHERE id=$1 AND status='ISSUED' RETURNING *`, [session.id, agent.id]);
  if (!opened) throw new SessionError(409, 'PICKUP_SESSION_ALREADY_USED');
  const orders = await listSessionOrders(client, opened);
  if (!orders.length) throw new SessionError(409, 'PICKUP_SESSION_NO_ELIGIBLE_ORDER');
  // No amount, payment badge or client identity is returned: references and counters only.
  return { sessionId: opened.id, expiresAt: opened.expires_at, orders };
}

async function lockOpenSession(client, sessionId, agent) {
  const { rows: [s] } = await client.query(`SELECT * FROM pickup_client_sessions WHERE id=$1 FOR UPDATE`, [sessionId]);
  if (!s || String(s.relais_id) !== String(agent && agent.relais_id)) throw new SessionError(404, 'PICKUP_SESSION_UNKNOWN');
  if (s.status !== 'OPEN') throw new SessionError(409, 'PICKUP_SESSION_NOT_OPEN');
  if (new Date(s.expires_at) <= new Date()) {
    await client.query(`UPDATE pickup_client_sessions SET status='EXPIRED', closed_at=now() WHERE id=$1`, [s.id]);
    throw new SessionError(410, 'PICKUP_SESSION_EXPIRED');
  }
  return s;
}

// A refused scan counts as an attempt; the session locks (CANCELLED) after SESSION_MAX_ATTEMPTS.
async function refuseScan(client, session, code, status = 409) {
  const attempts = session.attempts + 1;
  await client.query(
    `UPDATE pickup_client_sessions SET attempts=$2, status=CASE WHEN $2>=$3 THEN 'CANCELLED' ELSE status END,
            closed_at=CASE WHEN $2>=$3 THEN now() ELSE closed_at END WHERE id=$1`,
    [session.id, attempts, SESSION_MAX_ATTEMPTS]);
  return { refused: true, status, code, remaining: Math.max(0, SESSION_MAX_ATTEMPTS - attempts) };
}

async function recordClientSessionScan({ client, sessionId, agent, code }) {
  const session = await lockOpenSession(client, sessionId, agent);
  const scan = String(code || '').trim().toUpperCase();
  if (!/^KQ1_[A-F0-9]{32}$/.test(scan) && !/^[A-HJ-NP-Z2-9]{8}$/.test(scan))
    return refuseScan(client, session, 'PICKUP_SESSION_ITEM_INVALID', 400);
  const { rows: [label] } = await client.query(
    `SELECT l.id, a.order_id FROM hub_scan_labels l
       JOIN hub_purchase_allocations a ON a.id=l.allocation_id
      WHERE l.target_type='ARTICLE' AND (l.qr_value=$1 OR l.short_alias=$1) AND l.relais_id=$2`,
    [scan, session.relais_id]);
  if (!label) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'); // unknown or other relay
  const { rows: [order] } = await client.query(
    `SELECT o.id FROM orders o WHERE o.id=$3 AND ${ELIGIBLE_ORDER_SQL}`,
    [session.user_id, session.relais_id, label.order_id]);
  if (!order) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'); // other client / unavailable / unpaid
  const { rows: ins } = await client.query(
    `INSERT INTO pickup_client_session_items(session_id,label_id,order_id,scanned_by)
     VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING label_id`,
    [session.id, label.id, order.id, agent.id]);
  if (!ins.length) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_DUPLICATE');
  const orders = await listSessionOrders(client, session);
  return { refused: false, orders, scanned: orders.reduce((n, o) => n + o.scanned, 0) };
}

// Un colis (parcel) est la plus petite unité que le moteur canonique remet. Il est couvert quand
// CHACUN de ses articles a été attesté (scanné) en quantité reçue. Fonction pure, testée.
function selectCoveredParcels(parcelRows, unitsByItem) {
  const remaining = new Map(Object.entries(unitsByItem));
  const parcels = new Map();
  for (const r of parcelRows) {
    if (!parcels.has(r.parcel_id)) parcels.set(r.parcel_id, []);
    parcels.get(r.parcel_id).push({ item: r.order_item_id, qty: Number(r.qty_received) });
  }
  const selected = [];
  for (const [parcelId, lines] of parcels) {
    const covered = lines.every(l => l.item && l.qty > 0 && (remaining.get(l.item) || 0) >= l.qty);
    if (!covered) continue;
    lines.forEach(l => remaining.set(l.item, remaining.get(l.item) - l.qty));
    selected.push(parcelId);
  }
  const leftover = [...remaining.values()].reduce((n, v) => n + v, 0);
  return { selected, leftover };
}

async function confirmClientPickupSession({ client, sessionId, agent }) {
  const session = await lockOpenSession(client, sessionId, agent);
  // Atomic single consumption: a concurrent or replayed confirm finds status<>'OPEN'.
  const { rows: [consumed] } = await client.query(
    `UPDATE pickup_client_sessions SET status='CONSUMED', closed_at=now()
      WHERE id=$1 AND status='OPEN' RETURNING id`, [session.id]);
  if (!consumed) throw new SessionError(409, 'PICKUP_SESSION_NOT_OPEN');
  // Le scan article n'est qu'une attestation de présence ; la remise reste celle du moteur canonique.
  const { rows: attested } = await client.query(
    `SELECT a.order_id, a.order_item_id, COUNT(*)::int AS units
       FROM pickup_client_session_items i
       JOIN hub_scan_labels l ON l.id=i.label_id
       JOIN hub_purchase_allocations a ON a.id=l.allocation_id
      WHERE i.session_id=$1 GROUP BY a.order_id, a.order_item_id`, [session.id]);
  if (!attested.length) throw new SessionError(409, 'PICKUP_SESSION_EMPTY');
  const { memberParcelPredicate } = require('./parcel-order-membership');
  const { recordCanonicalCollection } = require('./pickup-collection-recorder');
  const byOrder = new Map();
  for (const r of attested) {
    if (!byOrder.has(r.order_id)) byOrder.set(r.order_id, {});
    byOrder.get(r.order_id)[r.order_item_id] = Number(r.units);
  }
  const results = [];
  for (const [orderId, unitsByItem] of byOrder) {
    // Re-check eligibility under the order lock (fail-closed on payment).
    const { rows: [order] } = await client.query(
      `SELECT o.* FROM orders o WHERE o.id=$3 AND ${ELIGIBLE_ORDER_SQL} FOR UPDATE OF o`,
      [session.user_id, session.relais_id, orderId]);
    if (!order) throw new SessionError(409, 'PICKUP_SESSION_ORDER_NOT_ELIGIBLE');
    const { rows: parcelRows } = await client.query(
      `SELECT p.id AS parcel_id, pi.order_item_id, pi.qty_received
         FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id
        WHERE ${memberParcelPredicate('p', '$1')} AND p.status='available'
        ORDER BY p.available_at NULLS LAST, p.created_at ASC, p.id ASC`, [orderId]);
    const { selected, leftover } = selectCoveredParcels(parcelRows, unitsByItem);
    // Attested units that do not complete an available parcel cannot be handed over: refuse everything.
    if (!selected.length || leftover > 0) throw new SessionError(409, 'PICKUP_SESSION_UNITS_NOT_COVERED');
    let last = null;
    for (const parcelId of selected) {
      last = await recordCanonicalCollection({
        client, order, agentId: agent.id, role: agent.role, parcelId,
        pickupMethod: 'PICKUP_CODE', notes: 'Remise client via session de retrait V35',
      });
    }
    results.push({ order_id: order.id, reference: order.reference, parcels: selected.length,
      order_status: last.orderStatus, partial: last.partial });
  }
  // After a partial pickup the old credential is dead: the client must obtain a new one.
  return { sessionId: session.id, results, needs_new_credential: results.some(r => r.partial) };
}

async function cancelClientPickupSession({ client, sessionId, agent }) {
  const session = await lockOpenSession(client, sessionId, agent);
  await client.query(`UPDATE pickup_client_sessions SET status='CANCELLED', closed_at=now() WHERE id=$1`, [session.id]);
  await client.query(`DELETE FROM pickup_client_session_items WHERE session_id=$1`, [session.id]); // no handover recorded
  return { sessionId: session.id, cancelled: true };
}

module.exports = {
  resolveQrCollection, issueOrRotateQrToken,
  SessionError, SESSION_MAX_ATTEMPTS,
  issueClientPickupCredential, openClientPickupSession, recordClientSessionScan,
  confirmClientPickupSession, cancelClientPickupSession, selectCoveredParcels,
};
