'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({getClient:jest.fn()}));
jest.mock('../../services/economic-cost-write-authority',()=>({classifyActor:jest.fn(),check:jest.fn()}));
const db=require('../../db');
const authority=require('../../services/economic-cost-write-authority');
const {parseMovement,moveCommitment}=require('../../services/economic-cost-commitment-service');
const commitmentId='00000000-0000-4000-8000-000000000001';
const periodExpenseEventId='00000000-0000-4000-8000-000000000002';
const structureEventId='00000000-0000-4000-8000-000000000003';
const actor={id:'actor-1'};
const raw={marketCode:null,periodStart:'2026-01-01',commitmentId,kind:'CONSUME_PERIOD_EXPENSE',periodExpenseEventId,amountNative:'100.01',evidenceRef:'invoice-1',requestKey:'consume-1'};
let client;
beforeEach(()=>{
  jest.resetAllMocks();
  client={query:jest.fn(),release:jest.fn()};
  db.getClient.mockResolvedValue(client);
  authority.classifyActor.mockResolvedValue(true);
  client.query.mockImplementation(async(sql)=>{
    if(sql.startsWith('SELECT k.id,k.currency'))return {rows:[{id:commitmentId,currency:'EUR'}]};
    if(sql.startsWith('SELECT *, amount_native'))return {rows:[]};
    if(sql.startsWith('SELECT e.id FROM economic_period_expense_events'))return {rows:[{id:periodExpenseEventId}]};
    if(sql.startsWith('INSERT INTO economic_cost_commitment_movements'))return {rows:[{id:'movement-1'}]};
    return {rows:[]};
  });
});
test('expense consumption accepts exactly one fact identity',()=>{
  expect(parseMovement(raw)).toMatchObject({periodExpenseEventId,structureEventId:null});
  expect(()=>parseMovement({...raw,structureEventId})).toThrow();
  expect(()=>parseMovement({...raw,periodExpenseEventId:undefined})).toThrow();
  expect(()=>parseMovement({...raw,kind:'RELEASE'})).toThrow();
});
test('whole invoice consumption uses consume authority and frozen decimal amount',async()=>{
  await expect(moveCommitment(actor,raw)).resolves.toMatchObject({outcome:'created'});
  expect(authority.check).toHaveBeenCalledWith(client,actor,null,null,true,'consume',{record:true});
  expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO economic_cost_commitment_movements'),[commitmentId,raw.kind,'100.0100',null,raw.evidenceRef,raw.requestKey,actor.id,periodExpenseEventId]);
  expect(client.query).toHaveBeenCalledWith('COMMIT');
  expect(client.release).toHaveBeenCalledTimes(1);
});
test('foreign invoice never inserts a movement',async()=>{
  const impl=client.query.getMockImplementation();
  client.query.mockImplementation(async(sql,args)=>sql.startsWith('SELECT e.id FROM economic_period_expense_events')?{rows:[]}:impl(sql,args));
  await expect(moveCommitment(actor,raw)).rejects.toMatchObject({status:404,code:'economic_commitment_fact_not_found'});
  expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  expect(client.query.mock.calls.some(([sql])=>sql.startsWith('INSERT'))).toBe(false);
});
test('idempotent replay rejects a different whole invoice identity',async()=>{
  const prior={kind:raw.kind,amount_native:'100.0100',structure_event_id:null,period_expense_event_id:periodExpenseEventId,evidence_ref:raw.evidenceRef,recorded_by:actor.id};
  const impl=client.query.getMockImplementation();
  client.query.mockImplementation(async(sql,args)=>sql.startsWith('SELECT *, amount_native')?{rows:[prior]}:impl(sql,args));
  await expect(moveCommitment(actor,raw)).resolves.toMatchObject({outcome:'replayed'});
  await expect(moveCommitment(actor,{...raw,periodExpenseEventId:structureEventId})).rejects.toMatchObject({status:409,code:'economic_commitment_idempotency_conflict'});
  expect(client.query.mock.calls.some(([sql])=>sql.startsWith('INSERT'))).toBe(false);
});
