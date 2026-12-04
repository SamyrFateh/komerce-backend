'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {declarationRecovery}=require('../../public/dashboards/canonical/js/finance-accounting-workspace');
const actor='00000000-0000-4000-8000-000000000001',target='00000000-0000-4000-8000-000000000002',key='00000000-0000-4000-8000-000000000003';
const body={destination_id:target,declared_amount:100,declared_currency:'XAF',reference:'TX1',regularizes_deposit_ref:'LEG1'};
function fixture(){
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[],calls=[];let lost=false,bad=false,failRead=false;
 const fetch=async(url,o)=>{calls.push(url);let data;
  if(o.method==='POST'){posts.push({url,...o});expect(mem.size).toBe(1);if(lost){lost=false;throw Error('lost');}data={ok:true,action:'create_cash_deposit',result:{deposit_ref:'KDP-1',kind:'FINAL',amount_kmf:75,status:'pending'}};}
  else {if(failRead){failRead=false;throw Error('read');}data={market:'KM',actor_id:actor,proof:{deposit_ref:'KDP-1',kind:'FINAL',amount_kmf:'75.00',request:bad?{...body,reference:'other'}:{...body}}};}
  return {ok:true,json:async()=>data};};
 const setup=()=>declarationRecovery({storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,fetch,actor,market:'KM'});
 return {mem,posts,calls,setup,lost:()=>{lost=true;},bad:()=>{bad=true;},failRead:()=>{failRead=true;}};
}
test('déclaration persistée avant POST, reprise après perte de réponse : même corps et clé',async()=>{
 const f=fixture(),r=f.setup();f.lost();let op=r.create(body);let err;try{await r.resolve(op,async()=>{},async()=>{});}catch(e){err=e;}
 expect(err.message).toBe('lost');expect(f.mem.size).toBe(1);const next=f.setup();op=next.load();expect(op.body).toEqual(body);
 const receipt=await next.resolve(op,async()=>{},async()=>{});expect(receipt.deposit_ref).toBe('KDP-1');
 expect(f.posts.length).toBe(2);expect(f.posts[0]).toEqual(f.posts[1]);expect(f.posts[0].headers['Idempotency-Key']).toBe(key);
 expect(f.mem.size).toBe(0);
});
test('accusé conservé : lecture seulement, preuve divergente maintient le blocage',async()=>{
 const f=fixture(),r=f.setup();f.failRead();let err;try{await r.resolve(r.create(body),async()=>{},async()=>{});}catch(e){err=e;}
 expect(err.message).toBe('read');expect(r.load().receipt.deposit_ref).toBe('KDP-1');
 f.bad();const next=f.setup();try{await next.resolve(next.load(),async()=>{},async()=>{});}catch(e){err=e;}
 expect(err.message).toBe('Preuve de déclaration incohérente.');expect(f.posts.length).toBe(1);expect(f.mem.size).toBe(1);
});
test('autorité perdue avant POST, clé et contenu conservés ; montant arrondi interdit',async()=>{
 const f=fixture(),r=f.setup();const op=r.create(body);let err;try{await r.resolve(op,async()=>{},async()=>{throw Error('forbidden');});}catch(e){err=e;}
 expect(err.message).toBe('forbidden');expect(f.posts.length).toBe(0);expect(r.load().key).toBe(key);
 try{r.create({...body,declared_amount:1.001});}catch(e){err=e;}expect(err.message).toBe('Déclaration invalide.');
});

test('le stockage local ne peut être écrasé par une autre déclaration ni une décision centrale',async()=>{
 const f=fixture(),r=f.setup(),op=r.create(body);
 let err;try{r.create({...body,reference:'TX2'});}catch(e){err=e;}
 expect(err.message).toBe('Une opération de garde antérieure doit être résolue.');
 expect(r.load()).toEqual(op);
 const central='komerce:v43:custody-reversal:'+actor+':KM';
 f.mem.set(central,'pending');
 try{await r.resolve(op,async()=>{},async()=>{});}catch(e){err=e;}
 expect(err.message).toBe('Preuve locale modifiée ou autre opération en attente.');
 expect(f.posts.length).toBe(0);
 expect(r.load()).toEqual(op);
});
