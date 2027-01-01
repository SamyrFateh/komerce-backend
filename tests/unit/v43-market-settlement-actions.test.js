'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const api=require('../../scripts/v43-front/market-settlement-actions');
const actor='00000000-0000-4000-8000-000000000001',assignment='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003',key='00000000-0000-4000-8000-000000000004';
const caps={role:'finance',financePosting:true,financeMarkets:['KM'],destinations:['cash']};
const data={market:{code:'KM',currency:'KMF'},assignment_id:assignment,settlements:[]};
const op={actor,market:'KM',mode:'central',assignment,currency:'KMF',action:'READY',id:null,key,body:{amount:'125',source_reference:null,period_start:null,period_end:null,attestation_note:null},receiptId:null};
const marketId='00000000-0000-4000-8000-000000000005';
const row={id,market_id:marketId,assignment_id:assignment,amount:'125.000000',currency:'KMF',source:'CENTRAL_ATTESTATION',status:'READY',attested_by:actor};
const evidence={market:'KM',actor_id:actor,proof:{operation_key:key,action:'READY',request:{actor,market:marketId,assignment,currency:'KMF',...op.body},settlement:row}};
const walk=n=>[n,...n.children.flatMap(walk)];
const mk=tag=>({tag,children:[],listeners:{},isConnected:true,value:'',appendChild(n){this.children.push(n);return n},replaceChildren(){for(const n of this.children.flatMap(walk))n.isConnected=false;this.children=[]},setAttribute(){},addEventListener(k,f){this.listeners[k]=f}});
test('autorités distinctes : finance sans grant central non éligible aux actes centraux',()=>{
 expect(api.mode(caps,'KM')).toBe('central');
 expect(api.mode({...caps,financePosting:false},'KM')).toBe(null);
 expect(api.mode({role:'market_operator',destinations:['cash'],markets:[{market_code:'KM',capabilities:['finance.read']}]},'KM')).toBe('delegated');
 expect(api.canAct({mode:'delegated',data:{actor_capabilities:['finance.act']}},'RECEIVED',{status:'PAID'})).toBe(false);
 expect(api.canAct({mode:'delegated',data:{actor_capabilities:['finance.act']}},'REQUESTED',{status:'READY'})).toBe(false);
 // Trois étapes : ce qui est dû se paie sans attendre une demande du marché.
 expect(api.canAct({mode:'central',data:{}},'PAID',{status:'READY'})).toBe(true);expect(api.canAct({mode:'central',data:{}},'PAID',{status:'PAID'})).toBe(false);
});
test('reprise bornée, montant exact et état avancé accepté uniquement si preuve identique',()=>{
 expect(api.validOperation(op,actor,'KM')).toBe(true);
 expect(api.validOperation(op,'other','KM')).toBe(false);
 expect(api.receiptMatches(row,op)).toBe(true);
 expect(api.receiptMatches({...row,status:'RECEIVED'},op)).toBe(true);
 expect(api.receiptMatches({...row,amount:'126'},op)).toBe(false);
 expect(api.receiptMatches({...row,assignment_id:key},op)).toBe(false);
});
test('perte de réponse puis nouveau montage : même clé, corps et contexte, aucune nouvelle création',async()=>{
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[];let persisted=false,lost=true;
 const fetch=async(url,o)=>{let value;if(url==='/api/auth/me')value={id:actor,role:'finance'};else if(url.endsWith('/session/capabilities'))value=caps;else if(o.method==='POST'){posts.push(o);expect(mem.size).toBe(1);persisted=true;if(lost){lost=false;throw Error('lost');}value={success:true,settlement:row};}else if(url.includes('/operations/'))value=evidence;else value={...data,settlements:persisted?[row]:[]};return {ok:true,json:async()=>value};};
 const setup=async()=>{const root=mk('div');const mounted=await api.mount({root,document:{createElement:mk},fetch,state:{market:'KM',caps},storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});return {root,mounted,button:label=>walk(root).find(n=>n.tag==='button'&&n.textContent===label)};};
 let a=await setup();walk(a.root).find(n=>n.tag==='input').value='125';
 await a.button('Noter cette somme').listeners.click();expect(a.mounted.pending()).toBe(true);
 a=await setup();expect(a.button('Noter cette somme')).toBe(undefined);
 await a.button('Reprendre ce geste').listeners.click();
 expect(posts.length).toBe(2);expect(posts[0].body).toBe(posts[1].body);expect(posts[0].headers).toEqual(posts[1].headers);
 expect(mem.size).toBe(0);expect(a.mounted.pending()).toBe(false);
});

test('la relecture des quatre gestes exige l’acteur exact',()=>{
 for(const [action,field,body,extra] of [['READY','attested_by',op.body,{}],['REQUESTED','requested_by',{}, {requested_at:'2026-12-01'}],['PAID','paid_by',{payment_reference:'BANK'},{payment_reference:'BANK',paid_at:'2026-12-01'}],['RECEIVED','received_by',{receipt_note:null},{received_at:'2026-12-01'}]]){
 const p={...op,action,body,id:action==='READY'?null:id};const r={...row,...extra,status:action,[field]:actor};expect(api.receiptMatches(r,p)).toBe(true);expect(api.receiptMatches({...r,[field]:key},p)).toBe(false);expect(api.receiptMatches({...r,[field]:null},p)).toBe(false);
 }
});

test('la preuve exige la clé et le contenu du geste d’origine',()=>{
 expect(api.proofMatches(evidence,op)).toBe(true);
 expect(api.proofMatches({...evidence,proof:{...evidence.proof,operation_key:id}},op)).toBe(false);
 expect(api.proofMatches({...evidence,proof:{...evidence.proof,request:{...evidence.proof.request,amount:'126'}}},op)).toBe(false);
 expect(api.proofMatches({...evidence,actor_id:id},op)).toBe(false);
});
test('affectation remplacée : preuve centrale exacte par GET, sans nouvel envoi',async()=>{
 const mem=new Map([['komerce:v43:settlement:'+actor+':KM',JSON.stringify(op)]]),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const calls=[];const root=mk('div');const fetch=async(url,o)=>{calls.push({url,...o});return {ok:true,json:async()=>url==='/api/auth/me'?{id:actor,role:'finance'}:url.endsWith('/session/capabilities')?caps:url.includes('/operations/')?evidence:{...data,assignment_id:key}};};
 const mounted=await api.mount({root,document:{createElement:mk},fetch,state:{market:'KM',caps},storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});
 await walk(root).find(n=>n.textContent==='Reprendre ce geste').listeners.click();
 expect(calls.every(c=>c.method==='GET')).toBe(true);expect(mem.size).toBe(0);expect(mounted.pending()).toBe(false);
});

const terminal={market:'KM',terminal:{status:'CLOSED_NOT_EXECUTED',operation_key:key,actor_id:actor,market_id:marketId,assignment_id:assignment,action:'READY',request:evidence.proof.request,closed_at:'2026-12-04T00:00:00Z'}};
test('accusé terminal : clé, acteur, contenu et périmètre exacts',()=>{
 expect(api.terminalMatches(terminal,op)).toBe(true);
 expect(api.terminalMatches({...terminal,terminal:{...terminal.terminal,operation_key:id}},op)).toBe(false);
 expect(api.terminalMatches({...terminal,terminal:{...terminal.terminal,request:{...terminal.terminal.request,amount:'126'}}},op)).toBe(false);
 expect(api.terminalMatches({...terminal,market:'CM'},op)).toBe(false);
});
test('clôture : conflit et réponse perdue gardent la préparation ; seul accusé exact débloque',async()=>{
 const mem=new Map([['komerce:v43:settlement:'+actor+':KM',JSON.stringify(op)]]),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const posts=[];let attempt=0;
 const root=mk('div');const fetch=async(url,o)=>{
  if(o.method==='POST'){
   posts.push({url,...o});attempt++;
   if(attempt===1)return {ok:false,status:409,json:async()=>({error:'fact exists'})};
   if(attempt===2)throw Error('lost closure response');
   if(attempt===3)return {ok:true,json:async()=>({...terminal,terminal:{...terminal.terminal,actor_id:id}})};
   return {ok:true,json:async()=>terminal};
  }
  return {ok:true,json:async()=>url==='/api/auth/me'?{id:actor,role:'finance'}:url.endsWith('/session/capabilities')?caps:data};
 };
 const mounted=await api.mount({root,document:{createElement:mk},fetch,state:{market:'KM',caps},storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});
 for(let i=0;i<4;i++){await walk(root).find(n=>n.textContent==='Abandonner ce geste').listeners.click();expect(mem.size).toBe(i===3?0:1);}
 expect(mounted.pending()).toBe(false);expect(posts.length).toBe(4);
 expect(posts.every(p=>p.url.endsWith('/operations/READY/'+key+'/close'))).toBe(true);
 expect(posts.every(p=>p.body===posts[0].body)).toBe(true);
 expect(JSON.parse(posts[0].body)).toEqual({acknowledgement:'EXTERNAL_ACTION_RECONCILED',currency:'KMF',settlement_id:null,content:op.body});
 expect(posts[0].headers['X-Settlement-Context']).toBe(actor+':'+assignment);
});
test('accusé de paiement connu : aucune décision terminale offerte',async()=>{
 const mem=new Map([['komerce:v43:settlement:'+actor+':KM',JSON.stringify({...op,receiptId:id})]]);
 const root=mk('div');await api.mount({root,document:{createElement:mk},fetch:async(url)=>({ok:true,json:async()=>url==='/api/auth/me'?{id:actor,role:'finance'}:url.endsWith('/session/capabilities')?caps:data}),state:{market:'KM',caps},storage:{getItem:k=>mem.get(k)??null},locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true});
 expect(walk(root).some(n=>n.textContent==='Vérifier l’enregistrement')).toBe(true);
 expect(walk(root).some(n=>n.textContent==='Abandonner ce geste')).toBe(false);
});

test('recette G11 : dossier exact, pas d’attestation nouvelle ni de reprise hors dossier',async()=>{
 const root=mk('div'),calls=[],mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const other={...row,id:key,status:'REQUESTED',amount:'999.00'};
 const target={...row,status:'REQUESTED'};
 const fetch=async(url,o)=>{calls.push({url,...o});return {ok:true,json:async()=>url==='/api/auth/me'?{id:actor,role:'finance'}:url.endsWith('/session/capabilities')?caps:{...data,settlements:[target,other]}};};
 const mount=targetSettlement=>api.mount({root,document:{createElement:mk},fetch,state:{market:'KM',caps},storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,confirm:()=>true,targetSettlement});
 await mount(id);
 const labels=()=>walk(root).map(n=>n.textContent||'').join(' ');
 expect(labels()).toContain('À payer : 125 KMF');expect(labels()).not.toContain('999');expect(labels()).not.toContain('Noter cette somme');expect(labels()).toContain('J’ai payé');
 await mount(marketId);expect(labels()).toContain('Dossier indisponible');expect(labels()).not.toContain('J’ai payé');
 mem.set('komerce:v43:settlement:'+actor+':KM',JSON.stringify(op));await mount(id);
 expect(labels()).toContain('Un geste précédent attend encore sa confirmation');expect(labels()).not.toContain('Reprendre ce geste');expect(labels()).not.toContain('J’ai payé');
 expect(calls.every(c=>c.method==='GET')).toBe(true);
});
