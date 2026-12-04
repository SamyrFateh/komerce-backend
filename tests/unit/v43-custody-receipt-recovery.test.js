'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {declarationRecovery}=require('../../public/dashboards/canonical/js/finance-accounting-workspace');
const actor='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002',key='00000000-0000-4000-8000-000000000003';
const marketId='00000000-0000-4000-8000-000000000004';
const cases=[
 {type:'receipt',body:{outcome:'received',received_amount:50,proof_ref:'TX1'},result:{deposit_ref:'D1',state:'ACCEPTED_PARTIAL',receipt_id:id,received_kmf:50,received_currency:'KMF',discrepancy_kmf:50}},
 {type:'receipt',body:{outcome:'refused',reason:'Refus motivé'},result:{deposit_ref:'D1',state:'REFUSED',receipt_id:id}},
 {type:'control',body:{controlled_kmf:50},result:{deposit_ref:'D1',state:'CLOSED',control_id:id,controlled_kmf:50}},
 {type:'control',body:{controlled_kmf:0,reason:'Écart constaté'},result:{deposit_ref:'D1',state:'CONTROL_REJECTED',control_id:id,controlled_kmf:0}}
];
function fixture(c){
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[],calls=[];let lost=false,bad=false,failRead=false;
 const request={actor,market:marketId,type:c.type,deposit_ref:'D1',...(c.type==='receipt'?{outcome:c.body.outcome,received_amount:c.body.received_amount??null,proof_ref:c.body.proof_ref??null,proof_url:null,reason:c.body.reason??null}:{controlled_kmf:c.body.controlled_kmf,reason:c.body.reason??null})};
 const fetch=async(url,o)=>{calls.push(url);let data;
  if(o.method==='POST'){posts.push({url,...o});expect(mem.size).toBe(1);if(lost){lost=false;throw Error('lost');}data={ok:true,action:c.type==='receipt'?'record_custody_receipt':'control_final_reception',result:c.result};}
  else {if(failRead){failRead=false;throw Error('read');}data={market:'KM',market_id:marketId,actor_id:actor,proof:{request:bad?{...request,deposit_ref:'other'}:request,result:c.result}};}
  return {ok:true,json:async()=>data};};
 const setup=()=>declarationRecovery({storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,fetch,actor,market:'KM'});
 return {mem,posts,calls,setup,lost:()=>{lost=true;},bad:()=>{bad=true;},failRead:()=>{failRead=true;}};
}
for(const c of cases){
 test(c.result.state+' : reprise exacte après perte de réponse',async()=>{
  const f=fixture(c),r=f.setup();f.lost();let error;const op=r.create(c.body,{type:c.type,depositRef:'D1'});
  try{await r.resolve(op,async()=>{},async()=>{});}catch(e){error=e;}
  expect(error.message).toBe('lost');expect(f.mem.size).toBe(1);
  const next=f.setup();expect(next.load()).toEqual(op);
  expect(await next.resolve(next.load(),async()=>{},async()=>{})).toEqual(c.result);
  expect(f.posts.length).toBe(2);expect(f.posts[0]).toEqual(f.posts[1]);expect(f.posts[0].url.endsWith('/custody/D1/'+c.type)).toBe(true);
  expect(f.calls[f.calls.length-1].endsWith('/custody/'+c.type+'/operation/'+key)).toBe(true);expect(f.mem.size).toBe(0);
 });
 test(c.result.state+' : après accusé, GET seul ; divergence conserve preuve',async()=>{
  const f=fixture(c),r=f.setup();f.failRead();let error;
  try{await r.resolve(r.create(c.body,{type:c.type,depositRef:'D1'}),async()=>{},async()=>{});}catch(e){error=e;}
  expect(error.message).toBe('read');expect(r.load().receipt).toEqual(c.result);
  const next=f.setup();f.bad();
  try{await next.resolve(next.load(),async()=>{},async()=>{});}catch(e){error=e;}
  expect(error.message).toBe('Preuve du geste de garde incohérente.');expect(f.posts.length).toBe(1);expect(f.mem.size).toBe(1);
 });
}
test('acteur/capacité relus avant POST ; autre geste bloqué',async()=>{
 const f=fixture(cases[0]),r=f.setup(),op=r.create(cases[0].body,{type:'receipt',depositRef:'D1'});let error;
 try{await r.resolve(op,async()=>{},async p=>{expect(p.type).toBe('receipt');throw Error('denied');});}catch(e){error=e;}
 expect(error.message).toBe('denied');expect(f.posts.length).toBe(0);
 try{r.create({controlled_kmf:50},{type:'control',depositRef:'D1'});}catch(e){error=e;}
 expect(error.message).toBe('Une opération de garde antérieure doit être résolue.');expect(r.load()).toEqual(op);
});
