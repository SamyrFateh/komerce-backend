/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/records/records-read.js'), 'utf8');

test.each([
  ['orders', 'dashboard.market.read', '/api/admin/dashboard/orders/market/KM', 'priority_orders'],
  ['clients', 'client.read', '/api/admin/entities/clients/market/KM?page=1&search=', 'clients'],
])('la destination %s du délégué charge une liste de marché et respecte le refus inter-marchés', async (id, capability, endpoint, rowsKey) => {
  const origin = 'https://komerce.test';
  const parent = { postMessage: jest.fn() };
  const listeners = {};
  const main = {querySelectorAll:()=>[], dataset:{}, addEventListener: jest.fn(), querySelector: () => null };
  const caps = { role: 'market_operator', destinations: [id], markets: [
    { market_code: 'CG', capabilities: ['team.read'] },
    { market_code: 'KM', capabilities: [capability] },
  ] };
  const fetch = jest.fn(async url => ({ ok: true, json: async () => url.includes('/session/')
    ? caps : { scope: { mode: 'market', market: { code: 'KM' } }, [rowsKey]: [] } }));
  const document = { getElementById: () => main, body: { dataset: { destination: id } } };
  const V43RecordsView = () => ({ clientConfig: { tabs: [], cols: [] },
    panel: () => 'Liste', heading: () => '', searchToolbar: () => '', tabs: () => '' });
  const window = { parent, V43RecordsView, addEventListener: (name, fn) => { listeners[name] = fn; } };
  await vm.runInNewContext(code, { window, document, fetch, location: { origin }, AbortController, URLSearchParams, clearTimeout });
  const select = market => listeners.message({ origin, source: parent, data: { type: 'km-v43-records-market', market } });
  select('CG');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/market-delegation/session/capabilities']);
  expect(main.innerHTML).toContain('Lecture indisponible');
  select('ALL');
  await new Promise(setImmediate);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/market-delegation/session/capabilities', endpoint]);
  expect(main.innerHTML).toContain('Liste');
  expect(main.innerHTML).not.toContain('G01 · Observer avant création');
});

test('le raccourci de signal ouvre uniquement une commande dans le contexte opérations autorisé',async()=>{
 const origin='https://komerce.test';
 const parent={postMessage:jest.fn()};
 const listeners={};
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:jest.fn()};
 const caps={role:'market_operator',destinations:['orders'],markets:[
  {market_code:'KM',capabilities:['dashboard.market.read','operations.read']},
  {market_code:'CG',capabilities:['dashboard.market.read']},
 ]};
 const fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('/session/')?caps:
  {order:{reference:'K123456',market:{code:'KM'}}}}));
 const V43RecordsView=()=>({labels:{orders:['Synthèse']},tabs:()=>'',panel:()=>'',infoRows:()=>''});
 const document={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 const window={parent,V43RecordsView,addEventListener:(name,fn)=>{listeners[name]=fn;}};
 await vm.runInNewContext(code,{window,document,fetch,location:{origin},AbortController,URLSearchParams,clearTimeout});
 listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'CG',reference:'K123456',orderMarket:'CG'}});
 await new Promise(setImmediate);
 expect(fetch.mock.calls.map(([url])=>url)).not.toContain('/api/admin/entities/orders/K123456');
 listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'KM',reference:'K123456',orderMarket:'KM'}});
 await new Promise(setImmediate);
 expect(fetch.mock.calls.map(([url])=>url)).toContain('/api/admin/entities/orders/K123456');
 expect(main.innerHTML).toContain('Commande 360');
});

test('Client 360 annonce le périmètre consolidé et revient au marché de départ', async () => {
 const origin='https://komerce.test', parent={postMessage:jest.fn()}, handlers={}, listeners={};
 const main={querySelectorAll:()=>[],dataset:{},querySelector:()=>null,addEventListener:(name,fn)=>{handlers[name]=fn;}};
 const phone='+2691234567';
 const caps={role:'market_operator',destinations:['clients'],markets:['CM','KM'].map(market_code=>({market_code,capabilities:['client.read']}))};
 const fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('/session/')?caps:url.includes('/market/')
  ?{scope:{mode:'market',market:{code:'KM'}},clients:[{phone,name:'Client'}]}
  :{scope:{mode:'market'},client:{phone},orders:[{market:{code:'CM'}}]}}));
 const V43RecordsView=()=>({clientConfig:{tabs:[],cols:[]},labels:{clients:[]},panel:()=>'',heading:()=>'',searchToolbar:()=>'',listTable:()=>'',tabs:()=>'',infoRows:()=>''});
 const document={getElementById:()=>main,body:{dataset:{destination:'clients'}}};
 const window={parent,V43RecordsView,addEventListener:(name,fn)=>{listeners[name]=fn;}};
 await vm.runInNewContext(code,{window,document,fetch,location:{origin},AbortController,URLSearchParams,clearTimeout});
 listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'KM'}});
 await new Promise(setImmediate);
 handlers.click({target:{closest:key=>key==='[data-b4-open]'?{dataset:{b4Open:'0'}}:null}});
 await new Promise(setImmediate);
 expect(main.innerHTML).toContain('tous mes marchés autorisés');
 expect(main.innerHTML).toContain('marché KM');
 handlers.click({target:{closest:key=>key==='[data-record-command]'?{dataset:{recordCommand:'back'}}:null}});
 expect(fetch.mock.calls.at(-1)[0]).toContain('/clients/market/KM');
});

test('observation autonome : référence exacte, lectures simultanées, avant/après sans writer',async()=>{
 const events={},main={querySelectorAll:()=>[],dataset:{},addEventListener:(k,f)=>events[k]=f};
 const window={addEventListener(){}};window.parent=window;
 const caps={role:'market_operator',destinations:['orders','hub','ops','communications'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read','client.read']}]};
 let status='pending',revoked=false;const calls=[];
 const fetch=async(url,o)=>{calls.push([url,o?.method]);const body=url==='/api/auth/me'?{id:'00000000-0000-4000-8000-000000000001',role:caps.role}:url.endsWith('capabilities')?(revoked?{role:'client',destinations:[]}:caps):url.includes('/entities/orders/')?{order:{reference:'K123456',market:{code:'KM'},status,simulation_scope:'RCT1'},notifications:[],history:[]}:url.includes('/hub/board')?{scope:'HUB_GLOBAL',audience:'MARKET_SCOPED',markets:['KM'],orders:[{reference:'K123456',market:'KM',current_phase:status}]}:url.includes('/operations/market/')?{scope:{mode:'market',market:{code:'KM'}},control_chain:{population:{simulation_scope:'RCT1',total:1,shown:1,complete:true},orders:[{order_reference:'K123456',stage:status}]}}:{market_code:'KM',total:0,records:[]};return{ok:true,json:async()=>body};};
 const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await vm.runInNewContext(code,{window,document:doc,fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams});
 expect(main.innerHTML).toContain('Observation systémique');expect(main.innerHTML).toContain('RCT1');
 const click=s=>events.click({target:{closest:k=>k===s?{}:null}});
 click('[data-observe-before]');status='paid';click('[data-observe-refresh]');await new Promise(setImmediate);
 expect(main.innerHTML).toContain('pending → paid');
 expect(calls.every(([,method])=>!method||method==='GET')).toBe(true);
 revoked=true;click('[data-observe-refresh]');await new Promise(setImmediate);
 expect(main.innerHTML).not.toContain('pending → paid');expect(main.innerHTML).toContain('effacées');
});

test('une commande hors liste prioritaire reste accessible par référence exacte sans élargir le marché',async()=>{
 const events={},listeners={},parent={postMessage(){}},region={innerHTML:''},count={textContent:''};
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:(k,f)=>events[k]=f,querySelector:s=>s==='[data-record-results]'?region:count};
 const window={parent,addEventListener:(k,f)=>listeners[k]=f,V43RecordsView:()=>({heading:()=>'',searchToolbar:()=>'',panel:(_,body)=>body,listTable:()=>'',tabs:()=>'',labels:{orders:[]},infoRows:()=>''})};
 const caps={role:'market_operator',destinations:['orders'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read']}]};
 let foreign=false;const calls=[];
 const fetch=async url=>{calls.push(url);return{ok:true,json:async()=>url.endsWith('capabilities')?caps:url.includes('/dashboard/orders')?{scope:{mode:'market',market:{code:'KM'}},priority_orders:[]}:{order:{reference:'K123456',market:{code:foreign?'CG':'KM'}}}};};
 const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await vm.runInNewContext(code,{window,document:doc,fetch,location:{origin:'https://test'},AbortController,URLSearchParams,clearTimeout});
 listeners.message({origin:'https://test',source:parent,data:{type:'km-v43-records-market',market:'KM'}});await new Promise(setImmediate);
 events.input({target:{id:'list-search',value:'K123456'}});
 expect(region.innerHTML).toContain('Ouvrir la commande par référence exacte');
 const click=action=>events.click({target:{closest:s=>s==='[data-record-command]'?{dataset:{recordCommand:action}}:null}});
 click('exact');await new Promise(setImmediate);expect(main.innerHTML).toContain('Commande 360');
 foreign=true;click('back');await new Promise(setImmediate);click('exact');await new Promise(setImmediate);
 expect(main.innerHTML).toContain('Lecture indisponible');expect(main.innerHTML).not.toContain('Commande 360');
 expect(calls.filter(u=>u.includes('/entities/orders/'))).toEqual(['/api/admin/entities/orders/K123456','/api/admin/entities/orders/K123456']);
});


test('recette guidée : étape, baseline, constat, scope et révocation restent liés', async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
 const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,f)=>events[k]=f};
 const window={addEventListener:(k,f)=>events[k]=f};window.parent=window;
 const caps={role:'market_operator',destinations:['orders','hub','ops','communications'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read','client.read']}]};
 let status='pending',scope='RCT1',revoked=false,limited=false;const calls=[];
 const fetch=async(url,o)=>{calls.push([url,o?.method]);const body=url==='/api/auth/me'?{id:'00000000-0000-4000-8000-000000000001',role:caps.role}:url.endsWith('capabilities')?(revoked?{role:'client',destinations:[]}:limited?{...caps,destinations:['orders','ops']}:caps):url.includes('/entities/orders/')?{order:{reference:'K123456',market:{code:'KM'},status,simulation_scope:scope},notifications:[],history:[],purchasing:{purchase_orders:[{id:'PO-1',status}]},parcels:[{reference:'BOX-1',status}]}:url.includes('/hub/board')?{scope:'HUB_GLOBAL',audience:'MARKET_SCOPED',markets:['KM'],orders:[{reference:'K123456',market:'KM',current_phase:status}]}:url.includes('/operations/market/')?{scope:{mode:'market',market:{code:'KM'}},control_chain:{population:{simulation_scope:scope,total:1,shown:1,complete:true},orders:[{order_reference:'K123456',stage:status}]}}:{market_code:'KM',total:0,records:[]};return{ok:true,json:async()=>body};};
 const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await boot({window,document:doc,fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams});
 const click=s=>events.click({target:{closest:k=>k===s?{}:null}});
 const change=(id,value)=>events.change({target:{id,value}});
 const flush=async()=>{for(let i=0;i<80;i++)await Promise.resolve()};
 const has=s=>main.innerHTML.includes(s);
 assert(has('G12 · Invendus')&&has('G01 · Commande'),'12-step catalog');
 assert(has('0 / 12 étapes constatées')&&has('Votre mission')&&has('Résultat attendu'),'action-first guide');
 click('[data-observe-next]');assert(has('Parcours guidé · G02')&&!has('Commande & paiement'),'explicit next clears snapshot');
 click('[data-observe-prev]');assert(has('Parcours guidé · G01'),'explicit previous');
 change('observe-step','G05');assert(has('Parcours guidé · G05')&&!has('Commande & paiement'),'step clears old read');
 click('[data-observe-before]');assert(!has('Avant figé pour'),'cannot freeze stale snapshot');
 click('[data-observe-refresh]');await flush();click('[data-observe-before]');assert(has('Avant figé pour G05')&&!has('Comparaison avant / après'),'baseline distinct from comparison');
 change('observe-step','G06');assert(has('Parcours guidé · G05'),'step locked');
 click('[data-observe-next]');assert(has('Parcours guidé · G05'),'next locked during baseline');
 change('observe-verdict','partial');assert(!has('value="partial" selected'),'verdict forbidden before refresh');
 status='received';click('[data-observe-before]');click('[data-observe-refresh]');await flush();assert(has('pending → received')&&has('PO-1 · pending → PO-1 · received')&&has('BOX-1 · pending → BOX-1 · received'),'linked delta, immutable baseline');
 change('observe-verdict','partial');assert(has('value="partial" selected')&&has('À AUDITER'),'human verdict only');
 click('[data-observe-refresh]');await flush();assert(!has('value="partial" selected'),'new read invalidates verdict');
 scope='RCT2';click('[data-observe-refresh]');await flush();assert(!has('Avant figé pour')&&has('avant et constat effacés'),'scope change purge');
 click('[data-observe-before]');limited=true;click('[data-observe-refresh]');await flush();assert(!has('Avant figé pour')&&has('avant et constat effacés'),'authority change purge');
 click('[data-observe-before]');revoked=true;click('[data-observe-refresh]');await flush();assert(!has('Avant figé pour')&&!has('BOX-1')&&has('effacées'),'revocation purge');
 revoked=false;limited=false;click('[data-observe-refresh]');await flush();click('[data-observe-before]');click('[data-observe-reset]');assert(!has('Avant figé pour')&&!has('Commande & paiement'),'explicit reset');
 assert(calls.every(([,method])=>!method||method==='GET'),'GET only');
};
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});


test('fil de recette : PO exacte, constats indépendants et changement d’identité', async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
 const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,f)=>events[k]=f};
 const window={addEventListener:(k,f)=>events[k]=f};window.parent=window;
 const actorA='00000000-0000-4000-8000-000000000001',actorB='00000000-0000-4000-8000-000000000002',po='10000000-0000-4000-8000-000000000001';
 let actor=actorA,scope='RCT1',status='pending',central=true,readOnly=false,flip=false,meReads=0;const calls=[];
 const fetch=async(url,o)=>{calls.push([url,o?.method]);const role=central?'admin':'market_operator';const caps={role,central,destinations:['orders'],contextual:central?['purchase']:[],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read']}]};let body;
 if(url==='/api/auth/me'){meReads++;body={id:flip&&meReads%2===0?actorB:actor,role};}
 else if(url.endsWith('capabilities'))body=caps;
 else if(url.includes('/entities/orders/'))body={order:{reference:'K123456',market:{code:'KM'},status,simulation_scope:scope},history:[],notifications:[],purchasing:{read_only:readOnly,purchase_orders:[{id:po,status},{id:'invalid',status}]}};
 else throw Error('unexpected request '+url);
 return{ok:true,json:async()=>body};};
 const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await boot({window,document:doc,fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams});
 const click=s=>events.click({target:{closest:k=>k===s?{}:null}});
 const change=(id,value)=>events.change({target:{id,value}});
 const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve()};
 const refresh=async()=>{click('[data-observe-refresh]');await flush()};
 const has=s=>main.innerHTML.includes(s);
 const record=()=>{change('observe-verdict','partial');click('[data-observe-record]')};
 change('observe-step','G02');await refresh();click('[data-observe-before]');
 assert(has('/admin/workspaces/purchasing?po='+po)&&!has('/admin/workspaces/purchasing?po=invalid')&&has('rel="noopener"'),'exact authorized PO link only');
 click('[data-observe-record]');assert(!has('1 constat(s)'),'no commit before comparison');
 status='sent';await refresh();record();click('[data-observe-record]');
 assert(!has('Comparaison avant / après'),'new step requires fresh read');
 change('observe-step','G03');await refresh();
 assert(has('1 constat(s)')&&has('pending → sent'),'history retained');
 assert(has('Bilan de recette de la commande')&&has('Exporter le bilan (JSON)')&&has('Non joué'),'human summary, unplayed stages remain explicit');
 click('[data-observe-before]');status='confirmed';await refresh();record();await refresh();
 assert(has('2 constat(s)')&&has('sent → confirmed')&&has('pending → sent'),'two independent observations');
 assert(has('2 / 12 étapes constatées')&&has('data-observe-stage="G03"'),'summary navigation and distinct stage count');
 actor=actorB;await refresh();assert(!has('constat(s)')&&!has('pending → sent')&&has('fil effacé'),'same-role identity change purges history even with no active baseline');
 assert(!has('Bilan de recette de la commande')&&!has('Exporter le bilan (JSON)'),'summary and export hidden after identity change');
 click('[data-observe-before]');status='paid';await refresh();record();await refresh();
 scope='RCT2';await refresh();assert(!has('constat(s)')&&has('fil effacé'),'simulation change purges history');
 central=false;await refresh();click('[data-observe-before]');assert(!has('/admin/workspaces/purchasing?po=')&&has('non autorisé'),'no delegated PO link');
 central=true;readOnly=true;await refresh();click('[data-observe-before]');assert(!has('/admin/workspaces/purchasing?po='),'read-only projection forbids link');
 click('[data-observe-reset]');readOnly=false;await refresh();click('[data-observe-before]');status='received';await refresh();record();await refresh();
 assert(has('1 constat(s)'),'new context trace');
 click('[data-observe-clear-history]');assert(!has('constat(s)'),'clear history explicit');
 actor=actorA;flip=true;meReads=0;await refresh();assert(has('effacées')&&!has('Commande & paiement'),'identity changed within read fails closed');
 assert(calls.every(([,method])=>!method||method==='GET'),'GET only');
};
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});


test('observation croisée : finance, transit et relais corrélés à la référence et au marché', async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
 const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,f)=>events[k]=f};
 const window={addEventListener:(k,f)=>events[k]=f};window.parent=window;
 const id='00000000-0000-4000-8000-000000000001';let financeRight=true,foreign=false,received=0,broken=false;const calls=[];
 const own='K123456',other='K999999';
 const fetch=async(url,o)=>{calls.push([url,o?.method]);const caps={role:'market_operator',central:false,destinations:['orders'],markets:[{market_code:'KM',capabilities:['operations.read',...(financeRight?['finance.read']:[])]}]};let body;
 if(url==='/api/auth/me')body={id,role:caps.role};
 else if(url.endsWith('capabilities'))body=caps;
 else if(url.includes('/entities/orders/'))body={order:{reference:own,market:{code:'KM'},status:'paid',simulation_scope:'RCT1'},history:[],notifications:[]};
 else if(url.includes('/accounting/'))body={scope:{code:foreign?'CG':'KM'},filters:{from:'2026-12-01',to:'2026-12-04'},collections:[{order_ref:own,amount_kmf:900},{order_ref:other,amount_kmf:999999}],invoices:[{order_ref:own,invoice_number:'INV-OWN',payment_status:'paid'},{order_ref:other,invoice_number:'INV-FOREIGN'}],deposits:[{deposit_ref:'DEPOSIT-UNLINKED'}]};
 else if(url.includes('/shipping-customs/'))body={scope:{code:foreign?'CG':'KM'},transit:{ready:[{order_ref:own,reference:'PARCEL-OWN',status:'shipped'},{order_ref:other,reference:'PARCEL-FOREIGN'}],in_transit:[],history:[{order_ref:own,parcel_ref:'PARCEL-OWN',event_type:'transit_confirmed'}]},customs:{shipments:[{reference:'CUSTOMS-UNLINKED'}]}};
 else if(url.includes('/relay-shipments'))body={market:{code:foreign?'CG':'KM'},shipments:[{reference:'SHIP-OWN',stage:'arrived',boxes:[{reference:'BOX-OWN',orders:[{reference:own,items:broken?null:[{order_item_id:'ITEM-OWN',expected:1,received,handed:0}]},{reference:other,items:[{order_item_id:'ITEM-FOREIGN'}]}]},{reference:'BOX-FOREIGN',orders:[{reference:other,items:[]}]}]}]};
 else throw Error('unexpected '+url);
 return{ok:true,json:async()=>body};};
 const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await boot({window,document:doc,fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams});
 const click=s=>events.click({target:{closest:k=>k===s?{}:null}});
 const flush=async()=>{for(let i=0;i<120;i++)await Promise.resolve()};
 const refresh=async()=>{click('[data-observe-refresh]');await flush()};
 const has=s=>main.innerHTML.includes(s);
 assert(has('900 KMF')&&has('INV-OWN')&&!has('999999 KMF')&&!has('INV-FOREIGN')&&!has('DEPOSIT-UNLINKED'),'exact finance only');
 assert(has('PARCEL-OWN')&&has('transit_confirmed')&&!has('PARCEL-FOREIGN')&&!has('CUSTOMS-UNLINKED'),'exact transit only');
 assert(has('SHIP-OWN')&&has('BOX-OWN')&&has('ITEM-OWN')&&!has('ITEM-FOREIGN')&&!has('BOX-FOREIGN'),'exact relay articles only');
 assert(has('pas de filtre de simulation natif')&&has('RCT1'),'explicit simulation limitation');
 click('[data-observe-before]');received=1;await refresh();
 assert(has('Reçu · 0')&&has('Reçu · 1')&&has('Comparaison avant / après'),'before and after receipt');
 broken=true;await refresh();assert(has('Lecture indisponible ou divergente'),'malformed nested projection unavailable');
 broken=false;foreign=true;await refresh();assert(!has('INV-OWN</li>')&&!has('BOX-OWN</li>')&&has('Lecture indisponible ou divergente'),'market mismatch refused');
 foreign=false;financeRight=false;const from=calls.length;await refresh();assert(!calls.slice(from).some(([u])=>u.includes('/accounting/'))&&!has('INV-OWN')&&has('Lecture non autorisée'),'revoked finance right no request, baseline purged');
 assert(calls.every(([,method])=>!method||method==='GET'),'GET only');
};
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});

test.each([['admin',true,'/api/admin/market-settlements/markets/KM/settlements'],['market_operator',false,'/api/market-delegation/markets/KM/settlements']])('G11 règlement utilise le lecteur canonique de %s',async(role,central,endpoint)=>{
 const actor='00000000-0000-4000-8000-000000000001',reference='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
 const caps={role,central,destinations:['orders','cash'],markets:[{market_code:'KM',capabilities:['operations.read','finance.read']}]};
 const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,fn)=>events[k]=fn};
 const window={addEventListener(){}};window.parent=window;
 const calls=[];let status='READY';
 const fetch=async(url,options)=>{calls.push([url,options]);const data=url.endsWith('capabilities')?caps:url.endsWith('/me')?{id:actor,role}:url===endpoint?{market:{code:'KM'},settlements:[{id:reference,status,amount:900,currency:'KMF'},{id:other,status:'FOREIGN_SENTINEL'}]}:null;if(!data)throw Error('wrong endpoint');return {ok:true,json:async()=>data};};
 await vm.runInNewContext(code,{window,document:{getElementById:()=>main,body:{dataset:{destination:'orders'}}},fetch,location:{search:'?observe_object=settlement&market=KM&reference='+reference},URLSearchParams,AbortController});
 const click=key=>events.click({target:{closest:selector=>selector===key?{}:null}});
 expect(main.innerHTML).toContain('READY');expect(main.innerHTML).not.toContain('FOREIGN_SENTINEL');
 expect(main.innerHTML).not.toContain('finance/index.html?recette=G11');
 click('[data-object-before]');expect(main.innerHTML).toContain('/dashboards/v43/finance/index.html?recette=G11&amp;settlement='+reference+'&amp;market=KM');
 status='PAID';click('[data-object-read]');await new Promise(setImmediate);expect(main.innerHTML).toContain('PAID');
 expect(calls.filter(([url])=>url.includes('/settlements')).map(([url])=>url)).toEqual([endpoint,endpoint]);
 expect(calls.every(([,options])=>!options.method)).toBe(true);
});

test('un dépôt G11 se compare par référence exacte sans requête commande ni écriture',async()=>{
 const actor='00000000-0000-4000-8000-000000000001';
 const caps={role:'market_operator',destinations:['orders','cash'],markets:[{market_code:'KM',capabilities:['operations.read','finance.read']}]};
 let status='pending';const events={};
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:(name,fn)=>events[name]=fn};
 const window={addEventListener(){}};window.parent=window;
 const fetch=jest.fn(async url=>({ok:true,json:async()=>url.endsWith('capabilities')?caps:url.endsWith('/me')?{id:actor,role:caps.role}:{
  scope:{code:'KM'},deposits:[{deposit_ref:'D-001',status},{deposit_ref:'D-002',status:'étranger'}],
 }}));
 const document={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await vm.runInNewContext(code,{window,document,fetch,location:{search:'?observe_object=deposit&market=KM&reference=D-001'},URLSearchParams,AbortController});
 const click=key=>events.click({target:{closest:selector=>selector===key?{}:null}});
 click('[data-object-before]');status='verified';click('[data-object-read]');await new Promise(setImmediate);
 expect(main.innerHTML).toContain('pending');expect(main.innerHTML).toContain('verified');
 click('[data-object-record]');expect(main.innerHTML).not.toContain('Constat consigné dans cette fenêtre');
 events.change({target:{id:'observe-object-verdict',value:'Écart constaté'}});click('[data-object-record]');
 expect(main.innerHTML).toContain('Constat consigné dans cette fenêtre : Écart constaté');
 click('[data-object-reset]');expect(main.innerHTML).not.toContain('Constat consigné dans cette fenêtre');
 expect(main.innerHTML).not.toContain('étranger');
 expect(fetch.mock.calls.every(([url,options])=>!url.includes('/entities/orders/')&&!options.method)).toBe(true);
});


test('G11/G12 : autorité propre à l’objet, marché et fin de session', async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
 const id='00000000-0000-4000-8000-000000000001',uuid='00000000-0000-4000-8000-000000000002';
 async function start(kind,rights,dest,market='KM',role='market_operator'){
   let caps={role,central:role==='admin',destinations:dest,markets:[{market_code:'KM',capabilities:rights}]};
   let status='pending';const calls=[],events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,f)=>events[k]=f};
   const window={addEventListener:(k,f)=>events[k]=f};window.parent=window;
   const fetch=async(url,o)=>{calls.push([url,o]);let body;
    if(url.endsWith('capabilities'))body=caps;
    else if(url.endsWith('/me'))body={id,role};
    else if(url.includes('/accounting/'))body={scope:{code:'KM'},deposits:[{deposit_ref:'D-001',status}]};
    else if(url.endsWith('/settlements'))body={market:{code:'KM'},settlements:[{id:uuid,status}]};
    else if(url.includes('/unsold/'))body={id:uuid,market_code:'KM',status};
    else throw Error('unexpected '+url);
    return {ok:true,json:async()=>body};
   };
   await boot({window,document:{getElementById:()=>main,body:{dataset:{destination:'orders'}}},fetch,location:{search:'?observe_object='+kind+'&market='+market+'&reference='+(kind==='deposit'?'D-001':uuid)},AbortController,URLSearchParams});
   return {main,calls,events,change:s=>status=s,revoke:()=>caps={...caps,destinations:[]}};
 }
 const finance=await start('deposit',['finance.read'],['cash']);
 assert(finance.main.innerHTML.includes('pending')&&finance.calls.some(([u])=>u.includes('/accounting/')),'finance-only no orders capability');
 const settlement=await start('settlement',['finance.read'],['cash']);
 assert(settlement.main.innerHTML.includes('pending'),'settlement finance-only');
 const stock=await start('unsold',['operations.read'],['stock']);
 assert(stock.main.innerHTML.includes('pending'),'stock-only no order destination');
 for(const [kind,caps,dest,market] of [['deposit',['operations.read'],['orders','cash'],'KM'],['unsold',['finance.read'],['cash','stock'],'KM'],['settlement',['finance.read'],['cash'],'CG'],['deposit',['finance.read'],['orders'],'KM']]){
  const denied=await start(kind,caps,dest,market);
  assert(denied.calls.length===1&&denied.main.textContent==='Observation non autorisée.','deny '+kind+' '+market);
 }
 const admin=await start('settlement',[],['cash'],'KM','admin');
 assert(admin.main.innerHTML.includes('pending'),'admin central market bounded');
 const click=s=>finance.events.click({target:{closest:k=>k===s?{}:null}});
 click('[data-object-before]');finance.change('verified');click('[data-object-read]');
 for(let i=0;i<80;i++)await Promise.resolve();
 assert(finance.main.innerHTML.includes('pending')&&finance.main.innerHTML.includes('verified'),'before after');
 finance.revoke();click('[data-object-read]');for(let i=0;i<80;i++)await Promise.resolve();
 assert(!finance.main.innerHTML.includes('pending')&&!finance.main.innerHTML.includes('verified'),'revocation purge');
 stock.events.pagehide();assert(stock.main.innerHTML==='','pagehide purge');
 assert(finance.calls.every(([u,o])=>!u.includes('/entities/orders/')&&!o.method),'read only');
};
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});

test.each([true,false])('G10 ouvre uniquement une commande projetée au relais (%s)',async exact=>{
 const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,f)=>events[k]=f};
 const window={addEventListener(){}};window.parent=window;
 const actor={id:'00000000-0000-4000-8000-000000000001',role:'admin'};
 const caps={role:'admin',central:true,destinations:['orders','relay'],markets:[{market_code:'KM',capabilities:[]}]};
 const calls=[];
 const fetch=async(url,o)=>{
  calls.push([url,o?.method]);
  const body=url.endsWith('capabilities')?caps:url.endsWith('/me')?actor:url.endsWith('/orders/K123456')?{order:{reference:'K123456',market:{code:'KM'}}}
   :url==='/api/relay/orders?market=KM&reference=K123456&limit=100'?{orders:[{market_code:exact?'KM':'CG',reference:'K123456'}]}:null;
  return {ok:!!body,json:async()=>body};
 };
 await vm.runInNewContext(code,{window,document:{getElementById:()=>main,body:{dataset:{destination:'orders'}}},
  fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams});
 events.change({target:{id:'observe-step',value:'G10'}});
 const click=key=>events.click({target:{closest:selector=>selector===key?{}:null}});
 click('[data-observe-refresh]');await new Promise(setImmediate);click('[data-observe-before]');
 const link='/relay/index.html?recette=G10&amp;market=KM&amp;order=K123456';
 if(exact)expect(main.innerHTML).toContain(link);else expect(main.innerHTML).not.toContain(link);
 expect(calls.map(([url])=>url)).toContain('/api/relay/orders?market=KM&reference=K123456&limit=100');
 expect(calls.every(([,method])=>!method)).toBe(true);
});

test('G07 propose uniquement la KomBox corrélée par le dossier Hub avant le départ',async()=>{
 const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,f)=>events[k]=f};
 const window={addEventListener(){}};window.parent=window;
 const actor={id:'00000000-0000-4000-8000-000000000001',role:'admin'};
 const caps={role:'admin',central:true,destinations:['orders','hub','shipping','relay'],markets:[{market_code:'KM',capabilities:[]}]};
 const calls=[];
 const fetch=async(url,o)=>{
  calls.push([url,o?.method]);
  const body=url.endsWith('capabilities')?caps:url.endsWith('/me')?actor:url.endsWith('/orders/K123456')?{order:{reference:'K123456',market:{code:'KM'}}}
   :url.includes('/hub/board')?{scope:'HUB_GLOBAL',markets:['KM'],orders:[{reference:'K123456',market:'KM'}]}
   :url.includes('/hub/dossier')?{market:{code:'KM'},open_shipments:[{reference:'INT-77'}],boxes:[
     {reference:'KB-1',shipment_ref:'INT-77',contents:[{order_ref:'K123456'}]},
     {reference:'KB-2',shipment_ref:'INT-88',contents:[{order_ref:'K-OTHER'}]},
     {reference:'KB-PAST',shipment_ref:'INT-PAST',contents:[{order_ref:'K123456'}]},
   ]}:null;
  return {ok:!!body,json:async()=>body};
 };
 await vm.runInNewContext(code,{window,document:{getElementById:()=>main,body:{dataset:{destination:'orders'}}},
  fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams});
 events.change({target:{id:'observe-step',value:'G07'}});
 const click=key=>events.click({target:{closest:selector=>selector===key?{}:null}});
 click('[data-observe-refresh]');await new Promise(setImmediate);click('[data-observe-before]');
 expect(main.innerHTML).toContain('/shipping/index.html?recette=G07&amp;market=KM&amp;order=K123456&amp;shipment=INT-77&amp;box=KB-1');
 expect(main.innerHTML).toContain('/hub/index.html?recette=G07&amp;market=KM&amp;order=K123456&amp;shipment=INT-77&amp;box=KB-1');
 expect(main.innerHTML).not.toContain('/hub/index.html?recette=G07&amp;market=KM&amp;order=K123456&amp;shipment=INT-PAST');
 expect(main.innerHTML).not.toContain('INT-88');
 expect(calls.every(([,method])=>!method)).toBe(true);
});


test.each([
  ['orders','dashboard.market.read','orders','/api/admin/dashboard/orders/market/KM','?v44_records=1'],
  ['clients','client.read','clients','/api/admin/entities/clients/market/KM',''],
])('%s : la page devenue vide revient à la dernière page du serveur', async (id,capability,rowsKey,endpoint,search) => {
  const origin='https://komerce.test',parent={postMessage:jest.fn()},events={},listeners={};
  const main={querySelectorAll:()=>[],dataset:{},querySelector:()=>null,addEventListener:(key,fn)=>events[key]=fn};
  const caps={role:'market_operator',destinations:[id],markets:[{market_code:'KM',capabilities:[capability]}]};
  let shrinking=false;
  const fetch=jest.fn(async url=>{
    if(url.endsWith('capabilities'))return{ok:true,json:async()=>caps};
    const params=new URL(url,origin).searchParams;
    const page=Number(params.get('page'));
    const totalPages=shrinking?1:2;
    return {ok:true,json:async()=>({scope:{mode:'market',market:{code:'KM'}},
      [rowsKey]:[],pagination:{page,total_pages:totalPages,total:totalPages*25}})};
  });
  const window={parent,addEventListener:(key,fn)=>listeners[key]=fn,
    V43RecordsView:()=>({clientConfig:{tabs:[],cols:[]},heading:()=>'',searchToolbar:()=>'',tabs:()=>'',panel:(_,body)=>body,listTable:()=>''})};
  const document={getElementById:()=>main,body:{dataset:{destination:id}}};
  await vm.runInNewContext(code,{window,document,fetch,location:{origin,search},AbortController,URLSearchParams,clearTimeout});
  listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'KM'}});
  await new Promise(setImmediate);
  expect(main.innerHTML).toContain('Page 1 sur 2');
  shrinking=true;
  events.click({target:{closest:s=>s==='[data-record-command]'?{dataset:{recordCommand:'next'}}:null}});
  await new Promise(setImmediate);
  const calls=fetch.mock.calls.map(([url])=>url).filter(url=>url.startsWith(endpoint));
  expect(calls.map(url=>new URL(url,origin).searchParams.get('page'))).toEqual(['1','2','1']);
  expect(main.innerHTML).not.toContain('Page 2 sur');
  expect(main.innerHTML).not.toContain('Lecture indisponible');
});

test.each([
 ['KM',true,true],
 ['CG',true,false],
 ['KM',false,false],
])('mode découverte %s / autorité %s : aucun appel métier et contrôle du périmètre',async(market,allowed,visible)=>{
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:jest.fn()};
 const caps={role:'market_operator',destinations:['orders'],markets:[{market_code:'KM',capabilities:allowed?['operations.read','dashboard.market.read']:['dashboard.market.read']}]};
 const fetch=jest.fn(async()=>({ok:true,json:async()=>caps}));
 const document={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 const window={addEventListener:jest.fn()};window.parent=window;
 await vm.runInNewContext(code,{window,document,fetch,location:{origin:'https://komerce.test',search:'?learn=1&market='+market},AbortController,URLSearchParams,clearTimeout});
 expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/market-delegation/session/capabilities']);
 if(!visible){expect(main.textContent).toBe('Observation non autorisée.');return;}
 expect(main.innerHTML).toContain('Découvrir Komerce');
 expect(main.innerHTML).toContain('apprentissage sans commande');
 expect(main.innerHTML.match(/Vérifier ma compréhension/g)).toHaveLength(12);
 expect(main.innerHTML).toContain('G01 · Commande et encaissement');
 expect(main.innerHTML).toContain('G12 · Invendus');
 expect(main.innerHTML).not.toContain('data-observe-before');
 expect(main.innerHTML).not.toContain('data-observe-record');
});

test('export du bilan : nouvelle lecture autorisée, contenu humain minimal et révocation',async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
  const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,fn)=>events[k]=fn};
  const window={addEventListener(){}};window.parent=window;
  const actor='00000000-0000-4000-8000-000000000001';
  const caps={role:'market_operator',central:false,destinations:['orders'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read']}]};
  let status='pending',revoked=false,reads=0,downloads=0,exported;
  const fetch=async(url,o)=>{const data=url.endsWith('capabilities')?(revoked?{role:'client',destinations:[]}:caps):url.endsWith('/me')?{id:actor,role:caps.role}:url.includes('/entities/orders/')?(reads++,{order:{reference:'K123456',market:{code:'KM'},status,simulation_scope:'RCT1',payment:{reference:'PAYMENT_PRIVATE_SENTINEL'}},history:[],notifications:[]}):null;if(!data)throw Error('unexpected GET');return {ok:true,json:async()=>data};};
  const doc={getElementById:()=>main,body:{dataset:{destination:'orders'},appendChild(){}},createElement:()=>({click(){downloads++},remove(){}})};
  const Blob=class{constructor(parts){this.parts=parts;}};
  const URL={createObjectURL(blob){exported=JSON.parse(blob.parts[0]);return 'blob:local';},revokeObjectURL(){}};
  await boot({window,document:doc,fetch,location:{search:'?observe=K123456&market=KM'},AbortController,URLSearchParams,Blob,URL,setTimeout:fn=>fn()});
  const click=s=>events.click({target:{closest:k=>k===s?{}:null}});
  const flush=async()=>{for(let i=0;i<120;i++)await Promise.resolve()};
  click('[data-observe-before]');status='paid';click('[data-observe-refresh]');await flush();
  events.change({target:{id:'observe-verdict',value:'gap'}});click('[data-observe-record]');
  assert(main.innerHTML.includes('Bilan de recette de la commande'),'summary immediately available');
  const prev=reads;click('[data-observe-export]');await flush();
  assert(downloads===1&&reads>prev,'explicit download with new server read');
  assert(exported.certification==='NOT_PROVEN'&&exported.market==='KM'&&exported.order_reference==='K123456','human-only report bound to exact order');
  assert(exported.stages.length===12&&exported.stages[0].verdict==='Écart constaté'&&exported.stages[1].verdict==='Non joué','unplayed not counted');
  assert(!JSON.stringify(exported).includes('PAYMENT_PRIVATE_SENTINEL')&&!JSON.stringify(exported).includes(actor)&&!('comparison' in exported.observations[0]),'no sensitive projections or actor id');
  revoked=true;click('[data-observe-export]');await flush();
  assert(downloads===1&&!main.innerHTML.includes('Exporter le bilan (JSON)'),'revocation blocks subsequent export');
 };
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});

test('reprise de bilan : données déclaratives seulement, refus du mauvais périmètre et nouveau baseline',async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
  const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,fn)=>events[k]=fn};
  const window={addEventListener(){}};window.parent=window;
  const actor='00000000-0000-4000-8000-000000000001',reference='K123456';
  const caps={role:'market_operator',central:false,destinations:['orders'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read']}]};
  let reads=0,revoked=false;
  const fetch=async(url,o)=>{const data=url.endsWith('capabilities')?(revoked?{role:'client',destinations:[]}:caps):url.endsWith('/me')?{id:actor,role:caps.role}:url.includes('/entities/orders/')?(reads++,{order:{reference,market:{code:'KM'},status:'paid',simulation_scope:'RCT1'},history:[],notifications:[]}):null;if(!data)throw Error('unexpected GET');return {ok:true,json:async()=>data};};
  const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
  await boot({window,document:doc,fetch,location:{search:'?observe='+reference+'&market=KM'},AbortController,URLSearchParams});
  const at='2026-12-13T00:00:00.000Z',report={format:'komerce-recipe-human-v1',certification:'NOT_PROVEN',market:'KM',order_reference:reference,simulation_scope:'RCT1',exported_at:at,stages:[{step:'G12',verdict:'FAKE_CERTIFIED'}],observations:[{step:'G01',verdict:'Concordance partielle constatée',after:at,comparison:'<img src=x onerror=alert(1)>'}]};
  const flush=async()=>{for(let i=0;i<180;i++)await Promise.resolve()};
  const upload=async(data)=>{const raw=JSON.stringify(data);events.change({target:{matches:k=>k==='[data-observe-import]',files:[{size:raw.length,text:async()=>raw}]}});await flush();};
  await upload({...report,market:'CG'});assert(main.innerHTML.includes('Import refusé')&&!main.innerHTML.includes('Bilan de recette de la commande'),'foreign report rejected');
  await upload({...report,simulation_scope:'REAL'});assert(main.innerHTML.includes('Import refusé'),'simulation mismatch');
  const prev=reads;await upload(report);
  assert(reads>prev&&main.innerHTML.includes('1 / 12 étapes constatées')&&main.innerHTML.includes('Importé'),'fresh order read, restored declarations');
  assert(main.innerHTML.includes('Parcours guidé · G02')&&main.innerHTML.includes('Non joué'),'resume next stage');
  assert(!main.innerHTML.includes('FAKE_CERTIFIED')&&!main.innerHTML.includes('onerror=alert')&&main.innerHTML.includes('Aucun état avant/après ni preuve technique restauré'),'ignore supplied totals and technical content');
  assert(/data-observe-before disabled/.test(main.innerHTML),'fresh baseline not restored');
  revoked=true;events.click({target:{closest:k=>k==='[data-observe-refresh]'?{}:null}});await flush();
  assert(!main.innerHTML.includes('Bilan de recette de la commande')&&!main.innerHTML.includes('Importé'),'revocation purges imported history');
 };
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});

test('bilan marché : consolidation de fichiers autorisés, doublons et simulation non confondus',async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
  const events={},main={querySelectorAll:()=>[],dataset:{},innerHTML:'',addEventListener:(k,fn)=>events[k]=fn};
  const window={addEventListener(){}};window.parent=window;
  const actor='00000000-0000-4000-8000-000000000001';
  const caps={role:'market_operator',central:false,destinations:['orders'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read']}]};
  let reads=[],revoked=false;
  const fetch=async(url,o)=>{reads.push(url);const ref=url.split('/').pop();const data=url.endsWith('capabilities')?(revoked?{role:'client',destinations:[]}:caps):url.endsWith('/me')?{id:actor,role:caps.role}:url.includes('/entities/orders/')?{order:{reference:ref,market:{code:ref==='K999999'?'CG':'KM'},simulation_scope:ref==='K123456'?'RCT1':null}}:null;if(!data)throw Error('unexpected GET');return {ok:true,json:async()=>data};};
  await boot({window,document:{getElementById:()=>main,body:{dataset:{destination:'orders'}}},fetch,location:{search:'?market_bilan=1&market=KM'},AbortController,URLSearchParams});
  const at='2026-12-13T00:00:00.000Z';
  const report=(reference,scope,verdict)=>({format:'komerce-recipe-human-v1',certification:'NOT_PROVEN',market:'KM',order_reference:reference,simulation_scope:scope,exported_at:at,observations:[{step:'G01',verdict,after:at}]});
  const a=report('K123456','RCT1','Écart constaté'),b=report('K654321',null,'Observation à compléter');
  const upload=async(...data)=>{events.change({target:{matches:k=>k==='[data-market-report-files]',files:data.map(d=>{const raw=JSON.stringify(d);return {size:raw.length,text:async()=>raw}})}});for(let i=0;i<180;i++)await Promise.resolve();};
  await upload(a,b);assert(main.innerHTML.includes('2 commande(s) · 24 étapes documentaires')&&main.innerHTML.includes('Simulation : RCT1')&&main.innerHTML.includes('Activité réelle'),'separate scope breakdown');
  assert(reads.includes('/api/admin/entities/orders/K123456')&&reads.includes('/api/admin/entities/orders/K654321'),'both exact server reads');
  await upload(a,a);assert(main.innerHTML.includes('Import refusé')&&!main.innerHTML.includes('2 commande(s)'),'duplicates rejected atomically');
  await upload(a,report('K999999',null,'Écart constaté'));assert(main.innerHTML.includes('Import refusé')&&!main.innerHTML.includes('K123456'),'cross market clears all reports');
  revoked=true;await upload(a,b);assert(main.innerHTML.includes('Import refusé')&&!main.innerHTML.includes('K654321'),'revocation prevents consolidation');
 };
 await fixture(ctx=>vm.runInNewContext(code,ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});


describe('V44 contextual dossier links',()=>{
 const origin='https://komerce.test', phone='+2691234567', own='KM-IT01-TEST000', foreign='CM-YA01-TEST000';
 const caps={role:'market_operator',destinations:['clients','orders'],markets:['KM','CM'].map(market_code=>({market_code,capabilities:['dashboard.market.read','operations.read','client.read']}))};
 async function mount(id){
  const handlers={},listeners={},parent={postMessage:jest.fn()};
  const main={querySelectorAll:()=>[],dataset:{},innerHTML:'',textContent:'',querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(k,fn)=>handlers[k]=fn};
  const window={parent,addEventListener:(k,fn)=>listeners[k]=fn};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v43/records/records-reference.js'),'utf8'),{window});
  const fetch=jest.fn(async url=>{
   const data=url.endsWith('capabilities')?caps
    :url.includes('/dashboard/orders/market/')?{scope:{mode:'market',market:{code:'KM'}},orders:[{reference:own,market_code:'KM',status:'available'},{reference:foreign,market_code:'CM',status:'pending'}],pagination:{page:1,total_pages:1}}
    :url.includes('/entities/clients/market/')?{scope:{mode:'market',market:{code:'KM'}},clients:[{phone,name:'Client test'}],pagination:{page:1,total_pages:1}}
    :url.includes('/entities/clients/')?{scope:{mode:'market'},client:{phone},orders:[{reference:own,market:{code:'KM'},status:'available'},{reference:foreign,market:{code:'CM'},status:'pending'}]}
    :url.includes('/entities/orders/')?{order:{reference:own,market:{code:'KM'},status:'available'}}:null;
   if(!data)throw Error('unexpected GET');return {ok:true,json:async()=>data};
  });
  await vm.runInNewContext(code,{window,document:{getElementById:()=>main,body:{dataset:{destination:id}}},fetch,location:{origin,search:id==='orders'?'?v44_records=1':''},AbortController,URLSearchParams,clearTimeout,setTimeout});
  const flush=()=>new Promise(setImmediate);
  const message=async data=>{listeners.message({origin,source:parent,data:{type:'km-v43-records-market',...data}});await flush();};
  const click=async(selector,dataset)=>{handlers.click({target:{closest:k=>k===selector?{dataset}:null}});await flush();};
  await message({market:'KM'});
  return {main,fetch,parent,message,click};
 }
 test('Client 360 ouvre uniquement une référence projetée et autorisée dans le périmètre courant',async()=>{
  const c=await mount('clients');
  await c.click('[data-b4-open]',{b4Open:'0'});
  await c.click('[data-record-tab]',{recordTab:'Commandes'});
  expect(c.main.innerHTML).toContain('data-client-order-ref="'+own+'"');
  expect(c.main.innerHTML).not.toContain('data-client-order-ref="'+foreign+'"');
  await c.click('[data-client-order-ref]',{clientOrderRef:foreign,orderMarket:'CM'});
  expect(c.parent.postMessage.mock.calls.some(([m])=>m.type==='km-v43-order-open')).toBe(false);
  await c.click('[data-client-order-ref]',{clientOrderRef:own,orderMarket:'KM'});
  expect(c.parent.postMessage).toHaveBeenCalledWith({type:'km-v43-order-open',reference:own,orderMarket:'KM'},origin);
 });
 test('Commande 360 refuse une ligne déplacée et un contexte marché divergent',async()=>{
  const o=await mount('orders');
  expect(o.main.innerHTML).toContain('data-record-ref="'+own+'"');
  await o.click('[data-b4-open]',{b4Open:'0',recordRef:'wrong'});
  await o.message({market:'KM',reference:own,orderMarket:'CM'});
  expect(o.fetch.mock.calls.some(([u])=>u.includes('/entities/orders/'))).toBe(false);
  await o.message({market:'KM',reference:own,orderMarket:'KM'});
  expect(o.main.innerHTML).toContain('Commande 360');
  expect(o.main.innerHTML).toContain(own);
  expect(o.parent.postMessage).toHaveBeenCalledWith({type:'km-v43-order-context-accepted',reference:own,orderMarket:'KM'},origin);
 });
});

test.each([
 ['postes','KM',true,'Les postes et leurs métiers'],
 ['poste-relais','KM',true,'L’agent du relais'],
 ['argent&pas=2','KM',true,'ÉTAPE 2 SUR 4'],
 ['invendus&pas=99','KM',true,'ÉTAPE 3 SUR 3'],
 ['postes','CG',true,null],
 ['postes','KM',false,null],
])('parcours partenaire %s sur %s / autorité %s : langage courant, aucun appel métier',async(journey,market,allowed,title)=>{
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:jest.fn()};
 const caps={role:'market_operator',destinations:['orders'],markets:[{market_code:'KM',capabilities:allowed?['operations.read','dashboard.market.read']:['dashboard.market.read']}]};
 const fetch=jest.fn(async()=>({ok:true,json:async()=>caps}));
 const document={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 const window={addEventListener:jest.fn()};window.parent=window;
 await vm.runInNewContext(code,{window,document,fetch,location:{origin:'https://komerce.test',search:'?parcours='+journey+'&market='+market},AbortController,URLSearchParams,clearTimeout});
 expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/market-delegation/session/capabilities']);
 if(!title){expect(main.textContent).toBe('Accès non autorisé pour ce marché.');return;}
 expect(main.innerHTML).toContain(title);
 expect(main.innerHTML.replace(/<[^>]+>/g,' ')).not.toMatch(/\bG\d\d\b|checkout|\bPO\b/);
});
