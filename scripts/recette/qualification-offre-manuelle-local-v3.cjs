'use strict';
const assert=require('node:assert/strict');
const {evaluateOfferContinuity:check}=require('../../services/sourcing-offer-continuity');
const {buildCanonicalUnitProjection:project}=require('../../services/sourcing-canonical-unit-projection');
const identity={provider:'local',version:1,payload:{supplier_id:'supplier-1',reference:'L-1'}};
const facts={supplier_unit_ref:'L-1',supplier_order_identity:identity,stock_available:3,purchase_price:10,currency:'EUR',is_active:true};
const obs={canonical_entity_id:'unit-1',parent_entity_id:'offer-1',observation_id:'obs-1',source_id:'src-1',principal_ref:'supplier-1',observed_at:'2026-12-08T10:00:00Z',normalized:facts};
// Test policy only: no production default is implied.
const policy={max_age_ms:3600000,renew_before_ms:600000};
const approved={...facts,source_id:obs.source_id,principal_ref:obs.principal_ref};
const base={observation:obs,policy,approved,now:'2026-12-08T10:15:00Z',quantity:3};
const alter=p=>({...base,observation:{...obs,normalized:{...facts,...p}}});
let n=0;function ok(name,fn){fn();n++;console.log('[VERT] '+name);}
function refused(arg,reason){const r=check(arg);assert.equal(r.state,'SUSPENDED');assert.equal(r.sellable,false);assert.equal(r.reason,reason);}
ok('Offre verifiee et valide',()=>{const r=check(base);assert.equal(r.state,'VALID');assert.equal(r.sellable,true);assert.equal(r.alert,false);});
ok('Alerte preventive avant expiration',()=>{const r=check({...base,now:'2026-12-08T10:50:00Z'});assert.equal(r.state,'RENEW');assert(r.alert&&r.sellable);});
ok('Expiration exacte bloque',()=>refused({...base,now:'2026-12-08T11:00:00Z'},'OBSERVATION_EXPIRED'));
ok('Absence de politique bloque',()=>refused({...base,policy:null},'POLICY_MISSING_OR_INVALID'));
ok('Observation absente bloque',()=>refused({...base,observation:null},'OBSERVATION_UNVERIFIED'));
ok('Observation future refusee',()=>refused({...base,now:'2026-12-08T09:00:00Z'},'OBSERVATION_UNVERIFIED'));
ok('Source differente non comparable',()=>refused({...base,observation:{...obs,source_id:'other'}},'SOURCE_SCOPE_UNPROVEN'));
ok('Reference differente refusee',()=>refused(alter({supplier_unit_ref:'L-2'}),'UNIT_REF_MISMATCH'));
ok('Vendeur modifie dans identite',()=>refused(alter({supplier_order_identity:{...identity,payload:{supplier_id:'other',reference:'L-1'}}}),'IDENTITY_CHANGED'));
ok('Disponibilite inconnue refusee',()=>refused(alter({stock_available:null}),'AVAILABILITY_UNKNOWN'));
ok('Quantite insuffisante refusee',()=>refused({...base,quantity:4},'INSUFFICIENT_AVAILABILITY'));
ok('Prix modifie impose revue',()=>refused(alter({purchase_price:11}),'PRICE_REVIEW_REQUIRED'));
ok('Devise modifiee impose revue',()=>refused(alter({currency:'AED'}),'PRICE_REVIEW_REQUIRED'));
ok('Projection existante expose verdict sans mutation',()=>{const before=JSON.stringify(obs);const p=project([obs],[],{policy,approved,now:base.now,quantity:3});assert.equal(p.continuity.state,'VALID');assert.equal(JSON.stringify(obs),before);assert.equal(project([obs]).continuity,undefined);});
ok('Derniere observation partielle ne renouvelle pas offre',()=>{const partial={...obs,observation_id:'obs-2',observed_at:'2026-12-08T10:10:00Z',normalized:{supplier_unit_ref:'L-1'}};const p=project([obs,partial],[],{policy,approved,now:base.now});assert.equal(p.continuity.sellable,false);});
console.log('OFFER_CONTINUITY_TESTS_PASS='+n);
