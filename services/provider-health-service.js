/**
 * @komerce-arch
 * @role          provider-health-service
 * @domain        purchasing
 * @layer         service
 * @criticality   medium
 * @inputs        provider_call_outcome, clock, db
 * @outputs       provider_health_counters, provider_health_state, provider_red_alert
 * @depends       db, utils/alerts.js, utils/rules.js, utils/logger.js
 * @used-by       services/suppliers/http-timeout.js, services/purchasing-retry-service.js, routes/admin-provider-health.js
 * @db-read       provider_health_state, provider_health_hourly
 * @db-write      provider_health_state, provider_health_hourly, alerts
 * @db-txn        own_transaction
 * @doctrine      passive_measure_only, best_effort_never_blocks_business_call, no_pii_no_body, alert_once_per_episode
 * @impact-areas  purchasing
 */
'use strict';

const HOUR_MS = 3600000;
const MAX_RECENT = 50;
const NAME_RE = /^[a-z0-9_]{1,40}$/;
const OUTCOMES = new Set(['success', 'retry', 'definitive']);
const CODE = { success: 's', retry: 'r', definitive: 'd' };
const DEFAULTS = { redConsecutive: 5, orangeRatePct: 20, windowMin: 15, minSamples: 5 };
const RULES = {
  redConsecutive: 'PROVIDER_HEALTH_RED_CONSECUTIVE', orangeRatePct: 'PROVIDER_HEALTH_ORANGE_RATE_PCT',
  windowMin: 'PROVIDER_HEALTH_WINDOW_MIN', minSamples: 'PROVIDER_HEALTH_MIN_SAMPLES',
};

function realDeps() {
  return {
    db: require('../db'),
    createAlert: require('../utils/alerts').createAlert,
    getRuleNumber: require('../utils/rules').getRuleNumber,
    now: () => new Date(),
    log: require('../utils/logger').child({ module: 'provider-health' }),
  };
}

async function loadThresholds(d) {
  const out = {};
  for (const [k, rule] of Object.entries(RULES)) out[k] = await d.getRuleNumber(rule, DEFAULTS[k]);
  return out;
}

/** Etat derive des appels recents `[[epochMs, 's'|'r'|'d'], ...]` (refus metier 4xx deja exclus). Pur. */
function evaluateStatus(recent, nowMs, t) {
  const last = recent.slice(-t.redConsecutive);
  if (last.length >= t.redConsecutive && last.every((e) => e[1] !== 's')) return 'red';
  const inWindow = recent.filter((e) => e[0] >= nowMs - t.windowMin * 60000);
  if (inWindow.length >= t.minSamples) {
    const failed = inWindow.filter((e) => e[1] !== 's').length;
    if ((failed * 100) / inWindow.length > t.orangeRatePct) return 'orange';
  }
  return 'green';
}

/**
 * Enregistre un appel reel : compteur horaire (upsert) + etat du prestataire, en une transaction.
 * call = { provider, operation, outcome: success|retry|definitive, refused?: bool, latencyMs, errorKind? }.
 * Ne jette jamais : un echec d'enregistrement est journalise et avale.
 */
async function recordCall(call, overrides = {}) {
  try {
    // Tests : jamais de base reelle (les appelants instrumentes tournent dans de nombreuses suites).
    if (!overrides.db && process.env.NODE_ENV === 'test') return { recorded: false };
    const d = { ...realDeps(), ...overrides };
    const { provider, operation, outcome } = call || {};
    if (!NAME_RE.test(String(provider)) || !NAME_RE.test(String(operation)) || !OUTCOMES.has(outcome)) return { recorded: false };
    const now = d.now();
    const nowMs = now.getTime();
    const hour = new Date(Math.floor(nowMs / HOUR_MS) * HOUR_MS);
    const refused = outcome === 'definitive' && call.refused === true;
    const latency = Math.max(0, Math.round(Number(call.latencyMs) || 0));
    const thresholds = await loadThresholds(d);
    const result = await d.db.withTransaction(async (client) => {
      await client.query(`
        INSERT INTO provider_health_hourly (provider, operation, hour, success_count, retry_count, definitive_count, refused_count, latency_ms_sum, call_count)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)
        ON CONFLICT (provider, operation, hour) DO UPDATE SET
          success_count = provider_health_hourly.success_count + EXCLUDED.success_count,
          retry_count = provider_health_hourly.retry_count + EXCLUDED.retry_count,
          definitive_count = provider_health_hourly.definitive_count + EXCLUDED.definitive_count,
          refused_count = provider_health_hourly.refused_count + EXCLUDED.refused_count,
          latency_ms_sum = provider_health_hourly.latency_ms_sum + EXCLUDED.latency_ms_sum,
          call_count = provider_health_hourly.call_count + 1`,
      [provider, operation, hour, outcome === 'success' ? 1 : 0, outcome === 'retry' ? 1 : 0,
        outcome === 'definitive' && !refused ? 1 : 0, refused ? 1 : 0, latency]);
      if (refused) return null; // refus metier : ni succes ni panne du prestataire
      await client.query(`INSERT INTO provider_health_state (provider, status, since, updated_at)
        VALUES ($1,'green',$2,$2) ON CONFLICT (provider) DO NOTHING`, [provider, now]);
      const { rows: [row] } = await client.query(
        'SELECT status, since, recent, red_alerted_at FROM provider_health_state WHERE provider = $1 FOR UPDATE', [provider]);
      const recent = [...(Array.isArray(row.recent) ? row.recent : []), [nowMs, CODE[outcome]]].slice(-MAX_RECENT);
      const status = evaluateStatus(recent, nowMs, thresholds);
      const changed = status !== row.status;
      const alertNow = status === 'red' && !row.red_alerted_at;
      const redAlertedAt = status === 'green' ? null : (alertNow ? now : row.red_alerted_at);
      await client.query(`
        UPDATE provider_health_state SET status = $2, since = $3, recent = $4::jsonb,
          last_success_at = CASE WHEN $5 THEN $6 ELSE last_success_at END,
          last_error_kind = CASE WHEN $5 THEN last_error_kind ELSE $7 END,
          red_alerted_at = $8, updated_at = $6
        WHERE provider = $1`,
      [provider, status, changed ? now : row.since, JSON.stringify(recent), outcome === 'success', now,
        String(call.errorKind || outcome).slice(0, 40), redAlertedAt]);
      return { status, changed, alertNow };
    });
    if (result && result.alertNow) {
      try {
        await d.createAlert(d.db, {
          type: 'provider_unavailable', entityType: 'provider', entityId: null, severity: 'high',
          title: `Prestataire indisponible : ${provider}`,
          description: `Les ${thresholds.redConsecutive} derniers appels vers ${provider} (operation ${operation}) ont echoue. `
            + 'Les relances d\'achat de ce fournisseur sont en pause ; les echeances ne bougent pas.',
        });
      } catch (err) { d.log.warn({ err: err?.message, provider }, '[PROVIDER-HEALTH] alerte non creee'); }
    }
    return { recorded: true, ...(result || {}) };
  } catch (err) {
    try { (overrides.log || realDeps().log).warn({ err: err?.message }, '[PROVIDER-HEALTH] enregistrement ignore'); } catch (_) { /* best-effort */ }
    return { recorded: false };
  }
}

/** Vrai si le prestataire est rouge. Lecture seule ; en cas d'erreur, faux (ne bloque jamais le metier). */
async function isProviderRed(provider, overrides = {}) {
  try {
    const d = { ...realDeps(), ...overrides };
    const { rows } = await d.db.query('SELECT 1 FROM provider_health_state WHERE provider = $1 AND status = \'red\'', [provider]);
    return rows.length > 0;
  } catch (_) { return false; }
}

function summarize(r) {
  const success = Number(r.success_count || 0); const retry = Number(r.retry_count || 0);
  const failed = Number(r.definitive_count || 0); const refused = Number(r.refused_count || 0);
  const calls = Number(r.call_count || 0);
  const counted = success + retry + failed;
  return {
    success, retry, failed, refused, calls,
    success_rate: counted ? Math.round((success / counted) * 1000) / 10 : null,
    avg_latency_ms: calls ? Math.round(Number(r.latency_ms_sum || 0) / calls) : null,
  };
}

const AGG = `SUM(success_count) AS success_count, SUM(retry_count) AS retry_count, SUM(definitive_count) AS definitive_count,
  SUM(refused_count) AS refused_count, SUM(latency_ms_sum) AS latency_ms_sum, SUM(call_count) AS call_count`;

function periodStarts(now) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { today, d7: new Date(today.getTime() - 6 * 24 * HOUR_MS) };
}

/** Liste des prestataires : etat, depuis quand, aujourd'hui (jour UTC) et 7 jours glissants. */
async function listProviders(overrides = {}) {
  const d = { ...realDeps(), ...overrides };
  const { today, d7 } = periodStarts(d.now());
  const { rows: states } = await d.db.query(
    'SELECT provider, status, since, last_success_at, last_error_kind FROM provider_health_state ORDER BY provider');
  const { rows: agg } = await d.db.query(
    `SELECT provider, ${AGG}, SUM(CASE WHEN hour >= $2 THEN success_count ELSE 0 END) AS t_success,
       SUM(CASE WHEN hour >= $2 THEN retry_count ELSE 0 END) AS t_retry, SUM(CASE WHEN hour >= $2 THEN definitive_count ELSE 0 END) AS t_def,
       SUM(CASE WHEN hour >= $2 THEN refused_count ELSE 0 END) AS t_ref, SUM(CASE WHEN hour >= $2 THEN latency_ms_sum ELSE 0 END) AS t_lat,
       SUM(CASE WHEN hour >= $2 THEN call_count ELSE 0 END) AS t_calls
       FROM provider_health_hourly WHERE hour >= $1 GROUP BY provider`, [d7, today]);
  const byProvider = new Map(agg.map((r) => [r.provider, r]));
  const names = [...new Set([...states.map((s) => s.provider), ...agg.map((r) => r.provider)])].sort();
  return names.map((name) => {
    const s = states.find((x) => x.provider === name) || {};
    const a = byProvider.get(name) || {};
    return {
      provider: name, status: s.status || 'green', since: s.since || null,
      last_success_at: s.last_success_at || null, last_error_kind: s.last_error_kind || null,
      today: summarize({ success_count: a.t_success, retry_count: a.t_retry, definitive_count: a.t_def, refused_count: a.t_ref, latency_ms_sum: a.t_lat, call_count: a.t_calls }),
      last_7_days: summarize(a),
    };
  });
}

/** Detail par operation d'un prestataire. */
async function getProviderDetail(provider, overrides = {}) {
  const d = { ...realDeps(), ...overrides };
  if (!NAME_RE.test(String(provider))) return null;
  const { today, d7 } = periodStarts(d.now());
  const { rows } = await d.db.query(
    `SELECT operation, ${AGG}, SUM(CASE WHEN hour >= $3 THEN success_count ELSE 0 END) AS t_success,
       SUM(CASE WHEN hour >= $3 THEN retry_count ELSE 0 END) AS t_retry, SUM(CASE WHEN hour >= $3 THEN definitive_count ELSE 0 END) AS t_def,
       SUM(CASE WHEN hour >= $3 THEN refused_count ELSE 0 END) AS t_ref, SUM(CASE WHEN hour >= $3 THEN latency_ms_sum ELSE 0 END) AS t_lat,
       SUM(CASE WHEN hour >= $3 THEN call_count ELSE 0 END) AS t_calls
       FROM provider_health_hourly WHERE provider = $1 AND hour >= $2 GROUP BY operation ORDER BY operation`, [provider, d7, today]);
  const { rows: [state] } = await d.db.query(
    'SELECT status, since, last_success_at, last_error_kind FROM provider_health_state WHERE provider = $1', [provider]);
  if (!state && !rows.length) return null;
  return {
    provider, status: state?.status || 'green', since: state?.since || null,
    last_success_at: state?.last_success_at || null, last_error_kind: state?.last_error_kind || null,
    operations: rows.map((a) => ({
      operation: a.operation,
      today: summarize({ success_count: a.t_success, retry_count: a.t_retry, definitive_count: a.t_def, refused_count: a.t_ref, latency_ms_sum: a.t_lat, call_count: a.t_calls }),
      last_7_days: summarize(a),
    })),
  };
}

module.exports = { recordCall, isProviderRed, listProviders, getProviderDetail, evaluateStatus, DEFAULTS };
