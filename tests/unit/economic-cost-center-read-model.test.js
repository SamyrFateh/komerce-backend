'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockQuery=jest.fn(),mockRelease=jest.fn(),mockClient=jest.fn(),mockGrant=jest.fn(),mockAuthz=jest.fn();
jest.mock('../../db',()=>({getClient:(...a)=>mockClient(...a)}));
jest.mock('../../middleware/require-pricing-global-authority',()=>({hasPricingGlobalAuthority:(...a)=>mockGrant(...a)}));
jest.mock('../../services/market-delegation-service',()=>({resolveAuthorization:(...a)=>mockAuthz(...a)}));
const {projectPeriodExpenseEvidence,projectRecognizedPostObservations,projectRecognizedVariableCosts,projectSourceCostObservations,projectActivityCurrency,readCostCenters,budgetSummary,recordedPostBalance,recordedBalanceSummary,commitmentRemainingEur,commitmentSummary,structureEvidenceSummary,structureEurProjector,shipmentActivity,shipmentPurchase,observedProfitability,periodSalesEvidence,projectGroupPeriodResult,completeCostParcelCount}=require('../../services/economic-cost-center-read-model');
const client={query:mockQuery,release:mockRelease},actor={id:'actor',role:'admin'},month='2026-01-01';
const ok=(rows=[])=>({rows});
beforeEach(()=>{jest.resetAllMocks();mockClient.mockResolvedValue(client);mockGrant.mockResolvedValue(true);});
function projection(postRows=[],commitmentRows=[],structureRows=[],market=false){
  mockQuery.mockResolvedValueOnce(ok([{id:'center'}])).mockResolvedValueOnce(ok([{id:'family'}])).mockResolvedValueOnce(ok([{id:'resource'}])).mockResolvedValueOnce(ok(postRows)).mockResolvedValueOnce(ok(commitmentRows)).mockResolvedValueOnce(ok(structureRows));
  mockQuery.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  mockQuery.mockResolvedValueOnce(ok([
    {parcel_id:'parcel-a',parcel_status:'collected',pickup_method:'PICKUP_CODE',units:4},
    {parcel_id:'parcel-a',parcel_status:'collected',pickup_method:'PICKUP_CODE',units:4},
    {parcel_id:'parcel-b',parcel_status:'collected',pickup_method:'UNSUPPORTED',units:99},
  ])).mockResolvedValueOnce(ok([{count:1,amount_kmf:'500.00'}])).mockResolvedValueOnce(ok([{covered_units:4,amount_kmf:'1000.00'}])).mockResolvedValueOnce(ok([{parcel_count:1,amount_kmf:'315.25',line_evidence:[],cost_type_evidence:[{cost_type:'payment',amount_kmf:'15.25',parcel_count:1,line_count:1},{cost_type:'product_purchase',amount_kmf:'300.00',parcel_count:1,line_count:1}]}]));
  mockQuery.mockResolvedValueOnce(ok([{facts:[],review_hash:null,shared_outstanding:false}]));
  if(!market)mockQuery.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  else mockQuery.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok([{currency:'XAF'}]));
  // FX rate unavailable on the synthetic read, then COMMIT.
  mockQuery.mockResolvedValueOnce(ok());
  if(!market)mockQuery.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  mockQuery.mockResolvedValueOnce(ok());
}
test('reject unauthenticated and implicit scope',async()=>{
  await expect(readCostCenters(null,{marketCode:null,periodStart:month})).rejects.toMatchObject({status:401});
  await expect(readCostCenters(actor,{periodStart:month})).rejects.toMatchObject({status:400});
  expect(mockClient).not.toHaveBeenCalled();
});
test('A1 admin without global ACT grant reads group without write controls',async()=>{
  mockGrant.mockResolvedValue(false);mockQuery.mockResolvedValueOnce(ok());projection();
  const model=await readCostCenters(actor,{marketCode:null,periodStart:month});
  expect(model).toMatchObject({scope:'GROUP',globalRead:true,central:false,readOnly:true,
    costCapabilities:{budget:false,commitment:false,consume:false,actual:false,reference:false}});
  expect(mockAuthz).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([sql])=>/^INSERT|^UPDATE|^DELETE/.test(sql))).toBe(false);
});
test('A1 admin without global ACT grant reads exact market but has no ungranted write capabilities',async()=>{
  mockGrant.mockResolvedValue(false);
  mockAuthz.mockRejectedValue(Object.assign(new Error('no delegation'),{status:403}));
  mockQuery.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok([{id:'market-CM'}]));projection([],[],[],true);
  const model=await readCostCenters(actor,{marketCode:'CM',periodStart:month});
  expect(model).toMatchObject({scope:'MARKET',marketCode:'CM',globalRead:true,central:false,readOnly:true,
    costCapabilities:{budget:false,commitment:false,consume:false,actual:false,reference:false}});
  expect(mockQuery.mock.calls[1]).toEqual(['SELECT id FROM markets WHERE code=$1',['CM']]);
});
test('market delegation resolves exact market and no other scope is queried',async()=>{
  mockAuthz.mockImplementation(async(_client,{requiredCapability})=>{if(requiredCapability!=='pricing.read')throw Object.assign(new Error('read only'),{status:403});return {market_id:'market-CM'};});
  mockQuery.mockResolvedValueOnce(ok());projection([],[],[],true);
  const result=await readCostCenters({id:'member',role:'market_operator'},{marketCode:'CM',periodStart:month});
  expect(mockAuthz).toHaveBeenCalledWith(client,{userId:'member',marketCode:'CM',requiredCapability:'pricing.read'});
  expect(result).toMatchObject({scope:'MARKET',marketCode:'CM',central:false,readOnly:true});
  for(const call of mockQuery.mock.calls.slice(1,8))expect(call[1][0]).toBe('market-CM');
  expect(result.profitability.recognitionEvidence).toEqual({candidateHandoffParcelCount:2,handoffParcelCount:1,attestedUnits:4,
    confirmedRefundCount:1,confirmedRefundKmf:'500.00',pricedHandoffUnits:4,documentedHandoffSalesKmf:'1000.00',parcelCostEvidenceCount:1,fullyCoveredParcelCount:0,
    documentedParcelVariableCostKmf:'315.25',variableCostBreakdown:{basis:'CUSTOMER_HANDOFF_MONTH_UTC',status:'OBSERVED_CONSERVED',decisional:false,
      byType:{payment:{observedAmountKmf:'15.25',coveredParcels:1,coveredLines:1},product_purchase:{observedAmountKmf:'300.00',coveredParcels:1,coveredLines:1}}},periodExpenseEvidence:{status:'REVIEW_REQUIRED',documentedVariableKmf:null,evidenceHash:expect.any(String),reviewed:false,byPost:{},sharedAllocationPending:false},coverage:'DOCUMENTED_EVENTS_ONLY'});
  for (const call of mockQuery.mock.calls.filter(([sql]) => sql.includes('FROM scans s') || sql.includes('FROM refunds r JOIN'))) {
    expect(call[1]).toEqual(['market-CM','2026-01-01','2026-02-01']);
  }
  expect(mockQuery.mock.calls.find(([sql]) => sql.includes('JOIN order_item_real_cost_allocations a'))[1][0]).toEqual(['parcel-a']);
  expect(mockGrant).not.toHaveBeenCalled();
});
test('denied delegation never queries economic tables',async()=>{
  mockAuthz.mockRejectedValue(Object.assign(new Error('denied'),{status:403}));
  mockQuery.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  await expect(readCostCenters({id:'member',role:'market_operator'},{marketCode:'CG',periodStart:month})).rejects.toMatchObject({status:403});
  expect(mockQuery.mock.calls.map(c=>c[0])).toEqual(['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK']);
});
test('latest revision preserves explicit zero distinct from absent budget; no invented actuals',async()=>{
  mockQuery.mockResolvedValueOnce(ok());
  projection([{id:'p1',budget_revision:2,budget_currency:'EUR',budget_native:'0.0000',budget_eur:'0.00'},{id:'p2',budget_revision:null}], [{id:'k',post_id:'p1',remaining_native:'40.0000',requires_reconciliation:true}]);
  const x=await readCostCenters(actor,{marketCode:null,periodStart:month});
  expect(x.posts[0]).toMatchObject({budget:{revision:2,eur:'0.00'},actual:null,available:null,commitments:[{requires_reconciliation:true}]});
  expect(x.posts[1]).toMatchObject({budget:null,actual:null,available:null,commitments:[]});
  expect(x.actualCoverage).toBe('NOT_RECONCILED');
  expect(x.activity.scopeCoverage).toBe('ALL_MARKETS_NON_SIMULATED');
  expect(x.profitability.salesEvidence.scope).toBe('ALL_MARKETS_NON_SIMULATED');
  expect(x.profitability.structureCoverage).toMatchObject({evidenceCount:0,recognizedKmf:null});
  expect(mockQuery.mock.calls[4][0]).toContain('ORDER BY revision DESC LIMIT 1');
  expect(mockRelease).toHaveBeenCalledTimes(1);
});

test('budget subtotal preserves exact cents and distinguishes coverage from zero',()=>{
  expect(budgetSummary([{budget:{eur:'99999999999999.99'}},{budget:{eur:'0.02'}}])).toEqual({recordedEur:'100000000000000.01',totalEur:'100000000000000.01',coveredPosts:2,totalPosts:2});
  expect(budgetSummary([{budget:{eur:'0.00'}},{budget:null}])).toEqual({recordedEur:'0.00',totalEur:null,coveredPosts:1,totalPosts:2});
  expect(budgetSummary([])).toEqual({recordedEur:null,totalEur:null,coveredPosts:0,totalPosts:0});
});

test('frozen EUR commitment valuation uses exact half-even rounding without revaluing FX',()=>{
  expect(commitmentRemainingEur({initial_native:'100.0000',initial_eur:'100.00',remaining_native:'70.0000'})).toBe('70.00');
  expect(commitmentRemainingEur({initial_native:'2',initial_eur:'0.01',remaining_native:'1'})).toBe('0.00');
  expect(commitmentRemainingEur({initial_native:'2',initial_eur:'0.03',remaining_native:'1'})).toBe('0.02');
  expect(commitmentRemainingEur({initial_native:'100',initial_eur:'25.00',remaining_native:'101'})).toBeNull();
  expect(commitmentRemainingEur({initial_native:'100',initial_eur:'25.00',remaining_native:'20',requires_reconciliation:true})).toBeNull();
});
test('commitment aggregation distinguishes unknown correction, empty scope, and known zero',()=>{
  expect(commitmentSummary([{commitments:[{remaining_eur:'70.00'},{remaining_eur:null}]}])).toMatchObject({recordedEur:'70.00',totalEur:null,coveredCommitments:1,totalCommitments:2});
  expect(commitmentSummary([{commitments:[]}])).toMatchObject({recordedEur:'0.00',totalEur:'0.00'});
  expect(commitmentSummary([])).toMatchObject({recordedEur:null,totalEur:null});
});

test('structure evidence sums signed canonical amounts and excludes unmapped and crossing facts',()=>{
  expect(structureEvidenceSummary([{post_id:'p',whole_period:true,amount_kmf:'100.10'},{post_id:'p',whole_period:true,amount_kmf:'-10.01'},{post_id:'p',whole_period:false,amount_kmf:'500.00'},{post_id:null,whole_period:true,amount_kmf:'999.00'}])).toEqual({amountKmf:'90.09',included:2,unmapped:1,crossPeriod:1,invalid:0,coverage:'STRUCTURE_EVIDENCE_ONLY'});
  expect(structureEvidenceSummary([]).amountKmf).toBeNull();
  expect(structureEvidenceSummary([{post_id:'p',whole_period:true,amount_kmf:'-1.01'}]).amountKmf).toBe('-1.01');
});

test('structure EUR is projected via governed KMF parity, cached within read transaction',async()=>{
  const query=jest.fn().mockResolvedValue({rows:[{rate:'491.96775',updated_at:'2026-01-01T00:00:00Z'}]});
  const project=structureEurProjector({query});
  const rows=[{post_id:'p',whole_period:true,amount_kmf:'1000.00'}];
  const result=await project(rows);
  expect(result).toMatchObject({amountKmf:'1000.00',amountEur:'2.03',fxStatus:'GOVERNED_FIXED_PARITY_PROJECTION'});
  expect(result.fxLegs[0]).toMatchObject({pair:'EUR/KMF',rate:'491.96775',source:'currency_parities'});
  await project(rows);expect(query).toHaveBeenCalledTimes(1);
  expect(await project([])).toMatchObject({amountEur:null,fxStatus:'NO_EVIDENCE'});
});
test('missing governed parity preserves KMF evidence and never fabricates EUR',async()=>{
  const project=structureEurProjector({query:jest.fn().mockResolvedValue({rows:[]})});
  expect(await project([{post_id:'p',whole_period:true,amount_kmf:'1000.00'}])).toMatchObject({amountKmf:'1000.00',amountEur:null,fxStatus:'FX_UNAVAILABLE'});
});

test('shipment cohort uses closed reconciled snapshot exactly once; unknown is not zero',()=>{
  const closed={reference:'S1',rail:'sea',physical_closed_at:'2026-01-15T10:00:00Z',financial_closed_at:'2026-02-10T10:00:00Z',
    financial_close_proof_ref:'proof',snapshot_hash:'a'.repeat(64),freight_known:true,allocation_rows:0,
    freight_kmf:'100.10',customs_kmf:'20.00',arrival_kmf:'5.00',local_kmf:'4.90',customs_fees_kmf:'1.00',documented_kmf:'131.00'};
  expect(shipmentActivity([closed])).toMatchObject({physicalClosedCount:1,financialClosedCount:1,
    documentedTransportTotalKmf:'131.00',freightCustomsSubtotalKmf:'120.10',coverage:'TRANSPORT_DOCUMENTED'});
  const pending={...closed,reference:'S2',financial_closed_at:null};
  expect(shipmentActivity([closed,pending])).toMatchObject({physicalClosedCount:2,financialClosedCount:1,
    documentedTransportSubtotalKmf:'131.00',documentedTransportTotalKmf:null,coverage:'PARTIAL'});
  expect(shipmentActivity([{...closed,documented_kmf:'999.00'}])).toMatchObject({financialClosedCount:0,documentedTransportTotalKmf:null});
  expect(shipmentActivity([{...closed,allocation_rows:1}])).toMatchObject({financialClosedCount:0});
  expect(shipmentActivity([])).toMatchObject({coverage:'NO_OBSERVATIONS',documentedTransportTotalKmf:null,purchaseKmf:null});
});

test('weighted transport cost uses same financially closed measured cohort, no averaging ratios',()=>{
  const a={reference:'A',rail:'sea',physical_closed_at:'2026-01-15T10:00:00Z',financial_closed_at:'2026-02-10T10:00:00Z',financial_close_proof_ref:'proof',snapshot_hash:'a'.repeat(64),freight_known:true,allocation_rows:0,freight_kmf:'100.10',customs_kmf:'20.00',arrival_kmf:'5.00',local_kmf:'4.90',customs_fees_kmf:'1.00',documented_kmf:'131.00',actual_weight_kg:'10',weight_proof_ref:'weigh',weight_basis:'MEASURED_GROSS_KG'};
  const b={...a,reference:'B',actual_weight_kg:'30.000',freight_kmf:'300.10',documented_kmf:'331.00'};
  const x=shipmentActivity([a,b]);expect(x).toMatchObject({weightKg:'40.000',weightedTransportKmf:'462.00',weightedWeightKg:'40.000',costPerKgKmf:'11.55',costPerKgCoverage:'COMPLETE'});
  expect(x.shipments[0].costPerKgKmf).toBe('13.10');
  const pending={...b,financial_closed_at:null};const y=shipmentActivity([a,pending]);expect(y).toMatchObject({weightKg:'40.000',weightedShipmentCount:1,costPerKgKmf:'13.10',costPerKgCoverage:'PARTIAL'});
  const unknown={...b,weight_proof_ref:null};expect(shipmentActivity([a,unknown])).toMatchObject({weightKg:null,measuredWeightSubtotalKg:'10.000',weightedShipmentCount:1,costPerKgCoverage:'PARTIAL'});
  expect(shipmentActivity([{...a,weight_basis:'CHARGEABLE'}])).toMatchObject({costPerKgKmf:null,weightKg:null,costPerKgCoverage:'NO_WEIGHTED_OBSERVATIONS'});
});

test('shipment purchase reuses reconciled real PO valuation, rejects split and simulation',()=>{
  const base={lines:[{id:'a',purchase_order_id:'po',confirmed_at:'2026-01-01',confirmed_quantity:1,confirmed_unit_price:'10.0000',supplier_currency:'USD',in_order:true,full_line:true,real_order:true},
    {id:'b',purchase_order_id:'po',confirmed_at:'2026-01-01',confirmed_quantity:1,confirmed_unit_price:'30.0000',supplier_currency:'USD',in_order:false,real_order:true}],
    payments:[{id:'p',purchase_order_id:'po',status:'succeeded',real_debit_verified:true,reconciliation_status:'matched',currency:'USD'}],
    settlements:[{supplier_execution_payment_id:'p',kind:'payment',amount_currency:'40.0000',currency:'USD',amount_kmf:'16000.00',fees_kmf:'100.00'}]};
  expect(shipmentPurchase(base)).toEqual({amount:'4000.00',status:'SETTLEMENT_RECONCILED'});
  expect(shipmentPurchase({...base,lines:[{...base.lines[0],full_line:false},base.lines[1]]}).amount).toBeNull();
  expect(shipmentPurchase({...base,lines:[base.lines[0],{...base.lines[1],real_order:false}]}).amount).toBeNull();
  expect(shipmentPurchase({...base,payments:[{...base.payments[0],real_debit_verified:false}]}).amount).toBeNull();
  expect(shipmentPurchase({...base,settlements:[]}).amount).toBeNull();
});
test('purchase + transport coefficient is explicitly non-decisional and weighted on matching observations',()=>{
  const closed={reference:'S1',rail:'sea',physical_closed_at:'2026-01-15T10:00:00Z',financial_closed_at:'2026-02-10T10:00:00Z',financial_close_proof_ref:'proof',snapshot_hash:'a'.repeat(64),freight_known:true,allocation_rows:0,freight_kmf:'100.10',customs_kmf:'20.00',arrival_kmf:'5.00',local_kmf:'4.90',customs_fees_kmf:'1.00',documented_kmf:'131.00',purchase:{amount:'1000.00',status:'SETTLEMENT_RECONCILED'}};
  const second={...closed,reference:'S2',actual_weight_kg:'25',weight_proof_ref:'scale',weight_basis:'MEASURED_GROSS_KG',purchase:{amount:'3000.00',status:'SETTLEMENT_RECONCILED'}};
  expect(shipmentActivity([closed,second]).purchaseTransportObservation).toMatchObject({purchaseKmf:'4000.00',transportKmf:'262.00',coefficient:'1.0655',minCoefficient:'1.0437',maxCoefficient:'1.1310',coefficientWeightKg:'25.000',coefficientWeightCount:1,observations:2,decisional:false});
  expect(shipmentActivity([closed,{...second,financial_closed_at:null}]).purchaseTransportObservation).toMatchObject({coefficient:'1.1310',minCoefficient:'1.1310',maxCoefficient:'1.1310',coefficientWeightKg:null,coefficientWeightCount:0,observations:1,coverage:'PARTIAL',decisional:false});
});

test('activity totals keep cohort and coverage, separate documented subtotal from complete economic cost',()=>{
  const a={reference:'A',rail:'sea',physical_closed_at:'2026-01-15T10:00:00Z',financial_closed_at:'2026-02-10T10:00:00Z',financial_close_proof_ref:'proof',snapshot_hash:'a'.repeat(64),freight_known:true,allocation_rows:0,freight_kmf:'100.10',customs_kmf:'20.00',arrival_kmf:'5.00',local_kmf:'4.90',customs_fees_kmf:'1.00',documented_kmf:'131.00',actual_weight_kg:'10',weight_proof_ref:'weigh',weight_basis:'MEASURED_GROSS_KG',volume_m3:'0.25000',box_count:1,expected_articles:3,received_articles:2,purchase:{amount:'1000.00',status:'SETTLEMENT_RECONCILED'}};
  const b={...a,reference:'B',actual_weight_kg:'30.000',freight_kmf:'300.10',documented_kmf:'331.00',volume_m3:'0.75',box_count:2,expected_articles:4,received_articles:4,purchase:{amount:'3000.00',status:'SETTLEMENT_RECONCILED'}};
  expect(shipmentActivity([a,b])).toMatchObject({boxCount:'3',expectedArticles:'7',receivedArticles:'6',volumeM3:'1.00000',volumeCoveredCount:2,minCostPerKgKmf:'11.03',maxCostPerKgKmf:'13.10',costPerKgKmf:'11.55',purchaseTransportObservation:{purchaseKmf:'4000.00',freightCustomsKmf:'440.20',otherTransportKmf:'21.80',documentedSubtotalKmf:'4462.00',fullEconomicCostKmf:null,observations:2,decisional:false}});
  expect(shipmentActivity([a,{...b,volume_m3:null,financial_closed_at:null}])).toMatchObject({volumeM3:null,volumeSubtotalM3:'0.25000',volumeCoveredCount:1,minCostPerKgKmf:'13.10',maxCostPerKgKmf:'13.10',purchaseTransportObservation:{documentedSubtotalKmf:'1131.00',fullEconomicCostKmf:null,observations:1,coverage:'PARTIAL'}});
  expect(shipmentActivity([a,{...b,reconciliation_stale:true}])).toMatchObject({
    physicalClosedCount:2,financialClosedCount:1,documentedTransportTotalKmf:null,
    purchaseTransportObservation:{observations:1,coefficient:'1.1310',coverage:'PARTIAL'},
    shipments:[{financialStatus:'DOCUMENTED_CLOSED'},{financialStatus:'PENDING_RECONCILIATION',documentedTransportKmf:null}],
  });
  expect(shipmentActivity([])).toMatchObject({boxCount:null,volumeM3:null,minCostPerKgKmf:null,purchaseTransportObservation:{documentedSubtotalKmf:null,fullEconomicCostKmf:null}});
});

test('monthly, YTD and rolling observations weight the same receipt cohorts; empty month remains unknown',()=>{
 const base={rail:'sea',financial_closed_at:'2026-04-10T10:00:00Z',financial_close_proof_ref:'proof',snapshot_hash:'a'.repeat(64),freight_known:true,allocation_rows:0,freight_kmf:'100.10',customs_kmf:'20.00',arrival_kmf:'5.00',local_kmf:'4.90',customs_fees_kmf:'1.00',documented_kmf:'131.00',purchase:{amount:'1000.00',status:'SETTLEMENT_RECONCILED'}};
 const a={...base,reference:'A',physical_closed_at:'2025-12-15T10:00:00Z'},b={...base,reference:'B',physical_closed_at:'2026-01-15T10:00:00Z',purchase:{amount:'3000.00',status:'SETTLEMENT_RECONCILED'}},c={...base,reference:'C',physical_closed_at:'2026-03-15T10:00:00Z'};
 const x=observedProfitability([a,b,c],'2026-03-01');
 expect(x.points.map(p=>p.monthly.coefficient)).toEqual(['1.0437',null,'1.1310']);
 expect(x.points[0].rolling3).toMatchObject({purchaseKmf:'4000.00',transportKmf:'262.00',coefficient:'1.0655',observations:2});
 expect(x.points[2].cumulative).toMatchObject({purchaseKmf:'4000.00',transportKmf:'262.00',coefficient:'1.0655',observations:2});
 expect(x.points[2].rolling3.coefficient).toBe('1.0655');
 expect(x.ranges.month.coefficient).toBe('1.1310');expect(x.ranges.quarter.coefficient).toBe('1.0655');
 expect(x).toMatchObject({decisional:false,netSalesKmf:null,economicResultKmf:null,fullCoefficient:null});
});

test('net commercial sales use paid cohort only, restore wallet, subtract completed refunds exactly',()=>{
 const row={status:'collected',payment_status:'paid',total_kmf:'1000.10',wallet_kmf:'100.20',refunds_kmf:'50.05',pending_refunds:0};
 expect(periodSalesEvidence([row])).toMatchObject({observedNetSalesKmf:'1050.25',checkoutSubtotalKmf:'1000.10',walletSubtotalKmf:'100.20',completedRefundSubtotalKmf:'50.05',coverage:'PAID_COHORT_RESTATED',decisional:false});
 const x=periodSalesEvidence([row,{...row,status:'confirmed',payment_status:'pending'},{...row,status:'refunded',payment_status:'refunded',refunds_kmf:'0.00'},{...row,pending_refunds:1}]);
 expect(x).toMatchObject({observedNetSalesKmf:'2100.50',paidOrderCount:3,coveredOrderCount:2,unpaidOrderCount:1,terminalExceptions:1,pendingRefundOrders:1,coverage:'PARTIAL'});
 expect(periodSalesEvidence([])).toMatchObject({observedNetSalesKmf:null,coverage:'NO_PAID_ORDERS'});
 expect(periodSalesEvidence([{...row,refunds_kmf:'9999.00'}])).toMatchObject({observedNetSalesKmf:null,invalidOrderCount:1});
});

test('recorded balance conserves budget, remaining commitments and actual evidence without certifying completeness',()=>{
  const post={acceptsStructureActual:true,budget:{eur:'100.00'},commitments:[{remaining_eur:'25.00'}],structureEvidence:{amountEur:'80.00',unmapped:0,crossPeriod:0,invalid:0}};
  expect(recordedPostBalance(post)).toEqual({recordedActualEur:'80.00',recordedAvailableEur:'-5.00',status:'RECORDED_OVER_BUDGET',decisional:false});
  expect(recordedPostBalance({...post,structureEvidence:{...post.structureEvidence,crossPeriod:1}}).recordedAvailableEur).toBeNull();
  expect(recordedPostBalance({...post,commitments:[{remaining_eur:null}]}).recordedAvailableEur).toBeNull();
  expect(recordedBalanceSummary([post,{budget:null}])).toMatchObject({recordedAvailableEur:null,partialAvailableEur:'-5.00',coveredPosts:1,totalPosts:2,decisional:false});
});


test('group result conserves cents and stays provisional after risk review',()=>{
  const recognition={documentedHandoffSalesKmf:'1000.00',pricedHandoffUnits:2,attestedUnits:2,
    documentedParcelVariableCostKmf:'315.25',parcelCostEvidenceCount:1,fullyCoveredParcelCount:1,candidateHandoffParcelCount:1,handoffParcelCount:1,
    confirmedRefundCount:1,confirmedRefundKmf:'100.02',periodExpenseEvidence:{status:'REVIEWED',documentedVariableKmf:'0.00'}};
  const structure={recognizedKmf:200.12};
  expect(projectGroupPeriodResult(recognition,structure,{amountKmf:null})).toEqual({
    status:'NOT_RECONCILED',reasons:['RISK_REVIEW_INCOMPLETE'],resultKmf:null,
  });
  expect(projectGroupPeriodResult(recognition,structure,{amountKmf:'50.01'})).toEqual({
    status:'PROVISIONAL',reasons:[],netSalesKmf:'899.98',variableCostKmf:'365.26',
    actualRiskKmf:'50.01',periodVariableCostKmf:'0.00',contributionKmf:'534.72',structureKmf:'200.12',resultKmf:'334.60',
  });
  expect(projectGroupPeriodResult({...recognition,fullyCoveredParcelCount:0},structure,{amountKmf:'0.00'}))
    .toMatchObject({status:'NOT_RECONCILED',reasons:['VARIABLE_COSTS_INCOMPLETE']});
});

test('a single cost, or a single fully covered line, cannot complete a parcel',()=>{
  const base={parcel_id:'p',fulfillment_source:'LOCAL_STOCK',payment_mode:'cash_relais',
    relay_beneficiary:true,hub_operation:false,full_parcel_line:true};
  const all=['product_purchase','sourcing','packaging','local_distribution','relay'];
  expect(completeCostParcelCount([{...base,types:['packaging']}])).toBe(0);
  expect(completeCostParcelCount([{...base,types:all},{...base,types:['packaging']}])).toBe(0);
  expect(completeCostParcelCount([{...base,types:all}])).toBe(1);
  expect(completeCostParcelCount([{...base,types:all,full_parcel_line:false}])).toBe(0);
  expect(completeCostParcelCount([{...base,types:all,fulfillment_source:null}])).toBe(0);
  expect(completeCostParcelCount([{...base,types:[...all,'hub','freight','customs','port_transitaire'],fulfillment_source:'IMPORT',customs_known:false}])).toBe(0);
});
test('known empty handoff month retains fixed costs; missing proof never becomes zero',()=>{
  const empty={candidateHandoffParcelCount:0,handoffParcelCount:0,pricedHandoffUnits:0,attestedUnits:0,
    fullyCoveredParcelCount:0,confirmedRefundCount:0,documentedHandoffSalesKmf:null,documentedParcelVariableCostKmf:null,periodExpenseEvidence:{status:'REVIEWED',documentedVariableKmf:'0.00'}};
  expect(projectGroupPeriodResult(empty,{recognizedKmf:100},{amountKmf:'0.00'})).toMatchObject({status:'PROVISIONAL',resultKmf:'-100.00'});
  expect(projectGroupPeriodResult({...empty,candidateHandoffParcelCount:1},{recognizedKmf:100},{amountKmf:'0.00'})).toMatchObject({status:'NOT_RECONCILED',reasons:expect.arrayContaining(['SALES_INCOMPLETE'])});
});

test('activity FX projects only allowed facts, preserving zero/unknown and excluding coefficients and closure data',async()=>{
 const client={query:jest.fn().mockResolvedValue({rows:[{rate:'491.96775',updated_at:'2026-01-01'}]})};
 const activity={purchaseKmf:'491.96775',coefficient:'1.2345',costPerKgKmf:'0',shipments:[{purchaseKmf:null,reference:'K-1'}]};
 const profitability={groupPeriodResult:{resultKmf:'999'},recognitionEvidence:{confirmedRefundKmf:'-491.96775'}};
 const p=await projectActivityCurrency(client,'EUR',activity,profitability);
 expect(p).toMatchObject({currency:'EUR',fxStatus:'GOVERNED_KMF_PROJECTION',amounts:{'491.96775':'1.00','0':'0.00','-491.96775':'-1.00'}});
 expect(Object.keys(p.amounts)).toHaveLength(3);
 expect(client.query).toHaveBeenCalledTimes(1);
 expect(activity.purchaseKmf).toBe('491.96775');
 client.query.mockResolvedValue({rows:[]});
 expect(await projectActivityCurrency(client,'EUR',activity,profitability)).toMatchObject({fxStatus:'FX_UNAVAILABLE',amounts:{}});
});

test('V13 allocation reference covers all 26 posts without a policy activation or invented amounts',()=>{
 const {allocationReference}=require('../../services/economic-cost-reference-service');
 const ref=allocationReference();
 expect(ref.status).toBe('REFERENCE_ONLY');expect(ref.rules).toHaveLength(26);
 expect(new Set(ref.rules.map(r=>r.centerCode))).toEqual(new Set(['PUR','LOG','MKT','SAL','SAV','STR']));
 expect(ref.rules.find(r=>r.post==='Étiquettes et emballages')).toMatchObject({mode:'CONSUMPTION',target:'Expédition'});
 expect(ref.rules.every(r=>!('amount' in r)&&!('rate' in r))).toBe(true);
 ref.rules[0].mode='BROKEN';expect(allocationReference().rules[0].mode).toBe('DIRECT');
});

test('fixed-cost coverage is derived separately from closure evidence; zero or absent denominator is unknown',()=>{
 const {fixedCoveragePercent}=require('../../services/economic-cost-center-read-model');
 expect(fixedCoveragePercent({contributionKmf:'534.72',structureKmf:'200.12'})).toBe('267.20');
 expect(fixedCoveragePercent({contributionKmf:'-10.00',structureKmf:'100.00'})).toBe('-10.00');
 expect(fixedCoveragePercent({contributionKmf:'0.00',structureKmf:'100.00'})).toBe('0.00');
 expect(fixedCoveragePercent({contributionKmf:'100.00',structureKmf:'0.00'})).toBeNull();
 expect(fixedCoveragePercent({})).toBeNull();
});

test('Hub activity selects V13 Hub only, no legacy Hub, generic LOG, service or unmapped expenses',async()=>{
 const {projectHubActivity}=require('../../services/economic-cost-center-read-model');
 const centers=[{id:'h',code:'HUB_CENTRAL'},{id:'l',code:'LOG'},{id:'s',code:'STR'}];
 const families=[{id:'hf',center_id:'l',code:'HUB'},{id:'lf',center_id:'l',code:'TRANSPORT'}];
 const posts=[{id:'a',center_id:'h',label:'Legacy Hub'},{id:'b',center_id:'l',family_id:'hf',label:'Hub V13'},{id:'c',center_id:'l',family_id:'lf'},{id:'d',center_id:'s'}];
 const structureEvents=[{post_id:'a'},{post_id:'b'},{post_id:'c'},{post_id:'d'},{post_id:null}];
 const projector=jest.fn(async()=>({amountEur:'30.00'}));
 const result=await projectHubActivity({centers,families,posts,structureEvents},projector);
 expect(result.posts.map(p=>p.id)).toEqual(['b']);
 expect(projector).toHaveBeenCalledWith([structureEvents[1]]);
 expect(projector).not.toHaveBeenCalledWith(expect.arrayContaining([structureEvents[0]]));
 expect(result.status).toBe('PARTIAL_REFERENCE_EVIDENCE');
 expect(result.budgetSummary.totalEur).toBeNull();
});

test('group reference rollup counts external events once and separates unmapped sources',async()=>{
 const {projectConsolidatedReferences}=require('../../services/economic-cost-center-read-model');
 const posts=[{id:'p1',center_code:'LOG',market_code:'KM',budget_eur:'100.00'},{id:'p2',center_code:'LOG',market_code:null,budget_eur:'200.00'},{id:'old',center_code:'HUB_CENTRAL',budget_eur:'20.00'}];
 const events=[{post_id:'p1',whole_period:true,amount_kmf:'100.00'},{post_id:'p2',whole_period:true,amount_kmf:'200.00'},{post_id:'old',whole_period:true,amount_kmf:'30.00'},{post_id:null,whole_period:true,amount_kmf:'40.00'}];
 const x=await projectConsolidatedReferences(posts,[],events,async e=>structureEvidenceSummary(e));
 expect(x.centers).toHaveLength(6);
 expect(x.centers.find(c=>c.code==='LOG')).toMatchObject({budgetSummary:{totalEur:'300.00'},structureEvidence:{amountKmf:'300.00'},postCount:2,sourceScopes:['CENTRAL','KM']});
 expect(x.unclassified.structureEvidence).toMatchObject({amountKmf:'30.00',unmapped:1});
 expect(x.totals.structureEvidence).toMatchObject({amountKmf:'330.00',unmapped:1});
 expect(x.status).toBe('PARTIAL_REFERENCE_EVIDENCE');
});

// V13 source observations reuse the documented receipt cohort, not sales recognition.
test('V13 automatic post observations conserve each documented source independently',()=>{
  const x=projectSourceCostObservations({scopeCoverage:'EXACT_MARKET_NON_SIMULATED',shipments:[{purchaseKmf:'1000.01',freightKmf:'100.10',customsKmf:'20.00'},{purchaseKmf:'2000.02',freightKmf:null,customsKmf:null},{purchaseKmf:null,freightKmf:'0.00',customsKmf:'5.00'}]});
  expect(x.MARCHANDISES).toMatchObject({centerCode:'PUR',observedAmountKmf:'3000.03',coveredShipments:2,totalShipments:3,coverage:'PARTIAL',decisional:false});
  expect(x.FRET).toMatchObject({centerCode:'LOG',observedAmountKmf:'100.10',coveredShipments:2,coverage:'PARTIAL'});
  expect(x.DOUANE).toMatchObject({observedAmountKmf:'25.00',coveredShipments:2});
});
test('V13 source observations preserve missing and measured zero, never invent a charge',()=>{
  const empty=projectSourceCostObservations({shipments:[]});
  expect(empty.FRET).toMatchObject({observedAmountKmf:null,coverage:'NO_OBSERVATIONS'});
  const x=projectSourceCostObservations({shipments:[{purchaseKmf:null,freightKmf:'0.00',customsKmf:null}]});
  expect(x.FRET).toMatchObject({observedAmountKmf:'0.00',coverage:'COMPLETE_FOR_COHORT'});
  expect(x.DOUANE).toMatchObject({observedAmountKmf:null,coverage:'NO_OBSERVATIONS'});
});

test('V13 provisioning defines 26 distinct posts with exact ownership and explicit pending authorities',()=>{
 const {postProvisioningDefinitions,allocationReference}=require('../../services/economic-cost-reference-service');
 const central=postProvisioningDefinitions(null),market=postProvisioningDefinitions('market');
 expect(central).toHaveLength(8);expect(market).toHaveLength(18);
 const all=[...central,...market];expect(new Set(all.map(p=>p.code)).size).toBe(26);
 expect(new Set(all.map(p=>p.label))).toEqual(new Set(allocationReference().rules.map(r=>r.post)));
 expect(all.filter(p=>p.sourceStatus==='STRUCTURE').every(p=>p.economicNature==='FIXED')).toBe(true);
 expect(all.filter(p=>p.sourceStatus==='CANONICAL_SOURCE').map(p=>p.code)).toEqual(['MARCHANDISES','FRET','DOUANE']);
 expect(all.find(p=>p.code==='ETIQUETTES_EMBALLAGES')).toMatchObject({economicNature:'VARIABLE',sourceStatus:'PERIOD_RESIDUAL_OPERATIONAL',owner:'CENTRAL'});
 expect(all.find(p=>p.code==='PERSONNEL_HUB')).toMatchObject({economicNature:'MIXED',sourceStatus:'PERIOD_RESIDUAL_OPERATIONAL'});
});

test('V13 handoff variable evidence preserves cents, explicit zero and unknown types without creating additional costs',()=>{
  const row=(cost_type,amount_kmf)=>({cost_type,amount_kmf,parcel_count:1,line_count:2});
  const result=projectRecognizedVariableCosts([row('payment','0.00'),row('relay','12.35'),row('packaging','-1.10')],'11.25');
  expect(result).toEqual({basis:'CUSTOMER_HANDOFF_MONTH_UTC',status:'OBSERVED_CONSERVED',decisional:false,
    byType:{payment:{observedAmountKmf:'0.00',coveredParcels:1,coveredLines:2},relay:{observedAmountKmf:'12.35',coveredParcels:1,coveredLines:2},packaging:{observedAmountKmf:'-1.10',coveredParcels:1,coveredLines:2}}});
  expect(result.byType.sourcing).toBeUndefined();
  expect(projectRecognizedVariableCosts([],null)).toMatchObject({status:'NO_EVIDENCE',byType:{}});
});
test('V13 rejects non-conserved or ambiguous disaggregation rather than inventing evidence',()=>{
  const row={cost_type:'payment',amount_kmf:'10.00',parcel_count:1,line_count:1};
  for(const [rows,total] of [[undefined,null],[[],'0.00'],[[row],'9.99'],[[row,row],'20.00'],[[{...row,cost_type:'fixed_overhead'}],'10.00'],[[{...row,line_count:0}],'10.00'],[[{...row,amount_kmf:null}],'10.00']]){
    expect(projectRecognizedVariableCosts(rows,total)).toMatchObject({status:'NOT_RECONCILED',byType:{},decisional:false});
  }
});

test('V13 PSP and relay commission observations are only the handoff subset, never complete source facts',()=>{
 const r=projectRecognizedPostObservations({handoffParcelCount:3,variableCostBreakdown:{
  status:'OBSERVED_CONSERVED',basis:'CUSTOMER_HANDOFF_MONTH_UTC',
  byType:{payment:{observedAmountKmf:'0.00',coveredParcels:1,coveredLines:2},relay:{observedAmountKmf:'25.10',coveredParcels:2,coveredLines:3}}
 }});
 expect(r.FRAIS_PSP).toMatchObject({centerCode:'SAL',familyCode:'PAIEMENTS',observedAmountKmf:'0.00',coveredParcels:1,totalHandoffParcels:3,coverage:'PARTIAL_SOURCE_SCOPE',decisional:false});
 expect(r.COMMISSIONS).toMatchObject({costType:'relay',observedAmountKmf:'25.10',sourceScope:'HANDOFF_RELAY_COMMISSIONS_ONLY',decisional:false});
 const missing=projectRecognizedPostObservations({handoffParcelCount:0,variableCostBreakdown:{status:'NO_EVIDENCE'}});
 expect(missing.FRAIS_PSP).toMatchObject({observedAmountKmf:null,coverage:'NO_EVIDENCE'});
 const invalid=projectRecognizedPostObservations({variableCostBreakdown:{status:'OBSERVED_CONSERVED',basis:'RELAY_RECEIPT_MONTH_UTC',byType:{payment:{observedAmountKmf:'999.00'}}}});
 expect(invalid.FRAIS_PSP).toMatchObject({observedAmountKmf:null,coverage:'NOT_RECONCILED'});
});

test('period actual split conserves original currency and KMF cents at one governed rate',()=>{
 const {splitActualMoney}=require('../../services/economic-cost-post-actual-service');
 const input={currency:'EUR',amountNative:'100.01',fixedNative:'60.00',variableNative:'40.01',splitEvidenceRef:'Contract allocation A'};
 const x=splitActualMoney(input,'491.96775');
 expect(x).toMatchObject({rate:'491.967750',amountNative:'100.0100',fixedNative:'60.0000',variableNative:'40.0100',
  kmf:'49201.69',fixedKmf:'29518.06',variableKmf:'19683.63',splitEvidenceRef:'Contract allocation A'});
 expect(BigInt(x.fixedKmf.replace('.',''))+BigInt(x.variableKmf.replace('.',''))).toBe(BigInt(x.kmf.replace('.','')));
 // At 1.5 KMF/EUR, independently rounded 0.01 EUR components
 // would each be 0.02 KMF; the conserved invoice total is 0.03.
 const residual=splitActualMoney({...input,amountNative:'0.02',fixedNative:'0.01',variableNative:'0.01'},'1.5');
 expect(residual).toMatchObject({kmf:'0.03',fixedKmf:'0.02',variableKmf:'0.01',roundingResidualKmf:'0.01',roundingResidualSide:'SUBTRACTED_FROM_VARIABLE'});
});
test('fixed actual uses same exact split arithmetic and variable-only amount has no fixed cost',()=>{
 const {splitActualMoney}=require('../../services/economic-cost-post-actual-service');
 expect(splitActualMoney({currency:'KMF',amountNative:'250.0000',fixedNative:'250.0000',variableNative:'0'},'1'))
  .toMatchObject({kmf:'250.00',fixedKmf:'250.00',variableKmf:'0.00',rate:'1.000000'});
 expect(splitActualMoney({currency:'EUR',amountNative:'1.00',fixedNative:'0',variableNative:'1.00'},'491.96775'))
  .toMatchObject({kmf:'491.97',fixedKmf:'0.00',variableKmf:'491.97'});
});
test('period actual split refuses implicit or inconsistent allocation, invalid currency precision and disappearing components',()=>{
 const {splitActualMoney}=require('../../services/economic-cost-post-actual-service');
 const input={currency:'EUR',amountNative:'10.00',fixedNative:'4.00',variableNative:'6.00',splitEvidenceRef:'allocation evidence'};
 for(const bad of [{fixedNative:undefined},{variableNative:'5.99'},{fixedNative:'-4'},{fixedNative:4},{fixedNative:'4.001',variableNative:'5.999'},{splitEvidenceRef:''},{currency:'KMF',amountNative:'10.01',fixedNative:'4',variableNative:'6.01'}]){
  expect(()=>splitActualMoney({...input,...bad},'491.96775')).toThrow();
 }
 expect(()=>splitActualMoney({...input,amountNative:'1.00',fixedNative:'0.01',variableNative:'0.99'},'0.001')).toThrow();
 expect(()=>splitActualMoney({currency:'KMF',amountNative:'10',fixedNative:'10',variableNative:'0'},'2')).toThrow();
});

test('period expense review distinguishes absent evidence from attested zero and detects late facts',()=>{
 const base={marketId:null,periodStart:'2026-01-01',sharedOutstanding:false};
 const empty=projectPeriodExpenseEvidence({...base,facts:[]});
 expect(empty).toMatchObject({status:'REVIEW_REQUIRED',documentedVariableKmf:null});
 expect(projectPeriodExpenseEvidence({...base,facts:[],reviewHash:empty.evidenceHash})).toMatchObject({status:'REVIEWED',documentedVariableKmf:'0.00'});
 const fact={id:'f',post_id:'p',market_id:null,variable_kmf:'40.00',fixed_kmf:'60.00',total_kmf:'100.00'};
 const late=projectPeriodExpenseEvidence({...base,facts:[fact],reviewHash:empty.evidenceHash});
 expect(late).toMatchObject({status:'REVIEW_REQUIRED',documentedVariableKmf:'40.00',byPost:{p:{fixedKmf:'60.00',variableKmf:'40.00',totalKmf:'100.00'}}});
 expect(projectPeriodExpenseEvidence({...base,facts:[fact],reviewHash:late.evidenceHash})).toMatchObject({status:'REVIEWED',documentedVariableKmf:'40.00'});
 expect(projectPeriodExpenseEvidence({...base,facts:[{...fact,total_kmf:'99.99'}]}).status).toBe('NOT_RECONCILED');
});
test('result subtracts period variable exactly once, never total invoice or unallocated common costs',()=>{
 const recognition={candidateHandoffParcelCount:0,handoffParcelCount:0,pricedHandoffUnits:0,attestedUnits:0,fullyCoveredParcelCount:0,confirmedRefundCount:0};
 const fixed={recognizedKmf:60},risk={amountKmf:'0.00'};
 expect(projectGroupPeriodResult({...recognition,periodExpenseEvidence:{status:'REVIEWED',documentedVariableKmf:'40.00'}},fixed,risk)).toMatchObject({resultKmf:'-100.00',periodVariableCostKmf:'40.00',contributionKmf:'-40.00',structureKmf:'60.00'});
 expect(projectGroupPeriodResult({...recognition,periodExpenseEvidence:{status:'REVIEW_REQUIRED',documentedVariableKmf:'40.00'}},fixed,risk)).toMatchObject({resultKmf:null,reasons:['PERIOD_EXPENSE_REVIEW_INCOMPLETE']});
 expect(projectGroupPeriodResult({...recognition,periodExpenseEvidence:{status:'SHARED_VARIABLE_UNALLOCATED',documentedVariableKmf:'0.00'}},fixed,risk)).toMatchObject({resultKmf:null,reasons:['SHARED_PERIOD_VARIABLE_UNALLOCATED']});
});

test('mixed recorded balance uses the full invoice, not its fixed component twice',()=>{
 const p={acceptsPeriodActual:true,budget:{eur:'500.00'},commitments:[{remaining_eur:'40.00'}],
   structureEvidence:{amountKmf:'60.00',amountEur:'60.00',unmapped:0,crossPeriod:0,invalid:0},
   periodExpenseEvidence:{fixedKmf:'60.00',totalKmf:'100.00',amountEur:'100.00'}};
 expect(recordedPostBalance(p)).toMatchObject({recordedActualEur:'100.00',recordedAvailableEur:'360.00'});
 expect(recordedPostBalance({...p,structureEvidence:{...p.structureEvidence,amountKmf:'59.00'}})).toMatchObject({recordedAvailableEur:null});
});

test('late reuse of a period expense by a source owner blocks recognition even after review',()=>{
 const base={marketId:null,periodStart:'2026-01-01',sharedOutstanding:false};
 const facts=[{id:'p',post_id:'post',market_id:null,variable_kmf:'100.00',fixed_kmf:'0.00',total_kmf:'100.00'}];
 const x=projectPeriodExpenseEvidence({...base,facts});
 expect(projectPeriodExpenseEvidence({...base,facts,reviewHash:x.evidenceHash,operationalOverlap:true})).toMatchObject({status:'SOURCE_OVERLAP',reviewed:true});
});
