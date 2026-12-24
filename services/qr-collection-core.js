/**
 * @komerce-arch
 * @role          qr-collection-core
 * @domain        orders
 * @layer         service
 * @criticality   critical
 * @inputs        client, token, orderId, user
 * @outputs       { ok:true, order, scanRow } | { ok:false, response:{status,body} }
 *                { ok:true, order, token, expiresAt, rotated } | { ok:false, response:{status,body} }
 * @depends       services/order-reference-v2.js, db.js (via client fourni par l'appelant), services/order-status-machine.js, services/scan-write-service.js, utils/parcelSync.js
 * @used-by       services/verify-qr-collection.js, services/scan-operations.js, routes/orders/qr.js
 * @db-read       order_reference_unit_receipts, order_reference_unit_labels, orders, recipients, relais, users, hub_purchase_allocations, hub_scan_labels, parcel_items, parcels, parcel_events, pickup_client_sessions, pickup_client_session_items, order_items, product_sku_physical_codes
 * @db-write      orders, pickup_client_sessions, pickup_client_session_items
 * @db-write-via:scan-write-service scans
 * @db-txn        caller_transaction_required
 * @doctrine      qr_pickup_single_validation (P5-L5)
 * @impact-areas  orders
 * @version       2026-07
 */

'use strict';

const crypto = require('crypto');
const referenceV2 = require('./order-reference-v2');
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

  if (referenceV2.isOrderReference(order.reference)) {
    await client.query('ROLLBACK');
    return {ok:false,response:{status:409,body:{code:'PICKUP_V2_EXACT_UNIT_REQUIRED',error:'Ouvrir une session client et attester les unités.'}}};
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
// V35 R-B1 : éligibilité PAR UNITÉ attestée et non remise (même client, même relais, commande payée,
// colis non annulé). Aucun filtre sur orders.status : une commande à moitié arrivée (K7C2D91 1/2) ou
// partiellement remise puis réalimentée (K5A8D24) reste éligible pour ses unités disponibles.
const AVAILABLE_UNITS_SQL = `
  SELECT oi.id AS order_item_id, oi.order_id, o.reference, oi.sku_id, oi.fulfillment_source,
         SUM(pi.qty_received - pi.qty_collected)::int AS available
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    JOIN parcel_items pi ON pi.order_item_id = oi.id
    JOIN parcels p ON p.id = pi.parcel_id AND p.cancelled_at IS NULL AND p.status = 'available'
   WHERE o.user_id = $1 AND o.relais_id = $2 AND o.payment_status::text = 'paid'
     AND o.status NOT IN ('cancelled', 'refunded')
   GROUP BY oi.id, oi.order_id, o.reference, oi.sku_id, oi.fulfillment_source
  HAVING SUM(pi.qty_received - pi.qty_collected) > 0`;

async function availableUnits(client, session) {
  const { rows } = await client.query(AVAILABLE_UNITS_SQL, [session.user_id, session.relais_id]);
  const { rows: used } = await client.query(
    `SELECT order_item_id, COUNT(*)::int AS n FROM pickup_client_session_items WHERE session_id=$1 GROUP BY order_item_id`,
    [session.id]);
  const usedBy = new Map(used.map(u => [u.order_item_id, Number(u.n)]));
  return rows.map(r => ({ ...r, scanned: usedBy.get(r.order_item_id) || 0,
    remaining: Number(r.available) - (usedBy.get(r.order_item_id) || 0) }));
}

// Legacy local only: read one attested parcel line; never guess a V2 ordinal
// or choose between distinct lines, including already scanned lines.
async function resolveLegacyLocalParcel(client, session, scan, units) {
  const legacy = units.filter(u => u.fulfillment_source === 'LOCAL_STOCK'
    && !referenceV2.isOrderReference(u.reference));
  if (!legacy.some(u => u.remaining > 0)) return null;
  const { rows: matched } = await client.query(
    `SELECT p.id AS parcel_id, pi.order_item_id, (pi.qty_received - pi.qty_collected)::int AS available
       FROM parcels p
       JOIN parcel_items pi ON pi.parcel_id=p.id
       JOIN order_items oi ON oi.id=pi.order_item_id AND oi.order_id=p.order_id
      WHERE UPPER(BTRIM(p.reference))=$2 AND p.relais_id=$3
        AND p.cancelled_at IS NULL AND p.status='available'
        AND pi.qty_received > pi.qty_collected AND pi.qty_shipped=0
        AND oi.fulfillment_source='LOCAL_STOCK' AND pi.order_item_id=ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM product_sku_physical_codes c WHERE c.product_sku_id=oi.sku_id)
        AND EXISTS (SELECT 1 FROM parcel_events pe WHERE pe.parcel_id=p.id
          AND pe.event_type='available' AND pe.metadata->>'source'='local_relay_receipt')`,
    [legacy.map(u=>u.order_item_id),scan,session.relais_id]);
  if (matched.length > 1) return { ambiguous:true };
  if (matched.length !== 1) return null;
  const local = legacy.find(u=>String(u.order_item_id)===String(matched[0].order_item_id));
  return local && local.remaining > 0 && Number(matched[0].available) > local.scanned
    ? {unit:local,labelId:null} : null;
}

// V35 « Mes retraits » : relais où le client a des unités attestées non remises (références et compteurs, aucun montant).
async function listClientPickupRelays({ client, userId }) {
  const { rows } = await client.query(
    `SELECT o.relais_id, r.name AS relais_name, SUM(pi.qty_received - pi.qty_collected)::int AS available,
            COUNT(DISTINCT o.id)::int AS orders
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       JOIN parcel_items pi ON pi.order_item_id = oi.id
       JOIN parcels p ON p.id = pi.parcel_id AND p.cancelled_at IS NULL AND p.status = 'available'
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.user_id = $1 AND o.relais_id IS NOT NULL AND o.payment_status::text = 'paid'
        AND o.status NOT IN ('cancelled', 'refunded')
      GROUP BY o.relais_id, r.name
     HAVING SUM(pi.qty_received - pi.qty_collected) > 0
      ORDER BY r.name`, [userId]);
  return rows.map((r) => ({ relais_id: r.relais_id, relais_name: r.relais_name, available: Number(r.available), orders: Number(r.orders) }));
}

async function issueClientPickupCredential({ client, userId, relaisId, ttlMinutes = SESSION_TTL_MINUTES }) {
  const units = await availableUnits(client, { id: null, user_id: userId, relais_id: relaisId });
  if (!units.length) throw new SessionError(409, 'PICKUP_SESSION_NO_ELIGIBLE_ORDER');
  // New credential => previous QR/code is revoked immediately (also after a partial pickup).
  await client.query(
    `UPDATE pickup_client_sessions SET status=CASE WHEN expires_at<=now() THEN 'EXPIRED' ELSE 'REVOKED' END, closed_at=now()
      WHERE user_id=$1 AND relais_id=$2 AND status IN ('ISSUED','OPEN')`, [userId, relaisId]);
  // Releasing unconsumed scan reservations is the same operation as cancellation.
  // Consumed sessions remain immutable: their labels cannot be scanned again.
  await client.query(`DELETE FROM pickup_client_session_items i USING pickup_client_sessions s
      WHERE i.session_id=s.id AND s.user_id=$1 AND s.relais_id=$2
        AND s.status IN ('EXPIRED','REVOKED','CANCELLED')`, [userId, relaisId]);
  const token = 'KPS1_' + crypto.randomBytes(16).toString('hex').toUpperCase();
  const code = newCode();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
  const { rows: [row] } = await client.query(
    `INSERT INTO pickup_client_sessions(user_id,relais_id,token_hash,code_hash,expires_at)
     VALUES($1,$2,$3,$4,$5) RETURNING id`, [userId, relaisId, sha(token), sha(code), expiresAt]);
  return { sessionId: row.id, token, code, expiresAt };
}

// Compteurs par commande (références seulement : ni montant, ni identité).
async function listSessionOrders(client, session) {
  const units = await availableUnits(client, session);
  const byOrder = new Map();
  for (const u of units) {
    const o = byOrder.get(u.order_id) || { id: u.order_id, reference: u.reference, available: 0, scanned: 0 };
    o.available += Number(u.available); o.scanned += u.scanned;
    byOrder.set(u.order_id, o);
  }
  const v2 = units.filter(u=>referenceV2.isOrderReference(u.reference));
  if (v2.length) {
    const {rows:exact}=await client.query(`SELECT r.order_id,r.order_item_id,r.ordinal,o.reference,
      (r.local_scan_id IS NOT NULL) AS local_unit,(i.id IS NOT NULL) AS selected
      FROM order_reference_unit_receipts r JOIN orders o ON o.id=r.order_id
      LEFT JOIN pickup_client_session_items i ON i.order_id=r.order_id AND i.reference_ordinal=r.ordinal
      WHERE o.user_id=$1 AND o.relais_id=$2 AND r.order_item_id=ANY($3::uuid[])
        AND (i.id IS NULL OR i.session_id=$4) ORDER BY r.order_id,r.ordinal`,
      [session.user_id,session.relais_id,v2.map(u=>u.order_item_id),session.id]);
    for (const u of v2) {
      const line=exact.filter(r=>r.order_id===u.order_id&&r.order_item_id===u.order_item_id);
      if(line.length!==Number(u.available) || line.filter(r=>r.selected).length!==u.scanned)
        throw new SessionError(409,'PICKUP_V2_RECEIPT_COVERAGE_INVALID');
      const order=byOrder.get(u.order_id);
      Object.assign(order,referenceV2.orderProjection(u.reference));
      (order.article_references ||= []).push(...line.map(r=>({...referenceV2.projectUnit(u.reference,r.ordinal),local_unit:r.local_unit,selected:r.selected})));
    }
  }
  return [...byOrder.values()];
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

// Lecture de reprise V43 : même périmètre que les gestes, aucun verrou, aucune
// transition (y compris à expiration), aucun hash/identifiant client en sortie.
async function readClientPickupSession({ client, sessionId, agent }) {
  if (!agent?.relais_id || !['admin', 'agent_relais'].includes(agent.role)) {
    throw new SessionError(403, 'PICKUP_SESSION_RELAY_SCOPE_REQUIRED');
  }
  const { rows: [s] } = await client.query(
    `SELECT id, user_id, relais_id, status, expires_at
       FROM pickup_client_sessions
      WHERE id=$1 AND relais_id=$2 AND opened_at IS NOT NULL`,
    [sessionId, agent.relais_id]);
  if (!s) throw new SessionError(404, 'PICKUP_SESSION_UNKNOWN');
  const status = s.status === 'OPEN' && new Date(s.expires_at) <= new Date() ? 'EXPIRED' : s.status;
  const orders = status === 'OPEN' ? await listSessionOrders(client, s) : [];
  return { sessionId: s.id, status, expiresAt: s.expires_at, orders };
}

async function lockOpenSession(client, sessionId, agent) {
  const { rows: [s] } = await client.query(`SELECT * FROM pickup_client_sessions WHERE id=$1 FOR UPDATE`, [sessionId]);
  if (!s || String(s.relais_id) !== String(agent && agent.relais_id)) throw new SessionError(404, 'PICKUP_SESSION_UNKNOWN');
  // The existing withdrawal session is the reservation; no second lease.
  if (!agent?.id || String(s.opened_by) !== String(agent.id)) throw new SessionError(403, 'PICKUP_SESSION_NOT_OWNER');
  if (s.status !== 'OPEN') throw new SessionError(409, 'PICKUP_SESSION_NOT_OPEN');
  if (new Date(s.expires_at) <= new Date()) {
    await client.query(`UPDATE pickup_client_sessions SET status='EXPIRED', closed_at=now() WHERE id=$1`, [s.id]);
    throw new SessionError(410, 'PICKUP_SESSION_EXPIRED');
  }
  return s;
}

// R-B4 : un scan article refusé donne UN retour rouge ; il n'annule jamais la session du client.
// Le compteur est informatif (audit) ; la protection anti-brute-force vit sur l'ouverture (verrou agent + limiteur).
async function refuseScan(client, session, code, status = 409) {
  await client.query(`UPDATE pickup_client_sessions SET attempts=attempts+1 WHERE id=$1`, [session.id]);
  return { refused: true, status, code, feedback: 'red' };
}

// Résolution d'un scan en UNE unité d'un article du client : QR article (import) ou code SKU existant (stock local).
async function resolveScannedUnit(client, session, scan) {
  const units = await availableUnits(client, session);
  const { rows: [label] } = await client.query(
    `SELECT l.id, a.order_item_id FROM hub_scan_labels l
       JOIN hub_purchase_allocations a ON a.id = l.allocation_id
      WHERE l.target_type='ARTICLE' AND (l.qr_value=$1 OR l.short_alias=$1) AND l.relais_id=$2`,
    [scan, session.relais_id]);
  if (label) {
    const unit = units.find(u => u.order_item_id === label.order_item_id);
    if (!unit || unit.remaining<=0) return null;
    if (!referenceV2.isOrderReference(unit.reference)) return {unit,labelId:label.id};
    const {rows:[received]}=await client.query(`SELECT r.ordinal FROM order_reference_unit_receipts r
      JOIN order_reference_unit_labels b ON b.order_id=r.order_id AND b.ordinal=r.ordinal
      WHERE r.order_id=$1 AND r.order_item_id=$2 AND b.label_id=$3 AND r.shipment_receipt_id IS NOT NULL`,
      [unit.order_id,unit.order_item_id,label.id]);
    return received ? {unit,labelId:label.id,ordinal:Number(received.ordinal)} : null;
  }
  // V2 local has no Hub QR. Explicit operator attestation of a received
  // ordinal in the authenticated session; a generic SKU cannot choose it.
  if (scan.startsWith('ARTICLE:')) {
    const value=scan.slice(8);
    const exact=referenceV2.parseReference(value);
    const candidates=units.filter(u=>u.fulfillment_source==='LOCAL_STOCK' && u.remaining>0 && referenceV2.isOrderReference(u.reference)
      && (exact?.ordinal>0 ? exact.orderReference===u.reference : referenceV2.isShortReference(value) && referenceV2.parseReference(u.reference).root===value.slice(0,5)));
    const ordinal=exact?.ordinal ?? Number(value.slice(-2));
    if (!Number.isInteger(ordinal)||ordinal<1||ordinal>99||!candidates.length) return null;
    const {rows:matches}=await client.query(`SELECT order_id,order_item_id,ordinal FROM order_reference_unit_receipts
      WHERE order_item_id=ANY($1::uuid[]) AND ordinal=$2 AND local_scan_id IS NOT NULL`,[candidates.map(u=>u.order_item_id),ordinal]);
    if(matches.length!==1)return null;
    const unit=candidates.find(u=>u.order_id===matches[0].order_id&&u.order_item_id===matches[0].order_item_id);
    return unit ? {unit,labelId:null,ordinal} : null;
  }
  // Legacy local: SKU scans still count units without a V2 serial.
  const { rows: skus } = await client.query(`SELECT DISTINCT product_sku_id FROM product_sku_physical_codes WHERE code=$1`, [scan]);
  const skuIds = new Set(skus.map(r => r.product_sku_id));
  const unit = units.find(u => u.fulfillment_source === 'LOCAL_STOCK' && !referenceV2.isOrderReference(u.reference) && skuIds.has(u.sku_id) && u.remaining > 0);
  if (unit) return { unit, labelId: null };
  // A known SKU code must never be reinterpreted as a parcel reference.
  if (skuIds.size) return null;
  return resolveLegacyLocalParcel(client, session, scan, units);
}

async function recordClientSessionScan({ client, sessionId, agent, code }) {
  const session = await lockOpenSession(client, sessionId, agent);
  const scan = String(code || '').trim().toUpperCase();
  if (!scan || scan.length > 128) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_INVALID', 400);
  const resolved = await resolveScannedUnit(client, session, scan);
  if (resolved?.ambiguous) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_AMBIGUOUS');
  if (!resolved) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'); // other client/relay, unavailable, unknown
  const { rows: ins } = resolved.ordinal ? await client.query(
    `INSERT INTO pickup_client_session_items(session_id,order_id,order_item_id,label_id,scanned_by,reference_ordinal)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
    [session.id,resolved.unit.order_id,resolved.unit.order_item_id,resolved.labelId,agent.id,resolved.ordinal]) : await client.query(
    `INSERT INTO pickup_client_session_items(session_id,order_id,order_item_id,label_id,scanned_by)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
    [session.id, resolved.unit.order_id, resolved.unit.order_item_id, resolved.labelId, agent.id]);
  if (!ins.length) return refuseScan(client, session, 'PICKUP_SESSION_ITEM_DUPLICATE');
  const orders = await listSessionOrders(client, session);
  return { refused: false, orders, scanned: orders.reduce((n, o) => n + o.scanned, 0) };
}

async function confirmClientPickupSession({ client, sessionId, agent }) {
  const session = await lockOpenSession(client, sessionId, agent);
  // Atomic single consumption: a concurrent or replayed confirm finds status<>'OPEN'.
  const { rows: [consumed] } = await client.query(
    `UPDATE pickup_client_sessions SET status='CONSUMED', closed_at=now()
      WHERE id=$1 AND status='OPEN' RETURNING id`, [session.id]);
  if (!consumed) throw new SessionError(409, 'PICKUP_SESSION_NOT_OPEN');
  const { rows: attested } = await client.query(
    `SELECT order_id, order_item_id, COUNT(*)::int AS units
       FROM pickup_client_session_items WHERE session_id=$1 GROUP BY order_id, order_item_id`, [session.id]);
  if (!attested.length) throw new SessionError(409, 'PICKUP_SESSION_EMPTY');
  const { recordCanonicalCollection, mapCanonicalCollectionError } = require('./pickup-collection-recorder');
  const byOrder = new Map();
  for (const r of attested) {
    if (!byOrder.has(r.order_id)) byOrder.set(r.order_id, []);
    byOrder.get(r.order_id).push({ order_item_id: r.order_item_id, quantity: Number(r.units) });
  }
  const results = [];
  for (const [orderId, units] of byOrder) {
    // Re-check under the order lock: same client, same relay, paid (fail-closed). No order.status filter.
    const { rows: [order] } = await client.query(
      `SELECT o.* FROM orders o WHERE o.id=$3 AND o.user_id=$1 AND o.relais_id=$2
          AND o.payment_status::text='paid' AND o.status NOT IN ('cancelled','refunded') FOR UPDATE OF o`,
      [session.user_id, session.relais_id, orderId]);
    if (!order) throw new SessionError(409, 'PICKUP_SESSION_ORDER_NOT_ELIGIBLE');
    let out;
    try {
      // UNE remise atomique par commande, avec la liste exacte des unités attestées (pas de refus du partiel).
      out = await recordCanonicalCollection({
        client, order, agentId: agent.id, role: agent.role, units,
        pickupMethod: 'PICKUP_CODE', notes: 'Remise client via session de retrait V35',
        ...(referenceV2.isOrderReference(order.reference) ? {pickupSessionId:session.id} : {}),
      });
    } catch (err) {
      const mapped = mapCanonicalCollectionError(err);
      if (mapped) throw new SessionError(mapped.status, mapped.body.code);
      throw err;
    }
    results.push({ order_id: order.id, reference: order.reference,
      units: units.reduce((n, u) => n + u.quantity, 0), order_status: out.orderStatus, partial: out.partial,
      ...(out.article_references ? {article_references:out.article_references} : {}) });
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
  SessionError,
  issueClientPickupCredential, listClientPickupRelays, openClientPickupSession, recordClientSessionScan,
  confirmClientPickupSession, cancelClientPickupSession, readClientPickupSession,
};
