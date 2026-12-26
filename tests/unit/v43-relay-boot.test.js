/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Comptoir relais V43 : verrou partagé entre gestes de réception et remise.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../scripts/v43-front/relay-boot.js'), 'utf8');
const flush = async () => { for (let i=0;i<20;i++) await Promise.resolve(); };
async function mount(canScan=true, options={}) {
  const handlers=[], calls=[], tells=[];
  const app={innerHTML:'',querySelector:()=>options.tab?{dataset:{id:options.tab}}:null}, other={innerHTML:''};
  const document={getElementById:id=>id==='app'?app:other,addEventListener:(type,fn,capture)=>{if(type==='click'&&!capture)handlers.push(fn);},querySelector:()=>null};
  const SES={active:jest.fn(()=>false),prepare:jest.fn(),id:()=>null,clear:jest.fn()};
  const fresh=()=>({_relay:{canScan,...options.relay},relayTab:'tri'});
  let release;
  const W={receiveShipment:jest.fn(()=>({op:'receive'})),receiveParcel:()=>({op:'parcel'}),sessionOpen:()=>({op:'open'}),run:jest.fn(async(_send,req)=>{calls.push(req.op);return new Promise(resolve=>{release=resolve;});})};
  let loads = 0;
  const window={V43RelayAdapter:{load:async()=>++loads > 1 && options.reload ? options.reload() : fresh(),lookup:options.lookup},V43RelayViews:{other:()=>''},V43RelaySession:SES,V43RelayWriter:W,V43HubApi:{refresh:()=>{}},V43HubRender:()=>{},parent:{postMessage:()=>{}}};
  vm.runInNewContext(source,{window,document,fetch:()=>{},MutationObserver:class{observe(){}},location:{origin:'https://test.invalid'},console,setTimeout});
  await flush();
  const out={textContent:''}, form={getAttribute:()=> 'receiveShipment',querySelectorAll:()=>[{name:'target',value:'KM|EXP'}]};
  const b={disabled:false,isConnected:true,nextElementSibling:out,closest:()=>form,getAttribute:()=> 'receiveShipment'};
  const c={tell:(...args)=>tells.push(args),render:jest.fn(),$:()=>({value:'test-code'})};
  return {app,other,calls,tells,SES,b,out,c,W,gestures:window.V43HubGestures,receive:()=>handlers[0]({target:{closest:()=>b}}),finish:res=>release(res)};
}
test('réception en vol bloque la préparation, le code et l’annulation de remise',async()=>{
  const t=await mount();const p=t.receive();await flush();
  await t.gestures.run('pickup-open','K1',null,t.c);
  await t.gestures.run('pickup-auth','K1',null,t.c);
  await t.gestures.run('pickup-cancel','K1',null,t.c);
  expect(t.calls).toEqual(['receive']);expect(t.SES.prepare).not.toHaveBeenCalled();expect(t.SES.clear).not.toHaveBeenCalled();
  expect(t.tells.every(x=>x[0]==='Un envoi est déjà en cours.')).toBe(true);
  t.finish({ok:false,code:'REFUS',message:'Refus serveur'});await p;
  expect(t.out.textContent).toBe('REFUS · Refus serveur');expect(t.b.disabled).toBe(false);
  await t.gestures.run('pickup-open','K1',null,t.c);expect(t.SES.prepare).toHaveBeenCalledWith('K1');
});
test('code en vol bloque aussi la réception, puis libère le verrou au refus',async()=>{
  const t=await mount();const p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();
  await t.receive();expect(t.out.textContent).toBe('Un envoi est déjà en cours.');expect(t.calls).toEqual(['open']);
  t.finish({ok:false,message:'Refus'});await p;
  const again=t.receive();await flush();expect(t.calls).toEqual(['open','receive']);t.finish({ok:false,message:'Refus'});await again;
});
test('poste en consultation : aucune écriture ni préparation',async()=>{
  const t=await mount(false);await t.receive();await t.gestures.run('pickup-auth','K1',null,t.c);await t.gestures.run('pickup-open','K1',null,t.c);
  expect(t.calls).toEqual([]);expect(t.SES.prepare).not.toHaveBeenCalled();
});

test('GET de session en échec temporaire : la remise reste affichée, bloquée, et reprend par GET seul, sans réémission du secret',async()=>{
  const t=await mount(); const S=require('../../scripts/v43-front/relay-session.js'); S.clear();
  Object.assign(t.SES,S); t.W.sessionRead=id=>({op:'read',id}); t.W.sessionScan=id=>({op:'scan',id}); t.W.sessionConfirm=id=>({op:'confirm',id});
  await t.gestures.run('pickup-open','K1',null,t.c);
  const p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();
  t.finish({ok:true,data:{sessionId:'S1',orders:[{reference:'K1',available:3,scanned:1}]}});await flush();
  expect(t.calls).toEqual(['open','read']);t.finish({ok:false,status:503,code:'READ_DOWN',message:'Lecture impossible'});await p;
  expect(S.id()).toBe('S1');expect(S.authorized()).toBe(false);expect(S.view()).toEqual({ref:'K1',authorized:true,waiting:true});expect(S.scanned()).toBe(1);
  expect(t.tells.at(-1)[0]).toMatch(/se relit toute seule/);
  await t.gestures.run('phone-submit','',null,t.c);await t.gestures.run('pickup-finish','K1',null,t.c);
  expect(t.calls).toEqual(['open','read']);
  const retry=t.gestures.run('pickup-auth','K1',null,t.c);await flush();
  expect(t.calls).toEqual(['open','read','read']);
  t.finish({ok:true,data:{sessionId:'S1',status:'OPEN',orders:[{reference:'K1',available:3,scanned:2}]}});await retry;
  expect(S.authorized()).toBe(true);expect(S.scanned()).toBe(2);expect(t.tells.at(-1)).toEqual(['Session relue par le serveur.']);S.clear();
});
test('429 après un scan accepté : relecture automatique, sans nouveau scan ni nouveau code',async()=>{
  const S=require('../../scripts/v43-front/relay-session.js');S.clear();const real=global.setTimeout,due=[];
  global.setTimeout=(fn,ms)=>ms===5000?due.push(fn):real(fn,ms);
  try{
    const t=await mount();Object.assign(t.SES,S);t.W.sessionRead=id=>({op:'read',id});
    await t.gestures.run('pickup-open','AUTRE',null,t.c);
    const p=t.gestures.run('pickup-auth','AUTRE',null,t.c);await flush();
    t.finish({ok:true,data:{sessionId:'S1',orders:[{reference:'K1',available:1,scanned:1}]}});await flush();
    expect(S.view().ref).toBe('K1');
    t.finish({ok:false,status:429,message:'Trop de requêtes'});await p;
    expect(due).toHaveLength(1);const again=due.shift()();await flush();
    t.finish({ok:true,data:{sessionId:'S1',status:'OPEN',orders:[{reference:'K1',available:1,scanned:1}]}});await again;
    expect(t.calls).toEqual(['open','read','read']);expect(S.authorized()).toBe(true);expect(S.waiting()).toBe(false);
    expect(t.tells.at(-1)[0]).toMatch(/vous pouvez continuer/);
  }finally{global.setTimeout=real;S.clear();}
});
test('mauvais code : phrase utile gardée à l’écran, code effacé, durée du blocage affichée',async()=>{
  const t=await mount();const S=require('../../scripts/v43-front/relay-session.js');S.clear();Object.assign(t.SES,S);
  await t.gestures.run('pickup-open','K1',null,t.c);
  let p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();t.finish({ok:false,status:404,code:'PICKUP_SESSION_UNKNOWN',message:'Refusé par le serveur (404).'});await p;
  expect(S.view().note).toMatch(/Code inconnu dans ce relais/);expect(t.tells.at(-1)[0]).not.toMatch(/PICKUP_|404/);
  p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();t.finish({ok:false,status:429,code:'PICKUP_SESSION_AGENT_LOCKED',retryAfterMin:12,message:'x'});await p;
  expect(S.view().note).toMatch(/bloquée pour vous pendant 12 minute/);S.clear();
});
test('coupure pendant la confirmation : la remise est à relire, puis annoncée enregistrée',async()=>{
  const t=await mount();const S=require('../../scripts/v43-front/relay-session.js');S.clear();Object.assign(t.SES,S);
  t.W.sessionRead=id=>({op:'read',id});t.W.sessionConfirm=id=>({op:'confirm',id});const o=[{reference:'K1',available:1,scanned:1}];
  await t.gestures.run('pickup-open','K1',null,t.c);let p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();t.finish({ok:true,data:{sessionId:'S1',orders:o}});await flush();t.finish({ok:true,data:{sessionId:'S1',status:'OPEN',orders:o}});await p;
  p=t.gestures.run('pickup-finish','K1',null,t.c);await flush();t.finish({ok:false,status:0,code:null,message:'Réseau'});await p;
  expect(S.view()).toMatchObject({resume:true,authorized:false});expect(S.view().note).toMatch(/Relisez-la/);
  p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();t.finish({ok:true,data:{sessionId:'S1',status:'CONSUMED',orders:o}});await p;
  expect(t.calls).toEqual(['open','read','confirm','read']);expect(t.tells.at(-1)[0]).toMatch(/bien enregistrée/);S.clear();
});
test('refus de périmètre à la relecture : la session est supprimée',async()=>{
  const t=await mount(); const S=require('../../scripts/v43-front/relay-session.js');S.clear();Object.assign(t.SES,S);
  t.W.sessionRead=id=>({op:'read',id});
  await t.gestures.run('pickup-open','K1',null,t.c);
  const p=t.gestures.run('pickup-auth','K1',null,t.c);await flush();
  t.finish({ok:true,data:{sessionId:'S1',orders:[{reference:'K1',available:1,scanned:0}]}});await flush();
  t.finish({ok:false,status:403,code:'FORBIDDEN',message:'Refus'});await p;
  expect(S.id()).toBeNull();expect(S.active()).toBe(false);expect(t.calls).toEqual(['open','read']);S.clear();
});

test('C19 scanner : manifeste exact, étiquette hors boîte ou doublon refusés, attestation unique avec preuve',async()=>{
  const lookup=jest.fn(async(_f,_r,kind,{code})=>kind==='box'?{box:'KB1',shipment:'EXP',stage:'local_delivery',items:[{itemId:'I1',product:'Lampe',expected:2,attested:false,received:null}]}:
    {type:'ARTICLE',labelId:code==='alias'?'L1':code,itemId:'I1',boxUnitId:code==='wrong'?'U2':'U1'});
  const t=await mount(true,{tab:'tri',lookup,relay:{marketCodes:['KM'],kombox:{markets:{KM:{shipments:[{reference:'EXP',receivable:true,boxes:[{ref:'KB1',unitId:'U1',orders:[{ref:'K1',items:[{itemId:'I1',expected:2,received:null}]}]}]}]}}}}});
  const fields={'#phoneScan':{value:'KB1'},'#v43ReceiptProof':{value:'BORD-1'},'#v43ReceiptGap':{checked:false}};t.c.$=sel=>fields[sel];
  const scan=async code=>{fields['#phoneScan'].value=code;await t.gestures.run('phone-submit','',null,t.c);};
  await scan('KB1');expect(t.calls).toEqual([]);await scan('wrong');expect(t.tells.at(-1)[0]).toContain('hors de la KOMBOX');
  await scan('L1');await scan('alias');expect(t.tells.at(-1)[0]).toContain('déjà scannée');
  await t.gestures.run('relay-finish','KB1',null,t.c);expect(t.calls).toEqual([]);expect(t.tells.at(-1)[0]).toContain('Scan incomplet');
  await scan('L2');const p=t.gestures.run('relay-finish','KB1',null,t.c);await flush();
  expect(t.W.receiveShipment).toHaveBeenCalledWith('KM','EXP',{scanned_labels:['L1','L2'],close_with_gap:false,proof_ref:'BORD-1'});
  t.finish({ok:false,code:'REFUS',message:'Attestation refusée'});await p;
  const again=t.gestures.run('relay-finish','KB1',null,t.c);await flush();expect(t.W.receiveShipment).toHaveBeenCalledTimes(2);t.finish({ok:true});await again;
  expect(t.calls).toEqual(['receive','receive']);
});


test('N19 KOMBOX vide : écart obligatoire, puis non-réception bornée à cette KOMBOX', async () => {
  const lookup=jest.fn(async()=>({box:'KB1',shipment:'EXP',stage:'local_delivery',items:[{itemId:'I1',product:'Lampe',expected:2,attested:false,received:null}]}));
  const t=await mount(true,{tab:'tri',lookup,relay:{marketCodes:['KM'],kombox:{markets:{KM:{shipments:[{reference:'EXP',receivable:true,boxes:[{ref:'KB1',unitId:'U1',orders:[{ref:'K1',items:[{itemId:'I1',expected:2,received:null}]}]}]}]}}}}});
  const fields={'#phoneScan':{value:'KB1'},'#v43ReceiptProof':{value:'BORD-1'},'#v43ReceiptGap':{checked:false}};t.c.$=sel=>fields[sel];
  await t.gestures.run('phone-submit','',null,t.c);
  await t.gestures.run('relay-finish','KB1',null,t.c);expect(t.calls).toEqual([]);expect(t.tells.at(-1)[0]).toContain('KOMBOX est vide');
  fields['#v43ReceiptGap'].checked=true;const p=t.gestures.run('relay-finish','KB1',null,t.c);await flush();
  expect(t.W.receiveShipment).toHaveBeenCalledWith('KM','EXP',{declare_unreceived:true,box_reference:'KB1',proof_ref:'BORD-1'});t.finish({ok:true});await p;
});

test('C19 : un POST confirmé dont la relecture échoue ferme les écritures sur les deux surfaces', async () => {
  const t = await mount(true, { reload: async () => { throw new Error('GET indisponible'); } });
  const first = t.receive(); await flush();
  t.finish({ ok: true }); await first;
  expect(t.app.innerHTML).toContain('Enregistré par le serveur');
  expect(t.other.innerHTML).toBe('');
  await t.receive();
  await t.gestures.run('pickup-auth', 'K1', null, t.c);
  expect(t.calls).toEqual(['receive']);
});

test('C24 : une caisse relue sans ses encaissements retire le bouton de confirmation', async () => {
  const relay = { orders: [{ ref: 'K1', market: 'KM' }], reads: { collections: true } };
  const t = await mount(true, { relay, reload: async () => ({ _relay: { ...relay, canScan: true, reads: { collections: false } } }) });
  t.W.confirmCash = () => ({ op: 'cash' });
  t.c.$ = () => ({ checked: true });
  const first = t.gestures.run('v43-confirm-cash', 'K1', null, t.c); await flush();
  t.finish({ ok: true }); await first;
  expect(t.app.innerHTML).toContain('Relecture du comptoir impossible');
  await t.gestures.run('v43-confirm-cash', 'K1', null, t.c);
  await t.receive();
  expect(t.calls).toEqual(['cash']);
});

test('un contrôle KOMBOX ouvert préserve le brouillon et bloque les autres écritures sans requête', async () => {
  const receiptDraft = { box: 'KB1' };
  const t = await mount(true, { tab: 'tri', relay: { receiptDraft } });
  await t.receive();
  await t.gestures.run('pickup-auth', '', null, t.c);
  await t.gestures.run('v43-confirm-cash', 'K1', null, t.c);
  expect(t.out.textContent).toContain('contrôle de la KOMBOX');
  expect(t.tells.every(([msg]) => msg.includes('contrôle de la KOMBOX'))).toBe(true);
  expect(t.calls).toEqual([]);
  await t.gestures.run('relay-receipt-cancel', '', null, t.c);
  expect(t.c.render).toHaveBeenCalledTimes(1);
});

test('une session de retrait active bloque les autres opérations des deux surfaces', async () => {
  const t = await mount(true, { tab: 'tri' });
  t.SES.active.mockReturnValue(true);
  await t.receive();
  await t.gestures.run('phone-submit', '', null, t.c);
  await t.gestures.run('v43-confirm-cash', 'K1', null, t.c);
  expect(t.out.textContent).toContain('session de remise');
  expect(t.tells.every(([msg]) => msg.includes('session de remise'))).toBe(true);
  expect(t.calls).toEqual([]);
});

test.each([0, 503])('ouverture incertaine (%s) retire le code et bloque sa réémission', async status => {
  const t = await mount();
  const field = { value: 'SECRET' };
  t.c.$ = () => field;
  const first = t.gestures.run('pickup-auth', 'K1', null, t.c); await flush();
  t.finish({ ok: false, status }); await first;
  expect(field.value).toBe('');
  expect(t.app.innerHTML).toContain('Résultat non confirmé');
  await t.gestures.run('pickup-auth', 'K1', null, t.c);
  await t.receive();
  expect(t.calls).toEqual(['open']);
});

test.each([404,410])('confirmation perdue puis session %s : le comptoir périmé reste bloqué', async status => {
  const t = await mount();
  const S = require('../../scripts/v43-front/relay-session.js');
  S.clear();
  Object.assign(t.SES, S);
  t.W.sessionRead = () => ({ op:'read' });
  t.W.sessionConfirm = () => ({ op:'confirm' });
  S.prepare('K1');
  S.opened('S1', [{ reference:'K1', available:1, scanned:1 }]);
  const confirm = t.gestures.run('pickup-finish', 'K1', null, t.c);
  await flush();
  t.finish({ ok:false, status:0 }); await confirm;
  const recovery = t.gestures.run('pickup-auth', 'K1', null, t.c);
  await flush();
  t.finish({ ok:false, status }); await recovery;
  expect(S.id()).toBeNull();
  expect(t.app.innerHTML).toContain('Résultat non confirmé');
  await t.receive();
  await t.gestures.run('pickup-auth', 'K1', null, t.c);
  expect(t.calls).toEqual(['confirm','read']);
});


describe('recette Relais avec le véritable adaptateur de lecture', () => {
  const adapter = require('../../scripts/v43-front/relay-adapter.js');
  const latest = Array.from({ length: 50 }, (_, i) => ({
    id: 'recent-' + i, reference: 'K' + i, market_code: 'KM', relais_nom: 'Relais A',
  }));
  const exact = { id: 'old', reference: 'KOLDER', market_code: 'KM', relais_nom: 'Relais A' };

  async function open(step, result, box = 'BOX') {
    const click = jest.fn();
    const status = { setAttribute: jest.fn() };
    const app = {
      innerHTML: '', before: jest.fn(),
      querySelector: selector => selector.startsWith('[data-do="v43-tab"]') ? { click: () => click(selector) } : null,
    };
    const other = {};
    const document = {
      getElementById: id => id === 'app' ? app : other,
      createElement: () => status,
      addEventListener: jest.fn(),
    };
    const caps = { role: 'agent_relais', destinations: ['relay'], relay: { relais_id: 'r1', market_code: 'KM', name: 'Relais A' } };
    const manifest = { market: { code: 'KM' }, shipments: [{
      reference: 'EXP', boxes: [{ reference: 'BOX', orders: [{ reference: exact.reference }] }],
    }] };
    const fetch = jest.fn(async url => ({
      ok: true, json: async () => {
        if (url.endsWith('/session/capabilities')) return caps;
        if (url === '/api/relay/orders?limit=50') return { orders: latest };
        if (url.startsWith('/api/relay/orders?market=')) return { orders: result };
        if (url.endsWith('/relay-shipments')) return manifest;
        return {};
      },
    }));
    const window = {
      V43RelayAdapter: adapter, V43HubRender: jest.fn(), V43RelaySession: {},
      parent: { postMessage: jest.fn() },
    };
    await vm.runInNewContext(source, {
      window, document, fetch, URLSearchParams, MutationObserver: class { observe() {} },
      location: { origin: 'https://test.invalid', search: '?recette=' + step + '&market=KM&order=KOLDER&shipment=EXP&box=' + box },
    });
    expect(fetch).toHaveBeenCalledWith('/api/relay/orders?market=KM&reference=KOLDER&limit=100', expect.any(Object));
    expect(fetch.mock.calls.every(([, options]) => !options.method || options.method === 'GET')).toBe(true);
    return { window, app, click, status, fetch };
  }

  test.each([['G09', 'tri'], ['G10', 'pickup']])('%s ouvre la commande autorisée hors des 50 premières', async (step, tab) => {
    const { window, click, status, fetch } = await open(step, [{ ...exact, reference: 'KOLDER-OTHER' }, exact]);
    const [state] = window.V43HubRender.mock.calls[0];
    expect(state._relay.orders.map(row => row.ref)).toEqual([exact.reference]);
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain('/api/relay/orders?limit=50');
    expect(fetch.mock.calls.map(([url]) => url).filter(url => url.startsWith('/api/relay/orders/'))).toEqual(['/api/relay/orders/details?ids=old']);
    expect(click).toHaveBeenCalledWith('[data-do="v43-tab"][data-id="' + tab + '"]');
    expect(status.textContent).toContain('KM · KOLDER');
  });

  test.each([
    ['G09', [], 'BOX'],
    ['G10', [{ ...exact, relais_nom: 'Autre relais' }], 'BOX'],
    ['G10', [{ ...exact, market_code: 'CG' }], 'BOX'],
    ['G10', [{ ...exact, reference: 'KOLDER-OTHER' }], 'BOX'],
    ['G09', [exact], 'AUTRE-BOX'],
  ])('%s refuse un dossier hors périmètre, divergent ou absent', async (step, result, box) => {
    const { app, window, click } = await open(step, result, box);
    expect(app.innerHTML).toContain('Poste non disponible');
    expect(window.V43HubRender).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });
});

test('le scanner est repositionné sous la navigation par le boot Relais', () => {
  const source = require('node:fs').readFileSync(require.resolve('../../public/dashboards/v43/relay/relay-boot.js'), 'utf8');
  expect(source).toContain("tab === 'tri' || tab === 'pickup'");
  expect(source).toContain('nav.after(scanner)');
});
