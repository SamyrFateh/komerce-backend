'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres */
const { randomUUID } = require('node:crypto');
const db = require('../../db');
const { record, readyProof } = require('../../services/notifications/receipts');
afterAll(async () => { await db.pool.end(); });
test('accusés : rattachés par identifiant, sans jamais reculer, et lus par commande', async () => {
  const q = await db.getClient();
  try {
    await q.query('BEGIN');
    const order = randomUUID(), other = randomUUID(), id = 'msg-' + randomUUID();
    await q.query(`INSERT INTO notification_log(order_ref,channel,event,recipient,status,detail) VALUES($1,'whatsapp','available','x','sent',$2)`, [order, JSON.stringify({ messageId: id })]);
    const state = async () => (await readyProof(q, [order, other])).get(order)?.state;
    expect(await state()).toBe('sent');
    expect(await record(q, { messageId: id, status: 'vu' })).toBe('unknown_status'); expect(await state()).toBe('sent');
    await record(q, { messageId: id, status: 'Delivered' }); expect(await state()).toBe('received');
    await record(q, { messageId: id, status: 'failed' }); expect(await state()).toBe('received');
    await record(q, { messageId: id, status: 'read' }); await record(q, { messageId: id, status: 'delivered' }); expect(await state()).toBe('seen');
    expect((await readyProof(q, [other])).get(other)).toBeNull();
    expect(await record(q, { messageId: 'absent', status: 'read' })).toBe('unknown_message');
    expect((await q.query("SELECT status, detail->>'receipt_raw' raw, receipt_at IS NOT NULL dated FROM notification_log WHERE detail->>'messageId'=$1", [id])).rows).toEqual([{ status: 'sent', raw: 'vu', dated: true }]);
  } finally { await q.query('ROLLBACK'); q.release(); }
});
