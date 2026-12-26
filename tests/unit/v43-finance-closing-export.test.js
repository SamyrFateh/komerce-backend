'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const service=require('../../services/financial-journal-reporting');
const adapter=require('../../scripts/v43-front/finance-adapter');
const views=require('../../scripts/v43-front/finance-views');
const scope={marketId:'server-market',marketCode:'CM',from:'2026-11-01',to:'2026-12-01'};
const row={id:'m1',source_kind:'order_payment',facet:'main',direction:'inflow',category:'customer_payment',state:'settled',amount_native:'123.45',currency:'XAF',amount_eur:null,fx_status:'unavailable',occurred_at:'2026-11-30T23:59:59.999Z',reference:' =HYPERLINK("https://example.test")',documents:0};
test('export canonique : une requête, marché serveur, fin exclue, montant exact, EUR absent et texte neutralisé',async()=>{
 const calls=[];const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:[row]};}};
 const csv=await service.exportMovementsCsv(db,scope);
 expect(calls.length).toBe(1);expect(calls[0].params).toEqual(['server-market','2026-11-01T00:00:00.000Z','2026-12-01T00:00:00.000Z',10001,0]);
 expect(calls[0].sql).toContain('m.occurred_at < $3');expect(csv).toContain('"123.45","XAF","","unavailable"');
 expect(csv).toContain("' =HYPERLINK");
 expect(csv).toContain('"CM","2026-11-01","2026-12-01"');
});
test('refus des périodes invalides et export jamais tronqué',async()=>{
 let calls=0;const db={query:async()=>{calls++;return {rows:Array(10001).fill(row)};}};
 for(const bad of [{from:'2026-02-30'},{to:'2028-01-01'},{marketId:null}]){
  let err;try{await service.exportMovementsCsv(db,{...scope,...bad});}catch(e){err=e;}
  expect([400,403].includes(err?.status)).toBe(true);
 }
 expect(calls).toBe(0);
 let err;try{await service.exportMovementsCsv(db,scope);}catch(e){err=e;}
 expect(err?.code).toBe('JOURNAL_EXPORT_TOO_LARGE');expect(calls).toBe(1);
});
test('clôture économique distincte du contrôle historique ; export admin uniquement',()=>{
 const fin={scope:{mode:'market',market:{code:'CM'}},data_quality:{scope_enforced:true},economic_period_result:{data_quality:{metric_id:'eco.period_result',period_start:'2026-11-01',status:'CLOSED'}}};
 const eco=adapter.economicClosing(fin,'CM');expect(eco).toEqual({status:'CLOSED',periodStart:'2026-11-01'});expect(adapter.economicClosing(fin,'KM')).toBe(null);
 const s={role:'admin',caps:{role:'admin',destinations:['cash','eco']},market:'CM',rights:{journal:true},economicClosing:eco,journal:{reconciliation:{checks:[{name:'Sources',journal:1,source:1,ok:true}]}}};
 const html=views.closing(s,new Date('2026-12-03T00:00:00Z'));expect(html).toContain('Clôturé (ECO)');expect(html).toContain('ne vaut pas clôture');expect(html).toContain('/market/CM/journal/movements');expect(html).toContain('2026-12-01');
 expect(views.closing({...s,role:'market_operator'}).includes('Exporter le journal CSV')).toBe(false);expect(views.closing({...s,rights:{journal:false}})).toContain('Non disponible');
});
