/**
 * @komerce-arch
 * @role          lab-external-mocks-guard
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        DATABASE_URL, NODE_ENV (lecture seule)
 * @outputs       refus de chargement du preload hors base locale
 * @depends       none
 * @used-by       scripts/lab/external-mocks/index.js, tests/unit/lab-external-mocks.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_real_external_traffic_in_lab, default_deny
 * @impact-areas  developer-workflow, testing
 * @version       2026-12-v1
 */
'use strict';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isLocalHost(host) {
  return LOCAL_HOSTS.has(String(host || '').trim().toLowerCase());
}

/**
 * Retourne un message de refus, ou null si l'environnement est un poste de laboratoire local.
 * Aucune variable d'environnement ne peut lever ce refus : seules DATABASE_URL et NODE_ENV sont lues,
 * et uniquement pour refuser.
 */
function checkGuard(env = process.env) {
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') {
    return 'NODE_ENV=production : les faux services externes ne se chargent jamais en production.';
  }
  const raw = String(env.DATABASE_URL || '').trim();
  if (!raw) return 'DATABASE_URL absente : impossible de prouver que la base est locale.';
  let url;
  try { url = new URL(raw); } catch (_) { return 'DATABASE_URL illisible : impossible de prouver que la base est locale.'; }
  if (!isLocalHost(url.hostname)) return `DATABASE_URL ne pointe pas vers localhost (hôte ${url.hostname || '?'}).`;
  for (const key of ['host', 'hostaddr']) {
    const override = url.searchParams.get(key);
    if (override && !isLocalHost(override)) return `DATABASE_URL redirige la connexion vers un hôte non local (${key}).`;
  }
  return null;
}

module.exports = { checkGuard, isLocalHost, LOCAL_HOSTS };
