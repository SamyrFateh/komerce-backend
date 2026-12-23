/**
 * @komerce-arch
 * @role          market-delegation-team-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   high
 * @inputs        authenticated user, explicit global dashboard authority, canonical market code, team payloads
 * @outputs       central read-only team matrix, market team read model and auditable team mutations
 * @depends       middleware/auth.js, middleware/require-dashboard-global-authority.js, services/market-delegation-team-service.js, services/market-scope-projector.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  market operator dashboard
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-delegation-team-service market_team_invitations, assignment_memberships, membership_capabilities, market_delegation_audit
 * @db-write-via:market-scope-projector operator_market_scopes
 * @db-txn        explicit
 * @doctrine      capabilities_authorize_team_actions, client_market_id_never_authority, legacy_scope_is_projection
 * @impact-areas  market, delegation, team, dashboard
 * @version       2026-10
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate, requireAdmin } = require('../middleware/auth');
const { requireDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');
const { projectAssignment } = require('../services/market-scope-projector');
const { resolveCanonicalMarketRead } = require('../services/market-delegation-read-authority');
const {
  resolveAuthorization,
  listTeam,
  listCentralTeamMatrix,
  grantableCapabilitiesForActor,
  inviteTeamMember,
  acceptInvitation,
  replaceTeamMemberCapabilities,
  revokeTeamMember,
  revokeInvitation,
  authorizeTeamOperation, recordTeamOperation, readTeamOperation,
} = require('../services/market-delegation-team-service');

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

function rejectMarketId(body) {
  if (body && (body.market_id != null || body.marketId != null)) {
    const error = new Error('market_id client interdit ; utilisez le code marché de la route.');
    error.code = 'MARKET_ID_FORBIDDEN';
    error.status = 400;
    throw error;
  }
}

async function authorization(client, req, capability) {
  return resolveAuthorization(client, {
    userId: req.user.id,
    marketCode: req.params.marketCode,
    requiredCapability: capability,
  });
}

// Legacy callers retain the existing contract. The prepared V43 path must bind
// the server-authorized mandate before any writer is called.
function teamOperationArgs(req,operation,targetId){
  return {marketCode:req.params.marketCode,actorUserId:req.user.id,expectedActor:req.headers['x-delegation-actor'],expectedAssignment:req.headers['x-delegation-assignment'],correlationId:req.headers['x-correlation-id'],operation,targetId};
}
async function preparedTeamWrite(client,req,authz,operation,targetId){
  if(req.headers['x-delegation-assignment']===undefined)return null;
  const {preparation:p}=await authorizeTeamOperation(client,{...teamOperationArgs(req,operation,targetId),forWrite:true});
  if(p.scope.assignment_id!==authz.assignment_id||p.scope.membership_id!==authz.membership_id){
    const error=new Error('Mandat ou acteur modifié.');error.code='TEAM_OPERATION_SCOPE_CHANGED';error.status=409;throw error;
  }
  return p;
}

router.get('/central/team-matrix', authenticate, requireAdmin, requireDashboardGlobalAuthority, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const matrix = await listCentralTeamMatrix(db);
    res.json(matrix);
  } catch (error) {
    next(error);
  }
});

router.get('/markets/:marketCode/team', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    if(req.headers['x-recovery-team-operation']!==undefined){
      const recovery=await withTransaction(client=>readTeamOperation(client,teamOperationArgs(req,req.headers['x-recovery-team-operation'],req.headers['x-recovery-team-target']??null)));
      res.set('Cache-Control','private, no-store');return res.json(recovery);
    }
    const result = await withTransaction(async (client) => {
      const authz = await resolveCanonicalMarketRead(resolveAuthorization, client, {
        userId: req.user.id, actorRole: req.user.role, marketCode: req.params.marketCode, primaryCapability: 'team.read',
      });
      const team = await listTeam(client, { assignmentId: authz.assignment_id });
      const grantable = authz.canonical_central_read ? [] : await grantableCapabilitiesForActor(client, {
        assignmentId: authz.assignment_id,
        actorUserId: req.user.id,
        actorIsCentral: false,
      });
      return { authz, team, grantable };
    });
    res.json({
      market: {
        code: result.authz.market_code,
        name: result.authz.market_name,
        currency: result.authz.currency,
      },
      assignment_id: result.authz.assignment_id,
      actor_membership_id: result.authz.membership_id,
      actor_capabilities: result.authz.capabilities,
      actor_grantable_capabilities: result.grantable,
      ...result.team,
    });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/markets/:marketCode/team/invitations', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const { email, capabilities = [] } = req.body || {};
    const result = await withTransaction(async (client) => {
      const authz = await authorization(client, req, 'team.invite');
      const prepared=await preparedTeamWrite(client,req,authz,'invite',null);
      const invited = await inviteTeamMember(client, {
        assignmentId: authz.assignment_id,
        actorUserId: req.user.id,
        actorMembershipId: authz.membership_id,
        email,
        capabilities,
        correlationId: correlationId(req),
      });
      if (invited.kind === 'membership') {
        await projectAssignment(client, authz.assignment_id);
      }
      await recordTeamOperation(client,prepared,{outcome:invited.kind,objectId:invited.kind==='membership'?invited.membership?.id:invited.invitation?.id});
      return invited;
    },req);

    if (result.kind === 'membership') {
      return res.status(201).json({
        success: true,
        kind: 'membership',
        membership: result.membership,
        user: result.user,
        capabilities: result.capabilities,
      });
    }

    return res.status(201).json({
      success: true,
      kind: 'invitation',
      invitation: result.invitation,
      invitation_token: result.token,
      acceptance_path: `/api/market-delegation/team/invitations/${encodeURIComponent(result.token)}/accept`,
    });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.post('/team/invitations/:token/accept', authenticate, async (req, res, next) => {
  try {
    rejectMarketId(req.body);
    const result = await withTransaction(async (client) => {
      const accepted = await acceptInvitation(client, {
        token: req.params.token,
        userId: req.user.id,
        correlationId: correlationId(req),
      });
      await projectAssignment(client, accepted.membership.assignment_id);
      return accepted;
    });
    res.json({ success: true, ...result });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.put('/markets/:marketCode/team/:membershipId/capabilities', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    rejectMarketId(req.body);
    const capabilities = Array.isArray(req.body?.capabilities) ? req.body.capabilities : null;
    if (!capabilities) {
      return res.status(400).json({ error: 'capabilities doit être un tableau.', code: 'TEAM_CAPABILITIES_REQUIRED' });
    }

    const result = await withTransaction(async (client) => {
      const authz = await authorization(client, req, 'team.grant');
      if (!authz.capabilities.includes('team.revoke')) {
        const error = new Error('La modification complète des capabilities exige team.grant et team.revoke.');
        error.code = 'MARKET_CAPABILITY_REQUIRED';
        error.status = 403;
        throw error;
      }
      const prepared=await preparedTeamWrite(client,req,authz,'capabilities',req.params.membershipId);
      const updated = await replaceTeamMemberCapabilities(client, {
        assignmentId: authz.assignment_id,
        membershipId: req.params.membershipId,
        actorUserId: req.user.id,
        capabilities,
        correlationId: correlationId(req),
      });
      await projectAssignment(client, authz.assignment_id);
      await recordTeamOperation(client,prepared,{outcome:'capabilities',objectId:updated.membership?.id});
      return updated;
    },req);
    res.json({ success: true, ...result });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.delete('/markets/:marketCode/team/:membershipId', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    const revoked = await withTransaction(async (client) => {
      const authz = await authorization(client, req, 'team.revoke');
      const prepared=await preparedTeamWrite(client,req,authz,'revoke_member',req.params.membershipId);
      const result = await revokeTeamMember(client, {
        assignmentId: authz.assignment_id,
        membershipId: req.params.membershipId,
        actorUserId: req.user.id,
        correlationId: correlationId(req),
      });
      await projectAssignment(client, authz.assignment_id);
      await recordTeamOperation(client,prepared,{outcome:'revoked_membership',objectId:result?.id});
      return result;
    },req);
    res.json({ success: true, revoked });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

router.delete('/markets/:marketCode/team/invitations/:invitationId', authenticate, async (req, res, next) => {
  try {
    if(req.headers?.['x-delegation-actor']!==undefined&&req.headers['x-delegation-actor']!==String(req.user.id))return res.status(403).json({code:'DELEGATION_ACTOR_CHANGED',error:'Acteur de gestion modifié.'});
    const revoked = await withTransaction(async (client) => {
      const authz = await authorization(client, req, 'team.revoke');
      const prepared=await preparedTeamWrite(client,req,authz,'revoke_invitation',req.params.invitationId);
      const result=await revokeInvitation(client, {
        assignmentId: authz.assignment_id,
        invitationId: req.params.invitationId,
        actorUserId: req.user.id,
        actorMembershipId: authz.membership_id,
        correlationId: correlationId(req),
      });
      await recordTeamOperation(client,prepared,{outcome:'revoked_invitation',objectId:result?.id});
      return result;
    },req);
    res.json({ success: true, revoked });
  } catch (error) {
    if (sendDelegationError(res, error)) return;
    next(error);
  }
});

module.exports = router;
