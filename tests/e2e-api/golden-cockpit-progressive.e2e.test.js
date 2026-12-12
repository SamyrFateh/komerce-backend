'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 */
const db=require('../../db');
const { describeE2E, createCleanup }=require('../helpers/e2eDbKit');
const { createGoldenJourney }=require('../helpers/goldenJourneySetup');
const { reconcileOrderFinancialClose }=require('../../services/order-financial-closure-reconciliation');
const { inspectGoldenJourney, advanceGoldenJourney }=require('../helpers/goldenJourney');

describeE2E('Golden cockpit progressive full loop',()=>{
  const cleanup=createCleanup(db);
  afterAll(async()=>cleanup.run());
  test.each(['KM','CM','CG'])('G6 M01/M04/M05 %s : rapprochement des frontières jusqu à la clôture',async(marketCode)=>{
    const created=await createGoldenJourney(db,{marketCode});
    cleanup.trackSql(`UPDATE orders SET status='cancelled', updated_at=NOW() WHERE id=$1`,[created.orderId]);
    let state=await inspectGoldenJourney(db,created.reference);
    expect(state.next).toMatchObject({key:'HUB_INBOUND'});
    const expected=['CUSTOMS','RELAY_AVAILABLE','CUSTOMER_HANDOFF'];
    for(const key of expected){
      state=await advanceGoldenJourney(db,created.reference);
      expect(state.next).toMatchObject({key});
    }
    state=await advanceGoldenJourney(db,created.reference);
    expect(state.complete).toBe(true);
    expect(state.next).toBeNull();
    expect(state.projection.verdict).toBe('FINANCIAL_CLOSE_MATCHED');
    // Rapprochement de la filiation sur le marché réel de la fixture.
    const {rows:[scope]}=await db.query(`SELECT m.code,m.currency,rm.code AS relay_market,
      (SELECT count(*)::int FROM order_items oi WHERE oi.order_id=o.id) AS items,
      (SELECT count(*)::int FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN purchase_orders po ON po.id=pl.purchase_order_id WHERE oi.order_id=o.id AND po.market_id=o.market_id) AS scoped_purchase_lines,
      (SELECT count(*)::int FROM hub_purchase_allocations a WHERE a.order_id=o.id AND a.market_id=o.market_id) AS scoped_allocations,
      (SELECT count(*)::int FROM parcels p WHERE p.order_id=o.id AND p.relais_id=o.relais_id AND p.status='collected') AS collected_parcels,
      (SELECT count(*)::int FROM scans s WHERE s.order_id=o.id AND s.step='collected' AND s.pickup_relais_id=o.relais_id) AS scoped_handoffs
      FROM orders o JOIN markets m ON m.id=o.market_id JOIN relais r ON r.id=o.relais_id JOIN markets rm ON rm.id=r.market_id WHERE o.id=$1`,[created.orderId]);
    expect(scope).toEqual({code:marketCode,currency:marketCode==='KM'?'KMF':'XAF',relay_market:marketCode,items:1,scoped_purchase_lines:1,scoped_allocations:1,collected_parcels:1,scoped_handoffs:1});
    const close=await reconcileOrderFinancialClose(db,{orderId:created.orderId});
    expect(close).toMatchObject({verdict:'FINANCIAL_CLOSE_MATCHED',economic_actuals:{sale_total_kmf:25000,real_cost_kmf:11000,consolidated_margin_kmf:14000}});
    const before=await inspectGoldenJourney(db,created.reference);
    state=await advanceGoldenJourney(db,created.reference);
    expect(state.complete).toBe(true);
    expect(state.next).toBeNull();
    expect(state.projection.steps).toEqual(before.projection.steps);
    expect(state.projection.verdict).toBe(before.projection.verdict);
  });
});
