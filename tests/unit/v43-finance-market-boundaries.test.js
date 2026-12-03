'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const journal=require('../../services/financial-journal-reporting');
const settlement=require('../../services/market-settlement-service');
const market='00000000-0000-4000-8000-000000000001',assignment='00000000-0000-4000-8000-000000000002',actor='00000000-0000-4000-8000-000000000003',id='00000000-0000-4000-8000-000000000004';
test('journal vide sur le marché choisi même si les autres marchés ont des faits',async()=>{
 const calls=[];const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('MAX(')?[params?.[0]===market?{last_projected_at:null,total:0}:{last_projected_at:'other-market',total:90}]:[]};}};
 const result=await journal.projection(db,{marketId:market,from:'2026-12-01'});
 expect(result.journal_empty).toBe(true);expect(result.last_projected_at).toBe(null);
 expect(calls.length).toBe(3);expect(calls[0].params).toEqual([market,'2026-12-01']);
 expect(calls[1].params).toEqual([market]);expect(calls[2].params).toEqual([market]);
 expect(calls[2].sql.includes('m.market_id = $1')).toBe(true);
 const global=await journal.projection(db);expect(global.journal_empty).toBe(false);expect(global.last_projected_at).toBe('other-market');
});
const row={id,market_id:market,assignment_id:assignment,currency:'KMF',amount:'100',status:'REQUESTED'};
const input={settlementId:id,actorUserId:actor,expectedContext:actor+':'+assignment,paymentReference:'BANK-1',idempotencyKey:'transition-000000000000001'};
function fixture({active=true,replayed=false}={}){
 const calls=[];const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('FOR UPDATE')?[replayed?{...row,status:'PAID'}:row]:sql.includes('pg_advisory')?[]:sql.includes('FROM market_settlement_events')?(replayed?[{same_request:true}]:[]):sql.includes('JOIN market_operating_assignments')?(active?[{market_id:market,assignment_id:assignment,currency:'KMF'}]:[]):sql.includes('UPDATE market_settlements')?[{...row,status:'PAID'}]:[]};}};
 return {db,calls};
}
test('PAID préparé sur affectation remplacée : refus sans mutation',async()=>{
 const x=fixture({active:false});let err;try{await settlement.markPaid(x.db,input);}catch(e){err=e;}
 expect(err.code).toBe('SETTLEMENT_ACTIVE_ASSIGNMENT_REQUIRED');expect(x.calls.length).toBe(4);
 expect(x.calls[3].params).toEqual([market,assignment]);expect(x.calls.some(c=>/INSERT INTO|UPDATE market_settlements/.test(c.sql))).toBe(false);
});
test('PAID sur affectation active : une mutation et une preuve ; reprise historique sans mutation',async()=>{
 const x=fixture();expect((await settlement.markPaid(x.db,input)).after.status).toBe('PAID');
 expect(x.calls.filter(c=>c.sql.includes('UPDATE market_settlements')).length).toBe(1);
 expect(x.calls.filter(c=>c.sql.includes('INSERT INTO market_settlement_events')).length).toBe(1);
 const y=fixture({active:false,replayed:true});expect((await settlement.markPaid(y.db,input)).replayed).toBe(true);
 expect(y.calls.length).toBe(3);expect(y.calls.some(c=>/INSERT INTO|UPDATE market_settlements/.test(c.sql))).toBe(false);
});
test('contrat historique sans contexte conservé',async()=>{
 const x=fixture({active:false});const {expectedContext,...legacy}=input;
 expect((await settlement.markPaid(x.db,legacy)).after.status).toBe('PAID');
 expect(x.calls.some(c=>c.sql.includes('JOIN market_operating_assignments'))).toBe(false);
});
