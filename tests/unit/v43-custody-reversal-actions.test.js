'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const api=require('../../scripts/v43-front/custody-reversal-actions');
const actor='00000000-0000-4000-8000-000000000001',target='00000000-0000-4000-8000-000000000002',reversal='00000000-0000-4000-8000-000000000003',key='00000000-0000-4000-8000-000000000004';
const state={role:'admin',market:'KM',scopes:['KM'],caps:{role:'admin',destinations:['cash']}};
const walk=n=>[n,...n.children.flatMap(walk)];
const mk=tag=>({tag,children:[],listeners:{},isConnected:true,value:'',appendChild(n){this.children.push(n);return n},replaceChildren(){for(const n of this.children.flatMap(walk))n.isConnected=false;this.children=[]},setAttribute(){},addEventListener(k,f){this.listeners[k]=f}});
function fixture(kind){
 const receipt=kind!=='LOSS',t={target_id:target,kind,deposit_ref:receipt?'D1':null,holder_id:receipt?null:actor,amount_kmf:'100.00',remaining_kmf:'25.00'};
 const proof={reversal_id:reversal,target_id:target,actor_id:actor,kind:receipt?'REVERSAL':'LOSS_REVERSAL',deposit_ref:t.deposit_ref,amount_kmf:'25.00',reason:'Correction motivée'};
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[],calls=[];let committed=false,losePost=false,loseProof=false,actorNow=actor,proofReason=proof.reason;
 const fetch=async(url,o)=>{
  calls.push({url,...o});let data;
  if(o.method==='POST'){
   posts.push({url,...o});expect(mem.size).toBe(1);committed=true;
   if(losePost){losePost=false;throw Error('Réponse perdue');}
   data={ok:true,action:receipt?'reverse_custody_receipt':'reverse_custody_loss',result:{reversal_id:reversal,amount_kmf:25,...receipt?{deposit_ref:'D1'}:{}}};
  }else if(url.includes('?reversal_id=')){
   if(loseProof){loseProof=false;throw Error('Lecture perdue');}
   data={market:'KM',actor_id:actorNow,proof:{...proof,reason:proofReason}};
  }else if(url.endsWith('/custody/reversals'))data={market:'KM',actor_id:actorNow,truncated:false,targets:committed?[]:[t]};
  else data={scope:{code:'KM'},custody:{holders:[],transfers:[]}};
  return {ok:true,json:async()=>data};
 };
 const setup=async()=>{const root=mk('div');const mounted=await api.mount({root,document:{createElement:mk},fetch,state,storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});return {root,mounted,button:label=>walk(root).find(n=>n.tag==='button'&&n.textContent===label)};};
 const start=async x=>{const fields=walk(x.root).filter(n=>n.tag==='input');fields[0].value='25';fields[1].value=proof.reason;await x.button('Enregistrer la contre-écriture').listeners.click();};
 return {setup,start,posts,calls,mem,losePost:()=>{losePost=true;},loseProof:()=>{loseProof=true;},changeActor:()=>{actorNow=target;},badProof:()=>{proofReason='Autre motif';}};
}
for(const kind of ['RECEIVED','CONTROL','LOSS']){
 test(kind+' : perte de réponse puis nouveau montage, même correction même si cible disparue',async()=>{
  const f=fixture(kind);f.losePost();let x=await f.setup();await f.start(x);expect(x.mounted.pending()).toBe(true);
  x=await f.setup();expect(f.posts.length).toBe(1);expect(x.button('Enregistrer la contre-écriture')).toBe(undefined);
  await x.button('Reprendre la même correction').listeners.click();
  expect(f.posts.length).toBe(2);expect(f.posts[0]).toEqual(f.posts[1]);
  expect(f.posts[0].headers['X-Custody-Actor']).toBe(actor);
  expect(JSON.parse(f.posts[0].body)).toEqual({...(kind==='LOSS'?{}:{receipt_id:target}),amount_kmf:'25.00',reason:'Correction motivée'});
  expect(f.posts[0].url.endsWith(kind==='LOSS'?'/losses/'+target+'/reversal':'/D1/reversal')).toBe(true);
  expect(f.mem.size).toBe(0);expect(x.mounted.pending()).toBe(false);
 });
}
test('accusé conservé : relecture GET seule, preuve divergente garde le verrou',async()=>{
 const f=fixture('LOSS');f.loseProof();let x=await f.setup();await f.start(x);
 expect(x.mounted.pending()).toBe(true);expect(JSON.parse([...f.mem.values()][0]).reversalId).toBe(reversal);
 x=await f.setup();f.badProof();await x.button('Relire la contre-écriture').listeners.click();
 expect(f.posts.length).toBe(1);expect(f.mem.size).toBe(1);expect(x.mounted.pending()).toBe(true);
});
test('acteur changé sur le montage existant : refus avant deuxième POST',async()=>{
 const f=fixture('CONTROL');f.losePost();const x=await f.setup();await f.start(x);f.changeActor();
 await x.button('Reprendre la même correction').listeners.click();
 expect(f.posts.length).toBe(1);expect(x.mounted.pending()).toBe(true);
});
test('rôle et marché stricts',()=>{
 expect(api.eligible(state)).toBe(true);expect(api.eligible({...state,role:'market_operator'})).toBe(false);expect(api.eligible({...state,market:'CM'})).toBe(false);
});

test('un bouton ancien ne reprend pas une autre correction enregistrée par un autre onglet',async()=>{
 const f=fixture('LOSS');f.losePost();const x=await f.setup();await f.start(x);
 const storeKey=[...f.mem.keys()][0],old=JSON.parse(f.mem.get(storeKey));
 f.mem.set(storeKey,JSON.stringify({...old,key:'00000000-0000-4000-8000-000000000005',reason:'Autre correction'}));
 await x.button('Reprendre la même correction').listeners.click();
 expect(f.posts.length).toBe(1);expect(x.mounted.pending()).toBe(true);
 expect(walk(x.root).some(n=>typeof n.textContent==='string'&&n.textContent.includes('Autre correction'))).toBe(true);
});

test('déclaration de perte : même poste et clé après perte de réponse, aucune seconde déclaration',async()=>{
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[];let committed=false,first=true;
 const fetch=async(url,o)=>{let data;
  if(o.method==='POST'){posts.push({url,...o});expect(mem.size).toBe(1);committed=true;if(first){first=false;throw Error('Réponse perdue');}
   data={ok:true,action:'decide_custody_loss',result:{loss_id:reversal,holder_id:target,amount_kmf:25}};
  }else if(url.endsWith('/custody/reversals'))data={market:'KM',actor_id:actor,truncated:false,targets:[]};
  else if(url.endsWith('/custody/losses/'+reversal))data={market:'KM',actor_id:actor,proof:{loss_id:reversal,holder_id:target,actor_id:actor,kind:'LOSS',deposit_ref:null,amount_kmf:'25.00',reason:'Perte documentée'}};
  else data={scope:{code:'KM'},custody:{holders:committed?[]:[{holder_id:target,full_name:'Détenteur',balance_kmf:25}],transfers:[]}};
  return {ok:true,json:async()=>data};};
 const setup=async()=>{const root=mk('div');const mounted=await api.mount({root,document:{createElement:mk},fetch,state,storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});return {root,mounted,button:label=>walk(root).find(n=>n.tag==='button'&&n.textContent===label)};};
 let x=await setup();const fields=walk(x.root).filter(n=>n.tag==='input');fields[0].value='25';fields[1].value='Perte documentée';
 await x.button('Enregistrer la perte').listeners.click();expect(x.mounted.pending()).toBe(true);
 x=await setup();expect(x.button('Enregistrer la perte')).toBe(undefined);
 await x.button('Reprendre la même correction').listeners.click();expect(posts.length).toBe(2);expect(posts[0]).toEqual(posts[1]);
 expect(JSON.parse(posts[0].body)).toEqual({holder_id:target,amount_kmf:'25.00',reason:'Perte documentée'});
 expect(posts[0].url.endsWith('/custody/losses')).toBe(true);expect(mem.size).toBe(0);
});

test('clôture centrale : réponse perdue puis preuve exacte, aucune contre-écriture',async()=>{
 const marketId='00000000-0000-4000-8000-000000000005';
 const op={actor,market:'KM',key,target,kind:'LOSS',depositRef:null,amount:'25.00',reason:'Correction motivée',reversalId:null};
 const storageKey='komerce:v43:custody-reversal:'+actor+':KM';
 const mem=new Map([[storageKey,JSON.stringify(op)]]),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const request={type:'reverse_loss',target,content:{amount_kmf:'25.00',reason:'Correction motivée'}};
 const terminal={market:'KM',terminal:{status:'CLOSED_NOT_EXECUTED',operation_key:key,actor_id:actor,market_id:marketId,request,closed_at:'2026-12-04T00:00:00Z'}};
 const posts=[],root=mk('div');
 const fetch=async(url,o)=>{
  if(o.method==='POST'){posts.push({url,...o});if(posts.length===1)throw Error('lost');return {ok:true,json:async()=>posts.length===2?{...terminal,terminal:{...terminal.terminal,actor_id:target}}:terminal};}
  return {ok:true,json:async()=>url.endsWith('/custody/reversals')?{market:'KM',actor_id:actor,truncated:false,targets:[]}:{scope:{code:'KM'},custody:{holders:[],transfers:[]}}};
 };
 const mounted=await api.mount({root,document:{createElement:mk},fetch,state,storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});
 for(let i=0;i<3;i++){await walk(root).find(n=>n.textContent==='Clôturer la clé sans correction').listeners.click();expect(mem.size).toBe(i===2?0:1);}
 expect(mounted.pending()).toBe(false);expect(posts.length).toBe(3);
 expect(posts.every(p=>p.url.endsWith('/operations/reverse_loss/close'))).toBe(true);
 expect(posts.every(p=>p.body===posts[0].body)).toBe(true);
 expect(JSON.parse(posts[0].body)).toEqual({acknowledgement:'EXTERNAL_ACTION_RECONCILED',target,content:request.content});
});
