/**
 * @komerce-arch
 * @role          verify-qr-collection
 * @domain        orders
 * @layer         service
 * @criticality   medium
 * @inputs        token, orderId, user (agent_relais/admin)
 * @outputs       collected status, scan row, pickup_proof document
 * @depends       db.js, qrcode, services/order-status-machine.js, services/notification-service.js, utils/parcelSync.js, services/documents/pickup-proof.js
 * @used-by       routes/orders/qr.js
 * @db-read       orders, recipients, relais, users
 * @db-write      orders, scans
 * @db-txn        resolve_before_behavior_change
 * @doctrine      pickup_collected_proof, resolve_before_behavior_change
 * @impact-areas  orders
 * @version       2026-06
 */

'use strict';

/**
 * I-SWEEP-2 — Vérification QR transactionnelle.
 *
 * Corrige le risque identifié dans routes/scans.js : verify-qr passait
 * l'order en collected puis lançait safeSyncScanToParcels après COMMIT.
 * Ici, order transition + invalidation QR + scan + parcel sync sont dans
 * la même transaction.
 */

const db = require('../db');
const { notifyText } = require('../services/notification-service'); // ZG-1: remplace sendSMS
const { resolveQrCollection } = require('./qr-collection-core');
const log = require('../utils/logger').child({ module: 'verify-qr-collection' });
const pickupProofService = require('./documents/pickup-proof');

async function verifyQrCollection({ token, orderId, user }) {
  if (!token) return { status: 400, body: { error: 'token est requis' } };
  if (!user?.id || !user?.role) throw new Error('[verifyQrCollection] user requis');

  const client = await db.getClient();

  try {
    await client.query('BEGIN');

    // P5-L5 : validation + transition + invalidation QR + scan + parcelSync
    // sont désormais dans qr-collection-core.js, partagé avec scan-operations.js
    // (verifyQr). ROLLBACK déjà exécuté par le noyau sur tout `ok:false`.
    const result = await resolveQrCollection({ client, token, orderId, user });
    if (!result.ok) return result.response;

    const { order } = result;

    await client.query('COMMIT');

    // Preuve de retrait (post-commit, non bloquant)
    pickupProofService.issueForLatestHandoff(order.id, { issuedBy: user.id }).catch(err => {
      log.warn({ err, order_id: order.id }, '[verify-qr] émission preuve de retrait échouée (non-fatal)');
    });

    if (order.user_phone) {
      notifyText(
        order.user_phone,
        `Komerce · Votre colis ${order.reference} a bien été récupéré par ${order.recipient_name || 'le destinataire'}. Merci pour votre confiance ! 🎉`,
        'collected',
        order.id
      ).catch(err => log.error({ err }, 'Notification QR collect error'));
    }

    if (order.user_id) {
      try {
        // O7.3 (provider loyalty) : importait auparavant routes/loyalty.js
        // (une route, pas une boundary de feature). Voir docs/O7_3_BOUNDARY_ANALYSIS.md.
        const { recalculateLoyalty } = require('./loyalty-service');
        recalculateLoyalty(db, order.user_id)
          .catch(e => log.error({ err: e }, '[LOYALTY] recalculate error:'));
      } catch (_) { /* non-bloquant */ }
    }

    return {
      status: 200,
      body: {
        success: true,
        message: 'Remise enregistrée avec succès',
        reference: order.reference,
        recipient: order.recipient_name,
        relais: order.relais_name,
        collected_at: new Date().toISOString(),
      },
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

/* ── V35 R3 : façade transactionnelle de la session de retrait client x relais ──
 * Même autorité que verifyQrCollection : transaction, effets post-commit (preuve de retrait).
 * Aucune donnée de montant ou de paiement dans les réponses. */
const core = require('./qr-collection-core');
const { checkAgentLockout, recordAgentFailure } = require('./pickup-agent-lockout');
const QRCode = require('qrcode');

async function inSessionTx(work) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return { status: 200, body: out };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    if (err instanceof core.SessionError) return { status: err.status, body: { code: err.code }, failure: err };
    throw err;
  } finally {
    client.release();
  }
}

// Client side: issues the single QR/code for all eligible orders in one relay.
async function issueClientSessionCredential({ user, relaisId }) {
  const r = await inSessionTx(client => core.issueClientPickupCredential({
    client, userId: user.id, relaisId }));
  if (r.failure) return { status: r.status, body: r.body };
  const { token, code, expiresAt } = r.body; // shown to the client only, never stored in clear
  // Le QR encode le justificatif (jamais une donnée client) ; rendu côté serveur, aucune bibliothèque dans la boutique.
  const qrDataUrl = await QRCode.toDataURL(token, { errorCorrectionLevel: 'M', margin: 2, width: 240 });
  return { status: 201, body: { token, code, expires_at: expiresAt, qr_data_url: qrDataUrl } };
}

// Client side « Mes retraits » : relais où des unités attestées attendent, sans montant ni identité.
async function listClientWithdrawalRelays({ user }) {
  const r = await inSessionTx(client => core.listClientPickupRelays({ client, userId: user.id }));
  return r.failure ? { status: r.status, body: r.body } : { status: 200, body: { relays: r.body } };
}

async function openClientSession({ credential, agent }) {
  const lock = await inSessionTx(client => checkAgentLockout(client, agent));
  if (lock.body.locked) return { status: 429, body: { code: 'PICKUP_SESSION_AGENT_LOCKED', retry_after_min: lock.body.retryAfterMin } };
  const r = await inSessionTx(client => core.openClientPickupSession({ client, credential, agent }));
  if (r.failure && ['PICKUP_SESSION_UNKNOWN', 'PICKUP_SESSION_CREDENTIAL_INVALID', 'PICKUP_SESSION_ALREADY_USED',
    'PICKUP_SESSION_NOT_ACTIVE', 'PICKUP_SESSION_EXPIRED'].includes(r.failure.code)) {
    await inSessionTx(client => recordAgentFailure(client, agent)); // credential brute force is rate-limited per agent
  }
  return r.failure ? { status: r.status, body: r.body } : r;
}

async function scanClientSessionItem({ sessionId, agent, code }) {
  const r = await inSessionTx(client => core.recordClientSessionScan({ client, sessionId, agent, code }));
  if (r.failure) return { status: r.status, body: r.body };
  if (r.body.refused) return { status: r.body.status, body: { code: r.body.code, feedback: 'red' } };
  return r;
}

async function confirmClientSession({ sessionId, agent }) {
  const r = await inSessionTx(client => core.confirmClientPickupSession({ client, sessionId, agent }));
  if (r.failure) return { status: r.status, body: r.body };
  for (const item of r.body.results) {
    pickupProofService.issueForLatestHandoff(item.order_id, { issuedBy: agent.id }).catch(err => {
      log.warn({ err, order_id: item.order_id }, '[pickup-session] preuve de retrait échouée (non-fatal)');
    });
  }
  return { status: 200, body: { success: true, orders: r.body.results, needs_new_credential: r.body.needs_new_credential } };
}

// Une photographie cohérente, garantie READ ONLY par PostgreSQL. Pas d'appel au
// chemin transactionnel des writers, pas d'effet post-commit ni de compteur d'échec.
async function readClientSession({ sessionId, agent }) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const body = await core.readClientPickupSession({ client, sessionId, agent });
    await client.query('COMMIT');
    return { status: 200, body };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    if (err instanceof core.SessionError) return { status: err.status, body: { code: err.code } };
    throw err;
  } finally { client.release(); }
}

async function cancelClientSession({ sessionId, agent }) {
  const r = await inSessionTx(client => core.cancelClientPickupSession({ client, sessionId, agent }));
  return r.failure ? { status: r.status, body: r.body } : r;
}

module.exports = {
  verifyQrCollection,
  issueClientSessionCredential, listClientWithdrawalRelays, openClientSession, scanClientSessionItem,
  confirmClientSession, cancelClientSession, readClientSession,
};
