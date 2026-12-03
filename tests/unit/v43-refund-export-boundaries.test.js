'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({query:jest.fn()}));
jest.mock('../../services/simulation-scope-service',()=>({...jest.requireActual('../../services/simulation-scope-service'),isValidScope:v=>v==='test-scope'}));
const db=require('../../db'),finance=require('../../services/dashboard-finance-canonical'),journal=require('../../services/financial-journal-reporting');
const period={from:'2026-11-01T00:00:00Z',to:'2026-11-30T23:59:59Z'},market={id:'market-cm-id'};
test('remboursements : centimes historiques, même cohorte et ordre stable',async()=>{
 db.query.mockClear();
 db.query.mockResolvedValueOnce({rows:[{count:2,total_kmf:'100.25',stripe_kmf:'70.15',store_credit_kmf:'30.10'}]});
 db.query.mockResolvedValueOnce({rows:[{order_reference:'K000001',amount_kmf:'70.15',refund_method:'stripe',completed_at:'2026-11-30T12:00:00Z'}]});
 expect((await finance.getRefunds(period,market)).summary).toEqual({count:2,total_kmf:100.25,stripe_kmf:70.15,store_credit_kmf:30.1});
 expect((await finance.getRecentRefunds(period,market))[0].amount_kmf).toBe(70.15);
 for(const [sql,params] of db.query.mock.calls){
  expect(sql.includes('o.simulation_scope IS NULL')).toBe(true);
  expect(sql.includes("r.status = 'completed'")).toBe(true);
  expect(params).toEqual([period.from,period.to,market.id]);
  expect(sql.includes('::bigint')).toBe(false);
 }
 expect(db.query.mock.calls[1][0].includes('ORDER BY r.completed_at DESC, r.id DESC')).toBe(true);
});
test('recette explicite isolée sur les deux lecteurs',async()=>{
 db.query.mockClear();db.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
 const sim={...period,filters:{simulation_scope:'test-scope'}};
 await finance.getRefunds(sim,market);await finance.getRecentRefunds(sim,market);
 for(const [sql,params] of db.query.mock.calls){
  expect(sql.includes('o.simulation_scope = $4')).toBe(true);
  expect(params).toEqual([period.from,period.to,market.id,'test-scope']);
 }
});
test('CSV : référence signée ou caractère invisible neutralisés, montant négatif conservé',async()=>{
 const row={id:'m1',amount_native:'-123.45',currency:'XAF',occurred_at:'2026-11-30T23:59:59Z',reference:'-123'};
 const csv=await journal.exportMovementsCsv({query:async()=>({rows:[row,{...row,reference:'\u200b=1+1'}]})},{marketId:'server-market',marketCode:'CM',from:'2026-11-01',to:'2026-12-01'});
 expect(csv.includes("\"'-123\"")).toBe(true);
 expect(csv.includes('"-123.45","XAF"')).toBe(true);
 expect(csv.includes("\"'\u200b=1+1\"")).toBe(true);
});
