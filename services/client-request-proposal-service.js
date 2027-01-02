/**
 * @komerce-arch
 * @role          client-request-proposal-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated actor, client request, confirmed supplier answer, human selling price
 * @outputs       versioned proposal, client decision; supplier cost and floors stay internal
 * @depends       services/market-delegation-client-request-service.js, services/conversation-service.js, services/pricing-engine.js, services/pricing-cdr.js, services/fx-authority.js, services/market-feature-switch-service.js
 * @used-by       routes/client-requests.js
 * @db-read       client_request_proposals, client_request_consultations, markets
 * @db-write      client_request_proposals, client_requests
 * @db-write-via:conversation-service conversation_messages, conversation_attachments
 * @db-txn        caller-owned
 * @doctrine      market_bounds_possible_human_decides, supplier_cost_never_client_visible, off_by_default
 * @impact-areas  market-delegation, boutique, dashboard, pricing
 * @version       2027-01
 */
'use strict';
// Le moteur borne (perte interdite, prix bas signalé), l'agent décide, le client répond. Aucune commande ici.
const requests = require('./market-delegation-client-request-service');
const conversations = require('./conversation-service');
const pricingEngine = require('./pricing-engine');
const pricingCdr = require('./pricing-cdr');
const fx = require('./fx-authority');
const switches = require('./market-feature-switch-service');

const FEATURE = 'client_proposals';
const BUSINESS_DAYS = 5;
const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }); };
const money = (amount, currency) => `${Number(amount).toLocaleString('fr-FR')} ${currency}`;

/** Cinq jours ouvrés (samedi et dimanche ne comptent pas) à partir de l'envoi. */
function addBusinessDays(from, days = BUSINESS_DAYS) {
  const date = new Date(from);
  for (let left = days; left > 0;) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (![0, 6].includes(date.getUTCDay())) left -= 1;
  }
  return date;
}

async function marketOf(q, marketId) {
  const { rows: [m] } = await q.query('SELECT id, code, currency, minor_unit FROM markets WHERE id=$1', [marketId]);
  return m || fail('MARKET_NOT_ACTIVE', 'Marché inconnu.', 404);
}
async function lastConsultation(q, requestId) {
  const { rows: [c] } = await q.query(
    `SELECT id, outcome, item_label, cost_amount, cost_currency, weight_kg, delay_days, valid_until, safety_critical
       FROM client_request_consultations WHERE request_id=$1 ORDER BY sent_at DESC, id DESC LIMIT 1`, [requestId]);
  return c || null;
}
async function lastProposal(q, requestId) {
  const { rows: [p] } = await q.query('SELECT * FROM client_request_proposals WHERE request_id=$1 ORDER BY version DESC LIMIT 1', [requestId]);
  return p || null;
}
const stateOf = (p, now = new Date()) => p.status === 'sent' && new Date(p.expires_at) <= now ? 'expired' : p.status;
const shared = p => ({ version: p.version, label: p.label, amount: Number(p.amount), currency: p.currency,
  delay_days: p.delay_days, expires_at: p.expires_at, status: stateOf(p), sent_at: p.sent_at, decided_at: p.decided_at });

/** Bornes du prix, dans la monnaie du pays, arrondies vers le haut. */
async function bounds(q, market, consultation) {
  const cost = await fx.convert({ client: q, amount: String(consultation.cost_amount), from: consultation.cost_currency, to: 'KMF' });
  const config = await pricingCdr.loadGlobalConfig({ marketId: market.id });
  const engine = await pricingEngine.recommend({ cost_kmf: cost.amount, weight_kg: Number(consultation.weight_kg), channel: 'cash_relais' }, { config });
  const kmf = {
    cost: cost.amount,
    floor: engine.variable_cost_complete_kmf,
    safe: engine.minimum_safe_price_kmf,
    recommended: engine.recommended_price_kmf,
  };
  if (!(kmf.floor > 0)) fail('PROPOSAL_ECONOMICS_UNAVAILABLE', 'Le coût complet ne peut pas être calculé.', 409);
  const factor = 10 ** Number(market.minor_unit || 0);
  const local = async value => {
    if (!(value > 0)) return null;
    const converted = await fx.convert({ client: q, amount: String(value), from: 'KMF', to: market.currency, round: false });
    return Math.ceil(converted.amount * factor - 1e-6) / factor;
  };
  return { currency: market.currency, floor: await local(kmf.floor), safe: await local(kmf.safe), recommended: await local(kmf.recommended), kmf };
}

async function ready(q, { actor, market, ref }, lock) {
  const auth = await requests.authority(q, actor, 'market', market, true);
  const row = await requests.find(q, auth, ref, lock);
  if (!(await switches.isEnabled(q, auth.marketId, FEATURE))) fail('PROPOSAL_DISABLED', 'Les propositions ne sont pas activées pour ce marché.', 409);
  if (row.status === 'closed') fail('CLIENT_REQUEST_CLOSED', 'Cette demande est clôturée.', 409);
  const consultation = await lastConsultation(q, row.id);
  if (consultation?.outcome !== 'confirmed') fail('PROPOSAL_NOT_READY', 'Notez d’abord un article confirmé.', 409);
  if (new Date(consultation.valid_until) <= new Date()) fail('PROPOSAL_SUPPLIER_EXPIRED', 'L’offre du fournisseur n’est plus valable. Redemandez-lui.', 409);
  const previous = await lastProposal(q, row.id);
  if (previous?.status === 'accepted') fail('PROPOSAL_ALREADY_ACCEPTED', 'Le client a déjà accepté une proposition.', 409);
  return { auth, row, consultation, previous, market: await marketOf(q, auth.marketId) };
}

async function preview(q, input) {
  const ctx = await ready(q, input, 'SHARE');
  const b = await bounds(q, ctx.market, ctx.consultation);
  const until = addBusinessDays(new Date());
  return {
    currency: b.currency, floor: b.floor, safe: b.safe, recommended: b.recommended,
    label: ctx.consultation.item_label, delay_days: ctx.consultation.delay_days,
    safety_critical: ctx.consultation.safety_critical === true,
    expires_at: new Date(Math.min(until, new Date(ctx.consultation.valid_until))),
  };
}

async function send(q, input) {
  const ctx = await ready(q, input, 'UPDATE');
  const { body: b = {}, files = [] } = input;
  const limits = await bounds(q, ctx.market, ctx.consultation);
  const amount = Number(String(b.amount ?? '').replace(',', '.'));
  const factor = 10 ** Number(ctx.market.minor_unit || 0);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9 || Math.abs(amount * factor - Math.round(amount * factor)) > 1e-6) {
    fail('PROPOSAL_AMOUNT_INVALID', `Prix invalide en ${ctx.market.currency}.`);
  }
  if (amount < limits.floor) fail('PROPOSAL_BELOW_COST', `Prix à perte : le minimum est ${money(limits.floor, limits.currency)}.`, 409);
  const risky = limits.safe != null && amount < limits.safe;
  const acknowledged = b.risk_acknowledged === true || b.risk_acknowledged === 'true';
  if (risky && !acknowledged) fail('PROPOSAL_RISK_ACK_REQUIRED', `Prix bas : la marge de sécurité demande ${money(limits.safe, limits.currency)}. Confirmez pour l’envoyer.`, 409);
  const label = String(b.label || ctx.consultation.item_label).trim().slice(0, 300);
  const delay = Number(b.delay_days);
  if (!Number.isInteger(delay) || delay < 1 || delay > 365) fail('PROPOSAL_DELAY_INVALID', 'Indiquez le délai de livraison en jours.');

  // Pièce qui touche à la sécurité : un professionnel l'a vérifiée, la preuve reste au dossier.
  const critical = ctx.consultation.safety_critical === true;
  const professional = String(b.safety_professional || '').trim().slice(0, 200);
  if (critical && (professional.length < 2 || !files.length)) {
    fail('PROPOSAL_SAFETY_PROOF_REQUIRED', 'Article touchant à la sécurité : nommez le professionnel qui l’a vérifié et joignez la preuve.', 409);
  }
  if (critical) {
    await conversations.append(q, { request: ctx.row, actorId: ctx.auth.userId, scope: 'market', visibility: 'internal',
      body: `Vérification de sécurité par ${professional}`, files });
  }

  if (ctx.previous?.status === 'sent') {
    await q.query("UPDATE client_request_proposals SET status='withdrawn', decided_by=$2, decided_at=clock_timestamp() WHERE id=$1", [ctx.previous.id, ctx.auth.userId]);
  }
  const expires = new Date(Math.min(addBusinessDays(new Date()), new Date(ctx.consultation.valid_until)));
  const version = (ctx.previous?.version || 0) + 1;
  const { rows: [proposal] } = await q.query(
    `INSERT INTO client_request_proposals(request_id,consultation_id,version,label,amount,currency,delay_days,expires_at,economics,risk_acknowledged,safety_professional,sent_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [ctx.row.id, ctx.consultation.id, version, label, amount, ctx.market.currency, delay, expires, JSON.stringify(limits.kmf), risky, critical ? professional : null, ctx.auth.userId]);
  const message = await conversations.append(q, { request: ctx.row, actorId: ctx.auth.userId, scope: 'market', visibility: 'client', files: [],
    body: `Proposition : ${label}\n${money(amount, ctx.market.currency)} · livraison sous ${delay} jours\nValable jusqu’au ${expires.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}. Répondez avec les boutons ci-dessous.` });
  await q.query("UPDATE client_requests SET status='in_progress', first_staff_reply_at=COALESCE(first_staff_reply_at,now()) WHERE id=$1", [ctx.row.id]);
  return { row: ctx.row, message, proposal };
}

async function withdraw(q, { actor, market, ref }) {
  const auth = await requests.authority(q, actor, 'market', market, true);
  const row = await requests.find(q, auth, ref, 'UPDATE');
  const p = await lastProposal(q, row.id);
  if (p?.status !== 'sent') fail('PROPOSAL_NOT_OPEN', 'Aucune proposition en attente.', 409);
  await q.query("UPDATE client_request_proposals SET status='withdrawn', decided_by=$2, decided_at=clock_timestamp() WHERE id=$1", [p.id, auth.userId]);
  const message = await conversations.append(q, { request: row, actorId: auth.userId, scope: 'market', visibility: 'client', files: [],
    body: 'Notre proposition est retirée. Nous revenons vers vous.' });
  return { row, message };
}

/** Réponse du client : une seule, sur la version affichée, tant qu'elle est valable. */
async function decide(q, { actor, ref, version, decision }) {
  const auth = await requests.authority(q, actor, 'client');
  const row = await requests.find(q, auth, ref, 'UPDATE');
  if (!['accept', 'decline'].includes(decision)) fail('PROPOSAL_DECISION_INVALID', 'Réponse invalide.');
  const p = await lastProposal(q, row.id);
  const target = decision === 'accept' ? 'accepted' : 'declined';
  if (!p || p.version !== Number(version)) fail('PROPOSAL_OUTDATED', 'Cette proposition a changé. Relisez la dernière.', 409);
  if (p.status === target) return { row, changed: false };
  if (stateOf(p) !== 'sent') fail('PROPOSAL_NOT_OPEN', 'Cette proposition n’est plus ouverte.', 409);
  if (row.status === 'closed') fail('CLIENT_REQUEST_CLOSED', 'Cette demande est clôturée.', 409);
  await q.query('UPDATE client_request_proposals SET status=$2, decided_by=$3, decided_at=clock_timestamp() WHERE id=$1', [p.id, target, auth.userId]);
  await conversations.append(q, { request: row, actorId: auth.userId, scope: 'client', visibility: 'client', files: [],
    body: target === 'accepted' ? `J’accepte la proposition : ${money(p.amount, p.currency)}.` : 'Je refuse la proposition.' });
  return { row, changed: true };
}

/** Client : la proposition sans coût ni borne. */
async function forClient(q, { actor, ref }) {
  const auth = await requests.authority(q, actor, 'client');
  const row = await requests.find(q, auth, ref);
  const p = await lastProposal(q, row.id);
  return p && p.status !== 'withdrawn' ? shared(p) : null;
}

/** Marché : la proposition et l'état de l'interrupteur. */
async function forMarket(q, { actor, market, ref }) {
  const auth = await requests.authority(q, actor, 'market', market);
  const row = await requests.find(q, auth, ref);
  const p = await lastProposal(q, row.id);
  return { enabled: await switches.isEnabled(q, auth.marketId, FEATURE), ordering_enabled: await switches.isEnabled(q, auth.marketId, 'client_ordering'), can_switch: actor.role === 'admin', proposal: p ? shared(p) : null,
    // Après l'accord : la Direction sait s'il reste à valider le fournisseur.
    ...(p?.status === 'accepted' ? { supplier_ready: Boolean(await require('./client-request-order-service').ready(q, row.id)) } : {}) };
}

module.exports = { FEATURE, addBusinessDays, preview, send, withdraw, decide, forClient, forMarket };
