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
async function mount(canScan=true) {
  const handlers=[], calls=[], tells=[];
  const app={innerHTML:'',querySelector:()=>null}, other={innerHTML:''};
  const document={getElementById:id=>id==='app'?app:other,addEventListener:(type,fn,capture)=>{if(type==='click'&&!capture)handlers.push(fn);},querySelector:()=>null};
  const SES={active:jest.fn(()=>false),prepare:jest.fn(),id:()=>null,clear:jest.fn()};
  const fresh=()=>({_relay:{canScan},relayTab:'tri'});
  let release;
  const W={receiveShipment:()=>({op:'receive'}),receiveParcel:()=>({op:'parcel'}),sessionOpen:()=>({op:'open'}),run:jest.fn(async(_send,req)=>{calls.push(req.op);return new Promise(resolve=>{release=resolve;});})};
  const window={V43RelayAdapter:{load:async()=>fresh()},V43RelaySession:SES,V43RelayWriter:W,V43HubApi:{refresh:()=>{}},V43HubRender:()=>{},parent:{postMessage:()=>{}}};
  vm.runInNewContext(source,{window,document,fetch:()=>{},MutationObserver:class{observe(){}},location:{origin:'https://test.invalid'},console,setTimeout});
  await flush();
  const out={textContent:''}, form={getAttribute:()=> 'receiveShipment',querySelectorAll:()=>[{name:'target',value:'KM|EXP'}]};
  const b={disabled:false,isConnected:true,nextElementSibling:out,closest:()=>form,getAttribute:()=> 'receiveShipment'};
  const c={tell:(...args)=>tells.push(args),render:jest.fn(),$:()=>({value:'test-code'})};
  return {calls,tells,SES,b,out,c,W,gestures:window.V43HubGestures,receive:()=>handlers[0]({target:{closest:()=>b}}),finish:res=>release(res)};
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
