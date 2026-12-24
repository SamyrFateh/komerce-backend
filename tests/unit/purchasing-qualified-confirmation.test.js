/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {validateQualifiedConfirmation}=require('../../services/purchasing-qualified-confirmation');
const supplierId='s1';
const identity={provider:'local',version:1,payload:{supplier_id:supplierId,supplier_sku:'SKU'}};
function context(){
 const line={id:'l1',supplier_id:supplierId,product_sku_id:'sku1',supplier_sku:'SKU',supplier_unit_ref:'U1',supplier_order_identity:identity,supplier_unit_price:10,supplier_currency:'EUR'};
 return {po:{supplier_id:supplierId,trigger_mode:'manual'},supplier:{id:supplierId,platform:'local',system_key:null},lines:[line],
 byId:new Map([['l1',{confirmedQuantity:2,price:10,currency:'EUR'}]]),body:{channel:'in_person'},
 manualExecutions:{execs:[{lineId:'l1',sid:supplierId,channel:'in_person',quantity:2,amount:20,currency:'EUR',proof:'receipt-1'}],varianceReason:null}};
}
describe('confirmation achat manuel qualifié',()=>{
 test('vendeur exact, coût, quantité et preuve conformes',()=>expect(validateQualifiedConfirmation(context())).toEqual({ok:true,scoped:true}));
 test.each([
 ['MANUAL_CONFIRM_CENTRAL_HUB_FORBIDDEN',x=>{x.supplier.system_key='central_hub';}],
 ['MANUAL_CONFIRM_SUPPLIER_MISSING',x=>{x.supplier=null;}],
 ['MANUAL_CONFIRM_IDENTITY_MISMATCH',x=>{x.lines[0].supplier_order_identity=null;}],
 ['MANUAL_CONFIRM_PRICE_UNKNOWN',x=>{x.lines[0].supplier_unit_price=null;}],
 ['MANUAL_CONFIRM_PRICE_REVIEW_REQUIRED',x=>{x.byId.get('l1').price=11;}],
 ['MANUAL_CONFIRM_SELLER_MISMATCH',x=>{x.manualExecutions.execs[0].sid='s2';}],
 ['MANUAL_CONFIRM_PROOF_REQUIRED',x=>{x.manualExecutions.execs[0].proof='';}],
 ['MANUAL_CONFIRM_AMOUNT_REVIEW_REQUIRED',x=>{x.manualExecutions.execs[0].amount=21;}],
 ['MANUAL_CONFIRM_QUANTITY_MISMATCH',x=>{x.manualExecutions.execs[0].quantity=1;x.manualExecutions.execs[0].amount=10;}],
 ['MANUAL_CONFIRM_CHANNEL_REQUIRED',x=>{x.body.channel=null;}],
 ])('refuse %s',(reason,change)=>{const x=context();change(x);expect(validateQualifiedConfirmation(x)).toEqual({ok:false,reason});});
 test('le mode API conserve sa frontière de réconciliation',()=>{const x=context();x.po.trigger_mode='auto';expect(validateQualifiedConfirmation(x)).toEqual({ok:true,scoped:false});});
});


describe('M06 C04 — distinguish historical hub coordination from current qualified purchases',()=>{
 function sellerContext(id){
  const x=context();x.po.supplier_id=id;x.supplier.id=id;
  x.lines[0]={...x.lines[0],supplier_id:id,supplier_order_identity:{provider:'local',version:1,payload:{supplier_id:id,supplier_sku:'SKU'}},supplier_unit_ref:'U-'+id};
  x.byId.set('l1',{confirmedQuantity:1,price:10,currency:'EUR'});
  x.manualExecutions.execs=[{lineId:'l1',sid:id,channel:'in_person',quantity:1,amount:10,currency:'EUR',proof:'receipt-'+id}];
  return x;
 }
 test('trois vendeurs qualifiés distincts peuvent chacun confirmer leur propre PO',()=>{
  const sellers=['seller-a','seller-b','seller-c'];
  for(const id of sellers)expect(validateQualifiedConfirmation(sellerContext(id))).toEqual({ok:true,scoped:true});
 });
 test('la même ventilation A/B/C ne constitue pas une confirmation valide sur PO unique',()=>{
  const x=sellerContext('seller-a');x.byId.set('l1',{confirmedQuantity:3,price:10,currency:'EUR'});
  x.manualExecutions.execs=['seller-a','seller-b','seller-c'].map(sid=>({lineId:'l1',sid,channel:'in_person',quantity:1,amount:10,currency:'EUR',proof:'receipt-'+sid}));
  expect(validateQualifiedConfirmation(x)).toEqual({ok:false,reason:'MANUAL_CONFIRM_SELLER_MISMATCH'});
  x.supplier.system_key='central_hub';
  expect(validateQualifiedConfirmation(x)).toEqual({ok:false,reason:'MANUAL_CONFIRM_CENTRAL_HUB_FORBIDDEN'});
 });
});
