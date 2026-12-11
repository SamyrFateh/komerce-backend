/** @komerce-arch-lite
 * @role g6-local-campaign-contract-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Verify local campaign inventory, fail-closed dispatch and shared stock contracts.
 * @impact-areas recette, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {expand,coverage,assertReady}=require('../../scripts/recette/local/campaign-registry');
const {exactLocalPickupOrders,exactLocalScan,pickActorScope}=require('../../scripts/recette/local/campaign-local-stock');
describe('local campaign scope',()=>{
 test('all 46 identities, explicit market aliases, configurations and branches',()=>{
  const cells=expand();
  expect(new Set(cells.map(c=>c.id)).size).toBe(46);
  expect(new Set(cells.map(c=>c.key)).size).toBe(cells.length);
  expect(cells).toEqual(expect.arrayContaining([
   expect.objectContaining({key:'M04-C03-CM',profile:'M01',market:'CM'}),
   expect.objectContaining({key:'M05-C02-CG',profile:'M01',market:'CG'}),
   expect.objectContaining({key:'M06-C04-KM',ready:true,binding:'BOUND_TECHNICAL'}),
   expect.objectContaining({key:'N05-SOI_INCOMPLETE-CM',profile:'N05'}),
   expect.objectContaining({key:'N26-N26b-CG',profile:'N26b'}),
   expect.objectContaining({key:'N39-N39F3-KM',profile:'N39F3'})
  ]));
  expect(coverage(cells).execution_authorized).toBe(false);
  expect(assertReady(cells)).toBe(true);
  expect(()=>assertReady([{...cells[0],ready:false}])).toThrow('LOCAL_CAMPAIGN_ADAPTERS_INCOMPLETE');
 });
 test('local technical connections are not staging certification',()=>{
  const c=coverage();
  expect(c.proof_scope).toBe('WIRING_ONLY_NOT_EXECUTION');
  expect(c.byScenario.find(x=>x.id==='M02')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N09')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N28')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N30')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N33')).toMatchObject({required:3,bound:3});
  for(const id of ['M01','M04','M05','N37'])expect(c.byScenario.find(x=>x.id===id)).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N35')).toMatchObject({required:3,bound:3,partial:0});
  expect(c.byScenario.find(x=>x.id==='N38')).toMatchObject({required:3,bound:3,partial:0});
  expect(c.byScenario.find(x=>x.id==='N27')).toMatchObject({required:3,bound:3,partial:0});
  expect(c.byScenario.find(x=>x.id==='N26')).toMatchObject({required:6,bound:6,partial:0,unbound:0});
  expect(c.byScenario.find(x=>x.id==='N39')).toMatchObject({required:9,bound:9});
  expect(c.byScenario.find(x=>x.id==='M03')).toMatchObject({required:1,bound:1});
  expect(c.byScenario.find(x=>x.id==='N10')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N36')).toMatchObject({required:3,bound:3});
  expect(c.byScenario.find(x=>x.id==='N31')).toMatchObject({required:3,bound:3,partial:0});
 });
});
describe('stock exact pickup contract',()=>{
 const order={id:'order',reference:'KM-IT01-ASNLQ00'},unit={article_reference:'KM-IT01-ASNLQ01',article_short_reference:'ASNLQ01'};
 const response={refused:false,scanned:1,orders:[{...order,available:1,scanned:1,article_references:[{...unit,local_unit:true,selected:true}]}]};
 test('scan response intentionally does not carry sessionId',()=>{
  expect(exactLocalScan(response,order,unit)).toBe(true);
  expect(exactLocalPickupOrders(response,order,unit,0)).toBe(false);
  expect(exactLocalScan({...response,scanned:0},order,unit)).toBe(false);
  expect(exactLocalScan({...response,refused:true},order,unit)).toBe(false);
  expect(exactLocalScan({...response,orders:[{...response.orders[0],article_references:[{...unit,selected:true,local_unit:false}]}]},order,unit)).toBe(false);
 });
 test('actor selection requires both vault entries and a database-proved pair',()=>{
  const row={user_id:'u',relais_id:'r',agent_id:'a',client_email:'buyer@komerce.test',agent_email:'agent@komerce.test'};
  const vault={'buyer@komerce.test':{password:'test'},'agent@komerce.test':{password:'test'}};
  expect(pickActorScope([row],vault,'CM')).toEqual(row);
  expect(()=>pickActorScope([row],{'buyer@komerce.test':vault['buyer@komerce.test']},'CM')).toThrow('LOCAL_STOCK_VAULT_PAIR_MISSING_CM');
 });
});

describe('existing durable journal admits explicitly bound canonical profiles without weakening M06',()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const journal=require('../../scripts/recette/local/recipe-journal');
 test('new M02 market context is exact and checkpoints cannot be repeated',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g6-campaign-journal-')),dir=path.join(root,'journal');
  const context={contract:'G6-LOCAL-CANONICAL-v2',cell_key:'M02-CM',scenario_id:'M02',market:'CM',run_id:'5fc6b159-ae93-4cb4-97c5-0215a1379eab',sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24),environment:'LOCAL_TEST_ONLY',production_permitted:false};
  try{
   expect(()=>journal.create(path.join(root,'invalid'),{...context,cell_key:'M02-KM'})).toThrow('LOCAL_JOURNAL_PROFILE_NOT_BOUND');
   expect(()=>journal.create(path.join(root,'legacy-invalid'),{...context,contract:undefined,cell_key:undefined})).toThrow('LOCAL_JOURNAL_PROFILE_NOT_BOUND');
   const state=journal.create(dir,context);expect(state.next_stage).toBe('BUYER');
   const intent=journal.prepare(dir,context,'BUYER');
   expect(()=>journal.prepare(dir,context,'BUYER')).toThrow('LOCAL_RECONCILIATION_REQUIRED');
   const order={order_id:'d8dafb87-cad3-49b8-a469-f739a6685126',order_reference:'CM-IT01-ASNLQ00'};
   expect(journal.recordReadback(dir,context,{stage_id:'BUYER',intent_id:intent.intent_id,order,evidence_sha256:'c'.repeat(64)}).next_stage).toBe('RELAY_CASH');
   expect(()=>journal.prepare(dir,context,'BUYER')).toThrow('LOCAL_STAGE_REPLAY_OR_OUT_OF_ORDER');
   expect(()=>journal.inspect(dir,{...context,market:'KM'})).toThrow();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});

test('N30 projection requires simulated order, one KPI and a valid window',()=>{
 const {projectDashboardTruth:project}=require('../../scripts/recette/local/campaign-local-stock');
 const detail={order:{status:'available',payment:{status:'paid',total_kmf:100},simulation_scope:'G6-LOCAL'},summary:{items:1,quantity:1,parcels:1}};
 const dashboard={kpis:[{key:'ca_encaisse',value:200}],period_definition:{from:'2026-12-01T00:00:00Z',to:'2026-12-08T00:00:00Z'}};
 expect(project(detail,dashboard,'G6-LOCAL').commerce.ca_value).toBe(200);
 expect(()=>project({...detail,order:{...detail.order,simulation_scope:null}},dashboard,'G6-LOCAL')).toThrow('LOCAL_N30_SIMULATION_SCOPE_DRIFT');
 expect(()=>project(detail,{...dashboard,kpis:[...dashboard.kpis,...dashboard.kpis]},'G6-LOCAL')).toThrow('LOCAL_N30_COMMERCIAL_KPI_MISSING_OR_AMBIGUOUS');
 expect(()=>project(detail,{...dashboard,period_definition:{from:'bad',to:'bad'}},'G6-LOCAL')).toThrow('LOCAL_N30_KPI_WINDOW_INVALID');
});

test('N28 rejects phantom or duplicate collection effects',()=>{
 const {assertN28State}=require('../../scripts/recette/local/campaign-local-stock');
 const open={order_status:'available',session_status:'OPEN',scans:0,unit_count:1,collected_units:0};
 const consumed={order_status:'collected',session_status:'CONSUMED',scans:1,unit_count:1,collected_units:1};
 expect(assertN28State(open,false)).toBe(true);expect(assertN28State(consumed,true)).toBe(true);
 expect(()=>assertN28State({...open,scans:1},false)).toThrow('LOCAL_N28_PG_STATE_DRIFT');
 expect(()=>assertN28State({...consumed,scans:2},true)).toThrow('LOCAL_N28_PG_STATE_DRIFT');
 expect(()=>assertN28State({...consumed,session_status:'OPEN'},true)).toThrow('LOCAL_N28_PG_STATE_DRIFT');
});

test('N37 requires actual PDF owner download, two other actors and anonymous denial',()=>{
 const {assertDocumentAccess}=require('../../scripts/recette/local/campaign-import-final');
 const downloads=[{type:'invoice',http:200,pdf:true},{type:'pickup_proof',http:200,pdf:true}],owner={list_http:200,downloads};
 const refused=downloads.map(x=>({...x,http:403,pdf:false})),other={list_http:200,count:0,downloads:refused},anonymous=downloads.map(x=>({type:x.type,http:401}));
 expect(assertDocumentAccess(owner,[other,other],anonymous)).toBe(true);
 expect(()=>assertDocumentAccess(owner,[other,{...other,count:1}],anonymous)).toThrow('LOCAL_N37_FOREIGN_DOCUMENT_DISCLOSURE');
 expect(()=>assertDocumentAccess(owner,[other,other],[{http:200},{http:401}])).toThrow('LOCAL_N37_ANONYMOUS_DOCUMENT_DISCLOSURE');
});

test('N39 shared cancellation rejects silent mutations and wrong phase',()=>{
 const {assertCancelBoundary}=require('../../scripts/recette/local/campaign-import-final');
 const before={status:'ordered',commitments:0,active_lines:1,credits:0,refunds:0,psp_intents:0};
 const after={...before,status:'cancelled',active_lines:0,credits:1,refunds:1};
 expect(assertCancelBoundary('N39F1',before,after,{http:200,request_sent:true})).toBe(true);
 const committed={...before,commitments:1},refusal={http:422,request_sent:true,message_visible:true};
 expect(assertCancelBoundary('N39F2',committed,committed,refusal)).toBe(true);
 expect(assertCancelBoundary('N39F3',committed,committed,refusal)).toBe(true);
 expect(()=>assertCancelBoundary('N39F2',committed,{...committed,credits:1},refusal)).toThrow('LOCAL_N39_REFUSAL_EFFECT_DRIFT');
 expect(()=>assertCancelBoundary('N39F3',committed,{...committed,active_lines:0},refusal)).toThrow('LOCAL_N39_REFUSAL_EFFECT_DRIFT');
});

test('N31 reuses same-market F1 proof exactly once, never a foreign or stale refund',()=>{
 const {executionOrder,expand}=require('../../scripts/recette/local/campaign-registry');const cells=executionOrder(expand());
 for(const market of ['KM','CM','CG'])expect(cells.findIndex(c=>c.profile==='N39F1'&&c.market===market)).toBeLessThan(cells.findIndex(c=>c.profile==='N31'&&c.market===market));
 expect(new Set(cells.map(c=>c.key)).size).toBe(cells.length);
 const {joinFxRefundProof}=require('../../scripts/recette/local/campaign-import-final');
 const identity={sha:'a',db_fingerprint:'b'},common={...identity,market:'CM',external_effects:false},fx={display_currency:'XAF',display_total:100,refunds:0,snapshot_keys:['eur_rate']};
 const local={...common,scenario_id:'N31',verdict:'LOCAL_N31_DISPLAY_SNAPSHOT_4_OF_4',order:{id:'local'},steps:[{id:'N31_FX_SNAPSHOT_ORACLE',proof:{oracle:fx}}]};
 const refund={...common,scenario_id:'N39F1',verdict:'LOCAL_N39F1_CANCEL_TECHNICAL_ONLY',order:{id:'refund'},cancellation:{fx_before:fx,fx_snapshot_unchanged:true,display_currency:'XAF',display_total:100,oracle:{wallet_amount:100,currency:'XAF',wallet_credits:1,psp_intents:0},after:{refunds:1,status:'cancelled'},finance:{cohort_violations:0}}};
 expect(joinFxRefundProof(local,refund,identity,'CM')).toMatchObject({snapshot_unchanged:true,wallet_amount:100});
 expect(()=>joinFxRefundProof(local,{...refund,market:'CG'},identity,'CM')).toThrow('LOCAL_N31_SHARED_REFUND_SCOPE');
 expect(()=>joinFxRefundProof(local,{...refund,cancellation:{...refund.cancellation,fx_snapshot_unchanged:false}},identity,'CM')).toThrow('LOCAL_N31_REFUND_SNAPSHOT_OR_CURRENCY_DRIFT');
});

test('M03 import ordinal subset must exclude exactly the previously collected local unit',()=>{
 const {importOrdinalScope}=require('../../scripts/recette/local/campaign-import-departure');
 expect(importOrdinalScope([1,3,4],3,2)).toBe(true);
 expect(importOrdinalScope([2,3,4],3,1)).toBe(true);
 expect(importOrdinalScope([1,2,3],3)).toBe(true);
 expect(importOrdinalScope([1,2,3],3,2)).toBe(false);
 expect(importOrdinalScope([2,2,4],3,1)).toBe(false);
});

test('remaining cells have exact actionable blockers without changing readiness',()=>{
 const {closureReport,expand}=require('../../scripts/recette/local/campaign-registry');const r=closureReport();
 expect(r.fully_bound_scenarios).toBe(46);expect(r.bound_cells).toBe(149);expect(r.unclassified).toEqual([]);
 expect(r.blockers).toEqual([]);
 expect(expand().filter(x=>x.profile==='N34')).toHaveLength(3);
 expect(expand().filter(x=>x.profile==='N34').every(x=>x.module==='./campaign-n34-source'&&x.ready)).toBe(true);
 expect(r.blockers.flatMap(x=>x.cells).sort()).toEqual(expand().filter(x=>!x.ready).map(x=>x.key).sort());
 expect(r.execution_authorized).toBe(false);
});
test('N35 persisted N1/N2 contribution and floor independently reconcile, excluding N3',()=>{
 const {assertEconomicSnapshot}=require('../../scripts/recette/local/campaign-import-final');
 const classify=x=>({freight:'variable_actual',risk_provision:'provision',fixed_overhead:'structure_legacy'})[x]||'unknown';
 const r={item_id:'i',imputation_id:'p',order_id:'o',snapshot_order_id:'o',product_id:'p',snapshot_product_id:'p',quantity:1,snapshot_quantity:1,pricing_source:'pricing-engine',n1:'50.00',n2:'10.00',n3:null,variable_total:'60.00',sale_total:'100.00',margin:'40.00',unit_price:'100.00',cost_types:['freight'],cost_breakdown:{landed_relay:{product_purchase:30,sourcing:0,hub:0,packaging:0,freight:20,customs:0,port_transitary:0,local_distribution:0,relay:0},business:{payment:8,risk_provision:2,fixed_overhead:999},minimum_safe_floor:{schema:'N1_N2_MINIMUM_SAFE_V1',authority:'ECONOMIC_REFERENCE_NOT_MARKET_DECISION',fixed_structure_in_price:false,n1_unit_kmf:50,n2_unit_kmf:10,variable_unit_kmf:60,safety_margin_pct:10,minimum_safe_unit_kmf:70,safety_buffer_unit_kmf:6,rounding_adjustment_unit_kmf:4}}};
 expect(assertEconomicSnapshot([r],60,classify)).toMatchObject({n3_in_order:false,contribution_kmf:40,floor_total_equals_detail:true,minimum_safe_floor_total_kmf:70});
 expect(()=>assertEconomicSnapshot([{...r,n3:1}],60,classify)).toThrow('LOCAL_N35_N3_OR_INCOMPLETE_SNAPSHOT');
 expect(()=>assertEconomicSnapshot([{...r,cost_types:['fixed_overhead']}],60,classify)).toThrow('LOCAL_N35_STRUCTURE_IN_ORDER_COST');
 expect(()=>assertEconomicSnapshot([{...r,margin:'60.00'}],60,classify)).toThrow('LOCAL_N35_N1_N2_CONTRIBUTION_DRIFT');
 expect(()=>assertEconomicSnapshot([r],61,classify)).toThrow('LOCAL_N35_ORDER_ESTIMATE_DRIFT');
 expect(()=>assertEconomicSnapshot([{...r,cost_breakdown:null}],60,classify)).toThrow('LOCAL_N35_FLOOR_DETAIL_MISSING');
 expect(()=>assertEconomicSnapshot([{...r,cost_breakdown:{...r.cost_breakdown,minimum_safe_floor:{...r.cost_breakdown.minimum_safe_floor,minimum_safe_unit_kmf:80}}}],60,classify)).toThrow('LOCAL_N35_FLOOR_SUM_DRIFT');
});


test('C04 selects three distinct qualified manual suppliers and refuses synthetic central Hub or API sources',()=>{
 const {selectQualifiedC04,groupPurchaseLines,checkC04Admission}=require('../../scripts/recette/local/campaign-import-basket');
 const row=(n,over={})=>({product_id:'p'+n,product_ref:'P'+n,sku_id:'sku'+n,supplier_id:'s'+n,supplier_platform:'local',supplier_unit_ref:'u'+n,supplier_currency:'AED',supplier_unit_price:25,unit_price:10000,available:3,qualified:true,...over});
 const basket=selectQualifiedC04([row(0,{system_key:'central_hub'}),row(1),row(2),row(3,{supplier_platform:'whatsapp'}),row(4,{supplier_platform:'cj'})]);
 expect(basket.map(x=>x.supplier_id)).toEqual(['s1','s2','s3']);
 const lines=basket.map((x,i)=>({id:'line'+i,order_id:'order',market:'KM',supplier_id:x.supplier_id,product_sku_id:x.sku_id,quantity:1,supplier_unit_ref:x.supplier_unit_ref,purchase_order_id:null,procurement_hub_ref:'DXB'}));
 expect(groupPurchaseLines(lines,basket,'order','KM')).toHaveLength(3);
 const guard=require('../../services/g6-local-recipe-scope-guard');
 expect(checkC04Admission(basket,guard)).toMatchObject({status:'BLOCKED',execution_authorized:false,decisions:basket.map(x=>({sku_id:x.sku_id,provider:x.supplier_platform,admitted:false,code:'LOCAL_RECIPE_FIXED_QUOTE_REQUIRED'}))});
 expect(()=>selectQualifiedC04([row(1),row(2,{supplier_id:'s1'}),row(3)])).toThrow('LOCAL_C04_THREE_QUALIFIED_SELLERS_REQUIRED');
 expect(()=>selectQualifiedC04([row(1),row(2),row(3,{qualified:false})])).toThrow('LOCAL_C04_THREE_QUALIFIED_SELLERS_REQUIRED');
});


test('N38 requires the actual targeted test to pass, not a skipped or unrelated suite',()=>{
 const {assertJestProof}=require('../../scripts/recette/local/campaign-n38-integration');
 const title='N38 : panne PDF post-commit, preuve en erreur détectée puis reprise sur le même scan';
 const proof={success:true,numPassedTests:1,numFailedTests:0,numFailedTestSuites:0,testResults:[{assertionResults:[{title,status:'passed'}]}]};
 expect(assertJestProof(proof)).toBe(true);
 expect(()=>assertJestProof({...proof,numPassedTests:0})).toThrow('LOCAL_N38_INTEGRATION_NOT_PROVEN');
 expect(()=>assertJestProof({...proof,testResults:[{assertionResults:[{title,status:'pending'}]}]})).toThrow('LOCAL_N38_INTEGRATION_NOT_PROVEN');
 expect(()=>assertJestProof({...proof,testResults:[{assertionResults:[{title:'other',status:'passed'}]}]})).toThrow('LOCAL_N38_INTEGRATION_NOT_PROVEN');
});


test('current C04 is separate from the historical staging fixture plan',()=>{
 const m=require('../../docs/recette/scenarios/M06.json');
 expect(m.binding_status).toBe('NOT_BOUND');
 expect(m.fixture_plan.contract_status).toBe('HISTORICAL_STAGING_PLAN_NOT_CURRENT_C04');
 expect(m.local_fixture_plan).toMatchObject({configuration:'C04',status:'BOUND_TECHNICAL_NOT_EXECUTED',basket:{distinct_products:3,distinct_qualified_sellers:3,central_hub_is_seller:false},purchase_orders:{count:3,commitment_authorizations:3,supplier_payment_authorizations:3,external_payment:false},runtime_admission:{status:'OPT_IN_EXACT_SYNTHETIC_SET_REQUIRED',execution_authorized:false},historical_orders_replay:false});
});


test('N34 API refusal and business snapshots fail closed; no false successful deletion',()=>{
 const {assertRefusal,assertUnchanged}=require('../../scripts/recette/local/campaign-n34-source');
 const r={status:409,code:'CENTRAL_HUB_SUPPLIER_IMMUTABLE'};
 expect(()=>assertRefusal(r,1,0)).not.toThrow();
 for(const a of [[{...r,status:200},1,0],[{...r,code:'OTHER'},1,0],[r,2,0],[r,1,1]])expect(()=>assertRefusal(...a)).toThrow('LOCAL_N34_DELETE_NOT_REFUSED');
 expect(()=>assertUnchanged({po_count:1},{po_count:1})).not.toThrow();
 expect(()=>assertUnchanged({po_count:1},{po_count:2})).toThrow('LOCAL_N34_BUSINESS_EFFECT_DRIFT');
});


test('global campaign fence survives failure and SHA changes: no automatic replay',()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const {campaignFencePath,reserveCampaign}=require('../../scripts/recette/local/campaign-registry');
 const cache=fs.mkdtempSync(path.join(os.tmpdir(),'g6-campaign-fence-'));
 const identity={sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24)};
 const out=path.join(cache,'g6-local-campaign-first','campaign.json');
 try{
  const fence=reserveCampaign(cache,identity,out);
  expect(fence).toBe(campaignFencePath(cache,identity.db_fingerprint));
  expect(JSON.parse(fs.readFileSync(fence,'utf8'))).toEqual({...identity,report:out,automatic_replay:false});
  expect(()=>reserveCampaign(cache,identity,out)).toThrow('LOCAL_CAMPAIGN_ALREADY_STARTED_RECONCILE_FIRST');
  expect(()=>reserveCampaign(cache,{...identity,sha:'c'.repeat(40)},out)).toThrow('LOCAL_CAMPAIGN_ALREADY_STARTED_RECONCILE_FIRST');
  expect(()=>campaignFencePath(cache,'invalid')).toThrow('LOCAL_CAMPAIGN_CACHE_OR_FINGERPRINT_INVALID');
 }finally{fs.rmSync(cache,{recursive:true,force:true});}
});
