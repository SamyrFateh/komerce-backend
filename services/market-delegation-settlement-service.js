/**
 * @komerce-arch
 * @role          market-delegation-settlement-orchestration
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        authenticated market operator, market code, settlement action
 * @outputs       assignment-scoped settlement read/actions with delegation audit
 * @depends       services/market-delegation-team-service.js, services/market-delegation-service.js, services/market-settlement-service.js
 * @used-by       routes/market-delegation-settlement.js
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-settlement-service market_settlements, market_settlement_events, finance_operation_closures
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      capability_based_finance_actions, client_market_id_never_authority, monetary_snapshot_never_client_writable
 * @impact-areas  market, delegation, settlement, finance
 * @version       2026-09
 */
'use strict';

const { audit } = require('./market-delegation-service');
const { resolveAuthorization } = require('./market-delegation-team-service');
const settlement = require('./market-settlement-service');

function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') {
    throw new TypeError('market-delegation-settlement-service: executor.query requis');
  }
  return executor;
}

function translate(error) {
  if (error instanceof settlement.MarketSettlementError) return error;
  return error;
}

async function listSettlements(executor, { marketCode, actorUserId, actorRole = null }) {
  const db = requireExecutor(executor);
  const authz = await require('./market-delegation-read-authority').resolveCanonicalMarketRead(resolveAuthorization, db, {
    userId: actorUserId, actorRole, marketCode, primaryCapability: 'finance.read',
  });
  const settlements = await settlement.listForAssignment(db, {
    marketId: authz.market_id,
    assignmentId: authz.assignment_id,
  });
  return { authz, settlements };
}

async function readOperationProof(executor,{marketCode,actorUserId,action,operationKey}){
  const db=requireExecutor(executor);
  if(!['REQUESTED','RECEIVED'].includes(action))throw new settlement.MarketSettlementError('SETTLEMENT_PROOF_ACTION_FORBIDDEN','Action non déléguée.',403);
  const authz=await resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:action==='REQUESTED'?'finance.act':'settlement.receive'});
  // Delegated authority is strictly the current assignment; never disclose historical assignments.
  const proof=await settlement.readOperationProof(db,{marketId:authz.market_id,assignmentId:authz.assignment_id,actorUserId,action,operationKey});
  return {market:authz.market_code,actor_id:actorUserId,proof};
}

async function closeOperation(executor,{marketCode,actorUserId,action,operationKey,expectedContext,body}){
  const db=requireExecutor(executor);
  if(!['REQUESTED','RECEIVED'].includes(action))throw new settlement.MarketSettlementError('SETTLEMENT_PROOF_ACTION_FORBIDDEN','Action non déléguée.',403);
  const authz=await resolveAuthorization(db,{userId:actorUserId,marketCode,requiredCapability:action==='REQUESTED'?'finance.act':'settlement.receive'});
  const terminal=await settlement.closeOperation(db,{marketId:authz.market_id,assignmentId:authz.assignment_id,actorUserId,action,operationKey,expectedContext,body});
  return {market:authz.market_code,terminal};
}

async function requestSettlement(executor, { marketCode, actorUserId, settlementId, correlationId = null, idempotencyKey = null, expectedContext = null }) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, {
    userId: actorUserId,
    marketCode,
    requiredCapability: 'finance.act',
  });
  let result;
  try {
    result = await settlement.requestSettlement(db, {
      settlementId,
      marketId: authz.market_id,
      assignmentId: authz.assignment_id,
      actorUserId,
      correlationId,
      idempotencyKey,
      expectedContext,
    });
  } catch (error) {
    throw translate(error);
  }
  if (result.replayed) return result.after; // preuve déjà journalisée dans la transaction originale
  await audit(db, {
    actorUserId,
    assignmentId: authz.assignment_id,
    membershipId: authz.membership_id,
    capability: 'finance.act',
    action: 'SETTLEMENT_REQUESTED',
    before: result.before,
    after: result.after,
    correlationId,
  });
  return result.after;
}

async function confirmSettlementReceived(executor, {
  marketCode,
  actorUserId,
  settlementId,
  receiptNote = null,
  correlationId = null,
  idempotencyKey = null,
  expectedContext = null,
}) {
  const db = requireExecutor(executor);
  const authz = await resolveAuthorization(db, {
    userId: actorUserId,
    marketCode,
    requiredCapability: 'settlement.receive',
  });
  let result;
  try {
    result = await settlement.confirmReceived(db, {
      settlementId,
      marketId: authz.market_id,
      assignmentId: authz.assignment_id,
      actorUserId,
      receiptNote,
      correlationId,
      idempotencyKey,
      expectedContext,
    });
  } catch (error) {
    throw translate(error);
  }
  if (result.replayed) return result.after; // preuve déjà journalisée dans la transaction originale
  await audit(db, {
    actorUserId,
    assignmentId: authz.assignment_id,
    membershipId: authz.membership_id,
    capability: 'settlement.receive',
    action: 'SETTLEMENT_RECEIVED',
    before: result.before,
    after: result.after,
    correlationId,
  });
  return result.after;
}

module.exports = {
  listSettlements,
  readOperationProof,
  closeOperation,
  requestSettlement,
  confirmSettlementReceived,
};
