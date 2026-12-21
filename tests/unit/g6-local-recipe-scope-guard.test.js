/** @komerce-arch-lite
 * @role g6-local-recipe-scope-guard-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Prove local simulation guards never treat staging/production/remote or unmarked identities as authorized.
 * @impact-areas recette, checkout, purchasing, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
jest.mock('../../services/target-identity',()=>({computeDbFingerprint:jest.fn()}));
const {computeDbFingerprint}=require('../../services/target-identity');
const g=require('../../services/g6-local-recipe-scope-guard');
jest.mock('../../services/suppliers/canonical-unit-purchasing-gate',()=>({evaluateCanonicalProcurementReadiness:jest.fn()}));
jest.mock('../../services/sourcing-qualified-continuity-read',()=>({readQualifiedContinuity:jest.fn()}));
const {evaluateCanonicalProcurementReadiness}=require('../../services/suppliers/canonical-unit-purchasing-gate');
const {readQualifiedContinuity}=require('../../services/sourcing-qualified-continuity-read');
const buyer='11111111-1111-4111-8111-111111111111',hub='22222222-2222-4222-8222-222222222222';
const po={id:'33333333-3333-4333-8333-333333333333',trigger_mode:'manual',supplier_id:'supplier'};
const order='44444444-4444-4444-8444-444444444444';
const env={NODE_ENV:'test',KOMERCE_ENV:'test',KOMERCE_LOCAL_RECIPE_ENABLED:'1',KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT:'a'.repeat(24),KOMERCE_LOCAL_RECIPE_BUYER_IDS:buyer,KOMERCE_LOCAL_RECIPE_HUB_IDS:hub};
const socket={name:'komerce_m06_test',host:'127.0.0.1',port:5433};
const user={id:buyer,role:'client',phone:'+2691234567'};
const body={payment_mode:'cash_relais',items:[{quantity:1}],pickup_code_recipient:'buyer'};
const row={line_id:'line',order_id:order,user_id:buyer,simulation_scope:g.SCOPE,payment_mode:'cash_relais',payment_status:'paid',wallet_applied_kmf:0,buyer_marked:true,scope_event:true,supplier_id:'supplier',supplier_active:true,supplier_deleted:false,supplier_system_key:null,provider:'cj',supplier_platform:'cj',supplier_unit_ref:'unit',product_sku_id:'sku',quantity:1,supplier_unit_price:25,supplier_currency:'AED',external_execution:false};
const db=(...rs)=>({query:jest.fn().mockImplementation(async()=>({rows:rs.shift()||[]}))});
beforeEach(()=>{jest.clearAllMocks();computeDbFingerprint.mockResolvedValue({database:socket.name,fingerprint:env.KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT});});
test('disabled is inert before any read and staging scope is not reused',async()=>{
 const q=db();
 await expect(g.checkout(q,user,body,{})).resolves.toBe(false);expect(q.query).not.toHaveBeenCalled();expect(g.SCOPE).toBe('G6-LOCAL');
});
test.each([{KOMERCE_ENV:'staging'},{KOMERCE_ENV:'production'},{NODE_ENV:'production'},{RAILWAY_PROJECT_ID:'x'},{KOMERCE_LOCAL_RECIPE_ENABLED:'0'}])('environment rejects %j',delta=>{
 expect(()=>g.config({...env,...delta})).toThrow('LOCAL_RECIPE_ENV_FORBIDDEN');
});
test('attests actual database name, address, port and fingerprint',async()=>{
 await expect(g.attest(db([socket]),env)).resolves.toMatchObject({fingerprint:env.KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT});
 await expect(g.attest(db([{...socket,host:'10.0.0.1'}]),env)).rejects.toThrow('LOCAL_RECIPE_DB_FORBIDDEN');
 computeDbFingerprint.mockResolvedValueOnce({database:socket.name,fingerprint:'b'.repeat(24)});
 await expect(g.attest(db([socket]),env)).rejects.toThrow('LOCAL_RECIPE_DB_FINGERPRINT_DRIFT');
});
test('checkout admits marked allowlisted cash buyer only',async()=>{
 await expect(g.checkout(db([socket],[{id:buyer}]),user,body,env)).resolves.toBe(true);
 await expect(g.checkout(db([socket],[]),user,body,env)).rejects.toThrow('LOCAL_RECIPE_ACTOR_NOT_MARKED');
 await expect(g.checkout(db([socket]),{...user,id:hub},body,env)).rejects.toThrow('LOCAL_RECIPE_ACTOR_NOT_ALLOWED');
 await expect(g.checkout(db([socket],[{id:buyer}]),user,{...body,payment_mode:'stripe'},env)).rejects.toThrow('LOCAL_RECIPE_CHECKOUT_CASH_ONLY');
 await expect(g.checkout(db([socket],[{id:buyer}]),user,{...body,use_wallet:true},env)).rejects.toThrow('LOCAL_RECIPE_CHECKOUT_CASH_ONLY');
});
test('persisted paid order must have its immutable scope event and marked buyer',async()=>{
 const o={id:order,user_id:buyer,simulation_scope:g.SCOPE,payment_mode:'cash_relais',payment_status:'paid',wallet_applied_kmf:0,scope_event:true};
 await expect(g.assertPaidOrder(db([socket],[o],[{id:buyer}]),order,env)).resolves.toBe(true);
 await expect(g.assertPaidOrder(db([socket],[{...o,scope_event:false}]),order,env)).rejects.toThrow('LOCAL_RECIPE_PAID_ORDER_SCOPE');
 await expect(g.assertPaidOrder(db([socket],[{...o,simulation_scope:'G6-BUYER'}]),order,env)).rejects.toThrow('LOCAL_RECIPE_PAID_ORDER_SCOPE');
});
test('only local fixed-quote manual PO with marked actor; distinct proof labels',async()=>{
 const out=await g.assertPo(db([socket],[{id:hub}],[row]),po,{actor:{id:hub,role:'agent_hub'},env});
 expect(out).toMatchObject({scope:'G6-LOCAL',tag:'[SIMULATED / LOCAL ONLY]',supplierOrderRef:'SIM-LOCAL-'+po.id});
 await expect(g.assertPo(db([socket]),po,{actor:{id:buyer,role:'agent_hub'},env})).rejects.toThrow('LOCAL_RECIPE_ACTOR_NOT_ALLOWED');
 await expect(g.readEligibility(db([socket],[row]),po,env)).resolves.toEqual({eligible:true,scope:'G6-LOCAL'});
 await expect(g.readEligibility(db([socket],[{...row,simulation_scope:'G6-BUYER'}]),po,env)).resolves.toMatchObject({eligible:false});
});
test.each([
 [{simulation_scope:null},'LOCAL_RECIPE_PO_BUYER_SCOPE'],
 [{simulation_scope:'G6-BUYER'},'LOCAL_RECIPE_PO_BUYER_SCOPE'],
 [{buyer_marked:false},'LOCAL_RECIPE_PO_BUYER_SCOPE'],
 [{wallet_applied_kmf:1},'LOCAL_RECIPE_PO_BUYER_SCOPE'],
 [{provider:'local',supplier_platform:'local'},'LOCAL_RECIPE_FIXED_QUOTE_REQUIRED'],
 [{supplier_unit_price:null},'LOCAL_RECIPE_FIXED_QUOTE_REQUIRED'],
 [{external_execution:true},'LOCAL_RECIPE_EXTERNAL_EXECUTION_EXISTS'],
])('rejects invalid line %j', (delta,code)=>expect(()=>g.assertPoRows([{...row,...delta}],po,g.config(env))).toThrow(code));
test('mixed orders, mixed currency and automatic mode never admitted',()=>{
 const c=g.config(env);
 expect(()=>g.assertPoRows([row,{...row,line_id:'two',order_id:'other'}],po,c)).toThrow('LOCAL_RECIPE_PO_ORDER_SCOPE');
 expect(()=>g.assertPoRows([row,{...row,line_id:'two',supplier_currency:'USD'}],po,c)).toThrow('LOCAL_RECIPE_PO_CURRENCY_MIXED');
 expect(()=>g.assertPoRows([row],{...po,trigger_mode:'auto'},c)).toThrow('LOCAL_RECIPE_PO_MANUAL_REQUIRED');
});
test('supplier payment rejects persisted local scope independently of flag',async()=>{
 await expect(g.assertNoExternalSupplierPayment(db([{exists:1}]),po.id)).rejects.toThrow('LOCAL_RECIPE_EXTERNAL_PAYMENT_FORBIDDEN');
 await expect(g.assertNoExternalSupplierPayment(db([]),po.id)).resolves.toBeUndefined();
});

test('human supplier uses canonical quote and continuity with no C04 flag',async()=>{
 const supplier='55555555-5555-4555-8555-555555555555';
 const humanPo={...po,supplier_id:supplier};
 const identity={provider:'whatsapp',version:1,payload:{supplier_id:supplier,supplier_sku:'SKU'}};
 const line={...row,provider:'whatsapp',supplier_platform:'whatsapp',supplier_id:supplier,
  supplier_sku:'SKU',supplier_order_identity:identity};
 const ready={ready:true,supplier_unit_ref:'unit',identity,money:{unit_price:25,currency:'AED'},
  canonical_unit_id:'canonical',preflight:null,place_order_invoked:false};
 evaluateCanonicalProcurementReadiness.mockResolvedValue(ready);
 readQualifiedContinuity.mockResolvedValue({sellable:true});
 await expect(g.assertPo(db([socket],[{id:hub}],[line]),humanPo,{actor:{id:hub,role:'agent_hub'},env})).resolves.toMatchObject({qualified_human:true,supplier_id:supplier,unit_price:25,currency:'AED',quantity:1});
 expect(evaluateCanonicalProcurementReadiness).toHaveBeenCalledWith(expect.objectContaining({soldIdentity:identity,adapters:{}}));
 evaluateCanonicalProcurementReadiness.mockResolvedValueOnce({...ready,money:{unit_price:26,currency:'AED'}});
 await expect(g.assertPo(db([socket],[{id:hub}],[line]),humanPo,{actor:{id:hub,role:'agent_hub'},env})).rejects.toMatchObject({code:'LOCAL_RECIPE_HUMAN_QUALIFICATION_REQUIRED'});
 readQualifiedContinuity.mockResolvedValueOnce({sellable:false});
 await expect(g.assertPo(db([socket],[{id:hub}],[line]),humanPo,{actor:{id:hub,role:'agent_hub'},env})).rejects.toMatchObject({code:'LOCAL_RECIPE_HUMAN_QUALIFICATION_REQUIRED'});
});
describe('returnScopeSql (SAV des commandes de recette)',()=>{
 const STRICT='o.simulation_scope IS NULL';
 test('staging admet toutes les commandes de recette sans lecture',async()=>{const q=db();await expect(g.returnScopeSql(q,{KOMERCE_ENV:'staging'})).resolves.toBe('(o.simulation_scope IS NULL OR o.simulation_scope IS NOT NULL)');expect(q.query).not.toHaveBeenCalled();});
 test.each([{},{KOMERCE_ENV:'production'},{...env,NODE_ENV:'production'},{...env,KOMERCE_LOCAL_RECIPE_ENABLED:'0'}])('fail-closed hors recette locale attestee %j',async e=>{const q=db();await expect(g.returnScopeSql(q,e)).resolves.toBe(STRICT);expect(q.query).not.toHaveBeenCalled();});
 test('P16 atteste : reelles + G6-LOCAL des seuls acheteurs marques',async()=>{
  const p16={...env,PORT:'3918',FRONTEND_URL:'http://127.0.0.1:3918',DATABASE_URL:'postgres://u:p@127.0.0.1:5433/komerce_p16_test'};
  computeDbFingerprint.mockResolvedValue({database:'komerce_p16_test',fingerprint:env.KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT});
  await expect(g.returnScopeSql(db([{name:'komerce_p16_test',host:'127.0.0.1',port:5433}]),p16)).resolves.toBe("(o.simulation_scope IS NULL OR (o.simulation_scope='G6-LOCAL' AND o.user_id IN ('"+buyer+"'::uuid)))");
 });
 test('empreinte divergente ou base etrangere : stricte',async()=>{
  computeDbFingerprint.mockResolvedValue({database:socket.name,fingerprint:'b'.repeat(24)});
  await expect(g.returnScopeSql(db([socket]),env)).resolves.toBe(STRICT);
  await expect(g.returnScopeSql(db([{...socket,name:'komerce_backend'}]),env)).resolves.toBe(STRICT);
 });
});
