'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {declarationRecovery}=require('../../public/dashboards/canonical/js/finance-accounting-workspace');
const actor='00000000-0000-4000-8000-000000000001',marketId='00000000-0000-4000-8000-000000000002',key='00000000-0000-4000-8000-000000000003',ref='KDP-000001';
for(const c of [{type:'verify',body:{},status:'verified',note:null},{type:'dispute',body:{reason:'Motif réel'},status:'disputed',note:'Motif réel'}]){
 const result={deposit_ref:ref,status:c.status,verified_at:'2026-12-03T10:00:00.000Z'};
 const request={actor,market:marketId,deposit_ref:ref,target:c.status,note:c.note};
 function fixture(){
  const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  const posts=[],calls=[];let lost=false,bad=false,readLost=false;
  const fetch=async(url,o)=>{calls.push(url);let data;
   if(o.method==='POST'){posts.push({url,...o});expect(mem.size).toBe(1);if(lost){lost=false;throw Error('lost');}data={ok:true,action:c.type==='verify'?'verify_cash_deposit':'dispute_cash_deposit',result};}
   else{if(readLost){readLost=false;throw Error('read');}data={market:'KM',market_id:marketId,actor_id:actor,proof:{request:bad?{...request,note:'other'}:request,result}};}
   return {ok:true,json:async()=>data};};
  const setup=()=>declarationRecovery({storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,fetch,actor,market:'KM'});
  return {mem,posts,calls,setup,lost:()=>{lost=true;},bad:()=>{bad=true;},readLost:()=>{readLost=true;}};
 }
 test(c.type+' : perte de réponse puis reprise exacte, même preuve historique',async()=>{
  const f=fixture(),r=f.setup(),op=r.create(c.body,{type:c.type,depositRef:ref});f.lost();let error;
  try{await r.resolve(op,async()=>{},async()=>{});}catch(e){error=e;}
  expect(error.message).toBe('lost');expect(f.mem.size).toBe(1);
  const next=f.setup();expect(next.load()).toEqual(op);
  expect(await next.resolve(next.load(),async()=>{},async p=>{expect(p.type).toBe(c.type);})).toEqual(result);
  expect(f.posts.length).toBe(2);expect(f.posts[0]).toEqual(f.posts[1]);expect(f.posts[0].url.endsWith('/deposits/'+ref+'/'+c.type)).toBe(true);
  expect(f.calls[f.calls.length-1].endsWith('/deposits/review/operation/'+key)).toBe(true);expect(f.mem.size).toBe(0);
 });
 test(c.type+' : accusé conservé, divergence de preuve et refus de capacité sans POST supplémentaire',async()=>{
  const f=fixture(),r=f.setup();f.readLost();let error;
  try{await r.resolve(r.create(c.body,{type:c.type,depositRef:ref}),async()=>{},async()=>{});}catch(e){error=e;}
  expect(error.message).toBe('read');expect(r.load().receipt).toEqual(result);
  const next=f.setup();f.bad();
  try{await next.resolve(next.load(),async()=>{},async()=>{});}catch(e){error=e;}
  expect(error.message).toBe('Preuve du geste de garde incohérente.');expect(f.posts.length).toBe(1);expect(f.mem.size).toBe(1);
  try{await next.resolve(next.load(),async()=>{},async()=>{throw Error('denied');});}catch(e){error=e;}
  expect(error.message).toBe('denied');expect(f.posts.length).toBe(1);
 });
}
