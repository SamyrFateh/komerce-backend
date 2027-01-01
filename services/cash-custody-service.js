/**
 * @komerce-arch
 * @role          payment-cash-custody-service
 * @domain        payment
 * @layer         service
 * @criticality   critical
 * @inputs        authenticated_actor, market_code, destination_payload
 * @outputs       cash_custody_recipients_destinations_limits_holdings_receipts
 * @depends       db.js, utils/rules.js, services/market-delegation-service.js
 * @used-by       routes/market-delegation-cash-control.js, services/finance-accounting-workspace.js
 * @db-read       market_cash_destinations, market_cash_control_policies, assignment_memberships, membership_capabilities, market_operating_assignments, markets, users, cash_deposits, cash_custody_receipts, cash_custody_losses, cash_custody_movements, market_delegation_audit
 * @db-write      market_cash_destinations, cash_custody_receipts, cash_custody_losses
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      cash_custody_single_balance_authority, declaration_is_not_transfer, closure_only_on_controlled_final_reception, loss_is_central_decision, no_recipient_added_freely_by_relay_agent, two_distinct_actors_for_destination_activation, central_custody_limits_non_bypassable, client_market_id_never_authority
 * @impact-areas  payment, cash-custody, market-delegation, finance-accounting
 * @version       2026-10
 */
'use strict';

const { getRuleNumber } = require('../utils/rules');
const { audit, resolveAuthorization } = require('./market-delegation-service');
const { roundToMinorUnit } = require('../utils/currency');
const closure = require('./cash-operation-closure');

const RECEIVE_CAPABILITY = 'cash.custody.receive';
const MANAGE_CAPABILITY = 'cash_control.policy.manage';
const DESTINATION_KINDS = Object.freeze(['BANK', 'MOBILE_MONEY']);

// Défauts et limites CENTRALES (KMF, jours) ; surchargeables par business_rules, jamais
// dépassables par un Market : un plafond ou un délai configuré au-dessus est ramené ici.
const CENTRAL_DEFAULTS = Object.freeze({
  CASH_CUSTODY_MAX_HOLDING_KMF: 5000000,
  CASH_CUSTODY_DEFAULT_HOLDING_KMF: 1000000,
  CASH_CUSTODY_MAX_DAYS: 30,
  CASH_CUSTODY_DEFAULT_DAYS: 7,
});

class CashCustodyError extends Error {
  constructor(code, message, status = 400) {
    super(message || code);
    this.name = 'CashCustodyError';
    this.code = code;
    this.status = status;
  }
}

async function centralLimits() {
  const [maxHolding, defaultHolding, maxDays, defaultDays] = await Promise.all([
    getRuleNumber('CASH_CUSTODY_MAX_HOLDING_KMF', CENTRAL_DEFAULTS.CASH_CUSTODY_MAX_HOLDING_KMF),
    getRuleNumber('CASH_CUSTODY_DEFAULT_HOLDING_KMF', CENTRAL_DEFAULTS.CASH_CUSTODY_DEFAULT_HOLDING_KMF),
    getRuleNumber('CASH_CUSTODY_MAX_DAYS', CENTRAL_DEFAULTS.CASH_CUSTODY_MAX_DAYS),
    getRuleNumber('CASH_CUSTODY_DEFAULT_DAYS', CENTRAL_DEFAULTS.CASH_CUSTODY_DEFAULT_DAYS),
  ]);
  return {
    max_holding_kmf: Number(maxHolding),
    default_holding_kmf: Math.min(Number(defaultHolding), Number(maxHolding)),
    max_days: Number(maxDays),
    default_days: Math.min(Number(defaultDays), Number(maxDays)),
  };
}

/** Borne un délai de garde configuré (jours) par la limite centrale. */
function boundDays(requested, limits) {
  if (requested == null) return limits.default_days;
  return Math.min(Number(requested), limits.max_days);
}

/** Plafond effectif d'un détenteur : sa limite de capability, sinon le défaut, toujours ≤ limite centrale. */
function boundHolding(limitAmount, limits) {
  if (limitAmount == null) return limits.default_holding_kmf;
  return Math.min(Number(limitAmount), limits.max_holding_kmf);
}

async function marketCustodyDays(db, marketId, limits) {
  const { rows } = await db.query(
    `SELECT custody_max_days FROM market_cash_control_policies p
       JOIN market_operating_assignments a ON a.id = p.assignment_id AND a.status = 'ACTIVE'
      WHERE p.market_id = $1::uuid LIMIT 1`, [marketId]
  );
  return boundDays(rows[0]?.custody_max_days ?? null, limits);
}

/** Personnes habilitées à recevoir des fonds dans ce Market (assignment actif, capability active). */
async function listRecipients(db, marketId, limits = null) {
  const lim = limits || await centralLimits();
  const { rows } = await db.query(
    `SELECT am.id AS membership_id, u.id AS user_id, u.full_name, u.role, mc.limit_amount, mc.granted_at
       FROM market_operating_assignments a
       JOIN assignment_memberships am ON am.assignment_id = a.id AND am.status = 'ACTIVE'
       JOIN membership_capabilities mc ON mc.membership_id = am.id
            AND mc.capability = $2 AND mc.revoked_at IS NULL
       JOIN users u ON u.id = am.user_id
      WHERE a.market_id = $1::uuid AND a.status = 'ACTIVE'
      ORDER BY u.full_name, u.id`, [marketId, RECEIVE_CAPABILITY]
  );
  return rows.map(row => ({
    membership_id: row.membership_id,
    user_id: row.user_id,
    full_name: row.full_name,
    role: row.role,
    holding_limit_kmf: boundHolding(row.limit_amount, lim),
    habilitated_since: row.granted_at,
  }));
}

/** Habilitation obligatoire : refuse tout receveur absent de la liste (jamais ajouté librement). */
async function assertAuthorizedRecipient(db, { marketId, userId }) {
  const recipient = (await listRecipients(db, marketId)).find(r => String(r.user_id) === String(userId));
  if (!recipient) {
    throw new CashCustodyError('custody_recipient_not_authorized', 'Destinataire non habilité à recevoir des fonds dans ce Market.', 403);
  }
  return recipient;
}

async function listDestinations(db, marketId) {
  const { rows } = await db.query(
    `SELECT id, kind, label, currency, account_ref, payment_account_id, status,
            proposed_by, activated_by, activated_at, status_reason, created_at
       FROM market_cash_destinations WHERE market_id = $1::uuid
      ORDER BY created_at, id`, [marketId]
  );
  return rows;
}

async function assertActiveDestination(db, { marketId, destinationId }) {
  const { rows } = await db.query(
    `SELECT id, kind, label, currency, account_ref, status FROM market_cash_destinations
      WHERE id = $1::uuid AND market_id = $2::uuid`, [destinationId, marketId]
  );
  if (!rows[0] || rows[0].status !== 'ACTIVE') {
    throw new CashCustodyError('custody_destination_not_active', 'Destination finale absente ou non activée dans ce Market.', 409);
  }
  return rows[0];
}

/** Vue de lecture d'un Market (finance.read) : habilités, destinations, limites effectives. */
async function readCustody(db, { userId, marketCode }) {
  const authz = await resolveAuthorization(db, { userId, marketCode, requiredCapability: 'finance.read' });
  return { authz, ...(await snapshot(db, authz.market_id)), can_manage: authz.capabilities.includes(MANAGE_CAPABILITY) };
}

async function snapshot(db, marketId) {
  const limits = await centralLimits();
  const [recipients, destinations, days] = await Promise.all([
    listRecipients(db, marketId, limits),
    listDestinations(db, marketId),
    marketCustodyDays(db, marketId, limits),
  ]);
  return { limits: { ...limits, market_max_days: days }, recipients, destinations };
}

function cleanText(value, label, min, max) {
  const text = String(value ?? '').trim();
  if (text.length < min || text.length > max) {
    throw new CashCustodyError('custody_destination_field_invalid', `${label} : ${min} à ${max} caractères.`);
  }
  return text;
}

async function proposeDestination(db, { userId, marketCode, payload = {}, correlationId = null }) {
  const authz = await resolveAuthorization(db, { userId, marketCode, requiredCapability: MANAGE_CAPABILITY });
  const kind = String(payload.kind || '').trim().toUpperCase();
  if (!DESTINATION_KINDS.includes(kind)) {
    throw new CashCustodyError('custody_destination_kind_invalid', 'kind doit être BANK ou MOBILE_MONEY.');
  }
  const currency = String(payload.currency || authz.currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new CashCustodyError('custody_destination_field_invalid', 'currency : code ISO à 3 lettres.');
  const label = cleanText(payload.label, 'label', 2, 120);
  const accountRef = cleanText(payload.account_ref, 'account_ref', 3, 120);
  const paymentAccountId = payload.payment_account_id || null;
  let created;
  try {
    ({ rows: [created] } = await db.query(
      `INSERT INTO market_cash_destinations (market_id, kind, label, currency, account_ref, payment_account_id, proposed_by)
       VALUES ($1::uuid,$2,$3,$4,$5,$6::uuid,$7::uuid)
       RETURNING id, kind, label, currency, account_ref, status`,
      [authz.market_id, kind, label, currency, accountRef, paymentAccountId, userId]
    ));
  } catch (error) {
    if (error.code === '23505') throw new CashCustodyError('custody_destination_exists', 'Cette destination existe déjà dans ce Market.', 409);
    if (error.code === '23514') throw new CashCustodyError('custody_destination_field_invalid', error.message, 422);
    throw error;
  }
  await audit(db, {
    actorUserId: userId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: MANAGE_CAPABILITY, action: 'CASH_DESTINATION_PROPOSED', after: created, correlationId,
  });
  return created;
}

const TARGETS = Object.freeze({
  activate: { to: 'ACTIVE', action: 'CASH_DESTINATION_ACTIVATED', from: ['PROPOSED', 'SUSPENDED'] },
  suspend: { to: 'SUSPENDED', action: 'CASH_DESTINATION_SUSPENDED', from: ['ACTIVE'] },
  close: { to: 'CLOSED', action: 'CASH_DESTINATION_CLOSED', from: ['PROPOSED', 'ACTIVE', 'SUSPENDED'] },
});

async function transitionDestination(db, { userId, marketCode, destinationId, verb, reason = null, correlationId = null }) {
  const target = TARGETS[verb];
  if (!target) throw new CashCustodyError('custody_destination_action_invalid', 'Action inconnue.');
  const authz = await resolveAuthorization(db, { userId, marketCode, requiredCapability: MANAGE_CAPABILITY });
  const { rows: [before] } = await db.query(
    `SELECT * FROM market_cash_destinations WHERE id = $1::uuid AND market_id = $2::uuid FOR UPDATE`,
    [destinationId, authz.market_id]
  );
  if (!before) throw new CashCustodyError('custody_destination_not_found', 'Destination introuvable dans ce Market.', 404);
  if (!target.from.includes(before.status)) {
    throw new CashCustodyError('custody_destination_transition_forbidden', `Transition ${before.status} → ${target.to} interdite.`, 409);
  }
  if (target.to === 'ACTIVE' && String(before.proposed_by) === String(userId) && !(await require('./market-team-mode-service').isSolo(db, authz.market_id))) {
    throw new CashCustodyError('custody_destination_two_actors_required', 'Le proposant ne peut pas activer sa propre destination (deux acteurs distincts).', 403);
  }
  const why = reason == null ? null : String(reason).trim();
  if (['SUSPENDED', 'CLOSED'].includes(target.to) && (!why || why.length < 3)) {
    throw new CashCustodyError('custody_destination_reason_required', 'Motif requis (3 caractères minimum).');
  }
  const { rows: [after] } = await db.query(
    `UPDATE market_cash_destinations
        SET status = $2,
            activated_by = CASE WHEN $2 = 'ACTIVE' THEN $3::uuid ELSE activated_by END,
            activated_at = CASE WHEN $2 = 'ACTIVE' THEN NOW() ELSE activated_at END,
            status_reason = CASE WHEN $2 = 'ACTIVE' THEN NULL ELSE $4 END
      WHERE id = $1::uuid
      RETURNING id, kind, label, currency, account_ref, status, activated_by, activated_at, status_reason`,
    [destinationId, target.to, userId, why]
  );
  await audit(db, {
    actorUserId: userId, marketId: authz.market_id, assignmentId: authz.assignment_id, membershipId: authz.membership_id,
    capability: MANAGE_CAPABILITY, action: target.action, before: { status: before.status }, after, correlationId,
  });
  return after;
}

// ─── PR 4b : soldes de garde, réceptions, contrôle, pertes ─────────────────
// Seule source de solde : la vue cash_custody_movements (migration 289). Aucun compteur
// stocké. Une déclaration ne bouge rien ; le solde change à l'acceptation d'un transfert,
// au contrôle indépendant d'une réception finale, ou à une décision de perte.

const AUDIT_CAPABILITY = 'finance.act';

/** Traduit une violation d'invariant de la base en erreur métier (jamais de message SQL brut inventé). */
function mapDbError(error) {
  if (error instanceof CashCustodyError) return error;
  const message = String(error && error.message || '');
  const known = /^cash_(custody_receipts|custody_losses|custody|deposits): /.exec(message);
  if (known && ['23514', '23001'].includes(error.code)) {
    const text = message.replace(/^cash_[a-z_]+: /, '');
    const code = /solde négatif/.test(text) ? 'custody_insufficient_holding' : 'custody_rule_violation';
    return new CashCustodyError(code, text, 409);
  }
  if (error && error.code === '23505') {
    return new CashCustodyError('custody_already_resolved', 'Cette remise a déjà reçu une réponse ou un contrôle.', 409);
  }
  return error;
}

async function holdingOf(db, userId, marketId) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(delta_kmf), 0)::numeric AS balance
       FROM cash_custody_movements WHERE holder_id = $1::uuid AND market_id = $2::uuid`, [userId, marketId]
  );
  return Number(rows[0].balance);
}

/**
 * Qui détient quoi dans ce Market : solde, depuis quand (FIFO : les sorties déchargent les plus
 * anciennes entrées), plafond, délai de garde, dépassements. Les soldes nuls ne sont pas listés.
 */
async function holdings(db, marketId, limits = null, actorId = null) {
  const lim = limits || await centralLimits();
  const days = await marketCustodyDays(db, marketId, lim);
  const { rows } = await db.query(
    `WITH m AS (
       SELECT holder_id, delta_kmf, occurred_at, ref_id FROM cash_custody_movements WHERE market_id = $1::uuid${actorId?' AND holder_id = $2::uuid':''}
     ), bal AS (
       SELECT holder_id, SUM(delta_kmf) AS balance, COALESCE(SUM(-delta_kmf) FILTER (WHERE delta_kmf < 0), 0) AS out_kmf
         FROM m GROUP BY holder_id HAVING SUM(delta_kmf) > 0
     ), inflow AS (
       SELECT holder_id, occurred_at,
              SUM(delta_kmf) OVER (PARTITION BY holder_id ORDER BY occurred_at, ref_id) AS cum
         FROM m WHERE delta_kmf > 0
     )
     SELECT b.holder_id, u.full_name, u.role, b.balance::text AS balance_kmf,
            (SELECT MIN(i.occurred_at) FROM inflow i WHERE i.holder_id = b.holder_id AND i.cum > b.out_kmf) AS since
       FROM bal b JOIN users u ON u.id = b.holder_id
      ORDER BY b.balance DESC, u.full_name`, [marketId,...(actorId?[actorId]:[])]
  );
  const recipients = await listRecipients(db, marketId, lim);
  const now = Date.now();
  return rows.map(row => {
    const recipient = recipients.find(r => String(r.user_id) === String(row.holder_id));
    const ceiling = recipient ? recipient.holding_limit_kmf : lim.default_holding_kmf;
    const heldDays = row.since ? Math.floor((now - new Date(row.since).getTime()) / 86400000) : 0;
    const balance = Number(row.balance_kmf);
    return {
      holder_id: row.holder_id,
      full_name: row.full_name,
      role: row.role,
      balance_kmf: balance,
      since: row.since,
      held_days: heldDays,
      max_days: days,
      ceiling_kmf: ceiling,
      habilitated: Boolean(recipient),
      over_ceiling: balance > ceiling,
      overdue: heldDays > days,
    };
  });
}

/** Détenteurs hors plafond ou hors délai, tous Markets (radar). */
async function overdueHoldings(db) {
  const { rows: markets } = await db.query(
    `SELECT DISTINCT market_id AS id FROM cash_custody_movements WHERE market_id IS NOT NULL`
  );
  const limits = await centralLimits();
  const out = [];
  for (const market of markets) {
    for (const holder of await holdings(db, market.id, limits)) {
      if (holder.over_ceiling || holder.overdue) out.push({ market_id: market.id, ...holder });
    }
  }
  return out;
}

/** Remises historiques vérifiées : à régulariser (jamais clôturées automatiquement). */
async function legacyToRegularize(db, marketId, actorId = null) {
  const { rows } = await db.query(
    `SELECT d.id, d.deposit_ref, d.agent_id, u.full_name AS agent_name, d.amount_kmf::text AS amount_kmf,
            d.verified_at, d.amount_kmf - COALESCE((
              SELECT SUM(x.amount_kmf) FROM cash_deposits x
               WHERE x.regularizes_deposit_id = d.id AND x.status = 'verified'), 0) AS remaining_kmf
       FROM cash_deposits d JOIN users u ON u.id = d.agent_id
      WHERE d.market_id = $1::uuid AND d.movement_kind = 'LEGACY' AND d.status = 'verified'
        ${actorId?'AND d.agent_id = $2::uuid':''}
      ORDER BY d.verified_at NULLS FIRST, d.id`, [marketId,...(actorId?[actorId]:[])]
  );
  return rows.map(r => ({ ...r, amount_kmf: Number(r.amount_kmf), remaining_kmf: Number(r.remaining_kmf) }))
    .filter(r => r.remaining_kmf > 0);
}

/** État métier d'une remise de garde, dérivé des seuls faits. */
function custodyState(row) {
  if (row.refusal_reason) return 'REFUSED';
  if (row.movement_kind === 'FINAL') {
    if (row.control_id) return Number(row.controlled_net_kmf) > 0 ? 'CLOSED' : 'CONTROL_REJECTED';
    return row.received_id ? 'TO_CONTROL' : 'AWAITING_PROOF';
  }
  if (!row.received_id) return 'DECLARED';
  return Number(row.received_net_kmf) < Number(row.amount_kmf) ? 'ACCEPTED_PARTIAL' : 'ACCEPTED';
}

async function transferRows(db, marketId, limit = 200, actorId = null) {
  const { rows } = await db.query(
    `SELECT d.id, d.deposit_ref, d.movement_kind, d.status, d.amount_kmf::text AS amount_kmf,
            d.declared_amount::text AS declared_amount, d.declared_currency, d.fx_rate_to_kmf::text AS fx_rate_to_kmf,
            d.deposited_at, d.agent_id, d.agent_id AS remitter_id, ua.full_name AS remitter_name,
            d.recipient_user_id, ur.full_name AS recipient_name,
            d.destination_id, dest.label AS destination_label, dest.kind AS destination_kind,
            leg.deposit_ref AS regularizes_ref,
            rc.id AS received_id, rc.actor_id AS received_by, rcu.full_name AS received_by_name,
            rc.received_amount::text AS received_amount, rc.proof_ref,
            (rc.amount_kmf - COALESCE((SELECT SUM(x.amount_kmf) FROM cash_custody_receipts x WHERE x.reverses_id = rc.id), 0))::text AS received_net_kmf,
            rf.reason AS refusal_reason,
            ct.id AS control_id, ct.actor_id AS controlled_by, ctu.full_name AS controlled_by_name,
            (ct.amount_kmf - COALESCE((SELECT SUM(x.amount_kmf) FROM cash_custody_receipts x WHERE x.reverses_id = ct.id), 0))::text AS controlled_net_kmf
       FROM cash_deposits d
       JOIN users ua ON ua.id = d.agent_id
       LEFT JOIN users ur ON ur.id = d.recipient_user_id
       LEFT JOIN market_cash_destinations dest ON dest.id = d.destination_id
       LEFT JOIN cash_deposits leg ON leg.id = d.regularizes_deposit_id
       LEFT JOIN cash_custody_receipts rc ON rc.deposit_id = d.id AND rc.kind = 'RECEIVED'
       LEFT JOIN users rcu ON rcu.id = rc.actor_id
       LEFT JOIN cash_custody_receipts rf ON rf.deposit_id = d.id AND rf.kind = 'REFUSED'
       LEFT JOIN cash_custody_receipts ct ON ct.deposit_id = d.id AND ct.kind = 'CONTROL'
       LEFT JOIN users ctu ON ctu.id = ct.actor_id
      WHERE d.market_id = $1::uuid AND d.movement_kind <> 'LEGACY'
        ${actorId?'AND (d.agent_id = $3::uuid OR d.recipient_user_id = $3::uuid OR rc.actor_id = $3::uuid OR rf.actor_id = $3::uuid OR ct.actor_id = $3::uuid)':''}
      ORDER BY d.deposited_at DESC, d.id
      LIMIT $2`, [marketId, limit,...(actorId?[actorId]:[])]
  );
  return rows.map(row => {
    const amount = Number(row.amount_kmf);
    const received = row.received_id ? Number(row.received_net_kmf) : null;
    return {
      ...row,
      amount_kmf: amount,
      received_net_kmf: received,
      controlled_net_kmf: row.control_id ? Number(row.controlled_net_kmf) : null,
      discrepancy_kmf: received == null ? null : roundToMinorUnit(amount - received, 2),
      state: custodyState(row),
    };
  });
}

// Lecture de décision centrale : plafond arithmétique restant sur la cible,
// non une autorisation de contre-écriture. Le writer/les triggers contrôlent
// encore les soldes, l'ordre des contrôles et les contraintes de concurrence.
async function reversalTargets(db, marketId) {
  if (!marketId) throw new CashCustodyError('custody_market_required', 'Market requis.', 403);
  const { rows } = await db.query(
    `WITH targets AS (
       SELECT r.id AS target_id, r.kind, d.deposit_ref, NULL::uuid AS holder_id,
              NULL::text AS holder_name, r.amount_kmf,
              r.amount_kmf - COALESCE((SELECT SUM(x.amount_kmf) FROM cash_custody_receipts x
                WHERE x.reverses_id = r.id AND x.market_id = r.market_id AND x.kind = 'REVERSAL'),0) AS remaining_kmf,
              r.created_at, r.proof_ref, r.reason
         FROM cash_custody_receipts r JOIN cash_deposits d ON d.id = r.deposit_id AND d.market_id = r.market_id
        WHERE r.market_id = $1::uuid AND r.kind IN ('RECEIVED','CONTROL')
       UNION ALL
       SELECT l.id, l.kind, d.deposit_ref, l.holder_id, u.full_name, l.amount_kmf,
              l.amount_kmf - COALESCE((SELECT SUM(x.amount_kmf) FROM cash_custody_losses x
                WHERE x.reverses_id = l.id AND x.market_id = l.market_id AND x.kind = 'LOSS_REVERSAL'),0),
              l.created_at, NULL::text, l.reason
         FROM cash_custody_losses l JOIN users u ON u.id = l.holder_id
         LEFT JOIN cash_deposits d ON d.id = l.deposit_id AND d.market_id = l.market_id
        WHERE l.market_id = $1::uuid AND l.kind = 'LOSS'
     )
     SELECT target_id, kind, deposit_ref, holder_id, holder_name, amount_kmf::text,
            remaining_kmf::text, created_at, proof_ref, reason
       FROM targets WHERE remaining_kmf > 0
      ORDER BY created_at DESC, target_id LIMIT 201`, [marketId]
  );
  return { targets: rows.slice(0,200), truncated: rows.length > 200 };
}

// Accusé relu sur l'identifiant de la contre-écriture, jamais par ressemblance
// de montant ni par simple diminution du solde.
async function reversalProof(db, marketId, reversalId) {
  if (!marketId) throw new CashCustodyError('custody_market_required', 'Market requis.', 403);
  if (typeof reversalId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(reversalId)) {
    throw new CashCustodyError('custody_reversal_id_invalid', 'Identifiant de contre-écriture invalide.', 400);
  }
  const { rows } = await db.query(
    `SELECT r.id AS reversal_id, r.reverses_id AS target_id, r.kind, r.actor_id,
            d.deposit_ref, r.amount_kmf::text, r.reason, r.created_at
       FROM cash_custody_receipts r JOIN cash_deposits d ON d.id = r.deposit_id AND d.market_id = r.market_id
      WHERE r.market_id = $1::uuid AND r.id = $2::uuid AND r.kind = 'REVERSAL'
     UNION ALL
     SELECT l.id, l.reverses_id, l.kind, l.decided_by,
            NULL::text, l.amount_kmf::text, l.reason, l.created_at
       FROM cash_custody_losses l
      WHERE l.market_id = $1::uuid AND l.id = $2::uuid AND l.kind = 'LOSS_REVERSAL'`, [marketId, reversalId]
  );
  if (rows.length !== 1) throw new CashCustodyError('custody_reversal_not_found', 'Contre-écriture introuvable dans ce Market.', 404);
  return rows[0];
}

// Une perte reste un fait original immuable, même après contre-écriture.
async function lossProof(db, marketId, lossId) {
  if (!marketId) throw new CashCustodyError('custody_market_required', 'Market requis.', 403);
  if (typeof lossId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(lossId)) {
    throw new CashCustodyError('custody_loss_id_invalid', 'Identifiant de perte invalide.', 400);
  }
  const { rows } = await db.query(
    `SELECT l.id AS loss_id, l.holder_id, l.decided_by AS actor_id, l.kind,
            d.deposit_ref, l.amount_kmf::text, l.reason, l.created_at
       FROM cash_custody_losses l
       LEFT JOIN cash_deposits d ON d.id = l.deposit_id AND d.market_id = l.market_id
      WHERE l.market_id = $1::uuid AND l.id = $2::uuid AND l.kind = 'LOSS'`, [marketId, lossId]
  );
  if (rows.length !== 1) throw new CashCustodyError('custody_loss_not_found', 'Perte introuvable dans ce Market.', 404);
  return rows[0];
}

async function lockDeposit(db, marketId, depositRef) {
  const { rows } = await db.query(
    `SELECT id, deposit_ref, movement_kind, agent_id, recipient_user_id, amount_kmf FROM cash_deposits
      WHERE deposit_ref = $1 AND market_id = $2::uuid FOR UPDATE`, [depositRef, marketId]
  );
  if (!rows[0] || rows[0].movement_kind === 'LEGACY') {
    throw new CashCustodyError('custody_deposit_not_found', 'Remise de garde introuvable dans ce Market.', 404);
  }
  return rows[0];
}

async function insertReceipt(db, columns) {
  try {
    const { rows } = await db.query(
      `INSERT INTO cash_custody_receipts
         (deposit_id, market_id, kind, actor_id, amount_kmf, received_amount, proof_ref, proof_url, reason, reverses_id)
       VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6, $7, $8, $9, $10::uuid)
       RETURNING id, kind, amount_kmf::text AS amount_kmf, received_amount::text AS received_amount,
                 received_currency, fx_rate_to_kmf::text AS fx_rate_to_kmf, created_at`,
      [columns.depositId, columns.marketId, columns.kind, columns.actorId, columns.amountKmf ?? 0,
        columns.receivedAmount ?? null, columns.proofRef ?? null, columns.proofUrl ?? null,
        columns.reason ?? null, columns.reversesId ?? null]
    );
    return rows[0];
  } catch (error) {
    throw mapDbError(error);
  }
}

// Preuve immuable d'une réception, d'un refus ou d'un contrôle. Le résultat
// initial est conservé même si une contre-écriture modifie ensuite le solde.
async function receiptOperationProof(db, { actorId, marketId, operationKey, type, expected = null }) {
  if (!actorId || !marketId || !['receipt','control'].includes(type) || typeof operationKey !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationKey)) {
    throw new CashCustodyError('custody_operation_key_invalid', 'Acteur, marché et clé requis.', 400);
  }
  const { rows } = await db.query(
    `SELECT a.payload_after->'receipt_request' AS request,
            a.payload_after->'receipt_result' AS result,
            (a.payload_after->'receipt_request' = $4::jsonb) AS same_request,
            (a.actor_user_id = $2::uuid AND a.market_id = $3::uuid
              AND a.action IN ('CASH_TRANSFER_RECEIVED','CASH_TRANSFER_REFUSED','CASH_FINAL_CONTROLLED')) AS same_scope,
            a.action, r.id AS receipt_id, r.kind, r.actor_id, r.amount_kmf::text,
            r.received_amount::text, r.received_currency, r.proof_ref, r.proof_url, r.reason,
            d.deposit_ref, d.amount_kmf::text AS announced_kmf, d.movement_kind
       FROM market_delegation_audit a
       LEFT JOIN cash_custody_receipts r ON r.id::text = a.payload_after->>'receipt_fact_id'
         AND r.actor_id = $2::uuid AND r.market_id = $3::uuid
       LEFT JOIN cash_deposits d ON d.id = r.deposit_id AND d.market_id = r.market_id
      WHERE a.payload_after->>'receipt_operation_key' = $1 LIMIT 2`,
    [operationKey, actorId, marketId, expected===null?null:JSON.stringify(expected)]);
  if (!rows.length) return null;
  const r=rows[0], q=r.request, p=r.result;
  const fail=()=>{throw new CashCustodyError('custody_receipt_operation_conflict','Clé ou preuve de réception/contrôle incohérente.',409);};
  if(rows.length!==1||r.same_scope!==true||(expected!==null&&r.same_request!==true)||
     !q||!p||q.type!==type||q.actor!==actorId||q.market!==marketId||r.actor_id!==actorId||
     !r.receipt_id||r.deposit_ref!==q.deposit_ref||p.deposit_ref!==q.deposit_ref)fail();
  if(type==='control'){
    if(r.action!=='CASH_FINAL_CONTROLLED'||r.kind!=='CONTROL'||p.control_id!==r.receipt_id||
       Number(r.amount_kmf)!==p.controlled_kmf||Number(r.amount_kmf)!==q.controlled_kmf||
       p.state!==(p.controlled_kmf>0?'CLOSED':'CONTROL_REJECTED')||r.reason!==q.reason)fail();
  }else if(q.outcome==='refused'){
    if(r.action!=='CASH_TRANSFER_REFUSED'||r.kind!=='REFUSED'||p.receipt_id!==r.receipt_id||
       p.state!=='REFUSED'||Number(r.amount_kmf)!==0||r.reason!==q.reason)fail();
  }else if(q.outcome==='received'){
    if(r.action!=='CASH_TRANSFER_RECEIVED'||r.kind!=='RECEIVED'||p.receipt_id!==r.receipt_id||
       Number(r.received_amount)!==q.received_amount||Number(r.amount_kmf)!==p.received_kmf||
       r.received_currency!==p.received_currency||r.proof_ref!==q.proof_ref||r.proof_url!==q.proof_url||
       !['FINAL','TRANSFER'].includes(r.movement_kind)||
       roundToMinorUnit(Number(r.announced_kmf)-Number(r.amount_kmf),2)!==p.discrepancy_kmf||
       p.state!==(r.movement_kind==='FINAL'?'TO_CONTROL':p.discrepancy_kmf>0?'ACCEPTED_PARTIAL':'ACCEPTED'))fail();
  }else fail();
  return {request:q,result:p};
}
async function receiptRetry(db, {actorId,marketId,operationKey,expectedActor,type,request}){
  if(expectedActor!=null&&expectedActor!==actorId)throw new CashCustodyError('custody_actor_changed','Acteur modifié depuis la préparation.',409);
  if(operationKey==null)return {replay:null,evidence:()=>({})};
  if(!actorId||!marketId||expectedActor!==actorId||typeof operationKey!=='string'||
     !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationKey))throw new CashCustodyError('custody_operation_key_invalid','Clé et acteur requis.',400);
  const decimal=(v,allowZero)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&(allowZero||v>0)&&v<1e12&&Number(v.toFixed(2))===v;
  if(type==='control'?!decimal(request.controlled_kmf,true):
    !['received','refused'].includes(request.outcome)||(request.outcome==='received'&&!decimal(request.received_amount,false)))throw new CashCustodyError('custody_receipt_payload_invalid','Montant ou geste invalide.',400);
  const text=v=>v===null||typeof v==='string';
  if(typeof request.deposit_ref!=='string'||!request.deposit_ref||
     !text(request.reason)||(type==='receipt'&&(!text(request.proof_ref)||!text(request.proof_url)||
     (request.outcome==='received'?request.reason!==null:request.received_amount!==null||request.proof_ref!==null||request.proof_url!==null)))) {
    throw new CashCustodyError('custody_receipt_payload_invalid','Contenu de réception/contrôle invalide.',400);
  }
  const exact={actor:actorId,market:marketId,type,...request};
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['cash-custody-receipt:'+operationKey]);
  const prior=await receiptOperationProof(db,{actorId,marketId,operationKey,type,expected:exact});
  if(!prior)await closure.assertOpen(db,'cash-custody-receipt',operationKey,actorId,marketId);
  return {replay:prior?.result||null,evidence:(result,id)=>({receipt_operation_key:operationKey,receipt_request:exact,receipt_result:result,receipt_fact_id:id})};
}

/**
 * Réception (acceptation totale/partielle) ou refus par le destinataire désigné (TRANSFER) ou par
 * un tiers habilité distinct du remettant (FINAL, preuve obligatoire). Le montant reçu est saisi
 * dans la devise figée de la remise ; le taux et le KMF sont recalculés par la base. Le plafond
 * de détention du receveur est vérifié AVANT que la responsabilité ne lui soit transférée.
 */
async function recordReceipt(db, { actorId, marketId, depositRef, outcome, receivedAmount = null, proofRef = null, proofUrl = null, reason = null, correlationId = null, operationKey = null, expectedActor = null }) {
  const retry=await receiptRetry(db,{actorId,marketId,operationKey,expectedActor,type:'receipt',request:{
    deposit_ref:depositRef,outcome,received_amount:receivedAmount==null?null:Number(receivedAmount),proof_ref:proofRef,proof_url:proofUrl,reason
  }});
  if(retry.replay)return retry.replay;
  const deposit = await lockDeposit(db, marketId, depositRef);
  if (!['received', 'refused'].includes(outcome)) throw new CashCustodyError('custody_outcome_invalid', 'outcome : received ou refused.');
  if (outcome === 'refused') {
    const row = await insertReceipt(db, { depositId: deposit.id, marketId, kind: 'REFUSED', actorId, reason });
    const result={ deposit_ref: depositRef, state: 'REFUSED', receipt_id: row.id };
    await audit(db, { actorUserId: actorId, marketId, capability: RECEIVE_CAPABILITY, action: 'CASH_TRANSFER_REFUSED',
      after: { deposit_ref: depositRef, reason, ...retry.evidence(result,row.id) }, correlationId });
    return result;
  }
  const amount = Number(receivedAmount);
  if (!Number.isFinite(amount) || amount <= 0) throw new CashCustodyError('custody_received_amount_invalid', 'Montant reçu requis et > 0.');
  if (deposit.movement_kind === 'TRANSFER') {
    const limits = await centralLimits();
    const recipient = (await listRecipients(db, marketId, limits)).find(r => String(r.user_id) === String(actorId));
    if (!recipient) throw new CashCustodyError('custody_recipient_not_authorized', 'Destinataire non habilité à recevoir des fonds dans ce Market.', 403);
    const { rows: [{ nominal }] } = await db.query(
      `SELECT CASE WHEN $2::numeric = declared_amount THEN amount_kmf ELSE round($2::numeric * fx_rate_to_kmf, 2) END AS nominal
         FROM cash_deposits WHERE id = $1::uuid`, [deposit.id, amount]);
    const after = (await holdingOf(db, actorId, marketId)) + Number(nominal);
    if (after > recipient.holding_limit_kmf) {
      throw new CashCustodyError('custody_holding_ceiling_exceeded',
        `Plafond de détention dépassé (${after} > ${recipient.holding_limit_kmf} KMF) : remettre d'abord une partie à la destination suivante.`, 409);
    }
  }
  const row = await insertReceipt(db, { depositId: deposit.id, marketId, kind: 'RECEIVED', actorId, receivedAmount: amount, proofRef, proofUrl });
  const discrepancy = roundToMinorUnit(Number(deposit.amount_kmf) - Number(row.amount_kmf), 2);
  const result={ deposit_ref: depositRef, state: deposit.movement_kind === 'FINAL' ? 'TO_CONTROL' : (discrepancy > 0 ? 'ACCEPTED_PARTIAL' : 'ACCEPTED'),
    receipt_id: row.id, received_kmf: Number(row.amount_kmf), received_currency: row.received_currency, discrepancy_kmf: discrepancy };
  await audit(db, { actorUserId: actorId, marketId, capability: RECEIVE_CAPABILITY, action: 'CASH_TRANSFER_RECEIVED',
    after: { deposit_ref: depositRef, received_amount: amount, received_currency: row.received_currency, fx_rate_to_kmf: row.fx_rate_to_kmf,
      received_kmf: row.amount_kmf, announced_kmf: deposit.amount_kmf, discrepancy_kmf: discrepancy, proof_ref: proofRef, ...retry.evidence(result,row.id) }, correlationId });
  return result;
}

/** Contrôle indépendant d'une réception finale : seule étape qui clôture. */
async function recordControl(db, { actorId, marketId, depositRef, controlledKmf = null, reason = null, correlationId = null, operationKey = null, expectedActor = null }) {
  const retry=await receiptRetry(db,{actorId,marketId,operationKey,expectedActor,type:'control',request:{
    deposit_ref:depositRef,controlled_kmf:controlledKmf==null?null:Number(controlledKmf),reason
  }});
  if(retry.replay)return retry.replay;
  const deposit = await lockDeposit(db, marketId, depositRef);
  const { rows: [rec] } = await db.query(
    `SELECT rc.amount_kmf - COALESCE((SELECT SUM(x.amount_kmf) FROM cash_custody_receipts x WHERE x.reverses_id = rc.id), 0) AS net
       FROM cash_custody_receipts rc WHERE rc.deposit_id = $1::uuid AND rc.kind = 'RECEIVED'`, [deposit.id]);
  if (!rec) throw new CashCustodyError('custody_nothing_to_control', 'Aucune réception finale prouvée à contrôler.', 409);
  const amount = controlledKmf == null ? Number(rec.net) : Number(controlledKmf);
  if (!Number.isFinite(amount) || amount < 0) throw new CashCustodyError('custody_controlled_amount_invalid', 'Montant contrôlé invalide.');
  const row = await insertReceipt(db, { depositId: deposit.id, marketId, kind: 'CONTROL', actorId, amountKmf: amount, reason });
  const result={ deposit_ref: depositRef, state: amount > 0 ? 'CLOSED' : 'CONTROL_REJECTED', control_id: row.id, controlled_kmf: amount };
  await audit(db, { actorUserId: actorId, marketId, capability: AUDIT_CAPABILITY, action: 'CASH_FINAL_CONTROLLED',
    after: { deposit_ref: depositRef, controlled_kmf: amount, received_net_kmf: Number(rec.net), reason, ...retry.evidence(result,row.id) }, correlationId });
  return result;
}

// Clé d'opération distincte du correlationId, preuve dans l'audit existant.
// Le caller détient une transaction READ COMMITTED ; le verrou est pris avant
// la lecture et les autres verrous métier. La preuve et la mutation sont atomiques.
async function reversalRetry(db, { actorId, marketId, operationKey, expectedActor, action, targetId, depositRef, amount, reason }) {
  const declaration = action === 'CASH_LOSS_DECIDED';
  if (expectedActor != null && expectedActor !== actorId) throw new CashCustodyError('custody_actor_changed', 'Acteur modifié depuis la préparation.', 409);
  if (operationKey == null) return { replay: null, evidence: {} };
  if (!actorId || expectedActor !== actorId || typeof operationKey !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationKey)) {
    throw new CashCustodyError('custody_operation_key_invalid', 'Clé et acteur de reprise requis.', 400);
  }
  // numeric(14,2) : pas d'arrondi implicite d'un montant de correction.
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e12 || Number(amount.toFixed(2)) !== amount ||
      typeof reason !== 'string' || reason !== reason.trim() || reason.length < (declaration || action === 'CASH_LOSS_REVERSED' ? 10 : 3)) {
    throw new CashCustodyError('custody_reversal_payload_invalid', 'Montant ou motif de contre-écriture invalide.', 400);
  }
  const exact = { actor: actorId, market: marketId, action, target: targetId, deposit_ref: depositRef || null, amount_kmf: amount.toFixed(2), reason };
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cash-custody-reversal:' + operationKey]);
  const { rows } = await db.query(
    `SELECT (COALESCE(payload_after->'reversal_request', payload_after->'loss_request') = $2::jsonb AND actor_user_id = $3::uuid AND market_id = $4::uuid AND action = $5) AS same_request,
            COALESCE(payload_after->>'reversal_id', payload_after->>'loss_id') AS reversal_id
       FROM market_delegation_audit
      WHERE payload_after->>'reversal_operation_key' = $1 OR payload_after->>'loss_operation_key' = $1 LIMIT 2`, [operationKey, JSON.stringify(exact), actorId, marketId, action]);
  if (rows.length) {
    if (rows.length !== 1 || rows[0].same_request !== true || !rows[0].reversal_id) {
      throw new CashCustodyError('custody_operation_conflict', 'Clé de reprise déjà utilisée pour une autre correction.', 409);
    }
    if (declaration) {
      const proof = await lossProof(db, marketId, rows[0].reversal_id);
      if (proof.kind !== 'LOSS' || proof.holder_id !== targetId || proof.actor_id !== actorId ||
          proof.deposit_ref !== (depositRef || null) || Number(proof.amount_kmf) !== amount || proof.reason !== reason) {
        throw new CashCustodyError('custody_operation_proof_mismatch', 'Preuve de perte incohérente.', 409);
      }
      return { replay: { loss_id: proof.loss_id, holder_id: proof.holder_id, amount_kmf: amount }, evidence: {} };
    }
    const proof = await reversalProof(db, marketId, rows[0].reversal_id);
    const kind = action === 'CASH_LOSS_REVERSED' ? 'LOSS_REVERSAL' : 'REVERSAL';
    if (proof.kind !== kind || proof.target_id !== targetId || proof.actor_id !== actorId ||
        proof.deposit_ref !== (depositRef || null) || Number(proof.amount_kmf) !== amount || proof.reason !== reason) {
      throw new CashCustodyError('custody_operation_proof_mismatch', 'Preuve de reprise incohérente.', 409);
    }
    return { replay: { ...(depositRef ? { deposit_ref: depositRef } : {}), reversal_id: proof.reversal_id, amount_kmf: amount }, evidence: {} };
  }
  await closure.assertOpen(db,'cash-custody-reversal',operationKey,actorId,marketId);
  return { replay: null, evidence: declaration
    ? { loss_operation_key: operationKey, loss_request: exact }
    : { reversal_operation_key: operationKey, reversal_request: exact } };
}

/** Contre-écriture centrale motivée d'une réception ou d'un contrôle (jamais de suppression). */
async function reverseReceipt(db, { actorId, marketId, depositRef, receiptId, amountKmf, reason, correlationId = null, operationKey = null, expectedActor = null }) {
  const amount = Number(amountKmf);
  const retry = await reversalRetry(db, { actorId, marketId, operationKey, expectedActor, action: 'CASH_RECEIPT_REVERSED', targetId: receiptId, depositRef, amount, reason });
  if (retry.replay) return retry.replay;
  const deposit = await lockDeposit(db, marketId, depositRef);
  if (!Number.isFinite(amount) || amount <= 0) throw new CashCustodyError('custody_reversal_amount_invalid', 'Montant de contre-écriture requis et > 0.');
  const row = await insertReceipt(db, { depositId: deposit.id, marketId, kind: 'REVERSAL', actorId, amountKmf: amount, reason, reversesId: receiptId });
  await audit(db, { actorUserId: actorId, marketId, capability: AUDIT_CAPABILITY, action: 'CASH_RECEIPT_REVERSED',
    after: { deposit_ref: depositRef, reverses: receiptId, amount_kmf: amount, reason, ...(operationKey ? { reversal_id: row.id, ...retry.evidence } : {}) }, correlationId });
  return { deposit_ref: depositRef, reversal_id: row.id, amount_kmf: amount };
}

async function insertLoss(db, { marketId, holderId, kind, amountKmf, reason, decidedBy, depositId = null, reversesId = null }) {
  try {
    const { rows } = await db.query(
      `INSERT INTO cash_custody_losses (market_id, holder_id, kind, amount_kmf, reason, decided_by, deposit_id, reverses_id)
       VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6::uuid,$7::uuid,$8::uuid)
       RETURNING id, kind, amount_kmf::text AS amount_kmf`,
      [marketId, holderId, kind, amountKmf, reason, decidedBy, depositId, reversesId]
    );
    return rows[0];
  } catch (error) {
    if (error.code === '23514' && /cash_custody_losses_(reason|decider)_chk/.test(String(error.constraint || error.message))) {
      throw new CashCustodyError('custody_loss_invalid', 'Motif de 10 caractères minimum, décideur distinct du détenteur.', 422);
    }
    throw mapDbError(error);
  }
}

/** Perte : décision centrale motivée et tracée, distincte des montants reçus. */
async function decideLoss(db, { actorId, marketId, holderId, amountKmf, reason, depositRef = null, correlationId = null, operationKey = null, expectedActor = null }) {
  const amount = Number(amountKmf);
  const retry = await reversalRetry(db, { actorId, marketId, operationKey, expectedActor, action: 'CASH_LOSS_DECIDED', targetId: holderId, depositRef, amount, reason });
  if (retry.replay) return retry.replay;
  if (!Number.isFinite(amount) || amount <= 0) throw new CashCustodyError('custody_loss_amount_invalid', 'Montant de perte requis et > 0.');
  let depositId = null;
  if (depositRef) depositId = (await lockDeposit(db, marketId, depositRef)).id;
  const row = await insertLoss(db, { marketId, holderId, kind: 'LOSS', amountKmf: amount, reason: String(reason || '').trim(), decidedBy: actorId, depositId });
  await audit(db, { actorUserId: actorId, marketId, capability: AUDIT_CAPABILITY, action: 'CASH_LOSS_DECIDED',
    after: { loss_id: row.id, holder_id: holderId, amount_kmf: amount, reason, deposit_ref: depositRef, ...retry.evidence }, correlationId });
  return { loss_id: row.id, holder_id: holderId, amount_kmf: amount };
}

async function reverseLoss(db, { actorId, marketId, lossId, amountKmf, reason, correlationId = null, operationKey = null, expectedActor = null }) {
  const amount = Number(amountKmf);
  const retry = await reversalRetry(db, { actorId, marketId, operationKey, expectedActor, action: 'CASH_LOSS_REVERSED', targetId: lossId, depositRef: null, amount, reason });
  if (retry.replay) return retry.replay;
  const { rows: [loss] } = await db.query(
    `SELECT holder_id FROM cash_custody_losses WHERE id = $1::uuid AND market_id = $2::uuid AND kind = 'LOSS'`, [lossId, marketId]);
  if (!loss) throw new CashCustodyError('custody_loss_not_found', 'Perte introuvable dans ce Market.', 404);
  if (!Number.isFinite(amount) || amount <= 0) throw new CashCustodyError('custody_loss_amount_invalid', 'Montant requis et > 0.');
  const row = await insertLoss(db, { marketId, holderId: loss.holder_id, kind: 'LOSS_REVERSAL', amountKmf: amount, reason: String(reason || '').trim(), decidedBy: actorId, reversesId: lossId });
  await audit(db, { actorUserId: actorId, marketId, capability: AUDIT_CAPABILITY, action: 'CASH_LOSS_REVERSED',
    after: { loss_id: lossId, reversal_id: row.id, amount_kmf: amount, reason, ...retry.evidence }, correlationId });
  return { reversal_id: row.id, amount_kmf: amount };
}

module.exports = {
  RECEIVE_CAPABILITY,
  MANAGE_CAPABILITY,
  DESTINATION_KINDS,
  CENTRAL_DEFAULTS,
  CashCustodyError,
  centralLimits,
  boundDays,
  boundHolding,
  marketCustodyDays,
  listRecipients,
  assertAuthorizedRecipient,
  listDestinations,
  assertActiveDestination,
  readCustody,
  snapshot,
  proposeDestination,
  transitionDestination,
  holdingOf,
  holdings,
  transferRows,
  reversalTargets,
  reversalProof,
  lossProof,
  legacyToRegularize,
  overdueHoldings,
  mapDbError,
  recordReceipt,
  receiptOperationProof,
  recordControl,
  reverseReceipt,
  decideLoss,
  reverseLoss,
  custodyState,
};
