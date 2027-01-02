/**
 * @komerce-arch
 * @role          order-reports
 * @domain        dashboard
 * @criticality   standard
 * @inputs        signalement, geste (prendre, confier, relancer, clore), périmètre de l'acteur
 * @outputs       signalements ouverts, gestes permis, alertes de retard
 * @depends       services/signal-service.js, services/notifications/receipts.js
 * @db-write      order_incidents, order_comments
 * @db-read       order_incidents, orders, relais, markets, users, recipients
 * @used-by       routes/order-reports.js, routes/relay-dashboard.js, routes/hub-dashboard.js, bootstrap/crons.js
 * @doctrine      one_writer_order_incidents, server_is_the_authority
 * @version       2027-01-02
 */
'use strict';

const signals = require('./signal-service');
const { readyProof } = require('./notifications/receipts');

const SIGNAL_TYPE = 'order_report_overdue';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = Object.freeze(['retard', 'blocage', 'paiement', 'stock', 'colis_endommage', 'colis_perdu', 'client_absent', 'autre']);
const LABEL = Object.freeze({ retard: 'Retard', blocage: 'Blocage', paiement: 'Paiement', stock: 'Stock', colis_endommage: 'Colis abîmé',
  colis_perdu: 'Colis perdu', client_absent: 'Client pas encore venu', autre: 'Autre problème' });
const HANDLERS = Object.freeze({ market: 'Responsable du marché', hub: 'Hub', relay: 'Relais' });
const OPEN = "i.status IN ('open','in_progress')";
// Commande finie : le client n'est plus attendu, même avant le passage qui clôt la ligne.
const ENDED = "('collected','cancelled','refunded')";
const URGENT = ['urgent', 'high'];
const ABSENT = 'client_absent';

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const hoursFor = priority => (URGENT.includes(priority) ? 24 : 72);

/** Seul point d'écriture d'un nouveau signalement. Une seule requête, pour rester dans la transaction de l'appelant. */
async function create(q, { orderId, type, description = null, priority = 'normal', actor, handler = null }) {
  const absent = type === ABSENT;
  const { rows: [row] } = await q.query(
    `INSERT INTO order_incidents (order_id, reporter_id, reporter_name, type, description, priority, handler, due_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::int IS NULL THEN NULL ELSE now() + make_interval(hours => $8::int) END)
     ON CONFLICT (order_id) WHERE type = 'client_absent' AND status IN ('open','in_progress')
       DO UPDATE SET description = COALESCE(EXCLUDED.description, order_incidents.description)
     RETURNING *`,
    [orderId, actor.id, actor.full_name || null, type, description, priority,
      absent ? 'relay' : handler || 'market', absent ? null : hoursFor(priority)]);
  return row;
}

/** Périmètre : la Direction voit tout, le marché ses pays, le relais ses commandes, le Hub ce qu'on lui confie. */
function scopeOf(actor, markets) {
  if (actor.role === 'admin') return { sql: 'TRUE', params: [] };
  if (actor.role === 'market_operator') return { sql: 'o.market_id = ANY($1::uuid[])', params: [[...(markets || [])]] };
  if (actor.role === 'agent_relais' && actor.relais_id) return { sql: 'o.relais_id = $1', params: [actor.relais_id] };
  if (actor.role === 'agent_hub') return { sql: "i.handler = 'hub'", params: [] };
  throw fail(403, 'ORDER_REPORT_SCOPE', 'Signalements hors de votre périmètre.');
}

/** Gestes permis, décidés ici et renvoyés à l'écran. */
function allowed(row, actor) {
  const lead = ['admin', 'market_operator'].includes(actor.role);
  const mine = lead || (actor.role === 'agent_relais' && row.handler === 'relay') || (actor.role === 'agent_hub' && row.handler === 'hub');
  const absent = row.type === ABSENT;
  return {
    take: mine && !absent && String(row.taken_by || '') !== String(actor.id),
    assign: lead && !absent,
    resolve: mine && !absent,
    contact: mine && absent,
  };
}

const SELECT = `SELECT i.id, i.order_id, i.type, i.description, i.priority, i.status, i.handler, i.created_at, i.due_at,
         i.taken_by, i.taken_at, i.last_contact_at, i.contact_count, i.reporter_name, t.full_name AS taken_by_name,
         o.reference, o.status::text AS order_status, o.market_id, m.code AS market_code, r.name AS relais_name
    FROM order_incidents i
    JOIN orders o ON o.id = i.order_id
    LEFT JOIN markets m ON m.id = o.market_id
    LEFT JOIN relais r ON r.id = o.relais_id
    LEFT JOIN users t ON t.id = i.taken_by
   WHERE ${OPEN} AND o.simulation_scope IS NULL
     AND NOT (i.type = 'client_absent' AND o.status::text IN ${ENDED})`;

function view(row, actor) {
  return {
    id: row.id, order_id: row.order_id, reference: row.reference, market_code: row.market_code, relais_name: row.relais_name,
    type: row.type, label: LABEL[row.type] || row.type, description: row.description, urgent: URGENT.includes(row.priority),
    status: row.status, handler: row.handler, handler_label: HANDLERS[row.handler], reporter_name: row.reporter_name,
    taken_by_name: row.taken_by_name || null, created_at: row.created_at, due_at: row.due_at,
    late: !!row.due_at && new Date(row.due_at).getTime() < Date.now(),
    last_contact_at: row.last_contact_at, contact_count: row.contact_count, can: allowed(row, actor),
  };
}

async function list(q, { actor, markets = null, market = null }) {
  const scope = scopeOf(actor, markets);
  const params = [...scope.params];
  let where = ` AND ${scope.sql}`;
  if (market) { params.push(market); where += ` AND m.code = $${params.length}`; }
  const { rows } = await q.query(`${SELECT}${where} ORDER BY i.due_at ASC NULLS LAST, i.created_at ASC LIMIT 200`, params);
  // Client pas encore venu : a-t-il seulement vu que sa commande est prête ?
  const proofs = await readyProof(q, rows.filter(row => row.type === ABSENT).map(row => row.order_id));
  return rows.map(row => ({ ...view(row, actor), ...(row.type === ABSENT ? { ready_message: proofs.get(String(row.order_id)) || null } : {}) }));
}

/** Signalement ouvert du périmètre, verrouillé. Hors périmètre ou déjà clos : introuvable, sans dire lequel. */
async function find(q, { id, actor, markets, gesture }) {
  const scope = scopeOf(actor, markets);
  const { rows: [row] } = UUID.test(String(id || ''))
    ? await q.query(`${SELECT} AND ${scope.sql} AND i.id = $${scope.params.length + 1} FOR UPDATE OF i`, [...scope.params, id])
    : { rows: [] };
  if (!row) throw fail(404, 'ORDER_REPORT_NOT_FOUND', 'Signalement introuvable ou déjà clos.');
  if (!allowed(row, actor)[gesture]) throw fail(403, 'ORDER_REPORT_GESTURE', 'Ce geste ne vous revient pas.');
  return row;
}

const trace = (q, row, actor, text) => q.query(
  `INSERT INTO order_comments (order_id, author_id, author_name, author_role, text) VALUES ($1, $2, $3, $4, $5)`,
  [row.order_id, actor.id, actor.full_name || null, actor.role, `Signalement « ${LABEL[row.type]} » : ${text}`]);

/** Nouveau signalement depuis un écran : la commande doit être dans le périmètre de l'acteur. */
async function report(q, { actor, markets = null, orderId, type, description, urgent = false }) {
  if (!TYPES.includes(type)) throw fail(400, 'ORDER_REPORT_TYPE', 'Choisissez ce qui se passe.');
  const text = clean(description, 1000);
  if (type !== ABSENT && text.length < 3) throw fail(400, 'ORDER_REPORT_TEXT', 'Dites en quelques mots ce qui se passe.');
  const { rows: [order] } = UUID.test(String(orderId || '')) ? await q.query(
    'SELECT id, status::text AS status, market_id, relais_id FROM orders WHERE id = $1 AND simulation_scope IS NULL', [orderId]) : { rows: [] };
  const inside = order && (actor.role === 'admin'
    || (actor.role === 'market_operator' && [...(markets || [])].map(String).includes(String(order.market_id)))
    || (actor.role === 'agent_relais' && actor.relais_id && String(actor.relais_id) === String(order.relais_id)));
  if (!inside) throw fail(404, 'ORDER_REPORT_ORDER', 'Commande introuvable dans votre périmètre.');
  if (type === ABSENT && order.status !== 'available') throw fail(409, 'ORDER_REPORT_NOT_READY', 'Cette commande n’attend pas encore le client au relais.');
  const row = await create(q, { orderId: order.id, type, description: text || null, priority: urgent ? 'urgent' : 'normal', actor });
  await trace(q, row, actor, text || 'signalé');
  return { id: row.id };
}

async function take(q, input) {
  const row = await find(q, { ...input, gesture: 'take' });
  await q.query(`UPDATE order_incidents SET status = 'in_progress', taken_by = $2, taken_at = now() WHERE id = $1`, [row.id, input.actor.id]);
  await trace(q, row, input.actor, 'pris en charge');
}

async function assign(q, input) {
  if (!Object.hasOwn(HANDLERS, input.handler)) throw fail(400, 'ORDER_REPORT_HANDLER', 'Choisissez à qui confier ce problème.');
  const row = await find(q, { ...input, gesture: 'assign' });
  await q.query(`UPDATE order_incidents SET handler = $2, status = 'open', taken_by = NULL, taken_at = NULL WHERE id = $1`, [row.id, input.handler]);
  await trace(q, row, input.actor, `confié à : ${HANDLERS[input.handler]}`);
}

async function resolve(q, input) {
  const note = clean(input.note, 1000);
  if (note.length < 3) throw fail(400, 'ORDER_REPORT_NOTE', 'Dites comment le problème a été réglé.');
  const row = await find(q, { ...input, gesture: 'resolve' });
  await q.query(`UPDATE order_incidents SET status = 'resolved', resolved_at = now(), resolved_by = $2, resolution_note = $3 WHERE id = $1`,
    [row.id, input.actor.id, note]);
  await trace(q, row, input.actor, `réglé. ${note}`);
}

/** Relance du client : le numéro n'est donné qu'au moment du geste, et le geste est daté. */
async function contact(q, input) {
  if (!['call', 'whatsapp'].includes(input.channel)) throw fail(400, 'ORDER_REPORT_CHANNEL', 'Choisissez appel ou WhatsApp.');
  const row = await find(q, { ...input, gesture: 'contact' });
  const { rows: [client] } = await q.query(
    `SELECT COALESCE(rc.full_name, u.full_name) AS name, COALESCE(rc.phone, u.phone) AS phone
       FROM orders o LEFT JOIN recipients rc ON rc.id = o.recipient_id LEFT JOIN users u ON u.id = o.user_id WHERE o.id = $1`, [row.order_id]);
  const digits = String(client?.phone || '').replace(/\D/g, '');
  if (digits.length < 8) throw fail(409, 'ORDER_REPORT_NO_PHONE', 'Aucun numéro enregistré pour ce client.');
  await q.query('UPDATE order_incidents SET last_contact_at = now(), contact_count = contact_count + 1 WHERE id = $1', [row.id]);
  await trace(q, row, input.actor, input.channel === 'call' ? 'appel au client' : 'message WhatsApp au client');
  if (input.channel === 'call') return { url: `tel:+${digits}` };
  const first = clean(client.name, 60).split(' ')[0];
  const text = `Bonjour${first ? ' ' + first : ''}, votre commande Komerce ${row.reference} vous attend${row.relais_name ? ' au relais ' + row.relais_name : ' au relais'}. `
    + 'Venez la retirer avec votre code de retrait. Merci !';
  return { url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` };
}

/** Passage régulier : clôt les attentes terminées, puis tient à jour les alertes de retard pour la Direction. */
async function sweep(q) {
  const { rowCount: closed } = await q.query(
    `UPDATE order_incidents i SET status = 'closed', resolved_at = now(),
            resolution_note = CASE WHEN o.status::text = 'collected' THEN 'Commande remise au client' ELSE 'Commande annulée' END
       FROM orders o WHERE o.id = i.order_id AND i.type = 'client_absent' AND ${OPEN} AND o.status::text IN ${ENDED}`);
  const { rows: late } = await q.query(`${SELECT} AND i.due_at <= now() ORDER BY i.due_at ASC`);
  for (const row of late) {
    await signals.upsertSignal({
      signal_type: SIGNAL_TYPE, severity: URGENT.includes(row.priority) ? 'urgent' : 'warning', market_id: row.market_id,
      title: `Signalement en retard — ${row.reference}`,
      summary: `${LABEL[row.type]}${row.relais_name ? ' · ' + row.relais_name : ''}. En charge : ${HANDLERS[row.handler]}${row.taken_by_name ? ' (' + row.taken_by_name + ')' : ''}.`,
      source_module: 'order-report-service', target_shell: 'bo', target_view: 'incidents', target_filters: { order_report_id: row.id },
      owner_role: 'admin', entity_type: 'order_report', entity_id: row.id,
      recommendation: 'Ouvrir Clients, Signalements : prendre en charge, confier ou clore.', confidence: 'high',
      meta: { order_id: row.order_id, due_at: row.due_at },
    }, q);
  }
  await signals.autoResolveSignals(SIGNAL_TYPE, late.map(row => String(row.id)));
  return { closed, late: late.length };
}

module.exports = { TYPES, LABEL, HANDLERS, create, report, list, take, assign, resolve, contact, sweep };
