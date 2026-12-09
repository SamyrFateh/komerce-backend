/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const assert = require('node:assert/strict');
const { assessCashOrderProvenance } = require('../../services/cash-order-provenance-readonly');

test('missing collection remains unproven', async () => {
  const db = { query: async () => ({ rows: [] }) };
  const result = await assessCashOrderProvenance(db, 'order-1');
  assert.equal(result.status, 'MISSING_COLLECTION');
});

test('even CONFIRMED deposit allocation cannot certify final remittance', async () => {
  let calls = 0;
  const db = { query: async () => {
    calls++;
    if (calls === 1) return { rows: [{ id: 'collection-1', order_id: 'order-1', collected_by: 'agent-1', market_id: 'market-1', amount_kmf: '1500' }] };
    return { rows: [{ collection_id: 'collection-1', deposit_id: 'deposit-1', amount_kmf: '1500', allocation_basis: 'CONFIRMED', movement_kind: 'FINAL', status: 'verified' }] };
  } };
  const result = await assessCashOrderProvenance(db, 'order-1');
  assert.equal(result.status, 'FINAL_REMITTANCE_NOT_ATTRIBUTABLE');
  assert.equal(result.final_remittance_proven_kmf, 0);
  assert.equal(result.collections[0].allocations[0].basis, 'CONFIRMED');
  assert.equal(calls, 2);
});

test('FIFO reconstructed allocation is not final proof', async () => {
  let calls = 0;
  const db = { query: async () => {
    calls++;
    return { rows: calls === 1
      ? [{ id: 'collection-1', order_id: 'order-1', collected_by: 'agent-1', market_id: 'market-1', amount_kmf: '100' }]
      : [{ collection_id: 'collection-1', deposit_id: 'deposit-1', amount_kmf: '100', allocation_basis: 'RECONSTRUCTED', movement_kind: 'LEGACY', status: 'verified' }] };
  } };
  const result = await assessCashOrderProvenance(db, 'order-1');
  assert.equal(result.final_remittance_proven_kmf, 0);
});

// M01 consolidation: explicit candidate coverage is never production certification.
describe('cash provenance graph — M01',()=>{
  const {evaluateCashProvenanceCandidate}=require('../../services/cash-order-provenance-readonly');
  const assess=evaluateCashProvenanceCandidate; const check=(v,m)=>{if(!v)throw Error(m)};
  const at='2026-01-02T00:00:00.000Z', at2='2026-01-03T00:00:00.000Z', at3='2026-01-04T00:00:00.000Z', at4='2026-01-05T00:00:00.000Z';
  const col={id:'C',amount_kmf:'100.00',collected_by:'A',market_id:'M',confirmed_at:at};
  const e={collection_id:'C',market_id:'M',receipt_market_id:'M',deposit_market_id:'M',deposit_status:'verified',reversed:false,loss_unresolved:false,final_received_reversed:false,amount_kmf:'100.00',receipt_amount_kmf:'100.00',receipt_allocated_kmf:'100.00'};
  const t=(id,parent,agent,recipient,when)=>({...e,id,parent_id:parent,deposit_id:'D'+id,receipt_id:'R'+id,agent_id:agent,recipient_user_id:recipient,kind:'RECEIVED',movement_kind:'TRANSFER',receipt_actor:recipient,receipt_at:when});
  const f=(id,parent,agent,when,receivedAt)=>({...e,id,parent_id:parent,deposit_id:'D'+id,receipt_id:'R'+id,agent_id:agent,destination_id:'BANK',movement_kind:'FINAL',kind:'CONTROL',receipt_actor:'CONTROL',receipt_at:when,final_received_id:'FR'+id,final_received_actor:'RECEIVER',final_received_at:receivedAt,final_received_kmf:'100.00',final_received_proof:'FICTIF-COMPONENT-'+id});
  const direct=[f('1',null,'A',at3,at2)],multi=[t('1',null,'A','B',at2),t('2','1','B','C2',at3),f('3','2','C2',at4,at3)];
  const split=[t('1',null,'A','B',at2),{...f('2','1','B',at4,at3),amount_kmf:'40.00',receipt_amount_kmf:'40.00',receipt_allocated_kmf:'40.00',final_received_kmf:'40.00'},{...f('3','1','B',at4,at3),amount_kmf:'60.00',receipt_amount_kmf:'60.00',receipt_allocated_kmf:'60.00',final_received_kmf:'60.00'}];
  const good=(v)=>v.status==='CANDIDATE_FULL_COVERAGE'&&v.collections[0].candidate_final_control_kmf===100&&v.final_remittance_certified===false&&v.authoritative_financial_close===false;
  const bad=(v)=>v.status==='CANDIDATE_INCOMPLETE'&&v.collections[0].candidate_final_control_kmf===null&&v.final_remittance_certified===false;
  const cases=[['direct',direct,true],['multi-hop',multi,true],['split',split,true],['no-edges',[],false],['transfer-only',multi.slice(0,2),false],['control-reversal',multi.map((r,i)=>i===2?{...r,reversed:true}:r),false],['upstream-reversal',multi.map((r,i)=>i===0?{...r,reversed:true}:r),false],['final-receipt-reversal',direct.map(r=>({...r,final_received_reversed:true})),false],['loss',direct.map(r=>({...r,loss_unresolved:true})),false],['partial',split.slice(0,2),false],['wrong-market',direct.map(r=>({...r,market_id:'X'})),false],['wrong-holder',multi.map((r,i)=>i===1?{...r,agent_id:'X'}:r),false],['missing-final-receipt',direct.map(r=>({...r,final_received_id:null})),false],['control-not-independent',direct.map(r=>({...r,receipt_actor:'RECEIVER'})),false],['global-overallocation',direct.map(r=>({...r,receipt_allocated_kmf:'100.01'})),false],['duplicate-edge',direct.concat(direct),false],['parent-overused',split.map((r,i)=>i===2?{...r,amount_kmf:'61.00',receipt_amount_kmf:'61.00',receipt_allocated_kmf:'61.00',final_received_kmf:'61.00'}:r),false]];
  test.each(cases)('cash provenance candidate: %s', (_name,edges,expected)=>{
    expect((expected?good:bad)(assess([col],edges))).toBe(true);
  });


});
