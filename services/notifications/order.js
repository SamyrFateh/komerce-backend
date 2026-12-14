/**
 * @komerce-arch
 * @role          notification-order
 * @domain        notification
 * @layer         service
 * @criticality   high
 * @inputs        order, payment_event, status_change, cancellation
 * @outputs       in-app notification projection
 * @depends       services/client-notification-service.js
 * @used-by       services/notification-service.js
 * @db-read       orders, recipients, relais, users
 * @db-write      client_notifications
 * @db-txn        notification_non_blocking
 * @doctrine      notification_non_bloquante, fallback_trace
 * @impact-areas  checkout, orders, customer-support, whatsapp
 * @version       2026-06
 */

'use strict';

const { reconcileOrderForId } = require('../client-notification-service');

// Compatibility facade. The committed order, not an event payload or a
// parcel scan alone, decides which in-app milestone is eligible.
async function notifyOrderCreated(order) { return reconcileOrderForId(order?.id); }
async function notifyPaymentConfirmed(orderId) { return reconcileOrderForId(orderId); }
async function notifyStatusChange(order) { return reconcileOrderForId(order?.id); }
async function notifyCancellation(order) { return reconcileOrderForId(order?.id); }

module.exports = { notifyOrderCreated, notifyPaymentConfirmed, notifyStatusChange, notifyCancellation };
