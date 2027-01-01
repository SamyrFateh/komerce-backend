/**
 * @komerce-arch
 * @role          client-request-treatment-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated market actor, client request, supplier answer
 * @outputs       qualification, handling, supplier consultations
 * @depends       services/market-delegation-client-request-service.js, services/conversation-service.js, services/supplier-registry-service.js
 * @used-by       routes/client-requests.js
 * @db-read       client_request_consultations, suppliers
 * @db-write      client_requests, client_request_consultations
 * @db-write-via:conversation-service conversation_messages, conversation_attachments
 * @db-txn        caller-owned
 * @doctrine      market_scope_is_server_authority, supplier_cost_never_client_visible, single_supplier_registry
 * @impact-areas  market-delegation, dashboard, sourcing
 * @version       2027-01
 */
'use strict';
// Socle commun à toutes les demandes : rien ici ne connaît l'automobile. Komerce n'envoie rien au fournisseur ;
// l'agent transmet par son canal, puis note ce qui a été transmis et répondu.
const requests = require('./market-delegation-client-request-service');
const conversations = require('./conversation-service');
const registry = require('./supplier-registry-service');

const CHANNELS = { whatsapp: 'WhatsApp', email: 'E-mail', other: 'Autre canal' };
const OUTCOMES = { confirmed: 'Confirmé', more: 'Précision demandée', unavailable: 'Ne peut pas confirmer' };
const CURRENCIES = ['USD', 'EUR', 'AED', 'CNY', 'KMF', 'XAF'];
const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }); };

async function lock(q, { actor, market, ref }) {
  const auth = await requests.authority(q, actor, 'market', market, true);
  const row = await requests.find(q, auth, ref, 'UPDATE');
  if (row.status === 'closed') fail('CLIENT_REQUEST_CLOSED', 'Cette demande est clôturée. Rouvrez-la pour la traiter.', 409);
  return { auth, row };
}
const event = (q, { auth, row }, eventType, body, files = []) => conversations.append(q, {
  request: row, actorId: auth.userId, scope: 'market', visibility: 'internal', eventType, body, files });
async function update(q, row, { qualification = row.qualification, handling = row.handling }) {
  await q.query("UPDATE client_requests SET qualification=$2, handling=$3, status='in_progress' WHERE id=$1", [row.id, qualification, handling]);
}

async function availableSuppliers(q, auth) {
  // Un responsable voit les fournisseurs de son marché ; la Direction voit tout le registre.
  const rows = await registry.listSuppliers(q, auth.central ? {} : { marketId: auth.marketId });
  return rows.filter(s => s.is_active && !s.system && s.acquisition === 'MANUAL');
}
async function suppliers(q, { actor, market }) {
  const auth = await requests.authority(q, actor, 'market', market, true);
  auth.central = actor.role === 'admin';
  return (await availableSuppliers(q, auth)).map(s => ({ id: s.supplier_id, name: s.name, phone: s.contact_phone, email: s.contact_email }));
}

async function current(q, requestId) {
  const { rows: [c] } = await q.query(
    `SELECT c.id, c.channel, c.sent_at, c.outcome, c.item_label, c.cost_amount, c.cost_currency, c.weight_kg, c.delay_days,
            c.valid_until, c.safety_critical, c.replied_at, s.name AS supplier_name
       FROM client_request_consultations c LEFT JOIN suppliers s ON s.id = c.supplier_id
      WHERE c.request_id = $1 ORDER BY c.sent_at DESC, c.id DESC LIMIT 1`, [requestId]);
  return c || null;
}

async function qualify(q, input) {
  if (!['sufficient', 'more'].includes(input.value)) fail('CLIENT_REQUEST_QUALIFICATION_INVALID', 'Choix invalide.');
  const ctx = await lock(q, input);
  if (ctx.row.qualification === input.value) return;
  await event(q, ctx, 'qualified', input.value === 'sufficient' ? 'Éléments suffisants' : 'Complément attendu du client');
  await update(q, ctx.row, { qualification: input.value });
}

async function take(q, input) {
  const ctx = await lock(q, input);
  if (ctx.row.handling === 'manual') return;
  await event(q, ctx, 'started', 'Traitée directement par Komerce');
  await update(q, ctx.row, { handling: 'manual' });
}

async function forward(q, input) {
  const ctx = await lock(q, input);
  if (ctx.row.qualification !== 'sufficient') fail('CLIENT_REQUEST_NOT_QUALIFIED', 'Indiquez d’abord que les éléments sont suffisants.', 409);
  if (!Object.hasOwn(CHANNELS, String(input.channel))) fail('CLIENT_REQUEST_CHANNEL_INVALID', 'Choisissez le canal utilisé.');
  ctx.auth.central = input.actor.role === 'admin';
  const supplier = (await availableSuppliers(q, ctx.auth)).find(s => s.supplier_id === input.supplierId);
  if (!supplier) fail('CLIENT_REQUEST_SUPPLIER_INVALID', 'Ce fournisseur n’est pas disponible pour ce marché.', 409);
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  await q.query('INSERT INTO client_request_consultations(request_id,supplier_id,channel,sent_by,sent_at) VALUES($1,$2,$3,$4,clock_timestamp())',
    [ctx.row.id, supplier.supplier_id, input.channel, ctx.auth.userId]);
  await event(q, ctx, 'forwarded', `Transmis à ${supplier.name} · ${CHANNELS[input.channel]}${text ? '\n' + text : ''}`);
  await update(q, ctx.row, { handling: 'supplier' });
}

function amount(value, label, max, integer = false) {
  const n = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > max || (integer && !Number.isInteger(n))) fail('CLIENT_REQUEST_REPLY_INVALID', `${label} : valeur invalide.`);
  return n;
}
function confirmed(b, files) {
  const label = String(b.item_label || '').trim();
  if (!label || label.length > 300) fail('CLIENT_REQUEST_REPLY_INVALID', 'Indiquez la désignation et la référence confirmées.');
  if (!files.length) fail('CLIENT_REQUEST_REPLY_PHOTO_REQUIRED', 'Ajoutez au moins une photo de l’article proposé.');
  if (!CURRENCIES.includes(b.cost_currency)) fail('CLIENT_REQUEST_REPLY_INVALID', 'Monnaie invalide.');
  if (!['yes', 'no'].includes(b.safety_critical)) fail('CLIENT_REQUEST_SAFETY_REQUIRED', 'Dites si l’article touche à la sécurité.');
  return { label, cost: amount(b.cost_amount, 'Coût', 1e9), currency: b.cost_currency, weight: amount(b.weight_kg, 'Poids', 9999),
    delay: amount(b.delay_days, 'Délai', 365, true), validity: amount(b.valid_days, 'Durée de l’offre', 365, true), critical: b.safety_critical === 'yes' };
}

async function reply(q, input) {
  const ctx = await lock(q, input);
  const { body: b = {}, files = [] } = input;
  if (!ctx.row.handling) fail('CLIENT_REQUEST_NOT_HANDLED', 'Prenez la demande en charge ou transmettez-la d’abord.', 409);
  const manual = ctx.row.handling === 'manual';
  if (!Object.hasOwn(OUTCOMES, String(b.outcome)) || (manual && b.outcome !== 'confirmed')) fail('CLIENT_REQUEST_REPLY_INVALID', 'Réponse invalide.');
  const open = manual ? null : await current(q, ctx.row.id);
  if (!manual && (!open || open.outcome)) fail('CLIENT_REQUEST_REPLY_RECORDED', 'La réponse est déjà notée. Retransmettez pour en recevoir une autre.', 409);
  const d = b.outcome === 'confirmed' ? confirmed(b, files) : null;
  const note = String(b.note || '').trim();
  if (!d && !note) fail('CLIENT_REQUEST_REPLY_NOTE_REQUIRED', 'Notez ce que le fournisseur a répondu.');
  const text = [OUTCOMES[b.outcome], d && [d.label, `${d.cost} ${d.currency}`, `${d.weight} kg`, `${d.delay} jours`, `offre tenue ${d.validity} jours`, d.critical && 'touche à la sécurité'].filter(Boolean).join(' · '), note].filter(Boolean).join('\n');
  const message = await event(q, ctx, 'supplier_reply', text, files);
  const id = open?.id || (await q.query("INSERT INTO client_request_consultations(request_id,channel,sent_by,sent_at) VALUES($1,'manual',$2,clock_timestamp()) RETURNING id", [ctx.row.id, ctx.auth.userId])).rows[0].id;
  await q.query(
    `UPDATE client_request_consultations SET outcome=$2,item_label=$3,cost_amount=$4,cost_currency=$5,weight_kg=$6,delay_days=$7,
            valid_until=clock_timestamp()+make_interval(days=>$8::int),safety_critical=$9,reply_message_id=$10,replied_by=$11,replied_at=clock_timestamp() WHERE id=$1`,
    [id, b.outcome, d?.label ?? null, d?.cost ?? null, d?.currency ?? null, d?.weight ?? null, d?.delay ?? null, d?.validity ?? null, d?.critical ?? null, message.id, ctx.auth.userId]);
  await update(q, ctx.row, { qualification: b.outcome === 'more' ? 'more' : ctx.row.qualification });
}

/** Dossier vu par le marché. Jamais appelé pour le client ni pour le Hub. */
async function read(q, input) {
  const data = await requests.read(q, { ...input, scope: 'market' });
  const auth = await requests.authority(q, input.actor, 'market', input.market);
  const row = await requests.find(q, auth, input.ref);
  data.request.qualification = row.qualification;
  data.request.handling = row.handling;
  data.request.consultation = await current(q, row.id);
  return data;
}

module.exports = { suppliers, qualify, take, forward, reply, read };
