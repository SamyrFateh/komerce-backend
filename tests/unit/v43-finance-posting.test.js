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
  expect(central.destinations).toEqual(['cash']);
  expect(central.markets).toEqual([{market_code:'CM',capabilities:[]},{market_code:'KM',capabilities:[]}]);
  expect(adapter.scopesFor(central)).toEqual(['CM','KM']);
  expect(shell.build({me:null,caps:central}).page).toBe('cash');
  expect((await project()).destinations).toEqual([]);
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
  expect(read('public/dashboards/v43/finance/index.html')).toContain('/dashboards/canonical/js/finance-journal-workspace.js');
});

const make=tag=>({tag,children:[],listeners:{},appendChild(n){this.children.push(n);return n;},replaceChildren(){this.children=[];},setAttribute(){},addEventListener(k,f){this.listeners[k]=f;}});
const walk=n=>[n,...n.children.flatMap(walk)];
const row={id:'p1',purchase_order_id:'po1',supplier_name:'Fournisseur',payment_ref:'PAY1',currency:'USD',expected_amount:'12.00',recorded_amount:'0',commitment_proof:'C',authorization_proof:'A',can_record:true};
const payload={payments:[row,{...row,id:'p2',can_record:false}],pagination:{total:2}};
function fill(form) {
  const fields=Object.fromEntries(walk(form).filter(n=>n.name).map(n=>[n.name,n]));
  Object.entries({kind:'payment',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1'}).forEach(([k,v])=>fields[k].value=v);
}
test('composant B4 commun : can_record, POST canonique, payload intact, relecture et refus admin',async()=>{
  const root=make('div'),doc={createElement:make},busy=[];
  const fetch=jest.fn(async()=>({ok:true,json:async()=>payload}));
  await journal.mountSupplierPayments({root,document:doc,fetch,user:{role:'admin'},variant:'v43'});
  expect(fetch).not.toHaveBeenCalled();
  await journal.mountSupplierPayments({root,document:doc,fetch,user:{role:'finance'},variant:'v43',onBusyChange:v=>busy.push(v)});
  const forms=walk(root).filter(n=>n.tag==='form');
  expect(forms).toHaveLength(1);
  expect(forms[0].className).toBe('v4-form');
  expect(walk(root).filter(n=>n.tag==='a')).toHaveLength(0);
  expect(walk(root).some(n=>n.textContent==='PO : po1')).toBe(true);
  fill(forms[0]);await forms[0].listeners.submit({preventDefault(){}});
  expect(fetch.mock.calls[1][0]).toBe('/api/purchasing/supplier-payments/p1/finance-settlements');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({kind:'payment',currency:'USD',amount_currency:'12.00',debit_currency:'AED',debit_amount:'45.00',fee_currency:'EUR',fee_amount:'2',debit_at:'2026-11-27T10:00:00Z',proof_ref:'BANK-1',idempotency_key:'finance-ui:BANK-1'});
  expect(fetch.mock.calls[2][1].method).toBe('GET');
  expect(busy).toEqual([true,false]);
});
test('résultat incertain : aucune seconde écriture, navigation bloquée jusqu’à une file exploitable',async()=>{
  const root=make('div'),doc={createElement:make},busy=[];
  const fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>payload})
    .mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({ok:true,json:async()=>({})})
    .mockResolvedValueOnce({ok:true,json:async()=>payload});
  await journal.mountSupplierPayments({root,document:doc,fetch,user:{role:'finance'},variant:'v43',onBusyChange:v=>busy.push(v)});
  const form=walk(root).find(n=>n.tag==='form');
  fill(form);await form.listeners.submit({preventDefault(){}});
  expect(walk(form).find(n=>n.type==='submit').disabled).toBe(true);
  expect(walk(root).some(n=>n.textContent?.includes('Résultat non confirmé'))).toBe(true);
  await form.listeners.submit({preventDefault(){}});expect(fetch).toHaveBeenCalledTimes(2);
  const retry=walk(root).find(n=>n.textContent==='Relire la file Finance');
  await retry.listeners.click();expect(busy.at(-1)).toBe(true);
  expect(walk(form).find(n=>n.type==='submit').disabled).toBe(true);
  await retry.listeners.click();
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch.mock.calls.slice(2).every(c=>c[1].method==='GET')).toBe(true);
  expect(busy).toEqual([true,true,true,true,true,false]);
  expect(walk(root).find(n=>n.type==='submit').disabled).not.toBe(true);
});
