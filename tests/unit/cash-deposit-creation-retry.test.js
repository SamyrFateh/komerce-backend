'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({query:jest.fn(),getClient:jest.fn()}));
jest.mock('../../utils/currency',()=>({getCurrencyParity:jest.fn(async c=>c==='KMF'?491.96775:655.957),roundToMinorUnit:(a,n)=>Math.round(a*10**n)/10**n}));
jest.mock('../../services/cash-native-amounts', () => ({ LEDGER: 'KMF', holdingOf: jest.fn(async () => 1000000) })); // montant natif détenu : prouvé sur PostgreSQL réel
jest.mock('../../services/market-delegation-service',()=>({audit:jest.fn(async()=>{})}));
jest.mock('../../services/cash-custody-service',()=>({CashCustodyError:class extends Error{},assertAuthorizedRecipient:jest.fn(async()=>{}),assertActiveDestination:jest.fn(async()=>({kind:'BANK',currency:'XAF'})),holdingOf:jest.fn(async()=>100000),mapDbError:e=>e,RECEIVE_CAPABILITY:'cash.custody.receive'}));
const service=require('../../services/cash-deposit-service');
const {audit}=require('../../services/market-delegation-service');
const {getCurrencyParity}=require('../../utils/currency');
const actor='00000000-0000-4000-8000-000000000001',key='00000000-0000-4000-8000-000000000002',market='00000000-0000-4000-8000-000000000003';
const payload={destination_id:'dest',declared_amount:100,declared_currency:'XAF',reference:'TX1',regularizes_deposit_ref:'LEG1'};
const row={id:'deposit-id',deposit_ref:'KDP-1',movement_kind:'FINAL',amount_kmf:'75.00',status:'pending'};
function setup(prior=[]){
 const calls=[];const client={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('FROM market_delegation_audit')?prior:sql.includes('INSERT INTO cash_deposits')?[row]:sql.includes("movement_kind = 'LEGACY'")?[{id:'legacy'}]:[]};}};
 return {calls,client,args:{agentId:actor,marketId:market,operationKey:key,expectedActor:actor,payload,dbClient:client}};
}
test('première déclaration de régularisation : preuve et snapshot écrits une seule fois',async()=>{
 audit.mockClear();getCurrencyParity.mockClear();const x=setup();
 expect((await service.createDeposit(x.args)).deposit_ref).toBe('KDP-1');
 expect(x.calls[0].sql).toBe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
 expect(x.calls[1].sql).toContain('pg_advisory_xact_lock');
 expect(x.calls.filter(c=>c.sql.includes('INSERT INTO cash_deposits')).length).toBe(1);
 expect(x.calls.find(c=>c.sql.includes('INSERT INTO cash_deposits')).params[16]).toBe('legacy');
 expect(audit.mock.calls[0][1].after.creation_request).toEqual(payload);
 expect(audit.mock.calls[0][1].after.creation_deposit_id).toBe('deposit-id');
 expect(audit.mock.calls[0][1].after.creation_operation_key).toBe(key);
});
test('reprise après réception : aucune nouvelle parité, écriture ou audit',async()=>{
 audit.mockClear();getCurrencyParity.mockClear();const x=setup([{...row,status:'verified',request:payload,same_scope:true,same_request:true,fact_matches:true}]);
 const result=await service.createDeposit(x.args);expect(result.deposit_ref).toBe('KDP-1');expect(result.status).toBe('verified');
 expect(x.calls.length).toBe(3);expect(getCurrencyParity.mock.calls.length).toBe(0);expect(audit.mock.calls.length).toBe(0);
});
test('conflit de clé, preuve ou acteur : échec fermé avant écriture',async()=>{
 for(const prior of [{same_scope:false,same_request:true,fact_matches:true},{same_scope:true,same_request:false,fact_matches:true},{same_scope:true,same_request:true,fact_matches:false}]){
  const x=setup([{...row,request:payload,...prior}]);let e;try{await service.createDeposit(x.args);}catch(err){e=err;}
  expect(e.code).toBe('deposit_operation_conflict');expect(x.calls.length).toBe(3);
 }
 const x=setup();let e;try{await service.createDeposit({...x.args,expectedActor:'other'});}catch(err){e=err;}expect(e.code).toBe('deposit_actor_changed');expect(x.calls.length).toBe(0);
});
test('lecture propre de la preuve : scope et fait canonique, absence distincte',async()=>{
 const x=setup([{...row,request:payload,same_scope:true,fact_matches:true}]);
 const p=await service.declarationProof(x.client,{agentId:actor,marketId:market,operationKey:key});
 expect(p.request).toEqual(payload);expect(p.deposit_ref).toBe('KDP-1');
 expect(x.calls[0].params).toEqual([key,actor,market,null]);expect(x.calls[0].sql).toContain('d.agent_id = $2::uuid AND d.market_id = $3::uuid');
 expect(await service.declarationProof(setup().client,{agentId:actor,marketId:market,operationKey:key})).toBe(null);
});
