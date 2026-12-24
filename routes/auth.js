/**
 * @komerce-arch
 * @role          auth-auth
 * @domain        auth-identity
 * @layer         route
 * @criticality   high
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js, services/credential-action-store.js, services/credential-invitation-email.js, services/pickup-authorization-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       credential_action_tokens, loyalty_tiers, users
 * @db-write      revoked_tokens, users
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  auth
 * @version       2026-06
 */


'use strict';
/**
 * KOMERCE — Authentification
 *
 * POST /api/auth/register   → création de compte
 * POST /api/auth/login      → connexion, retourne JWT + cookie httpOnly
 * POST /api/auth/logout     → déconnexion, supprime le cookie
 * GET  /api/auth/me         → profil de l'utilisateur connecté
 * PUT  /api/auth/me         → mise à jour profil
 */

const express      = require('express');
const { randomBytes } = require('crypto');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const db       = require('../db');
const { authenticate, invalidateUserCache } = require('../middleware/auth');
const { requireRecentAuth } = require('../middleware/require-recent-auth');
const { validate } = require('../middleware/validate');
const { resolveRuntimeEnvironment } = require('../middleware/require-non-production');
const { auth } = require('../validators');
const log = require('../utils/logger').child({ module: 'auth' });

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  log.error('FATAL: JWT_SECRET manquant — démarrage impossible');
  process.exit(1); // N7: pas de fallback autorisé, même en dev
}
const JWT_EXPIRES = process.env.JWT_EXPIRES || '30d';

// AUTH-8a — cookie d'auth centralisé (utils/auth-cookie.js)
const { setAuthCookie, clearAuthCookie, readAuthToken } = require('../utils/auth-cookie');
const { signAuthToken } = require('../utils/auth-session');
const { createActionToken, consumeActionToken } = require('../services/credential-action-store');
const { sendCredentialLink } = require('../services/credential-invitation-email');
// Small IP-bound limiter for credential recovery in addition to the global API limiter.
const credentialLimiter = require('express-rate-limit')({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez plus tard.', code: 'rate_limited' },
});


function generateToken(user) {
  return signAuthToken(user, { method: 'password', expiresIn: JWT_EXPIRES });
}

function userResponse(user) {
  const { password_hash, ...safe } = user;
  return safe;
}

// ─── POST /api/auth/register ─────────────────────────────────────────────────────

router.post('/register', validate(auth.register), async (req, res, next) => {
  try {
    const { full_name, email, phone, password, country = 'KM', currency_pref = 'KMF' } = req.body;
    if (!phone) return res.status(400).json({ error: 'Le téléphone est obligatoire' });
    if (!password || password.length < 6) return res.status(400).json({ error: 'Mot de passe minimum 6 caractères' });

    if (email) {
      const { rows: existing } = await db.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
      if (existing.length) return res.status(409).json({ error: 'Cet email est déjà utilisé' });
    }
    const { rows: existingPhone } = await db.query('SELECT id FROM users WHERE phone = $1', [phone]);
    if (existingPhone.length) return res.status(409).json({ error: 'Ce numéro de téléphone est déjà utilisé' });

    const password_hash = await bcrypt.hash(password, 10);
    const { rows: [user] } = await db.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role, country, currency_pref)
       VALUES ($1, $2, $3, $4, 'client', $5, $6) RETURNING *`,
      [full_name || null, email ? email.toLowerCase() : null, phone, password_hash, country, currency_pref]
    );
    const token = generateToken(user);
    setAuthCookie(res, token);
    res.status(201).json({ user: userResponse(user) });
  } catch(err) { next(err); }
});

// ─── POST /api/auth/login ─────────────────────────────────────────────────────────

router.post('/login', validate(auth.login), async (req, res, next) => {
  try {
    const { email, phone, password } = req.body;
    if (!password) return res.status(400).json({ error: 'Mot de passe obligatoire' });
    if (!email && !phone) return res.status(400).json({ error: 'Email ou téléphone obligatoire' });

    let rows;
    if (email) {
      ({ rows } = await db.query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]));
    } else {
      ({ rows } = await db.query('SELECT * FROM users WHERE phone = $1', [phone]));
    }

    if (!rows.length) return res.status(401).json({ error: 'Identifiants incorrects' });
    const user = rows[0];
    // Un collaborateur invité ne se connecte pas par mot de passe ou OTP
    // tant que la possession de son canal d'activation n'a pas été vérifiée.
    if (user.account_activation_required === true) {
      return res.status(401).json({ error: 'Identifiants incorrects' });
    }
    if (!user.password_hash) return res.status(401).json({ error: 'Identifiants incorrects' });
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Identifiants incorrects' });

    const token = generateToken(user);
    setAuthCookie(res, token);
    res.json({ user: userResponse(user) });
  } catch(err) { next(err); }
});

// Activation via one-time credential token. No session is minted here.
router.post('/activate-account', credentialLimiter, async (req, res, next) => {
  const token = req.body?.token;
  const password = req.body?.password;
  if (typeof token !== 'string' || typeof password !== 'string' ||
      password.length < 8 || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return res.status(400).json({ code: 'INVALID_ACTIVATION_REQUEST', error: 'Lien ou mot de passe invalide.' });
  }
  const { consumeActionToken } = require('../services/credential-action-store');
  const client = await db.getClient().catch(next);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const userId = await consumeActionToken(client, { token, purpose: 'account_activation' });
    if (!userId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ code: 'INVALID_ACTIVATION_TOKEN', error: 'Lien invalide ou expiré.' });
    }
    const hash = await bcrypt.hash(password, 12);
    const { rowCount } = await client.query(
      'UPDATE users SET password_hash=$1, account_activation_required=FALSE, credentials_changed_at=NOW(), updated_at=NOW() WHERE id=$2::uuid AND account_activation_required=TRUE',
      [hash, userId]
    );
    if (!rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ code: 'ACCOUNT_ALREADY_ACTIVATED', error: 'Compte déjà activé.' });
    }
    await client.query('COMMIT');
    invalidateUserCache(userId);
    return res.json({ success: true });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    return next(err);
  } finally {
    client.release();
  }
});

// Public request deliberately returns the same response for unknown and known emails.
router.post('/password-reset/request', credentialLimiter, async (req, res) => {
  const accepted = () => res.status(202).json({ accepted: true });
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return accepted();
  let client;
  let toSend = null;
  try {
    client = await db.getClient();
    await client.query('BEGIN');
    const { rows: [user] } = await client.query(
      'SELECT id, email, account_activation_required FROM users WHERE email=$1 FOR UPDATE',
      [email]
    );
    if (user && !user.account_activation_required) {
      const { rows: recent } = await client.query(
        `SELECT 1 FROM credential_action_tokens
          WHERE user_id=$1::uuid AND purpose='password_reset'
          AND created_at > NOW() - INTERVAL '15 minutes' LIMIT 1`,
        [user.id]
      );
      if (!recent.length) {
        const issued = await createActionToken(client, {
          userId: user.id, purpose: 'password_reset',
        });
        toSend = { email: user.email, token: issued.token };
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
    // Do not reveal account existence or DB errors through this public endpoint.
    log.warn({ name: err.name }, '[password-reset/request] échec masqué');
  } finally {
    if (client) client.release();
  }
  if (toSend) {
    await sendCredentialLink({ ...toSend, purpose: 'password_reset' });
  }
  return accepted();
});

router.post('/password-reset/confirm', credentialLimiter, async (req, res, next) => {
  const { token, new_password: newPassword } = req.body || {};
  if (typeof token !== 'string' || typeof newPassword !== 'string' ||
      newPassword.length < 8 || newPassword.length > 128 ||
      !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
    return res.status(400).json({ code: 'INVALID_RESET_REQUEST', error: 'Lien ou mot de passe invalide.' });
  }
  const hash = await bcrypt.hash(newPassword, 12).catch(next);
  if (!hash) return;
  let client;
  try {
    client = await db.getClient();
    await client.query('BEGIN');
    const userId = await consumeActionToken(client, { token, purpose: 'password_reset' });
    if (!userId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ code: 'INVALID_RESET_TOKEN', error: 'Lien invalide ou expiré.' });
    }
    const { rowCount } = await client.query(
      `UPDATE users SET password_hash=$1, credentials_changed_at=NOW(), updated_at=NOW()
       WHERE id=$2::uuid AND account_activation_required=FALSE`,
      [hash, userId]
    );
    if (!rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ code: 'INVALID_RESET_TOKEN', error: 'Lien invalide ou expiré.' });
    }
    await client.query('COMMIT');
    invalidateUserCache(userId);
    clearAuthCookie(res);
    return res.json({ success: true });
  } catch (err) {
    if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
    return next(err);
  } finally {
    if (client) client.release();
  }
});

// ─── GET /api/auth/me ──────────────────────────────────────────────────────────

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const { rows: [user] } = await db.query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.role, u.country,
              u.currency_pref, u.created_at, u.orders_count,
              lt.label AS loyalty_label, lt.badge AS loyalty_badge,
              lt.discount_pct AS loyalty_discount_pct,
              (SELECT lt2.min_orders
               FROM loyalty_tiers lt2
               WHERE lt2.min_orders > COALESCE(lt.min_orders, 0)
               ORDER BY lt2.min_orders ASC LIMIT 1
              ) - u.orders_count AS orders_until_next_tier
       FROM users u
       LEFT JOIN loyalty_tiers lt ON lt.id = u.loyalty_tier_id
       WHERE u.id = $1`,
      [req.user.id]
    );
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
    res.json(user);
  } catch (err) {
    next(err);
  }
});

// ─── PUT /api/auth/me ──────────────────────────────────────────────────────────

router.put('/me', authenticate, validate(auth.updateProfile), async (req, res, next) => {
  try {
    // Lot 4 §3.4 — phone n'est plus accepté par le schéma (validators/index.js) :
    // le WhatsApp vérifié se modifie uniquement via le parcours OTP existant,
    // jamais par ce endpoint générique. On ne le lit ni ne l'écrit ici.
    const { full_name, currency_pref } = req.body;
    const { rows: [user] } = await db.query(
      `UPDATE users SET full_name = COALESCE($1, full_name),
       currency_pref = COALESCE($2, currency_pref), updated_at = NOW()
       WHERE id = $3 RETURNING id, full_name, email, phone, role, country, currency_pref`,
      [full_name, currency_pref, req.user.id]
    );
    res.json(user);
  } catch (err) {
    next(err);
  }
});

// ─── /api/auth/me/pickup-authorization — Lot 5 ────────────────────────────────
// Autorisation nominative de retrait exceptionnel. Sous-ressource du profil,
// propriétaire = auth-identity (services/pickup-authorization-service.js).
// La session authentifiée existante suffit (§9 du lot — pas de nouvel OTP).

const {
  getMyAuthorization,
  setMyAuthorization,
  deleteMyAuthorization,
} = require('../services/pickup-authorization-service');

router.get('/me/pickup-authorization', authenticate, async (req, res, next) => {
  try {
    const result = await getMyAuthorization(req.user.id);
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

router.put('/me/pickup-authorization', authenticate, requireRecentAuth, validate(auth.pickupAuthorization), async (req, res, next) => {
  try {
    const result = await setMyAuthorization({
      userId:      req.user.id,
      givenNames:  req.body.given_names,
      familyName:  req.body.family_name,
    });
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

router.delete('/me/pickup-authorization', authenticate, requireRecentAuth, async (req, res, next) => {
  try {
    const result = await deleteMyAuthorization(req.user.id);
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

// AUTH-7b — Changement de mot de passe en libre-service. requireRecentAuth
// exige une session prouvée récemment par une méthode forte (passkey ou OTP,
// cf. routes/auth-passkey.js#step-up et routes/auth-step-up-otp.js) : un
// simple login email+password ne suffit pas à passer ce garde, exactement
// la propriété demandée ("confirmation OTP" avant de pouvoir changer le
// mot de passe). current_password est en plus vérifié ici : preuve de
// connaissance ET preuve de possession récente, jamais l'une sans l'autre.
router.put('/me/password', authenticate, requireRecentAuth, validate(auth.changePassword), async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body;

    // req.user (posé par authenticate) exclut délibérément password_hash —
    // on le relit ici, seule route qui en a besoin.
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!rows.length || !rows[0].password_hash) {
      return res.status(409).json({ error: 'Ce compte n’a pas de mot de passe défini.' });
    }

    const valid = await bcrypt.compare(current_password, rows[0].password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
    }

    // Harmonisé avec la politique Admin V1; le validator ne suffit pas à lui seul.
    if (new_password.length < 8 || !/[A-Z]/.test(new_password) || !/[0-9]/.test(new_password)) {
      return res.status(400).json({ code: 'WEAK_PASSWORD', error: '8 caractères minimum, une majuscule et un chiffre requis.' });
    }
    if (await bcrypt.compare(new_password, rows[0].password_hash)) {
      return res.status(400).json({ code: 'SAME_PASSWORD', error: 'Choisissez un mot de passe différent.' });
    }
    const hash = await bcrypt.hash(new_password, 12);
    await db.query(
      'UPDATE users SET password_hash=$1, credentials_changed_at=NOW(), updated_at=NOW() WHERE id=$2',
      [hash, req.user.id]
    );
    invalidateUserCache(req.user.id);
    clearAuthCookie(res);

    log.info(`[me/password] ✅ Mot de passe changé → user=${req.user.id} (IP: ${req.ip})`);
    res.json({ success: true, message: 'Mot de passe mis à jour.' });
  } catch (err) { next(err); }
});

// ─── POST /api/auth/guest-checkout — SUPPRIMÉ (faille de sécurité) ───────────────
// Cette route créait un compte (ou réutilisait un compte EXISTANT) et posait une
// session SANS vérification OTP → prise de contrôle de compte possible en tapant
// directement l'API. RÈGLE SANS EXCEPTION : toute commande exige une identité
// vérifiée par OTP. Le checkout passe désormais par /api/auth/otp/request+verify.
router.post('/guest-checkout', (req, res) => {
  return res.status(410).json({
    error: 'Cette voie a été retirée. Vérifiez votre numéro par OTP pour commander.',
    code: 'guest_checkout_removed',
  });
});

// ─── POST /api/auth/auto-register ─────────────────────────────────────────────────

const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY;

function requireInternalKey(req, res, next) {
  if (!INTERNAL_API_KEY) return res.status(503).json({ error: 'Endpoint désactivé' });
  const provided = req.headers['x-internal-key'];
  if (!provided || provided !== INTERNAL_API_KEY) return res.status(401).json({ error: 'Clé interne invalide ou absente' });
  next();
}

router.post('/auto-register', requireInternalKey, validate(auth.autoRegister), async (req, res, next) => {
  try {
    const { full_name, phone, email, country = 'KM', whatsapp_phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Téléphone obligatoire' });
    const resolvedEmail = email || (phone.replace(/\D/g, '') + '@komerce.km');
    const { rows: existing } = await db.query(
      `SELECT id FROM users WHERE email = $1 OR phone = $2 LIMIT 1`, [resolvedEmail, phone]
    );
    if (existing.length) {
      const { rows: [user] } = await db.query(`SELECT * FROM users WHERE id = $1`, [existing[0].id]);
      setAuthCookie(res, generateToken(user));
      return res.json({ user: userResponse(user), created: false });
    }
    const password_hash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    const { rows: [user] } = await db.query(
      `INSERT INTO users (full_name, email, phone, whatsapp_phone, password_hash, role, country, currency_pref)
       VALUES ($1, $2, $3, $4, $5, 'client', $6, 'KMF') RETURNING *`,
      [full_name || 'Client Komerce', resolvedEmail, phone, whatsapp_phone || null, password_hash, country]
    );
    setAuthCookie(res, generateToken(user));
    res.status(201).json({ user: userResponse(user), created: true });
  } catch(err) { next(err); }
});

// ─── POST /api/auth/logout ──────────────────────────────────────────────────────────
// N4 — révocation du token JWT actif au moment du logout (migration 072)
// jwt.decode() est utilisé (pas verify) car on veut révoquer même un token
// qu'on ne pourrait pas vérifier (edge case). Non-fatal : si la DB échoue,
// le cookie est quand même supprimé (le token expire naturellement sous 30j).
router.post('/logout', async (req, res) => {
  try {
    const token = readAuthToken(req);
    if (token) {
      const decoded = jwt.decode(token);
      if (decoded?.jti && decoded?.exp) {
        await db.query(
          `INSERT INTO revoked_tokens (jti, expires_at)
           VALUES ($1, to_timestamp($2))
           ON CONFLICT (jti) DO NOTHING`,
          [decoded.jti, decoded.exp]
        );
      }
    }
  } catch (err) {
    log.warn({ err }, 'logout: échec INSERT revoked_tokens — non-fatal');
  }
  clearAuthCookie(res);
  res.json({ message: 'Déconnexion réussie' });
});

// ─── POST /api/auth/admin-reset ─────────────────────────────────────────────────
// [P0-3] Sécurisé v2 :
//   · Bloqué en production sauf si ADMIN_RESET_KEY explicitement définie ET ≥ 32 chars
//   · Plus de fallback 'komerce-dev-2026' — la variable d'env est OBLIGATOIRE
//   · Log chaque tentative (succès ou échec) pour audit
router.post('/admin-reset', validate(auth.adminReset), async (req, res, next) => {
  try {
    const resetKey = process.env.ADMIN_RESET_KEY;

    // Sécurité 1 : pas de clé configurée → route désactivée
    if (!resetKey) {
      log.warn(`[admin-reset] ⛔ ADMIN_RESET_KEY non définie — tentative refusée (IP: ${req.ip})`);
      return res.status(503).json({
        error: 'Route de reset désactivée (ADMIN_RESET_KEY non configurée)'
      });
    }

    // Sécurité 2 : clé trop faible (< 32 chars) → route désactivée
    if (resetKey.length < 32) {
      log.warn(`[admin-reset] ⛔ ADMIN_RESET_KEY trop faible (< 32 chars) — tentative refusée (IP: ${req.ip})`);
      return res.status(503).json({
        error: 'Route de reset désactivée (ADMIN_RESET_KEY doit faire au moins 32 caractères)'
      });
    }

    // Sécurité 3 : bloqué en production sauf si ALLOW_ADMIN_RESET=true explicitement
    if (resolveRuntimeEnvironment().env === 'production' && process.env.ALLOW_ADMIN_RESET !== 'true') {
      log.warn(`[admin-reset] ⛔ Tentative en production sans ALLOW_ADMIN_RESET=true (IP: ${req.ip})`);
      return res.status(403).json({
        error: 'Route désactivée en production',
        hint: 'Définir ALLOW_ADMIN_RESET=true pour autoriser temporairement'
      });
    }

    const { key, new_password } = req.body;

    // Comparaison constante pour éviter le timing attack
    const crypto = require('crypto');
    const keyBuf      = Buffer.from(String(key || ''));
    const resetKeyBuf = Buffer.from(resetKey);
    const keysMatch   = keyBuf.length === resetKeyBuf.length &&
                        crypto.timingSafeEqual(keyBuf, resetKeyBuf);

    if (!keysMatch) {
      log.warn(`[admin-reset] ⛔ Clé invalide (IP: ${req.ip})`);
      return res.status(403).json({ error: 'Clé de reset invalide' });
    }

    if (!new_password || new_password.length < 12) {
      return res.status(400).json({ error: 'Mot de passe minimum 12 caractères' });
    }

    const hash = await bcrypt.hash(new_password, 12);
    const { rowCount } = await db.query(
      "UPDATE users SET password_hash = $1, updated_at = NOW() WHERE email = 'admin@komerce.km'",
      [hash]
    );
    if (rowCount === 0) {
      await db.query(
        `INSERT INTO users (full_name, email, phone, role, currency_pref, country, password_hash)
         VALUES ('Admin Komerce', 'admin@komerce.km', '+269000000', 'admin', 'KMF', 'KM', $1)
         ON CONFLICT (email) DO UPDATE SET password_hash = $1, role = 'admin'`, [hash]
      );
    }

    log.info(`[admin-reset] ✅ Admin password reset OK (IP: ${req.ip}, UA: ${req.get('user-agent')})`);
    res.json({ success: true, message: 'Mot de passe admin réinitialisé avec succès' });
  } catch(err) { next(err); }
});

module.exports = router;
