'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {validateQualifiedConfirmation:validate}=require('../../services/purchasing-qualified-confirmation');
let n=0;function ok(t,f){f();n++;console.log('[VERT] '+t);}
function fixture(){return {po:{trigger_mode:'manual',supplier_id:'supplier-a'},supplier:{id:'supplier-a',platform:'local'},lines:[{id:'line-a',supplier_id:'supplier-a',supplier_order_identity:{provider:'local',payload:{supplier_id:'supplier-a'}},supplier_unit_ref:'ref-a',supplier_sku:'sku-a',product_sku_id:'id-a',supplier_unit_price:'12.50',supplier_currency:'AED'}],byId:new Map([['line-a',{confirmedQuantity:2,price:null,currency:null}]]),body:{channel:'in_person'},manualExecutions:{execs:[{lineId:'line-a',sid:'supplier-a',channel:'in_person',quantity:2,amount:25,currency:'AED',proof:'receipt-1'}],varianceReason:null}};}
function refuse(change,reason){const f=fixture();change(f);assert.deepEqual(validate(f),{ok:false,reason});}
ok('Confirmation exacte autorisee',()=>assert.deepEqual(validate(fixture()),{ok:true,scoped:true}));
ok('Autre grossiste refuse meme plateforme',()=>refuse(f=>f.manualExecutions.execs[0].sid='supplier-b','MANUAL_CONFIRM_SELLER_MISMATCH'));
ok('Vendeur libre sans identifiant refuse',()=>refuse(f=>f.manualExecutions.execs[0].sid=null,'MANUAL_CONFIRM_SELLER_MISMATCH'));
ok('Hub central refuse',()=>refuse(f=>f.supplier.system_key='central_hub','MANUAL_CONFIRM_CENTRAL_HUB_FORBIDDEN'));
ok('Identite du snapshot obligatoire',()=>refuse(f=>f.lines[0].supplier_order_identity.payload.supplier_id='supplier-b','MANUAL_CONFIRM_IDENTITY_MISMATCH'));
ok('Prix confirme divergent refuse',()=>refuse(f=>f.byId.get('line-a').price=13,'MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED'));
ok('Devise confirmee divergente refusee',()=>refuse(f=>f.byId.get('line-a').currency='EUR','MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED'));
ok('Montant reel divergent impose revue',()=>refuse(f=>f.manualExecutions.execs[0].amount=26,'MANUAL_CONFIRM_AMOUNT_REVIEW_REQUIRED'));
ok('Canal non renseigne refuse',()=>refuse(f=>delete f.body.channel,'MANUAL_CONFIRM_CHANNEL_REQUIRED'));
ok('Justificatif absent refuse',()=>refuse(f=>f.manualExecutions.execs[0].proof='','MANUAL_CONFIRM_PROOF_REQUIRED'));
ok('Reliquat possible sans inventer une autre allocation',()=>{let f=fixture();f.byId.get('line-a').confirmedQuantity=1;f.manualExecutions.execs[0].quantity=1;f.manualExecutions.execs[0].amount=12.5;assert.equal(validate(f).ok,true);});
ok('API automatique hors perimetre',()=>{let f=fixture();f.po.trigger_mode='auto';assert.deepEqual(validate(f),{ok:true,scoped:false});});
if(!process.env.KOMERCE_ISOLATED_UNIT_ONLY){
 const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
 ok('Garde serveur avant ecriture des confirmations',()=>{const s=read('services/purchasing-engagement-service.js');const i=s.indexOf('const qualifiedConfirmation = validateQualifiedConfirmation(');assert(i>=0&&i<s.indexOf('// 1) confirmations d\'abord'));assert(s.slice(i,s.indexOf('// 1) confirmations d\'abord')).includes('throw fail(409, qualifiedConfirmation.reason'));});
 ok('Projection fournisseur exacte et formulaire unique',()=>{const s=read('services/purchasing-grouped-service.js');assert(s.includes('s.platform AS supplier_platform, s.system_key AS supplier_system_key'));const w=read('public/dashboards/canonical/js/purchasing-workspace.js');assert.equal((w.match(/function renderConfirmForm\(/g)||[]).length,1);assert(w.includes('price.readOnly = true'));assert(w.includes('seller.readOnly = true'));assert(w.includes('seller_supplier_id: po.supplier_id'));assert(w.includes('if (!qualifiedManual) form.appendChild(allocationPanel)'));});
}
console.log('QUALIFIED_CONFIRMATION_TESTS_PASS='+n);
