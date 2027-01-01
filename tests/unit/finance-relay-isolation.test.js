'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-team-mode-service',()=>({isSolo:jest.fn(async()=>false)}));
jest.mock('../../db',()=>({query:jest.fn()}));
jest.mock('../../services/cash-custody-service',()=>({snapshot:jest.fn(),holdings:jest.fn(),transferRows:jest.fn(),legacyToRegularize:jest.fn(),holdingOf:jest.fn()}));
const db=require('../../db'),custody=require('../../services/cash-custody-service'),workspace=require('../../services/finance-accounting-workspace');
const market={id:'market',code:'KM'},actor='agent-A',relay='relay-A';
test('agent : aucun agrégat marché, filtres SQL avant LIMIT, propre garde',async()=>{
 db.query.mockReset().mockImplementation(async(sql)=>{
  if(sql.includes('SELECT u.id AS user_id'))return {rows:[{user_id:actor,relais_id:relay,relais_name:'Relais A'}]};
  if(sql.includes('AS expected_kmf'))return {rows:[{expected_kmf:100,expected_count:1}]};
  if(sql.includes('AS collected_kmf'))return {rows:[{collected_kmf:80,collection_count:1}]};
  return {rows:[]};
 });
 custody.snapshot.mockResolvedValue({limits:{},recipients:[{user_id:'recipient',full_name:'Recipient',membership_id:'private'}],destinations:[{id:'bank',status:'ACTIVE',account_ref:'private'},{id:'inactive',status:'SUSPENDED'}]});
 custody.holdings.mockResolvedValue([{holder_id:actor,balance_kmf:50}]);custody.transferRows.mockResolvedValue([]);custody.legacyToRegularize.mockResolvedValue([]);custody.holdingOf.mockResolvedValue(50);
 const result=await workspace.buildWorkspace({market,relayActorId:actor});
 expect(result.scope.name).toBe('Relais A');expect(result.scope.relay_scoped).toBe(true);
 expect(result.summary.held_kmf).toBe(50);expect(result.reconciliation.gap_collection_kmf).toBe(20);expect(result.summary.closed_kmf).toBe(null);expect(result.reconciliation.gap_closure_kmf).toBe(null);
 const calls=db.query.mock.calls.slice(1);
 expect(calls.length).toBe(7);
 for(const [sql,params] of calls)expect(params.includes(sql.includes('cash_deposits')?actor:relay)).toBe(true);
 expect(custody.holdings.mock.calls[0].slice(1)).toEqual(['market',null,actor]);expect(custody.transferRows.mock.calls[0].slice(1)).toEqual(['market',200,actor]);expect(custody.legacyToRegularize.mock.calls[0].slice(1)).toEqual(['market',actor]);
 expect(result.custody.destinations).toEqual([{id:'bank',status:'ACTIVE'}]);expect(JSON.stringify(result).includes('private')).toBe(false);expect(JSON.stringify(result).includes('inactive')).toBe(false);
});
test('relais hors marché : aucun lecteur financier appelé',async()=>{
 db.query.mockReset().mockResolvedValue({rows:[]});custody.snapshot.mockClear();
 let err;try{await workspace.buildWorkspace({market,relayActorId:actor});}catch(e){err=e;}
 expect(err.code).toBe('deposit_actor_market_mismatch');expect(db.query.mock.calls.length).toBe(1);expect(custody.snapshot.mock.calls.length).toBe(0);
});
