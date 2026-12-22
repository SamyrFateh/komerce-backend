/**
 * @komerce-arch
 * @role          providers-services-providers-service
 * @domain        providers-services
 * @layer         service
 * @criticality   high
 * @inputs        provider_id, service_id, physical_offer_id, inquiry_id, market_id, texte libre
 * @outputs       provider_row, service_row, physical_offer_row, inquiry_row
 * @depends       db
 * @used-by       services/market-delegation-provider-service.js
 * @db-read       providers, services, physical_offers, inquiries, markets
 * @db-write      providers, services, physical_offers, inquiries
 * @db-txn        single_statement_sufficient
 * @doctrine      IMPACT_FEATURE_FIRST_DISCOVERY_LOCALE.md §Providers-services,
 *                ARBITRAGE_RECHALLENGE_SONNET.md (second principal payable),
 *                RECHALLENGE_MODELE_MINIMAL.md §6/§7 (demander != réserver),
 *                RECHALLENGE_DOCTRINE_DISCOVERY_LOCALE_V2.md §D (physical_offers,
 *                table sœur, rattachement — pas une nouvelle feature)
 * @impact-areas  providers-services
 * @version       2026-08
 */

'use strict';

/**
 * ═══════════════════════════════════════════════════════════════
 * PROVIDERS-SERVICES — Vague 1 Shadow (PR B) + Vague 2 D1
 *
 * Provider = le second principal payable. PAS une ligne users, PAS un
 * user_role — identité vérifiée par téléphone, pas d'authentification app
 * à ce stade (le contact réel se fait par WhatsApp, hors périmètre ici).
 *
 * Service = une prestation (travail) proposée par un provider.
 * PhysicalOffer = un produit physique réellement proposé par un provider
 * (ex. samboussas pour mariage) — table SŒUR de services, jamais la même
 * table : le tiers prépare/détient la marchandise, fixe le prix, porte le
 * risque d'exécution, mais ce n'est pas une prestation de travail. Les deux
 * partagent la forme (title/description/market/zone/status/exposure) mais
 * restent deux tables nommées honnêtement — RECHALLENGE_DOCTRINE_DISCOVERY_
 * LOCALE_V2.md §D : 4 signaux sur 5 de FEATURE_DOCTRINE.md pointent vers un
 * rattachement à CETTE feature, jamais une nouvelle feature séparée, jamais
 * une réutilisation brute de `services` qui mentirait sur son nom.
 *
 * Inquiry = une DEMANDE, jamais une réservation. Porte sur EXACTEMENT une
 * cible (service_id XOR physical_offer_id, contrainte DB
 * inquiries_exactly_one_target) — jamais offer_type/offer_id (association
 * polymorphe rejetée : aucune FK Postgres réelle possible sur une cible
 * conditionnelle). Avant que le provider réponde, aucune ressource n'est
 * engagée — voir RECHALLENGE_MODELE_MINIMAL §6/§7. Cycle : sent -> answered
 * -> accepted | declined.
 *
 * SHADOW STRICT : aucune route HTTP dans cette PR, aucun consommateur
 * Boutique/checkout, aucun paiement, aucune commission.
 * ═══════════════════════════════════════════════════════════════
 */

const db = require('../db');

const PROVIDER_STATUS = Object.freeze({
  PENDING:   'pending',
  ACTIVE:    'active',
  SUSPENDED: 'suspended',
});

// Même patron que catalog-market-exposure-service.js — commercial_exposure
// est un flag séparé du status, jamais un raccourci "actif = exposé".
const EXPOSURE = Object.freeze({ ENABLED: 'ENABLED', DISABLED: 'DISABLED' });

const SERVICE_STATUS = Object.freeze({
  DRAFT:     'draft',
  ACTIVE:    'active',
  SUSPENDED: 'suspended',
});

const PHYSICAL_OFFER_STATUS = Object.freeze({
  DRAFT:     'draft',
  ACTIVE:    'active',
  SUSPENDED: 'suspended',
});

const INQUIRY_STATUS = Object.freeze({
  SENT:     'sent',
  ANSWERED: 'answered',
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
});

// ── Provider ─────────────────────────────────────────────────────────────

/**
 * Crée un provider. Statut initial toujours 'pending' — validation
 * identité (pas légalité), jamais actif par défaut.
 *
 * @param {object} params
 * @param {string} params.name
 * @param {string} params.phone
 * @param {string} params.marketId
 * @returns {Promise<object>}
 */
async function createProvider({ name, phone, marketId }, executor = db) {
  if (!name || !phone) {
    throw new Error('createProvider: name et phone sont requis');
  }
  if (!marketId) {
    throw new Error('createProvider: market_id est requis');
  }
  const { rows: marketRows } = await executor.query(
    'SELECT id FROM markets WHERE id = $1 AND is_active = true',
    [marketId]
  );
  if (!marketRows.length) {
    throw new Error(`createProvider: marché introuvable ou inactif (${marketId})`);
  }

  const { rows } = await executor.query(
    `INSERT INTO providers (name, phone, market_id, status)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, phone, market_id, status, created_at, updated_at`,
    [name, phone, marketId, PROVIDER_STATUS.PENDING]
  );
  return rows[0];
}

/**
 * Change le statut d'un provider. C'est le seul levier de sanction
 * disponible dans l'informel (visibilité, pas pénalité financière) —
 * réversible, immédiat, sans validation centrale (CHALLENGE_SERVICES_
 * TWO_TRACK §T2).
 *
 * @param {string} providerId
 * @param {'pending'|'active'|'suspended'} status
 * @param {object} [executor] exécuteur transactionnel optionnel (défaut : pool module)
 * @returns {Promise<object>}
 */
async function setProviderStatus(providerId, status, executor = db) {
  if (!Object.values(PROVIDER_STATUS).includes(status)) {
    throw new Error(`setProviderStatus: statut invalide (${status})`);
  }
  const { rows } = await executor.query(
    `UPDATE providers SET status = $2, updated_at = now()
     WHERE id = $1
     RETURNING id, name, phone, market_id, status, created_at, updated_at`,
    [providerId, status]
  );
  if (!rows.length) throw new Error(`setProviderStatus: provider introuvable (${providerId})`);
  return rows[0];
}

async function getProvider(providerId, executor = db) {
  const { rows } = await executor.query('SELECT * FROM providers WHERE id = $1', [providerId]);
  return rows[0] || null;
}

/**
 * Liste les providers d'un marché, les actifs/en attente d'abord.
 *
 * @param {string} marketId
 * @param {object} [executor] exécuteur transactionnel optionnel (défaut : pool module)
 * @returns {Promise<object[]>}
 */
async function listProviders(marketId, executor = db) {
  const { rows } = await executor.query(
    `SELECT id, name, phone, market_id, status, public_phone, public_whatsapp, created_at, updated_at
       FROM providers
      WHERE market_id = $1
      ORDER BY (status = 'suspended'), name`,
    [marketId]
  );
  return rows;
}

/**
 * Récupère un provider en garantissant qu'il appartient au marché indiqué.
 * Renvoie null (jamais une erreur distincte) si le provider existe mais sur
 * un autre marché — l'appelant traite ce cas comme "introuvable" (404), pour
 * ne jamais confirmer l'existence d'une ressource hors périmètre.
 *
 * @param {string} providerId
 * @param {string} marketId
 * @returns {Promise<object|null>}
 */
async function getOwnedProvider(providerId, marketId, executor = db) {
  const provider = await getProvider(providerId, executor);
  if (!provider || provider.market_id !== marketId) return null;
  return provider;
}

/**
 * Modifie les coordonnées d'un provider. Le marché n'est jamais réassignable
 * ici — un provider ne change pas de Market ID par une simple mise à jour.
 *
 * @param {string} providerId
 * @param {string} marketId
 * @param {object} patch
 * @param {string} [patch.name]
 * @param {string} [patch.phone]
 * @param {string|null} [patch.publicPhone]
 * @param {string|null} [patch.publicWhatsapp]
 * @param {object} [executor] exécuteur transactionnel optionnel (défaut : pool module)
 * @returns {Promise<object|null>} null si le provider n'existe pas sur ce marché
 */
async function updateProvider(providerId, marketId, patch = {}, executor = db) {
  const before = await getOwnedProvider(providerId, marketId, executor);
  if (!before) return null;

  const name = patch.name !== undefined ? String(patch.name || '').trim() : before.name;
  const phone = patch.phone !== undefined ? String(patch.phone || '').trim() : before.phone;
  if (!name || !phone) throw new Error('updateProvider: name et phone sont requis');
  const publicPhone = patch.publicPhone !== undefined ? (patch.publicPhone || null) : before.public_phone;
  const publicWhatsapp = patch.publicWhatsapp !== undefined ? (patch.publicWhatsapp || null) : before.public_whatsapp;

  const { rows } = await executor.query(
    `UPDATE providers
        SET name = $2, phone = $3, public_phone = $4, public_whatsapp = $5, updated_at = now()
      WHERE id = $1 AND market_id = $6
      RETURNING id, name, phone, market_id, status, public_phone, public_whatsapp, created_at, updated_at`,
    [providerId, name, phone, publicPhone, publicWhatsapp, marketId]
  );
  return { before, after: rows[0] };
}

// ── Service ──────────────────────────────────────────────────────────────

/**
 * Crée une proposition de service pour un provider. exposure toujours
 * DISABLED à la création — jamais exposée par défaut (même patron que
 * commercial_exposure sur les rails transport, DOCTRINE_TRANSPORT_RAILS.md).
 *
 * Refuse la création si le provider n'est pas 'active' — un service ne
 * peut pas exister avant que son provider ait été validé.
 *
 * @param {object} params
 * @param {string} params.providerId
 * @param {string} params.title
 * @param {string} [params.description]
 * @param {string} params.marketId
 * @param {string} [params.zone]
 * @returns {Promise<object>}
 */
async function createService({ providerId, title, description = null, marketId, zone = null }) {
  if (!providerId || !title) {
    throw new Error('createService: provider_id et title sont requis');
  }
  if (!marketId) {
    throw new Error('createService: market_id est requis');
  }

  const provider = await getProvider(providerId);
  if (!provider) throw new Error(`createService: provider introuvable (${providerId})`);
  if (provider.status !== PROVIDER_STATUS.ACTIVE) {
    throw new Error(`createService: provider non actif (statut=${provider.status})`);
  }

  const { rows: marketRows } = await db.query(
    'SELECT id FROM markets WHERE id = $1 AND is_active = true',
    [marketId]
  );
  if (!marketRows.length) {
    throw new Error(`createService: marché introuvable ou inactif (${marketId})`);
  }

  const { rows } = await db.query(
    `INSERT INTO services (provider_id, title, description, market_id, zone, status, commercial_exposure)
     VALUES ($1, $2, $3, $4, $5, $6, 'DISABLED')
     RETURNING id, provider_id, title, description, market_id, zone, status, commercial_exposure, created_at, updated_at`,
    [providerId, title, description, marketId, zone, SERVICE_STATUS.DRAFT]
  );
  return rows[0];
}

async function getService(serviceId, executor = db) {
  const { rows } = await executor.query(
    `SELECT s.*, p.name AS provider_name
       FROM services s
       JOIN providers p ON p.id = s.provider_id
      WHERE s.id = $1`,
    [serviceId]
  );
  return rows[0] || null;
}

/**
 * Liste les services d'un marché, exposés en premier.
 *
 * @param {string} marketId
 * @param {object} [executor]
 * @returns {Promise<object[]>}
 */
async function listServicesForMarket(marketId, executor = db) {
  const { rows } = await executor.query(
    `SELECT id, provider_id, title, description, market_id, zone, status, commercial_exposure, created_at, updated_at
       FROM services
      WHERE market_id = $1
      ORDER BY (commercial_exposure = 'DISABLED'), title`,
    [marketId]
  );
  return rows;
}

/**
 * Récupère un service en garantissant qu'il appartient au marché indiqué.
 * null (jamais une erreur) si le service existe sur un autre marché — pour
 * ne jamais confirmer l'existence d'une ressource hors périmètre.
 *
 * @param {string} serviceId
 * @param {string} marketId
 * @param {object} [executor]
 * @returns {Promise<object|null>}
 */
async function getOwnedService(serviceId, marketId, executor = db) {
  const service = await getService(serviceId, executor);
  if (!service || String(service.market_id) !== String(marketId)) return null;
  return service;
}

/**
 * Bascule l'exposition commerciale d'un service. N'active jamais le statut
 * lui-même (draft -> active reste un autre levier) : isServiceExposable()
 * continue d'exiger status=active + exposure=ENABLED + provider actif.
 *
 * @param {string} serviceId
 * @param {string} marketId
 * @param {'ENABLED'|'DISABLED'} exposure
 * @param {object} [executor]
 * @returns {Promise<object|null>} null si le service n'existe pas sur ce marché
 */
async function setServiceExposure(serviceId, marketId, exposure, executor = db) {
  if (!Object.values(EXPOSURE).includes(exposure)) {
    throw new Error(`setServiceExposure: exposition invalide (${exposure})`);
  }
  const before = await getOwnedService(serviceId, marketId, executor);
  if (!before) return null;
  if (before.commercial_exposure === exposure) return { before, after: before, changed: false };

  const { rows } = await executor.query(
    `UPDATE services SET commercial_exposure = $2, updated_at = now()
      WHERE id = $1 AND market_id = $3
      RETURNING id, provider_id, title, description, market_id, zone, status, commercial_exposure, created_at, updated_at`,
    [serviceId, exposure, marketId]
  );
  return { before, after: rows[0], changed: true };
}

/**
 * Un service n'est exposable (côté Discovery, Vague 2) que si TOUTES ces
 * conditions tiennent : le service lui-même est actif, son exposition est
 * activée, ET son provider est actif. Le statut provider gouverne toujours
 * l'exposition, jamais l'inverse — un provider suspendu masque
 * immédiatement tous ses services, sans avoir à les toucher un par un.
 *
 * @param {string} serviceId
 * @returns {Promise<boolean>}
 */
/**
 * Mêmes 3 conditions que isPhysicalOfferExposable — le statut provider
 * prime toujours, une suspension masque immédiatement tous ses services
 * sans avoir à les toucher un par un. Vague 2 D3 : exige et vérifie
 * marketId — jamais une confiance aveugle en l'appelant sur le marché.
 * Même patron que local-stock-service.js#isStockExposable (déjà
 * market-scopé par construction, via la clé composite de local_stock).
 *
 * @param {string} serviceId
 * @param {string} marketId
 * @returns {Promise<boolean>}
 */
async function isServiceExposable(serviceId, marketId) {
  if (!marketId) {
    throw new Error('isServiceExposable: market_id est requis — jamais une confiance aveugle en l\'appelant');
  }
  const { rows } = await db.query(
    `SELECT s.status AS service_status, s.commercial_exposure, s.market_id, p.status AS provider_status
       FROM services s
       JOIN providers p ON p.id = s.provider_id
      WHERE s.id = $1`,
    [serviceId]
  );
  if (!rows.length) return false;
  const r = rows[0];
  return r.service_status === SERVICE_STATUS.ACTIVE
    && r.commercial_exposure === 'ENABLED'
    && r.provider_status === PROVIDER_STATUS.ACTIVE
    && String(r.market_id) === String(marketId);
}

// ── PhysicalOffer ────────────────────────────────────────────────────────
// Table sœur de Service — même forme, même invariants, même patron
// d'exposition. Voir en-tête de fichier et RECHALLENGE_DOCTRINE_DISCOVERY_
// LOCALE_V2.md §D pour la justification du rattachement plutôt qu'une
// nouvelle feature ou une réutilisation brute de `services`.

/**
 * Crée une offre de produit physique tiers. exposure toujours DISABLED à
 * la création. Refuse si le provider n'est pas 'active' — même garde que
 * createService, un tiers non validé ne peut proposer ni un service ni un
 * produit physique.
 *
 * @param {object} params
 * @param {string} params.providerId
 * @param {string} params.title
 * @param {string} [params.description]
 * @param {string} params.marketId
 * @param {string} [params.zone]
 * @returns {Promise<object>}
 */
async function createPhysicalOffer({ providerId, title, description = null, marketId, zone = null, productId = null, skuId = null }, executor = db) {
  if (!providerId || !title) {
    throw new Error('createPhysicalOffer: provider_id et title sont requis');
  }
  if (!marketId) {
    throw new Error('createPhysicalOffer: market_id est requis');
  }

  const provider = await getProvider(providerId, executor);
  if (!provider) throw new Error(`createPhysicalOffer: provider introuvable (${providerId})`);
  if (provider.status !== PROVIDER_STATUS.ACTIVE) {
    throw new Error(`createPhysicalOffer: provider non actif (statut=${provider.status})`);
  }

  const { rows: marketRows } = await executor.query(
    'SELECT id FROM markets WHERE id = $1 AND is_active = true',
    [marketId]
  );
  if (!marketRows.length) {
    throw new Error(`createPhysicalOffer: marché introuvable ou inactif (${marketId})`);
  }

  const { rows } = await executor.query(
    `INSERT INTO physical_offers (provider_id, title, description, market_id, zone, status, commercial_exposure, product_id, sku_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'DISABLED', $7, $8)
     RETURNING id, provider_id, title, description, market_id, zone, status, commercial_exposure, product_id, sku_id, created_at, updated_at`,
    [providerId, title, description, marketId, zone, PHYSICAL_OFFER_STATUS.DRAFT, productId, skuId]
  );
  return rows[0];
}

async function getPhysicalOffer(physicalOfferId, executor = db) {
  const { rows } = await executor.query(
    `SELECT po.*, p.name AS provider_name
       FROM physical_offers po
       JOIN providers p ON p.id = po.provider_id
      WHERE po.id = $1`,
    [physicalOfferId]
  );
  return rows[0] || null;
}

/**
 * Liste les offres physiques d'un marché, exposées en premier.
 *
 * @param {string} marketId
 * @param {object} [executor]
 * @returns {Promise<object[]>}
 */
async function listPhysicalOffersForMarket(marketId, executor = db) {
  const { rows } = await executor.query(
    `SELECT id, provider_id, title, description, market_id, zone, status, commercial_exposure, product_id, sku_id, created_at, updated_at
       FROM physical_offers
      WHERE market_id = $1
      ORDER BY (commercial_exposure = 'DISABLED'), title`,
    [marketId]
  );
  return rows;
}

/**
 * Récupère une offre physique en garantissant qu'elle appartient au marché
 * indiqué. null (jamais une erreur) si l'offre existe sur un autre marché.
 *
 * @param {string} physicalOfferId
 * @param {string} marketId
 * @param {object} [executor]
 * @returns {Promise<object|null>}
 */
async function getOwnedPhysicalOffer(physicalOfferId, marketId, executor = db) {
  const offer = await getPhysicalOffer(physicalOfferId, executor);
  if (!offer || String(offer.market_id) !== String(marketId)) return null;
  return offer;
}

/**
 * Bascule l'exposition commerciale d'une offre physique. Même garde que
 * setServiceExposure : n'active jamais le statut lui-même.
 *
 * @param {string} physicalOfferId
 * @param {string} marketId
 * @param {'ENABLED'|'DISABLED'} exposure
 * @param {object} [executor]
 * @returns {Promise<object|null>} null si l'offre n'existe pas sur ce marché
 */
async function setPhysicalOfferExposure(physicalOfferId, marketId, exposure, executor = db) {
  if (!Object.values(EXPOSURE).includes(exposure)) {
    throw new Error(`setPhysicalOfferExposure: exposition invalide (${exposure})`);
  }
  const before = await getOwnedPhysicalOffer(physicalOfferId, marketId, executor);
  if (!before) return null;
  if (before.commercial_exposure === exposure) return { before, after: before, changed: false };

  const { rows } = await executor.query(
    `UPDATE physical_offers SET commercial_exposure = $2, updated_at = now()
      WHERE id = $1 AND market_id = $3
      RETURNING id, provider_id, title, description, market_id, zone, status, commercial_exposure, created_at, updated_at`,
    [physicalOfferId, exposure, marketId]
  );
  return { before, after: rows[0], changed: true };
}

/**
 * Mêmes 3 conditions simultanées que isServiceExposable — le statut
 * provider prime toujours, une suspension masque immédiatement l'offre
 * sans avoir à la toucher.
 *
 * @param {string} physicalOfferId
 * @returns {Promise<boolean>}
 */
/**
 * Mêmes 3 conditions simultanées que isServiceExposable — le statut
 * provider prime toujours, une suspension masque immédiatement l'offre
 * sans avoir à la toucher. Vague 2 D3 : exige et vérifie marketId — même
 * discipline que isServiceExposable, jamais une confiance aveugle en
 * l'appelant sur le marché.
 *
 * @param {string} physicalOfferId
 * @param {string} marketId
 * @returns {Promise<boolean>}
 */
async function isPhysicalOfferExposable(physicalOfferId, marketId) {
  if (!marketId) {
    throw new Error('isPhysicalOfferExposable: market_id est requis — jamais une confiance aveugle en l\'appelant');
  }
  const { rows } = await db.query(
    `SELECT o.status AS offer_status, o.commercial_exposure, o.market_id, p.status AS provider_status, p.name AS provider_name
       FROM physical_offers o
       JOIN providers p ON p.id = o.provider_id
      WHERE o.id = $1`,
    [physicalOfferId]
  );
  if (!rows.length) return false;
  const r = rows[0];
  if (String(r.provider_name || '').trim().toUpperCase().startsWith('[STAGING]') && process.env.KOMERCE_ENV !== 'staging') return false;
  return r.offer_status === PHYSICAL_OFFER_STATUS.ACTIVE
    && r.commercial_exposure === 'ENABLED'
    && r.provider_status === PROVIDER_STATUS.ACTIVE
    && String(r.market_id) === String(marketId);
}

// Structured informational options are owned by physical_offers, never by orders.
function normalizePhysicalOfferOptions(options) {
  if (!Array.isArray(options) || options.length > 30) throw new Error('Invalid offer options');
  const keys = new Set();
  return options.map(o => {
    if (!o || typeof o.key !== 'string' || !/^[A-Z0-9-]{1,64}$/.test(o.key) || keys.has(o.key) ||
        typeof o.label !== 'string' || !o.label.trim() || o.label.length > 100) throw new Error('Invalid offer option');
    keys.add(o.key);
    const result = { key: o.key, label: o.label.trim() };
    if (o.demo_price != null) {
      if (o.demo !== true || !Number.isSafeInteger(o.demo_price) || o.demo_price <= 0 || !/^[A-Z]{3}$/.test(o.currency || '')) throw new Error('Invalid demo price');
      result.demo_price = o.demo_price;
      result.currency = o.currency;
      result.demo = true;
    }
    return result;
  });
}

async function setPhysicalOfferOptions(physicalOfferId, marketId, options, executor = db) {
  const normalized = normalizePhysicalOfferOptions(options);
  const { rows } = await executor.query(
    'UPDATE physical_offers SET offer_options = $3::jsonb, updated_at = now() WHERE id = $1 AND market_id = $2 RETURNING id, offer_options',
    [physicalOfferId, marketId, JSON.stringify(normalized)]
  );
  return rows[0] || null;
}

function publicPhysicalOfferOptions(offer) {
  try {
    return normalizePhysicalOfferOptions(offer?.offer_options || []).filter(o => !o.demo || process.env.KOMERCE_ENV === 'staging');
  } catch (_) { return []; }
}

// ── Inquiry ──────────────────────────────────────────────────────────────

/**
 * Crée une demande. Jamais une réservation — aucune ressource n'est
 * engagée à cet instant (RECHALLENGE_MODELE_MINIMAL §6/§7). requestedWindow
 * est du texte libre ("demain matin"), jamais un créneau structuré.
 *
 * @param {object} params
 * @param {string} params.serviceId
 * @param {string} params.requesterPhone
 * @param {string} [params.requestedWindow]
 * @returns {Promise<object>}
 */
/**
 * Crée une demande. Jamais une réservation — aucune ressource n'est
 * engagée à cet instant (RECHALLENGE_MODELE_MINIMAL §6/§7). requestedWindow
 * est du texte libre ("demain matin", "pour le 14 septembre, plateau x2"),
 * jamais un créneau structuré.
 *
 * Porte sur EXACTEMENT une cible — serviceId XOR physicalOfferId, jamais
 * les deux, jamais aucune (contrainte DB inquiries_exactly_one_target,
 * doublée ici en validation applicative pour échouer tôt avec un message
 * clair plutôt que de laisser Postgres le faire à l'aveugle).
 *
 * @param {object} params
 * @param {string} [params.serviceId]
 * @param {string} [params.physicalOfferId]
 * @param {string} params.requesterPhone
 * @param {string} [params.requestedWindow]
 * @returns {Promise<object>}
 */
async function createInquiry({ serviceId = null, physicalOfferId = null, requesterPhone, requestedWindow = null }) {
  if (!requesterPhone) {
    throw new Error('createInquiry: requester_phone est requis');
  }
  const targetCount = [serviceId, physicalOfferId].filter(Boolean).length;
  if (targetCount !== 1) {
    throw new Error('createInquiry: exactement une cible requise (service_id XOR physical_offer_id)');
  }

  if (serviceId) {
    const service = await getService(serviceId);
    if (!service) throw new Error(`createInquiry: service introuvable (${serviceId})`);
  } else {
    const offer = await getPhysicalOffer(physicalOfferId);
    if (!offer) throw new Error(`createInquiry: offre physique introuvable (${physicalOfferId})`);
  }

  const { rows } = await db.query(
    `INSERT INTO inquiries (service_id, physical_offer_id, requester_phone, requested_window, status)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, service_id, physical_offer_id, requester_phone, requested_window, proposed_window,
               status, sent_at, answered_at, created_at, updated_at`,
    [serviceId, physicalOfferId, requesterPhone, requestedWindow, INQUIRY_STATUS.SENT]
  );
  return rows[0];
}

/**
 * Le provider répond — sans encore trancher. Peut porter une contre-
 * proposition (proposedWindow). Fixe answered_at, mesure clé du shadow
 * test (délai de confirmation, CHALLENGE_SERVICES_TWO_TRACK §9-bis).
 *
 * @param {string} inquiryId
 * @param {string} [proposedWindow]
 * @returns {Promise<object>}
 */
async function answerInquiry(inquiryId, proposedWindow = null) {
  const inquiry = await getInquiry(inquiryId);
  if (!inquiry) throw new Error(`answerInquiry: demande introuvable (${inquiryId})`);
  if (inquiry.status !== INQUIRY_STATUS.SENT) {
    throw new Error(`answerInquiry: statut invalide pour répondre (${inquiry.status})`);
  }

  const { rows } = await db.query(
    `UPDATE inquiries
        SET status = $2, proposed_window = $3, answered_at = now(), updated_at = now()
      WHERE id = $1
      RETURNING id, service_id, physical_offer_id, requester_phone, requested_window, proposed_window,
                status, sent_at, answered_at, created_at, updated_at`,
    [inquiryId, INQUIRY_STATUS.ANSWERED, proposedWindow]
  );
  return rows[0];
}

/**
 * Décision finale — accepted ou declined. Seule transition qui fait
 * réellement naître un engagement (le "booking" au sens de
 * RECHALLENGE_MODELE_MINIMAL §7 n'est jamais un objet séparé au shadow,
 * juste cet état).
 *
 * @param {string} inquiryId
 * @param {'accepted'|'declined'} decision
 * @returns {Promise<object>}
 */
async function decideInquiry(inquiryId, decision) {
  if (![INQUIRY_STATUS.ACCEPTED, INQUIRY_STATUS.DECLINED].includes(decision)) {
    throw new Error(`decideInquiry: décision invalide (${decision})`);
  }
  const inquiry = await getInquiry(inquiryId);
  if (!inquiry) throw new Error(`decideInquiry: demande introuvable (${inquiryId})`);
  if (inquiry.status !== INQUIRY_STATUS.ANSWERED) {
    throw new Error(`decideInquiry: statut invalide pour décider (${inquiry.status})`);
  }

  const { rows } = await db.query(
    `UPDATE inquiries SET status = $2, updated_at = now()
      WHERE id = $1
      RETURNING id, service_id, physical_offer_id, requester_phone, requested_window, proposed_window,
                status, sent_at, answered_at, created_at, updated_at`,
    [inquiryId, decision]
  );
  return rows[0];
}

async function getInquiry(inquiryId) {
  const { rows } = await db.query('SELECT * FROM inquiries WHERE id = $1', [inquiryId]);
  return rows[0] || null;
}

module.exports = {
  EXPOSURE,
  PROVIDER_STATUS,
  SERVICE_STATUS,
  PHYSICAL_OFFER_STATUS,
  INQUIRY_STATUS,
  createProvider,
  setProviderStatus,
  getProvider,
  listProviders,
  getOwnedProvider,
  updateProvider,
  createService,
  getService,
  listServicesForMarket,
  getOwnedService,
  setServiceExposure,
  isServiceExposable,
  createPhysicalOffer,
  getPhysicalOffer,
  listPhysicalOffersForMarket,
  getOwnedPhysicalOffer,
  setPhysicalOfferExposure,
  setPhysicalOfferOptions,
  normalizePhysicalOfferOptions,
  publicPhysicalOfferOptions,
  isPhysicalOfferExposable,
  createInquiry,
  answerInquiry,
  decideInquiry,
  getInquiry,
};
