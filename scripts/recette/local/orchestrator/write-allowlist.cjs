/** @komerce-arch-lite
 * @role local-recipe-write-allowlist
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Per step / market / actor / object write allow-list with before/after table deltas; pure functions, no I/O. No global whitelist.
 * @impact-areas recette, safety
 */
'use strict';
const ONE=[1,1],OPT=[0,1],NONE=[0,0];
const MARKETS=['KM','CM','CG'],ALL=['GROUPE',...MARKETS];
const ADMIN=['admin'],OPERATOR=['market_operator'];
const REF_P16=/^(?:P16[_ ]|RECETTE-FICTIF-)/;
// kind -> {actors, perims, object (regex on the business reference), tables:{name:{insert:[min,max],update:bool}}, audit:bool}
const R=(actors,perims,object,tables,audit=true)=>({actors,perims,object,tables,audit});
const RULES=Object.freeze({
 CENTER:R(ADMIN,ALL,REF_P16,{economic_cost_centers:{insert:ONE}}),
 FAMILY:R(ADMIN,ALL,REF_P16,{economic_cost_families:{insert:ONE}}),
 RESOURCE:R(ADMIN,ALL,REF_P16,{economic_cost_resources:{insert:ONE}}),
 POST:R(ADMIN,ALL,REF_P16,{economic_cost_posts:{insert:ONE},charges:{insert:ONE}}),
 RESPONSIBLE:R(ADMIN,ALL,REF_P16,{economic_cost_centers:{update:true}}),
 BUDGET_V1:R(ADMIN,ALL,REF_P16,{economic_cost_budget_revisions:{insert:ONE}}),
 BUDGET_V2:R(ADMIN,ALL,REF_P16,{economic_cost_budget_revisions:{insert:ONE}}),
 COMMIT_OPEN:R(ADMIN,ALL,REF_P16,{economic_cost_commitments:{insert:ONE}}),
 COMMIT_RELEASE:R(ADMIN,ALL,REF_P16,{economic_cost_commitment_movements:{insert:ONE},economic_cost_commitments:{update:true}}),
 COMMIT_CONSUME:R(ADMIN,ALL,REF_P16,{economic_cost_commitment_movements:{insert:ONE},economic_cost_commitments:{update:true},economic_structure_cost_events:{insert:OPT},charges:{update:true}}),
 ACTUAL:R(ADMIN,ALL,REF_P16,{economic_structure_cost_events:{insert:ONE},charges:{update:true}}),
 RELAIS_CREATE:R(OPERATOR,MARKETS,REF_P16,{relais:{insert:ONE}}),
 RELAIS_SUSPEND:R(OPERATOR,MARKETS,REF_P16,{relais:{update:true}}),
 RELAIS_ACTIVATE:R(OPERATOR,MARKETS,REF_P16,{relais:{update:true}}),
 PROVIDER_CREATE:R(OPERATOR,MARKETS,REF_P16,{providers:{insert:ONE}}),
 PROVIDER_ACTIVATE_INITIAL:R(OPERATOR,MARKETS,REF_P16,{providers:{update:true}}),
 PROVIDER_SUSPEND:R(OPERATOR,MARKETS,REF_P16,{providers:{update:true}}),
 PROVIDER_ACTIVATE:R(OPERATOR,MARKETS,REF_P16,{providers:{update:true}}),
 // Affectation des centres ECO : KM pilote par defaut ; CM/CG seulement sur autorisation explicite du lanceur (garde dans Lots, pas ici).
 ECO_CENTER_OWNER:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_ECO_OWNER_(PUR|LOG|MKT|SAL|SAV|STR)$/,{economic_cost_centers:{update:true}}),
 LOC_RECEIPT:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_RECEIPT(_R\d+)?$/,{local_stock:{insert:OPT,update:true}}),
 LOC_PHYSICAL_OFFER:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_PHYSICAL_OFFER(_R\d+)?$/,{physical_offers:{insert:ONE}}),
 LOC_PRICE:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_PRICE(_R\d+)?$/,{product_market_price_drafts:{insert:OPT,update:true},product_market_price_draft_events:{insert:ONE}}),
 LOC_APPROVE:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_APPROVE(_R\d+)?$/,{product_market_price_drafts:{update:true},product_market_price_draft_events:{insert:[1,2]}}),
 LOC_LOT:R([...ADMIN,...OPERATOR],MARKETS,/^P16_(KM|CM|CG)_LOC_LOT(_R\d+)?$/,{local_stock_economic_lots:{insert:OPT},local_stock_economic_lot_lines:{insert:OPT}}),
 LOC_PUBLISH:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_PUBLISH(_R\d+)?$/,{local_stock:{update:true}}),
 LOC_SUSPEND:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_SUSPEND(_R\d+)?$/,{local_stock:{update:true}}),
 LOC_REACTIVATE:R(OPERATOR,MARKETS,/^P16_(KM|CM|CG)_LOC_REACTIVATE(_R\d+)?$/,{local_stock:{update:true}}),
 // P16 KM native substeps only. No global authorizations or observedTables.
 LOC_BUY:R(['client'],['KM'],/^P16_KM_LOC_BUY$/,{orders:{insert:ONE},order_items:{insert:ONE},order_reference_units:{insert:ONE},order_checkout_idempotency:{insert:ONE},order_cost_entry_events:{insert:ONE},order_item_cost_imputations:{insert:ONE},order_delivery_waves:{insert:OPT,update:true},order_reference_v2_cursors:{insert:OPT,update:true},recipients:{insert:OPT},local_stock_allocations:{insert:ONE},client_notifications:{insert:[0,3]},transaction_documents:{insert:[0,3]},order_events:{insert:[0,3]},order_status_history:{insert:[0,3]}}),
 LOC_CASH:R(['agent_relais'],['KM'],/^P16_KM_LOC_CASH$/,{hub_task_lease_events:{insert:[2,8]},pickup_reveal_codes:{insert:ONE},orders:{update:true},order_items:{update:true},cash_collections:{insert:ONE},invoices:{insert:ONE},cash_confirmation_controls:{insert:OPT,update:true},local_stock_allocations:{update:true},local_stock:{update:true},payment_transactions:{insert:OPT},payments:{insert:OPT},client_notifications:{insert:[0,3]},transaction_documents:{insert:[0,3]},order_events:{insert:[0,3]},order_status_history:{insert:[0,3]}}),
 LOC_DELIVER:R(['agent_relais'],['KM'],/^P16_KM_LOC_DELIVER$/,{orders:{update:true},order_items:{update:true},order_reference_unit_receipts:{insert:ONE},local_stock_economic_lot_lines:{insert:OPT,update:true},scans:{insert:ONE},parcels:{insert:ONE},parcel_items:{insert:ONE},parcel_events:{insert:[1,2]},client_notifications:{insert:[0,3]},order_events:{insert:[0,3]},order_status_history:{insert:[0,3]}}),
 LOC_CREDENTIAL:R(['client'],['KM'],/^P16_KM_LOC_CREDENTIAL$/,{pickup_client_sessions:{insert:ONE}}),
 // renouvellement explicite (reprise) : nouveau code + revocation de l'ancien, rien d'autre
 LOC_CREDENTIAL_REISSUE:R(['client'],['KM'],/^P16_KM_LOC_CREDENTIAL_REISSUE_[1-9]\d?$/,{pickup_client_sessions:{insert:ONE,update:true},pickup_client_session_items:{release:[0,1]}}),
 LOC_OPEN:R(['agent_relais'],['KM'],/^P16_KM_LOC_OPEN(?:_R[1-9])?$/,{pickup_client_sessions:{update:true}}),
 LOC_SCAN:R(['agent_relais'],['KM'],/^P16_KM_LOC_SCAN(?:_R[1-9])?$/,{pickup_client_sessions:{update:true},pickup_client_session_items:{insert:ONE}}),
 LOC_HANDOFF:R(['agent_relais'],['KM'],/^P16_KM_LOC_HANDOFF$/,{parcel_events:{insert:[0,2]},parcel_items:{update:true},pickup_reveal_codes:{release:[0,1]},order_delivery_waves:{update:true},pickup_client_sessions:{update:true},pickup_client_session_items:{update:true},orders:{update:true},order_items:{update:true},scans:{insert:ONE},local_stock_economic_lot_lines:{insert:OPT,update:true},parcels:{update:true},client_notifications:{insert:[0,3]},transaction_documents:{insert:[0,3]},order_events:{insert:[0,3]},order_status_history:{insert:[0,3]}}),
 LOC_RETURN:R(['agent_relais'],['KM'],/^P16_KM_LOC_RETURN$/,{signals:{insert:[0,1],update:true},hub_task_lease_events:{insert:[2,8]},disputes:{insert:ONE},client_notifications:{insert:[0,2]},transaction_documents:{insert:OPT}}),
 LOC_INTAKE:R(['agent_relais'],['KM'],/^P16_KM_LOC_INTAKE$/,{signals:{insert:[0,1],update:true},hub_task_lease_events:{insert:[2,8]},disputes:{update:true},relay_product_return_receipts:{insert:ONE},client_notifications:{insert:[0,2]},transaction_documents:{insert:OPT}}),
 LOC_WALLET:R(['admin'],['KM'],/^P16_KM_LOC_WALLET$/,{signals:{insert:[0,1],update:true},disputes:{update:true},relay_return_compensations:{insert:ONE},wallet_transactions:{insert:ONE},wallet_credit_lots:{insert:ONE},wallets:{insert:OPT,update:true},transaction_documents:{insert:ONE,update:true},client_notifications:{insert:[0,3]}}),
 ECO_STEP_VALIDATION:R(OPERATOR,MARKETS,/^(?:P16_(?:KM|CM|CG)_ECO_STEP|RECETTE-FICTIF-KM-[ACD]-ECO_STEP)_(charges|coefficient|floor|margin|simulation)(_R\d+)?$/,{market_eco_step_validations:{insert:ONE}}),
 ECO_POLICY:R(OPERATOR,MARKETS,REF_P16,{pricing_market_decision_policy_events:{insert:ONE}}),
 // Mode guide ECO KM : ouverture du marche KM par l'admin central (ECO.09, confirmee) ; jamais un autre marche
 ECO_MARKET_OPEN:R(ADMIN,['KM'],/^RECETTE-FICTIF-KM-[ACD]-OUVERTURE$/,{markets:{insert:NONE,update:true},market_operating_assignments:{update:true},assignment_memberships:{update:true},membership_capabilities:{insert:OPT,update:true},assignment_capability_ceiling:{update:true}}),
 CAPABILITY_GRANT:R(OPERATOR,MARKETS,/^p16\.viewer\.[a-z]{2}@komerce\.test$/,{membership_capabilities:{insert:OPT,update:true}}),
 CAPABILITY_REVOKE:R(OPERATOR,MARKETS,/^p16\.viewer\.[a-z]{2}@komerce\.test$/,{membership_capabilities:{update:true}})
});
const READ_ONLY=/^(ECO_SIMULATION$|ECO_REVISION_PREVIEW$|ERGO_|NEG_|TEAM_READ$|.*_PROJECTION$|.*_REFUSED$|READ_|CHECKPOINTS$|ISOLATION$)/;
const AUDIT=/audit/;
const kindOf=id=>String(id).split('.').slice(3).join('.').replace(/^LOC_CREDENTIAL_REISSUE_[1-9]\d?$/,'LOC_CREDENTIAL_REISSUE').replace(/^(LOC_OPEN|LOC_SCAN)_R[1-9]$/,'$1').replace(/^ECO_CENTER_OWNER_(PUR|LOG|MKT|SAL|SAV|STR)$/,'ECO_CENTER_OWNER').replace(/^ECO_STEP_VALIDATION_(charges|coefficient|floor|margin|simulation)$/,'ECO_STEP_VALIDATION');
const isWriteKind=k=>Object.hasOwn(RULES,k);
/** every table that a snapshot must cover for the rules to be enforceable */
const requiredTables=()=>[...new Set(Object.values(RULES).flatMap(r=>Object.keys(r.tables)))].sort();
function deltaOf(before,after){
 const out={};
 for(const t of new Set([...Object.keys(before||{}),...Object.keys(after||{})])){
  const b=before?.[t],a=after?.[t];
  if(!b||!a){out[t]={dCount:null,changed:true,missing:true};continue;}
  out[t]={dCount:Number(a.count)-Number(b.count),changed:a.count!==b.count||a.hash!==b.hash};
 }
 return out;
}
function evaluateStep({id,perim,actorRole,objectRef,before,after,wrote=true}){
 const kind=kindOf(id),v=[],delta=deltaOf(before,after);
 const viol=(code,table,detail)=>v.push({code,...(table?{table}:{}),...(detail?{detail}:{})});
 const changed=Object.entries(delta).filter(([,d])=>d.changed);
 if(!wrote||READ_ONLY.test(kind)){
  for(const [t,d] of changed)viol('WRITE_ON_NON_WRITING_STEP',t,d);
  return {ok:v.length===0,violations:v,delta,kind};
 }
 const rule=RULES[kind];
 if(!rule){viol('STEP_KIND_NOT_IN_ALLOWLIST',null,kind);return {ok:false,violations:v,delta,kind};}
 if(!rule.actors.includes(actorRole))viol('ACTOR_NOT_ALLOWED',null,actorRole);
 if(!rule.perims.includes(perim))viol('MARKET_NOT_ALLOWED',null,perim);
 if(!rule.object.test(String(objectRef||'')))viol('OBJECT_NOT_RECIPE_OWNED',null,String(objectRef||'').slice(0,60));
 for(const [t,d] of changed){
  if(d.missing){viol('TABLE_NOT_SNAPSHOTTED',t);continue;}
  if(AUDIT.test(t)){if(d.dCount<0)viol('AUDIT_ROWS_DELETED',t,d);continue;}
  const spec=rule.tables[t];
  if(!spec){viol('TABLE_NOT_ALLOWED_FOR_STEP',t,d);continue;}
  // release:[min,max] = liberation produit declaree (reservations de scan d'une session revoquee), seule suppression admise, bornee
  if(d.dCount<0){if(!(spec.release&&-d.dCount>=spec.release[0]&&-d.dCount<=spec.release[1]))viol('ROWS_DELETED',t,d);continue;}
  const [min,max]=spec.insert||NONE;
  if(d.dCount>max||d.dCount<0)viol('INSERT_COUNT_OUT_OF_RANGE',t,d);
  else if(d.dCount===0&&!spec.update)viol('UPDATE_NOT_ALLOWED',t,d);
 }
 for(const [t,spec] of Object.entries(rule.tables)){
  const [min]=spec.insert||NONE,d=delta[t];
  if(min>0&&wrote&&/^LOC_/.test(kind)&&(!d||d.missing))viol('REQUIRED_LOC_TABLE_UNOBSERVED',t);
  else if(min>0&&wrote&&d&&!d.missing&&d.dCount<min)viol('EXPECTED_INSERT_ABSENT',t,d);
 }
 return {ok:v.length===0,violations:v,delta,kind};
}
/** Run-level check: drift must be covered by the tables of the steps that really wrote in this run. */
function evaluateRun({before,after,writtenKinds=[],observedTables=[]}){
 const drift=Object.entries(deltaOf(before,after)).filter(([,d])=>d.changed).map(([t])=>t);
 // tables modifiees pendant un geste realise par l'operateur (achat, retrait, SAV) : observees et rapportees, jamais ecrites par le runner
 const allowed=new Set([...writtenKinds.filter(isWriteKind).flatMap(k=>Object.keys(RULES[k].tables)),...observedTables]);
 const unexpected=drift.filter(t=>!allowed.has(t)&&!(AUDIT.test(t)&&writtenKinds.length>0));
 return {ok:unexpected.length===0,drift,unexpected};
}
/** P16 must not mutate M06: cluster write counter and journal digest unchanged. */
function assertM06Untouched({counterBefore,counterAfter,journalBefore,journalAfter}){
 const v=[];
 if(String(counterBefore)!==String(counterAfter))v.push('M06_WRITE_COUNTER_CHANGED');
 if(journalBefore!==journalAfter)v.push('M06_JOURNAL_CHANGED');
 if(counterBefore==null||counterAfter==null)v.push('M06_COUNTER_UNAVAILABLE');
 return {ok:v.length===0,violations:v};
}
module.exports={RULES,READ_ONLY,kindOf,isWriteKind,requiredTables,deltaOf,evaluateStep,evaluateRun,assertM06Untouched};
