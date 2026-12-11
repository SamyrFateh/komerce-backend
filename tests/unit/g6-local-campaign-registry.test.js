/** @komerce-arch-lite
 * @role g6-local-campaign-contract-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Verify local campaign inventory, fail-closed dispatch and shared stock contracts.
 * @impact-areas recette, safety
 */
'use strict';
const {expand,coverage,assertReady}=require('../../scripts/recette/local/campaign-registry');
const {exactLocalPickupOrders,exactLocalScan,pickActorScope}=require('../../scripts/recette/local/campaign-local-stock');
describe('local campaign scope',()=>{
 test('all 46 identities, explicit market aliases, configurations and branches',()=>{
  const cells=expand();
  expect(new Set(cells.map(c=>c.id)).size).toBe(46);
  expect(new Set(cells.map(c=>c.key)).size).toBe(cells.length);
  expect(cells).toEqual(expect.arrayContaining([
   expect.objectContaining({key:'M04-C03-CM',profile:'M01',market:'CM'}),
   expect.objectContaining({key:'M05-C02-CG',profile:'M01',market:'CG'}),
   expect.objectContaining({key:'M06-C04-KM',ready:false,binding:'PARTIAL_SCOPE'}),
   expect.objectContaining({key:'N05-SOI_INCOMPLETE-CM',profile:'N05'}),
   expect.objectContaining({key:'N26-N26b-CG',profile:'N26b'}),
   expect.objectContaining({key:'N39-N39F3-KM',profile:'N39F3'})
  ]));
  expect(coverage(cells).execution_authorized).toBe(false);
  expect(()=>assertReady(cells)).toThrow('LOCAL_CAMPAIGN_ADAPTERS_INCOMPLETE');
 });
 test('local technical connections are not staging certification',()=>{
  const c=coverage();
  expect(c.proof_scope).toBe('WIRING_ONLY_NOT_EXECUTION');
  expect(c.byScenario.find(x=>x.id==='M02')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N09')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N31')).toMatchObject({required:3,bound:0,partial:3});
 });
});
describe('stock exact pickup contract',()=>{
 const order={id:'order',reference:'KM-IT01-ASNLQ00'},unit={article_reference:'KM-IT01-ASNLQ01',article_short_reference:'ASNLQ01'};
 const response={refused:false,scanned:1,orders:[{...order,available:1,scanned:1,article_references:[{...unit,local_unit:true,selected:true}]}]};
 test('scan response intentionally does not carry sessionId',()=>{
  expect(exactLocalScan(response,order,unit)).toBe(true);
  expect(exactLocalPickupOrders(response,order,unit,0)).toBe(false);
  expect(exactLocalScan({...response,scanned:0},order,unit)).toBe(false);
  expect(exactLocalScan({...response,refused:true},order,unit)).toBe(false);
  expect(exactLocalScan({...response,orders:[{...response.orders[0],article_references:[{...unit,selected:true,local_unit:false}]}]},order,unit)).toBe(false);
 });
 test('actor selection requires both vault entries and a database-proved pair',()=>{
  const row={user_id:'u',relais_id:'r',agent_id:'a',client_email:'buyer@komerce.test',agent_email:'agent@komerce.test'};
  const vault={'buyer@komerce.test':{password:'test'},'agent@komerce.test':{password:'test'}};
  expect(pickActorScope([row],vault,'CM')).toEqual(row);
  expect(()=>pickActorScope([row],{'buyer@komerce.test':vault['buyer@komerce.test']},'CM')).toThrow('LOCAL_STOCK_VAULT_PAIR_MISSING_CM');
 });
});
