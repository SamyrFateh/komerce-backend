/**
 * @komerce-arch
 * @role          market-delegation-network-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated user, canonical market code, relais payloads
 * @outputs       relais read model and auditable network mutations
 * @depends       middleware/auth.js, services/market-delegation-network-service.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  market operator dashboard
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-delegation-network-service relais, users, assignment_memberships, membership_capabilities, credential_action_tokens
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        explicit
 * @doctrine      capabilities_authorize_network_actions, client_market_id_never_authority, suspend_not_delete
 * @impact-areas  market, delegation, logistics, network
 * @version       2026-09
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const { sendCredentialLink } = require('../services/credential-invitation-email');
const { islandOptionsFor } = require('../services/relais-mutation-service');
const { authenticate } = require('../middleware/auth');
const {requestArgs,executeNetworkOperation,readNetworkOperation}=require('../services/market-delegation-network-operation-service');
const {
  resolveAuthorization,
  authorizeNetwork,
  listRelais,
  createRelais,
  updateRelais,
  setRelaisActive,
  listRelaisAgents,
  assignAgentToRelais,
  inviteRelayAgent,
  canInviteRelayAgent,
  readRelayInvitationRecovery,
} = require('../services/market-delegation-network-service');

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

router.get('/markets/:marketCode/network/relais', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    if(req.headers['x-recovery-network-operation']!==undefined){
      const op=req.headers['x-recovery-network-operation'];
      if(typeof op!=='string'||!op.startsWith('relay_'))return res.status(400).json({code:'NETWORK_OPERATION_PREPARATION',error:'Type de reprise invalide.'});
      const recovery=await withTransaction(client=>readNetworkOperation(client,requestArgs(req,op,req.headers['x-recovery-network-target']??null,req.headers['x-recovery-network-agent']??null)));
      res.set('Cache-Control','private, no-store');return res.json(recovery);
    }
    if(req.headers?.['x-recovery-relay']!==undefined){
      const recovery=await withTransaction(client=>readRelayInvitationRecovery(client,{marketCode:req.params.marketCode,relaisId:req.headers['x-recovery-relay'],actorUserId:req.user.id,actorRole:req.user.role,expectedActor:req.headers['x-delegation-actor'],expectedAssignment:req.headers['x-delegation-assignment'],correlationId:req.headers['x-correlation-id']}));
      res.set('Cache-Control','private, no-store');
      return res.json(recovery);
    }
    const result = await withTransaction(async (client) => {
      const authz = await authorizeNetwork(client, {
        actorUserId: req.user.id,
        actorRole: req.user.role,
        marketCode: req.params.marketCode,
        capability: 'network.read',
      });
      const relais = await listRelais(client, { marketId: authz.market_id });
      const canInvite=req.headers?.['x-delegation-actor']!==undefined&&await canInviteRelayAgent(client,{marketCode:req.params.marketCode,actorUserId:req.user.id,actorRole:req.user.role});
      return { authz, relais, canInvite };
    });
    res.json({
      market: { code: result.authz.market_code, name: result.authz.market_name, currency: result.authz.currency },
      assignment_id: result.authz.assignment_id,
      actor_capabilities: result.authz.capabilities,
      ...(req.headers?.['x-delegation-actor']!==undefined?{can_invite_agent:result.canInvite}:{}),
      // Valeurs d'île admises par le routage ; vide hors marché insulaire (alors island_code est sans objet).
      island_options: islandOptionsFor(result.authz.market_code),
      relais: result.relais,
    });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/relais', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const body = req.body || {};
    const relais = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'relay_create',null),()=>createRelais(client, {
      marketCode: req.params.marketCode,
      actorUserId: req.user.id,
      correlationId: correlationId(req),
      name: body.name,
      agentName: body.agent_name,
      phone: body.phone,
      address: body.address,
      zone: body.zone,
      hours: body.hours,
      island: body.island,
      islandCode: body.island_code,
      latitude: body.latitude,
      longitude: body.longitude,
      photoUrl: body.photo_url,
    })),req);
    res.status(201).json({ success: true, relais });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.put('/markets/:marketCode/network/relais/:relaisId', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const body = req.body || {};
    const relais = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'relay_update',req.params.relaisId),()=>updateRelais(client, {
      marketCode: req.params.marketCode,
      relaisId: req.params.relaisId,
      actorUserId: req.user.id,
      correlationId: correlationId(req),
      patch: {
        name: body.name,
        agentName: body.agent_name,
        phone: body.phone,
        address: body.address,
        zone: body.zone,
        hours: body.hours,
        island: body.island,
        islandCode: body.island_code,
        latitude: body.latitude,
        longitude: body.longitude,
        photoUrl: body.photo_url,
      },
    })),req);
    res.json({ success: true, relais });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.get('/markets/:marketCode/network/relais-agents', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    const agents = await withTransaction(client => listRelaisAgents(client, {
      marketCode: req.params.marketCode, actorUserId: req.user.id, actorRole: req.user.role,
    }));
    res.json({ agents });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/relais/:relaisId/agents', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const result = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'relay_assign',req.params.relaisId,(req.body||{}).user_id),()=>assignAgentToRelais(client, {
      marketCode: req.params.marketCode,
      relaisId: req.params.relaisId,
      userId: (req.body || {}).user_id,
      actorUserId: req.user.id,
      actorRole: req.user.role,
      correlationId: correlationId(req),
    })),req);
    res.json({ success: true, ...result });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/relais/:relaisId/suspend', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    const relais = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'relay_suspend',req.params.relaisId),()=>setRelaisActive(client, {
      marketCode: req.params.marketCode,
      relaisId: req.params.relaisId,
      actorUserId: req.user.id,
      active: false,
      correlationId: correlationId(req),
    })),req);
    res.json({ success: true, relais });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/relais/:relaisId/activate', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    const relais = await withTransaction(client => executeNetworkOperation(client,requestArgs(req,'relay_activate',req.params.relaisId),()=>setRelaisActive(client, {
      marketCode: req.params.marketCode,
      relaisId: req.params.relaisId,
      actorUserId: req.user.id,
      active: true,
      correlationId: correlationId(req),
    })),req);
    res.json({ success: true, relais });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/network/relais/:relaisId/agents/invite', authenticate, async (req, res, next) => {
  try {
    const result=await withTransaction(client=>inviteRelayAgent(client,{
      marketCode:req.params.marketCode,relaisId:req.params.relaisId,actorUserId:req.user.id,actorRole:req.user.role,
      expectedActor:req.headers['x-delegation-actor'],expectedAssignment:req.headers['x-delegation-assignment'],
      correlationId:req.headers['x-correlation-id'],body:req.body,
    }),req);
    // No repeat email on a replay, and never expose the activation token.
    let invitationSent=null;
    if(!result.replayed){
      try{invitationSent=!!(await sendCredentialLink({email:result.email,token:result.token,purpose:'account_activation'})).sent;}catch{invitationSent=false;}
    }
    res.set('Cache-Control','private, no-store');
    res.status(result.replayed?200:201).json({success:true,...result.fact,replayed:result.replayed,invitation_sent:invitationSent});
  }catch(error){
    if(error.code==='23505')return res.status(409).json({code:'RELAY_INVITE_DUPLICATE',error:'Identité ou référence déjà existante.'});
    if(!sendDelegationError(res,error))next(error);
  }
});

module.exports = router;
