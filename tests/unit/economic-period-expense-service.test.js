'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockQuery=jest.fn(),mockRelease=jest.fn(),mockConvert=jest.fn(),mockFixed=jest.fn(),mockCharge=jest.fn();
jest.mock('../../db',()=>({getClient:async()=>({query:mockQuery,release:mockRelease})}));
jest.mock('../../services/economic-cost-write-authority',()=>({classifyActor:jest.fn(async()=>true),check:jest.fn(async()=>true)}));
jest.mock('../../services/fx-authority',()=>({...jest.requireActual('../../services/fx-authority'),convert:(...a)=>mockConvert(...a)}));
jest.mock('../../services/pricing-period-structure',()=>({recordStructureCostEvent:(...a)=>mockFixed(...a)}));
jest.mock('../../services/market-structure-charge-reference',()=>({insertStructureReference:(...a)=>mockCharge(...a)}));
const {recordPeriodPostActual,reversePeriodPostActual}=require('../../services/economic-cost-post-actual-service');
const actor={id:'actor',role:'admin'},id='b4aa1768-1f81-4e12-9b1a-2c9df13c8c24',factId='c4aa1768-1f81-4e12-9b1a-2c9df13c8c25';
const at=new Date('2026-12-01T10:00:00Z');
const input={postId:id,marketCode:null,periodStart:'2026-12-01',currency:'EUR',amountNative:'100.00',fixedNative:'60.00',variableNative:'40.00',evidenceRef:'invoice-2026-line-1',splitEvidenceRef:'Contract split',nonOverlapEvidenceRef:'Period-only invoice line reconciliation'};
const post={id,code:'PLATEFORME',center_code:'STR',family_code:'INFORMATIQUE',economic_nature:'MIXED',label:'Plateforme',structure_charge_id:null};
const ok=(rows=[])=>({rows});
let selected,prior,original,inserted;
beforeEach(()=>{
 jest.clearAllMocks();selected=post;prior=null;original=null;inserted=null;
 mockConvert.mockResolvedValue({amount_text:'491.96775',legs:[{pair:'EUR/KMF'}]});
 mockFixed.mockResolvedValue({id:'fixed-event'});
 mockCharge.mockResolvedValue({id:'fixed-charge'});
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('SELECT p.*,c.code'))return ok(selected?[selected]:[]);
  if(sql.includes('WHERE evidence_ref=$1 FOR UPDATE'))return ok(prior?[prior]:[]);
  if(sql.includes('WHERE id=$1 AND post_id=$2'))return ok(original?[original]:[]);
  if(sql.includes('SELECT now()'))return ok([{as_of:at}]);
  if(sql.includes('INSERT INTO economic_period_expense_events')){inserted=params;return ok([{id:factId}]);}
  return ok();
 });
});
test('mixed period invoice writes a single variable fact and its fixed N3 component in one transaction',async()=>{
 expect(await recordPeriodPostActual(actor,input)).toEqual({outcome:'created',fact:{id:factId}});
 expect(mockCharge).toHaveBeenCalledTimes(1);expect(mockFixed).toHaveBeenCalledTimes(1);
 expect(mockFixed.mock.calls[0][0]).toMatchObject({charge_id:'fixed-charge',amount_original:'60.0000',amount_kmf:'29518.06',evidence_ref:input.evidenceRef});
 expect(inserted.slice(0,13)).toEqual([id,null,input.periodStart,'ACCRUAL',null,'EUR','100.0000','60.0000','40.0000','49196.78','29518.06','19678.72','491.967750']);
 expect(inserted[15]).toBe('fixed-event');
 expect(mockQuery.mock.calls.at(-1)[0]).toBe('COMMIT');
});
test('variable-only period invoice has no N3 fact or invented fixed reference',async()=>{
 await recordPeriodPostActual(actor,{...input,fixedNative:'0',variableNative:'100'});
 expect(mockCharge).not.toHaveBeenCalled();expect(mockFixed).not.toHaveBeenCalled();
 expect(inserted.slice(7,12)).toEqual(['0.0000','100.0000','49196.78','0.00','49196.78']);
 expect(inserted[15]).toBeNull();
});
test('automatic, foreign, or unproved sources are rejected without writing',async()=>{
 selected={...post,code:'FRAIS_PSP',center_code:'SAL',family_code:'PAIEMENTS',economic_nature:'VARIABLE'};
 await expect(recordPeriodPostActual(actor,input)).rejects.toMatchObject({code:'economic_actual_source_required'});
 expect(mockQuery.mock.calls.at(-1)[0]).toBe('ROLLBACK');expect(mockFixed).not.toHaveBeenCalled();
 selected=null;
 await expect(recordPeriodPostActual(actor,input)).rejects.toMatchObject({status:404});
 await expect(recordPeriodPostActual(actor,{...input,nonOverlapEvidenceRef:''})).rejects.toMatchObject({status:400});
 expect(inserted).toBeNull();
});
test('exact replay uses frozen FX and refuses reuse of a document line for a changed split',async()=>{
 prior={id:factId,post_id:id,market_id:null,period_start:input.periodStart,recorded_by:actor.id,event_kind:'ACCRUAL',
  currency:'EUR',total_native:'100.0000',fixed_native:'60.0000',variable_native:'40.0000',fx_rate_to_kmf:'491.967750',
  split_evidence_ref:input.splitEvidenceRef,non_overlap_evidence_ref:input.nonOverlapEvidenceRef};
 expect(await recordPeriodPostActual(actor,input)).toMatchObject({outcome:'replayed'});
 expect(mockConvert).not.toHaveBeenCalled();
 await expect(recordPeriodPostActual(actor,{...input,fixedNative:'50',variableNative:'50'})).rejects.toMatchObject({code:'economic_actual_evidence_conflict'});
 expect(inserted).toBeNull();
});
test('reversal preserves original period, FX and amounts, and reverses the fixed component only once',async()=>{
 selected={...post,structure_charge_id:'fixed-charge'};
 original={id:factId,event_kind:'ACCRUAL',currency:'EUR',total_native:'100.0000',fixed_native:'60.0000',variable_native:'40.0000',
  total_kmf:'49196.78',fixed_kmf:'29518.06',variable_kmf:'19678.72',fx_rate_to_kmf:'491.967750',fx_legs:[],fx_as_of:at,
  fixed_event_id:'original-fixed',split_evidence_ref:input.splitEvidenceRef,non_overlap_evidence_ref:input.nonOverlapEvidenceRef};
 await reversePeriodPostActual(actor,{postId:id,marketCode:null,periodStart:input.periodStart,adjustsId:factId,evidenceRef:'credit-note-line-1'});
 expect(mockConvert).not.toHaveBeenCalled();
 expect(mockFixed.mock.calls[0][0]).toMatchObject({event_kind:'REVERSAL',adjusts_event_id:'original-fixed',amount_original:'-60.0000',amount_kmf:'-29518.06'});
 expect(inserted.slice(3,13)).toEqual(['REVERSAL',factId,'EUR','-100.0000','-60.0000','-40.0000','-49196.78','-29518.06','-19678.72','491.967750']);
});

test('Hub operating residuals use the same period authority, variable-only posts cannot create fixed facts',async()=>{
 selected={...post,code:'PERSONNEL_HUB',center_code:'LOG',family_code:'HUB'};
 expect(await recordPeriodPostActual(actor,input)).toMatchObject({outcome:'created'});
 jest.clearAllMocks();selected={...post,code:'ETIQUETTES_EMBALLAGES',center_code:'LOG',family_code:'HUB',economic_nature:'VARIABLE'};
 await expect(recordPeriodPostActual(actor,input)).rejects.toMatchObject({code:'economic_actual_split_invalid'});
 expect(mockFixed).not.toHaveBeenCalled();
 expect(await recordPeriodPostActual(actor,{...input,fixedNative:'0',variableNative:'100'})).toMatchObject({outcome:'created'});
 expect(mockFixed).not.toHaveBeenCalled();
});
