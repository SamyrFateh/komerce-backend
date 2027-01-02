/**
 * @komerce-arch
 * @role          notification-receipts
 * @domain        notification
 * @layer         service
 * @criticality   standard
 * @inputs        accusé du prestataire (identifiant du message, statut), commandes
 * @outputs       accusé enregistré, dernier message « commande prête » par commande
 * @depends       utils/logger.js
 * @used-by       server.js, services/order-report-service.js
 * @db-read       notification_log, client_notifications
 * @db-write      notification_log
 * @doctrine      notification_non_bloquante, never_invent_a_proof
 * @impact-areas  whatsapp, customer-support, relay
 * @version       2027-01-02
 */
'use strict';

const log = require('../../utils/logger').child({ module: 'notification-receipts' });

// Mots des prestataires WhatsApp. Un mot inconnu est gardé tel quel dans `detail`, jamais traduit en preuve.
const WORDS = Object.freeze({
  delivered: 'delivered', delivrd: 'delivered', read: 'read', seen: 'read',
  failed: 'failed', fail: 'failed', undelivered: 'failed', undeliv: 'failed', rejected: 'failed', rejectd: 'failed', error: 'failed',
});
const SENT = new Set(['sent', 'submitted', 'submit', 'accepted', 'queued', 'pending']);
const word = value => String(value || '').trim().toLowerCase().slice(0, 40);

/**
 * Accusé reçu. Un accusé ne recule jamais : « lu » reste « lu », et un échec tardif n'efface pas une réception.
 * @returns {Promise<'recorded'|'unknown_message'|'ignored'|'unknown_status'>}
 */
async function record(q, { messageId, status }) {
  const id = String(messageId || '').trim().slice(0, 120), raw = word(status);
  if (!id || !raw || SENT.has(raw)) return 'ignored';
  const receipt = Object.hasOwn(WORDS, raw) ? WORDS[raw] : null;
  if (!receipt) {
    log.warn({ status: raw }, '[RECEIPT] statut prestataire inconnu, gardé sans être interprété');
    await q.query(`UPDATE notification_log SET detail = detail || jsonb_build_object('receipt_raw', $2::text) WHERE detail->>'messageId' = $1`, [id, raw]);
    return 'unknown_status';
  }
  const { rowCount } = await q.query(
    `UPDATE notification_log
        SET receipt_at = CASE WHEN receipt_status IS DISTINCT FROM $2
                               AND NOT (receipt_status = 'read' OR (receipt_status = 'delivered' AND $2 = 'failed')) THEN now() ELSE receipt_at END,
            receipt_status = CASE WHEN receipt_status = 'read' OR (receipt_status = 'delivered' AND $2 = 'failed') THEN receipt_status ELSE $2 END
      WHERE detail->>'messageId' = $1`, [id, receipt]);
  return rowCount ? 'recorded' : 'unknown_message';
}

/**
 * Ce que le client a reçu de « votre commande est prête », par commande : l'application d'abord, WhatsApp ensuite.
 * Aucune trace = null : on dit « rien ne le prouve », jamais « non reçu ».
 */
async function readyProof(q, orderIds) {
  const ids = [...new Set(orderIds.map(String))];
  if (!ids.length) return new Map();
  const { rows } = await q.query(
    `SELECT o.id::text AS order_id, app.status AS app_status, app.created_at AS app_at, app.acknowledged_at,
            wa.status AS wa_status, wa.receipt_status, COALESCE(wa.receipt_at, wa.created_at) AS wa_at
       FROM unnest($1::uuid[]) AS o(id)
       LEFT JOIN LATERAL (SELECT n.status, n.created_at, n.acknowledged_at FROM client_notifications n
                           WHERE n.entity_type = 'order' AND n.entity_id = o.id AND n.event_key = 'order.pickup_ready'
                           ORDER BY n.created_at DESC LIMIT 1) app ON TRUE
       LEFT JOIN LATERAL (SELECT l.status, l.receipt_status, l.receipt_at, l.created_at FROM notification_log l
                           WHERE l.order_ref = o.id::text AND l.event = 'available' AND l.channel = 'whatsapp'
                           ORDER BY l.created_at DESC LIMIT 1) wa ON TRUE`, [ids]);
  return new Map(rows.map(r => [r.order_id, proofOf(r)]));
}

function proofOf(r) {
  if (r.acknowledged_at) return { state: 'seen', channel: 'app', at: r.acknowledged_at };
  if (r.receipt_status === 'read') return { state: 'seen', channel: 'whatsapp', at: r.wa_at };
  if (r.receipt_status === 'delivered') return { state: 'received', channel: 'whatsapp', at: r.wa_at };
  if (r.receipt_status === 'failed' || r.wa_status === 'failed') return { state: 'failed', channel: 'whatsapp', at: r.wa_at };
  if (r.wa_status === 'sent') return { state: 'sent', channel: 'whatsapp', at: r.wa_at };
  if (r.app_at) return { state: 'waiting', channel: 'app', at: r.app_at };
  return null;
}

module.exports = { record, readyProof, proofOf };
