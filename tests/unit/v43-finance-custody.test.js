'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * @brief #5412 F3 : gestes cash canoniques, habilitations exactes et verrou de reprise V43.
 */
const {mountCustodyActions}=require('../../public/dashboards/canonical/js/finance-accounting-workspace');
const walk=n=>[n,...n.children.flatMap(walk)];
const mk=tag=>({tag,children:[],listeners:{},attributes:{},isConnected:true,appendChild(n){this.children.push(n);return n},replaceChildren(){this.children=[]},setAttribute(k,v){this.attributes[k]=v},addEventListener(k,fn){this.listeners[k]=fn},querySelectorAll(q){const all=walk(this);if(q==='[data-workspace-action]')return all.filter(n=>Object.hasOwn(n.attributes,'data-workspace-action'));if(q.startsWith('.'))return all.filter(n=>n.className===q.slice(1));return []},querySelector(q){return walk(this).find(n=>q==='[data-workspace-feedback]'&&Object.hasOwn(n.attributes,'data-workspace-feedback'))}});
const doc={createElement:mk};
const payload={scope:{code:'KM'},deposits:[{deposit_ref:'D1',status:'pending'}],custody:{holders:[{holder_id:'u1',full_name:'Agent',balance_kmf:100}],recipients:[{user_id:'u1',full_name:'Agent'},{user_id:'u2',full_name:'Destinataire'}],destinations:[],transfers:[{deposit_ref:'D2',state:'DECLARED',recipient_user_id:'u1',remitter_id:'u2',declared_amount:'50',declared_currency:'KMF',movement_kind:'TRANSFER'},{deposit_ref:'D3',state:'TO_CONTROL',remitter_id:'u2',received_by:'u3',received_net_kmf:'40'}]}};
const authority=(role,actions)=>({market:'KM',actor:{id:'u1',role},actions:{declare:false,receive:false,review:false,loss:false,...actions}});
async function setup(auth,mode='ok',answers=['50','PROOF']){
 const root=mk('div'),calls=[],busy=[];
 let readFailed=false;
 const fetch=async(url,o)=>{
  calls.push({url,...o});
  if(o.method==='POST'){
   if(mode==='lost')throw Error('network');
   if(mode==='readfail')readFailed=true;
   return {ok:true,json:async()=>({ok:true,action:'record_custody_receipt',result:{deposit_ref:mode==='wrong'?'D999':'D2',receipt_id:'rc1',state:'ACCEPTED'}})};
  }
  if(readFailed){readFailed=false;throw Error('read unavailable');}
  return {ok:true,json:async()=>url.endsWith('/custody/actions')?auth:{...payload,scope:{...payload.scope,...(auth.actor.role==='agent_relais'?{relay_scoped:true}:{})}}};
 };
 await mountCustodyActions({root,document:doc,fetch,marketCode:'KM',confirm:()=>true,prompt:()=>answers.shift()??null,onBusyChange:v=>busy.push(v)});
 const find=action=>walk(root).find(n=>n.attributes['data-workspace-action']===action);
 const click=async button=>{await button.listeners.click();for(let i=0;i<20;i++)await Promise.resolve();};
 return {root,calls,busy,find,click};
}
test('les gestes sont séparés par rôle, habilitation et identité',async()=>{
 let x=await setup(authority('finance',{receive:true,declare:true}));expect(!!x.find('record-custody-receipt')).toBe(true);expect(x.find('control-final-reception')).toBe(undefined);expect(x.find('decide-custody-loss')).toBe(undefined);
 x=await setup(authority('admin',{}));expect(x.find('verify-cash-deposit')).toBe(undefined);expect(x.find('decide-custody-loss')).toBe(undefined);expect(x.find('record-custody-receipt')).toBe(undefined);
 x=await setup(authority('market_operator',{review:true}));expect(!!x.find('control-final-reception')).toBe(true);expect(!!x.find('verify-cash-deposit')).toBe(true);expect(x.find('record-custody-receipt')).toBe(undefined);
 x=await setup(authority('agent_relais',{declare:true}));expect(!!x.find('create-cash-deposit')).toBe(true);expect(x.find('record-custody-receipt')).toBe(undefined);
});
test('Ma caisse: strict relay declaration, persistent key and verified readback',async()=>{
 const actor='11111111-1111-4111-8111-111111111111',recipient='22222222-2222-4222-8222-222222222222',key='33333333-3333-4333-8333-333333333333';
 const root=mk('div'),calls=[],store=new Map(),answers=['1','XAF','50','proof',''];let body;
 const auth={market:'CM',actor:{id:actor,role:'agent_relais'},actions:{declare:true,receive:true,review:true,loss:true}};
 const payloadRelay={scope:{code:'CM',currency:'XAF',relay_scoped:true},summary:{held_kmf:100},deposits:[],custody:{holders:[{holder_id:actor,balance_kmf:100}],recipients:[{user_id:recipient,full_name:'Finance'}],destinations:[],transfers:[]}};
 const fetch=async(url,o)=>{calls.push({url,...o});let data;
   if(o.method==='POST'){body=JSON.parse(o.body);data={ok:true,action:'create_cash_deposit',result:{deposit_ref:'KDP-000001',kind:'TRANSFER',amount_kmf:40,status:'pending'}};}
   else if(url.endsWith('/custody/actions'))data=auth;
   else if(url.endsWith('/operation/'+key))data={market:'CM',actor_id:actor,proof:{deposit_ref:'KDP-000001',kind:'TRANSFER',amount_kmf:40,request:body}};
   else data=payloadRelay;
   return {ok:true,json:async()=>data};};
 const options={root,document:doc,fetch,marketCode:'CM',relayDeclarationOnly:true,confirm:()=>true,prompt:()=>answers.shift()??null,recoveryOptions:{storage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},locks:{request:(_k,_o,fn)=>fn()},uuid:()=>key}};
 await expect(mountCustodyActions({...options,recoveryOptions:null})).rejects.toThrow('Reprise persistante');
 await mountCustodyActions(options);
 const buttons=()=>walk(root).filter(n=>n.attributes['data-workspace-action']);
 expect(buttons().map(n=>n.attributes['data-workspace-action'])).toEqual(['create-cash-deposit']);
 expect(walk(root).map(n=>n.textContent||'').join(' ')).not.toContain('KMF');
 await buttons()[0].listeners.click();
 const post=calls.filter(c=>c.method==='POST');expect(post).toHaveLength(1);
 expect(post[0].url).toBe('/api/admin/workspaces/accounting/market/CM/deposits');
 expect(post[0].headers['Idempotency-Key']).toBe(key);expect(body).toEqual({recipient_user_id:recipient,declared_currency:'XAF',declared_amount:50,reference:'proof'});
 expect(calls.some(c=>c.url.endsWith('/operation/'+key))).toBe(true);expect(store.size).toBe(0);
 auth.actor.role='finance';await expect(mountCustodyActions(options)).rejects.toThrow();
});

test('réception : POST canonique borné et accusé exact suivi de deux lectures',async()=>{
 const x=await setup(authority('finance',{receive:true}));await x.click(x.find('record-custody-receipt'));
 const post=x.calls.filter(c=>c.method==='POST');expect(post.length).toBe(1);expect(post[0].url).toBe('/api/admin/workspaces/accounting/market/KM/custody/D2/receipt');expect(JSON.parse(post[0].body)).toEqual({outcome:'received',received_amount:50,proof_ref:'PROOF'});
 expect(x.calls.slice(-2).every(c=>c.method==='GET')).toBe(true);expect(x.busy.at(-1)).toBe(false);
});
test('réponse perdue ou incohérente : lecture seulement, jamais de déblocage',async()=>{
 for(const mode of ['lost','wrong']){
  const x=await setup(authority('finance',{receive:true}),mode);
  const b=x.find('record-custody-receipt');await x.click(b);expect(x.busy.at(-1)).toBe(true);
  await x.click(b);expect(x.calls.filter(c=>c.method==='POST').length).toBe(1);
  const retry=walk(x.root).find(n=>n.textContent==='Consulter la garde sans écrire');expect(!!retry).toBe(true);await x.click(retry);
  expect(x.calls.filter(c=>c.method==='POST').length).toBe(1);expect(x.busy.at(-1)).toBe(true);expect(x.find('record-custody-receipt')).toBe(undefined);
 }
});
test('accusé exact, lecture en panne : relecture sans second POST',async()=>{
 const x=await setup(authority('finance',{receive:true}),'readfail');await x.click(x.find('record-custody-receipt'));expect(x.busy.at(-1)).toBe(true);
 const retry=walk(x.root).find(n=>n.textContent==='Relire la garde');expect(!!retry).toBe(true);await x.click(retry);
 expect(x.calls.filter(c=>c.method==='POST').length).toBe(1);expect(x.busy.at(-1)).toBe(false);
 expect(!!x.find('record-custody-receipt')).toBe(true);expect(x.find('record-custody-receipt').disabled).toBe(false);
});
