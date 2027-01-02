'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres */
const { randomUUID } = require('node:crypto');
const db = require('../../db');
const reports = require('../../services/order-report-service');
afterAll(async () => { await db.pool.end(); });

test('signalement : attribué, borné au périmètre, clos avec une note ; l’absence se clôt seule', async () => {
  const q = await db.getClient();
  try {
    await q.query('BEGIN');
    const known = new Set((await q.query('SELECT code FROM markets')).rows.map(r => r.code)), codes = [];
    for (const a of 'ZYXWVUT') for (const b of 'ZYXWVUT') if (!known.has(a + b) && codes.length < 2) codes.push(a + b);
    const market = async code => (await q.query("INSERT INTO markets(code,name,currency,minor_unit,is_active,lifecycle_status) VALUES($1,'Signalements','KMF',0,TRUE,'ACTIVE') RETURNING id", [code])).rows[0].id;
    const m = await market(codes[0]), other = await market(codes[1]);
    const relay = async (name, marketId) => (await q.query("INSERT INTO relais(name,island,address,phone,market_id) VALUES($1,'Test','Test','+2693000000',$2) RETURNING id", [name, marketId])).rows[0].id;
    const r1 = await relay('Relais du port', m), r2 = await relay('Relais voisin', m);
    const user = async (role, relaisId = null) => {
      const id = randomUUID();
      await q.query('INSERT INTO users(id,full_name,email,phone,role,relais_id) VALUES($1,$2,$3,$4,$5::public.user_role,$6)',
        [id, role === 'client' ? 'Ali Said' : 'Agent ' + role, id + '@test.local', '+269' + String(3000000 + Math.floor(Math.random() * 5999999)), role, relaisId]);
      return { id, role, full_name: role === 'client' ? 'Ali Said' : 'Agent ' + role, relais_id: relaisId };
    };
    const client = await user('client'), agent = await user('agent_relais', r1), neighbour = await user('agent_relais', r2);
    const lead = await user('market_operator'), hub = await user('agent_hub'), admin = await user('admin');
    const order = async (ref, status) => (await q.query(
      `INSERT INTO orders(reference,user_id,relais_id,market_id,status,total_kmf,payment_mode) VALUES($1,$2,$3,$4,$5::order_status,1000,'cash_relais') RETURNING id`,
      [ref + randomUUID().slice(0, 6), client.id, r1, m, status])).rows[0].id;
    const ready = await order('SIG-A-', 'available'), moving = await order('SIG-B-', 'preparation');
    const mine = (actor, markets = null) => ({ actor, markets }), leadOf = mine(lead, new Set([m])), away = mine(lead, new Set([other]));
    const refuse = async (work, code) => { await q.query('SAVEPOINT s'); await expect(work()).rejects.toMatchObject({ code }); await q.query('ROLLBACK TO s'); };
    const one = async ctx => (await reports.list(q, { ...ctx, market: codes[0] }));

    // Client pas encore venu : seulement si la commande l'attend ; un seul suivi par commande.
    await refuse(() => reports.report(q, { ...mine(agent), orderId: moving, type: 'client_absent' }), 'ORDER_REPORT_NOT_READY');
    await refuse(() => reports.report(q, { ...mine(neighbour), orderId: ready, type: 'client_absent' }), 'ORDER_REPORT_ORDER');
    const absence = await reports.report(q, { ...mine(agent), orderId: ready, type: 'client_absent' });
    expect(await reports.report(q, { ...mine(agent), orderId: ready, type: 'client_absent' })).toEqual(absence);
    const link = await reports.contact(q, { ...mine(agent), id: absence.id, channel: 'whatsapp' });
    expect(decodeURIComponent(link.url)).toMatch(/^https:\/\/wa\.me\/269\d{7}\?text=Bonjour Ali, .* au relais Relais du port\./);
    expect(await one(mine(agent))).toMatchObject([{ type: 'client_absent', handler: 'relay', due_at: null, contact_count: 1, can: { contact: true, resolve: false, take: false, assign: false } }]);

    // Vrai problème : au marché d'abord, 24 h si urgent ; le relais et le Hub n'agissent que si on leur confie.
    const broken = await reports.report(q, { ...mine(agent), orderId: moving, type: 'colis_endommage', description: 'Carton ouvert', urgent: true });
    const [row] = (await one(leadOf)).filter(r => r.id === broken.id);
    expect(row).toMatchObject({ handler: 'market', urgent: true, late: false, can: { take: true, assign: true, resolve: true } });
    expect(Math.round((new Date(row.due_at) - Date.now()) / 3600000)).toBe(24);
    expect(await one(away)).toEqual([]);
    expect(await one(mine(hub))).toEqual([]);
    await refuse(() => reports.resolve(q, { ...mine(agent), id: broken.id, note: 'ok pour moi' }), 'ORDER_REPORT_GESTURE');
    await refuse(() => reports.take(q, { ...away, id: broken.id }), 'ORDER_REPORT_NOT_FOUND');
    await reports.take(q, { ...leadOf, id: broken.id });
    await reports.assign(q, { ...leadOf, id: broken.id, handler: 'hub' });
    expect(await one(mine(hub))).toMatchObject([{ id: broken.id, status: 'open', taken_by_name: null }]);

    // Retard : une alerte pour la Direction, levée quand le problème est clos.
    await q.query("UPDATE order_incidents SET due_at = now() - interval '1 hour' WHERE id = $1", [broken.id]);
    const alert = async () => (await q.query("SELECT status, severity, market_id FROM signals WHERE signal_type='order_report_overdue' AND entity_id=$1", [broken.id])).rows;
    await reports.sweep(q);
    expect(await alert()).toEqual([{ status: 'open', severity: 'urgent', market_id: m }]);
    await refuse(() => reports.resolve(q, { ...mine(hub), id: broken.id, note: ' ' }), 'ORDER_REPORT_NOTE');
    await reports.resolve(q, { ...mine(hub), id: broken.id, note: 'Article remplacé' });
    await refuse(() => reports.resolve(q, { ...mine(admin), id: broken.id, note: 'encore' }), 'ORDER_REPORT_NOT_FOUND');

    // Le client est venu : plus rien à l'écran tout de suite, puis clos au passage.
    await q.query("UPDATE orders SET status='collected' WHERE id=$1", [ready]);
    expect(await one(mine(agent))).toEqual([]);
    await reports.sweep(q);
    expect((await q.query('SELECT status, resolution_note FROM order_incidents WHERE id=$1', [absence.id])).rows).toEqual([{ status: 'closed', resolution_note: 'Commande remise au client' }]);
    expect((await q.query('SELECT count(*)::int n FROM order_comments WHERE order_id = ANY($1)', [[ready, moving]])).rows[0].n).toBe(7);
  } finally { await q.query('ROLLBACK'); q.release(); }
});
