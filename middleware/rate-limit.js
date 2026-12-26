/**
 * @komerce-arch
 * @role          auth-rate-limit
 * @domain        infrastructure
 * @layer         middleware
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       utils/logger.js
 * @db-write      none
 * @db-read      none
 * @used-by       server.js
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  auth
 * @version       2026-06
 */

/**
 * Rate Limiting Middleware — Komerce Backend (Vague 3)
 * =====================================================
 * Vague 3 : store Redis conditionnel pour le multi-instance.
 *   - Si REDIS_URL est défini → RedisStore (partagé entre instances)
 *   - Sinon → store mémoire par défaut (dev / instance unique)
 *
 * Changelog v4 (Vague 3):
 *   - RedisStore conditionnel via rate-limit-redis + redis client
 *   - Chaque limiter a son propre préfixe de clé Redis
 *
 * Changelog v3 (Vague 1):
 *   - adminLimiter 30 req/min — strict limiter for destructive admin operations
 *
 * Changelog v2:
 *   - globalLimiter 100→500/15min
 *   - authLimiter 5→20/15min
 *   - SECURITY FIX: Bearer skip removed
 */

'use strict';

const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { readAuthToken } = require('../utils/auth-cookie');
const { sessionClaimsVerdict } = require('../utils/auth-token-policy');
const log = require('../utils/logger').forModule('rate-limit');

// ── Store Redis conditionnel (Vague 3) ──────────────────────────────────────────
// Si REDIS_URL est défini, utilise un store Redis partagé entre instances.
// Sinon, repli silencieux sur le store mémoire (compatible dev et mono-instance).

let makeStore;

if (process.env.REDIS_URL) {
  try {
    const { createClient }  = require('redis');
    const { RedisStore }    = require('rate-limit-redis');

    const redisClient = createClient({ url: process.env.REDIS_URL });

    redisClient.on('error', err =>
      log.error({ err }, 'Redis client error'));

    // Connexion non-bloquante — le serveur démarre même si Redis est indisponible
    redisClient.connect().catch(err =>
      log.error({ err }, 'Redis connect failed (fallback to memory)'));

    makeStore = (prefix) => new RedisStore({
      sendCommand: (...args) => redisClient.sendCommand(args),
      prefix: `rl:${prefix}:`,
    });

    log.info('Redis store enabled');
  } catch (err) {
    log.warn({ err }, 'Redis store unavailable (missing module?), fallback to memory');
    makeStore = null;
  }
} else {
  log.info('REDIS_URL absent — using memory store (single instance)');
  makeStore = null;
}

// ── Helper pour créer un limiter avec ou sans Redis ───────────────────────────────
function createLimiter(options, redisPrefix) {
  // Bypass pour la sonde de conformité P4-1 (Schemathesis émet des centaines de
  // requêtes → 429 en cascade qui noient le vrai signal). STRICTEMENT hors prod :
  // même si la variable fuyait en production, le garde NODE_ENV l'empêche d'agir.
  if (process.env.DISABLE_RATE_LIMIT === '1' && process.env.NODE_ENV !== 'production') {
    return (req, res, next) => next();
  }
  if (makeStore) {
    options.store = makeStore(redisPrefix);
  }
  return rateLimit(options);
}

// ── Global limiter: 500 requests per 15 minutes per identity ──────────────────
// Le limiteur global s'exécute avant les middlewares d'authentification des
// routes : req.user n'est PAS disponible ici. On valide la signature + les claims
// de SESSION canonique, puis chaque personne connectée a son propre quota : un
// relais, ses clients ou des abonnés d'un même opérateur partagent souvent une IP
// et ne doivent pas se bloquer entre eux (429 en pleine remise, 26/12). Aucune exemption de requête, et aucune confiance
// dans un JWT simplement décodé : l'auth route reste seule autorité d'accès.
// Anonymes, tokens invalides/scoped et tout /api/auth (login, OTP) gardent leur IP.
// Les limiteurs stricts par route restent inchangés.
function globalRateLimitKey(req) {
  const ipKey = 'ip:' + (req.ip || req.socket?.remoteAddress || 'unknown');
  const pathname = String(req.originalUrl || `${req.baseUrl || ''}${req.path || ''}`).split('?')[0];
  if (/^\/api\/auth(?:\/|$)/i.test(pathname)) return ipKey;

  const token = readAuthToken(req);
  if (!token || !process.env.JWT_SECRET) return ipKey;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (sessionClaimsVerdict(decoded).ok && ['string', 'number'].includes(typeof decoded.id)) {
      return 'user:' + String(decoded.id);
    }
  } catch (_error) {
    // Signature invalide / token expiré : ne JAMAIS faire confiance au sujet.
  }
  return ipKey;
}


const globalLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 500,
  keyGenerator: globalRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes, réessayez plus tard' },
  skip: (req) => req.path === '/health' || req.path === '/ready',
}, 'global');

// ── Auth limiter: 20 attempts per 15 minutes per IP ────────────────────────────
const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de connexion, réessayez dans 15 minutes' },
}, 'auth');

// ── Cash confirm limiter: 3 attempts per minute per IP ──────────────────────────
const cashConfirmLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de confirmation, réessayez dans 1 minute' },
}, 'cash');

// ── Scan collect limiter: 5 attempts per minute per IP ──────────────────────────
const scanCollectLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de scan, réessayez dans 1 minute' },
}, 'scan');

// ── V35 : ouverture d'une session de retrait, limiteur dédié aux échecs de justificatif ──
const pickupSessionOpenLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 'PICKUP_SESSION_RATE_LIMITED', error: 'Trop de tentatives, réessayez plus tard' },
}, 'pickup-session-open');

// ── Order creation limiter: 10 per minute per IP ───────────────────────────────
const orderCreateLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de commandes créées, réessayez dans 1 minute' },
}, 'order-create');

// ── Dashboard limiter: 60 per minute per IP ─────────────────────────────────────
const dashboardLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes dashboard, réessayez dans 1 minute' },
}, 'dashboard');

// ── Admin limiter : plafond souple GET + strict writes ──────────────────────────
// GET : plafond souple 600/min (dashboards admin avec 5-15 appels parallèles)
// POST/PUT/PATCH/DELETE : 300/min (writes destructifs)
const adminLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: (req) => req.method === 'GET' ? 600 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes admin, réessayez dans 1 minute' },
}, 'admin');

// ── Shared-cart limiter: 30 attempts per 15 minutes per IP ─────────────────────
// D-08 (audit sécurité §5) : POST /api/shares et POST /api/shares/:token/contributions
// n'étaient couvertes que par le globalLimiter (500/15min) — vecteur de spam de
// paniers/contributions partagés. Limiter dédié, même fenêtre que authLimiter.
const sharedCartLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes sur les paniers partagés, réessayez dans 15 minutes' },
}, 'shared-cart');

const clientRequestLimiter = createLimiter({
  windowMs: 15 * 60 * 1000, max: 30,
  standardHeaders: true, legacyHeaders: false,
  message: {error:'Trop de demandes ou messages, réessayez plus tard'},
}, 'client-request');

module.exports = {
  clientRequestLimiter,
  globalRateLimitKey,
  globalLimiter,
  authLimiter,
  cashConfirmLimiter,
  scanCollectLimiter,
  pickupSessionOpenLimiter,
  orderCreateLimiter,
  dashboardLimiter,
  adminLimiter,
  sharedCartLimiter,
};