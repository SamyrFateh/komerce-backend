'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {supplierRecovery}=require('../../public/dashboards/canonical/js/finance-journal-workspace');
const actor='22222222-2222-4222-8222-222222222222',payment='11111111-1111-4111-8111-111111111111',id='33333333-3333-4333-8333-333333333333';
const body={kind:'payment',currency:'USD',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2.00',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1',idempotency_key:'finance-ui:op:55555555-5555-4555-8555-555555555555'};
const receipt={...body,id,supplier_execution_payment_id:payment,recorded_by:actor,amount_currency:'12.0000',debit_amount:'45.0000',fee_amount:'2.0000',debit_at:'2026-11-27T10:00:00.000Z',amount_kmf:'6000.00',fees_kmf:'1000.00',notes:null};
function fixture(){
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[],calls=[];let lost=false,bad=false,readLost=false;
 const request=async(url,payload,headers)=>{calls.push(url);if(payload){posts.push({url,payload,headers});expect(mem.size).toBe(1);if(lost){lost=false;throw Error('lost');}return {settlement:receipt,idempotent_replay:posts.length>1};}
 if(readLost){readLost=false;throw Error('read');}return {settlement:bad?{...receipt,fee_amount:'3.0000'}:receipt};};
 const setup=()=>supplierRecovery({storage,locks:{request:async(k,o,fn)=>fn()},actor,request});
 return {mem,posts,calls,setup,lost:()=>{lost=true;},bad:()=>{bad=true;},readLost:()=>{readLost=true;}};
}
test('perte de réponse puis remontage : même paiement, preuve et montants natifs',async()=>{
 const f=fixture(),r=f.setup(),op=r.create(payment,body);f.lost();let error;
 try{await r.resolve(op,async()=>{},async()=>{});}catch(e){error=e;}
 expect(error.message).toBe('lost');expect(f.mem.size).toBe(1);
 const next=f.setup();expect(next.load()).toEqual(op);
 expect(await next.resolve(next.load(),async()=>{},async()=>{})).toEqual(receipt);
 expect(f.posts.length).toBe(2);expect(f.posts[0]).toEqual(f.posts[1]);expect(f.posts[0].headers['X-Finance-Actor']).toBe(actor);
 expect(f.calls[f.calls.length-1]).toBe('/api/purchasing/supplier-payments/'+payment+'/finance-settlements/'+id);expect(f.mem.size).toBe(0);
});
test('accusé sauvegardé : GET seul, écart des frais maintient le blocage',async()=>{
 const f=fixture(),r=f.setup();f.readLost();let error;
 try{await r.resolve(r.create(payment,body),async()=>{},async()=>{});}catch(e){error=e;}
 expect(error.message).toBe('read');expect(r.load().receipt).toEqual(receipt);
 const next=f.setup();f.bad();
 try{await next.resolve(next.load(),async()=>{},async()=>{});}catch(e){error=e;}
 expect(error.message).toBe('Preuve de règlement incohérente.');expect(f.posts.length).toBe(1);expect(f.mem.size).toBe(1);
});
test('autorité perdue avant POST, autre règlement refusé',async()=>{
 const f=fixture(),r=f.setup(),op=r.create(payment,body);let error;
 try{await r.resolve(op,async()=>{throw Error('denied');},async()=>{});}catch(e){error=e;}
 expect(error.message).toBe('denied');expect(f.posts.length).toBe(0);
 try{r.create(payment,{...body,amount_currency:'13'});}catch(e){error=e;}expect(error.message).toBe('Un règlement précédent doit être résolu.');expect(r.load()).toEqual(op);
});

test('montage V43 : un règlement en attente survit à la disparition de sa ligne de file',async()=>{
 const {mountSupplierPayments}=require('../../public/dashboards/canonical/js/finance-journal-workspace');
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const mk=tag=>({tag,children:[],listeners:{},isConnected:true,style:{},value:'',appendChild(n){this.children.push(n);return n;},replaceChildren(){for(const n of this.children.flatMap(walk))n.isConnected=false;this.children=[];},setAttribute(){},addEventListener(k,f){this.listeners[k]=f;}});
 const walk=n=>[n,...n.children.flatMap(walk)];
 let written=false;const posts=[],calls=[];
 const fetch=async(url,o)=>{calls.push(url);let data;
  if(url==='/api/auth/me')data={id:actor,role:'finance'};
  else if(url.endsWith('/session/capabilities'))data={role:'finance',financePosting:true};
  else if(url.includes('/finance-queue?'))data={payments:written?[]:[{id:payment,purchase_order_id:'po',supplier_name:'Fournisseur',payment_ref:'PAY1',currency:'USD',expected_amount:'12',recorded_amount:'0',can_record:true}],pagination:{total:written?0:1}};
  else if(o.method==='POST'){posts.push({url,...o});expect(mem.size).toBe(1);if(!written){written=true;throw Error('lost');}data={settlement:receipt,idempotent_replay:true};}
  else data={settlement:receipt};
  return {ok:true,json:async()=>data};};
 const setup=async()=>{const root=mk('div');await mountSupplierPayments({root,document:{createElement:mk},fetch,user:{role:'finance'},variant:'v43',recoveryOptions:{storage,uuid:()=> '55555555-5555-4555-8555-555555555555',locks:{request:async(k,o,fn)=>fn()},confirm:()=>true}});return root;};
 let root=await setup();const form=walk(root).find(n=>n.tag==='form');
 for(const n of walk(form).filter(n=>n.name))n.value=body[n.name];
 await form.listeners.submit({preventDefault(){}});
 expect(posts.length).toBe(1);expect(mem.size).toBe(1);
 root=await setup();expect(walk(root).filter(n=>n.tag==='form').length).toBe(0);
 await walk(root).find(n=>n.textContent==='Confirmer le même règlement').listeners.click();
 expect(posts.length).toBe(2);expect(posts[0]).toEqual(posts[1]);expect(mem.size).toBe(0);
 expect(calls.includes('/api/purchasing/supplier-payments/'+payment+'/finance-settlements/'+id)).toBe(true);
});
test('précision native non gouvernée : refus avant persistance',()=>{
 const f=fixture(),r=f.setup();let error;try{r.create(payment,{...body,debit_amount:'45.001'});}catch(e){error=e;}
 expect(error.message).toBe('Règlement invalide : vérifier les champs natifs et la preuve.');expect(f.mem.size).toBe(0);
});
