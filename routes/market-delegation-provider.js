/**
 * @komerce-arch
 * @role          market-delegation-provider-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated user, canonical market code, provider payloads
 * @outputs       provider read model and auditable provider mutations
 * @depends       middleware/auth.js, services/market-delegation-provider-service.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  market operator dashboard
 * @db-read       none
 * @db-write      none
 * @db-write-via:providers-service providers
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        explicit
 * @doctrine      capabilities_authorize_provider_actions, client_market_id_never_authority, suspend_not_delete
 * @impact-areas  market, delegation, providers-services
 * @version       2026-09
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const {requestArgs,executeNetworkOperation,readNetworkOperation}=require('../services/market-delegation-network-operation-service');
const { resolveCanonicalMarketRead } = require('../services/market-delegation-read-authority');
const {
  resolveAuthorization,
  listProviders,
  createProvider,
  updateProvider,
  setProviderStatus,
} = require('../services/market-delegation-provider-service');

function correlationId(req) {
  const raw = req.headers['x-correlation-id'];
  return raw ? String(raw).slice(0, 200) : null;
}

const {guardPreparedWrite}=require('../services/management-preparation-fence');
async function withTransaction(work,preparedRequest) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    if(preparedRequest)await guardPreparedWrite(client,preparedRequest);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* preserve original */ }
    throw error;
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

function sendDelegationError(res, error) {
  if (!error || !error.code || !error.status) return false;
  res.status(error.status).json({ error: error.message, code: error.code });
  return true;
}

function providerInputError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  error.status = 400;
  return error;
}

function requiredProviderText(value, field) {
  const text = String(value == null ? '' : value).trim();
  if (!text) throw providerInputError('NETWORK_PROVIDER_FIELD_REQUIRED', `${field} est requis.`);
  return text;
}

function optionalRequiredProviderText(body, field) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, field)) return undefined;
  return requiredProviderText(body[field], field);
}

// market_id/marketId ne sont jamais une preuve d'autorité côté client — le
// marché vient exclusivement du :marketCode de la route, résolu serveur.
function rejectMarketId(body) {
  if (body && (body.market_id != null || body.marketId != null)) {
    const error = new Error('market_id client interdit ; utilisez le code marché de la route.');
    error.code = 'MARKET_ID_FORBIDDEN';
    error.status = 400;
    throw error;
  }
}

router.get('/markets/:marketCode/network/providers', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    if(req.headers['x-recovery-network-operation']!==undefined){
      const op=req.headers['x-recovery-network-operation'];
      if(typeof op!=='string'||!op.startsWith('provider_'))return res.status(400).json({code:'NETWORK_OPERATION_PREPARATION',error:'Type de reprise invalide.'});
      const recovery=await withTransaction(client=>readNetworkOperation(client,requestArgs(req,op,req.headers['x-recovery-network-target']??null,req.headers['x-recovery-network-agent']??null)));
      res.set('Cache-Control','private, no-store');return res.json(recovery);
    }
    const result = await withTransaction(async (client) => {
      const authz = await resolveCanonicalMarketRead(resolveAuthorization, client, {
        userId: req.user.id, actorRole: req.user.role, marketCode: req.params.marketCode,
        primaryCapability: 'network.read', fallbackCapability: 'provider.manage',
      });
      const providers = await listProviders(client, { marketId: authz.market_id });
      return { authz, providers };
    });
    res.json({
      market: { code: result.authz.market_code, name: result.authz.market_name, currency: result.authz.currency },
      assignment_id: result.authz.assignment_id,
      actor_capabilities: result.authz.capabilities,
      providers: result.providers,
    });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/providers', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const body = req.body || {};
    const provider = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'provider_create',null),()=>createProvider(client, {
      marketCode: req.params.marketCode,
      actorUserId: req.user.id,
      correlationId: correlationId(req),
      name: requiredProviderText(body.name, 'name'),
      phone: requiredProviderText(body.phone, 'phone'),
    })),req);
    res.status(201).json({ success: true, provider });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.put('/markets/:marketCode/network/providers/:providerId', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const body = req.body || {};
    const provider = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'provider_update',req.params.providerId),()=>updateProvider(client, {
      marketCode: req.params.marketCode,
      providerId: req.params.providerId,
      actorUserId: req.user.id,
      correlationId: correlationId(req),
      patch: {
        name: optionalRequiredProviderText(body, 'name'),
        phone: optionalRequiredProviderText(body, 'phone'),
        publicPhone: body.public_phone,
        publicWhatsapp: body.public_whatsapp,
      },
    })),req);
    res.json({ success: true, provider });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/providers/:providerId/suspend', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const provider = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'provider_suspend',req.params.providerId),()=>setProviderStatus(client, {
      marketCode: req.params.marketCode,
      providerId: req.params.providerId,
      actorUserId: req.user.id,
      status: 'suspended',
      correlationId: correlationId(req),
    })),req);
    res.json({ success: true, provider });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/providers/:providerId/activate', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const provider = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'provider_activate',req.params.providerId),()=>setProviderStatus(client, {
      marketCode: req.params.marketCode,
      providerId: req.params.providerId,
      actorUserId: req.user.id,
      status: 'active',
      correlationId: correlationId(req),
    })),req);
    res.json({ success: true, provider });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

module.exports = router;
