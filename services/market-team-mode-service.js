/**
 * @komerce-arch
 * @role          market-team-mode-authority
 * @domain        market-control-plane
 * @layer         service
 * @criticality   high
 * @inputs        market id or code, central admin actor, SOLO or TEAM
 * @outputs       current mode per market, operations one person carried alone, review marks
 * @depends       db.js, services/market-delegation-service.js, migrations/524_market_team_mode.sql
 * @used-by       routes/admin-market-control-plane.js, services/cash-custody-service.js, services/hub-box-custody-scans.js, services/local-cash-refund-handoff.js, services/local-mobile-refund-handoff.js
 * @db-read       markets, market_team_modes, solo_operation_reviews, v_solo_operations, users
 * @db-write      market_team_modes, solo_operation_reviews
 * @db-txn        caller-owned transaction for setMode
 * @doctrine      team_by_default, one_person_can_finish, facts_not_declarations, reviewed_not_erased
 * @impact-areas  refunds, cash, logistics, market-control-plane
 * @version       2027-01
 */
'use strict';

const db = require('../db');
const MODES = Object.freeze(['SOLO', 'TEAM']);
const KINDS = Object.freeze(['CASH_REFUND', 'MOBILE_REFUND', 'CASH_CONTROL', 'CASH_DESTINATION', 'BOX_HANDOVER']);
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };

/** « Seul » n'existe que s'il a été choisi : sans réglage, deux personnes restent exigées. */
async function isSolo(q, marketId) {
  const { rows } = await q.query('SELECT public.market_solo($1::uuid) AS solo', [marketId]);
  return rows?.[0]?.solo === true;
}

async function setMode(q, { marketCode, mode, actor, correlationId = null }) {
  if (actor?.role !== 'admin') fail(403, 'MARKET_TEAM_MODE_FORBIDDEN', 'Réglage réservé à la direction.');
  const next = String(mode || '').toUpperCase();
  if (!MODES.includes(next)) fail(400, 'MARKET_TEAM_MODE_INVALID', 'Choisissez « Seul » ou « En équipe ».');
  const { rows: [market] } = await q.query('SELECT id, code FROM markets WHERE code = $1 FOR UPDATE', [String(marketCode || '').toUpperCase()]);
  if (!market) fail(404, 'MARKET_NOT_FOUND', 'Marché introuvable.');
  const before = await isSolo(q, market.id) ? 'SOLO' : 'TEAM';
  if (before === next) return { market_code: market.code, team_mode: next, unchanged: true };
  await q.query('INSERT INTO market_team_modes (market_id, mode, set_by) VALUES ($1, $2, $3)', [market.id, next, actor.id]);
  await require('./market-delegation-service').audit(q, { actorUserId: actor.id, marketId: market.id, action: 'MARKET_TEAM_MODE_SET',
    before: { team_mode: before }, after: { team_mode: next }, correlationId });
  return { market_code: market.code, team_mode: next };
}

/** Réglage de chaque marché et gestes menés seul, les non relus d'abord. */
async function overview(q = db) {
  const [modes, operations] = await Promise.all([
    q.query(`SELECT m.code AS market_code, CASE WHEN public.market_solo(m.id) THEN 'SOLO' ELSE 'TEAM' END AS team_mode FROM markets m ORDER BY m.code`),
    q.query(`SELECT v.kind, v.ref_id, m.code AS market_code, v.label, v.amount::text AS amount, v.currency, v.occurred_at,
                    u.full_name AS actor_name, r.reviewed_at, ru.full_name AS reviewed_by_name
               FROM v_solo_operations v
               JOIN markets m ON m.id = v.market_id
               LEFT JOIN users u ON u.id = v.actor_id
               LEFT JOIN solo_operation_reviews r ON r.kind = v.kind AND r.ref_id = v.ref_id
               LEFT JOIN users ru ON ru.id = r.reviewed_by
              ORDER BY (r.reviewed_at IS NOT NULL), v.occurred_at DESC LIMIT 200`),
  ]);
  return { markets: modes.rows, operations: operations.rows };
}

async function review(q, { kind, refId, actor }) {
  if (actor?.role !== 'admin') fail(403, 'SOLO_REVIEW_FORBIDDEN', 'Relecture réservée à la direction.');
  if (!KINDS.includes(kind) || !UUID.test(String(refId || ''))) fail(400, 'SOLO_REVIEW_INVALID', 'Opération inconnue.');
  const { rows } = await q.query(
    `INSERT INTO solo_operation_reviews (kind, ref_id, reviewed_by)
     SELECT v.kind, v.ref_id, $3::uuid FROM v_solo_operations v WHERE v.kind = $1 AND v.ref_id = $2::uuid
     ON CONFLICT (kind, ref_id) DO NOTHING RETURNING reviewed_at`, [kind, refId, actor.id]);
  if (rows[0]) return { kind, ref_id: refId, reviewed_at: rows[0].reviewed_at };
  const { rows: [known] } = await q.query('SELECT reviewed_at FROM solo_operation_reviews WHERE kind = $1 AND ref_id = $2::uuid', [kind, refId]);
  if (!known) fail(404, 'SOLO_OPERATION_NOT_FOUND', 'Opération introuvable.');
  return { kind, ref_id: refId, reviewed_at: known.reviewed_at, replayed: true };
}

module.exports = { MODES, KINDS, isSolo, setMode, overview, review };
