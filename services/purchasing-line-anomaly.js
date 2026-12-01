/**
 * @komerce-arch
 * @role          purchasing-line-anomaly
 * @domain        purchasing
 * @layer         service
 * @criticality   medium
 * @inputs        grouped_purchase_order_id, purchase_line_id, reason, notify_clients
 * @outputs       canonical_incident, simulated_client_notifications
 * @depends       db.js, services/incident-write-service.js, services/client-notification-service.js
 * @used-by       routes/purchasing.js
 * @db-read       purchase_orders, purchase_lines, order_items, orders, incidents
 * @db-write      incidents, client_notifications
 * @db-txn        owns_transaction
 * @doctrine      docs/recette/responsable-hub-v35/CARTOGRAPHIE_DELTA_V42.md
 * @impact-areas  purchasing, hub
 * @version       2026-11
 */
'use strict';

const db = require('../db');
const { createSupplierLineAnomalyIncident, attestSupplierAnomalyResolution } = require('./incident-write-service');
const { emitExceptional } = require('./client-notification-service');

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function fail(status, code, message) { throw Object.assign(new Error(message), { status, code }); }

/**
 * Signale une anomalie fournisseur sur une ligne d'achat : incident canonique, aucun effet sur les quantités,
 * l'annulation ou le remboursement. `notify_clients` n'est admis que dans le périmètre de recette déjà utilisé par G6
 * (commande simulation_scope G6-BUYER et KOMERCE_ENV=staging) ; ailleurs la demande est refusée explicitement.
 */
async function reportLineAnomaly({ poId, lineId, actor, body = {} }) {
  if (!UUID.test(String(poId))) fail(400, 'INVALID_INPUT', 'po_id invalide');
  if (!UUID.test(String(lineId))) fail(400, 'INVALID_INPUT', 'line_id invalide');
  const reason = String(body.reason || '').trim();
  if (reason.length < 4 || reason.length > 500) fail(400, 'ANOMALY_REASON_REQUIRED', 'Motif obligatoire (4 à 500 caractères)');
  const notify = body.notify_clients === true;
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const { rows: [po] } = await client.query('SELECT id, order_id, status FROM purchase_orders WHERE id = $1 FOR UPDATE', [poId]);
    if (!po) fail(404, 'PURCHASE_ORDER_NOT_FOUND', 'Purchase order introuvable');
    if (po.order_id !== null) fail(409, 'PURCHASE_ORDER_NOT_GROUPED', 'Cette PO est de forme historique');
    const { rows: [line] } = await client.query(
      `SELECT pl.id, pl.order_item_id, pl.cancelled_at, oi.order_id, o.reference AS order_reference, o.user_id,
              NULLIF(to_jsonb(o)->>'simulation_scope','') AS simulation_scope
         FROM purchase_lines pl
         JOIN order_items oi ON oi.id = pl.order_item_id
         JOIN orders o ON o.id = oi.order_id
        WHERE pl.id = $1 AND pl.purchase_order_id = $2`, [lineId, poId]);
    if (!line) fail(404, 'PURCHASE_LINE_NOT_FOUND', 'Ligne introuvable dans cette PO');
    if (line.cancelled_at) fail(409, 'PURCHASE_LINE_CANCELLED', 'Ligne annulée : aucune anomalie à signaler');
    if (notify && !(process.env.KOMERCE_ENV === 'staging' && line.simulation_scope === 'G6-BUYER')) {
      fail(403, 'ANOMALY_NOTIFICATION_RECETTE_ONLY',
        'La notification client d\'une anomalie n\'est disponible qu\'en recette simulée ; elle n\'est jamais envoyée en production');
    }
    const { incident, created } = await createSupplierLineAnomalyIncident(client, {
      purchaseLineId: line.id, purchaseOrderId: po.id, orderId: line.order_id, orderItemId: line.order_item_id,
      reason, actorId: actor && actor.id ? actor.id : null,
    });
    let notification = null;
    if (notify) {
      notification = await emitExceptional({
        dbClient: client, eventKey: 'order.exception.supplier_line_anomaly', userId: line.user_id, orderId: line.order_id,
        orderReference: line.order_reference, title: 'Article en cours de vérification',
        message: '[RECETTE SIMULÉE] Votre article fait l\'objet d\'une vérification chez le fournisseur ; aucune action de votre part.',
        severity: 'important',
      });
    }
    await client.query('COMMIT');
    return { incident, created, notification_simulated: Boolean(notification) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Incidents d'anomalie rattachés au dossier d'une PO (lecture seule). */
async function listPoAnomalies(poId) {
  if (!UUID.test(String(poId))) fail(400, 'INVALID_INPUT', 'po_id invalide');
  const { rows } = await db.query(
    `SELECT id, status, title, description, order_item_id, details->>'purchase_line_id' AS purchase_line_id, detected_by, created_at, due_at, resolved_at, resolved_by,
            resolution->>'reference' AS resolution_reference
       FROM incidents
      WHERE incident_type = 'reconciliation_error' AND details->>'type' = 'supplier_line_anomaly'
        AND details->>'purchase_order_id' = $1
      ORDER BY created_at DESC LIMIT 200`, [String(poId)]);
  return { anomalies: rows };
}

async function resolvePoAnomaly({ poId, incidentId, actorId, reference }) {
  if (![poId, incidentId, actorId].every(value => UUID.test(String(value)))) {
    fail(400, 'INVALID_INPUT', 'Identifiant invalide');
  }
  const proof = typeof reference === 'string' ? reference.trim() : '';
  if (!proof || proof.length > 200) fail(400, 'ANOMALY_REFERENCE_REQUIRED', 'Référence obligatoire (200 caractères maximum)');
  const incident = await attestSupplierAnomalyResolution(db, { poId, incidentId, actorId, reference: proof });
  if (!incident) fail(409, 'ANOMALY_NOT_ACTIVE', 'Anomalie introuvable dans cette PO ou déjà clôturée');
  return incident;
}

module.exports = { reportLineAnomaly, listPoAnomalies, resolvePoAnomaly };
