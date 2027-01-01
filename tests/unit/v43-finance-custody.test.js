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
async function setup(auth,mode='ok',custody={}){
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
  return {ok:true,json:async()=>url.endsWith('/custody/actions')?auth:{...payload,custody:{...payload.custody,...custody},scope:{...payload.scope,...(auth.actor.role==='agent_relais'?{relay_scoped:true}:{})}}};
 };
 await mountCustodyActions({root,document:doc,fetch,marketCode:'KM',confirm:()=>true,prompt:()=>{throw Error('fenêtre du navigateur interdite');},onBusyChange:v=>busy.push(v)});
 const find=action=>walk(root).find(n=>n.attributes['data-workspace-action']===action);
 const click=async button=>{await button.listeners.click();for(let i=0;i<20;i++)await Promise.resolve();};
 // La carte du geste : ses champs, puis son bouton.
 const fill=(action,...values)=>{const card=walk(root).find(n=>n.className==='kmc-cash-gesture'&&walk(n).some(b=>b.attributes['data-workspace-action']===action));walk(card).filter(n=>n.tag==='input').forEach((n,i)=>{if(values[i]!==undefined)n.value=values[i];});return card;};
 return {root,calls,busy,find,click,fill};
}
test('les gestes sont séparés par rôle, habilitation et identité',async()=>{
 let x=await setup(authority('finance',{receive:true,declare:true}));expect(!!x.find('record-custody-receipt')).toBe(true);expect(x.find('control-final-reception')).toBe(undefined);expect(x.find('decide-custody-loss')).toBe(undefined);
 x=await setup(authority('admin',{}));expect(x.find('verify-cash-deposit')).toBe(undefined);expect(x.find('decide-custody-loss')).toBe(undefined);expect(x.find('record-custody-receipt')).toBe(undefined);
 x=await setup(authority('market_operator',{review:true}));expect(!!x.find('control-final-reception')).toBe(true);expect(!!x.find('verify-cash-deposit')).toBe(true);expect(x.find('record-custody-receipt')).toBe(undefined);
 x=await setup(authority('agent_relais',{declare:true}));expect(!!x.find('create-cash-deposit')).toBe(true);expect(x.find('record-custody-receipt')).toBe(undefined);
});
test('réception : POST canonique borné et accusé exact suivi de deux lectures',async()=>{
 const x=await setup(authority('finance',{receive:true}));x.fill('record-custody-receipt','50','PROOF');await x.click(x.find('record-custody-receipt'));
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

test('recette G11 : garde ciblée, aucun dossier voisin ni création de dépôt',async()=>{
 const root=mk('div'),calls=[];
 const fetch=async(url,o)=>{calls.push({url,...o});return {ok:true,json:async()=>url.endsWith('/custody/actions')?authority('market_operator',{review:true,declare:true}):payload};};
 const mount=targetDeposit=>mountCustodyActions({root,document:doc,fetch,marketCode:'KM',confirm:()=>true,prompt:()=>null,targetDeposit});
 await mount('D3');
 expect(walk(root).filter(n=>n.attributes['data-recipe-deposit']==='D3').length).toBe(1);
 expect(walk(root).some(n=>n.attributes['data-workspace-action']==='control-final-reception')).toBe(true);
 expect(walk(root).some(n=>['verify-cash-deposit','create-cash-deposit','record-custody-receipt','decide-custody-loss'].includes(n.attributes['data-workspace-action']))).toBe(false);
 expect(walk(root).some(n=>n.textContent==='D1'||n.textContent==='D2')).toBe(false);
 await mount('D999');expect(walk(root).some(n=>n.attributes['data-recipe-deposit'])).toBe(false);
 expect(calls.every(c=>c.method==='GET')).toBe(true);
});

test('refuser demande un motif ; une somme illisible ne part pas',async()=>{
 const x=await setup(authority('finance',{receive:true})),posts=()=>x.calls.filter(c=>c.method==='POST');
 x.fill('record-custody-receipt','abc');await x.click(x.find('record-custody-receipt'));expect(posts()).toEqual([]);
 await x.click(x.find('refuse-custody-receipt'));expect(posts()).toEqual([]);expect(walk(x.root).some(n=>n.textContent==='Dites pourquoi.')).toBe(false);
 await x.click(x.find('refuse-custody-receipt'));expect(posts()).toEqual([]);expect(walk(x.root).some(n=>n.textContent==='Dites pourquoi.')).toBe(true);
 x.fill('refuse-custody-receipt','50','','Billets abîmés');await x.click(x.find('refuse-custody-receipt'));expect(JSON.parse(posts()[0].body)).toEqual({outcome:'refused',reason:'Billets abîmés'});
});
test('« Seul » : la personne qui a déposé peut vérifier et contrôler ; « En équipe », jamais',async()=>{
 const transfers=[{deposit_ref:'D9',state:'TO_CONTROL',remitter_id:'u1',received_by:'u1',declared_currency:'KMF',declared_amount:'50',received_net_kmf:50,movement_kind:'FINAL',destination_label:'Banque'}];
 let x=await setup(authority('admin',{review:true}),'ok',{transfers,solo:false});expect(x.find('control-final-reception')).toBe(undefined);
 x=await setup(authority('admin',{review:true}),'ok',{transfers,solo:true});expect(!!x.find('control-final-reception')).toBe(true);
});
