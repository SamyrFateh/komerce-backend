/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage du Comptoir Relais V43 (relay-boot.js) : refus (rôle, relais non affecté, 401/403) = « Poste non disponible » sans donnée ; lecture en échec = « Lecture impossible » ; succès = rendu.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/relay/relay-boot.js'), 'utf8');

async function boot({ load, render = jest.fn(), lookup = jest.fn(), lookupOut = () => 'RESULT', embedded = false, tab = null, ship = null, fetchFn = jest.fn(), writer, session, refresh = jest.fn() }) {
  const app = { innerHTML: '', querySelector: () => (tab ? { dataset: { id: tab }, closest: () => null } : null) }, other = { innerHTML: '' }, post = jest.fn(), out = { innerHTML: '' }, listeners = [];
  const win = { V43RelayAdapter: { load, lookup }, V43RelayViews: { lookupOut, other: () => 'OTHER' }, V43HubRender: render, V43HubApi: { refresh }, V43RelayWriter: writer, V43RelaySession: session, parent: { postMessage: post } };
  const doc = { currentScript: { dataset: { v44Embedded: String(embedded) } }, getElementById: id => (id === 'v43LookupOut' ? out : id === 'v43LookupShip' && ship ? ship : id === 'app' ? app : id === 'other-actions' ? other : { value: 'KB' }), querySelector: () => null, addEventListener: (t, f, c) => listeners.push({ t, f, c }) };
  new Function('window', 'document', 'fetch', 'console', 'location', 'MutationObserver', src)(win, doc, fetchFn, { error() {} }, { origin: 'http://x' }, class { observe() {} });
  await new Promise(r => setImmediate(r));
  return { html: app.innerHTML, app, other, render, post, out, listeners, lookup, fetchFn, gestures: win.V43HubGestures, refresh };
}
test('refus : message neutre, aucun rendu', async () => {
  const r = await boot({ load: async () => ({ denied: true }) });
  expect(r.html).toContain('Poste non disponible'); expect(r.render).not.toHaveBeenCalled();
});
test('401/403 serveur : refus, aucun rendu', async () => {
  const r = await boot({ load: async () => { const e = new Error('403'); e.status = 403; throw e; } });
  expect(r.html).toContain('Poste non disponible'); expect(r.render).not.toHaveBeenCalled();
});
test('lecture impossible : aucune donnée affichée', async () => {
  const r = await boot({ load: async () => { throw new Error('503'); } });
  expect(r.html).toContain('Lecture impossible'); expect(r.render).not.toHaveBeenCalled();
});
test('succès : rendu avec l\'état serveur, aucune mutation au démarrage', async () => {
  const r = await boot({ load: async () => ({ actor: 'relay' }) });
  expect(r.render).toHaveBeenCalledWith({ actor: 'relay' });
  expect(r.fetchFn).not.toHaveBeenCalled();
});

test('consultation de scan : capturée avant le moteur, lecture seule, résultat affiché ; refus d\'adaptateur = message', async () => {
  const r = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), lookup: jest.fn(async () => ({ kind: 'box' })) });
  const l = r.listeners.find(x => x.t === 'click'); expect(l.c).toBe(true);
  const ev = { target: { closest: () => ({}) }, stopImmediatePropagation: jest.fn(), preventDefault: jest.fn() };
  await l.f(ev);
  expect(ev.stopImmediatePropagation).toHaveBeenCalled(); expect(r.lookup).toHaveBeenCalledWith(expect.any(Function), {}, 'KB', { market: 'KB', code: 'KB', shipment: 'KB' });
  expect(r.out.innerHTML).toBe('RESULT');
  const other = { target: { closest: () => null }, stopImmediatePropagation: jest.fn(), preventDefault: jest.fn() };
  await l.f(other); expect(other.stopImmediatePropagation).not.toHaveBeenCalled();
});

test('le poste embarqué rend le comptoir sans notification de disponibilité V43', async () => {
  const r = await boot({ load: async () => ({ actor: 'relay' }), embedded: true });
  expect(r.render).toHaveBeenCalledWith({ actor: 'relay' });
  expect(r.post).not.toHaveBeenCalled();
  expect(src).toContain("link.href = '/admin#cash'");
});

test('« Autres actions » sur l\'onglet caisse : seulement avec execution.cash.confirm détenue (responsable de marché)', async () => {
  const withCash = await boot({ load: async () => ({ actor: 'relay', _relay: { exec: { receive: [], cash: ['KM'] } }, relayTab: 'cash' }), tab: 'cash', embedded: true });
  expect(withCash.other.innerHTML).toBe('OTHER');
  const without = await boot({ load: async () => ({ actor: 'relay', _relay: { exec: { receive: ['KM'], cash: [] } }, relayTab: 'cash' }), tab: 'cash', embedded: true });
  expect(without.other.innerHTML).toBe('');
  const agent = await boot({ load: async () => ({ actor: 'relay', _relay: { canScan: true }, relayTab: 'cash' }), tab: 'cash', embedded: true });
  expect(agent.other.innerHTML).toBe('');
});

test('session de retrait : le relais envoyé doit venir de la liste lue du marché (garde dans relay-boot)', () => {
  expect(src).toContain("state._relay?.relays?.[mk] && !state._relay.relays[mk].rows?.some(r => r.id === f.relais_id)");
  expect(src).toContain('Relais absent de la lecture de ce marché.');
});

test('consultation d\'un sac : expédition hors liste ou d\'un autre marché refusée avant toute lecture ; choix valide transmis', async () => {
  const ev = () => ({ target: { closest: () => ({}) }, stopImmediatePropagation: jest.fn(), preventDefault: jest.fn() });
  const bad = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), ship: { value: 'EXP-X', options: [{ value: 'EXP-1', disabled: false, dataset: { market: 'KB' } }] } });
  await bad.listeners.find(x => x.t === 'click').f(ev());
  expect(bad.lookup).not.toHaveBeenCalled(); expect(bad.out.textContent).toBe('Choisissez une expédition dans la liste.');
  const other = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), ship: { value: 'EXP-1', options: [{ value: 'EXP-1', disabled: false, dataset: { market: 'CM' } }] } });
  await other.listeners.find(x => x.t === 'click').f(ev());
  expect(other.lookup).not.toHaveBeenCalled();
  const ok = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), lookup: jest.fn(async () => ({ kind: 'bag' })), ship: { value: 'EXP-1', options: [{ value: 'EXP-1', disabled: false, dataset: { market: 'KB' } }] } });
  await ok.listeners.find(x => x.t === 'click').f(ev());
  expect(ok.lookup).toHaveBeenCalledWith(expect.any(Function), {}, 'KB', { market: 'KB', code: 'KB', shipment: 'EXP-1' });
});

function gesture({proof=true,note='preuve',ref='CMD1',tab='tri',active=false}={}){
 const rows=[{id:'o1',ref:'CMD1'}];
 const state={_relay:{marketCodes:['KM'],workspace:{markets:{KM:{localReceiptPending:rows}}}}};
 const writer={receiveLocalOrder:jest.fn((id,note)=>({id,note}))};
 const start=src.indexOf("      'relay-local-receipt':"),end=src.indexOf("      'relay-finish':",start);
 const fn=new Function('state','currentTab','SES','W0','return ({'+src.slice(start,end)+'})["relay-local-receipt"];')(state,()=>tab,{active:()=>active},()=>writer);
 const card={dataset:{v44LocalReceipt:ref},querySelector:s=>s==='[data-local-proof]'?{checked:proof}:{value:note}};
 return {run:()=>fn({},ref,{closest:()=>card}),rows,writer,state};
}
test('réception locale : attestation, référence et relecture obligatoire',()=>{
 const x=gesture();const g=x.run();
 expect(g.req).toEqual({id:'o1',note:'preuve'});expect(g.verify()).toBe(false);
 x.rows.length=0;expect(g.verify()).toBe(true);
 x.state._relay.workspace.markets.KM.localReceiptPending=null;expect(g.verify()).toBe(false);
});
test.each([{proof:false},{note:''},{note:'a'.repeat(501)},{ref:'HORS'},{tab:'cash'},{active:true}])('refus avant mutation %j',opts=>{
 const x=gesture(opts);expect(x.run).toThrow();expect(x.writer.receiveLocalOrder).not.toHaveBeenCalled();
});

const Writer=require('../../scripts/v43-front/relay-writer.js');
function freshSession(){
 const win={};
 const code=fs.readFileSync(path.join(__dirname,'../../scripts/v43-front/relay-session.js'),'utf8');
 new Function('window','module',code)(win,undefined);
 return win.V43RelaySession;
}
async function operational({tab='tri',operator=false,draft=false,keepPending=false,status=200,v2=false,keepUnitPending=false}={}){
 const events=[];
 const orderId='11111111-1111-4111-8111-111111111111';
 let rows=[{id:orderId,ref:'CMD1'}],scanned=0;
 const readState=()=>({actor:'relay',_relay:{canScan:!operator,relaisId:'r1',marketCodes:['KM'],orders:[{ref:'CMD1',market:'KM',cashPending:true}],
   ...(operator?{exec:{receive:['KM'],cash:['KM'],collect:['KM']},relays:{KM:{rows:[{id:'r1'}]}}}:{}),
   workspace:{markets:{KM:{localReceiptPending:rows.map(x=>({...x}))}}},
   ...(draft?{receiptDraft:{market:'KM',ship:'EXP1',box:'BOX1',items:[{itemId:'i1',expected:1}],scans:[{itemId:'i1',code:'LABEL1'}]}}:{})
 }});
 const load=jest.fn(async()=>{events.push('READ');return readState();});
 const send=jest.fn(async(url,opts)=>{
   const method=opts.method||'GET';events.push(method+' '+url);
   if(method==='POST'&&status<300){
     if(url.endsWith('/local-relay-receipt')&&!keepPending)rows=[];
     if(url.endsWith('/scan'))scanned=1;
   }
   const data={sessionId:'s1',status:'OPEN',orders:[v2?{reference:'KM-MO01-B7Q4X00',reference_version:2,available:1,scanned,
     article_references:[{article_reference:'KM-MO01-B7Q4X01',local_unit:true,selected:scanned===1&&!keepUnitPending}]}:{reference:'CMD1',available:1,scanned}]};
   return {ok:status<300,status,json:async()=>data};
 });
 const session=freshSession();
 const r=await boot({load,tab,fetchFn:send,writer:Writer,session});
 expect(r.gestures).toBeDefined();
 expect(events).toEqual(['READ']);
 const fields={'#v43ReceiptProof':{value:'PROOF'},'#pickupCode':{value:'CREDENTIAL'},'#phoneScan':{value:'LABEL1'},'#v43CashConfirmed':{checked:true}};
 const c={tell:jest.fn(),render:jest.fn(),$:s=>fields[s]||null};
 const card={dataset:{v44LocalReceipt:'CMD1'},querySelector:s=>s==='[data-local-proof]'?{checked:true}:{value:'PROOF'}};
 const run=(action,id='CMD1')=>r.gestures.run(action,id,{isConnected:true,closest:()=>card},c);
 const click=async(kind,fields={})=>{
   const out={textContent:''},inputs=Object.entries({target:'KM|CMD1',...fields}).map(([name,value])=>({name,value,type:typeof value==='boolean'?'checkbox':'text',checked:value===true}));
   const form={getAttribute:()=>kind,querySelectorAll:()=>inputs};
   const button={disabled:false,isConnected:true,nextElementSibling:out,closest:()=>form,getAttribute:()=>kind};
   await r.listeners.find(x=>x.t==='click'&&!x.c).f({target:{closest:()=>button}});
   return out;
 };
 const expectWrite=async(fn,url,{sessionRead=false}={})=>{
   const start=events.length;await fn();
   expect(events.slice(start)).toEqual(['POST '+url,...(sessionRead?['GET /api/pickup/client-session/s1']:[]),'READ']);
   expect(send.mock.calls.filter(([u,o])=>u===url&&o.method==='POST').length).toBeGreaterThan(0);
 };
 return {r,run,click,c,events,send,session,expectWrite,orderId,fields};
}
test('écritures autorisées du poste : réception locale et cash, chacune suivie d’une relecture ; geste inconnu refusé',async()=>{
 const x=await operational();
 expect(x.r.gestures.has('delete-order')).toBe(false);
 await x.run('delete-order');expect(x.send).not.toHaveBeenCalled();
 await x.expectWrite(()=>x.run('relay-local-receipt'),'/api/orders/'+x.orderId+'/local-relay-receipt');
 expect(JSON.parse(x.send.mock.calls[0][1].body)).toEqual({physical_received:true,note:'PROOF'});
 await x.expectWrite(()=>x.run('v43-confirm-cash'),'/api/admin/workspaces/operations/market/KM/orders/CMD1/confirm-cash');
});
test('réception KOMBOX attestée : un writer canonique suivi de la relecture',async()=>{
 const x=await operational({draft:true});
 await x.expectWrite(()=>x.run('relay-finish','BOX1'),'/api/admin/workspaces/operations/market/KM/relay-shipments/EXP1/receive');
 expect(JSON.parse(x.send.mock.calls[0][1].body)).toEqual({scanned_labels:['LABEL1'],proof_ref:'PROOF'});
});
test('remise agent : open, scan, confirm et cancel relus ; préparer ne mute pas',async()=>{
 const x=await operational({tab:'pickup'});
 await x.run('pickup-open');expect(x.send).not.toHaveBeenCalled();
 await x.expectWrite(()=>x.run('pickup-auth'),'/api/pickup/client-session/open',{sessionRead:true});
 await x.expectWrite(()=>x.run('phone-submit'),'/api/pickup/client-session/s1/scan',{sessionRead:true});
 await x.expectWrite(()=>x.run('pickup-finish'),'/api/pickup/client-session/s1/confirm');
 await x.run('pickup-open');x.fields['#pickupCode'].value='CREDENTIAL';
 await x.expectWrite(()=>x.run('pickup-auth'),'/api/pickup/client-session/open',{sessionRead:true});
 await x.expectWrite(()=>x.run('pickup-cancel'),'/api/pickup/client-session/s1/cancel');
});
test('formulaires délégués : liste fermée de writers et relecture après chaque succès',async()=>{
 const x=await operational({operator:true});
 await x.click('unknown');expect(x.send).not.toHaveBeenCalled();
 const ops='/api/admin/workspaces/operations/market/KM/';
 await x.expectWrite(()=>x.click('receiveShipment',{target:'KM|EXP1',scanned_labels:'LABEL1'}),ops+'relay-shipments/EXP1/receive');
 await x.expectWrite(()=>x.click('receiveParcel',{target:'KM|P1',reason:'manual_entry'}),ops+'parcels/P1/receive');
 await x.expectWrite(()=>x.click('confirmCash',{cash_received:true}),ops+'orders/CMD1/confirm-cash');
 await x.expectWrite(()=>x.click('sessionOpen',{relais_id:'r1',credential:'CREDENTIAL'}),'/api/pickup/client-session/open');
 await x.expectWrite(()=>x.click('sessionScan',{code:'LABEL1'}),'/api/pickup/client-session/s1/scan');
 await x.expectWrite(()=>x.click('sessionConfirm'),'/api/pickup/client-session/s1/confirm');
 await x.expectWrite(()=>x.click('sessionOpen',{relais_id:'r1',credential:'CREDENTIAL'}),'/api/pickup/client-session/open');
 await x.expectWrite(()=>x.click('sessionCancel'),'/api/pickup/client-session/s1/cancel');
});
test('réception locale : 2xx sans disparition de la file bloque les écritures suivantes',async()=>{
 const x=await operational({keepPending:true});
 await x.expectWrite(()=>x.run('relay-local-receipt'),'/api/orders/'+x.orderId+'/local-relay-receipt');
 expect(x.r.app.innerHTML).toContain('Relecture du comptoir impossible');
 await x.run('relay-local-receipt');expect(x.send).toHaveBeenCalledTimes(1);
});
test('réception locale : réponse incertaine 503 bloque le poste sans nouvelle mutation',async()=>{
 const x=await operational({status:503});
 await x.run('relay-local-receipt');
 expect(x.r.app.innerHTML).toContain('Résultat non confirmé');
 await x.run('relay-local-receipt');expect(x.send).toHaveBeenCalledTimes(1);
});

test('V44 V2 attestation : uniquement une unité locale lue ; POST exact puis GET et relecture',async()=>{
 const x=await operational({tab:'pickup',v2:true});
 await x.run('pickup-attest-local','KM-MO01-B7Q4X01');expect(x.send).not.toHaveBeenCalled();
 await x.run('pickup-open','KM-MO01-B7Q4X00');
 await x.expectWrite(()=>x.run('pickup-auth'),'/api/pickup/client-session/open',{sessionRead:true});
 await x.run('pickup-attest-local','KM-MO01-B7Q4X02');expect(x.send).toHaveBeenCalledTimes(2);
 await x.expectWrite(()=>x.run('pickup-attest-local','KM-MO01-B7Q4X01'),'/api/pickup/client-session/s1/scan',{sessionRead:true});
 expect(JSON.parse(x.send.mock.calls[2][1].body)).toEqual({code:'ARTICLE:KM-MO01-B7Q4X01'});
 await x.run('pickup-attest-local','KM-MO01-B7Q4X01');expect(x.send).toHaveBeenCalledTimes(4);
 expect(x.session.localUnits()).toEqual([{ref:'KM-MO01-B7Q4X01',selected:true}]);
});
test('V44 V2 : attestation 2xx sans preuve unitaire dans GET bloque toute autre écriture',async()=>{
 const x=await operational({tab:'pickup',v2:true,keepUnitPending:true});
 await x.run('pickup-open','KM-MO01-B7Q4X00');await x.run('pickup-auth');
 await x.run('pickup-attest-local','KM-MO01-B7Q4X01');
 expect(x.r.app.innerHTML).toContain('Relecture du comptoir impossible');
 await x.run('pickup-finish');expect(x.send).toHaveBeenCalledTimes(4);
});
