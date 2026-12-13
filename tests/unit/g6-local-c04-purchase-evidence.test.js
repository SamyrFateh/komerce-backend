'use strict';
const {equalExecutionEvidence}=require('../../scripts/recette/local/campaign-c04-resume');
const row={purchase_line_id:'line',seller_supplier_id:'supplier',quantity:1,amount:26,currency:'AED',proof_ref:'SIM-LOCAL-ACHAT-po',recorded_by:'actor'};
describe('C04 resume: exact monetary evidence',()=>{
 test('accepts PG numeric representation without mutating archived evidence',()=>{
  const archived=Object.freeze([Object.freeze({...row})]);
  expect(equalExecutionEvidence(archived,[{...row,amount:'26.0000'}])).toBe(true);
  expect(archived[0].amount).toBe(26);
  expect(equalExecutionEvidence([{...row,amount:26.125}],[{...row,amount:'26.1250'}])).toBe(true);
 });
 test.each(['26.0001','25.9999','',null,undefined,NaN,'2.6e1','26.00000'])('rejects altered or invalid amount %s',amount=>{
  expect(equalExecutionEvidence([row],[{...row,amount}])).toBe(false);
 });
 test.each([{quantity:2},{currency:'USD'},{recorded_by:'other'},{seller_supplier_id:'other'},{proof_ref:'other'},{purchase_line_id:'other'},{unexpected:true}])('rejects modified non-amount fields %j',delta=>{
  expect(equalExecutionEvidence([row],[{...row,amount:'26.0000',...delta}])).toBe(false);
 });
 test('rejects missing or extra rows',()=>{
  expect(equalExecutionEvidence([row],[])).toBe(false);
  expect(equalExecutionEvidence([row],[row,row])).toBe(false);
 });
});
