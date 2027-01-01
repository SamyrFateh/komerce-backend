/**
 * @komerce-arch
 * @role          refund-desk-api
 * @domain        refunds
 * @layer         route
 * @criticality   high
 * @inputs        authenticated admin or relay cash holder
 * @outputs       refund context, list and guided settlement steps
 * @depends       middleware/auth.js, services/refund-desk-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       none
 * @db-write      none
 * @db-txn        owned by the refund writers
 * @doctrine      no_parallel_money_writer, holder_only_gives_cash
 * @impact-areas  refunds
 * @version       2027-01
 */
'use strict';
const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const desk = require('../services/refund-desk-service');
const chief = [authenticate, requireRole(['admin'])];
const both = [authenticate, requireRole(['admin', 'agent_relais'])];
const handle = (work, ok = 200) => async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store'); res.status(ok).json(await work(req)); }
  catch (error) { if (error?.status && error.code) return res.status(error.status).json({ error: error.message, code: error.code }); return next(error); }
};
router.get('/', ...both, handle(req => desk.list({ actor: req.user })));
router.get('/order/:reference', ...chief, handle(req => desk.lookup({ reference: req.params.reference, actor: req.user })));
router.post('/', ...chief, handle(req => desk.start({ orderId: req.body?.order_id, orderItemId: req.body?.order_item_id, incidentId: req.body?.incident_id, quantity: req.body?.quantity, operationKey: req.body?.operation_key, actor: req.user }), 201));
router.get('/:id', ...both, handle(req => desk.detail({ id: req.params.id, actor: req.user })));
router.post('/:id/assign', ...chief, handle(req => desk.assign({ id: req.params.id, holderId: req.body?.holder_id, actor: req.user })));
router.post('/:id/give', ...both, handle(req => desk.give({ id: req.params.id, piece: req.body?.piece, receipt: req.body?.receipt, actor: req.user })));
router.post('/:id/prepare-send', ...chief, handle(req => desk.prepareSend({ id: req.params.id, number: req.body?.number, senderId: req.body?.sender_id, actor: req.user })));
router.post('/:id/confirm-send', ...chief, handle(req => desk.confirmSend({ id: req.params.id, number: req.body?.number, transfer: req.body?.transfer, actor: req.user })));
module.exports = router;
