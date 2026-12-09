/** @komerce-arch-lite
 * @role sourcing-qualified-continuity-read
 * @domain sourcing
 * @layer service
 * @owner backend-core
 * @purpose Lecture et évaluation de la dernière preuve et approbation fournisseur.
 * @db-read supplier_offer_continuity_policies, supplier_offer_continuity_approvals, sourcing_observations, sourcing_captures, sourcing_resolution_bindings, suppliers
 * @db-write none
 * @impact-areas sourcing, purchasing
 */
'use strict';
const {evaluateOfferContinuity}=require('./sourcing-offer-continuity');
const {identitiesMatch}=require('./suppliers/supplier-order-identity');
const stop=reason=>({state:'SUSPENDED',sellable:false,alert:true,reason});
function evaluateApprovedContinuity({row,group,supplierId,canonicalUnitId,now}){
 if(!row)return stop('MANUAL_OFFER_APPROVAL_REQUIRED');
 if(row.supplier_id!==supplierId||row.canonical_unit_id!==canonicalUnitId||row.supplier_active!==true||row.supplier_deleted_at!=null||row.supplier_system_key==='central_hub')return stop('MANUAL_OFFER_APPROVAL_SCOPE_INVALID');
 if(row.approval_bound!==true||row.approved_grain!=='unit'||!['complete','partial'].includes(row.approved_capture_status))return stop('MANUAL_OFFER_APPROVAL_EVIDENCE_INVALID');
 const approved=row.approved_normalized||{};
 if(approved.supplier_unit_ref!==group.supplier_unit_ref||!identitiesMatch(approved.supplier_order_identity,group.identity)||approved.supplier_order_identity?.payload?.supplier_id!==supplierId)return stop('MANUAL_OFFER_APPROVAL_IDENTITY_INVALID');
 if(approved.purchase_price!==Number(group.supplier_unit_price)||approved.currency!==group.supplier_currency)return stop('MANUAL_OFFER_APPROVAL_PRICE_MISMATCH');
 const approvedAt=Date.parse(row.approved_at),observedAt=Date.parse(row.approved_observed_at),clock=Date.parse(now);
 if(!Number.isFinite(approvedAt)||!Number.isFinite(observedAt)||!Number.isFinite(clock)||observedAt>approvedAt||approvedAt>clock)return stop('MANUAL_OFFER_APPROVAL_TIME_INVALID');
 if(!['complete','partial'].includes(row.latest_capture_status))return stop('MANUAL_OFFER_OBSERVATION_UNVERIFIED');
 return evaluateOfferContinuity({now,quantity:group.quantity,
   policy:{max_age_ms:Number(row.max_age_ms),renew_before_ms:row.renew_before_ms==null?NaN:Number(row.renew_before_ms)},
   approved:{...approved,source_id:row.approved_source_id,principal_ref:row.approved_principal_ref},
   observation:{observation_id:row.latest_observation_id,source_id:row.latest_source_id,principal_ref:row.latest_principal_ref,observed_at:row.latest_observed_at,normalized:row.latest_normalized}
 });
}
async function readQualifiedContinuity({query,group,supplierId,canonicalUnitId,now=new Date().toISOString()}){
 if(!canonicalUnitId)return stop('MANUAL_OFFER_CANONICAL_UNIT_REQUIRED');
 const {rows:[row]}=await query(`
 SELECT a.supplier_id,a.canonical_unit_id,a.approved_at,p.max_age_ms,p.renew_before_ms,
        s.is_active AS supplier_active,s.deleted_at AS supplier_deleted_at,s.system_key AS supplier_system_key,
        ao.normalized AS approved_normalized,ao.grain::text AS approved_grain,
        ao.observed_at AS approved_observed_at,ao.principal_ref AS approved_principal_ref,
        ac.source_id AS approved_source_id,ac.status AS approved_capture_status,
        EXISTS(SELECT 1 FROM sourcing_resolution_bindings ab WHERE ab.observation_id=ao.observation_id AND ab.canonical_entity_id=a.canonical_unit_id AND ab.ended_at IS NULL) AS approval_bound,
        lo.observation_id AS latest_observation_id,lo.normalized AS latest_normalized,
        lo.observed_at AS latest_observed_at,lo.principal_ref AS latest_principal_ref,
        lo.source_id AS latest_source_id,lo.capture_status AS latest_capture_status
 FROM supplier_offer_continuity_approvals a
 JOIN suppliers s ON s.id=a.supplier_id
 LEFT JOIN supplier_offer_continuity_policies p ON p.supplier_id=a.supplier_id
 JOIN sourcing_observations ao ON ao.observation_id=a.observation_id
 JOIN sourcing_captures ac ON ac.capture_id=ao.capture_id
 LEFT JOIN LATERAL (
   SELECT o.observation_id,o.normalized,o.observed_at,o.principal_ref,c.source_id,c.status AS capture_status
   FROM sourcing_resolution_bindings rb
   JOIN sourcing_observations o ON o.observation_id=rb.observation_id
   JOIN sourcing_captures c ON c.capture_id=o.capture_id
   WHERE rb.canonical_entity_id=a.canonical_unit_id AND rb.ended_at IS NULL AND o.grain::text='unit'
   ORDER BY o.observed_at DESC,o.observation_id DESC LIMIT 1
 ) lo ON TRUE
 WHERE a.product_sku_id=$1 AND a.supplier_id=$2
 ORDER BY a.approved_at DESC,a.id DESC LIMIT 1`,[group.product_sku_id,supplierId]);
 return evaluateApprovedContinuity({row,group,supplierId,canonicalUnitId,now});
}
module.exports={evaluateApprovedContinuity,readQualifiedContinuity};
