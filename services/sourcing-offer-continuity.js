/** @komerce-arch-lite
 * @role sourcing-offer-continuity
 * @domain sourcing
 * @layer service
 * @owner backend-core
 * @purpose Décision pure de continuité selon observation, politique et approbation.
 * @db-read none
 * @db-write none
 * @impact-areas sourcing, catalog
 */
'use strict';
const {normalizeIdentity,identitiesMatch}=require('./suppliers/supplier-order-identity');
const STATE=Object.freeze({VALID:'VALID',RENEW:'RENEW',SUSPENDED:'SUSPENDED'});
const time=v=>v instanceof Date?v.getTime():typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(v)?Date.parse(v):NaN;
const text=v=>typeof v==='string'&&v.trim().length>0;
function evaluateOfferContinuity({observation,policy,approved,now,quantity=1}={}) {
  const stop=reason=>({state:STATE.SUSPENDED,reason,sellable:false,alert:true});
  const t=time(now), observed=time(observation?.observed_at);
  if(!Number.isFinite(t))return stop('CLOCK_INVALID');
  if(!Number.isSafeInteger(policy?.max_age_ms)||policy.max_age_ms<=0||!Number.isSafeInteger(policy?.renew_before_ms)||policy.renew_before_ms<0||policy.renew_before_ms>=policy.max_age_ms)return stop('POLICY_MISSING_OR_INVALID');
  if(!text(observation?.observation_id)||!text(observation?.source_id)||!text(observation?.principal_ref)||!Number.isFinite(observed)||observed>t)return stop('OBSERVATION_UNVERIFIED');
  if(!approved||!text(approved.source_id)||!text(approved.principal_ref)||observation.source_id!==approved.source_id||observation.principal_ref!==approved.principal_ref)return stop('SOURCE_SCOPE_UNPROVEN');
  const u=observation.normalized||{};
  if(!text(u.supplier_unit_ref)||u.supplier_unit_ref!==approved.supplier_unit_ref)return stop('UNIT_REF_MISMATCH');
  try {if(!identitiesMatch(normalizeIdentity(u.supplier_order_identity,u.supplier_unit_ref),normalizeIdentity(approved.supplier_order_identity,approved.supplier_unit_ref)))return stop('IDENTITY_CHANGED');}catch{return stop('IDENTITY_UNVERIFIED');}
  if(u.is_active===false||['removed','deleted','inactive','unavailable','out_of_stock'].includes(String(u.availability||'').toLowerCase()))return stop('UNIT_UNAVAILABLE');
  if(!Number.isSafeInteger(quantity)||quantity<=0)return stop('QUANTITY_INVALID');
  if(!Number.isSafeInteger(u.stock_available)||u.stock_available<0)return stop('AVAILABILITY_UNKNOWN');
  if(u.stock_available<quantity)return stop('INSUFFICIENT_AVAILABILITY');
  if(typeof u.purchase_price!=='number'||!Number.isFinite(u.purchase_price)||u.purchase_price<=0||!text(u.currency)||!['AED','EUR','USD','KMF','PLN','XAF'].includes(u.currency))return stop('MONEY_UNKNOWN');
  if(typeof approved.purchase_price!=='number'||approved.purchase_price<=0||approved.purchase_price!==u.purchase_price||approved.currency!==u.currency)return stop('PRICE_REVIEW_REQUIRED');
  const expiry=observed+policy.max_age_ms;
  if(!Number.isFinite(expiry)||expiry>8640000000000000||t>=expiry)return stop('OBSERVATION_EXPIRED');
  const renew=t>=expiry-policy.renew_before_ms;
  return {state:renew?STATE.RENEW:STATE.VALID,reason:renew?'RENEW_BEFORE_EXPIRY':null,sellable:true,alert:renew,expires_at:new Date(expiry).toISOString(),observation_id:observation.observation_id};
}
module.exports={STATE,evaluateOfferContinuity};
