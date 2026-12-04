'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * @brief V43 #5412 F1 : projection Finance B4, file centrale indépendante du marché et réutilisation du poste canonique.
 * @komerce-arch v43-front
 */
const fs = require('fs');
const path = require('path');
const { getSessionCapabilities } = require('../../services/session-capabilities-service');
const adapter = require('../../scripts/v43-front/finance-adapter');
const journal = require('../../public/dashboards/canonical/js/finance-journal-workspace');
require('../../public/dashboards/v43/finance/finance-reference.js');
const views = require('../../scripts/v43-front/finance-views');
const shell = require('../../public/dashboards/v43/v43-data');
const read = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

async function project({role='finance',grant=false,active=[],memberships=[]}={}) {
  const db={query:jest.fn(async sql=>{
    if(sql.includes('FROM users'))return {rows:[{role,relais_id:null}]};
    if(sql.includes('FROM assignment_memberships'))return {rows:memberships};
    if(sql.includes('FROM dashboard_global_access_grants'))return {rows:grant?[{}]:[]};
    if(sql.includes('FROM markets WHERE is_active = TRUE'))return {rows:active.map(market_code=>({market_code}))};
    return {rows:[]};
  })};
  const caps=await getSessionCapabilities(db,{userId:'u'});
  expect(db.query.mock.calls.every(([sql])=>/^\s*SELECT/i.test(sql))).toBe(true);
  return caps;
}

test('Finance B4 : rôle ET grant global, sans élargissement de capabilities',async()=>{
  const central=await project({grant:true,active:['CM','KM']});
  expect(central.financePosting).toBe(true);
  expect(central.central).toBe(false);
  expect(central.destinations).toEqual(['hub','cash','docs']);
  expect(central.markets).toEqual([{market_code:'CM',capabilities:[]},{market_code:'KM',capabilities:[]}]);
  expect(adapter.scopesFor(central)).toEqual(['CM','KM']);
  expect(shell.build({me:null,caps:central}).page).toBe('cash');
  const denied=await project();
  expect(denied.destinations).toEqual(['hub','docs']);
  expect(denied.financePosting).toBe(false);
  expect(adapter.scopesFor(denied)).toEqual([]);
  expect((await project({role:'admin',grant:true})).financePosting).toBe(false);
});

test('Finance déléguée : seuls les marchés actifs portant finance.read, sans writer B4',async()=>{
  const caps=await project({active:['CM'],memberships:[{market_code:'CM',capability:'finance.read'},{market_code:'KM',capability:'finance.read'}]});
  expect(caps.financePosting).toBe(false);
  expect(adapter.scopesFor(caps)).toEqual(['CM']);
  const fetch=jest.fn(async()=>caps);
  expect((await adapter.load(fetch,{market:'KM'})).denied).toBe(true);
  expect(fetch.mock.calls).toEqual([['/api/market-delegation/session/capabilities']]);
  const s={...adapter.build({caps,market:'CM',data:{}}),caps};
  const el={innerHTML:''};views.render(el,s,'À valider','2026-12');
  expect(el.innerHTML).not.toContain('id="v43-supplier-payments"');
});

test('Finance centrale sans marché : À valider reste disponible sans appel comptable ALL',async()=>{
  const caps=await project({grant:true});
  const fetch=jest.fn(async()=>caps);
  const state=await adapter.load(fetch);
  expect(state.denied).toBe(false);
  expect(state.market).toBe('ALL');
  expect(state.rights.journal).toBe(false);
  expect(await adapter.loadTab(fetch,state,'Journal & pièces')).toBe(state);
  expect(fetch).toHaveBeenCalledTimes(1);
  const el={innerHTML:''};views.render(el,state,'À valider','2026-12');
  expect(el.innerHTML).toContain('id="v43-supplier-payments"');
  expect(el.innerHTML).toContain('<details class="panel" data-v43-finance-legacy="supplier">');
  expect(read('public/dashboards/v43/finance/index.html')).not.toContain('/dashboards/canonical/js/finance-journal-workspace.js');
  expect(read('public/dashboards/v43/finance/finance-boot.js')).toContain('/dashboards/canonical/js/finance-journal-workspace.js');
});

const walk=n=>[n,...n.children.flatMap(walk)];
const make=tag=>({tag,children:[],listeners:{},isConnected:true,appendChild(n){this.children.push(n);return n;},replaceChildren(){for(const n of this.children.flatMap(walk))n.isConnected=false;this.children=[];},setAttribute(){},addEventListener(k,f){this.listeners[k]=f;}});
const actor='22222222-2222-4222-8222-222222222222',payment='11111111-1111-4111-8111-111111111111',settlement='33333333-3333-4333-8333-333333333333';
const row={id:payment,purchase_order_id:'po1',supplier_name:'Fournisseur',payment_ref:'PAY1',currency:'USD',expected_amount:'12.00',recorded_amount:'0',commitment_proof:'C',authorization_proof:'A',can_record:true};
const payload={payments:[row,{...row,id:'44444444-4444-4444-8444-444444444444',can_record:false}],pagination:{total:2}};
const body={kind:'payment',currency:'USD',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1',idempotency_key:'finance-ui:op:55555555-5555-4555-8555-555555555555'};
const receipt={...body,id:settlement,supplier_execution_payment_id:payment,recorded_by:actor,amount_currency:'12.0000',debit_amount:'45.0000',fee_amount:'2.0000',debit_at:'2026-11-27T10:00:00.000Z',amount_kmf:'6000.00',fees_kmf:'1000.00',notes:null};
const url='/api/purchasing/supplier-payments/'+payment+'/finance-settlements';
const proofUrl=url+'/'+settlement;
const ok=data=>({ok:true,json:async()=>data});
function fixture({post=[],proof=[]}={}){
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const calls=[],busy=[];let grant=true;
 const fetch=async(u,o)=>{
  calls.push({url:u,...o});
  if(u==='/api/auth/me')return ok({id:actor,role:'finance'});
  if(u.endsWith('/session/capabilities'))return ok({role:'finance',financePosting:grant});
  if(u.includes('/finance-queue?'))return ok(payload);
  const x=o.method==='POST'?post.shift()??ok({settlement:receipt,idempotent_replay:true}):proof.shift()??ok({settlement:receipt});
  if(x instanceof Error)throw x;
  return x;
 };
 const recoveryOptions={storage,uuid:()=> '55555555-5555-4555-8555-555555555555',locks:{request:async(k,o,fn)=>fn()},confirm:()=>true};
 const mount=async(role='finance')=>{const root=make('div');await journal.mountSupplierPayments({root,document:{createElement:make},fetch,user:{role},variant:'v43',recoveryOptions,onBusyChange:v=>busy.push(v)});return root;};
 return {mount,calls,busy,mem,posts:()=>calls.filter(c=>c.method==='POST'),deny:()=>{grant=false;}};
}
function fill(form) {
 const fields=Object.fromEntries(walk(form).filter(n=>n.name).map(n=>[n.name,n]));
 for(const [k,v] of Object.entries(body))if(fields[k])fields[k].value=v;
}
const button=(root,label)=>walk(root).find(n=>n.tag==='button'&&n.textContent===label);
const formOf=root=>walk(root).find(n=>n.tag==='form');
test('composant B4 commun : can_record, POST canonique, payload intact, relecture et refus admin',async()=>{
 const x=fixture();await x.mount('admin');expect(x.calls.length).toBe(0);
 const root=await x.mount(),forms=walk(root).filter(n=>n.tag==='form');
 expect(forms.length).toBe(1);expect(forms[0].className).toBe('v4-form');
 expect(walk(root).filter(n=>n.tag==='a').length).toBe(0);
 expect(walk(root).some(n=>n.textContent==='PO : po1')).toBe(true);
 fill(forms[0]);await forms[0].listeners.submit({preventDefault(){}});
 expect(x.posts().length).toBe(1);expect(x.posts()[0].url).toBe(url);
 expect(JSON.parse(x.posts()[0].body)).toEqual(body);
 expect(x.posts()[0].headers['X-Finance-Actor']).toBe(actor);
 expect(x.calls.some(c=>c.url===proofUrl&&c.method==='GET')).toBe(true);
 expect(x.busy.at(-1)).toBe(false);expect(x.mem.size).toBe(0);
});
test('résultat incertain : reprise explicite à payload identique, conflit sans déblocage, puis reçu exact',async()=>{
 const x=fixture({post:[Error('network'),{ok:false,status:409,json:async()=>({error:'Conflit'})},ok({settlement:{...receipt,proof_ref:'WRONG'},idempotent_replay:true}),ok({settlement:receipt,idempotent_replay:true})]});
 let root=await x.mount();const form=formOf(root);fill(form);await form.listeners.submit({preventDefault(){}});
 expect(x.posts().length).toBe(1);expect(x.mem.size).toBe(1);
 root=await x.mount();expect(formOf(root)).toBe(undefined);
 for(let i=0;i<3;i++){await button(root,'Confirmer le même règlement').listeners.click();expect(x.posts().length).toBe(i+2);if(i<2)expect(x.mem.size).toBe(1);}
 for(const c of x.posts()){expect(c.url).toBe(url);expect(JSON.parse(c.body)).toEqual(body);expect(c.headers['X-Finance-Actor']).toBe(actor);}
 expect(x.mem.size).toBe(0);expect(x.busy.at(-1)).toBe(false);
 expect(walk(root).some(n=>n.textContent?.includes(settlement+' · preuve BANK-1'))).toBe(true);
});
test('reçu exact mais relecture impossible : seule une lecture peut débloquer, jamais un second POST',async()=>{
 const x=fixture({proof:[Error('read unavailable'),ok({settlement:{...receipt,fee_amount:'99.00'}}),ok({settlement:receipt})]});
 let root=await x.mount();fill(formOf(root));await formOf(root).listeners.submit({preventDefault(){}});
 expect(x.posts().length).toBe(1);expect(x.mem.size).toBe(1);
 root=await x.mount();expect(formOf(root)).toBe(undefined);
 await button(root,'Relire le règlement').listeners.click();expect(x.mem.size).toBe(1);
 await button(root,'Relire le règlement').listeners.click();expect(x.mem.size).toBe(0);
 expect(x.posts().length).toBe(1);expect(x.busy.at(-1)).toBe(false);
 expect(walk(root).some(n=>n.textContent?.includes(settlement+' · preuve BANK-1'))).toBe(true);
});
